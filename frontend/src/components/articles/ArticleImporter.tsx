"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ClipboardPaste, FileUp, Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { ArticleDraft } from "@/lib/articles";
import { isArticlePackage, maxPackageBytes, parseArticlePackage, uploadArticlePackage, type ImportPlan } from "@/lib/articleImport";

type Props = { enabled: boolean; onReady: (draft: ArticleDraft) => void };
const button = "min-h-11 rounded-xl border border-tint/15 px-4 text-sm font-semibold hover:bg-tint/10 disabled:opacity-50";
const primary = "min-h-11 rounded-xl bg-sky-700 px-4 text-sm font-bold text-on-action hover:bg-sky-600 disabled:opacity-50";

async function sendImage(image: Blob, index: number, signal: AbortSignal) {
  const form = new FormData();
  form.set("file", image, "article-" + (index + 1) + "." + image.type.split("/")[1]);
  form.set("reuse_identical", "true");
  const response = await fetch("/api/admin/articles/images", { method: "POST", body: form, signal });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()).image_id;
}

export default function ArticleImporter({ enabled, onReady }: Props) {
  const { t, locale } = useI18n();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState(false);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const completed = useRef<string[]>([]);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function prepare(value: string) {
    try {
      const parsed = parseArticlePackage(value);
      completed.current = [];
      setProgress(0);
      setFailed(false);
      setProblem("");
      setPlan(parsed);
    } catch {
      setProblem("import.invalid");
    }
  }

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const text = event.clipboardData?.getData("text/plain");
      if (!text || !isArticlePackage(text)) return;
      event.preventDefault();
      event.stopPropagation();
      if (plan || reading) return;
      if (!enabled) { setProblem("import.protected"); return; }
      prepare(text);
    }
    window.addEventListener("paste", paste, true);
    return () => window.removeEventListener("paste", paste, true);
  }, [enabled, plan, reading]);

  async function readFile(files: File[]) {
    if (!enabled || plan || reading || !files.length) return;
    if (files.length !== 1 || files[0].size > maxPackageBytes) {
      setProblem("import.invalid");
      return;
    }
    setReading(true);
    try { prepare(await files[0].text()); }
    catch { setProblem("import.invalid"); }
    finally { setReading(false); }
  }

  function close() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setPlan(null);
    completed.current = [];
  }

  async function start() {
    if (!enabled || !plan || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const draft = await uploadArticlePackage(plan, completed.current,
        (blob, i) => sendImage(blob, i, AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])), setProgress);
      if (controller.signal.aborted) return;
      close();
      onReady(draft);
    } catch {
      if (controller.signal.aborted) return;
      active.current = null;
      setBusy(false);
      setFailed(true);
    }
  }

  const total = plan?.images.length ?? 0;
  return <>
    {enabled && <section aria-label={t("import.heading")}
      onDragOver={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDrag(true); } }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrag(false); }}
      onDrop={event => { event.preventDefault(); setDrag(false); void readFile(Array.from(event.dataTransfer.files)); }}
      className={"flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed bg-gradient-to-r from-cyan-500/10 to-violet-500/10 p-4 sm:p-5 " +
        (drag ? "border-cyan-400 bg-sky-500/20" : "border-sky-500/40")}>
      <div className="min-w-0 flex-1 basis-72 space-y-1.5">
        <h2 className="flex items-center gap-2 font-bold text-heading"><ClipboardPaste size={19} className="text-info-bright"/>{t("import.heading")}</h2>
        <p className="text-sm leading-relaxed text-subtle">{t("import.hint")}</p>
      </div>
      <input type="file" hidden ref={input} accept=".json,application/json" onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        void readFile(files);
      }}/>
      <button type="button" disabled={reading} className={button+" inline-flex items-center gap-2 bg-surface"}
        onClick={() => input.current?.click()}><FileUp size={16}/>{t("import.file")}</button>
    </section>}
    {problem && <p role="alert" className="text-sm text-loss-bright">{t(problem)}</p>}
    <Dialog.Root open={!!plan} onOpenChange={open => { if (!open && !busy) close(); }}>
      {plan && <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm"/>
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] max-h-[90dvh] w-[min(30rem,94vw)] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-auto rounded-2xl bg-dialog p-5 text-content shadow-2xl ring-1 ring-tint/15">
          <Dialog.Title className="text-xl font-bold">{t("import.heading")}</Dialog.Title>
          <Dialog.Description className="text-sm leading-relaxed text-subtle">{t("import.confirm")}</Dialog.Description>
          <div className="space-y-2 rounded-xl bg-surface-inset p-4">
            <span className="text-sm font-bold text-info-bright">{t("articles." + plan.kind)}</span>
            <p className="break-words font-bold">{plan.title}</p>
            <p className="flex items-center gap-2 text-sm text-subtle"><ImageIcon className="shrink-0" size={17}/>{t("import.size", {
              count: plan.placements, total, kb: Math.ceil(plan.bytes / 1024).toLocaleString(locale),
            })}</p>
          </div>
          {plan.kind === "season" && <p className="text-sm text-subtle">{t("import.season")}</p>}
          {(busy || failed) && total > 0 && <div role="status" className="text-sm">
            {t("import.progress", { done: progress, total })}
            <progress max={total} value={progress} className="mt-2 block h-2 w-full accent-sky-500"/>
          </div>}
          {failed && <p role="alert" className="text-sm text-loss-bright">{t("import.failed", { n: progress + 1 })}</p>}
          {!enabled && <p role="alert">{t("import.protected")}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={button} onClick={close}>{t("articles.cancel")}</button>
            <button type="button" className={primary} onClick={start} disabled={!enabled || busy}>
              {t(busy ? "import.busy" : failed ? "import.retry" : "import.start")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
  </>;
}
