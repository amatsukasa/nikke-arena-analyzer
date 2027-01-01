"use client";

import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowRight, ChartNoAxesColumn, Check, ChevronRight, Copy, Folder, Layers3, LockKeyhole, LockKeyholeOpen, Pencil, RefreshCw, Save, Scale, Search, Sparkles, Star, Trophy } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { BookmarkStar, useLibrary } from "./TeamBookmarks";
import SquadBuilder, { Avatar } from "./SquadBuilder";
import { field, useSquads } from "./SquadLibrary";
import { MetricLine, SquadActions, useBuilderStats } from "./SquadOverview";
import { SquadExclusions, useExclusions } from "./SquadExclusions";
import { allowed, compositionKey, fullBoard, lockBoard, readSharedBoard, validRow, type Plan, type Priority, type RequestPlan } from "@/lib/squadAuto";
import { availableSetName, emptyBoard, place, positions, type Squad, type SquadSearch, type SquadSelection, type Board } from "@/lib/squadBuilder";

type Props={
  characters:ComponentProps<typeof BookmarkStar>["characters"];tournaments:number[];privateId?:number;
  season?:string;shared?:string|null;onBrowse:()=>void;
  onSearch?:(request:SquadSearch)=>void;
};
const base="min-w-0 rounded-2xl bg-surface-raised/55 ring-1 ring-tint/10";
const primary="control-focus inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-700 via-indigo-700 to-blue-700 px-4 py-3 text-sm font-extrabold text-white shadow-lg shadow-violet-700/20 hover:brightness-110 disabled:opacity-50";
const secondary="control-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-surface-raised/70 px-3 py-2 text-sm font-bold text-content ring-1 ring-tint/10 hover:bg-surface-hover";
const planModes=[["balance",Scale],["wins",Trophy],["usage",ChartNoAxesColumn]] as const;

