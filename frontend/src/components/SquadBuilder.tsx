"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, CircleAlert, GripVertical, Layers3, Plus, Search, ShieldCheck, Star, Trash2, Undo2, UserRound, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { EMPTY_SLOT, conflicts, place, positions, swap, remainingUnits, type Board, type SquadSearch, type SquadSelection } from "@/lib/squadBuilder";
import { getCharIconUrl } from "@/utils/charIcon";
import { type Unit } from "@/lib/squadImage";
import { useLibrary } from "./TeamBookmarks";
import { action, compact, field, LibraryControls, useSquads } from "./SquadLibrary";
import { MetricLine, SquadActions, type ScopeInfo } from "./SquadOverview";
import { compositionKey, validRow } from "@/lib/squadAuto";

export function BuilderTab({active,onClick}:{active:boolean;onClick:()=>void}){
  const tabRef=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const button=tabRef.current;
    const bar=button?.parentElement;
    if(active&&bar&&button&&bar.scrollWidth>bar.clientWidth){
      const offset=button.getBoundingClientRect().left-bar.getBoundingClientRect().left;
      bar.scrollLeft+=offset-(bar.clientWidth-button.clientWidth)/2;
    }
  },[active]);
  return <button ref={tabRef} type="button" onClick={onClick} aria-pressed={active}
    className="dashboard-tab control-focus flex snap-start items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2.5 text-xs font-bold transition-all aria-pressed:bg-violet-700 md:rounded-xl md:px-5 md:py-3 md:text-base">
    <Layers3 size={18}/><span>Builder</span>
  </button>;
}

