"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { Check, Download, Link2, Share2, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { isLineup } from "@/lib/teamBookmarks";
import { postIntent, shareContext, shareDate, shareImage, sharePath, shareRate, type SharedTeam } from "@/lib/teamShare";

const action = "control-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold";
const secondary = action + " border border-control-line bg-surface-raised hover:bg-surface-hover";

export function ShareButton({ slots, tournaments, phase = "all", compact = false }: {
  slots: readonly number[]; tournaments: number[]; phase?: string; compact?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!isLineup(slots) || !tournaments.length) return null;
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger type="button" title={t("share.title")} aria-label={t("share.title")}
      onClick={event => event.stopPropagation()}
      className={compact ? "control-focus grid size-11 place-items-center rounded-xl text-info-bright hover:bg-blue-500/10"
        : action + " text-info-bright hover:bg-blue-500/10"}>
      <Share2 size={compact ? 18 : 16} aria-hidden="true"/>{!compact && t("share.short")}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] max-h-[92dvh] w-[min(34rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-2xl border border-control-line bg-dialog p-4 text-content shadow-2xl">
        <div className="mb-1 flex items-center justify-between gap-3">
          <Dialog.Title className="flex items-center gap-2 text-lg font-bold text-heading">
            <Share2 size={20} className="text-info-bright"/>{t("share.title")}
          </Dialog.Title>
          <Dialog.Close className="control-focus grid size-11 place-items-center rounded-xl hover:bg-tint/10" aria-label={t("common.close")}><X size={18}/></Dialog.Close>
        </div>
        <Dialog.Description className="mb-4 text-xs leading-relaxed text-muted">{t("share.privacy")}</Dialog.Description>
        <Preview body={JSON.stringify({ slots, tournaments, phase })}/>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function Preview({ body }: { body: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ body: string; data?: SharedTeam; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/team-share", {
      method: "POST", body, headers: { "Content-Type": "application/json" }, signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "share.unavailable" : "share.error");
      const data = await response.json();
      if (!controller.signal.aborted) setResult({ body, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ body, error: error.message === "share.unavailable" ? error.message : "share.error" });
    });
    return () => controller.abort();
  }, [body]);
  if (result?.body !== body) return <p role="status">{t("common.loading")}</p>;
  if (!result.data) return <p role="alert" className="text-danger">{t(result.error ?? "share.error")}</p>;
  return <ShareCard key={result.data.token} data={result.data}/>;
}

export function ShareCard({ data }: { data: SharedTeam }) {
  const { t, href } = useI18n();
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const fallback = useRef<HTMLInputElement>(null);
  const path = href(sharePath(data.token));
  const image = shareImage(data.token);
  const context = shareContext(data, t);
  const score = t("stats.winsLosses", { wins: data.wins, losses: data.total - data.wins });
  const record = data.total ? t("stats.winRate") + " " + shareRate(data.winRate) + " (" + score + ")" : t("stats.noMatchRecords");
  const message = [t("share.post"), context, record, "#NIKKE #にけあり"].join("\n");
  // Use the requesting origin (including local previews) only on a deliberate share action.
  function url() { return new URL(path, window.location.origin).href; }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setManual(url());
      requestAnimationFrame(() => fallback.current?.select());
    }
  }

  return <div className="space-y-3">
    {!imageFailed ? <img src={image} alt={context + " · " + record} width={1200} height={630}
      onError={() => setImageFailed(true)} className="w-full rounded-xl ring-1 ring-tint/10"/>
      : <p role="alert" className="text-warning">{t("share.imageError")}</p>}
    <div className="space-y-1 text-sm">
      <p className="font-bold text-heading [overflow-wrap:anywhere]">{context}</p>
      <p className="font-semibold text-success-bright">{record}</p>
      <p className="text-xs text-muted">{t("share.snapshot")} · {shareDate(data.capturedAt)}</p>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className={action + " bg-blue-700 text-on-action hover:bg-blue-600"} onClick={() => {
        window.open(postIntent(url(), message), "_blank", "noopener,noreferrer");
      }}>{t("share.x")}</button>
      <button type="button" className={secondary} onClick={copy} aria-live="polite">
        {copied ? <Check size={16}/> : <Link2 size={16}/>}{t(copied ? "share.copied" : "share.copy")}
      </button>
      {!imageFailed && <a download="nikkeari-team.png" href={image} className={secondary + " col-span-2"}>
        <Download size={17}/>{t("share.download")}
      </a>}
    </div>
    {manual && <input className="theme-field w-full" readOnly aria-label={t("share.copy")} ref={fallback} value={manual} onFocus={e => e.target.select()}/>}
    <LocalNotice/>
  </div>;
}

function LocalNotice() {
  const { t } = useI18n();
  const [local, setLocal] = useState(false);
  useEffect(() => setLocal(["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)), []);
  return local ? <p className="text-xs text-warning">{t("share.local")}</p> : null;
}
