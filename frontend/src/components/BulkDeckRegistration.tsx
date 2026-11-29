"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { localizePath } from "../i18n/config";
import {
  compareFrames, groupFrames, type Pair, type Round,
} from "../lib/bulkDeckGrouping";
import { scanDeckFile, type ScannedDeckFrame } from "../lib/bulkDeckImage";
import { BULK_DECK_CALIBRATION, BULK_DECK_PROFILE } from "../lib/bulkDeckProfile";

const PLAYER_COUNT = 8;
const ROUNDS = [1, 2, 3, 4, 5] as const;
const IMAGE_COUNT = PLAYER_COUNT * ROUNDS.length;
const ACCEPT = "image/png,image/jpeg,image/webp";
const DRAG_TYPE = "application/x-nikke-deck-frame";
const control = "rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm disabled:opacity-45";
const primary = "rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold disabled:opacity-45";
const blank = () => Array.from({ length: IMAGE_COUNT }, () => null as number | null);
const caption = (n: number) => "ROUND " + String(n).padStart(2, "0");

export type RegisteredDeckTarget = {
  number: number;
  id: number;
  icon_url: string | null;
  private_name: string | null;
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
    loading={enlarged ? "eager" : "lazy"} /> : <span className="py-5 text-xs text-slate-400">プレビューなし</span>;
}

function Inspect({ item, close }: { item: Item; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [original, setOriginal] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }}
    className="fixed inset-0 m-auto w-[min(96vw,70rem)] max-h-[95dvh] rounded-xl bg-slate-900 p-4 text-white backdrop:bg-black/80">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p>画像 {item.frame.index + 1}</p>
      <button type="button" className={control} onClick={() => setOriginal(!original)}>
        {original ? "確認用モーダルを表示" : "元スクリーンショットを表示"}
      </button>
      <button type="button" className={control} onClick={close}>閉じる</button>
    </div>
    <Preview blob={original ? item.file : item.frame.preview} label={original ? "元スクリーンショット" : "確認用モーダル"} enlarged />
  </dialog>;
}

function assess(items: Item[], grid: (number | null)[], pairs: Pair[], overrides: Record<number, Round>, scanNotes: Record<number, string>) {
  const counts = ROUNDS.map(n => items.filter(({ frame }) => (overrides[frame.index] ?? frame.round) === n).length);
  const byId = new Map(items.map(({ frame }) => [frame.index, frame]));
  const slots = grid.filter((value): value is number => value != null);
  const digests = new Map<string, number[]>();
  for (const { frame } of items) if (frame.digest) digests.set(frame.digest, [...(digests.get(frame.digest) ?? []), frame.index]);
  const duplicates = Array.from(digests.values()).filter(ids => ids.length > 1).flat();
  const roundProblems = grid.flatMap((id, i) => {
    if (id == null) return [];
    const round = overrides[id] ?? byId.get(id)?.round;
    return round === ROUNDS[i % 5] ? [] : [i];
  });
  const failures = items.filter(({ frame }) => !frame.preview).map(({ frame }) => frame.index);
  const pairLookup = new Map(pairs.map(pair => [pair.first + ":" + pair.second, pair.regions]));
  const warnings = items.flatMap(({ frame }) => frame.issues.length ? ["画像 " + (frame.index + 1) + " · " + frame.issues.join("、")] : []);
  for (const id of slots) {
    if (/候補差|相互比較/.test(scanNotes[id] ?? "")) warnings.push("画像 " + (id + 1) + " · 自動割当を保留した画像");
  }
  for (let row = 0; row < PLAYER_COUNT; row++) {
    const members = grid.slice(row * 5, row * 5 + 5).filter((id): id is number => id != null);
    if (members.some((a, i) => members.slice(i + 1).some(b => {
      const result = pairLookup.get(Math.min(a, b) + ":" + Math.max(a, b));
      if (result?.commander.edges == null || result.commander.edges < BULK_DECK_CALIBRATION.threshold) return true;
      return (["title", "union"] as const).some(region => {
        const score = result[region].edges;
        const min = BULK_DECK_CALIBRATION.auxiliary[region];
        return score != null && min != null && score < min;
      });
    }))) warnings.push("枠 " + (row + 1) + " · 指揮官の相互照合に要確認");
  }
  return { counts, duplicates, roundProblems, failures, warnings, filled: slots.length,
    ready: items.length === IMAGE_COUNT && new Set(slots).size === IMAGE_COUNT &&
      counts.every(n => n === PLAYER_COUNT) && !duplicates.length && !roundProblems.length && !failures.length };
}

