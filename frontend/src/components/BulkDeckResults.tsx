"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { Check } from "lucide-react";
import AnalysisCharacterCrop from "./AnalysisCharacterCrop";
import CharacterSearchSelect from "./CharacterSearchSelect";
import type { RegistrationCharacter } from "./DeckRegistrationEditor";
import type { RegisteredDeckTarget } from "./BulkDeckRegistration";
import { AnalysisPaused, bulkDeckError, bulkDeckRoundPath, recheckBulkDeckSlots, type BulkDeckAssignment, type BulkDeckAnalysisResult } from "../hooks/useBulkDeckAnalysis";
import { useCharacterCatalog } from "../hooks/useCharacterCatalog";
import { useCommanderAvatars } from "@/hooks/useCommanderAvatars";
import { useAuth } from "../context/AuthContext";
import { applyRecheck, EMPTY_SLOT, normalizeSlot, recheckTargets, resultSlots, unresolved, type BulkDeckReview, type SlotEdit, type SlotEdits } from "../lib/bulkDeckDraft";
import { collectionBadgeClass, collectionSelectClass, COLLECTION_OPTIONS } from "../lib/collectionPresentation";
import { prepareAnalysisImage } from "../lib/deckImagePreparation";
import { registrationCharacterImageUrl } from "../lib/deckRegistration";
import { bulkDeckPhaseLabel, bulkDeckQuery, type BulkDeckPhase } from "../lib/bulkDeckScope";

const control = "bulk-deck-button control-focus";
const filterControl = control + " group inline-flex items-center gap-1.5";
type Crop = { png: string; receipt: string; predicted_id: number | null };
type Selection = { cell: number; position: number };
type SlotNotice = { type: "success" | "error"; text: string };
type RecheckJob = { playerId: number; characterId: number };

