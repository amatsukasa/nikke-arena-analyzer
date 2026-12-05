"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import Link from "@/components/LocalizedLink";
import { normalizeTournament } from "@/lib/tournaments";
import {
  bracketFingerprint, legacyChampionBracket, legacyFullBracket, phaseBracket, scopedNodes, type MatchFilter,
} from "@/lib/bulkMatchBracket";
import { proposeMatch, reviewBatch, type MatchIssue, type MatchProposal } from "@/lib/bulkMatchAssignment";
import { scanMatchFile, trainingGlyphs, MATCH_IMAGE_TYPES } from "@/lib/bulkMatchImage";
import {
  attachReviewedDeckEvidence, clearDigitTemplates, deleteMatchReferences, digitTemplates, listMatchReferences,
  referenceSession, setDigitTemplates, type ReferenceSession,
} from "@/lib/bulkMatchStorage";
import type { DigitTemplate } from "@/lib/bulkMatchPower";
import type { BracketSnapshot, MatchReference, MatchStage } from "@/lib/bulkMatchTypes";

const issueText: Record<MatchIssue,string> = {
  invalid:"画像を読み込めません", partial:"結果画面の一部または各ROUNDを確認できません",
  other:"対戦結果画像を検出できません", "wrong-screen":"進級戦と対抗戦の区分が違います",
  "no-cards":"対戦カードがありません", "bracket-incomplete":"対戦カードが不足しています",
  "opponent-unknown":"対戦相手が未確定です", "registration-locked":"編成または登録条件が未確定です",
  published:"公開済み大会です", "no-reference":"照合参照がありません",
  "missing-comparable-reference":"同じ対戦カード・編成版の参照が不足しています",
  "power-unreadable":"戦力を確実に読めません", "power-conflict":"比較可能な戦力が一致しません",
  "power-collision":"戦力が一致する候補が複数います", ambiguous:"一致度または候補差が不足しています",
  "no-match":"勝者候補の対戦カードが一意に決まりません", "side-conflict":"画像下部の左右を確認してください",
  registered:"登録済みの対戦カードです", "duplicate-image":"同じ画像が複数あります",
  "duplicate-card":"同じ対戦カードに複数の画像があります", stale:"大会の状態が変わりました。再解析してください",
  storage:"端末の照合参照を利用できません",
};
const control="bulk-deck-button control-focus";
const stageLabel=(stage: MatchStage)=>stage===2 ? "決勝" : "Best"+stage;
const blank: MatchFilter={stage:64,group:null};

async function readJson(path: string, signal?: AbortSignal) {
  const response=await fetch(path,{cache:"no-store",signal});
  if (!response.ok) throw new Error("大会の状態を取得できませんでした。");
  return response.json();
}

export default function BulkMatchLab({tournamentId}: {tournamentId:number}) {
  const {user,token,isLoading}=useAuth();
  const session=useMemo(()=>user && token ? referenceSession(user.id,token) : null,[user,token]);
  if (isLoading) return <p role="status" className="p-6">ログイン情報を確認中…</p>;
  if (!session?.active()) return <p role="alert" className="p-6">大会の管理者としてログインしてください。</p>;
  return <Workspace key={tournamentId+":"+user.id} tournamentId={tournamentId} session={session} admin={user.role==="admin"} />;
}

