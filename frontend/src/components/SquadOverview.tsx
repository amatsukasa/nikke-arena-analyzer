"use client";

import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, ImageDown, Share2, X } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
export { MetricLine } from "./SquadStats";
import { EMPTY_SLOT, type Squad } from "@/lib/squadBuilder";
import { compositionKey, fullBoard, squadPath, type Metric, type Metrics } from "@/lib/squadAuto";
import { downloadSquad, type Unit } from "@/lib/squadImage";
import { readBrowserStorage } from "@/lib/browserStorage";
import { postIntent } from "@/lib/teamShare";
import { action, compact, field } from "./SquadLibrary";

type Results = { scope:string; metrics:Metrics; adoption?:Record<number,number>; error?:boolean };
export function useBuilderStats(tournaments:number[],privateId?:number):Results|null {
  const ids=tournaments.join(",");
  const scope=privateId?"private-"+privateId:ids;
  const [reply,setReply]=useState<Results>();
  useEffect(()=>{
    if(!scope)return;
    const controller=new AbortController();
    async function load(){
      try {
        const token=privateId?readBrowserStorage("token"):null;
        const url=privateId?"/api/tournaments/"+privateId+"/dashboard/teams?registration_phase=all&squad_stats=true"
          :"/api/dashboard/cross-tournament/teams";
        const res=await fetch(url,{
          method:privateId?"GET":"POST", signal:controller.signal,cache:"no-store",
          headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
          body:privateId?undefined:JSON.stringify({tournament_ids:ids.split(",").map(Number),registration_phase:"all",squad_stats:true})
        });
        if(!res.ok)throw new Error();
        const {squad_stats:cards,character_adoption:adoption}=await res.json() as {squad_stats:Metric[];character_adoption?:Record<number,number>};
        const metrics=Object.fromEntries(cards.map(c=>[c.canonical_id,c]));
        if(!controller.signal.aborted)setReply({scope,metrics,adoption});
      }catch{if(!controller.signal.aborted)setReply({scope,metrics:{},error:true})}
    }
    void load();
    return ()=>controller.abort();
  },[scope,ids,privateId]);
  return !scope?{scope,metrics:{},error:true}:reply?.scope===scope?reply:null;
}

export type ScopeInfo={stats:Results|null;season:string;privateId?:number};
export function SquadActions({squad,catalog,info}:{squad:Squad;catalog:Map<number,Unit>;info:ScopeInfo}){
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const ready=fullBoard(squad.rows);
  const shareable=ready&&!info.privateId;
  const url=open&&shareable?location.origin+squadPath(squad.rows):"";
  const canDownload=squad.rows.flat().some(id=>id!==EMPTY_SLOT);
  async function image(){
    setBusy(true);setFeedback("");
    try{await downloadSquad(squad,catalog,info.season,squad.rows.map(row=>info.stats?.metrics[compositionKey(row)]))}
    catch{setFeedback(t("common.error"))}finally{setBusy(false)}
  }
  const download=<button type="button" disabled={busy||!canDownload||!info.stats} onClick={image} className={action}><ImageDown size={16}/>{t(busy?"common.loading":"share.download")}</button>;
  return <>
    {download}
    {shareable&&<Dialog.Root open={open} onOpenChange={v=>{setOpen(v);setFeedback("")}}>
      <Dialog.Trigger className="control-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-on-action hover:bg-blue-600"><Share2 size={17}/>{t("auto.share")}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-scrim/70 backdrop-blur-sm"/>
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] grid max-h-[90dvh] w-[min(30rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-2xl bg-dialog p-5 text-content shadow-2xl">
          <div className="flex items-center justify-between gap-3"><Dialog.Title className="font-bold">{t("auto.share")}</Dialog.Title>
            <Dialog.Close className={compact} aria-label={t("common.close")}><X size={18}/></Dialog.Close></div>
          <Dialog.Description className="text-sm text-subtle">{t("auto.privacy")}</Dialog.Description>
          {url&&["localhost","127.0.0.1","[::1]"].includes(location.hostname)&&<p className="text-sm text-warning">{t("share.local")}</p>}
          <input className={field+" w-full"} readOnly aria-label="URL" value={url} onFocus={e=>e.target.select()}/>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={action} onClick={async()=>{
              try{await navigator.clipboard.writeText(url);setFeedback(t("share.copied"))}catch{setFeedback(t("auto.copyHelp"))}
            }}><Copy size={16}/>{t("share.copy")}</button>
            {download}
            <a className={action} href={postIntent(url,t("auto.post")+" #NIKKE #にけあり")} target="_blank" rel="noopener noreferrer">{t("share.x")}</a>
          </div>
          {feedback&&<p role="status" className="flex items-center gap-2 text-sm">{feedback===t("share.copied")&&<Check size={15}/>}{feedback}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
    {!open&&feedback&&<span role="alert" className="text-sm text-danger">{feedback}</span>}
  </>;
}