export function Avatar({unit,id,warning}:{unit?:Unit;id:number;warning?:boolean}){
  const {t}=useI18n();
  const url=getCharIconUrl(unit);
  const [failed,setFailed]=useState("");
  const name=unit?.name??"#"+id;
  return <span className="block min-w-0 text-center" title={id===EMPTY_SLOT?t("character.emptySlot"):name}>
    <span className={"relative mx-auto grid aspect-square w-full max-w-[4.25rem] place-items-center rounded-xl bg-surface-inset "+
      (warning?"ring-2 ring-red-500":"ring-1 ring-tint/10")}>
      {id===EMPTY_SLOT?<Plus size={20} className="text-muted"/>:url&&failed!==url?
        <img src={url} alt={name} className="size-full rounded-xl object-cover" draggable={false} loading="lazy" onError={()=>setFailed(url)}/>:
        <span className="break-all p-0.5 text-[10px] text-subtle">{name.slice(0,5)}</span>}
      {warning&&<span className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-red-600 text-xs font-black text-white">!</span>}
    </span>
    <span className={"mt-1 block truncate text-[10px] font-medium sm:text-xs "+(warning?"text-danger":"text-subtle")}>{id===EMPTY_SLOT?"—":name}</span>
  </span>;
}

type SingleTeam={index:number;rows:Board;selection?:SquadSelection;finish:(ids?:number[])=>void};
type Props={single?:SingleTeam;characters:(Unit & {is_arena_relevant?:boolean})[];excluded:ReadonlySet<number>;onSearch?:(request:SquadSearch)=>void;info:ScopeInfo;onBrowse:()=>void;library:ReturnType<typeof useSquads>};
type Source={team:number;slot?:number};
const panel="min-w-0 rounded-2xl bg-surface-raised/60 ring-1 ring-tint/10";
const tab="control-focus flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-bold text-muted aria-pressed:bg-surface-raised aria-pressed:text-heading aria-pressed:shadow-sm";
const empty=EMPTY_SLOT;

export default function SquadBuilder({characters,info,library,onBrowse,onSearch,excluded,single}:Props){
  const {t}=useI18n();
  const bookmarks=useLibrary();
  const {current,broken}=library;
  // Search selections are drafts even when starting from an auto-saving library.
  const [draft,setDraft]=useState<number[]|null>(()=>single?.selection?.slots??null);
  const searchExclusions=single?.selection?.excluded;
  const baseRows=single?.rows??current.rows;
  const rows=single&&draft?place(baseRows,single.index,draft):baseRows;
  function edit(next:Board){
    if(!single)return library.edit(next);
    setDraft(next[single.index]);
    return true;
  }
  const [team,setTeam]=useState(single?.index??0);
  const [slot,setSlot]=useState<number|null>(null);
  const [mode,setMode]=useState<"teams"|"units">(()=>!single&&bookmarks.data.teams.length?"teams":"units");
  const [expanded,setExpanded]=useState<boolean|null>(null);
  const showPicker=!!single||(expanded??rows[team].every(id=>id===empty));
  const [folder,setFolder]=useState("all");
  const [free,setFree]=useState(!!single);
  const [arena,setArena]=useState(true);
  const [unused,setUnused]=useState(true);
  const [personal,setPersonal]=useState(true);
  const [byUsage,setByUsage]=useState(true);
  const [search,setSearch]=useState("");
  const [limit,more]=useState(30);
  const drag=useRef<Source|null>(null);
  const catalog=useMemo(()=>new Map(characters.map(c=>[c.id,c])),[characters]);
  const used=positions(rows);
  const duplicates=[...used].filter(([,list])=>list.length>1);
  const total=rows.flat().filter(id=>id!==empty).length;
  const filled=rows.filter(r=>!r.includes(empty)).length;
  const target=slot??rows[team].indexOf(empty);
  const exclude=positions(rows,team);
  const unitUse=target<0?used:positions(rows,team,target);
  const names=new Map(bookmarks.data.folders.map(f=>[f.id,f.name]));
  const activeFolder=folder==="inbox"||names.has(folder)?folder:"all";
  const name=(id:number)=>catalog.get(id)?.name??"#"+id;
  const label=(i:number)=>t("builder.team",{n:i+1});
  const teamsFor=(n:number[])=>[...new Set(n)].map(v=>label(v-1)).join(" / ");
  const candidates=bookmarks.data.teams.filter(item=>
    (activeFolder==="all"||(activeFolder==="inbox"?!item.folders.length:item.folders.includes(activeFolder)))
    && !item.slots.some(id=>searchExclusions?.includes(id))
    && (!free||!conflicts(item.slots,exclude).length));
  const available=searchExclusions?.length?characters.filter(c=>!searchExclusions.includes(c.id)):characters;
  const units=remainingUnits(available,unitUse,excluded,{
    arena,free:unused,personal,query:search,adoption:byUsage?info.stats?.adoption:undefined
  });
  const switches=[
    [t("search.displayArenaOnly"),arena,setArena],
    [t("builder.unused"),unused,setUnused],
    [t("builder.personal"),personal,setPersonal]
  ] as const;
  const reset=(index=0)=>{setTeam(index);setSlot(null);setSearch("");more(30)};
  function select(i:number){
    reset(i);setExpanded(true);
    setMode(bookmarks.data.teams.length?"teams":"units");
  }
  function pickTeam(i:number,ids:readonly number[]){
    if(edit(place(rows,i,ids))){
      reset(i);setExpanded(ids.every(id=>id===empty));
    }
  }
  function pickUnit(id:number){
    if(target<0)return;
    const next=rows[team].slice();
    next[target]=id;
    if(edit(place(rows,team,next))){setSlot(null);setSearch("");more(30);setExpanded(next.includes(empty))}
  }
  function move(a:number,b:number,x?:number,y?:number){
    if(edit(swap(rows,a,b,x,y))){reset(b);setExpanded(false)}
  }
  function pickCell(i:number,j:number){
    if(slot!==null){
      if(i===team&&slot===j)setSlot(null);
      else move(team,i,slot,j);
      return;
    }
    reset(i);setSlot(j);setMode("units");setExpanded(true);
  }
  function start(e:DragEvent,source:Source){
    drag.current=source;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(source.team+1));
  }
  function drop(e:DragEvent,i:number,j?:number){
    const src=drag.current;
    if(!src||src.slot!=null&&j==null)return;
    e.preventDefault();e.stopPropagation();drag.current=null;
    if(src.slot==null){if(src.team!==i)move(src.team,i)}
    else if(i!==src.team||j!==src.slot)move(src.team,i,src.slot,j);
  }


  const picker=<aside className={panel+" content-start gap-3 p-3 sm:p-4 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-5 lg:row-start-1 "+(showPicker?"grid":"hidden lg:grid")}>
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="text-sm font-black text-analysis-bright">{label(team)} {mode==="units"&&target>=0&&" / "+t("builder.slot",{n:target+1})}</h3>
      {mode==="teams"&&<label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs font-bold text-subtle">
        <input type="checkbox" checked={free} className="size-4 accent-violet-600" onChange={e=>{setFree(e.target.checked);more(30)}}/>{t("builder.free")}
      </label>}
    </div>
    <div className="flex items-center gap-1 rounded-xl bg-surface-inset/80 p-1">
      <button type="button" className={tab} aria-pressed={mode==="teams"} onClick={()=>{reset(team);setMode("teams")}}><Star size={16} className="fill-current text-warning"/>Bookmarks</button>
      <button type="button" className={tab} aria-pressed={mode==="units"} onClick={()=>{setMode("units");more(30)}}><UserRound size={16}/>{t("builder.units")}</button>
      {!single&&<button type="button" className={compact+" lg:hidden"} aria-label={t("common.close")} onClick={()=>{reset(team);setExpanded(false)}}><X size={17}/></button>}
    </div>
    {mode==="teams"?<>
      <select className={field+" w-full text-sm"} value={activeFolder} aria-label={t("bookmarks.choose")} onChange={e=>{setFolder(e.target.value);more(30)}}>
        <option value="all">{t("common.all")} ({bookmarks.data.teams.length})</option>
        <option value="inbox">{t("bookmarks.inbox")}</option>
        {bookmarks.data.folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <div className="grid max-h-[27rem] content-start gap-2 overflow-y-auto p-1">
        {!candidates.length&&<div className="grid justify-items-center gap-3 py-6 text-center text-sm text-muted">
          {bookmarks.broken?t("bookmarks.storage"):bookmarks.data.teams.length?t("character.noMatch"):t("bookmarks.empty")}
          {!single&&<button className={action} type="button" onClick={onBrowse}>Win Rate <ChevronRight size={16}/></button>}
        </div>}
        {candidates.slice(0,limit).map(item=>{
          const clashes=conflicts(item.slots,exclude);
          const same=item.slots.join()===rows[team].join();
          return <button key={item.slots.join()} type="button" disabled={same||!!single&&!!clashes.length} onClick={()=>pickTeam(team,item.slots)}
            className="control-focus grid min-w-0 gap-2 rounded-xl bg-surface/80 p-3 text-left ring-1 ring-tint/10 enabled:hover:ring-violet-400 disabled:opacity-60">
            <span className="flex min-w-0 flex-wrap items-center justify-between gap-1 text-xs font-bold">
              <span className="max-w-full truncate text-analysis-bright">{item.folders.map(f=>names.get(f)).join(" / ")||t("bookmarks.inbox")}</span>
              {same?<span>{t("builder.current")}</span>:!clashes.length?<span className="flex gap-1 text-success-bright"><Check size={15}/>{t("builder.clear")}</span>:
                <span className="text-danger">{teamsFor(clashes.flatMap(id=>exclude.get(id)??[team+1]))} · {t("builder.clash",{n:clashes.length})}</span>}
            </span>
            <span className="grid grid-cols-5 gap-2">{item.slots.map((id,j)=><Avatar key={j} id={id} unit={catalog.get(id)} warning={clashes.includes(id)}/>)}</span>
            {item.note&&<span className="line-clamp-2 break-all text-xs text-subtle">{item.note}</span>}
          </button>;
        })}
        {candidates.length>limit&&<button type="button" className={action} onClick={()=>more(limit+30)}>{t("builder.more")}</button>}
      </div>
    </>:<>
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3 text-muted" size={17}/>
          <input aria-label={t("articles.searchCharacters")} placeholder={t("articles.searchCharacters")} className={field+" w-full pl-9"} type="search" value={search} onChange={e=>{setSearch(e.target.value);more(30)}}/></label>
        {slot!==null&&<button type="button" className={compact} aria-label={t("articles.cancel")} onClick={()=>setSlot(null)}><X size={18}/></button>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 text-xs font-bold text-subtle">
        {switches.map(([title,checked,set])=><label key={title} className="flex min-h-9 cursor-pointer items-center gap-1.5">
          <input type="checkbox" className="size-4 accent-violet-600" checked={checked} onChange={e=>{set(e.target.checked);more(30)}}/>{title}
        </label>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-subtle">
        <span className="font-bold text-analysis-bright" role="status">{t("builder.available",{n:units.length})}</span>
        <select aria-label={t("builder.sort")} className={field+" text-xs"} value={byUsage&&info.stats?.adoption?"usage":"name"} onChange={e=>{setByUsage(e.target.value==="usage");more(30)}}>
          <option value="usage" disabled={!info.stats?.adoption}>{t("builder.byUsage")}</option>
          <option value="name">{t("builder.byName")}</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-subtle">
        <span>{t(target<0?"builder.choose":slot==null?"builder.fill":"builder.swap")}</span>
        {slot!==null&&rows[team][slot]!==empty&&<button type="button" className={action} onClick={()=>pickUnit(empty)}>{t("builder.empty")}</button>}
      </div>
      <div className="grid max-h-[25rem] grid-cols-5 content-start gap-x-2 gap-y-3 overflow-y-auto p-1 sm:grid-cols-7 lg:grid-cols-5 xl:grid-cols-6">
        {!units.length&&<span className="col-span-full text-center text-sm text-muted">{t("character.noMatch")}</span>}
        {units.slice(0,limit).map(c=><button key={c.id} type="button" disabled={target<0||!!single&&unitUse.has(c.id)}
          className="control-focus min-w-0 rounded-xl disabled:opacity-60 enabled:hover:bg-violet-500/15"
          aria-label={c.name} onClick={()=>pickUnit(c.id)}>
          <Avatar unit={c} id={c.id} warning={unitUse.has(c.id)}/>
          {unitUse.has(c.id)&&<span className="block truncate text-[10px] font-bold text-danger">{teamsFor(unitUse.get(c.id)!)}</span>}
        </button>)}
        {units.length>limit&&<button type="button" className={action+" col-span-full"} onClick={()=>more(limit+30)}>{t("builder.more")}</button>}
      </div>
    </>}
  </aside>;

  function slots(i:number,ids:number[]){
    return <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
      {ids.map((id,j)=><button key={j} type="button" className="control-focus min-w-0 rounded-xl p-0.5 hover:bg-violet-500/15 aria-pressed:bg-violet-500/20 aria-pressed:ring-2 aria-pressed:ring-violet-400"
        aria-pressed={i===team&&j===slot} aria-label={label(i)+" "+t("builder.slot",{n:j+1})+" "+(id===empty?t("character.emptySlot"):name(id))}
        draggable={id!==empty} onDragStart={e=>start(e,{team:i,slot:j})}
        onDragOver={e=>{if(drag.current)e.preventDefault()}} onDrop={e=>drop(e,i,j)} onClick={()=>pickCell(i,j)}>
        <Avatar id={id} unit={catalog.get(id)} warning={(used.get(id)?.length??0)>1}/>
      </button>)}
    </div>;
  }

  if(single){
    const ids=rows[team];
    const changed=ids.join()!==single.rows[team].join();
    const ready=validRow(ids)&&!conflicts(ids,exclude).length;
    return <section className="grid min-w-0 grid-cols-1 items-start gap-4 text-content lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" onDragEnd={()=>{drag.current=null}}>
      <article className={panel+" grid gap-3 p-3 ring-violet-500/50 sm:p-5 lg:sticky lg:top-20"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-black text-heading">{label(team)} · {t("builder.manualTeam")}</h2>
          <span className="text-sm font-bold tabular-nums text-analysis-bright">{ids.filter(id=>id!==empty).length} / 5</span>
        </div>
        <p className="text-sm text-subtle">{t(ids.includes(empty)?"builder.fill":"builder.manualHint")}</p>
        {library.error&&<p role="alert" className="text-sm text-danger">{library.error}</p>}
        {slots(team,ids)}
        {ready&&<div className="text-xs text-subtle">{!info.stats?t("common.loading"):info.stats.error?t("common.error"):<MetricLine metric={info.stats.metrics[compositionKey(ids)]}/>}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button className={action} type="button" disabled={!changed} onClick={()=>{setDraft(null);reset(team);setMode("units")}}><Undo2 size={16}/>{t("builder.revertTeam")}</button>
          <button className={action} type="button" disabled={ids.every(id=>id===empty)} onClick={()=>{pickTeam(team,Array(5).fill(empty));setMode("units")}}><Trash2 size={16}/>{t("builder.clearTeam")}</button>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-tint/10 pt-3">
          <button type="button" className={action} onClick={()=>single.finish()}>{t("articles.cancel")}</button>
          <button type="button" disabled={!ready||!changed} className="control-focus flex min-h-11 flex-auto items-center justify-center gap-2 rounded-xl bg-violet-700 px-3 py-2 text-sm font-bold text-white enabled:hover:bg-violet-600 disabled:opacity-50"
            onClick={()=>single.finish(ids)}><Check size={17}/>{t("builder.applyManual",{n:team+1})}</button>
        </div>
      </article>
      {picker}
    </section>;
  }

  return <section className="min-w-0 space-y-4 text-content" onDragEnd={()=>{drag.current=null}}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-black tracking-tight text-heading sm:text-2xl"><Layers3 size={23} className="text-analysis-bright"/>Squad Builder</h2>
        <p className="mt-1 text-xs text-subtle">{t("builder.auto")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className={action} type="button" disabled={!library.canUndo} onClick={()=>{if(library.undo()){reset(team);setExpanded(null)}}}><Undo2 size={16}/>{t("bookmarks.undo")}</button>
        <SquadActions squad={current} catalog={catalog} info={info}/>
      </div>
    </div>
    <div className={panel+" flex flex-wrap items-center justify-between gap-3 p-3 sm:px-4"}>
      <LibraryControls library={library} reset={()=>{reset();setExpanded(null)}}/>
      <div role="status" className="flex flex-wrap items-center gap-3 text-sm font-bold tabular-nums">
        <span className="text-analysis-bright">{t("builder.count",{n:filled})}</span>
        <span>{used.size} / 25</span>
        {duplicates.length?<span className="flex items-center gap-1 text-danger"><CircleAlert size={16}/>{t("builder.clash",{n:duplicates.length})}</span>:
          <span className="flex items-center gap-1 text-success-bright"><ShieldCheck size={16}/>{t(total===25?"builder.done":"builder.clear")}</span>}
      </div>
    </div>
    {(library.error||broken)&&<p role="alert" className="text-sm text-danger">{library.error||t("bookmarks.storage")}</p>}
    {!!duplicates.length&&<div className="flex flex-wrap gap-2 rounded-xl bg-red-500/10 p-3 text-xs font-bold text-danger">
      {duplicates.map(([id,at])=><span key={id}>{name(id)}（{teamsFor(at)}）</span>)}
    </div>}
    {!broken&&<>
      <p className="text-xs text-muted">{t("builder.tip")}</p>
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-x-5">
        {rows.map((ids,i)=>{
          const active=i===team;
          const blank=ids.every(id=>id===empty);
          return <Fragment key={i}>
            <article id={"builder-row-"+i} className={"min-w-0 rounded-2xl p-2 ring-1 transition-colors sm:p-3 lg:col-start-1 "+(active?"bg-violet-500/10 ring-violet-500":"bg-surface-raised/50 ring-tint/10")}
              onDragOver={e=>{if(drag.current?.slot==null&&drag.current)e.preventDefault()}} onDrop={e=>drop(e,i)}>
              <div className="mb-1 flex flex-wrap items-center gap-1">
                <button type="button" draggable className={"control-focus flex min-h-11 items-center gap-1 rounded-xl px-1 text-sm font-bold hover:bg-tint/10 sm:gap-2 "+(active?"text-analysis-bright":"text-subtle")}
                  onDragStart={e=>start(e,{team:i})} aria-pressed={active} onClick={()=>select(i)}>
                  <GripVertical className="hidden cursor-grab sm:block" size={16}/>
                  <span className="font-extrabold">{label(i)}</span><ChevronRight size={15} className={active&&showPicker?"rotate-90 lg:rotate-0":""}/>
                </button>
                <div className="ml-auto flex items-center">
                  <button className={compact} type="button" disabled={!i} title={t("builder.up")} aria-label={label(i)+" "+t("builder.up")} onClick={()=>move(i,i-1)}><ArrowUp size={17}/></button>
                  <button className={compact} type="button" disabled={i===4} title={t("builder.down")} aria-label={label(i)+" "+t("builder.down")} onClick={()=>move(i,i+1)}><ArrowDown size={17}/></button>
                  <button className={compact} type="button" disabled={blank} title={t("builder.remove")} aria-label={label(i)+" "+t("builder.remove")} onClick={()=>pickTeam(i,Array(5).fill(empty))}><Trash2 size={16}/></button>
                </div>
              </div>
              {blank&&slot===null&&!(active&&mode==="units")?
                <button type="button" className="control-focus flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-control-line bg-surface/40 text-sm font-bold text-subtle hover:bg-violet-500/10 hover:text-analysis-bright" onClick={()=>select(i)}><Plus size={17}/>{t("builder.add")}</button>:
                slots(i,ids)}
              {validRow(ids)&&<div className="mt-2 px-1 text-xs text-subtle">{!info.stats?t("common.loading"):info.stats.error?t("common.error"):<MetricLine metric={info.stats.metrics[compositionKey(ids)]}/>}</div>}
              {onSearch&&<button type="button" aria-label={label(i)+" "+t(blank?"auto.find":"builder.replace")}
                className="control-focus mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-violet-500/10 text-sm font-bold text-analysis-bright hover:bg-violet-500/20"
                onClick={()=>onSearch({target:i,used:[...positions(rows,i).keys()],apply:ids=>pickTeam(i,ids),
                  manual:()=>{reset(i);setMode("units");setExpanded(true)}})}>
                <Search size={15}/>{t(blank?"auto.find":"builder.replace")}
              </button>}
            </article>
            {active&&picker}
          </Fragment>;
        })}
      </div>
      <p className="text-xs text-muted">{t("builder.stats")}</p>
    </>}
  </section>;
}
