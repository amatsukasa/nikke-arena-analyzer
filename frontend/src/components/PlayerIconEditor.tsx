"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useI18n } from "@/i18n/I18nProvider";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Cropper, { Area } from "react-easy-crop";
import { Check, ImagePlus, Scissors, Trash2, X, ZoomIn } from "lucide-react";
import { PlayerIconCropSettings } from "../lib/playerIconCrop";

async function cropImage(source: string, area: Area): Promise<Blob> {
  const image = new Image();
  image.src = source;
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; });
  const canvas = document.createElement("canvas");
  canvas.width = area.width; canvas.height = area.height;
  canvas.getContext("2d")?.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, area.width, area.height);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("画像を切り抜けませんでした。")), "image/png"));
}

interface Props {
  iconUrl?: string | null;
  disabled?: boolean;
  busy?: boolean;
  suggestedFile?: File | null;
  confirmLabel?: string;
  onUpload: (file: File) => Promise<void>;
  onDelete?: () => Promise<void>;
  onSkip?: () => void;
  cropSettings: PlayerIconCropSettings;
  onCropSettingsChange: (settings: PlayerIconCropSettings) => void;
}

export default function PlayerIconEditor({ iconUrl, disabled, busy, suggestedFile, confirmLabel, onUpload, onDelete, onSkip, cropSettings, onCropSettingsChange }: Props) {
  const {t} = useI18n();
  const [source, setSource] = useState<string | null>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const chooserRef = useRef<HTMLLabelElement>(null);
  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);
  useEffect(() => {
    if (!source) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !processing && !busy) { event.preventDefault(); cancel(); }
      if (event.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])'));
        if (!focusable.length) return;
        const first=focusable[0], last=focusable[focusable.length-1];
        if (event.shiftKey && document.activeElement===first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement===last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [source, processing, busy]);
  // The selected image and pixel crop are Player-specific. The relative crop
  // position and zoom deliberately live in the parent registration page so
  // the next Player starts with the operator's last-used settings.
  const resetTemporaryState = () => { if (source) URL.revokeObjectURL(source); setSource(null); setArea(null); setError(""); window.requestAnimationFrame(() => returnFocusRef.current?.focus()); };
  const cancel = () => { if (processing || busy) return; resetTemporaryState(); };
  const choose = (file?: File) => { if (!file) return; returnFocusRef.current = chooserRef.current; if (source) URL.revokeObjectURL(source); setSource(URL.createObjectURL(file)); setArea(null); setError(""); };
  const confirm = async () => {
    if (!source || !area || processing || busy) return;
    setProcessing(true);
    setError("");
    try {
      const blob = await cropImage(source, area);
      await onUpload(new File([blob], "avatar.png", { type: "image/png" }));
      resetTemporaryState();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Player画像を保存できませんでした。");
    } finally {
      setProcessing(false);
    }
  };
  return <section className="rounded-xl bg-tint/5 p-4">
    <h3 className="mb-3 font-bold text-heading">Player画像（任意）</h3>
    <div className="flex flex-wrap items-center gap-3">
      {!confirmLabel && !disabled && <p className="basis-full text-sm text-subtle">{t("commanderAvatars.notice")}</p>}{iconUrl ? <CommanderAvatarImage src={iconUrl} alt="現在のPlayer画像" className="h-20 w-20 rounded-full border-2 border-blue-500/40 object-cover" /> : <div className="flex h-20 w-20 items-center justify-center rounded-full bg-surface-raised text-quiet">未登録</div>}
      {!disabled && <>{suggestedFile && <button type="button" disabled={busy} className="rounded-xl bg-surface-raised px-4 py-3 font-bold" onClick={() => choose(suggestedFile)}>元画像から再切り出し</button>}<label ref={chooserRef} tabIndex={0} className="cursor-pointer rounded-xl bg-surface-raised px-4 py-3 font-bold text-content-soft hover:bg-surface-hover"><ImagePlus className="mr-2 inline" size={18} />画像を選択<input className="hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choose(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>{iconUrl && onDelete && <button type="button" disabled={busy||processing} onClick={() => void onDelete()} className="rounded-xl bg-danger-surface px-4 py-3 font-bold text-danger-bright"><Trash2 className="mr-2 inline" size={18} />削除</button>}{onSkip&&<button type="button" onClick={onSkip} className="rounded-xl border border-line px-4 py-3 font-bold text-muted">次へ（編成登録）</button>}</>}
    </div>
    {source && createPortal(
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-scrim/90 p-4 backdrop-blur-md"
        onMouseDown={event => { if (event.target === event.currentTarget) cancel(); }}
      >
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="プロフィール画像の編集"
          className="flex max-h-[min(90dvh,100%)] w-full max-w-lg flex-col overflow-y-auto rounded-3xl bg-surface shadow-2xl ring-1 ring-tint/10"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-tint/5 p-6">
            <h3 className="flex items-center gap-2 text-xl font-black text-heading">
              <Scissors className="text-info" />プロフィール画像の編集
            </h3>
            <button onClick={cancel} disabled={processing || busy} aria-label="キャンセル"><X /></button>
          </div>
          <div className="relative min-h-24 flex-[0_1_400px] bg-black">
            <Cropper
              image={source}
              crop={cropSettings.crop}
              zoom={cropSettings.zoom}
              maxZoom={10}
              aspect={1}
              cropShape="round"
              showGrid={false}
              onCropChange={crop => onCropSettingsChange({ ...cropSettings, crop })}
              onZoomChange={zoom => onCropSettingsChange({ ...cropSettings, zoom })}
              onCropComplete={(_, pixels) => setArea(pixels)}
            />
          </div>
          <div className="shrink-0 space-y-5 p-6">
            {error && <div role="alert" className="rounded-xl bg-danger-surface/50 p-3 text-danger-bright">{error}</div>}
            <div className="flex justify-between text-sm text-subtle">
              <span><ZoomIn className="mr-1 inline" size={15} />ズーム調節</span>
              <b className="text-info">{Math.round(cropSettings.zoom * 100)}%</b>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[[1, "小 (1倍)"], [6, "中 (6倍)"], [10, "大 (10倍)"]].map(([value, label]) => (
                <button
                  key={value}
                  disabled={processing || busy}
                  onClick={() => onCropSettingsChange({ ...cropSettings, zoom: Number(value) })}
                  className={`rounded-lg px-3 py-2 text-sm font-bold ${cropSettings.zoom === value ? "bg-blue-600 text-heading" : "bg-surface-raised text-subtle"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex gap-4">
              <button onClick={cancel} disabled={processing || busy} className="flex-1 rounded-xl bg-surface-raised py-3 font-bold text-muted disabled:opacity-50">
                キャンセル
              </button>
              <button onClick={() => void confirm()} disabled={processing || busy || !area} className="flex-1 rounded-xl bg-blue-600 py-3 font-bold text-on-action disabled:opacity-50">
                <Check className="mr-2 inline" size={18} />{processing || busy ? "処理中..." : (confirmLabel ?? "決定してアップロード")}
              </button>
            </div>
          </div>
        </div>
      </div>,
      chooserRef.current?.closest("dialog") ?? document.body,
    )}
  </section>;
}
