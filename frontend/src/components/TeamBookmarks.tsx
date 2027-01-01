"use client";

import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { ChevronRight, Folder, FolderPlus, HardDrive, Inbox, Layers, Pencil, Star, Undo2, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { addTeam, EMPTY, isLineup, lineupKey, parseBookmarks, removeTeam, STORAGE_KEY, writeBookmarks,
  type Bookmark, type Bookmarks, type Lineup } from "@/lib/teamBookmarks";
import TeamDisplay from "./TeamDisplay";
import { ShareButton } from "./TeamShare";
import BookmarkDialog, { type Editor } from "./BookmarkDialog";

type Characters = ComponentProps<typeof TeamDisplay>["allCharacters"];
type Snapshot = string | null | undefined;
function snapshot(): Snapshot {
  try { return window.localStorage.getItem(STORAGE_KEY); } catch { return undefined; }
}
function subscribe(refresh: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) refresh();
  };
  window.addEventListener("storage", sync);
  window.addEventListener(STORAGE_KEY, refresh);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(STORAGE_KEY, refresh);
  };
}
const serverSnapshot = () => undefined;

type Library = {
  data: Bookmarks;
  broken: boolean;
  index: Map<string, Bookmark>;
  filter: string;
  select: (filter: string) => void;
  open: (editor: Editor) => void;
  toggle: (slots: Lineup, characters: Characters) => void;
};
const Context = createContext<Library | null>(null);
export function useLibrary() {
  const library = useContext(Context);
  if (!library) throw new Error("Missing BookmarkProvider");
  return library;
}

