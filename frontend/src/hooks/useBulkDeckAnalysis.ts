"use client";

import { useEffect, useRef, useState } from "react";
import { prepareAnalysisImage } from "../lib/deckImagePreparation";
import { normalizeAnalyzedRegistrationTeams, type RegistrationTeam } from "../lib/deckRegistration";
import { apiErrorMessage } from "../lib/tournaments";
import type { Round } from "../lib/bulkDeckGrouping";
import { bulkDeckQuery, type BulkDeckPhase } from "../lib/bulkDeckScope";

export type BulkDeckAssignment = Readonly<{
  cell: number;
  file: File;
  playerId: number;
  targetNumber: number;
  round: Round;
}>;
export type BulkDeckAnalysisResult =
  | { status: "success"; team: RegistrationTeam; detectedRound: Round | null }
  | { status: "failure"; message: string };

class AnalysisBusy extends Error {
  constructor(message: string, readonly waitMs: number) {
    super(message);
  }
}

export class AnalysisPaused extends Error {}

export function bulkDeckRoundPath(tournamentId: number, group: number, entry: BulkDeckAssignment) {
  return `/api/tournaments/${tournamentId}/bulk-decks/${group}/players/${entry.playerId}/rounds/${entry.round}`;
}

export function bulkDeckError(data: unknown, fallback: string) {
  if (data && typeof data === "object" && "detail" in data && data.detail &&
    typeof data.detail === "object" && "message" in data.detail && typeof data.detail.message === "string") {
    return data.detail.message;
  }
  return apiErrorMessage(data, fallback);
}

function pauseForScopeError(status: number, data: { code?: string; detail?: { code?: string } } | null, message: string) {
  const code = data?.code ?? data?.detail?.code;
  if (status === 401 || status === 403
    || (status === 404 && ["tournament_missing", "roster_changed"].includes(code ?? ""))
    || (status === 409 && ["tournament_published", "registration_changed", "bulk_reregistration_disabled"].includes(code ?? ""))) {
    throw new AnalysisPaused(message);
  }
}

function waitForCapacity(signal: AbortSignal, delay: number) {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function recheckBulkDeckSlots(tournamentId: number, group: number, entry: BulkDeckAssignment,
  positions: number[], characterId: number, signal: AbortSignal, phase: BulkDeckPhase, revision: string): Promise<number[]> {
  const prepared = await prepareAnalysisImage(entry.file);
  const query = new URLSearchParams({
    pre_cropped: String(prepared.preCropped), positions: positions.join(","), template_character_id: String(characterId),
  });
  bulkDeckQuery(phase, revision).forEach((value, key) => query.set(key, value));
  const url = bulkDeckRoundPath(tournamentId, group, entry) + "?" + query;
  const request = () => fetch(url, {
    method: "POST", body: prepared.file, headers: { "Content-Type": prepared.file.type },
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
  });
  signal.throwIfAborted();
  let response = await request();
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After")) || 5;
    await waitForCapacity(signal, Math.max(1, Math.min(seconds, 5)) * 1000);
    signal.throwIfAborted();
    response = await request();
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = bulkDeckError(data, "再認識に失敗しました。");
    pauseForScopeError(response.status, data, message);
    throw new Error(message);
  }
  if (!Array.isArray(data?.positions) || !data.positions.every((position: number) => positions.includes(position))) {
    throw new Error("再認識結果の配置を確認できませんでした。");
  }
  return [...new Set<number>(data.positions)];
}

async function analyzeOne(tournamentId: number, group: number, entry: BulkDeckAssignment, signal: AbortSignal,
  phase: BulkDeckPhase, revision: string) {
  const prepared = await prepareAnalysisImage(entry.file);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(60_000);
  const query = new URLSearchParams({ pre_cropped: String(prepared.preCropped) });
  bulkDeckQuery(phase, revision).forEach((value, key) => query.set(key, value));
  try {
    const response = await fetch(
      bulkDeckRoundPath(tournamentId, group, entry) + "?" + query,
      {
        method: "POST", body: prepared.file, headers: { "Content-Type": prepared.file.type },
        signal: AbortSignal.any([signal, timeout]),
      },
    );
    const data = await response.json().catch(() => null);
    timeout.throwIfAborted();
    if (!response.ok) {
      const message = bulkDeckError(data, "画像解析に失敗しました。再試行できます。");
      pauseForScopeError(response.status, data, message);
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After")) || 5;
        throw new AnalysisBusy(message, Math.max(1, Math.min(seconds, 5)) * 1000);
      }
      throw new Error(message);
    }
    if (data?.tournament_id !== tournamentId || data.group !== group || data.player_id !== entry.playerId
      || (phase !== "initial" && data.phase !== phase)
      || data.round_number !== entry.round || (data.detected_round !== null && data.detected_round !== entry.round)
      || !Array.isArray(data.teams) || data.teams.length !== 1 || data.teams[0]?.team_number !== entry.round
      || !Array.isArray(data.teams[0]?.characters) || data.teams[0].characters.length !== 5
      || !data.teams[0].characters.every((character: {position?: number}, i: number) => character?.position === i + 1)) {
      throw new Error("解析結果の登録先・ROUND・配置を確認できませんでした。");
    }
    const [team] = normalizeAnalyzedRegistrationTeams(data);
    return { status: "success", team, detectedRound: data.detected_round } as const;
  } catch (error) {
    if (timeout.aborted) throw new Error("通信が時間内に完了しませんでした。再試行できます。");
    throw error;
  }
}

