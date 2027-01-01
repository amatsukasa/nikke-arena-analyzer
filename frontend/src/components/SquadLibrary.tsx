"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Copy, Download, HardDrive, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { emptyBoard, MAX_FILE, newLibrary, parseSquads, SQUAD_KEY, writeSquads, type Board, type Squads } from "@/lib/squadBuilder";
import { downloadBlob } from "@/lib/squadImage";

export const action = "theme-secondary control-focus inline-flex min-h-11 items-center justify-center gap-1.5";
export const field = "control-focus min-h-11 min-w-0 rounded-xl border border-control-line bg-field p-2 text-base text-field-ink";
export const compact = "control-focus inline-grid size-11 shrink-0 place-items-center rounded-xl text-subtle enabled:hover:bg-tint/10 disabled:opacity-30";
const primary = "control-focus flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 py-2 font-bold text-on-action hover:bg-violet-600";
function read() {
  try {return window.localStorage.getItem(SQUAD_KEY);} catch {return undefined;}
}
function subscribe(update:()=>void) {
  const sync=(e:StorageEvent)=>{if(e.key===SQUAD_KEY||e.key===null) update()};
  window.addEventListener("storage",sync);
  window.addEventListener(SQUAD_KEY,update);
  return ()=>{window.removeEventListener("storage",sync);window.removeEventListener(SQUAD_KEY,update)};
}

export function useSquads() {
  const raw=useSyncExternalStore(subscribe,read,()=>undefined);
  const {t}=useI18n();
  const [error,report]=useState("");
  const [history,setHistory]=useState<{expected:string;stack:Squads[]}|null>(null);
  const parsed=useMemo(()=>{
    if(raw===undefined) return null;
    try {return raw===null?newLibrary(t("builder.default")):parseSquads(raw)} catch {return null}
  },[raw,t]);
  const data=parsed??newLibrary(t("builder.default"));
  const current=data.sets[data.selected];
  const stack=history && history.expected===raw?history.stack:[];
  function commit(next:Squads,undo=false,restore=false) {
    if(raw===undefined||(!parsed&&!restore)){report(t("bookmarks.storage"));return false}
    try {
      if(!writeSquads(localStorage,raw,next)){
        report(t("bookmarks.conflict"));
        window.dispatchEvent(new Event(SQUAD_KEY));
        return false;
      }
    }catch{report(t("bookmarks.writeError"));return false}
    setHistory({expected:JSON.stringify(next),stack:undo?stack.slice(0,-1):parsed?[...stack.slice(-14),parsed]:[]});
    report("");
    window.dispatchEvent(new Event(SQUAD_KEY));
    return true;
  }
  function edit(rows:Board){
    return commit({...data,sets:data.sets.map((s,i)=>i===data.selected?{...s,rows}:s)});
  }
  return {raw,data,current,broken:!parsed,commit,edit,error,report,canUndo:!!stack.length,
    undo:()=>stack.length>0&&commit(stack[stack.length-1],true)};
}