export function BookmarkProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const parsed = useMemo(() => {
    if (raw === undefined) return null;
    try { return raw === null ? EMPTY : parseBookmarks(raw); } catch { return null; }
  }, [raw]);
  const data = parsed ?? EMPTY;
  const index = useMemo(() => new Map(data.teams.map(team => [lineupKey(team.slots), team])), [data]);
  const [selected, select] = useState("all");
  const filter = selected === "inbox" || data.folders.some(f => f.id === selected) ? selected : "all";
  const [dialog, setDialog] = useState<{ editor: Editor; base: Bookmarks; raw: Snapshot } | null>(null);
  const [toast, notify] = useState<{
    message: string;
    edit?: { key: string; characters: Characters };
    undo?: { previous: Bookmarks; expected: string };
    error?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => notify(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function open(editor: Editor) {
    notify(null);
    setDialog({ editor, base: data, raw });
  }

  function commit(next: Bookmarks, expected: Snapshot) {
    if (expected === undefined) return t("bookmarks.storage");
    try {
      if (!writeBookmarks(window.localStorage, expected, next)) {
        window.dispatchEvent(new Event(STORAGE_KEY));
        return t("bookmarks.conflict");
      }
      window.dispatchEvent(new Event(STORAGE_KEY));
      return "";
    } catch { return t("bookmarks.writeError"); }
  }

  function toggle(slots: Lineup, characters: Characters) {
    const key = lineupKey(slots);
    const existing = index.get(key);
    if (existing && (existing.folders.length || existing.note) && !window.confirm(t("bookmarks.confirmRemove"))) return;
    const next = existing ? removeTeam(data, slots) : addTeam(data, slots);
    const error = parsed ? commit(next, raw) : t("bookmarks.storage");
    if (error) notify({ message: error, error: true });
    else if (existing) notify({ message: t("bookmarks.removed"), undo: { previous: data, expected: JSON.stringify(next) } });
    else notify({ message: t("bookmarks.saved"), edit: { key, characters } });
  }

  function undoRemoval() {
    if (!toast?.undo) return;
    // Never replace intervening edits, including changes made in a different tab.
    const error = commit(toast.undo.previous, toast.undo.expected);
    notify(error ? { message: error, error: true } : null);
  }

  return <Context.Provider value={{ data, broken: !parsed, index, filter, select, open, toggle }}>
    {children}
    {toast && <div className="fixed inset-x-3 bottom-6 z-[90] mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-2xl border border-control-line bg-dialog px-4 py-2 text-sm text-heading shadow-2xl">
      <span role={toast.error ? "alert" : "status"}>{toast.message}</span>
      {toast.edit && index.has(toast.edit.key) &&
        <button type="button" className="control-focus flex min-h-11 items-center gap-1.5 font-bold text-info-bright" onClick={() => {
          const team = toast.edit && index.get(toast.edit.key);
          if (team && toast.edit) open({ kind: "team", team, characters: toast.edit.characters });
        }}><Pencil size={16}/>{t("bookmarks.choose")}</button>}
      {toast.undo && <button type="button" className="control-focus flex min-h-11 items-center gap-1.5 font-bold text-info-bright"
        onClick={undoRemoval}><Undo2 size={16}/>{t("bookmarks.undo")}</button>}
      <button type="button" aria-label={t("common.close")} className="control-focus grid size-11 place-items-center" onClick={() => notify(null)}><X size={17}/></button>
    </div>}
    {dialog && <BookmarkDialog broken={dialog.raw === raw && !parsed} editor={dialog.editor} data={dialog.base} close={() => setDialog(null)}
      submit={(next, message) => {
        const error = commit(next, dialog.raw);
        if (!error) {
          setDialog(null);
          if (dialog.editor.kind === "backup") select("all");
          notify({ message });
        }
        return error;
      }}/>}
  </Context.Provider>;
}

export function BookmarkStar({ ids, characters }: { ids: number[]; characters: Characters }) {
  const { index, toggle } = useLibrary();
  const { t } = useI18n();
  if (!isLineup(ids)) return null;
  const team = index.get(lineupKey(ids));
  const label = t(team ? "bookmarks.remove" : "bookmarks.add");
  return <button type="button" title={label} aria-label={label} aria-pressed={!!team}
    className="control-focus grid size-11 shrink-0 place-items-center rounded-xl text-subtle transition-colors hover:bg-amber-400/15 hover:text-warning-bright aria-pressed:bg-amber-400/10 aria-pressed:text-warning-bright"
    onClick={event => {
      event.stopPropagation();
      toggle(ids, characters);
    }}>
    <Star size={21} fill={team ? "currentColor" : "none"}/>
  </button>;
}

export function BookmarksTab({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { data } = useLibrary();
  return <button type="button" onClick={onClick} aria-pressed={active}
    className="dashboard-tab control-focus flex snap-start items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2.5 text-xs font-bold transition-all aria-pressed:bg-amber-700 md:rounded-xl md:px-5 md:py-3 md:text-base">
    <Star size={18} className={active ? "fill-current" : "text-warning"}/>
    <span>Bookmarks</span>
    {!!data.teams.length && <span className="text-xs tabular-nums">{data.teams.length}</span>}
  </button>;
}

export function BookmarksPanel({ characters, onDetails, tournaments = [] }: { characters: Characters; tournaments?: number[]; onDetails?: (slots: Lineup) => void }) {
  const { t, locale } = useI18n();
  const { data, broken, filter, select, open } = useLibrary();
  const names = new Map(data.folders.map(f => [f.id, f.name]));
  const counts = new Map<string, number>();
  for (const team of data.teams) {
    for (const id of team.folders.length ? team.folders : ["inbox"]) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const options = [{ id: "all", name: t("common.all") }, { id: "inbox", name: t("bookmarks.inbox") }, ...data.folders];
  const visible = data.teams.filter(team => filter === "all" || (filter === "inbox" ? !team.folders.length : team.folders.includes(filter)));
  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-xl font-bold text-heading"><Star className="fill-current text-warning"/>{t("bookmarks.title")}</h2>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="theme-secondary control-focus flex min-h-11 items-center gap-2" onClick={() => open({ kind: "folders" })} disabled={broken}>
          <FolderPlus size={17}/>{t("bookmarks.manage")}
        </button>
        <button type="button" className="theme-secondary control-focus flex min-h-11 items-center gap-2" onClick={() => open({ kind: "backup" })}>
          <HardDrive size={17}/>{t("bookmarks.backup")}
        </button>
      </div>
    </div>
    {broken ? <p role="alert" className="text-danger">{t("bookmarks.storage")}</p> : <>
      <div className="flex flex-wrap gap-2">
        {options.map(({ id, name }) => {
          const Icon = id === "all" ? Layers : id === "inbox" ? Inbox : Folder;
          return <button key={id} type="button" aria-pressed={filter === id} onClick={() => select(id)}
            className="control-focus flex min-h-11 max-w-full items-center gap-2 rounded-xl bg-surface-raised/60 px-3 py-2 text-left text-sm font-bold text-muted ring-1 ring-tint/10 hover:bg-surface-hover aria-pressed:bg-amber-400/10 aria-pressed:text-warning-bright aria-pressed:ring-amber-500/60">
            <Icon size={16} className="shrink-0"/><span className="[overflow-wrap:anywhere]">{name}</span>
            <span className="text-xs tabular-nums">{id === "all" ? data.teams.length : counts.get(id) ?? 0}</span>
          </button>;
        })}
      </div>
      <p className="text-xs leading-relaxed text-subtle">{t("bookmarks.local")} {onDetails && t("bookmarks.scope")}</p>
      {!visible.length && <p className="rounded-2xl bg-surface-raised/40 p-8 text-center text-sm text-muted">
        {t(data.teams.length ? "bookmarks.emptyFolder" : "bookmarks.empty")}
      </p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {visible.map(team => <article key={lineupKey(team.slots)} className="flex min-w-0 flex-col gap-3 rounded-2xl bg-surface-raised/50 p-3 ring-1 ring-tint/10 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-1">
            <TeamDisplay charIds={[...team.slots]} allCharacters={characters}/>
            <BookmarkStar ids={[...team.slots]} characters={characters}/>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(team.folders.length ? team.folders : ["inbox"]).map(id => <span key={id}
              className="max-w-full rounded-md bg-blue-500/10 px-2 py-1 text-xs font-semibold text-info-bright [overflow-wrap:anywhere]">
              {names.get(id) ?? t("bookmarks.inbox")}
            </span>)}
            <span className="ml-auto text-xs tabular-nums text-subtle">{new Date(team.savedAt).toLocaleDateString(locale)}</span>
          </div>
          {team.note && <p className="whitespace-pre-wrap text-sm text-content-soft [overflow-wrap:anywhere]">{team.note}</p>}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-1 border-t border-tint/10 pt-1">
            <button type="button" title={t("bookmarks.edit")} aria-haspopup="dialog"
              className="control-focus inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-500/10 px-3 text-sm font-bold text-info-bright transition-colors hover:bg-blue-500/20"
              onClick={() => open({ kind: "team", team, characters })}>
              <Pencil size={16} aria-hidden="true"/>{t("bookmarks.editButton")}
            </button>
            <ShareButton slots={team.slots} tournaments={tournaments}/>
            {onDetails && <button type="button" onClick={() => onDetails(team.slots)} className="control-focus flex min-h-11 items-center gap-1 font-bold text-analysis-bright">
              {t("bookmarks.details")}<ChevronRight size={16}/>
            </button>}
          </div>
        </article>)}
      </div>
    </>}
  </section>;
}
