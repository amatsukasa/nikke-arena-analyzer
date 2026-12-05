"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCheck, GitFork, RefreshCw } from "lucide-react";
import Link from "@/components/LocalizedLink";
import { useAuth } from "@/context/AuthContext";
import { useI18n } from "@/i18n/I18nProvider";
import { usePrivatePlayerNames } from "@/hooks/usePrivatePlayerNames";
import { normalizeTournament } from "@/lib/tournaments";
import { bracketFingerprint, legacyChampionBracket, legacyFullBracket, phaseBracket, scopedNodes, type MatchFilter } from "@/lib/bulkMatchBracket";
import { proposeMatch } from "@/lib/bulkMatchAssignment";
import { createMatchPreview, readMatchRounds, scanMatchAssignment, MATCH_IMAGE_TYPES } from "@/lib/bulkMatchImage";
import { loadMatchDigitBank } from "@/lib/bulkMatchDigitBank";
import { attachReviewedDeckEvidence, deleteMatchReferences, listMatchReferences, referenceSession, type ReferenceSession } from "@/lib/bulkMatchStorage";
import { applyRoundAnalysis, newReviewDraft, placeReviewCard, reviewEligibility, reviewPayload, suggestRemainingQuarterfinal, type ReviewDraft } from "@/lib/bulkMatchReview";
import type { BracketSnapshot, MatchReference, MatchStage } from "@/lib/bulkMatchTypes";
import ReviewCard, { ImagePreview, type ImageEntry } from "./ReviewCard";
import AssignmentBoard, { matchNumber } from "./AssignmentBoard";

const LIMIT=32;
const control="bulk-deck-button control-focus";
const blank:MatchFilter={stage:64,group:null};
type Status = "unavailable" | "loadFailed" | "storageFailed" | "noBank" | "limit" |
  "scopeChanged" | "attached" | "notAttached" | "deleted" | "cancelled" | "refreshed";
class PermissionLost extends Error {}

function referenceFingerprint(values:MatchReference[]) {
  return values.map(item=>item.id+":"+item.createdAt).sort().join("|");
}

