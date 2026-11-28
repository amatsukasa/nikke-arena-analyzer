"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { localizePath } from "../i18n/config";
import PlayerIconEditor from "./PlayerIconEditor";
import BulkPlayerNameCrop, { OCR_OPTIONS, previewNameCrop, shiftNameBox, type Box } from "./BulkPlayerNameCrop";
import { usePlayerIconCropSettings } from "../hooks/usePlayerIconCropSettings";

type Target = {
  position: number;
  number: number;
  expected: string;
  player: { id: number; seed_number: number | null; private_name: string | null; icon_url: string | null } | null;
};
type Slot = {
  position: number;
  side: "left" | "right";
  row: number;
  icon_box: Box;
  name_box: Box;
  card_box: Box;
  icon_detected: boolean;
  name_detected: boolean;
  icon: string;
  name_image: string;
  candidates: Candidate[];
  reason: string;
};
type Candidate = { text: string; sources: string[] };
type NameOcr = { candidates: Candidate[]; reason: string };
type EditedNameCrop = NameOcr & { box: Box; preview: string };
type Analysis = { width: number; height: number; slots: Slot[] };
type Review = { target: number; name: string | null; useIcon: boolean; customIcon?: string };
const MAX_BYTES = 10 * 1024 * 1024;
const controls = "rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 disabled:opacity-50";
const png = (data: string) => "data:image/png;base64," + data;
const reasons: Record<string, string> = {
  review: "候補を確認", unread: "読み取りなし", edited: "切り出し補正済み・OCR未実行",
  timeout: "読み取り時間超過", language_unavailable: "選択した言語モデルが未導入",
};

function mergeCandidates(previous: Candidate[], next: Candidate[]) {
  const unique = new Map<string, Set<string>>();
  for (const candidate of [...previous, ...next]) {
    const sources = unique.get(candidate.text) ?? new Set<string>();
    for (const source of candidate.sources) sources.add(source);
    unique.set(candidate.text, sources);
  }
  return Array.from(unique, ([text, sources]) => ({ text, sources: Array.from(sources) }));
}

async function body<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 429) throw new Error("画像処理が混み合っています。数秒後に再試行してください。");
  if (response.status === 409) throw new Error(typeof data.detail === "string" ? data.detail : "登録状況が変わりました。画面を開き直してください。");
  throw new Error(typeof data.detail === "string" ? data.detail : "処理に失敗しました。");
}

async function iconForSave(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("アイコンを補正できませんでした。");
    context.drawImage(bitmap, 0, 0, 192, 192);
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    bitmap.close();
  }
}

function BulkIconCorrection({ optionalFile, icon, disabled, onSet }: {
  optionalFile: File | null; icon: string; disabled: boolean; onSet: (icon: string) => void;
}) {
  const [settings, setSettings] = usePlayerIconCropSettings();
  return <PlayerIconEditor iconUrl={png(icon)} disabled={disabled}
    cropSettings={settings} onCropSettingsChange={setSettings} suggestedFile={optionalFile}
    confirmLabel="この切り出しを適用" onUpload={async file => onSet(await iconForSave(file))} />;
}

