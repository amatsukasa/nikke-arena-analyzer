"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { useEffect, useRef, useState } from "react";
import { Check, ImageIcon, UserRound } from "lucide-react";
import MatchRoundRow from "@/components/MatchRoundRow";
import { useI18n } from "@/i18n/I18nProvider";
import { majorityOfRows } from "@/lib/bulkMatchAssignment";
import { editReviewDraft, type ReviewDraft, type reviewEligibility } from "@/lib/bulkMatchReview";
import { correctionWarning } from "@/lib/resultCorrection";
import { createMatchPreview, type MatchPreviewRegion } from "@/lib/bulkMatchImage";
import type { BracketSnapshot, CardFeatures, ImageSide } from "@/lib/bulkMatchTypes";

export type ImageEntry={index:number;file:File;draft:ReviewDraft;thumbnail:Blob|null;
  winnerFeatures?:CardFeatures; observedOverall?:ImageSide|null};
export type ReviewRow=ReturnType<typeof reviewEligibility>["rows"][number];
export type Roster=Map<number,BracketSnapshot["roster"][number]>;
const button="bulk-deck-button control-focus";

export function PlayerPair({players,roster,labels}: {
  players:readonly [number|null,number|null];roster:Roster;labels:readonly [string,string];
}) {
  const {t}=useI18n();
  return <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
    {players.map((id,index)=>{
      const player=id===null ? undefined : roster.get(id);
      const icon=player?.iconUrl;
      const name=player?.label ?? (id===null ? t("bulkMatch.unknown") : String(id));
      return <div key={index} className={`flex min-w-0 items-center gap-1.5 rounded-lg bg-surface-inset p-2 ${index===1 ? "col-start-3 row-start-1 flex-row-reverse text-right" : ""}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface-raised text-muted sm:h-10 sm:w-10">
          {icon && (/^\/(?![\/\\])/.test(icon) || icon.startsWith("blob:")) ? <CommanderAvatarImage src={icon} width={40} height={40} alt="" className="h-full w-full object-cover" />
            : <UserRound size={17} aria-hidden="true" />}
        </span>
        <span className="min-w-0"><span className="block text-[11px] leading-tight text-muted">{labels[index]}</span>
          <b title={name} className="block break-words text-xs leading-tight sm:text-sm">{name}</b></span>
      </div>;
    })}
    <b aria-hidden="true" className="col-start-2 row-start-1 text-[10px] tracking-wide text-muted">VS</b>
  </div>;
}

export function ModalThumbnail({entry,onPreview,className=""}:{entry:ImageEntry;onPreview:()=>void;className?:string}) {
  const {t}=useI18n();
  const [source,setSource]=useState<{blob:Blob;url:string}|null>(null);
  const blob=entry.thumbnail;
  useEffect(()=>{
    if(!blob) return;
    const url=URL.createObjectURL(blob);
    setSource({blob,url});
    return ()=>URL.revokeObjectURL(url);
  },[blob]);
  return <button type="button" onClick={onPreview} aria-label={`${t("bulkMatch.preview.modal")} – ${entry.file.name}`}
    className={`control-focus group relative grid w-full min-w-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-inset ${className}`}>
    {source && source.blob===blob ? <img loading="lazy" src={source.url} alt={t("bulkMatch.preview.modal")}
      className="max-h-72 w-full object-contain transition-opacity group-hover:opacity-90" />
      : <span className="flex min-h-20 items-center gap-2 px-2 text-xs text-muted"><ImageIcon size={16}/>{t("bulkMatch.preview")}</span>}
  </button>;
}

export default function ReviewCard({entry,row,title,roster,disabled,onUpdate,onPreview}: {
  entry:ImageEntry;row:ReviewRow;title:string;roster:Roster;disabled:boolean;
  onUpdate:(update:(draft:ReviewDraft)=>ReviewDraft)=>void;onPreview:()=>void;
}) {
  const {t}=useI18n();
  const {draft}=entry;
  const [left,right]=row.node?.players ?? [null,null];
  const majority=majorityOfRows(draft.rounds);
  const editable=!disabled && row.assignmentBlocking.length===0 && draft.roundAnalysis==="ready";
  return <article className="space-y-4 rounded-xl border border-line bg-surface-raised p-3 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 data-open-review={!row.ready ? entry.index : undefined} tabIndex={-1} className="font-bold">{title}</h3>
      {row.ready && <span className="inline-flex items-center gap-1 rounded-full bg-success-surface px-3 py-1 text-xs font-semibold text-success-bright">
        <Check size={14}/>{t("bulkMatch.confirmed")}</span>}
    </div>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-2">
        <ModalThumbnail entry={entry} onPreview={onPreview}/>
        <p title={entry.file.name} className="truncate text-xs text-muted">{entry.file.name}</p>
      </div>
      <div className="space-y-2">
        <PlayerPair players={[left,right]} roster={roster} labels={[t("bulkMatch.left"),t("bulkMatch.right")]}/>
        {draft.rounds.map((winner,index)=><MatchRoundRow key={index} round={{roundNumber:index+1,winner}}
          label={t("bulkMatch.roundWinner",{round:index+1})} leftWin={t("bulkMatch.leftWins")}
          rightWin={t("bulkMatch.rightWins")} unknown={t("bulkMatch.unknown")}
          onChange={editable ? value=>onUpdate(current=>{
            const rounds=[...current.rounds] as ReviewDraft["rounds"];
            rounds[index]=value;
            return editReviewDraft(current,{rounds});
          }) : undefined}/>) }
        {row.blocking.length>0 && <ul className="space-y-1 text-sm text-warning-emphasis">
          {row.blocking.map(reason=><li key={reason}>{t("bulkMatch.issue."+reason)}</li>)}
        </ul>}
        {editable && majority && majority!==draft.overall && <button className={button} type="button"
          onClick={()=>onUpdate(current=>editReviewDraft(current,{overall:majority}))}>{t("bulkMatch.recompute")}</button>}
        {row.winnerConflict && <p className="rounded-lg bg-warning-surface p-2 text-sm text-warning-emphasis">{t("bulkMatch.winnerConflict")}</p>}
        {Object.keys(row.invalidatedResults).length>0 && <p className="whitespace-pre-line rounded-lg bg-warning-surface p-2 text-sm text-warning-emphasis">
          {correctionWarning(Object.keys(row.invalidatedResults),t)}
        </p>}
        {row.assignmentConflict && <p className="rounded-lg bg-warning-surface p-2 text-sm text-warning-emphasis">{t("bulkMatch.participantsConflict")}</p>}
        <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={draft.confirmed} disabled={disabled || !!row.blocking.length}
            onChange={event=>{const confirmed=event.target.checked;onUpdate(current=>({...current,confirmed}));}} />
          {t(row.node?.canOverwrite ? "bulkMatch.confirmOverwriteRounds" : "bulkMatch.confirmRounds")}
        </label>
      </div>
    </div>
  </article>;
}

export function ImagePreview({file,onClose}:{file:File;onClose:()=>void}) {
  const {t}=useI18n();
  const dialog=useRef<HTMLDialogElement>(null);
  const [region,setRegion]=useState<MatchPreviewRegion>("modal");
  const [loaded,setLoaded]=useState<{region:MatchPreviewRegion;url:string|null}|null>(null);
  const regions:MatchPreviewRegion[]=["modal","image","winner","participants","rounds"];
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{
    let active=true, url:string|undefined;
    setLoaded(null);
    createMatchPreview(file,region).then(blob=>{
      if (!active) return;
      if (blob) url=URL.createObjectURL(blob);
      setLoaded({region,url:url ?? null});
    }).catch(()=>{if(active) setLoaded({region,url:null});});
    return ()=>{active=false;if(url) URL.revokeObjectURL(url);};
  },[file,region]);
  return <dialog ref={dialog} onClose={onClose} className="m-auto max-h-[94dvh] w-[min(94vw,52rem)] max-w-none overflow-auto rounded-xl border border-line bg-surface-raised p-3 text-content backdrop:bg-black/60 md:p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 break-all font-semibold">{file.name}</h2>
      <button autoFocus className={button} type="button" onClick={()=>dialog.current?.close()}>{t("bulkMatch.close")}</button>
    </div>
    <div className="mb-3 flex flex-wrap gap-2" aria-label={t("bulkMatch.preview")}>
      {regions.map(value=><button key={value} className={button} type="button" aria-pressed={region===value}
        onClick={()=>setRegion(value)}>{t("bulkMatch.preview."+value)}</button>)}
    </div>
    {loaded?.region===region && loaded.url ? <img src={loaded.url} alt={t("bulkMatch.preview."+region)} className="mx-auto max-h-[72dvh] max-w-full object-contain" />
      : <p role="status" className="p-3">{t(loaded?.region===region ? "bulkMatch.previewFailed" : "bulkMatch.loading")}</p>}
  </dialog>;
}