async function readJson(path:string,signal?:AbortSignal) {
  const timeout=AbortSignal.timeout(15000);
  const response=await fetch(path,{cache:"no-store",signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if (response.status===401 || response.status===403) throw new PermissionLost();
  if (!response.ok) throw new Error("Bracket request failed");
  return response.json();
}

export default function BulkMatchLab({tournamentId,initialGroup,initialStage}: {
  tournamentId:number;initialGroup:number|null;initialStage:MatchStage|null;
}) {
  const {user,token,isLoading}=useAuth();
  const {t}=useI18n();
  const session=useMemo(()=>user && token ? referenceSession(user.id,token) : null,[user,token]);
  if (isLoading) return <p role="status" className="p-6">{t("bulkMatch.loading")}</p>;
  if (!session?.active()) return <p role="alert" className="p-6">{t("bulkMatch.unavailable")}</p>;
  return <Workspace key={tournamentId+":"+user.id} tournamentId={tournamentId} session={session}
    admin={user.role==="admin"} initialGroup={initialGroup} initialStage={initialStage} />;
}

function Workspace({tournamentId,session,admin,initialGroup,initialStage}: {
  tournamentId:number;session:ReferenceSession;admin:boolean;initialGroup:number|null;initialStage:MatchStage|null;
}) {
  const {t}=useI18n();
  const {players:privateNames,refresh:refreshNames}=usePrivatePlayerNames(tournamentId);
  const [snapshot,setSnapshot]=useState<BracketSnapshot|null>(null);
  const [filter,setFilter]=useState<MatchFilter>(blank);
  const [refs,setRefs]=useState<MatchReference[]>([]);
  const [images,setImages]=useState<ImageEntry[]>([]);
  const [step,setStep]=useState<"assignment"|"rounds">("assignment");
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [storageError,setStorageError]=useState(false);
  const [expired,setExpired]=useState(false);
  const [stale,setStale]=useState(false);
  const [reviewOnly,setReviewOnly]=useState(false);
  const [preview,setPreview]=useState<ImageEntry|null>(null);
  const [payload,setPayload]=useState<string|null>(null);
  const [selectedRef,setSelectedRef]=useState("");
  const [selectedMatch,setSelectedMatch]=useState("");
  const controller=useRef<AbortController|null>(null), analyzed=useRef(""), nextIndex=useRef(0);
  const listRef=useRef<HTMLElement>(null);
  const stepHeading=useRef<HTMLHeadingElement>(null);
  const previousStep=useRef(step);
  const source=useRef<AbortController|null>(null);
  const analyzedRefs=useRef("");
  const lastReview=useRef<string|null>(null);

  useEffect(()=>{
    if(previousStep.current===step) return;
    previousStep.current=step;
    stepHeading.current?.focus({preventScroll:true});
    stepHeading.current?.scrollIntoView({block:"center"});
  },[step]);

  const clearWorkspace=useCallback(()=>{
    setExpired(true);setRefs([]);setImages([]);setPayload(null);setPreview(null);setStep("assignment");
  },[]);

  const fromApi=useCallback(async (signal?:AbortSignal) => {
    if (!session.active()) throw new Error("Session ended");
    try {
      const path=`/api/tournaments/${tournamentId}`;
      const detail=normalizeTournament(await readJson(path,signal));
      if (detail.id!==tournamentId || (!admin && detail.created_by!==session.accountId)) throw new PermissionLost();
      const published=detail.publication_status==="published";
      const result=detail.deck_registration_phases
        ? phaseBracket(tournamentId,published,await readJson(path+"/arena-phases",signal))
        : detail.registration_scope==="champion_8"
          ? legacyChampionBracket(tournamentId,published,await readJson(path+"/champion-bracket",signal))
          : legacyFullBracket(tournamentId,published,await readJson(path+"/bracket",signal));
      if (!session.active()) throw new PermissionLost();
      return {...result,registrationScope:detail.registration_scope};
    } catch(error) {
      if (error instanceof PermissionLost && !signal?.aborted) clearWorkspace();
      throw error;
    }
  },[admin,clearWorkspace,session,tournamentId]);

  async function localRefs(signal?:AbortSignal) {
    try {
      const values=await listMatchReferences(session,tournamentId);
      if (!signal?.aborted && session.active()) { setStorageError(false); setRefs(values); }
      return values;
    } catch {
      if (!signal?.aborted && session.active()) { setStorageError(true); setRefs([]); }
      return [];
    }
  }

  useEffect(()=>{
    const pending=new AbortController();
    setSnapshot(null); setRefs([]); setImages([]); setPayload(null); setStep("assignment"); analyzed.current="";
    fromApi(pending.signal).then(async value=>{
      if (pending.signal.aborted) return;
      setSnapshot(value);
      const stage=value.nodes.some(node=>node.stage===initialStage) ? initialStage
        : Math.max(...value.nodes.map(node=>node.stage),2) as MatchStage;
      setFilter({stage,group:stage>=16 && value.nodes.some(node=>node.group===initialGroup) ? initialGroup : null});
      try {
        const local=await listMatchReferences(session,tournamentId);
        if (!pending.signal.aborted) setRefs(local);
      } catch {
        if (!pending.signal.aborted) setStorageError(true);
      }
    }).catch(()=>{if (!pending.signal.aborted) setStatus("loadFailed");});
    const check=()=>{
      if (session.active()) return;
      pending.abort(); controller.current?.abort(); source.current?.abort();
      clearWorkspace();
    };
    window.addEventListener("storage",check);
    window.addEventListener("focus",check);
    return ()=>{
      pending.abort(); controller.current?.abort(); source.current?.abort();
      window.removeEventListener("storage",check); window.removeEventListener("focus",check);
    };
  },[clearWorkspace,fromApi,session,tournamentId,initialGroup,initialStage]);

  useEffect(()=>{
    if (!images.length || stale || busy) return;
    const recheck=async ()=>{
      if (document.visibilityState!=="visible" || source.current) return;
      const pending=new AbortController();
      source.current=pending;
      setPayload(null);
      try {
        const next=await fromApi(pending.signal);
        if (!pending.signal.aborted && bracketFingerprint(next,filter)!==analyzed.current) {
          setSnapshot(next); setStale(true);
        }
      } catch {
        if (!pending.signal.aborted) setStale(true);
      } finally { if(source.current===pending) source.current=null; }
    };
    window.addEventListener("focus",recheck);
    document.addEventListener("visibilitychange",recheck);
    return ()=>{
      source.current?.abort(); source.current=null;
      window.removeEventListener("focus",recheck);
      document.removeEventListener("visibilitychange",recheck);
    };
  },[busy,filter,fromApi,images.length,stale]);

  async function scan(files:File[], replaceIndex?:number, restart=false) {
    if (!snapshot || !session.active() || controller.current || !files.length) return;
    if (files.length + (restart || replaceIndex!==undefined ? 0 : images.length)>LIMIT) {
      setStatus("limit"); return;
    }
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setProgress({done:0,total:files.length}); setStatus(null); setPayload(null);
    try {
      const current=await fromApi(operation.signal), signature=bracketFingerprint(current,filter);
      if (images.length && !restart && signature!==analyzed.current) {
        setSnapshot(current); setStale(true); setStatus("scopeChanged"); return;
      }
      const [available,bank]=await Promise.all([localRefs(operation.signal),loadMatchDigitBank()]);
      if (operation.signal.aborted || !session.active()) return;
      const referenceVersion=referenceFingerprint(available);
      if (images.length && !restart && referenceVersion!==analyzedRefs.current) {
        setStale(true);setStatus("scopeChanged");return;
      }
      if (!bank) setStatus("noBank");
      setSnapshot(current); setStale(false);
      if (restart) setImages([]);
      analyzed.current=signature;
      analyzedRefs.current=referenceVersion;
      for (const [i,file] of files.entries()) {
        if (operation.signal.aborted || !session.active()) break;
        const index=replaceIndex ?? ++nextIndex.current;
        const image=await scanMatchAssignment(file,index,bank?.templates ?? [],bank?.version);
        const thumbnail=image.format==="result" ? await createMatchPreview(file,"modal",true) : null;
        if (operation.signal.aborted || !session.active()) break;
        const draft=newReviewDraft(proposeMatch(image,current,filter,available));
        const entry={index,file,draft,thumbnail};
        setImages(previous=>replaceIndex===undefined ? [...previous,entry]
          : previous.map(item=>item.index===replaceIndex ? entry : item));
        setProgress({done:i+1,total:files.length});
      }
      const latest=await fromApi(operation.signal).catch(()=>null);
      if (!operation.signal.aborted && session.active()) {
        setStale(!latest || bracketFingerprint(latest,filter)!==signature);
        if (latest) setSnapshot(latest);
      }
    } catch {
      if (!operation.signal.aborted) setStatus("loadFailed");
    } finally {
      if (controller.current===operation) {
        if (operation.signal.aborted && session.active()) {setStatus("cancelled");setStale(true);}
        controller.current=null; setBusy(false);
      }
    }
  }

  async function analyzeRounds() {
    if (!snapshot || controller.current || !images.length || stale) return;
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true);setProgress({done:0,total:images.length});setStatus(null);setPayload(null);
    try {
      const current=await fromApi(operation.signal);
      const available=await localRefs(operation.signal);
      if (operation.signal.aborted || !session.active()) return;
      const changed=bracketFingerprint(current,filter)!==analyzed.current || referenceFingerprint(available)!==analyzedRefs.current;
      setSnapshot(current);
      if (changed) {setStale(true);setStatus("scopeChanged");return;}
      const checks=reviewEligibility(images.map(entry=>entry.draft),current,filter,false);
      if (checks.rows.some(row=>row.assignmentBlocking.length)) return;
      const completed:ImageEntry[]=[];
      for(const entry of images) {
        if(operation.signal.aborted || !session.active()) return;
        const evidence=await readMatchRounds(entry.file);
        if(operation.signal.aborted || !session.active()) return;
        completed.push({...entry,draft:applyRoundAnalysis(entry.draft,evidence)});
        setProgress({done:completed.length,total:images.length});
      }
      const latest=await fromApi(operation.signal);
      if(operation.signal.aborted || !session.active()) return;
      setSnapshot(latest);
      if(bracketFingerprint(latest,filter)!==analyzed.current) {setStale(true);setStatus("scopeChanged");return;}
      setImages(completed);setStep("rounds");setProgress(null);setReviewOnly(false);lastReview.current=null;
    } catch {
      if(!operation.signal.aborted) {setStale(true);setStatus("loadFailed");}
    } finally {
      if(controller.current===operation) {
        if(operation.signal.aborted && session.active()) setStatus("cancelled");
        controller.current=null;setBusy(false);setProgress(null);
      }
    }
  }

  async function refresh(previewPayload=false) {
    if (controller.current) return;
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setStatus(null); setPayload(null);
    try {
      const current=await fromApi(operation.signal);
      if (operation.signal.aborted || !session.active()) return;
      const [available]=await Promise.all([localRefs(operation.signal),refreshNames().catch(()=>{})]);
      if (operation.signal.aborted || !session.active()) return;
      const changed=!!analyzed.current && (bracketFingerprint(current,filter)!==analyzed.current ||
        referenceFingerprint(available)!==analyzedRefs.current);
      if (changed) { setStale(true); setStatus("scopeChanged"); }
      setSnapshot(current);
      if (previewPayload && !changed && !stale) {
        const checked=reviewEligibility(images.map(entry=>entry.draft),current,filter,false);
        const input=checked.rows.flatMap(row=>row.ready ? [reviewPayload(row.draft,row.node,tournamentId)] : []);
        setPayload(JSON.stringify(input,null,2));
      } else if (!previewPayload && !changed) { setStale(false);setStatus("refreshed"); }
    } catch {
      if (!operation.signal.aborted) {setStale(true);setStatus("loadFailed");}
    } finally {
      if (controller.current===operation) {controller.current=null;setBusy(false);}
    }
  }

  function changeFilter(value:MatchFilter) {
    if (images.length && !window.confirm(t("bulkMatch.discardScope"))) return;
    analyzed.current=""; analyzedRefs.current=""; lastReview.current=null;
    setImages([]); setStale(false); setProgress(null); setStatus(null); setPayload(null);
    setPreview(null);setSelectedMatch("");setFilter(value);setStep("assignment");
  }

  function update(index:number, callback:(draft:ReviewDraft)=>ReviewDraft) {
    setPayload(null);
    setImages(previous=>previous.map(entry=>entry.index===index ? {...entry,draft:callback(entry.draft)} : entry));
  }

  async function bind() {
    if (controller.current || !selectedRef || !selectedMatch || !window.confirm(t("bulkMatch.bindConfirm"))) return;
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setStatus(null);setPayload(null);
    try {
      const live=await fromApi(operation.signal);
      const node=!live.published && scopedNodes(live,filter).find(item=>item.key===selectedMatch);
      const saved=node && await attachReviewedDeckEvidence(session,tournamentId,selectedRef,node,true);
      if (operation.signal.aborted) return;
      setStatus(saved ? "attached" : "notAttached");
      if (saved && images.length) setStale(true);
      await localRefs(operation.signal);
    } catch {
      if(!operation.signal.aborted) setStatus("notAttached");
    } finally {
      if (controller.current===operation) {controller.current=null;setBusy(false);}
    }
  }

  async function removeReferences() {
    if (controller.current || !window.confirm(t("bulkMatch.deleteConfirm"))) return;
    setBusy(true);
    try {
      await deleteMatchReferences(session,tournamentId);
      setRefs([]); setSelectedRef(""); setPayload(null); setStatus("deleted");
      if (images.length) setStale(true);
    } catch {setStorageError(true);}
    finally {setBusy(false);}
  }

  if (expired || !session.active()) return <p role="alert" className="p-6">{t("bulkMatch.unavailable")}</p>;
  const nodes=snapshot ? scopedNodes(snapshot,filter) : [];
  const stages=[...new Set(snapshot?.nodes.map(node=>node.stage) ?? [])].sort((a,b)=>b-a);
  const names=new Map(privateNames?.map(player=>[player.id,player.private_name]) ?? []);
  const roster=new Map(snapshot?.roster.map(player=>[player.id,{...player,label:names.get(player.id) || player.label}]) ?? []);
  const playerName=(id:number|null)=>id ? roster.get(id)?.label ?? String(id) : t("bulkMatch.unknown");
  const nodeLabel=(key:string)=>{
    const node=nodes.find(node=>node.key===key);
    if (!node) return key;
    const group=node.group ? `GROUP ${String(node.group).padStart(2,"0")} · ` : "";
    return `${group}${t("bulkMatch.matchNumber",{number:matchNumber(node)})} · ${node.players.map(playerName).join(" vs ")}`;
  };
  const checks=snapshot ? reviewEligibility(images.map(entry=>entry.draft),snapshot,filter,stale) : null;
  const remaining=snapshot && checks ? suggestRemainingQuarterfinal(snapshot,filter,checks,stale) : null;
  const eligible=checks?.rows.filter(row=>row.ready).length ?? 0;
  const unassigned=images.filter(entry=>!entry.draft.nodeKey && entry.index!==remaining?.imageIndex).length;
  const ready=nodes.filter(node=>node.players[0] && node.players[1] && node.players[0]!==node.players[1]);
  const visible=checks?.rows.filter(row=>!reviewOnly || !row.ready) ?? [];
  const assigned=checks?.rows.filter(row=>row.assignmentBlocking.length===0).length ?? 0;
  const canConfirmAll=checks?.rows.some(row=>!row.draft.confirmed && row.blocking.length===0 && !row.winnerConflict);
  const roundOrder=new Map(nodes.map((node,index)=>[node.key,index]));
  const nextReview=()=> {
    const targets=Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-open-review]") ?? []);
    const current=targets.findIndex(el=>el.dataset.openReview===lastReview.current);
    const next=targets[(current+1)%targets.length];
    if (next) {lastReview.current=next.dataset.openReview ?? null;next.focus();}
  };
  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-20 md:p-8">
    <Link href={`/tournament/${tournamentId}${initialGroup ? "?tab="+initialGroup : initialStage===8 ? "?tab=champion" : ""}`}
      className="text-info-bright underline">{t("bulkMatch.back")}</Link>
    <header>
      <h1 className="text-2xl font-bold md:text-3xl">{t("bulkMatch.title")}</h1>
    </header>
    <ol className="grid grid-cols-2 gap-2" aria-label={t("bulkMatch.title")}>
      {(["assignment","rounds"] as const).map((item,index)=><li key={item} aria-current={step===item ? "step" : undefined}
        className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold ${step===item ? "border-focus bg-info-surface text-info-emphasis" : "border-line bg-surface-raised text-muted"}`}>
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-current text-xs">{index+1}</span>
        {t(item==="assignment" ? "bulkMatch.assignmentStep" : "bulkMatch.roundStep")}
      </li>)}
    </ol>
    {status && <p role="status" className="rounded-lg border border-line bg-surface-raised p-3">{t("bulkMatch."+status)}</p>}
    {!snapshot && status==="loadFailed" && <button className={control} onClick={()=>window.location.reload()}>{t("bulkMatch.refresh")}</button>}
    {storageError && <p role="alert" className="text-warning-emphasis">{t("bulkMatch.storageFailed")}</p>}
    {stale && <p role="alert" className="rounded-lg border border-line bg-warning-surface p-3 text-warning-emphasis">{t("bulkMatch.stale")}</p>}
    {snapshot && <section aria-label={t("bulkMatch.scope")} className="space-y-4 rounded-xl border border-line bg-surface-raised p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">{t("bulkMatch.stage")}
          <select className="theme-field rounded-lg p-2" disabled={busy || step==="rounds"} value={filter.stage}
            onChange={event=>changeFilter({stage:Number(event.target.value) as MatchStage,group:null})}>
            {stages.map(stage=><option key={stage} value={stage}>{t("bulkMatch.stage"+stage)}</option>)}
          </select>
        </label>
        {filter.stage>=16 && <label className="grid gap-1 text-sm">GROUP
          <select aria-label="GROUP" className="theme-field rounded-lg p-2" disabled={busy || step==="rounds"} value={filter.group ?? ""}
            onChange={event=>changeFilter({...filter,group:Number(event.target.value)||null})}>
            <option value="">{t("bulkMatch.allGroups")}</option>
            {[1,2,3,4,5,6,7,8].map(group=><option key={group}>{group}</option>)}
          </select>
        </label>}
        <button className={`${control} inline-flex items-center gap-2`} disabled={busy} aria-describedby="bulk-match-refresh-help" onClick={()=>void refresh()}>
          <RefreshCw size={15} aria-hidden="true"/> {t("bulkMatch.refresh")}
        </button>
      </div>
      <p id="bulk-match-refresh-help" className="text-xs text-muted">{t("bulkMatch.refreshHelp")}</p>
      {step==="assignment" && <div className="flex flex-wrap items-center gap-3">
        <label className={`${control} max-w-full cursor-pointer`}>{t("bulkMatch.addImages")}
          <input type="file" multiple accept={MATCH_IMAGE_TYPES} disabled={busy || images.length>=LIMIT}
            aria-label={t("bulkMatch.resultImages")} className="block max-w-full text-sm"
            onChange={event=>{const files=Array.from(event.target.files ?? []);event.target.value="";void scan(files);}} />
        </label>
        {busy && controller.current && <button className={control} onClick={()=>controller.current?.abort()}>{t("bulkMatch.cancel")}</button>}
        {!!images.length && <button className={control} disabled={busy} onClick={()=>void scan(images.map(entry=>entry.file),undefined,true)}>
          {t("bulkMatch.rescan")}
        </button>}
      </div>}
      {progress && <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <progress className="w-32" value={progress.done} max={progress.total} aria-label={t("bulkMatch.progress")} />
        <p role="status">{t("bulkMatch.progress")} {progress.done}/{progress.total}</p>
      </div>}
    </section>}
    {checks && step==="assignment" && <section aria-label={t("bulkMatch.assignmentStep")} className="space-y-3">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 md:top-16">
        <div>
          <h2 ref={stepHeading} tabIndex={-1} className="flex items-center gap-2 font-bold"><GitFork size={18}/>{t("bulkMatch.assignmentStep")}</h2>
          <p aria-live="polite" className="text-sm text-muted">{t("bulkMatch.assigned")} {assigned}/{images.length} · {t("bulkMatch.unassigned")} {unassigned}
            {remaining && <span className="text-warning-emphasis"> · {t("bulkMatch.needsReview")} 1</span>}
          </p>
        </div>
        {images.length>0 && <button type="button" className="control-focus inline-flex min-h-11 items-center gap-2 rounded-lg bg-action px-4 py-2 text-sm font-bold text-on-action hover:bg-action-hover disabled:opacity-50"
          disabled={busy || stale || assigned!==images.length} onClick={()=>void analyzeRounds()}>
          {t("bulkMatch.acceptAssignments")} <ArrowRight size={16} aria-hidden="true"/>
        </button>}
      </div>
      {!images.length && <p className="text-sm text-muted">{t("bulkMatch.start")}</p>}
      {images.length>0 && <p className="text-sm text-muted">{t("bulkMatch.assignmentHelp")}</p>}
      <AssignmentBoard nodes={nodes} items={images.map((entry,index)=>({entry,row:checks.rows[index]}))}
        roster={roster} choices={ready} nodeLabel={nodeLabel} disabled={busy} remaining={remaining}
        showSlots={snapshot?.registrationScope==="champion_8" && filter.stage===8}
        onAssign={(index,key)=>{
          if(!snapshot) return;
          setPayload(null);
          setImages(previous=>{
            const drafts=previous.map(entry=>entry.draft);
            const live=reviewEligibility(drafts,snapshot,filter,stale);
            const tentative=suggestRemainingQuarterfinal(snapshot,filter,live,stale);
            const next=placeReviewCard(drafts,index,key,tentative);
            return previous.map((entry,i)=>entry.draft===next[i] ? entry : {...entry,draft:next[i]});
          });
        }}
        onPreview={setPreview} onReplace={(index,file)=>void scan([file],index)}
        onRemove={index=>{setPayload(null);setImages(previous=>previous.filter(item=>item.index!==index));}} />
    </section>}
    {checks && step==="rounds" && <section ref={listRef} aria-label={t("bulkMatch.roundStep")} className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 ref={stepHeading} tabIndex={-1} className="font-bold">{t("bulkMatch.roundStep")}</h2>
          <p aria-live="polite" className="text-sm text-muted">{t("bulkMatch.confirmed")} {eligible}/{images.length}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={`${control} inline-flex items-center gap-2`} disabled={busy} onClick={()=>{setPayload(null);setStep("assignment");}}>
            <ArrowLeft size={15}/> {t("bulkMatch.backToAssignments")}
          </button>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reviewOnly} onChange={event=>setReviewOnly(event.target.checked)}/>{t("bulkMatch.reviewOnly")}</label>
          <button className={control} disabled={!visible.some(row=>!row.ready)} onClick={nextReview}>{t("bulkMatch.nextReview")}</button>
        </div>
      </div>
      {visible.toSorted((a,b)=>(roundOrder.get(a.draft.nodeKey ?? "")??0)-(roundOrder.get(b.draft.nodeKey ?? "")??0)).map(row=>{
        const entry=images.find(item=>item.index===row.draft.proposal.index);
        if(!entry) return null;
        return <ReviewCard key={entry.index} entry={entry} row={row} title={nodeLabel(row.draft.nodeKey ?? "")}
          roster={roster} disabled={busy} onUpdate={callback=>update(entry.index,callback)}
          onPreview={()=>setPreview(entry)} />;
      })}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={`${control} inline-flex items-center gap-2`} disabled={!canConfirmAll || busy || stale} onClick={()=>{
          const candidates=new Set(checks.rows.filter(row=>row.blocking.length===0 && !row.winnerConflict).map(row=>row.draft.proposal.index));
          setPayload(null);
          setImages(previous=>previous.map(entry=>candidates.has(entry.index) ? {...entry,draft:{...entry.draft,confirmed:true}} : entry));
        }}><CheckCheck size={16}/> {t("bulkMatch.confirmAll")}</button>
        <button type="button" className={control} disabled={eligible!==images.length || eligible===0 || busy || stale}
          onClick={()=>void refresh(true)}>{t("bulkMatch.payload")}</button>
      </div>
      {payload && <section aria-label={t("bulkMatch.payload")} className="space-y-2 rounded-lg border border-line p-3">
        <h3 className="font-bold">{t("bulkMatch.payload")}</h3>
        <pre className="max-h-80 overflow-auto rounded bg-surface-inset p-3 text-xs">{payload}</pre>
      </section>}
    </section>}
    {snapshot && <details className="space-y-3 rounded-lg border border-line p-4">
      <summary className="cursor-pointer font-semibold">{t("bulkMatch.references")} · {refs.length}</summary>
      <p className="text-sm text-muted">{t("bulkMatch.referencesNote")}</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t("bulkMatch.selectReference")} className="theme-field max-w-full rounded p-2"
          value={selectedRef} onChange={event=>setSelectedRef(event.target.value)} disabled={busy}>
          <option value="">{t("bulkMatch.selectReference")}</option>
          {refs.filter(item=>!item.source.evidence && item.features.power.templateVersion && item.features.power.quality==="ok")
            .map(item=><option key={item.id} value={item.id}>{playerName(item.playerId)} · {item.features.power.digits}</option>)}
        </select>
        <select aria-label={t("bulkMatch.selectNode")} className="theme-field max-w-full rounded p-2"
          value={selectedMatch} onChange={event=>setSelectedMatch(event.target.value)} disabled={busy}>
          <option value="">{t("bulkMatch.selectNode")}</option>
          {ready.map(node=><option key={node.key} value={node.key}>{nodeLabel(node.key)}</option>)}
        </select>
        <button className={control} disabled={busy || snapshot.published || !selectedRef || !selectedMatch} onClick={()=>void bind()}>{t("bulkMatch.bind")}</button>
        <button className={control} disabled={busy || !refs.length} onClick={()=>void removeReferences()}>{t("bulkMatch.delete")}</button>
      </div>
    </details>}
    {preview && <ImagePreview key={preview.index} file={preview.file} onClose={()=>setPreview(null)} />}
  </main>;
}