type Mode="new"|"copy"|"rename"|"backup"|"delete";
export function LibraryControls({library,reset}:{library:ReturnType<typeof useSquads>;reset:()=>void}) {
  const {t}=useI18n();
  const {raw,broken,current,data,commit,error,report}=library;
  const [dialog,setDialog]=useState<{mode:Mode;original:string|null}|null>(null);
  const [name,setName]=useState("");
  const [pending,setPending]=useState<Squads|null>(null);
  const [reading,setReading]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const mode=dialog?.mode;
  function open(mode:Mode){
    setName(mode==="rename"?current.name:"");
    setPending(null);report("");setDialog({mode,original:raw});
  }
  function title(mode:Mode){
    return t(({new:"builder.new",copy:"builder.copy",rename:"bookmarks.rename",backup:"bookmarks.backup",delete:"bookmarks.delete"})[mode]);
  }
  function apply(next:Squads,restore=false) {
    if(dialog && dialog.original!==raw){report(t("bookmarks.conflict"));return}
    if(commit(next,false,restore)){reset();setDialog(null)}
  }
  async function importFile(file:File){
    setPending(null);setReading(true);report("");
    try{
      if(file.size>MAX_FILE) throw new Error();
      const text=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      setPending(parseSquads(text));
    }catch{report(t("bookmarks.invalidBackup"))}
    finally{setReading(false)}
  }
  function submit(){
    if(mode==="backup"){if(pending)apply(pending,true);return}
    const sets=data.sets.slice();
    if(mode==="delete"){
      sets.splice(data.selected,1);
      apply(sets.length?{...data,sets,selected:Math.min(data.selected,sets.length-1)}:newLibrary(t("builder.default")));
      return;
    }
    const value=name.trim();
    if(!value||sets.some((s,i)=>s.name===value&&(mode!=="rename"||i!==data.selected))){
      report(t("builder.invalid"));return;
    }
    if(mode==="rename"){sets[data.selected]={...current,name:value};apply({...data,sets});return}
    sets.push({name:value,rows:mode==="copy"?current.rows.map(r=>[...r]):emptyBoard()});
    apply({...data,sets,selected:sets.length-1});
  }
  return <>
    <div className="flex flex-wrap items-center gap-1">
      <select className={field+" w-full flex-auto font-bold sm:w-52 sm:max-w-80"} aria-label={t("builder.set")} value={data.selected} disabled={broken}
        onChange={e=>apply({...data,selected:Number(e.target.value)})}>
        {data.sets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}
      </select>
      <button type="button" className={action} disabled={broken} onClick={()=>open("new")}><Plus size={16}/>{title("new")}</button>
      {([["rename",Pencil],["copy",Copy],["delete",Trash2],["backup",HardDrive]] as const).map(([key,Icon])=>
        <button key={key} type="button" className={key==="backup"?action:compact} title={title(key)} aria-label={title(key)}
          disabled={broken&&key!=="backup"} onClick={()=>open(key)}><Icon size={18}/>{key==="backup"&&title(key)}</button>)}
    </div>
    {mode&&<Dialog.Root open onOpenChange={v=>{if(!v&&!reading)setDialog(null)}}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[101] max-h-[90dvh] w-[min(28rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-dialog p-5 text-content shadow-2xl">
          <form onSubmit={e=>{e.preventDefault();submit()}} className="grid gap-4">
            <div className="flex items-center justify-between"><Dialog.Title className="text-lg font-bold">{title(mode)}</Dialog.Title>
              <Dialog.Close asChild><button type="button" aria-label={t("common.close")} className={compact}><X size={20}/></button></Dialog.Close></div>
            {mode==="backup"?<>
              <p className="text-sm text-subtle">{t("builder.backup",{count:data.sets.length})}</p>
              <button type="button" className={action} disabled={broken} onClick={()=>downloadBlob(new Blob([JSON.stringify(data)],{type:"application/json"}),"nikkeari-squads.json")}><Download size={16}/>{t("bookmarks.export")}</button>
              <input ref={input} hidden type="file" accept=".json,application/json" onChange={e=>{
                const file=e.target.files?.[0];e.target.value="";if(file)void importFile(file);
              }}/>
              <button type="button" disabled={reading} className={action} onClick={()=>input.current?.click()}><Upload size={16}/>{t("bookmarks.import")}</button>
              {pending&&<p className="text-warning">{t("builder.restore",{count:pending.sets.length})}</p>}
            </>:mode==="delete"?<p className="break-all">{t("builder.confirm",{name:current.name})}</p>:
              <label className="grid gap-2">{t("builder.set")}<input autoFocus required maxLength={48} className={field} value={name} onChange={e=>setName(e.target.value)}/></label>}
            {error&&<p role="alert" className="text-danger">{error}</p>}
            {(mode!=="backup"||pending)&&<button type="submit" className={mode==="delete"?action+" text-danger":primary}>
              {mode==="backup"?t("bookmarks.replace"):mode==="rename"?t("bookmarks.save"):title(mode)}</button>}
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
  </>;
}
