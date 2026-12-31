"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Download, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { deleteFolder, MAX_BYTES, MAX_NAME, MAX_NOTE, parseBookmarks, type Bookmark, type Bookmarks } from "@/lib/teamBookmarks";
import TeamDisplay from "./TeamDisplay";

export type Editor = { kind: "team"; team: Bookmark; characters: ComponentProps<typeof TeamDisplay>["allCharacters"] }
  | { kind: "folders" } | { kind: "backup" };

const primary = "control-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-on-action hover:bg-blue-600";
const secondary = "theme-secondary control-focus inline-flex min-h-11 items-center justify-center gap-2";
const input = "control-focus min-w-0 rounded-xl border border-control-line bg-field p-3 text-base text-field-ink";
const iconButton = "control-focus grid size-11 shrink-0 place-items-center rounded-lg hover:bg-tint/10";

export default function BookmarkDialog({ editor, data, close, submit, broken }: {
  broken: boolean;
  editor: Editor; data: Bookmarks; close: () => void;
  submit: (next: Bookmarks, message: string) => string;
}) {
  const { t } = useI18n();
  const team = editor.kind === "team" ? editor.team : null;
  const [draft, setDraft] = useState(data);
  const [selected, setSelected] = useState(team?.folders ?? []);
  const [note, setNote] = useState(team?.note ?? "");
  const [name, setName] = useState("");
  const [rename, setRename] = useState("");
  const [error, setError] = useState("");
  const [backup, setBackup] = useState<Bookmarks | null>(null);
  const [reading, setReading] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const fileField = useRef<HTMLInputElement>(null);
  const title = t(editor.kind === "team" ? "bookmarks.edit" : editor.kind === "backup" ? "bookmarks.backup" : "bookmarks.manage");

  function changeFolder() {
    const value = name.trim();
    if (!value || [t("common.all"), t("bookmarks.inbox")].includes(value)
      || draft.folders.some(f => f.id !== rename && f.name === value)) {
      setError(t("bookmarks.invalidName"));
      return;
    }
    const id = rename || "f-" + Array.from(crypto.getRandomValues(new Uint32Array(3))).join("-");
    const folders = rename ? draft.folders.map(f => f.id === id ? { id, name: value } : f)
      : [...draft.folders, { id, name: value }];
    setDraft({ ...draft, folders });
    if (team) setSelected([...selected, id]);
    setName("");
    setRename("");
    setError("");
  }

  function save() {
    if (name.trim() || rename) {
      setError(t("bookmarks.finishFolder"));
      nameField.current?.focus();
      return;
    }
    const teams = draft.teams.map(item => item === team ? { ...item, folders: selected, note } : item);
    setError(submit({ ...draft, teams }, t("bookmarks.updated")));
  }

  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "nikkeari-bookmarks-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function preview(file: File) {
    setReading(true);
    setError("");
    setBackup(null);
    try {
      if (file.size > MAX_BYTES) throw new Error("File too large");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setBackup(parseBookmarks(text));
    } catch { setError(t("bookmarks.invalidBackup")); }
    finally { setReading(false); }
  }

  const counts = (value: Bookmarks) => t("bookmarks.counts", { teams: value.teams.length, folders: value.folders.length });

  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] flex max-h-[90dvh] w-[min(30rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-control-line bg-dialog text-content shadow-2xl"
        aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement)?.focus(); }}>
        <div className="flex items-center justify-between gap-2 border-b border-tint/10 px-4 py-2">
          <Dialog.Title className="text-lg font-bold text-heading">{title}</Dialog.Title>
          <Dialog.Close className={iconButton} aria-label={t("common.close")}><X size={19}/></Dialog.Close>
        </div>
        <div className="space-y-4 overflow-y-auto overscroll-contain p-4">
          {editor.kind === "team" && <>
            <TeamDisplay charIds={[...editor.team.slots]} allCharacters={editor.characters}/>
            <label className="block space-y-2 text-sm font-bold">{t("bookmarks.note")}
              <textarea className={input + " mt-2 block w-full font-normal"} rows={3} maxLength={MAX_NOTE}
                value={note} onChange={e => setNote(e.target.value)}/>
            </label>
          </>}
          {editor.kind === "backup" ? <>
            <p className="text-sm leading-relaxed text-muted">{t("bookmarks.local")} {t("bookmarks.privacy")}</p>
            <div className="rounded-xl bg-surface-raised p-4">
              <p className="mb-3 text-sm font-semibold">{broken ? t("bookmarks.storage") : t("bookmarks.current") + " · " + counts(data)}</p>
              <button type="button" className={secondary} onClick={download} disabled={!data.teams.length && !data.folders.length}>
                <Download size={17}/>{t("bookmarks.export")}
              </button>
            </div>
            <input type="file" ref={fileField} hidden accept=".json,application/json" onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void preview(file);
            }}/>
            <button type="button" className={secondary} disabled={reading} onClick={() => fileField.current?.click()}>
              <Upload size={17}/>{t("bookmarks.import")}
            </button>
            {backup && <div role="status" className="space-y-2 rounded-xl bg-amber-400/10 p-4 text-sm text-warning-bright">
              <strong>{t("bookmarks.file")} · {counts(backup)}</strong>
              <p>{t("bookmarks.replaceNotice")}</p>
            </div>}
          </> : <>
            <div>
              <p className="mb-2 text-sm font-bold">{t(team ? "bookmarks.multiple" : "bookmarks.keep")}</p>
              <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); changeFolder(); }}>
                <input ref={nameField} className={input + " flex-1 basis-36"} maxLength={MAX_NAME}
                  placeholder={t("bookmarks.name")} aria-label={t("bookmarks.name")} value={name} onChange={e => setName(e.target.value)}/>
                <button className={secondary} type="submit">{rename ? <Pencil size={16}/> : <Plus size={16}/>}{t(rename ? "bookmarks.rename" : "bookmarks.create")}</button>
                {rename && <button type="button" className={iconButton} aria-label={t("articles.cancel")} onClick={() => { setRename(""); setName(""); setError(""); }}><X size={16}/></button>}
              </form>
            </div>
            <div className="divide-y divide-tint/10">
              {draft.folders.map(f => team ? <label key={f.id} className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-sm [overflow-wrap:anywhere]">
                <input className="size-5 shrink-0 accent-blue-600" type="checkbox" checked={selected.includes(f.id)}
                  onChange={e => setSelected(e.target.checked ? [...selected, f.id] : selected.filter(id => id !== f.id))}/>
                {f.name}
              </label> : <div className="flex min-h-12 items-center gap-1" key={f.id}>
                <span className="flex-1 text-sm [overflow-wrap:anywhere]">{f.name}</span>
                <button type="button" className={iconButton} aria-label={t("bookmarks.rename") + " " + f.name}
                  onClick={() => { setRename(f.id); setName(f.name); nameField.current?.focus(); }}><Pencil size={17}/></button>
                <button type="button" className={iconButton + " text-danger"} aria-label={t("bookmarks.delete") + " " + f.name}
                  onClick={() => {
                    if (!window.confirm(t("bookmarks.confirmFolder", { name: f.name }))) return;
                    setDraft(deleteFolder(draft, f.id));
                    if (rename === f.id) { setRename(""); setName(""); }
                  }}><Trash2 size={17}/></button>
              </div>)}
            </div>
          </>}
        </div>
        <div className="space-y-2 border-t border-tint/10 p-4">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Dialog.Close className={secondary}>{t("articles.cancel")}</Dialog.Close>
            {editor.kind !== "backup" ? <button type="button" className={primary} onClick={save}>{t("bookmarks.save")}</button>
              : backup && <button type="button" className={primary} onClick={() => setError(submit(backup, t("bookmarks.restored")))}>{t("bookmarks.replace")}</button>}
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
