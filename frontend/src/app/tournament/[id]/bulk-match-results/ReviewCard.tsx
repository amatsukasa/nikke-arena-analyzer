"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { assignReviewCard, canCorrectImage, editReviewDraft, type ReviewDraft, type reviewEligibility } from "@/lib/bulkMatchReview";
import { majorityOfRows } from "@/lib/bulkMatchAssignment";
import { createMatchPreview, MATCH_IMAGE_TYPES, type MatchPreviewRegion } from "@/lib/bulkMatchImage";
import type { BracketNode, BracketSnapshot, ImageSide } from "@/lib/bulkMatchTypes";

export type ImageEntry={index:number;file:File;draft:ReviewDraft};
type Row=ReturnType<typeof reviewEligibility>["rows"][number];
const button="bulk-deck-button control-focus";
const field="theme-field min-w-0 rounded-lg p-2";

export default function ReviewCard({entry,row,nodes,nodeLabel,playerName,roster,disabled,onUpdate,onPreview,onReplace,onRemove}: {
  entry:ImageEntry;row:Row;nodes:BracketNode[];nodeLabel:(key:string)=>string;playerName:(id:number|null)=>string;
  roster:Map<number,BracketSnapshot["roster"][number]>;disabled:boolean;
  onUpdate:(update:(draft:ReviewDraft)=>ReviewDraft)=>void;onPreview:()=>void;onReplace:(file:File)=>void;onRemove:()=>void;
}) {
  const {t}=useI18n();
  const draft=entry.draft, proposal=draft.proposal, left=draft.imageLeftId;
  const right=left && row.node?.players.includes(left) ? row.node.players.find(id=>id!==left) ?? null : null;
  const hardBlock=row.blocking.some(reason=>reason!=="order" && reason!=="rounds" && reason!=="unassigned");
  const bucket=hardBlock ? "D" : proposal.status==="candidate" ? "A" : proposal.status==="likely" ? "B" : "C";
  const side=(value:ImageSide|null)=>value ? `${t("bulkMatch."+value)} · ${playerName(value==="left" ? left : right)}` : t("bulkMatch.unknown");
  const changes=(patch:Parameters<typeof editReviewDraft>[1])=>onUpdate(current=>editReviewDraft(current,patch));
  const canEdit=!disabled && canCorrectImage(draft);
  const majority=majorityOfRows(draft.rounds);
  const score=[draft.rounds.filter(side=>side==="left").length,draft.rounds.filter(side=>side==="right").length];
  const badgeTone=bucket==="A" ? "text-info-bright" : bucket==="D" || bucket==="B" ? "text-warning-emphasis" : "text-muted";
  const reasons=[...new Set([...row.blocking,...proposal.issues])];
  const players=[left,right] as const;

  return <article className="space-y-3 rounded-xl border border-line bg-surface-raised p-3 md:p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 data-open-review={!row.ready ? entry.index : undefined} tabIndex={-1} className="break-all font-semibold">{entry.index}. {entry.file.name}</h3>
        <p className={`text-sm font-semibold ${badgeTone}`}>{t("bulkMatch.bucket"+bucket)}{row.ready ? ` · ${t("bulkMatch.confirmed")}` : ""}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" onClick={onPreview}>{t("bulkMatch.preview")}</button>
        <label className={`${button} cursor-pointer`}>{t("bulkMatch.replace")}
          <input type="file" className="sr-only" aria-label={t("bulkMatch.replace")} disabled={disabled} accept={MATCH_IMAGE_TYPES}
            onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file) onReplace(file);}} />
        </label>
        <button className={button} type="button" onClick={onRemove} disabled={disabled}>{t("bulkMatch.remove")}</button>
      </div>
    </div>
    <fieldset className="grid min-w-0 gap-3 md:grid-cols-2" disabled={!canEdit}>
      <label className="grid min-w-0 gap-1 text-sm">{t("bulkMatch.card")}
        <select aria-label={t("bulkMatch.card")} className={field} value={draft.nodeKey ?? ""} onChange={event=>onUpdate(current=>assignReviewCard(current,event.target.value||null))}>
          <option value="">{t("bulkMatch.unknown")}</option>
          {nodes.map(node=><option key={node.key} value={node.key}>{nodeLabel(node.key)}{node.status==="complete" ? ` · ${t("bulkMatch.issue.registered")}` : ""}</option>)}
        </select>
      </label>
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-sm">{t("bulkMatch.left")}
          <select aria-label={t("bulkMatch.left")} disabled={!row.node} className={field} value={left ?? ""}
            onChange={event=>changes({imageLeftId:Number(event.target.value)||null,orderChecked:false})}>
            <option value="">{t("bulkMatch.unknown")}</option>
            {row.node?.players.filter((id):id is number=>!!id).map(id=><option key={id} value={id}>{playerName(id)}</option>)}
          </select>
        </label>
        <button type="button" className={button} disabled={!right} onClick={()=>changes({imageLeftId:right,orderChecked:false})}>{t("bulkMatch.swap")}</button>
      </div>
    </fieldset>
    <div className="grid gap-x-4 gap-y-2 text-sm md:grid-cols-2">
      {players.map((id,index)=>{
        const icon=id ? roster.get(id)?.iconUrl : null;
        return <p key={index} className="flex min-w-0 items-center gap-2">
          {icon && /^\/(?![\/\\])/.test(icon) && <img src={icon} width={24} height={24} alt="" className="h-6 w-6 rounded-full object-cover" />}
          <span className="break-words">{side(index ? "right" : "left")}</span>
        </p>;
      })}
      {row.node && <p className="text-muted md:col-span-2">{t("bulkMatch.fixedSides", { attack:playerName(row.node.players[0]), defense:playerName(row.node.players[1]) })}</p>}
      <label className="flex items-start gap-2 md:col-span-2"><input type="checkbox" className="mt-1" disabled={!canEdit || !left || !right}
        checked={draft.orderChecked} onChange={event=>changes({orderChecked:event.target.checked})}/>{t("bulkMatch.checkOrder")}</label>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {draft.rounds.map((value,index)=><label key={index} className="grid min-w-0 gap-1 text-sm">ROUND {String(index+1).padStart(2,"0")}
        <select aria-label={`ROUND ${String(index+1).padStart(2,"0")}`} className={field} disabled={!canEdit} value={value ?? ""} onChange={event=>{
          const rounds=[...draft.rounds] as ReviewDraft["rounds"];
          rounds[index]=(event.target.value || null) as ImageSide|null;
          changes({rounds});
        }}><option value="">{t("bulkMatch.unknown")}</option><option value="left">{side("left")}</option><option value="right">{side("right")}</option></select>
      </label>)}
    </div>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p>{t("bulkMatch.overall")} · {side(draft.overall)} · {score[0]}–{score[1]}</p>
      <button type="button" className={button} disabled={!canEdit || !majority || majority===draft.overall}
        onClick={()=>changes({overall:majority})}>{t("bulkMatch.recompute")}</button>
    </div>
    {reasons.length>0 && <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
      {reasons.map(reason=><li key={reason}>{t("bulkMatch.issue."+reason)}</li>)}
    </ul>}
    <button className={button} type="button" aria-pressed={draft.confirmed} disabled={disabled || !!row.blocking.length}
      onClick={()=>onUpdate(current=>({...current,confirmed:!current.confirmed}))}>
      {t(draft.confirmed ? "bulkMatch.undoConfirm" : "bulkMatch.confirm")}
    </button>
  </article>;
}

const regions:MatchPreviewRegion[]=["image","winner","participants","rounds"];

export function ImagePreview({file,onClose}:{file:File;onClose:()=>void}) {
  const {t}=useI18n();
  const dialog=useRef<HTMLDialogElement>(null);
  const [region,setRegion]=useState<MatchPreviewRegion>("image");
  const [loaded,setLoaded]=useState<{region:MatchPreviewRegion;url:string|null}|null>(null);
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
