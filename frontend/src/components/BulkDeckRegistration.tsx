"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEventHandler } from "react";
import { Check } from "lucide-react";
import { useI18n } from "../i18n/I18nProvider";
import { localizePath } from "../i18n/config";
import {
  assessDeckAssignments, compareFrames, groupFrames, type Pair, type Round,
} from "../lib/bulkDeckGrouping";
import { scanDeckFile, type ScannedDeckFrame } from "../lib/bulkDeckImage";
import { BULK_DECK_CALIBRATION } from "../lib/bulkDeckProfile";
import { useBulkDeckAnalysis, type BulkDeckAssignment } from "../hooks/useBulkDeckAnalysis";
import BulkDeckResults from "./BulkDeckResults";
import { bulkDeckPhaseLabel, bulkDeckQuery, type BulkDeckPhase } from "../lib/bulkDeckScope";
import { useCommanderAvatars } from "@/hooks/useCommanderAvatars";
import { useAuth } from "../context/AuthContext";
import { BULK_MATCH_ENABLED, confirmedDeckProfiles } from "../lib/bulkMatchTypes";

const ROUNDS = [1, 2, 3, 4, 5] as const;
const ACCEPT = "image/png,image/jpeg,image/webp";
const DRAG_TYPE = "application/x-nikke-deck-frame";
const control = "bulk-deck-button control-focus";
const swapControl = "control-focus relative block w-full rounded-md p-2 text-left text-xs text-content aria-pressed:inset-ring-2 aria-pressed:inset-ring-selection-line";
const blank = (length: number) => Array<number | null>(length).fill(null);
const caption = (n: number) => "ROUND " + String(n).padStart(2, "0");

export type RegisteredDeckTarget = {
  number: number;
  position: number;
  id: number;
  icon_url: string | null;
  private_name: string | null;
  has_deck: boolean;
};
type Item = { file: File; frame: ScannedDeckFrame };
type Selection = { cell: number } | { unassigned: number };

function Preview({ blob, label, enlarged }: { blob: Blob | null; label: string; enlarged?: boolean }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob) { setUrl(""); return; }
    const value = URL.createObjectURL(blob);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [blob]);
  return url ? <img src={url} alt={label} draggable={false}
    className={enlarged ? "mx-auto max-h-[75dvh] max-w-full object-contain" : "block w-full max-h-36 object-contain"}
    loading={enlarged ? "eager" : "lazy"} /> : <span className="py-5 text-xs text-subtle">プレビューなし</span>;
}

function Inspect({ item, characters, close }: { item: Item; characters: string[] | null; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [original, setOriginal] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }}
    className="fixed inset-0 m-auto w-[min(96vw,70rem)] max-h-[95dvh] rounded-xl bg-surface p-4 text-heading backdrop:bg-scrim/80">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p>画像 {item.frame.index + 1}</p>
      <button type="button" className={control} onClick={() => setOriginal(!original)}>
        {original ? "確認用モーダルを表示" : "元スクリーンショットを表示"}
      </button>
      <button type="button" className={control} onClick={close}>閉じる</button>
    </div>
    <div className={characters ? "grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]" : ""}>
      <Preview blob={original ? item.file : item.frame.preview} label={original ? "元スクリーンショット" : "確認用モーダル"} enlarged />
      {characters && <section className="space-y-2 rounded-lg border border-line p-3 text-sm">
        <h3 className="font-semibold">編成の確認結果</h3>
        <ol className="list-inside list-decimal space-y-1">{characters.map((name, index) => <li key={index}>{name}</li>)}</ol>
      </section>}
    </div>
  </dialog>;
}