export default function BulkDeckResults({
  tournamentId, group, champion, targets, phase, revision, batch, results, busy, inspecting, onReplace, onSaved, onOperationChange, onRecheckChange,
}: {
  tournamentId: number; group: number; champion: boolean; targets: RegisteredDeckTarget[]; phase: BulkDeckPhase; revision: string;
  batch: readonly BulkDeckAssignment[]; results: Partial<Record<number, BulkDeckAnalysisResult>>;
  busy: boolean; inspecting: (cell: number, characters: string[]) => void;
  onReplace: (cell: number, file: File) => Promise<boolean>;
  onSaved: (receipt: { saved: number; players: readonly {player_id: number; teams: unknown}[] }) => void;
  onOperationChange: (active: boolean) => void;
  onRecheckChange: (active: boolean) => void;
}) {
  const { user } = useAuth();
  const avatars=useCommanderAvatars(tournamentId);
  const { characters, refreshCharacters } = useCharacterCatalog<RegistrationCharacter>();
  const byId = useMemo(() => new Map(characters.map(character => [character.id, character])), [characters]);
  const known = useMemo(() => new Set(byId.keys()), [byId]);
  const [edits, setEdits] = useState<Partial<Record<number, SlotEdits>>>({});
  const [confirmed, setConfirmed] = useState<Partial<Record<number, boolean>>>({});
  const [filter, setFilter] = useState(false);
  const [jump, setJump] = useState<{ cell: number; position?: number } | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [askForTemplate, setAskForTemplate] = useState(false);
  const [rerun, setRerun] = useState<Pick<Crop, "predicted_id"> | null>(null);
  const [slotNotice, setSlotNotice] = useState<SlotNotice | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [operation, setOperation] = useState<"" | "crop" | "template" | "save" | "replace">("");
  const [recheckJobs, setRecheckJobs] = useState<RecheckJob[]>([]);
  const [recheckFailures, setRecheckFailures] = useState(0);
  const [recheckNotice, setRecheckNotice] = useState("");
  const stopRecheck = useRef(false);
  const templateDecisions = useRef(new WeakMap<File, Set<string>>());
  const changedInDialog = useRef(false);
  const reviewState = useRef<BulkDeckReview>({ batch, results, edits, confirmed });
  const active = useRef<AbortController | null>(null);
  const foreground = useRef<Promise<void> | null>(null);
  const currentRecheck = useRef<Promise<number[]> | null>(null);
  const busyNow = busy || Boolean(operation);
  const label = (number: number) => (champion ? "対抗戦枠 " : "シード ") + number;
  const phaseLabel = bulkDeckPhaseLabel(phase, champion);
  useEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  }, []);
  useEffect(() => {
    reviewState.current = { batch, results, edits, confirmed };
  }, [batch, results, edits, confirmed]);
  const recheckJob = recheckJobs[0];
  const rechecking = recheckJob !== undefined;
  useEffect(() => { if (!rechecking) onRecheckChange(false); }, [onRecheckChange, rechecking]);
  useEffect(() => {
    if (!recheckJob) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { playerId, characterId } = recheckJob;
    const targets = recheckTargets(reviewState.current, playerId, characterId);
    async function run() {
      const matches: typeof targets = [];
      let failures = 0;
      let paused = "";
      for (const target of targets) {
        // Let a user action run between images. The server allows one analysis at a time.
        while (foreground.current && !signal.aborted) await foreground.current;
        if (signal.aborted) return;
        if (stopRecheck.current) break;
        const request = recheckBulkDeckSlots(tournamentId, group, target.entry, target.positions, characterId, signal, phase, revision);
        currentRecheck.current = request;
        try {
          const positions = await request;
          if (positions.length) matches.push({ ...target, positions });
        } catch (caught) {
          if (caught instanceof AnalysisPaused) {
            paused = caught.message;
            break;
          }
          failures++;
        } finally {
          if (currentRecheck.current === request) currentRecheck.current = null;
        }
      }
      if (signal.aborted) return;
      if (!paused && matches.length) {
        const latest = reviewState.current;
        setEdits(current => applyRecheck({ ...latest, edits: current }, matches, characterId));
      }
      setRecheckFailures(current => current + failures);
      if (paused || stopRecheck.current) {
        setRecheckJobs([]);
        setRecheckNotice(paused ? "自動再認識を停止しました。" + paused : "自動再認識を停止しました。");
      } else {
        setRecheckJobs(current => current.slice(1));
      }
    }
    void run();
    return () => controller.abort();
  }, [group, phase, recheckJob, revision, tournamentId]);
  useEffect(() => {
    if (jump != null) {
      const anchor = document.getElementById("bulk-result-" + jump.cell + (jump.position == null ? "" : "-slot-" + jump.position));
      anchor?.focus({ preventScroll: true });
      anchor?.scrollIntoView({ block: "start" });
      setJump(null);
    }
  }, [jump]);

  const cards = batch.map(entry => ({
    entry, result: results[entry.cell], slots: resultSlots(results[entry.cell], edits[entry.cell]),
  }));
  const duplicateIds = new Map<number, Set<number>>();
  const seen = new Map<number, Set<number>>();
  for (const {entry, slots} of cards) {
    const used = seen.get(entry.playerId) ?? new Set<number>();
    const duplicates = duplicateIds.get(entry.playerId) ?? new Set<number>();
    for (const { id } of slots) if (id && id !== EMPTY_SLOT) {
      if (used.has(id)) duplicates.add(id);
      used.add(id);
    }
    seen.set(entry.playerId, used);
    duplicateIds.set(entry.playerId, duplicates);
  }
  const unresolvedCount = cards.reduce((count, card) => count + card.slots.filter(slot => unresolved(slot, known)).length, 0);
  const ready = (card: typeof cards[number]) => !card.slots.some(slot => unresolved(slot, known) ||
    (slot.id != null && duplicateIds.get(card.entry.playerId)?.has(slot.id)));
  const review = (card: typeof cards[number]) => !confirmed[card.entry.cell] || !ready(card);
  const firstFailure = cards.find(card => card.result?.status === "failure");
  const firstUnresolved = cards.find(card => card.slots.some(slot => unresolved(slot, known)));
  const existing = targets.filter(target => target.has_deck);
  const imageCount = targets.length * 5;
  const allReady = cards.length === imageCount && cards.every(ready);
  const allConfirmed = allReady && cards.every(card => confirmed[card.entry.cell]);
  const picked = selected && cards.find(card => card.entry.cell === selected.cell);
  const chosen = picked && selected ? picked.slots[selected.position] : null;
  const originalSlot = picked?.result?.status === "success" && selected ? picked.result.team.characters[selected.position] : null;
  const chosenPreview = originalSlot?.preview_image_data_url;
  const templateId = chosenPreview && chosen?.id != null && chosen.id !== EMPTY_SLOT && known.has(chosen.id) ? chosen.id : null;
  const recheckedCount = cards.reduce((count, { entry, result }) =>
    count + Object.values(edits[entry.cell] ?? {}).filter(edit => edit?.rechecked && edit.rechecked === result).length, 0);
  const canAdopt = selected && !edits[selected.cell]?.[selected.position] && !confirmed[selected.cell];
  const characterName = (id: number | null) => id === EMPTY_SLOT ? "空き枠"
    : id == null ? "未判定" : byId.get(id)?.name ?? `ID ${id}`;
  const collectionName = (value: string | null) => COLLECTION_OPTIONS.find(option => option.value === value)?.label ?? "—";

  async function perform(kind: typeof operation, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current || busy) return;
    const controller = new AbortController();
    active.current = controller;
    let finish = () => {};
    const done = new Promise<void>(resolve => { finish = resolve; });
    foreground.current = done;
    onOperationChange(true);
    setOperation(kind);
    const slotOperation = kind === "crop" || kind === "template";
    if (slotOperation) setSlotNotice(null);
    else { setError(""); setMessage(""); }
    try {
      await currentRecheck.current?.catch(() => {});
      if (!controller.signal.aborted) await task(controller.signal);
    } catch (error) {
      if (active.current === controller) {
        const text = error instanceof Error ? error.message : "処理に失敗しました。";
        if (slotOperation) setSlotNotice({ type: "error", text });
        else setError(text);
      }
    } finally {
      if (foreground.current === done) foreground.current = null;
      finish();
      if (active.current === controller) {
        active.current = null;
        setOperation("");
        onOperationChange(false);
      }
    }
  }

  function updateSlot(cell: number, position: number, next: SlotEdit) {
    setEdits(current => ({ ...current, [cell]: { ...current[cell], [position]: normalizeSlot(next) } }));
    setConfirmed(current => ({ ...current, [cell]: false }));
  }

  function showSlot(cell: number, position: number) {
    changedInDialog.current = false;
    setRerun(null); setSlotNotice(null); setMessage(""); setSelected({ cell, position });
  }

  function rememberTemplateDecision(entry: BulkDeckAssignment, position: number, id: number) {
    const decisions = templateDecisions.current.get(entry.file) ?? new Set<string>();
    decisions.add(`${entry.cell}:${position}:${id}`);
    templateDecisions.current.set(entry.file, decisions);
  }

  function finishClosingSlot() {
    setSelected(null); setRerun(null); setSlotNotice(null); setAskForTemplate(false);
  }

  function closeSlot() {
    if (operation === "template") return;
    if (askForTemplate) {
      setAskForTemplate(false);
      return;
    }
    if (operation === "crop") {
      const controller = active.current;
      active.current = null; controller?.abort(); setOperation("");
      onOperationChange(false);
    }
    if (changedInDialog.current && selected && picked && templateId != null && originalSlot?.id !== templateId &&
        edits[selected.cell]?.[selected.position] && !edits[selected.cell]?.[selected.position]?.rechecked &&
        !templateDecisions.current.get(picked.entry.file)?.has(`${selected.cell}:${selected.position}:${templateId}`)) {
      setSlotNotice(null);
      setAskForTemplate(true);
    } else {
      finishClosingSlot();
    }
  }

  function replace(cell: number, file: File) {
    void perform("replace", async signal => {
      if (!await onReplace(cell, file) || signal.aborted) return;
      setEdits(current => { const next = { ...current }; delete next[cell]; return next; });
      setConfirmed(current => ({ ...current, [cell]: false }));
      setMessage("画像を差し替えて再解析しました。該当編成をご確認ください。");
    });
  }

  async function fetchSlotCrop(entry: BulkDeckAssignment, position: number, signal: AbortSignal): Promise<Crop> {
    const prepared = await prepareAnalysisImage(entry.file);
    signal.throwIfAborted();
    const query = bulkDeckQuery(phase, revision);
    query.set("pre_cropped", String(prepared.preCropped));
    const response = await fetch(bulkDeckRoundPath(tournamentId, group, entry)
      + "/slots/" + (position + 1) + "/crop?" + query, {
      method: "POST", body: prepared.file, headers: { "Content-Type": prepared.file.type },
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(bulkDeckError(data, "キャラクターの切り出しに失敗しました。"));
    return data;
  }

  function rerunSlot(entry: BulkDeckAssignment, position: number) {
    void perform("crop", async signal => {
      setRerun(null);
      const { predicted_id } = await fetchSlotCrop(entry, position, signal);
      if (!signal.aborted) setRerun({ predicted_id });
    });
  }

  function registerTemplate(entry: BulkDeckAssignment, position: number, id: number, closeAfter: boolean) {
    if (!closeAfter && !window.confirm(`${characterName(id)}の認識用テンプレートを追加します。編成登録を取り消しても、追加したテンプレートは保持されます。`)) return;
    void perform("template", async signal => {
      const source = await fetchSlotCrop(entry, position, signal);
      signal.throwIfAborted();
      if (closeAfter && source.predicted_id === id) {
        rememberTemplateDecision(entry, position, id);
        setMessage("選択したキャラとして認識できるため、テンプレートの追加は不要です。");
        finishClosingSlot();
        return;
      }
      const query = bulkDeckQuery(phase, revision);
      const response = await fetch(bulkDeckRoundPath(tournamentId, group, entry) + "/slots/" + (position + 1) + "/template"
        + (query.size ? "?" + query : ""), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ character_id: id, png: source.png, receipt: source.receipt }), signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.added !== "boolean") throw new Error(bulkDeckError(data, "テンプレートを追加できませんでした。"));
      if (!signal.aborted) {
        rememberTemplateDecision(entry, position, id);
        const text = data.added ? "テンプレートを追加しました。" : "同等のテンプレートが登録済みです。";
        if (data.added) {
          if (!rechecking) {
            stopRecheck.current = false;
            setRecheckFailures(0);
            setRecheckNotice("");
          }
          onRecheckChange(true);
          setRecheckJobs(current => [...current, { playerId: entry.playerId, characterId: id }]);
        }
        if (closeAfter) {
          setMessage(text);
          finishClosingSlot();
        } else {
          setSlotNotice({ type: "success", text });
        }
        void refreshCharacters();
      }
    });
  }

  function save() {
    if (rechecking || !allConfirmed || (existing.length && !overwrite)) return;
    void perform("save", async signal => {
      const players = targets.map(target => ({
        position: target.position, player_id: target.id,
        teams: cards.filter(card => card.entry.playerId === target.id).map(card => ({
          team_number: card.entry.round, characters: card.slots,
        })),
      }));
      const query = bulkDeckQuery(phase);
      const response = await fetch(`/api/tournaments/${tournamentId}/bulk-decks/${group}` + (query.size ? "?" + query : ""), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phase, revision, overwrite, players }), signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.saved !== imageCount) throw new Error(bulkDeckError(data, "編成の保存を確認できませんでした。"));
      if (!signal.aborted) onSaved({ saved: data.saved, players });
    });
  }

  function goTo(card: typeof cards[number] | undefined, position?: number) {
    if (!card) return;
    setFilter(false); setJump({ cell: card.entry.cell, position });
  }

  function inspect(card: typeof cards[number]) {
    inspecting(card.entry.cell, card.slots.map(slot => characterName(slot.id)
      + (slot.id === EMPTY_SLOT ? "" : " · " + collectionName(slot.collection_level))));
  }

  function notices() {
    return <>{error && <p role="alert" className="text-danger-bright">{error}</p>}
      {message && <p role="status" className="text-success-bright">{message}</p>}</>;
  }

  return <section className="space-y-4 text-content">
    <div className="space-y-2 rounded-xl border border-line p-3">
      <h2 className="text-lg font-bold">編成の認識結果</h2>
      <p>未確認 {cards.filter(review).length}/{imageCount} · 未確定のキャラ枠 {unresolvedCount}</p>
      {(recheckJob || recheckedCount > 0 || recheckFailures > 0) && <p role="status" className="text-sm text-muted">
        {recheckJob && "他の指揮官の未判定枠を再認識中… "}
        {recheckedCount > 0 && `再認識で ${recheckedCount} 枠を補完。`}
        {recheckFailures > 0 && ` ${recheckFailures} 枚の再認識に失敗しました。`}
      </p>}
      {rechecking && <button type="button" className={control} onClick={() => {
        stopRecheck.current = true;
        setRecheckNotice("現在の画像が終わり次第、自動再認識を停止します。");
      }}>自動再認識を停止</button>}
      {recheckNotice && <p role="status" className="text-sm text-warning-emphasis">{recheckNotice}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={filterControl} aria-pressed={!filter} onClick={() => setFilter(false)}>
          <Check aria-hidden="true" size={16} className="invisible group-aria-pressed:visible" /> 全編成
        </button>
        <button type="button" className={filterControl} aria-pressed={filter} onClick={() => setFilter(true)}>
          <Check aria-hidden="true" size={16} className="invisible group-aria-pressed:visible" /> 要確認のみ
        </button>
        <button type="button" className={control} disabled={!firstUnresolved}
          onClick={() => goTo(firstUnresolved, firstUnresolved?.slots.findIndex(slot => unresolved(slot, known)))}>未確定のキャラ枠へ</button>
        <button type="button" className={control} disabled={!firstFailure} onClick={() => goTo(firstFailure)}>解析失敗箇所へ</button>
      </div>
      {!selected && notices()}
    </div>
    {targets.map(target => {
      const visible = cards.filter(card => card.entry.playerId === target.id && (!filter || review(card)));
      if (!visible.length) return null;
      return <section key={target.id} className="min-w-0 space-y-2 rounded-xl border border-line p-3">
        <div className="flex min-w-0 items-center gap-2">
          {avatars.resolve(target.id,target.icon_url) && <CommanderAvatarImage src={avatars.resolve(target.id,target.icon_url)} fallback={target.icon_url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />}
          <h3 className="font-bold">{label(target.number)}</h3>
          {target.private_name && <p dir="auto" className="min-w-0 break-all text-sm">{target.private_name}</p>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{visible.map(card => {
          const {entry, result, slots} = card;
          return <article key={entry.cell} id={"bulk-result-" + entry.cell} tabIndex={-1}
            className="flex min-w-0 scroll-mt-4 flex-col gap-2 rounded-lg border border-line p-2">
            <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
              <h4 className="font-semibold">ROUND {String(entry.round).padStart(2, "0")}</h4>
              <span className={review(card) ? "text-warning-emphasis" : "text-success-bright"}>
                {result?.status === "failure" ? "解析失敗" : confirmed[entry.cell] && ready(card) ? "確認済み"
                  : Object.values(edits[entry.cell] ?? {}).some(edit => edit && !edit.rechecked) ? "手動補正済み・要確認" : result ? "要確認" : "未処理"}
              </span>
            </div>
            {result?.status === "failure" && <p className="text-xs text-warning-emphasis">{result.message}</p>}
            {result?.status === "success" && result.detectedRound == null && <p className="text-xs text-warning-emphasis">元画像のROUNDを確認してください。</p>}
            <ol className="grid min-w-0 grid-cols-5 gap-1">{slots.map((slot, position) => {
              const info = slot.id == null ? undefined : byId.get(slot.id);
              const name = characterName(slot.id);
              const collection = collectionName(slot.collection_level);
              const unrecognized = slot.id == null && result?.status === "success";
              const preview = result?.status === "success" ? result.team.characters[position]?.preview_image_data_url : null;
              const duplicate = slot.id != null && duplicateIds.get(entry.playerId)?.has(slot.id);
              const warningRing = unrecognized ? "inset-ring-2 inset-ring-danger" : duplicate ? "inset-ring-2 inset-ring-warning" : "";
              return <li key={position} className="min-w-0">
                <button type="button" id={`bulk-result-${entry.cell}-slot-${position}`}
                  disabled={busyNow} aria-label={`ROUND ${entry.round} 配置 ${position + 1} ${name}を編集`}
                  onClick={() => showSlot(entry.cell, position)}
                  className={`control-focus flex w-full min-w-0 flex-col items-center gap-1 rounded border border-control-line bg-surface p-1 text-xs text-content enabled:hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50 ${warningRing}`}>
                  <span>{position + 1}</span>
                  <AnalysisCharacterCrop imageUrl={slot.id === EMPTY_SLOT ? null : preview || registrationCharacterImageUrl(slot, info)}
                    alt={preview ? `配置 ${position + 1} の切り出し画像` : name}
                    fallback={slot.id === EMPTY_SLOT ? "空き枠" : "画像なし"} className="aspect-square w-full rounded" />
                  <span title={collection}
                    className={`flex h-9 w-full shrink-0 items-center justify-center break-all rounded px-0.5 text-center text-[11px] leading-3 ${collectionBadgeClass(slot.collection_level)}`}>
                    {slot.collection_level === "none" ? "なし" : collection}
                  </span>
                  <span className={`max-w-full break-all ${unrecognized ? "font-bold text-danger" : ""}`}>{name}</span>
                  {result && edits[entry.cell]?.[position]?.rechecked === result && <span className="text-link-bright">再認識</span>}
                  {duplicate && <span className="text-warning-emphasis">重複</span>}
                </button>
              </li>;
            })}</ol>
            <footer className="mt-auto flex flex-col items-start gap-1 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" className="control-focus rounded text-link-bright underline" onClick={() => inspect(card)}>元画像・プレビュー</button>
                <label className={busyNow ? "text-link-bright opacity-50" : "cursor-pointer rounded text-link-bright underline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"}>画像を差し替えて再解析
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busyNow}
                    onChange={event => { const file = event.currentTarget.files?.[0]; if (file) replace(entry.cell, file); event.currentTarget.value = ""; }} />
                </label>
              </div>
              <label className="inline-flex min-h-8 items-center gap-1.5">
                <input type="checkbox" className="control-focus shrink-0 accent-focus" disabled={busyNow || !ready(card)} checked={Boolean(confirmed[entry.cell])}
                  onChange={event => setConfirmed(current => ({ ...current, [entry.cell]: event.target.checked }))} />
                この編成を確認済みにする
              </label>
            </footer>
          </article>;
        })}</div>
      </section>;
    })}
    <section className="space-y-3 rounded-xl border border-line p-4">
      <button type="button" className={control} disabled={busyNow || !allReady || allConfirmed}
        onClick={() => setConfirmed(Object.fromEntries(cards.map(card => [card.entry.cell, true])))}>
        {imageCount}編成を確認済みにする
      </button>
      {existing.length > 0 && <div className="space-y-2 text-sm text-warning-emphasis">
        <p>{phaseLabel}編成が登録済みの枠 · {existing.map(target => label(target.number)).join("、")}</p>
        <label><input type="checkbox" className="control-focus accent-focus" checked={overwrite} disabled={busyNow} onChange={event => setOverwrite(event.target.checked)} /> 登録済み{phaseLabel}編成の変更を確認しました</label>
      </div>}
      <button type="button" className="control-focus rounded-lg border border-emerald-400 bg-emerald-700 px-4 py-2 font-semibold text-on-action enabled:hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={busyNow || rechecking || !allConfirmed || (existing.length > 0 && !overwrite)} onClick={save}>
        {operation === "save" ? "保存中…" : imageCount + "編成を一括保存"}
      </button>
      {!selected && error && <p role="alert" className="text-danger-bright">{error}</p>}
    </section>
    {selected && picked && chosen && <Dialog.Root open onOpenChange={open => { if (!open) closeSlot(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim/75" />
        <Dialog.Content aria-describedby={askForTemplate ? "bulk-template-description" : undefined}
          className="fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[min(94vw,34rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border border-line-strong bg-dialog p-4 text-content">
      <div className="space-y-3">
        <Dialog.Title className="text-lg font-bold">{askForTemplate ? "テンプレートに追加しますか？"
          : `${label(picked.entry.targetNumber)} · ROUND ${picked.entry.round} · 配置 ${selected.position + 1}`}</Dialog.Title>
        {slotNotice && <p role={slotNotice.type === "error" ? "alert" : "status"}
          className={slotNotice.type === "error" ? "text-danger-bright" : "text-success-bright"}>{slotNotice.text}</p>}
        {chosenPreview && <AnalysisCharacterCrop imageUrl={chosenPreview} alt="元画像から切り出したキャラクター"
          fallback="画像なし" className="size-28 rounded-lg" />}
        {askForTemplate && templateId != null ? <>
          <p id="bulk-template-description" className="text-sm">{characterName(templateId)}のテンプレートとしてこの画像を保存します。編成の保存とは別に反映されます。</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={control} disabled={busyNow}
              onClick={() => registerTemplate(picked.entry, selected.position, templateId, true)}>
              {operation === "template" ? "追加中…" : "追加して閉じる"}
            </button>
            <button type="button" className={control} disabled={busyNow} onClick={finishClosingSlot}>追加せず閉じる</button>
            <button type="button" className={control} disabled={busyNow} onClick={() => { setSlotNotice(null); setAskForTemplate(false); }}>編集に戻る</button>
          </div>
        </> : <>
        <fieldset disabled={busyNow} className="min-w-0">
        <CharacterSearchSelect id="bulk-character-edit" characters={characters} value={chosen.id}
          error={chosen.id == null} placeholder="未判定"
          onChange={id => {
            changedInDialog.current = true;
            if (id === chosen.id) return;
            setSlotNotice(null);
            updateSlot(selected.cell, selected.position,
              { id, collection_level: chosen.id === EMPTY_SLOT ? "unknown" : chosen.collection_level });
          }} />
        </fieldset>
        <label className="grid gap-1 text-sm">コレクション
          <select aria-label="コレクション" className={"control-focus rounded-lg border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50 " + collectionSelectClass(chosen.collection_level)} disabled={busyNow || chosen.id === EMPTY_SLOT}
            value={chosen.id === EMPTY_SLOT ? "" : chosen.collection_level ?? "unknown"}
            onChange={event => updateSlot(selected.cell, selected.position, { id: chosen.id, collection_level: event.target.value })}>
            {chosen.id === EMPTY_SLOT ? <option value="">空き枠</option> :
              COLLECTION_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          {canAdopt && <button type="button" className={control} disabled={busyNow}
            onClick={() => rerunSlot(picked.entry, selected.position)}>{operation === "crop" ? "再認識中…" : "この枠を再認識"}</button>}
          {originalSlot?.id != null && templateId != null &&
            <button type="button" className={control} disabled={busyNow} onClick={() => registerTemplate(picked.entry, selected.position, templateId, false)}>
              {operation === "template" ? "追加中…" : "テンプレートを追加"}
            </button>}
        </div>
        {canAdopt && rerun && <div className="space-y-2 rounded-lg border border-line p-2">
          <p>再認識候補 {characterName(rerun.predicted_id)}</p>
          {rerun.predicted_id != null && known.has(rerun.predicted_id) && rerun.predicted_id !== chosen.id &&
            <button type="button" className={control} disabled={busyNow} onClick={() => {
              if (rerun.predicted_id == null) return;
              rememberTemplateDecision(picked.entry, selected.position, rerun.predicted_id);
              updateSlot(selected.cell, selected.position, { id: rerun.predicted_id, collection_level: chosen.collection_level });
            }}>この候補を採用</button>}
        </div>}
        <div className="flex flex-wrap gap-2">
          {user?.role === "admin" && <Link href="/admin" target="_blank" rel="noreferrer" className={control}>管理画面で新キャラを登録</Link>}
          <button type="button" className={control} disabled={operation === "template"} onClick={closeSlot}>閉じる</button>
        </div>
        </>}
      </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
  </section>;
}