export function BulkDeckReview({ targets, champion }: { targets: RegisteredDeckTarget[]; champion: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [grid, setGrid] = useState(blank);
  const [scanNotes, setScanNotes] = useState<Record<number, string>>({});
  const [overrides, setOverrides] = useState<Record<number, Round>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [inspection, setInspection] = useState<number | null>(null);
  const [rowMoveNotice, setRowMoveNotice] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [anomalyConfirmed, setAnomalyConfirmed] = useState(false);
  const [finished, setFinished] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const rowHeaders = useRef<(HTMLTableCellElement | null)[]>([]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [pairs, setPairs] = useState<Pair[]>([]);
  const validation = useMemo(() => assess(items, grid, pairs, overrides, scanNotes), [items, grid, pairs, overrides, scanNotes]);
  const unassigned = items.filter(({ frame }) => !grid.includes(frame.index));
  const targetLabel = (i: number) => (champion ? "対抗戦枠 " : "シード ") + targets[i].number;

  function invalidate() {
    setConfirmed(false);
    setAnomalyConfirmed(false);
    setFinished(false);
    setRowMoveNotice("");
  }

  async function choose(files: File[]) {
    if (running.current) return;
    if (files.length !== IMAGE_COUNT) {
      setMessage(files.length + "枚が選択されました。必要枚数は40枚です。");
      return;
    }
    running.current = true;
    setLoading(true); setProgress(0); setMessage(""); setSelection(null); setInspection(null); invalidate();
    try {
      const batch: Item[] = [];
      for (const [index, file] of files.entries()) {
        if (!mounted.current) return;
        batch.push({ file, frame: await scanDeckFile(file, index, BULK_DECK_PROFILE) });
        if (mounted.current) setProgress(index + 1);
      }
      if (!mounted.current) return;
      const frames = batch.map(item => item.frame);
      const comparison = compareFrames(frames);
      const grouped = groupFrames(frames, comparison, BULK_DECK_CALIBRATION);
      setPairs(comparison);
      setItems(batch); setOverrides({}); setScanNotes(grouped.reviews);
      setGrid(grouped.groups.length === PLAYER_COUNT ? grouped.groups.flat() : blank());
    } finally {
      running.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  async function replace(index: number, file: File) {
    if (running.current) return;
    running.current = true;
    setLoading(true); setMessage(""); invalidate();
    try {
      const frame = await scanDeckFile(file, index, BULK_DECK_PROFILE);
      if (!mounted.current) return;
      const nextItems = items.map(item => item.frame.index === index ? { file, frame } : item);
      setItems(nextItems);
      setPairs(compareFrames(nextItems.map(item => item.frame)));
      setOverrides(current => { const next = { ...current }; delete next[index]; return next; });
      setScanNotes(current => { const next = { ...current }; delete next[index]; return next; });
      setMessage("画像 " + (index + 1) + " を差し替えました。ROUNDと並びを再確認してください。");
    } finally {
      running.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  function exchange(from: Selection, destination: number) {
    if (running.current) return;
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
    if (selection) { exchange(selection, cell); return; }
    if (grid[cell] != null) setSelection({ cell });
  }

  function moveRow(row: number, direction: -1 | 1) {
    const destination = row + direction;
    if (running.current || destination < 0 || destination >= targets.length) return;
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
    if (loading) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(DRAG_TYPE, "cell" in source ? "cell:" + source.cell : "image:" + source.unassigned);
  }

  function allowDrop(event: React.DragEvent) {
    if (!loading && event.dataTransfer.types.includes(DRAG_TYPE)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  }

  function dropFrame(event: React.DragEvent, cell: number) {
    const match = /^(cell|image):([0-9]{1,2})$/.exec(event.dataTransfer.getData(DRAG_TYPE));
    if (loading || !match || Number(match[2]) >= IMAGE_COUNT) return;
    event.preventDefault();
    const index = Number(match[2]);
    exchange(match[1] === "cell" ? { cell: index } : { unassigned: index }, cell);
  }

  function itemControls(item: Item) {
    const id = item.frame.index;
    return <div className="flex flex-wrap items-center gap-2 p-2 text-xs">
      <button type="button" className="underline" onClick={() => setInspection(id)}>拡大・元画像</button>
      <label className="cursor-pointer underline">差し替え<input type="file" className="sr-only" accept={ACCEPT}
        onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void replace(id, file); event.currentTarget.value = ""; }} /></label>
      <label>ROUND <select aria-label={"画像 " + (id + 1) + " のROUND"} className="rounded border border-slate-600 bg-slate-950"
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
    </div>;
  }

  return <div className="min-w-0 space-y-5">
    <section className="rounded-xl border border-slate-700 p-4">
      <p>編成画像40枚を読み込み、プレイヤーごとに5枚を確認します。登録先の枠はご自身で確認してください。</p>
      <p className="mt-1 text-sm text-slate-400">対応する撮影画面は検証済みの縦長レイアウトです。画像はブラウザ内で処理します。</p>
      <label className="mt-4 block cursor-pointer rounded-xl border-2 border-dashed border-slate-600 p-4"
        onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); if (event.dataTransfer.files.length) void choose(Array.from(event.dataTransfer.files)); }}>
        編成画像を40枚選択、またはドロップ
        <input className="mt-2 block max-w-full" type="file" multiple accept={ACCEPT} disabled={loading}
          onChange={event => { if (event.currentTarget.files?.length) void choose(Array.from(event.currentTarget.files)); event.currentTarget.value = ""; }} />
      </label>
      {loading && <p role="status" className="mt-3">画像を処理しています · {progress}/40</p>}
      {message && <p role="status" className="mt-3 text-amber-200">{message}</p>}
    </section>

    {items.length > 0 && <fieldset disabled={loading} className="w-full min-w-0 space-y-4">
      <div className="rounded-xl border border-slate-700 p-4">
        <p className="font-semibold">割当済み {validation.filled}/40 · 未割当 {unassigned.length}</p>
        <ul className="mt-2 flex flex-wrap gap-2 text-sm">
          {ROUNDS.map((round, i) => <li key={round} className={validation.counts[i] === 8 ? "text-slate-300" : "text-amber-200"}>
            {caption(round)} · {validation.counts[i]}/8
          </li>)}
        </ul>
        {!!validation.duplicates.length && <p role="alert" className="mt-2 text-amber-200">同じファイルが重複 · 画像 {validation.duplicates.map(id => id + 1).join("、")}</p>}
        {!!validation.failures.length && <p role="alert" className="mt-2 text-amber-200">画像を読み込めません · 画像 {validation.failures.map(id => id + 1).join("、")}</p>}
        {!!validation.roundProblems.length && <p role="alert" className="mt-2 text-amber-200">列とROUNDが一致しない画像、またはROUND未判定の画像があります。</p>}
        {!!validation.warnings.length && <details className="mt-2 text-sm text-amber-200">
          <summary>要確認 {validation.warnings.length}件</summary><ul>{validation.warnings.map(note => <li key={note}>{note}</li>)}</ul>
        </details>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="basis-full text-sm text-slate-300">▲▼で編成5枚を隣の枠と入れ替えられます。</p>
        <p role="status" className="sr-only">{rowMoveNotice}</p>
        <p role="status" className="text-sm text-slate-400">{selection ? "移動先を選んでください。" : <>
          画像を選んでから移動先をタップすると交換できます。<span className="hidden lg:inline"> ドラッグでも交換できます。</span>
        </>}</p>
        {selection && <button type="button" className={control} onClick={() => setSelection(null)}>選択解除</button>}
      </div>

      <div className="lg:overflow-hidden lg:rounded-xl lg:border lg:border-slate-700">
        <table role="table" aria-label="指揮官別の編成画像" className="block w-full table-fixed text-left lg:table">
          <thead role="rowgroup" className="sr-only bg-slate-900 text-xs lg:not-sr-only lg:table-header-group">
            <tr role="row"><th role="columnheader" scope="col" className="w-32 p-3">登録先</th>{ROUNDS.map(round =>
              <th key={round} role="columnheader" scope="col" className="p-3">{caption(round)}</th>)}</tr>
          </thead>
          <tbody role="rowgroup" className="block space-y-4 lg:table-row-group lg:space-y-0">
            {targets.map((target, row) => <tr key={target.id} role="row"
              className="grid grid-cols-2 gap-2 rounded-xl border border-slate-700 p-2 align-top lg:table-row lg:rounded-none lg:border-0 lg:border-t lg:p-0">
            <th role="rowheader" scope="row" className="col-span-2 block min-w-0 p-2 lg:table-cell lg:p-3"
              ref={header => { rowHeaders.current[row] = header; }}>
              <div className="flex items-start justify-between gap-2 lg:flex-col">
                <div className="min-w-0">
                  {target.icon_url && <img src={target.icon_url} alt="" className="mb-2 h-10 w-10 rounded-full object-cover" />}
                  <span className="text-sm">{targetLabel(row)}</span>
                  {target.private_name && <span dir="auto" className="block break-all text-xs font-normal text-slate-300">{target.private_name}</span>}
                </div>
                <div className="flex shrink-0 gap-1">
                  {([-1, 1] as const).map(direction => {
                    const label = direction === -1 ? "一つ上へ移動" : "一つ下へ移動";
                    return <button key={direction} type="button" data-direction={direction}
                      aria-label={`${targetLabel(row)}の編成5枚を${label}`} title={label}
                      className="min-h-11 min-w-11 rounded-lg border border-slate-600 bg-slate-900 text-sm text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-30"
                      disabled={row + direction < 0 || row + direction >= targets.length} onClick={() => moveRow(row, direction)}>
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
              return <td key={round} role="cell" className={"block min-w-0 rounded-lg border border-slate-700 align-top lg:table-cell lg:rounded-none lg:border-0 lg:border-l " + (active ? "bg-blue-950" : alert ? "bg-amber-950/45" : "")}
                onDragEnter={allowDrop} onDragOver={allowDrop} onDrop={event => dropFrame(event, cell)}>
                <button type="button" aria-label={targetLabel(row) + " " + caption(round)} aria-pressed={Boolean(active)}
                  className="block min-h-12 w-full p-2 text-left text-xs" draggable={Boolean(item) && !loading}
                  onClick={() => selectCell(cell)} onDragStart={event => drag(event, { cell })}>
                  <span className="mb-1 block font-semibold text-slate-300 lg:hidden">{caption(round)}</span>
                  {item ? <><Preview blob={item.frame.preview} label={"編成画像 " + (item.frame.index + 1)} />
                    <span className="block pt-1">画像 {item.frame.index + 1}{alert ? " · 要確認" : ""}</span></> : "未割当"}
                </button>
                {item && itemControls(item)}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>

      {unassigned.length > 0 && <section>
        <h2 className="mb-2 font-semibold">未割当の画像</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {unassigned.map(item => {
            const id = item.frame.index;
            const active = selection && "unassigned" in selection && selection.unassigned === id;
            return <section key={id} className={"rounded-xl border border-slate-700 " + (active ? "bg-blue-950" : "")}>
              <button type="button" className="block w-full p-2 text-left text-xs" aria-pressed={Boolean(active)}
                draggable={!loading} onClick={() => setSelection({ unassigned: id })}
                onDragStart={event => drag(event, { unassigned: id })}>
                <Preview blob={item.frame.preview} label={"未割当の編成画像 " + (id + 1)} />
                画像 {id + 1} · {scanNotes[id] ?? "割当先を選択してください"}
              </button>
              {itemControls(item)}
            </section>;
          })}
        </div>
      </section>}

      <section className="space-y-3 rounded-xl border border-slate-700 p-4">
        <label className="block text-sm"><input type="checkbox" checked={confirmed} disabled={!validation.ready}
          onChange={event => { setConfirmed(event.target.checked); setFinished(false); }} /> トーナメント位置と8人分の編成の対応を確認しました</label>
        {!!validation.warnings.length && <label className="block text-sm"><input type="checkbox" checked={anomalyConfirmed} disabled={!validation.ready}
          onChange={event => { setAnomalyConfirmed(event.target.checked); setFinished(false); }} /> 要確認の画像も元画像で確認しました</label>}
        <button type="button" className={primary} disabled={!validation.ready || !confirmed || (!!validation.warnings.length && !anomalyConfirmed)}
          onClick={() => setFinished(true)}>AIで解析する</button>
        <p className="text-sm text-slate-400">試作では画像の割当まで確定します。キャラクター認識と編成保存への接続は今後の対応です。</p>
        {finished && <div role="status" className="rounded-lg bg-emerald-950 p-3">
          <p>割当をこの画面で確定しました。</p>
          <ol className="mt-2 space-y-1 text-sm">{targets.map((target, row) => <li key={target.id}>
            {targetLabel(row)} · ID {target.id} · {grid.slice(row * 5, row * 5 + 5).map(id => "画像" + (id! + 1)).join(" / ")}
          </li>)}</ol>
        </div>}
      </section>
    </fieldset>}
    {inspection != null && items[inspection] && <Inspect item={items[inspection]} close={() => setInspection(null)} />}
  </div>;
}

export default function BulkDeckRegistrationLink({ tournamentId, group }: { tournamentId: number; group: number }) {
  const { locale } = useI18n();
  return <a href={localizePath("/tournament/" + tournamentId + "/bulk-decks", locale) + "?group=" + group}
    className="inline-block rounded-lg bg-slate-800 px-4 py-2 text-sm font-bold text-white">編成一括登録（試作）</a>;
}