function Workspace({tournamentId,session,admin}: {tournamentId:number;session:ReferenceSession;admin:boolean}) {
  const [snapshot,setSnapshot]=useState<BracketSnapshot|null>(null);
  const [filter,setFilter]=useState<MatchFilter>(blank);
  const [refs,setRefs]=useState<MatchReference[]>([]);
  const [proposals,setProposals]=useState<MatchProposal[]>([]);
  const [manual,setManual]=useState<Record<number,string>>({});
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState("");
  const [alert,setAlert]=useState("");
  const [storageError,setStorageError]=useState(false);
  const [expired,setExpired]=useState(false);
  const [stale,setStale]=useState(false);
  const [selectedRef,setSelectedRef]=useState("");
  const [selectedMatch,setSelectedMatch]=useState("");
  const controller=useRef<AbortController|null>(null), analyzed=useRef("");
  const fromApi=useCallback(async (signal?:AbortSignal) => {
    if (!session.active()) throw new Error("ログイン情報が変わりました。");
    const path=`/api/tournaments/${tournamentId}`;
    const detail=normalizeTournament(await readJson(path,signal));
    if (detail.id!==tournamentId || (!admin && detail.created_by!==session.accountId)) throw new Error("大会の編集権限がありません。");
    const published=detail.publication_status==="published";
    const result=detail.deck_registration_phases
      ? phaseBracket(tournamentId,published,await readJson(path+"/arena-phases",signal))
      : detail.registration_scope==="champion_8"
        ? legacyChampionBracket(tournamentId,published,await readJson(path+"/champion-bracket",signal))
        : legacyFullBracket(tournamentId,published,await readJson(path+"/bracket",signal));
    if (!session.active()) throw new Error("ログイン情報が変わりました。");
    return result;
  },[admin,session,tournamentId]);

  async function localRefs() {
    try {
      const values=await listMatchReferences(session,tournamentId);
      setStorageError(false);
      setRefs(values);
      return values;
    } catch {
      setRefs([]);
      setStorageError(true);
      return [];
    }
  }

  useEffect(()=>{
    const pending=new AbortController();
    setSnapshot(null); setRefs([]); setProposals([]); setManual({}); analyzed.current="";
    fromApi(pending.signal).then(async value=>{
      if (pending.signal.aborted) return;
      setSnapshot(value);
      setFilter({stage:Math.max(...value.nodes.map(node=>node.stage),2) as MatchStage,group:null});
      try {
        const local=await listMatchReferences(session,tournamentId);
        if (!pending.signal.aborted) setRefs(local);
      } catch {
        if (!pending.signal.aborted) setStorageError(true);
      }
    }).catch(error=>{if (!pending.signal.aborted) setAlert(error.message);});
    const check=()=>{
      if (session.active()) return;
      pending.abort(); controller.current?.abort(); clearDigitTemplates();
      setExpired(true); setRefs([]); setProposals([]); setManual({});
    };
    window.addEventListener("storage",check);
    window.addEventListener("focus",check);
    return ()=>{
      pending.abort(); controller.current?.abort();
      window.removeEventListener("storage",check); window.removeEventListener("focus",check);
    };
  },[fromApi,session,tournamentId]);

  useEffect(()=>{
    if (!proposals.length || stale || busy) return;
    const pending=new AbortController();
    let inFlight=false;
    const check=async ()=>{
      if (inFlight || document.visibilityState!=="visible") return;
      inFlight=true;
      try {
        const live=await fromApi(pending.signal);
        if (!pending.signal.aborted && bracketFingerprint(live,filter)!==analyzed.current) {
          setSnapshot(live); setStale(true);
        }
      } catch {
        if (!pending.signal.aborted) setStale(true);
      } finally {inFlight=false;}
    };
    const timer=window.setInterval(check,15000);
    window.addEventListener("focus",check);
    return ()=>{
      pending.abort(); clearInterval(timer); window.removeEventListener("focus",check);
    };
  },[busy,filter,fromApi,proposals.length,stale]);

  async function scan(files: File[]) {
    if (!snapshot || !session.active() || controller.current || !files.length) return;
    if (files.length>32) { setAlert("一度に指定できる画像は32枚までです。"); return; }
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setProgress(""); setAlert(""); setProposals([]); setManual({}); setStale(false);
    try {
      const current=await fromApi(operation.signal), available=await localRefs();
      if (operation.signal.aborted) return;
      const templates=digitTemplates(session);
      const results: MatchProposal[]=[];
      for (const [index,file] of files.entries()) {
        if (operation.signal.aborted || !session.active()) return;
        const image=await scanMatchFile(file,index,templates);
        results.push(proposeMatch(image,current,filter,available));
        setProgress(`${index+1}/${files.length} 枚`);
      }
      analyzed.current=bracketFingerprint(current,filter);
      const latest=await fromApi(operation.signal).catch(()=>null);
      if (operation.signal.aborted || !session.active()) return;
      setStale(!latest || bracketFingerprint(latest,filter)!==analyzed.current);
      setSnapshot(latest ?? current);
      setProposals(results);
    } catch (error) {
      if (!operation.signal.aborted) setAlert(error.message);
    } finally {
      if (controller.current===operation) { controller.current=null; setBusy(false); }
    }
  }

  async function refresh() {
    if (controller.current) return;
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setAlert("");
    try {
      const current=await fromApi(operation.signal);
      if (operation.signal.aborted) return;
      if (analyzed.current && bracketFingerprint(current,filter)!==analyzed.current) setStale(true);
      setSnapshot(current);
      await localRefs();
    } catch (error) {
      if (!operation.signal.aborted) {
        setStale(true);
        setAlert(error.message);
      }
    } finally {
      if (controller.current===operation) { controller.current=null; setBusy(false); }
    }
  }

  function changeFilter(value: MatchFilter) {
    analyzed.current="";
    setFilter(value); setProposals([]); setManual({}); setStale(false); setProgress(""); setAlert(""); setSelectedMatch("");
  }

  async function bind() {
    if (controller.current || !selectedRef || !selectedMatch) return;
    if (!window.confirm("参照画像の戦力値が、この対戦段階・試合で使われた編成の値であることを確認しましたか？")) return;
    const operation=new AbortController();
    controller.current=operation;
    setBusy(true); setAlert("");
    try {
      const live=await fromApi(operation.signal);
      if (live.published) throw new Error("公開済み大会です。");
      const node=scopedNodes(live,filter).find(item=>item.key===selectedMatch);
      const saved=node && await attachReviewedDeckEvidence(session,tournamentId,selectedRef,node,true);
      if (operation.signal.aborted) return;
      setAlert(saved ? "確認済みの戦力参照を追加しました。画像を再解析してください。"
        : "選手・編成版・対戦カード・読み取った戦力を確認できないか、参照が登録済みです。");
      setStale(proposals.length>0); await localRefs();
    } catch {
      if (!operation.signal.aborted) setAlert("照合参照を追加できませんでした。");
    } finally {
      if (controller.current===operation) { controller.current=null; setBusy(false); }
    }
  }

  async function remove() {
    if (controller.current || !window.confirm("この大会の端末内照合参照をすべて削除しますか？")) return;
    try {
      await deleteMatchReferences(session,tournamentId);
      setRefs([]); setStale(proposals.length>0); setSelectedRef("");
    } catch { setStorageError(true); }
  }

  if (expired || !session.active()) return <p role="alert" className="p-6">ログイン情報が変わりました。</p>;
  const nodes=snapshot ? scopedNodes(snapshot,filter) : [];
  const stages=[...new Set(snapshot?.nodes.map(node=>node.stage) ?? [])].sort((a,b)=>b-a);
  const roster=new Map(snapshot?.roster.map(player=>[player.id,player.label]) ?? []);
  const batch=snapshot ? reviewBatch(proposals,snapshot,filter,manual,stale) : null;
  const nodeLabel=(key:string)=>nodes.find(node=>node.key===key)?.players.map(id=>id ? roster.get(id) || String(id) : "未確定").join(" 対 ") ?? key;
  const ready=nodes.filter(node=>node.players.every(id=>id!==null) && node.players[0]!==node.players[1]);
  return <main className="mx-auto max-w-5xl space-y-5 p-4 pb-16 md:p-8">
    <Link href={`/tournament/${tournamentId}`} className="text-info-bright underline">大会に戻る</Link>
    <header className="space-y-1">
      <h1 className="text-2xl font-bold">対戦結果の一括割り当て</h1>
      <p className="text-muted">検証用。対戦カード候補を表示します。結果は保存されません。</p>
    </header>
    {alert && <p role="status" className="rounded-md border border-line bg-surface-raised p-3">{alert}</p>}
    {storageError && <p role="alert" className="text-warning-emphasis">端末の照合参照を利用できません。対戦カードを手動で指定できます。</p>}
    {snapshot && <section aria-label="照合範囲" className="space-y-3 rounded-lg border border-line bg-surface-raised p-4">
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2">対戦段階<select className="theme-field rounded p-2" disabled={busy} value={filter.stage} onChange={event=>changeFilter({stage:Number(event.target.value) as MatchStage,group:null})}>
          {stages.map(stage=><option key={stage} value={stage}>{stageLabel(stage)}</option>)}
        </select></label>
        {filter.stage>=16 && <label className="flex items-center gap-2">GROUP<select className="theme-field rounded p-2" disabled={busy} value={filter.group ?? ""} onChange={event=>changeFilter({...filter,group:Number(event.target.value)||null})}>
          <option value="">全GROUP</option>{[1,2,3,4,5,6,7,8].map(group=><option key={group}>{group}</option>)}
        </select></label>}
        <button className={control} disabled={busy} type="button" onClick={()=>void refresh()}>大会状態を再確認</button>
      </div>
      <p className="text-sm text-muted">{nodes.length}カード · 確定済み対戦相手 {ready.length}カード · 端末内参照 {refs.length}件</p>
      <label className="block">対戦結果画像（最大32枚） <input className="block max-w-full" aria-label="対戦結果画像" type="file" multiple accept={MATCH_IMAGE_TYPES} disabled={busy}
        onChange={event=>{const files=Array.from(event.target.files ?? []);event.target.value="";void scan(files);}} /></label>
      {progress && <p role="status">{progress}</p>}
    </section>}
    {batch && batch.rows.length>0 && <section aria-label="割り当て結果" className="space-y-3">
      <h2 className="font-bold">割り当て結果</h2>
      {batch.rows.map(row=><article key={row.index} className="space-y-1 rounded-lg border border-line bg-surface-raised p-3">
        <p className="font-semibold">画像 {row.index+1} · {row.status==="candidate" ? "自動割り当て候補" : row.status==="manual" ? "手動指定" : "要確認"}</p>
        {row.nodeKey && <p>{nodeLabel(row.nodeKey)}</p>}
        {row.issues.length>0 && <p className="text-sm text-warning-emphasis">{row.issues.map(issue=>issueText[issue]).join("。")}</p>}
        {!!row.candidates.length && <p className="text-sm text-muted">候補 {row.candidates.slice(0,2).map(candidate=>`${roster.get(candidate.playerId)||candidate.playerId} (${candidate.score.toFixed(3)})`).join("、")}{row.gap!==null && ` · 候補差 ${row.gap.toFixed(3)}`}</p>}
        {row.roundEvidence && <p className="text-sm text-muted">画像上の勝者 {row.roundEvidence.overall==="left" ? "左" : "右"} · ROUND {row.roundEvidence.rows.map(side=>side==="left" ? "左" : "右").join(" / ")}</p>}
        {row.roundEvidence && !stale && <label className="block text-sm">対戦カードを手動指定
          <select className="theme-field ml-2 max-w-full rounded p-1" value={manual[row.index] ?? ""} onChange={event=>setManual({...manual,[row.index]:event.target.value})}>
            <option value="">指定なし</option>
            {ready.map(node=><option key={node.key} value={node.key}>{nodeLabel(node.key)}{node.status==="complete" ? "（登録済み）" : ""}</option>)}
          </select>
        </label>}
      </article>)}
      {!!batch.missing.length && <p className="text-sm text-muted">対象画像が割り当てられていないカード {batch.missing.length}件</p>}
    </section>}
    {snapshot && <section aria-label="端末内の参照" className="space-y-3 rounded-lg border border-line p-4">
      <h2 className="font-bold">端末内の参照</h2>
      <p className="text-sm text-muted">有効期限は取得から30日。保存済み編成の参照は、対象試合との対応を確認すると戦力照合に使えます。</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="編成の照合参照" className="theme-field rounded p-2" value={selectedRef} onChange={event=>setSelectedRef(event.target.value)} disabled={busy}>
          <option value="">保存済みの編成参照を選択</option>
          {refs.filter(item=>!item.source.evidence && item.features.power.quality==="ok").map(item=><option key={item.id} value={item.id}>{roster.get(item.playerId) || item.playerId} · {item.features.power.digits} · 期限 {new Date(item.expiresAt).toLocaleDateString("ja-JP")}</option>)}
        </select>
        <select aria-label="参照の対象試合" className="theme-field rounded p-2" value={selectedMatch} onChange={event=>setSelectedMatch(event.target.value)} disabled={busy}>
          <option value="">対象試合を選択</option>{ready.map(node=><option key={node.key} value={node.key}>{nodeLabel(node.key)}</option>)}
        </select>
        <button className={control} type="button" disabled={busy || snapshot.published || !selectedRef || !selectedMatch} onClick={()=>void bind()}>試合との対応を確認</button>
        <button className={control} type="button" disabled={busy || !refs.length} onClick={()=>void remove()}>大会の端末内参照を削除</button>
      </div>
      <Calibration session={session} busy={busy} />
    </section>}
  </main>;
}