export function BulkDeckReview({ tournamentId, group, targets, champion, phase, revision, back }: {
  tournamentId: number; group: number; targets: RegisteredDeckTarget[]; champion: boolean; phase: BulkDeckPhase; revision: string; back: string;
}) {
  const { user, token } = useAuth();
  const avatars=useCommanderAvatars(tournamentId);
  const playerCount = targets.length;
  const imageCount = playerCount * ROUNDS.length;
  const [items, setItems] = useState<Item[]>([]);
  const [grid, setGrid] = useState(() => blank(imageCount));
  const [scanNotes, setScanNotes] = useState<Record<number, string>>({});
  const [overrides, setOverrides] = useState<Record<number, Round>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inspection, setInspection] = useState<number | null>(null);
  const [comparisonCharacters, setComparisonCharacters] = useState<string[] | null>(null);
  const [rowMoveNotice, setRowMoveNotice] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [anomalyConfirmed, setAnomalyConfirmed] = useState(false);
  const analysis = useBulkDeckAnalysis(tournamentId, group, phase, revision, imageCount);
  const locked = analysis.batch.length > 0;
  const [saved, setSaved] = useState(false);
  const [referenceNotice, setReferenceNotice] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const reviewBusyRef = useRef(false);
  const [recheckBusy, setRecheckBusy] = useState(false);
  const recheckBusyRef = useRef(false);
  const changeRecheckBusy = useCallback((value: boolean) => {
    recheckBusyRef.current = value;
    setRecheckBusy(value);
  }, []);
  const successes = Object.values(analysis.results).filter(result => result?.status === "success").length;
  const failures = Object.values(analysis.results).filter(result => result?.status === "failure").length;
  const pending = analysis.batch.length - successes - failures;
  const progressPanel = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  const rowHeaders = useRef<(HTMLTableCellElement | null)[]>([]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (locked) progressPanel.current?.scrollIntoView({ block: "start" });
  }, [locked]);

  const [pairs, setPairs] = useState<Pair[]>([]);
  const validation = useMemo(() => assessDeckAssignments(items.map(item => item.frame), grid, pairs, overrides, scanNotes,
    BULK_DECK_CALIBRATION, playerCount), [items, grid, pairs, overrides, scanNotes, playerCount]);
  const unassigned = items.filter(({ frame }) => !grid.includes(frame.index));
  const targetNumberLabel = (number: number) => (champion ? "対抗戦枠 " : "シード ") + number;
  const targetLabel = (i: number) => targetNumberLabel(targets[i].number);

  function invalidate() {
    setConfirmed(false);
    setAnomalyConfirmed(false);
    setRowMoveNotice("");
  }

  async function localCapture() {
    if (!BULK_MATCH_ENABLED || !user || !token) return undefined;
    try {
      const [{ extractMatchProfile }, storage, {loadMatchDigitBank}] = await Promise.all([
        import("../lib/bulkMatchImage"), import("../lib/bulkMatchStorage"), import("../lib/bulkMatchDigitBank"),
      ]);
      const session = storage.referenceSession(user.id, token);
      if (!session.active()) return undefined;
      const bank = await loadMatchDigitBank();
      if (!session.active()) return undefined;
      return (bitmap: Parameters<typeof extractMatchProfile>[0], geometry: Parameters<typeof extractMatchProfile>[1]) =>
        extractMatchProfile(bitmap, geometry, bank?.templates ?? [], bank?.version);
    } catch {
      return undefined;
    }
  }

  async function choose(files: File[]) {
    if (running.current || locked) return;
    if (files.length !== imageCount) {
      invalidate();
      setMessage(`${files.length}枚が選択されました。必要枚数は${imageCount}枚です。`
        + (items.length ? " 前の画像を表示しています。解析する場合は割当を再確認してください。" : ""));
      return;
    }
    running.current = true;
    setLoading(true); setProgress(0); setMessage(""); setSelection(null); setInspection(null); invalidate();
    try {
      const batch: Item[] = [];
      const capture = await localCapture();
      for (const [index, file] of files.entries()) {
        if (!mounted.current) return;
        batch.push({ file, frame: await scanDeckFile(file, index, capture) });
        if (mounted.current) setProgress(index + 1);
      }
      if (!mounted.current) return;
      const frames = batch.map(item => item.frame);
      const comparison = compareFrames(frames);
      const grouped = groupFrames(frames, comparison, BULK_DECK_CALIBRATION, playerCount);
      setPairs(comparison);
      setItems(batch); setOverrides({}); setScanNotes(grouped.reviews);
      setGrid(grouped.groups.length === playerCount ? grouped.groups.flat() : blank(imageCount));
    } catch {
      if (mounted.current) setMessage("画像の取り込みに失敗しました。もう一度選択してください。"
        + (items.length ? " 前の画像を表示しています。解析する場合は割当を再確認してください。" : ""));
    } finally {
      running.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  async function replace(index: number, file: File) {
    if (running.current || locked) return;
    running.current = true;
    setLoading(true); setMessage(""); invalidate();
    try {
      const frame = await scanDeckFile(file, index, await localCapture());
      if (!mounted.current) return;
      const nextItems = items.map(item => item.frame.index === index ? { file, frame } : item);
      const comparison = compareFrames(nextItems.map(item => item.frame));
      setItems(nextItems);
      setPairs(comparison);
      setOverrides(current => { const next = { ...current }; delete next[index]; return next; });
      setScanNotes(current => { const next = { ...current }; delete next[index]; return next; });
      setMessage("画像 " + (index + 1) + " を差し替えました。ROUNDと並びを再確認してください。");
    } catch {
      if (mounted.current) setMessage("画像の差し替えに失敗しました。前の画像を保持しました。再試行できます。");
    } finally {
      running.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  async function replaceResult(cell: number, file: File) {
    const index = grid[cell];
    const entry = analysis.batch.find(item => item.cell === cell);
    if (index == null || !entry || analysis.busy || running.current) return false;
    running.current = true;
    try {
      const frame = await scanDeckFile(file, index, await localCapture());
      if (!mounted.current) return false;
      if (frame.status !== "valid") throw new Error("画像を差し替えられません。 " + frame.issues.join("、"));
      if (frame.round != null && frame.round !== entry.round) throw new Error(caption(entry.round) + " の画像を選択してください。");
      const nextItems = items.map(item => item.frame.index === index ? { file, frame } : item);
      const frames = nextItems.map(item => item.frame);
      const nextPairs = compareFrames(frames);
      const nextOverrides = { ...overrides };
      delete nextOverrides[index];
      if (frame.round == null) nextOverrides[index] = entry.round;
      const nextNotes = { ...scanNotes };
      delete nextNotes[index];
      const check = assessDeckAssignments(frames, grid, nextPairs, nextOverrides, nextNotes, BULK_DECK_CALIBRATION, playerCount);
      if (!check.ready) throw new Error("重複または割当との不一致があります。差し替え画像を確認してください。");
      const row = Math.floor(cell / ROUNDS.length) + 1;
      const warnings = check.warnings.filter(note => !validation.warnings.includes(note)
        || new RegExp(`(?:画像 ${index + 1}|枠 ${row}|と ${row})(?:\\D|$)`).test(note));
      if (warnings.length && !window.confirm("元画像を確認し、この枠に差し替えますか？\n" + warnings.join("\n"))) return false;
      if (!await analysis.replaceAndAnalyze(cell, file) || !mounted.current) return false;
      setItems(nextItems); setPairs(nextPairs); setOverrides(nextOverrides); setScanNotes(nextNotes);
      return true;
    } finally {
      running.current = false;
    }
  }

  function completeSave(receipt: { saved: number; players: readonly { player_id: number; teams: unknown }[] }) {
    if (BULK_MATCH_ENABLED && user && token) {
      // The assignment uses the final confirmed batch, including its latest
      // file replacements. Keep only compact feature arrays in the async job.
      const confirmed = confirmedDeckProfiles(analysis.batch,items);
      const scope = {tournamentId,group,phase,requestRevision:revision,saved:receipt.saved,
        expected:imageCount,players:receipt.players};
      const accountId=user.id, sessionToken=token;
      void import("../lib/bulkMatchStorage").then(storage =>
        storage.retainSavedDeckReferences(storage.referenceSession(accountId,sessionToken),scope,confirmed))
        .then(count => {
          if (mounted.current) setReferenceNotice(count ? `このブラウザに照合参照を ${count} 件追加しました。`
            : "追加する照合参照はありませんでした。");
        })
        .catch(() => {
          if (mounted.current) setReferenceNotice("照合参照の端末保存に失敗しました。編成は登録済みです。");
        });
    }
    setSaved(true);
    setInspection(null);
    analysis.clear();
    setItems([]); setGrid(blank(imageCount)); setPairs([]); setOverrides({}); setScanNotes({});
  }

  function exchange(from: Selection, destination: number) {
    if (running.current || locked) return;
    setGrid(current => {
      const picked = "cell" in from ? current[from.cell] : from.unassigned;
      if (picked == null || ("unassigned" in from && current.includes(picked))) return current;
      const next = current.slice();
      if ("cell" in from) next[from.cell] = current[destination];
      next[destination] = picked;
      return next;
    });
    setSelection(null); invalidate();
  }

  function selectCell(cell: number) {
    if (locked) return;
    if (selection) { exchange(selection, cell); return; }
    if (grid[cell] != null) setSelection({ cell });
  }

  function moveRow(row: number, direction: -1 | 1) {
    const destination = row + direction;
    if (running.current || locked || destination < 0 || destination >= targets.length) return;
    setGrid(current => {
      const next = current.slice();
      for (let col = 0; col < ROUNDS.length; col++) {
        const a = row * ROUNDS.length + col, b = destination * ROUNDS.length + col;
        [next[a], next[b]] = [next[b], next[a]];
      }
      return next;
    });
    setSelection(null); invalidate();
    setRowMoveNotice(`${targetLabel(row)}と${targetLabel(destination)}の編成を入れ替えました。`);
    const header = rowHeaders.current[destination];
    const nextButton = header?.querySelector<HTMLButtonElement>(`button[data-direction="${direction}"]:enabled`);
    (nextButton ?? header?.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
  }

  function drag(event: React.DragEvent, source: Selection) {
    if (loading || locked) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(DRAG_TYPE, "cell" in source ? "cell:" + source.cell : "image:" + source.unassigned);
  }

  function allowDrop(event: React.DragEvent) {
    if (!loading && !locked && event.dataTransfer.types.includes(DRAG_TYPE)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  }

  function dropFrame(event: React.DragEvent, cell: number) {
    const match = /^(cell|image):([0-9]{1,2})$/.exec(event.dataTransfer.getData(DRAG_TYPE));
    if (loading || locked || !match || Number(match[2]) >= imageCount) return;
    event.preventDefault();
    const index = Number(match[2]);
    exchange(match[1] === "cell" ? { cell: index } : { unassigned: index }, cell);
  }

  function startAnalysis() {
    if (running.current || locked || !validation.ready || !confirmed || (validation.warnings.length && !anomalyConfirmed)) return;
    const entries: BulkDeckAssignment[] = [];
    for (const [cell, index] of grid.entries()) {
      const target = targets[Math.floor(cell / ROUNDS.length)];
      const item = index == null ? null : items.find(item => item.frame.index === index);
      if (!target || !item) return;
      entries.push({ cell, file: item.file, playerId: target.id, targetNumber: target.number, round: ROUNDS[cell % ROUNDS.length] });
    }
    setSelection(null);
    analysis.start(entries);
  }

  function itemControls(item: Item) {
    const id = item.frame.index;
    return <div className="flex flex-wrap items-center gap-2 p-2 text-xs">
      <button type="button" className="control-focus rounded text-link-bright underline" onClick={() => setInspection(id)}>拡大・元画像</button>
      {!locked && <label className="cursor-pointer rounded text-link-bright underline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">差し替え<input type="file" className="sr-only" accept={ACCEPT}
        onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void replace(id, file); event.currentTarget.value = ""; }} /></label>}
      <label>ROUND <select aria-label={"画像 " + (id + 1) + " のROUND"} className="control-focus rounded border border-control-line bg-field px-1 text-field-ink disabled:opacity-50" disabled={locked}
        value={overrides[id] ?? item.frame.round ?? ""} onChange={event => {
          const value = Number(event.target.value) as Round;
          setOverrides(current => {
            const next = { ...current }; if (value) next[id] = value; else delete next[id]; return next;
          });
          invalidate();
        }}>
        {!item.frame.round && <option value="">未判定</option>}
        {ROUNDS.map(round => <option key={round} value={round}>{round}</option>)}
      </select></label>
      <span className="text-subtle">自動判定 {item.frame.round ? caption(item.frame.round) : "未判定"}</span>
    </div>;
  }

  if (saved) return <section role="status" className="space-y-3 rounded-xl border border-emerald-600 bg-success-surface p-4 text-success-emphasis">
    {referenceNotice && <p>{referenceNotice}</p>}
    <p className="font-bold">{playerCount}人分の{bulkDeckPhaseLabel(phase, champion)}編成{imageCount}件を保存しました。</p>
    <a href={back} className="control-focus inline-block rounded underline">大会・タブへ戻る</a>
  </section>;

  return <div className="min-w-0 space-y-5 text-content">
    {!locked && <section className="rounded-xl border border-line bg-surface-inset p-4">
      <p>編成画像{imageCount}枚を読み込み、プレイヤーごとに5枚を確認します。登録先の枠はご自身で確認してください。</p>
      <p className="mt-1 text-sm text-subtle">画像の振り分けはブラウザ内で行います。</p>
      <label className="mt-4 block cursor-pointer rounded-xl border-2 border-dashed border-control-line p-4"
        onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); if (event.dataTransfer.files.length) void choose(Array.from(event.dataTransfer.files)); }}>
        編成画像を{imageCount}枚選択、またはドロップ
        <input className="control-focus mt-2 block max-w-full rounded-lg text-content-soft file:rounded-lg file:border file:border-control-line file:bg-surface-raised file:px-3 file:py-1.5 file:text-field-ink disabled:opacity-50" type="file" multiple accept={ACCEPT} disabled={loading || locked}
          onChange={event => { if (event.currentTarget.files?.length) void choose(Array.from(event.currentTarget.files)); event.currentTarget.value = ""; }} />
      </label>
      {loading && <p role="status" className="mt-3">画像を処理しています · {progress}/{imageCount}</p>}
      {message && <p role="status" className="mt-3 rounded-lg border border-amber-500/60 bg-warning-surface/50 p-3 text-warning-emphasis">{message}</p>}
    </section>}

    {items.length > 0 && <fieldset disabled={loading} className="w-full min-w-0 space-y-4">
      <div className="rounded-xl border border-line p-4">
        <p className="font-semibold">割当済み {validation.filled}/{imageCount} · 未割当 {unassigned.length}</p>
        <ul className="mt-2 flex flex-wrap gap-2 text-sm">
          {ROUNDS.map((round, i) => <li key={round} className={validation.counts[i] === playerCount ? "text-muted" : "text-warning-emphasis"}>
            {caption(round)} · {validation.counts[i]}/{playerCount}
          </li>)}
        </ul>
        {!!validation.duplicates.length && <p role="alert" className="mt-2 text-warning-emphasis">同じファイルが重複 · 画像 {validation.duplicates.map(id => id + 1).join("、")}</p>}
        {!!validation.failures.length && <div role="alert" className="mt-2 text-warning-emphasis">
          <p>解析できない画像があります。対応する編成画像に差し替えてください。</p>
          <ul>{validation.failures.map(frame => <li key={frame.index}>画像 {frame.index + 1} · {frame.issues.join("、")}</li>)}</ul>
        </div>}
        {!!validation.roundProblems.length && <p role="alert" className="mt-2 text-warning-emphasis">列とROUNDが一致しない画像、またはROUND未判定の画像があります。</p>}
        {!!validation.warnings.length && <details className="mt-2 text-sm text-warning-emphasis">
          <summary className="control-focus rounded">要確認 {validation.warnings.length}件</summary><ul>{validation.warnings.map(note => <li key={note}>{note}</li>)}</ul>
        </details>}
      </div>

      {locked ? <div ref={progressPanel} className="scroll-mt-4 space-y-2 rounded-xl border border-line p-4">
        <p role="status" aria-live="polite" className="font-semibold">解析 {successes + failures}/{imageCount} · 成功 {successes} · 失敗 {failures} · 未処理 {Math.max(0, pending - (analysis.current && !analysis.results[analysis.current.cell] ? 1 : 0))}</p>
        {analysis.current && <p>{targetNumberLabel(analysis.current.targetNumber)} · {caption(analysis.current.round)} を解析中</p>}
        {analysis.waiting && <p className="text-sm text-warning-emphasis">サーバーが混み合っています。少し待って次の画像に進みます。</p>}
        {analysis.cancelled && <p className="text-sm text-warning-emphasis">送信を停止しました。成功済みの結果を保持しました。処理中だった画像はサーバーで完了まで動く場合があります。</p>}
        {analysis.paused && <div role="alert" className="space-y-1 text-sm text-warning-emphasis">
          <p>解析を一時停止しました。{analysis.paused}</p>
          <p>別タブでログインや大会の状態を確認し、問題を解消してから再開してください。認識結果はこの画面に保持されています。</p>
        </div>}
        <div className="flex flex-wrap gap-2">
          {analysis.busy ? <button type="button" className={control} onClick={analysis.cancel}>解析をキャンセル</button> : <>
            {pending > 0 && <button type="button" className={control} disabled={reviewBusy || recheckBusy}
              onClick={() => { if (!reviewBusyRef.current && !recheckBusyRef.current) analysis.resume(); }}>未処理の画像を解析</button>}
            {failures > 0 && <button type="button" className={control} disabled={reviewBusy || recheckBusy}
              onClick={() => { if (!reviewBusyRef.current && !recheckBusyRef.current) analysis.retryFailed(); }}>失敗した画像だけ再解析</button>}
            <button type="button" className={control} disabled={reviewBusy || recheckBusy} onClick={() => {
              if (reviewBusyRef.current || recheckBusyRef.current) return;
              if (!window.confirm("解析結果を破棄して割当の編集に戻りますか？")) return;
              analysis.clear();
              invalidate();
            }}>割当の編集に戻る</button>
          </>}
        </div>
      </div> : <div className="flex flex-wrap items-center gap-2">
        <p className="basis-full text-sm text-muted">▲▼で編成5枚を隣の枠と入れ替えられます。</p>
        <p role="status" className="sr-only">{rowMoveNotice}</p>
        <p role="status" className="text-sm text-subtle">{selection ? "移動先を選んでください。" : <>
          画像を選んでから移動先をタップすると交換できます。<span className="hidden lg:inline"> ドラッグでも交換できます。</span>
        </>}</p>
        {selection && <button type="button" className={control} onClick={() => setSelection(null)}>選択解除</button>}
      </div>}

      {!locked && <div className="lg:overflow-hidden lg:rounded-xl lg:border lg:border-line">
        <table role="table" aria-label="指揮官別の編成画像" className="block w-full table-fixed text-left lg:table">
          <thead role="rowgroup" className="sr-only bg-surface text-xs lg:not-sr-only lg:table-header-group">
            <tr role="row"><th role="columnheader" scope="col" className="w-32 p-3">登録先</th>{ROUNDS.map(round =>
              <th key={round} role="columnheader" scope="col" className="p-3">{caption(round)}</th>)}</tr>
          </thead>
          <tbody role="rowgroup" className="block space-y-4 lg:table-row-group lg:space-y-0">
            {targets.map((target, row) => <tr key={target.id} role="row"
              className="grid grid-cols-2 gap-2 rounded-xl border border-line p-2 align-top lg:table-row lg:rounded-none lg:border-0 lg:border-t lg:p-0">
            <th role="rowheader" scope="row" className="col-span-2 block min-w-0 p-2 lg:table-cell lg:p-3"
              ref={header => { rowHeaders.current[row] = header; }}>
              <div className="flex items-start justify-between gap-2 lg:flex-col">
                <div className="min-w-0">
                  {avatars.resolve(target.id,target.icon_url) && <CommanderAvatarImage src={avatars.resolve(target.id,target.icon_url)} fallback={target.icon_url} alt="" className="mb-2 h-10 w-10 rounded-full object-cover" />}
                  <span className="text-sm">{targetLabel(row)}</span>
                  {target.private_name && <span dir="auto" className="block break-all text-xs font-normal text-muted">{target.private_name}</span>}
                </div>
                <div className="flex shrink-0 gap-1">
                  {([-1, 1] as const).map(direction => {
                    const label = direction === -1 ? "一つ上へ移動" : "一つ下へ移動";
                    return <button key={direction} type="button" data-direction={direction}
                      aria-label={`${targetLabel(row)}の編成5枚を${label}`} title={label}
                      className={control + " min-h-11 min-w-11 px-0"}
                      disabled={locked || row + direction < 0 || row + direction >= targets.length} onClick={() => moveRow(row, direction)}>
                      {direction === -1 ? "▲" : "▼"}
                    </button>;
                  })}
                </div>
              </div>
            </th>
            {ROUNDS.map((round, col) => {
              const cell = row * 5 + col, index = grid[cell], item = index == null ? null : items[index];
              const active = selection && "cell" in selection && selection.cell === cell;
              const alert = validation.roundProblems.includes(cell) || (index != null && validation.duplicates.includes(index));
              return <td key={round} role="cell" className={"block min-w-0 rounded-lg border border-control-line align-top lg:table-cell lg:rounded-none lg:border-0 lg:border-l " + (active ? "bg-info-surface" : alert ? "bg-warning-surface/45" : "")}
                onDragEnter={allowDrop} onDragOver={allowDrop} onDrop={event => dropFrame(event, cell)}>
                <button type="button" aria-label={targetLabel(row) + " " + caption(round)} aria-pressed={Boolean(active)}
                  className={swapControl + " min-h-12"} draggable={Boolean(item) && !loading && !locked}
                  onClick={() => { if (locked && item) setInspection(item.frame.index); else selectCell(cell); }}
                  onDragStart={event => drag(event, { cell })}>
                  <span className="mb-1 block font-semibold text-muted lg:hidden">{caption(round)}</span>
                  {active && <Check aria-hidden="true" size={18} className="absolute top-1 right-1 rounded bg-info-surface p-0.5 text-highlight-bright" />}
                  {item ? <><Preview blob={item.frame.preview} label={"編成画像 " + (item.frame.index + 1)} />
                    <span className="block pt-1">画像 {item.frame.index + 1}{alert ? " · 要確認" : ""}</span></> : "未割当"}
                </button>
                {item && itemControls(item)}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>}

      {unassigned.length > 0 && <section>
        <h2 className="mb-2 font-semibold">未割当の画像</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {unassigned.map(item => {
            const id = item.frame.index;
            const active = selection && "unassigned" in selection && selection.unassigned === id;
            return <section key={id} className={"rounded-xl border border-control-line " + (active ? "bg-info-surface" : "")}>
              <button type="button" className={swapControl} aria-pressed={Boolean(active)}
                draggable={!loading} onClick={() => setSelection({ unassigned: id })}
                onDragStart={event => drag(event, { unassigned: id })}>
                {active && <Check aria-hidden="true" size={18} className="absolute top-1 right-1 rounded bg-info-surface p-0.5 text-highlight-bright" />}
                <Preview blob={item.frame.preview} label={"未割当の編成画像 " + (id + 1)} />
                画像 {id + 1} · {scanNotes[id] ?? "割当先を選択してください"}
              </button>
              {itemControls(item)}
            </section>;
          })}
        </div>
      </section>}

      {!locked && <section className="space-y-3 rounded-xl border border-line p-4">
        <label className="block text-sm"><input className="control-focus accent-focus" type="checkbox" checked={confirmed} disabled={!validation.ready}
          onChange={event => setConfirmed(event.target.checked)} /> トーナメント位置と{playerCount}人分の編成の対応を確認しました</label>
        {!!validation.warnings.length && <label className="block text-sm"><input className="control-focus accent-focus" type="checkbox" checked={anomalyConfirmed} disabled={!validation.ready}
          onChange={event => setAnomalyConfirmed(event.target.checked)} /> 要確認の画像も元画像で確認しました</label>}
        <button type="button" className="control-focus rounded-lg border border-blue-400 bg-action px-4 py-2 text-sm font-bold text-on-action enabled:hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={!validation.ready || !confirmed || (!!validation.warnings.length && !anomalyConfirmed)}
          onClick={startAnalysis}>AIで解析する</button>
        <p className="text-sm text-subtle">押すと、画像を1枚ずつ送信してキャラクターを認識します。</p>
      </section>}
    </fieldset>}
    {locked && <BulkDeckResults tournamentId={tournamentId} group={group} champion={champion} targets={targets} phase={phase} revision={revision}
      batch={analysis.batch} results={analysis.results} busy={analysis.busy}
      inspecting={(cell, characters) => { setComparisonCharacters(characters); setInspection(grid[cell]); }}
      onReplace={replaceResult} onSaved={completeSave}
      onOperationChange={value => { reviewBusyRef.current = value; setReviewBusy(value); }}
      onRecheckChange={changeRecheckBusy} />}
    {inspection != null && items[inspection] && <Inspect item={items[inspection]} characters={comparisonCharacters}
      close={() => { setInspection(null); setComparisonCharacters(null); }} />}
  </div>;
}

export default function BulkDeckRegistrationLink({ tournamentId, group, phase = "initial", champion = false, onClick }: {
  tournamentId: number; group: number; phase?: BulkDeckPhase; champion?: boolean; onClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { locale } = useI18n();
  const query = bulkDeckQuery(phase);
  query.set("group", String(group));
  return <a href={localizePath("/tournament/" + tournamentId + "/bulk-decks", locale) + "?" + query}
    onClick={onClick}
    className="inline-block rounded-lg bg-surface-raised px-4 py-2 text-sm font-bold text-heading">{bulkDeckPhaseLabel(phase, champion)}編成一括登録</a>;
}
