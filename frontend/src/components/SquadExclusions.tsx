"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Ban, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { readBrowserStorage } from "@/lib/browserStorage";
import { EXCLUSIONS_KEY, exclusionIds } from "@/lib/squadAuto";
import { EMPTY_SLOT } from "@/lib/squadBuilder";
import type { Unit } from "@/lib/squadImage";
import { Avatar } from "./SquadBuilder";
import { action, compact, field } from "./SquadLibrary";

function subscribe(update:()=>void){
  const sync=(e:StorageEvent)=>{if(!e.key||e.key===EXCLUSIONS_KEY)update()};
  window.addEventListener("storage",sync);
  window.addEventListener(EXCLUSIONS_KEY,update);
  return ()=>{window.removeEventListener("storage",sync);window.removeEventListener(EXCLUSIONS_KEY,update)};
}
const read=()=>readBrowserStorage(EXCLUSIONS_KEY);

export function useExclusions(){
  const raw=useSyncExternalStore(subscribe,read,()=>null);
  return useMemo(()=>new Set(exclusionIds(raw)),[raw]);
}

export function SquadExclusions({characters,excluded,disabled}:{
  characters:Unit[];excluded:Set<number>;disabled:boolean;
}){
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState(new Set<number>());
  const [query,setQuery]=useState("");
  const [only,setOnly]=useState(false);
  const [error,setError]=useState("");
  const [original,setOriginal]=useState<string|null>(null);
  function show(value:boolean){
    if(value){
      setDraft(new Set(excluded));setOriginal(read());setError("");setQuery("");setOnly(false);
    }
    setOpen(value);
  }
  function save(){
    if(original!==read()){setError(t("bookmarks.conflict"));return}
    try{
      localStorage.setItem(EXCLUSIONS_KEY,JSON.stringify([...draft]));
      window.dispatchEvent(new Event(EXCLUSIONS_KEY));
      setOpen(false);
    }catch{setError(t("bookmarks.writeError"))}
  }
  function toggle(id:number){
    const next=new Set(draft);
    if(next.has(id))next.delete(id);else next.add(id);
    setDraft(next);
  }
  const normalize=(value:string)=>value.normalize("NFKC").toLowerCase().replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96)).replace(/\s/g,"");
  const term=normalize(query);
  const list=open?characters.filter(c=>c.id!==EMPTY_SLOT&&(!only||draft.has(c.id))&&normalize(c.name).includes(term)):[];
  return <Dialog.Root open={open} onOpenChange={show}>
    <Dialog.Trigger disabled={disabled} className={action+" mt-3 w-full sm:w-auto"}>
      <Ban size={16} className={excluded.size?"text-danger":"text-muted"}/>{t("auto.exclude",{n:excluded.size})}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] flex h-[min(88dvh,46rem)] w-[min(44rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl bg-dialog p-4 text-content shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <Dialog.Title className="font-bold">{t("auto.exclude",{n:draft.size})}</Dialog.Title>
          <Dialog.Close aria-label={t("common.close")} className={compact}><X size={18}/></Dialog.Close>
        </div>
        <Dialog.Description className="text-sm text-subtle">{t("auto.excludeHelp")}</Dialog.Description>
        <input type="search" className={field} aria-label={t("articles.searchCharacters")} placeholder={t("articles.searchCharacters")} value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="flex items-center justify-between gap-2 text-sm">
          <label className="inline-flex min-h-10 items-center gap-2"><input className="size-4 accent-violet-600" type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>{t("auto.excludedOnly")}</label>
          <button type="button" className="min-h-10 font-bold text-info-bright disabled:opacity-40" disabled={!draft.size} onClick={()=>{setDraft(new Set());setOnly(false)}}>{t("common.clear")}</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="grid grid-cols-4 gap-2 p-1 sm:grid-cols-7">
            {list.map(c=><button type="button" key={c.id} aria-label={c.name} aria-pressed={draft.has(c.id)} onClick={()=>toggle(c.id)}
              className="control-focus relative min-w-0 rounded-xl p-1.5 hover:bg-surface-hover aria-pressed:bg-red-500/15 aria-pressed:ring-2 aria-pressed:ring-red-500">
              <Avatar id={c.id} unit={c}/>
              {draft.has(c.id)&&<span className="absolute right-0 top-0 rounded-full bg-red-600 p-1 text-white"><Ban size={15}/></span>}
            </button>)}
          </div>
          {!list.length&&<p className="p-4 text-center text-sm text-subtle">{t("auto.noUnits")}</p>}
        </div>
        {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
        <button type="button" onClick={save} className="control-focus min-h-12 rounded-xl bg-violet-700 px-4 font-bold text-white hover:bg-violet-600">{t("auto.applyExclude")}</button>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