export default function SquadAutoBuilder({characters,tournaments,privateId,season="",shared,onBrowse,onSearch}:Props){
  const {t}=useI18n();
  const library=useSquads();
  const bookmarks=useLibrary();
  const stats=useBuilderStats(tournaments,privateId);
  const info={stats,season,privateId};
  const catalog=useMemo(()=>new Map(characters.map(c=>[c.id,c])),[characters]);
  const sharedRows=useMemo(()=>readSharedBoard(shared??null),[shared]);
  const [mode,setMode]=useState<"auto"|"manual">("auto");
  const [editingTeam,setEditingTeam]=useState<{
    index:number;rows:Board;selection?:SquadSelection;save?:(rows:Board)=>boolean;
  }|null>(null);
  const [priority,setPriority]=useState<Priority>("balance");
  const [folder,setFolder]=useState("all");
  const [fill,setFill]=useState(true);
  const [result,setResult]=useState<(Plan&{source:"auto"|"link"|"manual";settings:string})|null>(()=>
    sharedRows?{rows:sharedRows,source:"link",limited:false,repeated:false,settings:""}:null);
  const [requestedLocks,setLocks]=useState<number[]>([]);
  const excluded=useExclusions();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  // Keep an immutable copy of the save target, independent of the editable name
  // and of which set happens to be selected in the manual editor.
  const [saved,setSaved]=useState<Squad|null>(null);
  const [draftName,setName]=useState<string|null>(null);
  const [renaming,setRenaming]=useState(false);
  const [copyName,setCopyName]=useState<string|null>(null);
  const sets=library.data.sets;
  const name=draftName??availableSetName(sets,t(sharedRows?"auto.shared":"auto.suggested"));
  const worker=useRef<Worker|null>(null);
  const resultPanel=useRef<HTMLDivElement>(null);
  const top=useRef<HTMLDivElement>(null);
  const actionsPanel=useRef<HTMLDivElement>(null);
  const activeFolder=folder==="none"||folder==="inbox"||bookmarks.data.folders.some(f=>f.id===folder)?folder:"all";
  const savedPool=useMemo(()=>bookmarks.data.teams.filter(b=>
      activeFolder==="all"||(activeFolder==="inbox"?!b.folders.length:b.folders.includes(activeFolder)))
    .map(b=>b.slots).filter(row=>validRow(row)&&row.every(id=>catalog.has(id))),[activeFolder,bookmarks.data,catalog]);
  const pool=useMemo(()=>savedPool.filter(row=>allowed(row,excluded)),[savedPool,excluded]);
  const roster=useMemo(()=>new Set(pool.flat()).size,[pool]);
  const searchPool=useMemo(()=>Object.values(stats?.metrics??{}).flatMap(card=>{
    const ids=card.character_ids;
    return ids&&validRow(ids)&&allowed(ids,excluded)&&ids.every(id=>catalog.has(id))&&compositionKey(ids)===card.canonical_id?[ids]:[];
  }),[stats?.metrics,catalog,excluded]);
  const allowSearch=fill||!savedPool.length;
  const hasCandidates=pool.length>0||(allowSearch&&searchPool.length>0);
  const settings=[activeFolder,priority,stats?.scope,allowSearch,[...excluded].join(","),pool.map(r=>r.join(",")).join(";")].join("/");
  const rows=result?.rows??emptyBoard();
  const filled=rows.filter(validRow).length;
  const used=positions(rows);
  const conflict=[...used.values()].some(list=>list.length>1);
  const locks=requestedLocks.filter(i=>allowed(rows[i],excluded));
  const affected=rows.some(row=>!allowed(row,excluded));
  const fixed=lockBoard(rows,locks);
  const complete=fullBoard(rows);
  const title=name.trim()||t("builder.set");
  const targetIndex=sets.findIndex(s=>s.name===saved?.name);
  const changedElsewhere=!!saved&&(targetIndex<0||JSON.stringify(sets[targetIndex].rows)!==JSON.stringify(saved.rows));
  const isSaved=!!saved&&!changedElsewhere&&name.trim()===saved.name&&JSON.stringify(saved.rows)===JSON.stringify(rows);
  const saveLabel=t(isSaved?"auto.saved":saved?"auto.overwrite":"auto.save");
  function rename(value:string){
    setName(value);library.report("");
  }
  const unavailable=sharedRows&&characters.length>0&&sharedRows.flat().some(id=>!catalog.has(id))&&result?.source==="link";
  const showSearch=!!onSearch&&!!(privateId||tournaments.length);
  useEffect(()=>()=>worker.current?.terminate(),[]);
  function reveal(ref:typeof top){
    requestAnimationFrame(()=>ref.current?.scrollIntoView({block:"start",behavior:"smooth"}));
  }
  function manual(){
    library.report("");setRenaming(false);setMode("manual");reveal(top);
  }
  function auto(){
    // Follow manual edits to the same saved set only if there was no pending draft.
    if(saved&&changedElsewhere&&targetIndex>=0&&name.trim()===saved.name&&JSON.stringify(rows)===JSON.stringify(saved.rows)){
      fromSaved(sets[targetIndex]);return;
    }
    setMode("auto");setError("");library.report("");reveal(top);
  }
  function fromSaved(squad:Squad){
    const source=squad.rows;
    const accepted=source.map((r,i)=>validRow(r)?[...r]:emptyBoard()[i]);
    setResult({source:"manual",rows:accepted,settings:"",limited:false,repeated:false});
    const counts=positions(accepted);
    // Keep complete, non-conflicting squads when filling a saved draft.
    const keep=accepted.flatMap((row,i)=>validRow(row)&&row.every(id=>counts.get(id)?.length===1)?[i]:[]);
    setLocks(keep.length===5?[]:keep);setSaved(squad);setName(squad.name);
    setMode("auto");setError("");library.report("");reveal(resultPanel);
  }
  function toggle(i:number){
    if(working)return;
    setLocks(old=>old.includes(i)?old.filter(n=>n!==i):[...old,i]);
  }
  function run(){
    if(working||!stats||!hasCandidates||locks.length===5)return;
    setError("");setWorking(true);library.report("");
    const plan:RequestPlan={pool,supplement:allowSearch?searchPool:[],priority,metrics:stats.metrics,fixed,
      previous:result?.source==="auto"&&result.settings===settings?rows:undefined};
    const stop=()=>{worker.current?.terminate();worker.current=null;setWorking(false)};
    try{
      const w=new Worker(new URL("../lib/squadWorker.ts",import.meta.url));
      worker.current=w;
      w.onmessage=(event:MessageEvent<Plan>)=>{
        stop();
        setLocks(locks);
        setResult({...event.data,source:"auto",settings});
        if(!result)setName(name);
        reveal(resultPanel);
      };
      w.onerror=()=>{stop();setError(t("auto.failed"))};
      w.postMessage(plan);
    }catch{stop();setError(t("auto.failed"))}
  }
  function save(edit:boolean,copy=false){
    const value=(copy?copyName??"":name).trim();
    if(!copy&&changedElsewhere){library.report(t("auto.changed"));return}
    const selected=copy||!saved?sets.length:targetIndex;
    if(!value||sets.some((s,i)=>i!==selected&&s.name===value)){library.report(t("builder.invalid"));return}
    const squad={name:value,rows:rows.map(row=>[...row])};
    const next=sets.slice();
    next[selected]=squad;
    if((!copy&&isSaved&&library.data.selected===selected)||library.commit({...library.data,selected,sets:next})){
      setSaved(squad);setName(value);setCopyName(null);
      if(edit)manual();
    }
  }
  function applyTeam(target:number,ids:number[],source:"search"|"manual"){
    if(working||locks.includes(target)||!validRow(ids))return;
    const usedElsewhere=positions(rows,target);
    if(ids.some(id=>usedElsewhere.has(id))||ids.join()===rows[target].join())return;
    const supplemented=(result?.supplemented??[]).filter(i=>i!==target);
    if(source==="search")supplemented.push(target);
    setResult({source:"auto",settings,rows:place(rows,target,ids),limited:false,repeated:false,supplemented});
    if(draftName===null)setName(name);
    setError("");library.report("");
  }
  function openTeam(index:number,selection?:SquadSelection){
    if(working||(mode==="auto"&&locks.includes(index)))return;
    // Keep the saved editor's original revision so another tab cannot be overwritten.
    const source=mode==="manual"?{rows:library.current.rows,save:library.edit}:{rows};
    library.report("");
    setEditingTeam({index,selection,...source});reveal(top);
  }
  function searchFromRow(request:SquadSearch){
    const index=request.target;
    onSearch?.({...request,useSelection:index===undefined?undefined:selection=>openTeam(index,selection)});
  }
  function finishTeam(ids?:number[]){
    if(!editingTeam)return;
    const {index:target,save}=editingTeam;
    if(ids){
      if(save){
        if(!save(place(editingTeam.rows,target,ids)))return;
      }else applyTeam(target,ids,"manual");
    }
    library.report("");
    setEditingTeam(null);
    requestAnimationFrame(()=>document.getElementById("builder-row-"+target)?.scrollIntoView({block:"center"}));
  }
  function replaceTeam(target:number){
    if(working||locks.includes(target))return;
    searchFromRow({target,used:[...positions(rows,target).keys()],apply:ids=>applyTeam(target,ids,"search"),manual:()=>openTeam(target)});
  }
  function teamActions(i:number,blank=false){
    const label=t("builder.team",{n:i+1})+" ";
    const searchLabel=t(blank?"auto.find":"builder.replace");
    const button="control-focus inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-bold disabled:opacity-50";
    return <div className="mt-3 flex w-full flex-wrap gap-2">
      {showSearch&&<button type="button" disabled={working} aria-label={label+searchLabel} onClick={()=>replaceTeam(i)}
        className={button+" basis-52 bg-violet-500/10 text-analysis-bright hover:bg-violet-500/20"}>
        <Search size={16} className="shrink-0"/>{searchLabel}
      </button>}
      <button type="button" disabled={working} aria-label={label+t("builder.manualTeam")} onClick={()=>openTeam(i)}
        className={button+" basis-40 bg-sky-500/10 text-info-bright hover:bg-sky-500/20"}>
        <Pencil size={16} className="shrink-0"/>{t("builder.manualTeam")}
      </button>
    </div>;
  }
  const search=()=>{
    const open=rows.findIndex(row=>!validRow(row));
    if(open>=0)replaceTeam(open);
    else onSearch?.({used:[...used.keys()]});
  };
  const generateButton=<button type="button" className={primary+" w-full sm:text-base"} disabled={!stats||working||!hasCandidates||locks.length===5||!characters.length}
    onClick={run}>{working?<RefreshCw size={19} className="animate-spin"/>:<Sparkles size={20}/>}
    {t(working?"auto.working":!stats?"common.loading":result?"auto.reroll":"auto.run")}
    {!working&&<ArrowRight size={17}/>}</button>;
  const findButton=showSearch?<button type="button" className={secondary+" text-info-bright"} onClick={search}>
    <Search size={16}/>{t("auto.find")}<ChevronRight size={16}/></button>:null;

  return <div ref={top} className="scroll-mt-36 space-y-4 text-content md:scroll-mt-20">
    {editingTeam!==null?<SquadBuilder characters={characters} info={info} library={library} onBrowse={onBrowse} excluded={excluded}
      single={{index:editingTeam.index,rows:editingTeam.rows,selection:editingTeam.selection,finish:finishTeam}}/>:mode==="manual"?<>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={secondary} onClick={auto}><ArrowLeft size={16}/>{t("auto.back")}</button>
        {library.current.rows.some(validRow)&&<button type="button" className={secondary} onClick={()=>fromSaved(library.current)}><LockKeyhole size={16}/>{t("auto.fromSaved")}</button>}
      </div>
      <SquadBuilder characters={characters} info={info} library={library} onBrowse={onBrowse} onSearch={showSearch?searchFromRow:undefined} excluded={excluded}/>
    </>:<>
      {(!sharedRows&&shared!=null||unavailable)&&<p role="alert" className="text-danger">{t("auto.invalid")}</p>}
      <div className={"flex gap-5 "+(result?.source==="link"?"flex-col-reverse":"flex-col")}>
        <section className={base+" relative overflow-hidden bg-gradient-to-br from-violet-500/15 via-transparent to-blue-500/10 p-4 sm:p-6"}>
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500 via-indigo-400 to-sky-400"/>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-black tracking-wide text-analysis-bright"><Layers3 size={21}/>Squad Builder</div>
            <button type="button" className="control-focus inline-flex min-h-10 items-center gap-1.5 rounded-xl text-xs font-bold text-info-bright hover:underline" onClick={manual} disabled={working}>
              <Pencil size={15}/>{t("auto.manual")}<ChevronRight size={15}/></button>
          </div>
          <h2 className="mt-3 text-xl font-black tracking-tight text-heading sm:text-2xl">{t("auto.heading")}</h2>
          <p className="mt-2 text-sm leading-relaxed text-subtle">{t("auto.hint")}</p>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
            {!!bookmarks.data.teams.length&&<label className="grid min-w-0 flex-1 basis-56 gap-2 text-xs font-bold text-subtle"><span className="flex items-center gap-2"><Folder size={15}/>{t("auto.folder")}</span>
              <select className={field+" w-full text-sm"} disabled={working} value={activeFolder} onChange={e=>setFolder(e.target.value)}>
                <option value="all">{t("common.all")}</option>
                <option value="none">{t("auto.searchOnly")}</option>
                <option value="inbox">{t("bookmarks.inbox")}</option>
                {bookmarks.data.folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>}
            <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 text-sm font-bold text-content">
              {!!pool.length&&<span className="flex items-center gap-2"><Star size={16} className="fill-current text-warning"/>{t("auto.pool",{n:pool.length,m:roster})}</span>}
              {stats&&allowSearch&&searchPool.length>0&&<span className="flex items-center gap-2 text-info-bright">
                <Search size={16}/>{t("auto.searchPool",{n:searchPool.length})}
              </span>}
            </div>
          </div>
          {savedPool.length>0&&searchPool.length>0&&<label className="mt-2 flex min-h-10 cursor-pointer items-center gap-2 text-sm text-subtle">
            <input className="size-4 accent-violet-600" type="checkbox" checked={fill} disabled={working} onChange={e=>setFill(e.currentTarget.checked)}/>
            {t("auto.fill")}
          </label>}
          {!pool.length&&allowSearch&&searchPool.length>0&&<p className="mt-1 text-sm text-subtle">{t("auto.noSaved")}</p>}
          <SquadExclusions characters={characters} excluded={excluded} disabled={working}/>
          {affected&&<p role="status" className="mt-2 text-sm text-warning">{t("auto.excludeConflict")}</p>}
          <div className="mt-5 grid grid-cols-3 gap-2">
            {planModes.map(([value,Icon])=><button key={value} type="button" aria-pressed={value===priority} disabled={working}
              onClick={()=>setPriority(value)} className="control-focus relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl bg-surface/60 px-1 py-3 text-xs font-bold text-subtle ring-1 ring-tint/10 hover:bg-surface-hover aria-pressed:bg-violet-500/15 aria-pressed:text-analysis-bright aria-pressed:ring-2 aria-pressed:ring-violet-500 sm:flex-row sm:gap-2 sm:text-sm">
              <Icon size={18}/>{t("auto."+value)}{value===priority&&<Check size={14} className="absolute right-1 top-1"/>}
            </button>)}
          </div>
          <p className="my-3 text-xs leading-relaxed text-muted">{t("auto."+priority+"Help")}</p>
          {bookmarks.broken&&<p role="alert" className="text-danger">{t("bookmarks.storage")}</p>}
          {!characters.length||!stats?<p role="status">{t("common.loading")}</p>:
            !hasCandidates?<div className="grid justify-items-start gap-3 rounded-xl bg-surface/60 p-4 text-sm">
              <p>{t(excluded.size?"auto.noneAllowed":"auto.empty")}</p>
              <div className="flex flex-wrap gap-2"><button className={primary} type="button" onClick={onBrowse}><Star size={17}/>Win Rate</button>{findButton}</div>
            </div>:generateButton}
          {stats?.error&&<p role="alert" className="mt-3 text-sm text-warning">{t("auto.offline")}</p>}
          {error&&<p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        </section>
        {result&&!unavailable&&<section ref={resultPanel} className="scroll-mt-36 space-y-4 md:scroll-mt-20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 max-w-full">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {renaming?<input className={field+" w-full font-bold sm:w-72"} value={name} maxLength={48}
                  aria-label={t("builder.set")} autoFocus onFocus={e=>e.currentTarget.select()}
                  onChange={e=>rename(e.target.value)} onBlur={()=>setRenaming(false)}
                  onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==="Enter")e.currentTarget.blur()}}/>:
                  <h2 className="min-w-0 max-w-full text-xl font-black text-heading">
                    <button type="button" className="control-focus flex min-h-11 max-w-full items-center gap-2 rounded-lg text-left hover:text-analysis-bright"
                      title={t("bookmarks.rename")} onClick={()=>setRenaming(true)}>
                      <span className="break-all">{title}</span><Pencil size={16} className="shrink-0 text-analysis-bright"/>
                    </button>
                  </h2>}
                <span role="status" className={"inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold "+(isSaved?"bg-emerald-500/10 text-success-bright":"bg-amber-500/10 text-warning")}>
                  {isSaved&&<Check size={14}/>}{t(isSaved?"auto.saved":"auto.unsaved")}
                </span>
              </div>
              <p role="status" className={"mt-1 text-sm font-bold "+(complete?"text-success-bright":"text-warning")}>
                {complete?t("builder.done")+" · 25 / 25":t("builder.count",{n:filled})}
                {conflict?" · "+t("builder.clash",{n:[...used.values()].filter(v=>v.length>1).length}):" · "+t("builder.clear")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-subtle">{season}</span>
              {filled>0&&<button type="button" className={secondary} onClick={()=>reveal(actionsPanel)}>
                <Save size={15}/>{saveLabel}{complete&&!privateId?" / "+t("share.short"):""} ↓
              </button>}
            </div>
          </div>
          {result.source==="auto"&&!!result.supplemented?.length&&<p className="flex items-center gap-2 text-sm font-bold text-info-bright">
            <Search size={16}/>{t("auto.added",{n:result.supplemented.length})}
          </p>}
          {result.source==="link"&&<p className="text-sm text-subtle">{t("auto.received")}</p>}
          {result.limited&&<p className="text-sm text-warning">{t("auto.limited")}</p>}
          {result.repeated&&!result.limited&&<p role="status" className="text-sm text-info-bright">{t("auto.same")}</p>}
          {!complete&&!conflict&&<div className={base+" grid justify-items-start gap-3 p-4 text-sm"}>
            <p>{t("auto.short",{n:5-filled})}</p>{findButton}
          </div>}
          <div className="grid gap-3 xl:grid-cols-2">
            {rows.map((ids,i)=>{
              if(!validRow(ids))return <div id={"builder-row-"+i} className="flex min-h-24 flex-col items-center justify-center rounded-2xl border border-dashed border-control-line p-3 text-sm font-bold text-muted" key={i}>
                {t("builder.team",{n:i+1})}　—
                {teamActions(i,true)}
              </div>;
              const locked=locks.includes(i);
              const fromSearch=result.supplemented?.includes(i);
              const overlaps=ids.some(id=>(used.get(id)?.length??0)>1);
              return <article id={"builder-row-"+i} className={base+" p-3 sm:px-4 "+(locked?"ring-2 ring-violet-500":"")} key={i}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-heading">{t("builder.team",{n:i+1})}</h3>
                    {fromSearch&&<span className="rounded-md bg-sky-500/10 px-1.5 py-1 text-[11px] font-bold text-info-bright">Team Search</span>}
                  </div>
                  <div className="flex items-center gap-1">
                  <BookmarkStar ids={ids} characters={characters}/>
                  <button type="button" aria-pressed={locked} disabled={working||overlaps||!allowed(ids,excluded)}
                    aria-label={t("builder.team",{n:i+1})+" "+t("auto.lock")} onClick={()=>toggle(i)}
                    className="control-focus inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-surface/70 px-3 text-xs font-extrabold text-subtle aria-pressed:bg-violet-500/20 aria-pressed:text-analysis-bright disabled:opacity-50">
                    {locked?<LockKeyhole size={16}/>:<LockKeyholeOpen size={16}/>}{t(locked?"auto.locked":"auto.lock")}
                  </button>
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-2">{ids.map((id,j)=><Avatar key={j} id={id} unit={catalog.get(id)} warning={excluded.has(id)||(used.get(id)?.length??0)>1}/>)}</div>
                <div className="mt-3 text-xs text-subtle">{!stats?t("common.loading"):stats.error?t("common.error"):<MetricLine metric={stats.metrics[compositionKey(ids)]}/>}</div>
                {!locked&&teamActions(i)}
              </article>
            })}
          </div>
          <div ref={actionsPanel} className={base+" grid scroll-mt-36 gap-3 p-4 md:scroll-mt-20"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="max-w-md text-sm text-subtle">{t("auto.lockHint",{n:locks.length})}</p>
              <button type="button" className={secondary+" disabled:opacity-50"} disabled={working||!stats||!hasCandidates||locks.length===5} onClick={run}><RefreshCw size={16}/>{t(working?"auto.working":"auto.again")}</button>
            </div>
            {filled>0&&<>
              <div className="flex flex-wrap items-center gap-2 border-t border-tint/10 pt-4">
                <input className={field+" w-full flex-auto basis-48 sm:max-w-xs"} value={name} maxLength={48} placeholder={t("builder.set")} aria-label={t("builder.set")} onChange={e=>rename(e.target.value)}/>
                <button type="button" className={primary} onClick={()=>save(false)} disabled={isSaved||working||library.broken||changedElsewhere}>
                  {isSaved?<Check size={16}/>:<Save size={16}/>}{saveLabel}</button>
                {saved&&<Dialog.Root open={copyName!==null} onOpenChange={open=>{
                  library.report("");setCopyName(open?availableSetName(sets,name.trim()||saved.name):null);
                }}>
                  <Dialog.Trigger className={secondary} disabled={working||library.broken}><Copy size={16}/>{t("auto.saveAs")}</Dialog.Trigger>
                  <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
                    <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[101] w-[min(28rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-dialog p-5 text-content shadow-2xl">
                      <form className="grid gap-4" onSubmit={e=>{e.preventDefault();save(false,true)}}>
                        <Dialog.Title className="text-lg font-bold">{t("auto.saveAs")}</Dialog.Title>
                        <label className="grid gap-2">{t("builder.set")}
                          <input autoFocus required maxLength={48} className={field} value={copyName??""} onFocus={e=>e.currentTarget.select()}
                            onChange={e=>{setCopyName(e.target.value);library.report("")}}/>
                        </label>
                        {library.error&&<p role="alert" className="text-sm text-danger">{library.error}</p>}
                        <div className="flex flex-wrap justify-end gap-2">
                          <Dialog.Close type="button" className={secondary}>{t("common.close")}</Dialog.Close>
                          <button type="submit" className={primary} disabled={library.broken}>{t("auto.saveAs")}</button>
                        </div>
                      </form>
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>}
                <button type="button" className={secondary} onClick={()=>save(true)} disabled={working||library.broken||changedElsewhere}><Pencil size={16}/>{t(isSaved?"bookmarks.editButton":saved?"auto.overwriteEdit":"auto.adjust")}</button>
              </div>
              {saved&&!isSaved&&!changedElsewhere&&<p className="break-all text-xs text-subtle">{t("auto.target",{name:saved.name})}</p>}
              {(changedElsewhere||library.broken||library.error&&copyName===null)&&<p role="alert" className="text-sm text-danger">{library.broken?t("bookmarks.storage"):changedElsewhere?t("auto.changed"):library.error}</p>}
              <div className="flex flex-wrap gap-2">
                <SquadActions squad={{name:title,rows}} catalog={catalog} info={info}/>
              </div>
            </>}
            <p className="text-xs text-muted">{t("builder.stats")}</p>
          </div>
        </section>}
      </div>
    </>}
  </div>
}
