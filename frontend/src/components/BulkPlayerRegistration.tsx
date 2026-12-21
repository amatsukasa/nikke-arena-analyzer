"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { localizePath } from "../i18n/config";
import { useCommanderAvatars } from "@/hooks/useCommanderAvatars";
import CommanderAvatarControls from "./CommanderAvatarControls";
import PlayerIconEditor from "./PlayerIconEditor";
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
  icon_box: [number, number, number, number];
  icon_detected: boolean;
  icon: string;
};
type Analysis = { width: number; height: number; slots: Slot[] };
type Review = { target: number; name: string | null; useIcon: boolean; customIcon?: string };
const MAX_BYTES = 10 * 1024 * 1024;
const controls = "rounded-lg border border-line-strong bg-surface px-3 py-2 disabled:opacity-50";
const png = (data: string) => "data:image/png;base64," + data;
async function body<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 429) throw new Error("画像処理が混み合っています。数秒後に再試行してください。");
  if (response.status === 409) throw new Error(typeof data.detail === "string" ? data.detail : "登録状況が変わりました。画面を開き直してください。");
  throw new Error(typeof data.detail === "string" ? data.detail : "処理に失敗しました。");
}

async function cropNamePreviews(file: File, analysis: Analysis) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return [];
    const { width, height } = analysis;
    // Portrait-mode and landscape-mode brackets use the same narrow bracket panel.
    const panelWidth = Math.min(width, height * .56);
    return analysis.slots.map(slot => {
      const [left, top, right, bottom] = slot.icon_box;
      const centerY = (top + bottom) / 2;
      const iconOnLeft = slot.side === "left";
      const edge = iconOnLeft ? right : left;
      const overlap = panelWidth * (slot.icon_detected ? .018 : .03);
      const length = panelWidth * .21;
      const halfHeight = panelWidth * .052;
      const x1 = Math.max(0, Math.floor(iconOnLeft ? edge - overlap : edge - length));
      const x2 = Math.min(width, Math.ceil(iconOnLeft ? edge + length : edge + overlap));
      const y1 = Math.max(0, Math.floor(centerY - halfHeight));
      const y2 = Math.min(height, Math.ceil(centerY + halfHeight));
      canvas.width = x2 - x1;
      canvas.height = y2 - y1;
      if (canvas.width < 1 || canvas.height < 1) return "";
      context.drawImage(bitmap, x1, y1, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    });
  } finally {
    bitmap.close();
  }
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

