"use client";

import { ArrowLeftRight, Check, ImagePlus, PencilLine, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { canCorrectImage, editReviewDraft, type RemainingMatch, type ReviewDraft } from "@/lib/bulkMatchReview";
import { MATCH_IMAGE_TYPES } from "@/lib/bulkMatchImage";
import type { BracketNode } from "@/lib/bulkMatchTypes";
import { ModalThumbnail, PlayerPair, type ImageEntry, type ReviewRow, type Roster } from "./ReviewCard";

const field="theme-field min-w-0 rounded-lg p-2 text-sm";
const button="bulk-deck-button control-focus";

export function matchNumber(node:BracketNode) {
  const slot=Number(node.key.split(":")[1]);
  return node.group===null ? slot : (slot-1)%(node.stage/16)+1;
}

type BoardImage={entry:ImageEntry;row:ReviewRow;tentativeKey?:string};
type DisplayProps={
  roster:Roster;choices:BracketNode[];nodeLabel:(key:string)=>string;disabled:boolean;
  onUpdate:(index:number,update:(draft:ReviewDraft)=>ReviewDraft)=>void;
  onAssign:(index:number,key:string|null)=>void;
  onPreview:(entry:ImageEntry)=>void;onReplace:(index:number,file:File)=>void;onRemove:(index:number)=>void;
};

function AssignedImage({item,roster,choices,nodeLabel,disabled,onUpdate,onAssign,onPreview,onReplace,onRemove,swapKeys}: DisplayProps & {
  item:BoardImage;swapKeys:Set<string>;
}) {
  const {t}=useI18n();
  const {entry,row}=item;
  const {draft}=entry;
  const tentativeKey=item.tentativeKey;
  const left=draft.imageLeftId;
  const right=left && row.node?.players.includes(left) ? row.node.players.find(id=>id!==left) ?? null : null;
  const canEdit=!disabled && canCorrectImage(draft);
  const hardBlock=row.assignmentBlocking.some(reason=>reason!=="unassigned" && reason!=="order");
  const automatic=draft.nodeKey===draft.proposal.nodeKey && draft.nodeKey;
  const label=item.tentativeKey ? t("bulkMatch.needsReview") : hardBlock ? t("bulkMatch.bucketD") : automatic && draft.proposal.status==="candidate" ? t("bulkMatch.bucketA")
    : automatic && draft.proposal.status==="likely" ? t("bulkMatch.bucketB") : draft.nodeKey ? t("bulkMatch.manualMatch") : t("bulkMatch.bucketC");
  const issues=row.assignmentBlocking.filter(reason=>reason!=="order"&&reason!=="unassigned");
  return <div className="space-y-2" data-assignment-image={entry.index} tabIndex={-1}>
    <ModalThumbnail entry={entry} onPreview={()=>onPreview(entry)}/>
    <div className="flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${hardBlock || item.tentativeKey ? "bg-warning-surface text-warning-emphasis"
        : "bg-info-surface text-info-emphasis"}`}>{item.tentativeKey && <TriangleAlert size={13} aria-hidden="true"/>}{label}</span>
      {!row.assignmentBlocking.length && <span className="inline-flex items-center gap-1 text-xs font-semibold text-success-bright"><Check size={13}/>{t("bulkMatch.assigned")}</span>}
    </div>
    <p title={entry.file.name} className="truncate text-xs text-muted">{entry.file.name}</p>
    {issues.map(reason=><p className="text-xs text-warning-emphasis" key={reason}>{t("bulkMatch.issue."+reason)}</p>)}
    {tentativeKey && <div className="space-y-2 rounded-lg bg-warning-surface/50 p-2 text-sm text-warning-emphasis">
      <p>{t("bulkMatch.remainingCandidate")}</p>
      <button type="button" className={button} disabled={!canEdit} onClick={()=>onAssign(entry.index,tentativeKey)}>
        {t("bulkMatch.acceptRemaining")}
      </button>
    </div>}
    {!item.tentativeKey && !draft.nodeKey && draft.proposal.issues.includes("no-reference") && <p className="text-xs text-muted">{t("bulkMatch.issue.no-reference")}</p>}
    <details open={row.assignmentBlocking.length>0} className="rounded-lg border border-line p-2">
      <summary className="cursor-pointer text-sm font-semibold"><PencilLine size={14} className="mr-1 inline"/>{t("bulkMatch.editAssignment")}</summary>
      <fieldset disabled={!canEdit} className="mt-2 grid min-w-0 gap-2">
        <label className="grid min-w-0 gap-1 text-xs text-muted">{t("bulkMatch.card")}
          <select className={field} aria-label={t("bulkMatch.card")} value={draft.nodeKey ?? ""}
            onChange={event=>onAssign(entry.index,event.target.value||null)}>
            <option value="">{t("bulkMatch.unknown")}</option>
            {choices.map(node=><option key={node.key} value={node.key}>
              {swapKeys.has(node.key) ? t("bulkMatch.swapMatch",{match:nodeLabel(node.key)}) : nodeLabel(node.key)}
            </option>)}
          </select>
        </label>
        {row.node && <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted">{t("bulkMatch.left")}
            <select className={field} aria-label={t("bulkMatch.left")} value={left ?? ""} onChange={event=>{
              const id=Number(event.target.value)||null;
              onUpdate(entry.index,current=>editReviewDraft(current,{imageLeftId:id,orderChecked:false}));
            }}>
              <option value="">{t("bulkMatch.unknown")}</option>
              {row.node.players.filter((id):id is number=>!!id).map(id=><option key={id} value={id}>{roster.get(id)?.label ?? id}</option>)}
            </select>
          </label>
          <button type="button" disabled={!right} aria-label={t("bulkMatch.swap")} title={t("bulkMatch.swap")} className={button}
            onClick={()=>onUpdate(entry.index,current=>editReviewDraft(current,{imageLeftId:right,orderChecked:false}))}>
            <ArrowLeftRight size={16}/>
          </button>
        </div>}
      </fieldset>
      {left && right && <div className="mt-2"><PlayerPair players={[left,right]} roster={roster} labels={[t("bulkMatch.left"),t("bulkMatch.right")]}/></div>}
      <label className="mt-2 flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={draft.orderChecked} disabled={!canEdit || !left || !right}
          onChange={event=>{const checked=event.target.checked;onUpdate(entry.index,current=>editReviewDraft(current,{orderChecked:checked}));}} />
        {t("bulkMatch.checkOrder")}
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <label className={`${button} cursor-pointer`}>{t("bulkMatch.replace")}
          <input type="file" className="sr-only" aria-label={t("bulkMatch.replace")} disabled={disabled} accept={MATCH_IMAGE_TYPES}
            onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file) onReplace(entry.index,file);}} />
        </label>
        <button className={button} type="button" disabled={disabled} onClick={()=>onRemove(entry.index)}>{t("bulkMatch.remove")}</button>
      </div>
    </details>
  </div>;
}

export default function AssignmentBoard({nodes,items,remaining,showSlots,...props}:DisplayProps & {
  nodes:BracketNode[];items:BoardImage[];remaining:RemainingMatch|null;showSlots:boolean;
}) {
  const {t}=useI18n();
  const board=useRef<HTMLDivElement>(null);
  const [moved,setMoved]=useState<number|null>(null);
  const display={...props,onAssign:(index:number,key:string|null)=>{
    props.onAssign(index,key);
    setMoved(index);
  }};
  useEffect(()=>{
    if(moved===null) return;
    const item=board.current?.querySelector<HTMLElement>(`[data-assignment-image="${moved}"]`);
    if(item){item.focus({preventScroll:true});item.scrollIntoView({block:"center"});}
    setMoved(null);
  },[moved]);
  const groups=new Map<number|null,BracketNode[]>();
  const byCard=new Map<string,BoardImage[]>();
  const unassigned:BoardImage[]=[];
  for(const node of nodes) groups.set(node.group,[...(groups.get(node.group) ?? []),node]);
  for(const item of items) {
    const tentativeKey=item.entry.index===remaining?.imageIndex ? remaining.nodeKey : undefined;
    const key=item.row.node?.key ?? tentativeKey;
    if(key) byCard.set(key,[...(byCard.get(key) ?? []),{...item,tentativeKey}]);
    else unassigned.push(item);
  }
  const swapKeys=(source:string)=>new Set((byCard.get(source)?.length===1 ? [...byCard] : [])
    .filter(([key,linked])=>key!==source && linked.length===1).map(([key])=>key));
  return <div ref={board} className="space-y-6">
    {Array.from(groups).map(([group,matches])=><section key={group??0} className="space-y-3 rounded-xl border border-line bg-surface-inset/70 p-3 md:p-4">
      <h3 className="font-semibold text-content">{group ? `GROUP ${String(group).padStart(2,"0")}` : t("bulkMatch.stage"+matches[0].stage)}</h3>
      <div className="grid gap-3 md:grid-cols-2">
        {matches.toSorted((a,b)=>matchNumber(a)-matchNumber(b)).map(node=>{
          const linked=byCard.get(node.key) ?? [];
          const selectable=node.status==="ready" && display.choices.some(choice=>choice.key===node.key);
          const warning=linked.some(item=>item.tentativeKey);
          const slot=matchNumber(node)*2-1;
          return <article key={node.key} aria-label={display.nodeLabel(node.key)}
            className={`min-w-0 space-y-3 rounded-xl border bg-surface p-3 ${warning ? "border-warning ring-1 ring-warning/60"
              : linked.length ? "border-focus" : "border-line"}`}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold">{t("bulkMatch.matchNumber",{number:matchNumber(node)})}</h4>
              {node.status!=="ready" && <span className="rounded-full bg-surface-raised px-2 py-1 text-xs text-muted">
                {t(node.status==="complete" ? "bulkMatch.savedMatch" : "bulkMatch.lockedMatch")}</span>}
            </div>
            <PlayerPair players={node.players} roster={display.roster} labels={showSlots ? [`SLOT ${slot}`,`SLOT ${slot+1}`]
              : [t("bulkMatch.attacker"),t("bulkMatch.defender")]}/>
            {linked.length!==0 ? linked.map(item=><AssignedImage key={item.entry.index} item={item} swapKeys={swapKeys(node.key)} {...display}/>)
              : selectable && <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-line px-2 py-3 text-xs text-muted">
                <ImagePlus size={16} aria-hidden="true"/>{t("bulkMatch.noImage")}
              </div>}
          </article>;
        })}
      </div>
    </section>)}
    {unassigned.length>0 && <section className="space-y-3 rounded-xl border border-warning/40 bg-warning-surface/20 p-3 md:p-4">
      <h3 className="font-bold">{t("bulkMatch.unassigned")} <span className="text-sm text-muted">{unassigned.length}</span></h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {unassigned.map(item=><div key={item.entry.index} className="min-w-0 rounded-lg border border-line bg-surface p-2">
          <AssignedImage item={item} swapKeys={new Set()} {...display}/>
        </div>)}
      </div>
    </section>}
  </div>;
}