export function BulkPlayerReview({ tournamentId, group, champion, close }: {
  tournamentId: number; group: number; champion: boolean;
  close: () => void;
}) {
  const base = "/api/tournaments/" + tournamentId + "/bulk-players/" + group;
  const [targets, setTargets] = useState<Target[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [language, setLanguage] = useState("jpn+eng");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState<"" | "analysis" | "name" | "save">("");
  const [nameEditor, setNameEditor] = useState<number | null>(null);
  const [nameLanguage, setNameLanguage] = useState(language);
  const [nameCrops, setNameCrops] = useState<Record<number, EditedNameCrop>>({});
  const [nameNotice, setNameNotice] = useState("");
  const [error, setError] = useState("");
  const [correcting, setCorrecting] = useState<number | null>(null);
  const [correctionFile, setCorrectionFile] = useState<File | null>(null);
  const active = useRef<AbortController | null>(null);
  const running = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const committed = useRef(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(base, { signal: controller.signal, cache: "no-store" })
      .then(body<{ targets: Target[] }>).then(data => setTargets(data.targets))
      .catch(caught => { if (!controller.signal.aborted) setError(caught.message); });
    return () => { controller.abort(); active.current?.abort(); };
  }, [base]);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(files: FileList | null) {
    if (running.current || saved || !files?.length) return;
    if (files.length !== 1) { setError("トーナメント画像は1枚ずつ選択してください。"); return; }
    const selected = files[0];
    if (selected.size > MAX_BYTES || !["image/png", "image/jpeg", "image/webp"].includes(selected.type)) {
      setError("10 MiB以下のPNG・JPEG・WebP画像を選択してください。"); return;
    }
    setFile(selected); setError(""); setAnalysis(null); setReviews([]); setVerify(false); setCorrecting(null);
    setNameEditor(null); setNameCrops({}); setNameNotice("");
  }

  async function analyze() {
    if (!file || running.current || targets.length !== 8) return;
    running.current = true;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setBusy("analysis"); setVerify(false);
    try {
      const result = await body<Analysis>(await fetch(base + "/analyze?language=" + encodeURIComponent(language), {
        method: "POST", headers: { "Content-Type": file.type }, body: file, signal: controller.signal,
      }));
      setAnalysis(previous => previous ? {
        ...result,
        slots: result.slots.map(slot => ({
          ...slot,
          candidates: mergeCandidates(previous.slots.find(item => item.position === slot.position)?.candidates ?? [], slot.candidates),
        })),
      } : result);
      setReviews(previous => previous.length ? previous : result.slots.map(slot => ({
        target: slot.position, name: null, useIcon: slot.icon_detected && !targets.find(target => target.position === slot.position)?.player?.icon_url,
      })));
    } catch (caught) {
      if (!controller.signal.aborted) setError((caught as Error).message);
    } finally {
      active.current = null; running.current = false; setBusy("");
    }
  }

  function update(index: number, patch: Partial<Review>) {
    setVerify(false);
    setReviews(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  async function openCorrection(slot: Slot, index: number) {
    if (!file) return;
    setNameEditor(null);
    setCorrecting(index);
    setCorrectionFile(null);
    try {
      const image = await createImageBitmap(file);
      try {
        const [x1, y1, x2, y2] = slot.icon_box;
        const centerX = (x1 + x2) / 2, centerY = (y1 + y2) / 2;
        const radius = (x2 - x1) * 1.25;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = Math.round(radius * 2);
        canvas.getContext("2d")?.drawImage(image, centerX - radius, centerY - radius, radius * 2, radius * 2,
          0, 0, canvas.width, canvas.height);
        const data = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        if (data) setCorrectionFile(new File([data], "crop-region.png", { type: "image/png" }));
      } finally {
        image.close();
      }
    } catch {
      setError("切り出し元を準備できませんでした。画像を手動で選択してください。");
    }
  }

  async function applyNameCrop(slot: Slot, box: Box, read: boolean, share: boolean) {
    if (!file || !analysis || running.current) return;
    running.current = true;
    const controller = new AbortController();
    active.current = controller;
    setBusy("name"); setVerify(false); setError(""); setNameNotice("");
    try {
      const image = await createImageBitmap(file);
      try {
        const current = await previewNameCrop(image, box);
        const previous = nameCrops[slot.position];
        const unchanged = previous && previous.box.every((value, index) => value === box[index]);
        const preserved = unchanged ? previous.candidates : [];
        const edits: Record<number, EditedNameCrop> = {
          [slot.position]: { box, preview: current.preview, candidates: preserved,
            reason: unchanged ? previous.reason : "edited" },
        };
        if (share) {
          const dx = (box[0] + box[2] - slot.name_box[0] - slot.name_box[2]) / 2;
          const dy = (box[1] + box[3] - slot.name_box[1] - slot.name_box[3]) / 2;
          const height = slot.card_box[3] - slot.card_box[1];
          for (const other of analysis.slots) {
            if (other.position === slot.position || nameCrops[other.position]) continue;
            const ratio = (other.card_box[3] - other.card_box[1]) / height;
            const moved = shiftNameBox(other.name_box, dx * ratio, dy * ratio, image.width, image.height);
            if (moved.every((value, index) => value === other.name_box[index])) continue;
            const cropped = await previewNameCrop(image, moved);
            edits[other.position] = { box: moved, preview: cropped.preview, candidates: [], reason: "edited" };
          }
          setNameNotice((Object.keys(edits).length - 1) + "件の未補正枠に移動量を適用しました。各枠の切り出しを再確認してください。");
        }
        setNameCrops(old => ({ ...old, ...edits }));
        if (!read || controller.signal.aborted) {
          setNameEditor(null);
          return;
        }
        const result = await body<NameOcr>(await fetch(base + "/ocr-name?language=" + encodeURIComponent(nameLanguage), {
          method: "POST", headers: { "Content-Type": "image/png" }, body: current.blob, signal: controller.signal,
        }));
        setNameCrops(old => ({
          ...old, [slot.position]: { ...edits[slot.position], reason: result.reason,
            candidates: mergeCandidates(preserved, result.candidates) },
        }));
        setNameEditor(null);
      } finally {
        image.close();
      }
    } catch (caught) {
      if (!controller.signal.aborted) setError((caught as Error).message);
    } finally {
      active.current = null; running.current = false; setBusy("");
    }
  }

  const completeMapping = reviews.length === 8 && new Set(reviews.map(row => row.target)).size === 8;
  const numberLabel = champion ? "対抗戦枠" : "シード";
  async function save() {
    if (!analysis || !verify || !completeMapping || running.current || committed.current) return;
    running.current = true; setBusy("save"); setError("");
    const players = reviews.map((row, i) => {
      const target = targets.find(target => target.position === row.target)!;
      return {
        position: target.position, expected: target.expected,
        private_name: row.name ?? target.player?.private_name ?? null,
        icon: row.useIcon ? (row.customIcon ?? analysis.slots[i].icon) : null,
      };
    });
    try {
      await body(await fetch(base, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ players }),
      }));
      committed.current = true;
      setSaved(true); setAnalysis(null); setFile(null); setReviews([]); setTargets([]); setNameCrops({});
    } catch (caught) {
      setError(committed.current ? "保存しました。大会画面を再読み込みしてください。" : (caught as Error).message);
    } finally {
      running.current = false; setBusy("");
    }
  }

  function dismiss() {
    if (busy === "save") return;
    active.current?.abort();
    close();
  }

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); dismiss(); }}
    className="fixed inset-0 m-auto max-h-[92dvh] w-[min(96vw,72rem)] max-w-none overflow-auto rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100 backdrop:bg-black/75"
    aria-labelledby="bulk-player-title">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 id="bulk-player-title" className="text-xl font-bold">指揮官一括登録 · {champion ? "チャンピオン対抗戦" : "タブ " + String(group).padStart(2, "0")}</h2>
      <button type="button" className={controls} disabled={busy === "save"} onClick={dismiss}>閉じる</button>
    </header>
    {error && <p role="alert" className="my-3 rounded-lg bg-red-950 p-3">{error}</p>}
    {saved && <p role="status" className="rounded-lg bg-emerald-950 p-3">指揮官8人を保存しました。</p>}
    {!saved && <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); choose(event.dataTransfer.files); }}
          className="block cursor-pointer rounded-xl border-2 border-dashed border-slate-500 p-4">
          トーナメント画像を選択・ドロップ
          <input type="file" className="block max-w-full pt-2" accept="image/png,image/jpeg,image/webp"
            onChange={event => { choose(event.currentTarget.files); event.currentTarget.value = ""; }} />
        </label>
        <label className="grid gap-1 text-sm">名前のOCR言語
          <select value={language} className={controls} onChange={event => setLanguage(event.target.value)}>
            {OCR_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
        <button type="button" className={controls} disabled={!file || targets.length !== 8 || Boolean(busy)} onClick={() => void analyze()}>
          {busy === "analysis" ? "8枠を読み取り中…" : analysis ? "この言語で再読み取り" : "画像を読み取る"}
        </button>
      </div>
      <p className="text-sm text-slate-400">簡体字・繁体字・韓国語・フランス語の読み取りには追加の言語モデルが必要です。名前は空欄のまま登録できます。</p>
      {nameNotice && <p role="status" className="text-sm text-amber-200">{nameNotice}</p>}
      {analysis && preview && <details open className="rounded-xl border border-slate-700 p-3">
        <summary className="cursor-pointer font-bold">ゲーム画面のタブ・初戦位置を照合</summary>
        <p className="my-2 text-sm text-amber-200">画像のタブ番号は自動確定されません。ゲーム画面と大会のトーナメント表を見比べてください。</p>
        <div className="relative mx-auto w-fit">
          <img src={preview} alt="選択したトーナメント画像" className="max-h-[60dvh] max-w-full object-contain" />
          {analysis.slots.map((slot, i) => <span key={slot.position} className="pointer-events-none absolute grid place-items-center border-2 border-cyan-300 bg-black/40 text-xs font-bold"
            style={{ left: slot.icon_box[0] / analysis.width * 100 + "%", top: slot.icon_box[1] / analysis.height * 100 + "%",
              width: (slot.icon_box[2] - slot.icon_box[0]) / analysis.width * 100 + "%",
              height: (slot.icon_box[3] - slot.icon_box[1]) / analysis.height * 100 + "%" }}>
            {targets.find(target => target.position === reviews[i]?.target)?.number}
          </span>)}
        </div>
      </details>}
      {analysis && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {analysis.slots.map((slot, index) => {
          const row = reviews[index];
          const target = targets.find(item => item.position === row.target)!;
          const oldName = target.player?.private_name ?? "";
          const icon = row.customIcon ?? slot.icon;
          const edited = nameCrops[slot.position];
          const candidates = edited?.candidates ?? slot.candidates;
          const reason = edited?.reason ?? slot.reason;
          return <section key={slot.position} className="min-w-0 rounded-xl border border-slate-700 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold">{slot.side === "left" ? "左" : "右"}側・上から{slot.row}番目</h3>
              <label className="text-sm">{numberLabel} <select className={controls} value={row.target}
                onChange={event => update(index, { target: Number(event.target.value), name: null, useIcon: false, customIcon: undefined })}>
                {targets.map(item => <option value={item.position} key={item.position}>{item.number}</option>)}
              </select></label>
            </div>
            <p className="mb-2 text-sm text-slate-400">
              {target.player ? "既存 ID " + target.player.id + (champion ? " · 元シード " + (target.player.seed_number ?? "不明") : "") : "新規作成" + (champion ? " · 元シード不明" : "")}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {target.player?.icon_url && <img src={target.player.icon_url} alt="既存アイコン" className="h-12 w-12 rounded-full object-cover" />}
              <img src={png(icon)} alt="切り出した指揮官アイコン" className="h-14 w-14 rounded-full object-cover" />
              <img src={edited?.preview ?? png(slot.name_image)} alt="元画像の名前部分" className="h-auto max-h-14 max-w-[70%] rounded object-contain" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="text-sm"><input type="checkbox" checked={row.useIcon} onChange={event => update(index, { useIcon: event.target.checked })} />
                {" "}{target.player?.icon_url ? "既存アイコンを変更" : "アイコンを登録"}
              </label>
              <button type="button" className={controls} onClick={() => void openCorrection(slot, index)}>アイコンを切り出し直す</button>
              <button type="button" className={controls} onClick={() => {
                setCorrecting(null); setNameLanguage(language); setNameEditor(slot.position);
              }}>名前を切り出し直す</button>
            </div>
            {correcting === index && <BulkIconCorrection optionalFile={correctionFile} icon={icon} disabled={Boolean(busy)}
              onSet={value => { update(index, { customIcon: value, useIcon: true }); setCorrecting(null); }} />}
            {nameEditor === slot.position && preview && <BulkPlayerNameCrop
              source={preview} width={analysis.width} height={analysis.height} card={slot.card_box}
              initial={edited?.box ?? slot.name_box} language={nameLanguage} setLanguage={setNameLanguage}
              busy={Boolean(busy)} onClose={() => setNameEditor(null)}
              onApply={(box, read, share) => void applyNameCrop(slot, box, read, share)} />}
            {!slot.icon_detected && !row.customIcon && <p className="mt-2 text-sm text-amber-200">要確認 · アイコンの輪郭を特定できませんでした。</p>}
            {!slot.name_detected && !edited && <p className="mt-2 text-sm text-amber-200">要確認 · 名前1行の位置を特定できませんでした。</p>}
            <p className="mt-2 text-sm text-slate-400">{reasons[reason] ?? "要確認"}</p>
            {candidates.map(candidate => <div key={candidate.text} className="mt-1 flex flex-wrap items-center gap-2">
              <div className="min-w-0">
                <span className="select-text break-all" dir="auto">{candidate.text}</span>
                <p className="text-xs text-slate-400">{candidate.sources.join(" / ")}</p>
              </div>
              <button type="button" className={controls} onClick={() => update(index, { name: candidate.text })}>候補を使う</button>
              <button type="button" className={controls} onClick={() => void navigator.clipboard.writeText(candidate.text).catch(() => setError("候補を選択してコピーしてください。"))}>コピー</button>
            </div>)}
            <label className="mt-2 grid gap-1 text-sm">非公開ネーム（任意）
              <input className={controls} dir="auto" value={row.name ?? oldName}
                onChange={event => { if (Array.from(event.target.value).length <= 50) update(index, { name: event.target.value }); }} />
            </label>
            {target.player && row.name !== null && row.name.trim() !== oldName &&
              <p className="mt-1 break-all text-sm text-amber-200">変更前の非公開ネーム · {oldName || "空欄"}</p>}
          </section>;
        })}
      </div>}
      {analysis && <footer className="space-y-3">
        {!completeMapping && <p role="alert" className="text-amber-200">枠が重複しています。8つの枠に1人ずつ割り当ててください。</p>}
        <label className="block"><input type="checkbox" checked={verify} onChange={event => setVerify(event.target.checked)} />
          {" "}画像のタブ・8枠の割り当て・名前とアイコンの変更内容を確認しました
        </label>
        <button type="button" onClick={() => void save()} disabled={!completeMapping || !verify || Boolean(busy)}
          className="rounded-lg bg-blue-700 px-5 py-2 font-bold disabled:opacity-40">{busy === "save" ? "確定中…" : "8人分を確定保存"}</button>
      </footer>}
    </fieldset>}
  </dialog>;
}

export default function BulkPlayerRegistration({ tournamentId, group }: { tournamentId: number; group: number }) {
  const { locale } = useI18n();
  const pathname = localizePath("/tournament/" + tournamentId + "/bulk-players", locale);
  return <a href={pathname + "?group=" + group}
    className="inline-block rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white">
    指揮官一括登録
  </a>;
}