function Calibration({session,busy}: {session:ReferenceSession;busy:boolean}) {
  const [digits,setDigits]=useState("");
  const [templates,setTemplates]=useState<DigitTemplate[]>(()=>[...digitTemplates(session)]);
  const [message,setMessage]=useState("");
  const [reading,setReading]=useState(false);
  async function add(file: File) {
    if (reading) return;
    setReading(true); setMessage("");
    try {
      const added=await trainingGlyphs(file,digits);
      if (!session.active()) return;
      const next=[...templates,...added];
      if (next.length>280) {setMessage("数字サンプルは40枚までです。");return;}
      const count=new Set(next.map(sample=>sample.digit)).size;
      if (count===10) setDigitTemplates(session,next);
      setTemplates(next); setDigits("");
      setMessage(count===10 ? "数字認識を使えるようになりました。" : `登録済みの数字 ${count}/10 種類`);
    } catch { setMessage("入力した戦力値と画像の数字帯を確認してください。"); }
    finally { setReading(false); }
  }
  return <details className="space-y-2">
    <summary className="cursor-pointer">数字テンプレートのローカル校正</summary>
    <p className="text-sm text-muted">画像に表示された7桁を入力してから、その画像を選びます。数字0～9がそろうと認識に使えます。</p>
    <label>確認済みの戦力値 <input className="theme-field ml-2 rounded p-1" aria-label="確認済みの戦力値" inputMode="numeric" maxLength={7} value={digits} onChange={event=>setDigits(event.target.value)} /></label>
    <label className="block">校正用画像 <input aria-label="校正用画像" type="file" accept={MATCH_IMAGE_TYPES} disabled={busy || reading || !/^\d{7}$/.test(digits)}
      onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file) void add(file);}} /></label>
    {message && <p role="status" className="text-sm">{message}</p>}
  </details>;
}