export function BulkPlayerReview({ tournamentId, group, champion, draft, close, iconsOnly = false }: {
  tournamentId: number; group: number; champion: boolean; draft: boolean;
  close: () => void; iconsOnly?: boolean;
}) {
  const avatars = useCommanderAvatars(tournamentId);
  const {t} = useI18n();
  const {sessionFetch, assertActive, isLoading, ended} = avatars;
  const base = "/api/tournaments/" + tournamentId + "/bulk-players/" + group;
  const scopeQuery = iconsOnly ? "?icons_only=1" : "";
  const [targets, setTargets] = useState<Target[]>([]);
  const [analysis, setAnalysis] = useState<(Analysis & { namePreviews: string[] }) | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewImage, setPreviewImage] = useState<{ file: File; url: string } | null>(null);
  const preview = previewImage?.file === file ? previewImage.url : "";
  const [reviews, setReviews] = useState<Review[]>([]);
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState<"" | "analysis" | "save">("");
  const [error, setError] = useState("");
  const [correcting, setCorrecting] = useState<number | null>(null);
  const [correctionFile, setCorrectionFile] = useState<File | null>(null);
  const active = useRef<AbortController | null>(null);
  const running = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const committed = useRef(false);
  const [saved, setSaved] = useState(false);

  const [missingPlayers, setMissingPlayers] = useState(false);
  const canSelectImage = !iconsOnly || (!missingPlayers && targets.length === 8);
  const request = useCallback(async <T,>(url: string, init: RequestInit) => {
    const response = await sessionFetch(url, init);
    // Restore requests return 409 if any of the eight players is missing.
    if (iconsOnly && response.status === 409 && !init.signal?.aborted) setMissingPlayers(true);
    const result = await body<T>(response);
    assertActive();
    return result;
  }, [iconsOnly, sessionFetch, assertActive]);

  useEffect(() => {
    if (isLoading || ended) return;
    const controller = new AbortController();
    request<{ targets: Target[] }>(base + scopeQuery, { signal: controller.signal, cache: "no-store" })
      .then(({ targets }) => {
        if (controller.signal.aborted) return;
        if (iconsOnly && (targets.length !== 8 || targets.some(target => !target.player))) setMissingPlayers(true);
        else setTargets(targets);
      })
      .catch(caught => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "登録状況を取得できませんでした。"); });
    return () => { controller.abort(); active.current?.abort(); };
  }, [base, scopeQuery, iconsOnly, request, isLoading, ended]);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!file) { setPreviewImage(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(files: FileList | null) {
    if (!canSelectImage || running.current || saved || !files?.length) return;
    if (files.length !== 1) { setError("トーナメント画像は1枚ずつ選択してください。"); return; }
    const selected = files[0];
    if (selected.size > MAX_BYTES || !["image/png", "image/jpeg", "image/webp"].includes(selected.type)) {
      setError("10 MiB以下のPNG・JPEG・WebP画像を選択してください。"); return;
    }
    setFile(selected); setError(""); setAnalysis(null); setReviews([]); setVerify(false); setCorrecting(null);
  }

  async function analyze() {
    if (!file || running.current || targets.length !== 8) return;
    running.current = true;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setBusy("analysis"); setVerify(false);
    try {
      const result = await request<Analysis>(base + "/analyze" + scopeQuery, {
        method: "POST", headers: { "Content-Type": file.type }, body: file, signal: controller.signal,
      });
      const namePreviews = await cropNamePreviews(file, result).catch(() => []);
      if (controller.signal.aborted) return;
      assertActive();
      setAnalysis({ ...result, namePreviews });
      setReviews(previous => previous.length ? previous : result.slots.map(slot => ({
        target: slot.position, name: null, useIcon: true,
      })));
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : t("commanderAvatars.failed"));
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

  const canBulkSelectIcon = reviews.map((row, index) =>
    Boolean(row.customIcon || analysis?.slots[index]?.icon));
  const selectedIconCount = reviews.filter(row => row.useIcon).length;

  function setBulkIconSelection(enabled: boolean) {
    setVerify(false);
    setReviews(rows => rows.map((row, index) => ({
      ...row,
      useIcon: enabled && (row.useIcon || canBulkSelectIcon[index]),
    })));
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
        icon: null,
      };
    });
    try {
      let ids: number[];
      if (iconsOnly) {
        const latest = await request<{targets: Target[]}>(base + scopeQuery, {cache: "no-store"});
        if (latest.targets.length !== 8 || targets.some(target => !target.player || !latest.targets.some(current =>
          current.position === target.position && current.expected === target.expected && current.player?.id === target.player?.id)))
          throw new Error(t("commanderAvatars.changed"));
        ids = Array.from({length: 8}, (_, i) => targets.find(target => target.position === i+1)!.player!.id);
      } else {
        const receipt = await request<{player_ids: number[]}>(base, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ players }),
        });
        committed.current = true;
        ids = receipt.player_ids;
      }
      try {
        if (!Array.isArray(ids) || ids.length !== 8 || new Set(ids).size !== 8 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)
          || targets.some(target => target.player && ids[target.position-1] !== target.player.id))
          throw new Error("Invalid player receipt");
        const images = reviews.flatMap((row, i) => row.useIcon ? [{playerId: ids[row.target-1], source: row.customIcon ?? analysis.slots[i].icon}] : []);
        if (images.length) await avatars.save(images);
      } catch (caught) {
        if (iconsOnly) throw new Error(t("commanderAvatars.failed"));
        setError(t("commanderAvatars.registrationSavedWarning"));
      }
      committed.current = true;
      setSaved(true); setAnalysis(null); setFile(null); setReviews([]); setTargets([]);
    } catch (caught) {
      setError(committed.current ? "保存しました。大会画面を再読み込みしてください。" : caught instanceof Error ? caught.message : t("commanderAvatars.failed"));
    } finally {
      running.current = false; setBusy("");
    }
  }

  function dismiss() {
    if (busy === "save") return;
    active.current?.abort();
    close();
  }

  return <dialog ref={dialog} onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    className="fixed inset-0 m-auto max-h-[92dvh] w-[min(96vw,72rem)] max-w-none overflow-auto rounded-2xl border border-line bg-surface-inset p-5 text-content backdrop:bg-scrim/75"
    aria-labelledby="bulk-player-title">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 id="bulk-player-title" className="text-xl font-bold">{iconsOnly ? t("commanderAvatars.restore") : "指揮官一括登録"} · {champion ? "チャンピオン対抗戦" : "タブ " + String(group).padStart(2, "0")}</h2>
      <button type="button" className={controls} disabled={busy === "save"} onClick={dismiss}>閉じる</button>
    </header>
    {ended ? <p role="alert" className="rounded-lg bg-danger-surface p-3">{t("commanderAvatars.sessionChanged")}</p>
      : missingPlayers ? <div className="space-y-4">
      <p role="alert">{t("commanderAvatars.missingPlayers")}</p>
      {draft && <a href={"?group=" + group} className="inline-block rounded-lg bg-action px-4 py-2 font-bold text-on-action">
        {t("commanderAvatars.register")}
      </a>}
    </div> : error ? <p role="alert" className="my-3 rounded-lg bg-danger-surface p-3">{error}</p>
      : !saved && !canSelectImage && <p role="status">{t("common.loading")}</p>}
    {!ended && saved && <p role="status" className="rounded-lg bg-success-surface p-3">{iconsOnly ? t("commanderAvatars.saved") : "指揮官8人を保存しました。"}</p>}
    {!ended && !isLoading && !saved && canSelectImage && <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label onDrop={event => choose(event.dataTransfer.files)}
          className="block cursor-pointer rounded-xl border-2 border-dashed border-control-line p-4 focus-within:ring-2 focus-within:ring-focus">
          {file ? "別のトーナメント画像を選択・ドロップ" : "トーナメント画像を選択・ドロップ"}
          <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp"
            onChange={event => { choose(event.currentTarget.files); event.currentTarget.value = ""; }} />
        </label>
        <button type="button" className={controls} disabled={!file || targets.length !== 8 || Boolean(busy)} onClick={() => void analyze()}>
          {busy === "analysis" ? "8枠を読み取り中…" : analysis ? "画像を読み取り直す" : "画像を読み取る"}
        </button>
      </div>
      <p className="text-sm text-subtle">{t("commanderAvatars.notice")}</p>
      {file && <p role="status" className="break-all text-sm text-highlight-emphasis">
        {busy === "analysis" ? "読み取り中" : analysis ? "読み取り済み" : "選択済み"} · {file.name}
      </p>}
      {preview && <details key={preview} open className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-bold">{analysis ? "ゲーム画面のタブ・初戦位置を照合" : "選択した画像のプレビュー"}</summary>
        {analysis && <p className="my-2 text-sm text-warning-emphasis">画像のタブ番号は自動確定されません。ゲーム画面と大会のトーナメント表を見比べてください。</p>}
        <div className="relative mx-auto mt-2 w-fit max-w-full">
          <img src={preview} alt="選択したトーナメント画像" className="block max-h-[60dvh] max-w-full" />
          {analysis?.slots.map((slot, i) => <span key={slot.position} className="pointer-events-none absolute grid place-items-center border-2 border-cyan-300 bg-black/40 text-xs font-bold"
            style={{ left: slot.icon_box[0] / analysis.width * 100 + "%", top: slot.icon_box[1] / analysis.height * 100 + "%",
              width: (slot.icon_box[2] - slot.icon_box[0]) / analysis.width * 100 + "%",
              height: (slot.icon_box[3] - slot.icon_box[1]) / analysis.height * 100 + "%" }}>
            {targets.find(target => target.position === reviews[i]?.target)?.number}
          </span>)}
        </div>
      </details>}
      {analysis && <div className="space-y-2 rounded-xl border border-line p-3 text-sm">
        <p role="status" className="font-semibold">保存するアイコン {selectedIconCount} / {reviews.length} 件</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={controls} onClick={() => setBulkIconSelection(true)}
            disabled={!canBulkSelectIcon.some((eligible, index) => eligible && !reviews[index].useIcon)}>
            すべてオン
          </button>
          <button type="button" className={controls} onClick={() => setBulkIconSelection(false)} disabled={selectedIconCount === 0}>
            すべてオフ
          </button>
        </div>
        <p className="text-subtle">輪郭を検出できなかったアイコンは、各枠のプレビューをご確認ください。</p>
      </div>}
      {analysis && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {analysis.slots.map((slot, index) => {
          const row = reviews[index];
          const target = targets.find(item => item.position === row.target)!;
          const oldName = target.player?.private_name ?? "";
          const icon = row.customIcon ?? slot.icon;
          return <section key={slot.position} className="min-w-0 rounded-xl border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold">{slot.side === "left" ? "左" : "右"}側・上から{slot.row}番目</h3>
              <label className="text-sm">{numberLabel} <select className={controls} value={row.target}
                onChange={event => update(index, { target: Number(event.target.value), name: null, useIcon: true, customIcon: undefined })}>
                {targets.map(item => <option value={item.position} key={item.position}>{item.number}</option>)}
              </select></label>
            </div>
            <p className="mb-2 text-sm text-subtle">
              {target.player ? "既存 ID " + target.player.id + (champion ? " · 元シード " + (target.player.seed_number ?? "不明") : "") : "新規作成" + (champion ? " · 元シード不明" : "")}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <CommanderAvatarImage src={avatars.resolve(target.player?.id, target.player?.icon_url)} fallback={target.player?.icon_url} alt="既存アイコン" className="h-12 w-12 rounded-full object-cover" />
              <img src={png(icon)} alt="切り出した指揮官アイコン" className="h-14 w-14 rounded-full object-cover" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="text-sm"><input type="checkbox" checked={row.useIcon} onChange={event => update(index, { useIcon: event.target.checked })} />
                {" "}{target.player?.icon_url ? "既存アイコンを変更" : "アイコンを登録"}
              </label>
              <button type="button" className={controls} onClick={() => void openCorrection(slot, index)}>アイコンを切り出し直す</button>
            </div>
            {correcting === index && <BulkIconCorrection optionalFile={correctionFile} icon={icon} disabled={Boolean(busy)}
              onSet={value => { update(index, { customIcon: value }); setCorrecting(null); }} />}
            {!slot.icon_detected && !row.customIcon && <p className="mt-2 text-sm text-warning-emphasis">要確認 · アイコンの輪郭を特定できませんでした。</p>}
            {analysis.namePreviews[index] ? <figure className="mt-3 space-y-1 text-sm">
              <figcaption className="text-muted">画像上の指揮官名</figcaption>
              <img src={analysis.namePreviews[index]} alt="トーナメント画像の指揮官名" className="block w-full max-w-xs rounded" />
            </figure> : <p className="mt-3 text-sm text-subtle">名前部分を表示できませんでした。元画像をご確認ください。</p>}
            {!iconsOnly && <label className="mt-2 grid gap-1 text-sm">非公開ネーム（任意）
              <input className={controls} dir="auto" value={row.name ?? oldName}
                onChange={event => { if (Array.from(event.target.value).length <= 50) update(index, { name: event.target.value }); }} />
            </label>}
            {target.player && row.name !== null && row.name.trim() !== oldName &&
              <p className="mt-1 break-all text-sm text-warning-emphasis">変更前の非公開ネーム · {oldName || "空欄"}</p>}
          </section>;
        })}
      </div>}
      {analysis && <footer className="space-y-3">
        {!completeMapping && <p role="alert" className="text-warning-emphasis">枠が重複しています。8つの枠に1人ずつ割り当ててください。</p>}
        <label className="block"><input type="checkbox" checked={verify} onChange={event => setVerify(event.target.checked)} />
          {" "}画像のタブ・8枠の割り当て・名前とアイコンの変更内容を確認しました
        </label>
        <button type="button" onClick={() => void save()} disabled={!completeMapping || !verify || Boolean(busy) || (iconsOnly && (!targets.every(target => target.player) || !selectedIconCount))}
          className="rounded-lg bg-action px-5 py-2 font-bold disabled:opacity-40">{busy === "save" ? "確定中…" : iconsOnly ? t("commanderAvatars.restore") : "8人分を確定保存"}</button>
      </footer>}
    </fieldset>}
  </dialog>;
}

export default function BulkPlayerRegistration({ tournamentId, group, published = false }: { tournamentId: number; group: number; published?: boolean }) {
  const { locale, t } = useI18n();
  const pathname = localizePath("/tournament/" + tournamentId + "/bulk-players", locale);
  return <div className="flex flex-wrap items-center gap-2">{!published && <a href={pathname + "?group=" + group}
    className="inline-block rounded-lg bg-action px-4 py-2 text-sm font-bold text-on-action">
    指揮官一括登録
  </a>}<a href={pathname + "?group=" + group + "&icons=1"} className={controls}>{t("commanderAvatars.restore")}</a>
  <CommanderAvatarControls tournamentId={tournamentId}/></div>;
}