export function useBulkDeckAnalysis(tournamentId: number, group: number, phase: BulkDeckPhase, revision: string, imageCount: number) {
  const active = useRef<AbortController | null>(null);
  const [batch, setBatch] = useState<readonly BulkDeckAssignment[]>([]);
  const [results, setResults] = useState<Partial<Record<number, BulkDeckAnalysisResult>>>({});
  const [current, setCurrent] = useState<BulkDeckAssignment | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [paused, setPaused] = useState("");
  useEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  }, []);

  async function run(entries: readonly BulkDeckAssignment[]) {
    if (active.current || !entries.length) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setCancelled(false);
    setPaused("");
    try {
      for (const [index, entry] of entries.entries()) {
        if (active.current !== controller) return;
        setCurrent(entry);
        let result: BulkDeckAnalysisResult;
        let waitMs = 0;
        try {
          result = await analyzeOne(tournamentId, group, entry, controller.signal, phase, revision);
        } catch (error) {
          if (active.current !== controller) return;
          if (error instanceof AnalysisPaused) {
            setPaused(error.message);
            return;
          }
          if (error instanceof AnalysisBusy) waitMs = error.waitMs;
          result = { status: "failure", message: error instanceof TypeError
            ? "通信に失敗しました。接続を確認して再試行してください。"
            : error instanceof Error ? error.message : "画像解析に失敗しました。" };
        }
        if (active.current !== controller) return;
        setResults(previous => ({ ...previous, [entry.cell]: result }));
        if (waitMs && index + 1 < entries.length) {
          setCurrent(null);
          setWaiting(true);
          await waitForCapacity(controller.signal, waitMs);
          if (active.current === controller) setWaiting(false);
        }
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setCurrent(null);
        setBusy(false);
      }
    }
  }

  function start(entries: readonly BulkDeckAssignment[]) {
    if (active.current || batch.length || entries.length !== imageCount) return;
    setBatch(entries);
    setResults({});
    void run(entries);
  }

  function cancel() {
    const controller = active.current;
    if (!controller) return;
    active.current = null;
    controller.abort();
    setCurrent(null);
    setBusy(false);
    setCancelled(true);
    setWaiting(false);
  }

  function clear() {
    if (active.current) return;
    setBatch([]);
    setResults({});
    setCancelled(false);
    setPaused("");
  }

  async function replaceAndAnalyze(cell: number, file: File) {
    const original = batch.find(entry => entry.cell === cell);
    if (!original || active.current) return false;
    const entry = { ...original, file };
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setPaused("");
    setCancelled(false);
    setCurrent(entry);
    try {
      const result = await analyzeOne(tournamentId, group, entry, controller.signal, phase, revision);
      if (active.current !== controller) return false;
      setBatch(previous => previous.map(item => item.cell === cell ? entry : item));
      setResults(previous => ({ ...previous, [cell]: result }));
      return true;
    } catch (error) {
      if (active.current !== controller) return false;
      if (error instanceof AnalysisPaused) setPaused(error.message);
      throw error;
    } finally {
      if (active.current === controller) {
        active.current = null;
        setCurrent(null);
        setBusy(false);
      }
    }
  }

  return {
    batch, results, current, busy, cancelled, waiting, paused, start, cancel, clear, replaceAndAnalyze,
    retryFailed: () => void run(batch.filter(entry => results[entry.cell]?.status === "failure")),
    resume: () => void run(batch.filter(entry => !results[entry.cell])),
  };
}
