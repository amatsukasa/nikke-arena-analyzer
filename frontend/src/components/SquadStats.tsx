"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { localizedTournamentResult } from "@/lib/tournamentResult";
import { readBrowserStorage } from "@/lib/browserStorage";
import { EMPTY_SLOT } from "@/lib/squadBuilder";

type Card = {canonical_id:string;win_rate:number|null;win_count:number;total_matches:number;adoption_rate:number;composition_best_result?:string};

export default function SquadStats({ ids, tournaments, privateId }: {
  ids:number[]; tournaments:number[]; privateId?:number;
}) {
  const { t } = useI18n();
  const key = [...ids].sort((a,b)=>a-b).join(",");
  const scope = tournaments.join(",");
  const query = privateId + "/" + scope + "/" + key;
  const valid = !!(privateId || scope) && !ids.includes(EMPTY_SLOT) && new Set(ids).size === 5;
  const [reply, setReply] = useState<{query:string; card?:Card; error?:boolean}>();
  useEffect(()=>{
    if (!valid) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async ()=>{
      try {
        const token = readBrowserStorage("token");
        const url = privateId ? "/api/tournaments/" + privateId + "/dashboard/teams?registration_phase=all&character_ids=" + key
          : "/api/dashboard/cross-tournament/teams";
        const res = await fetch(url,{
          signal:controller.signal,method:privateId?"GET":"POST",
          headers:{"Content-Type":"application/json",...(privateId && token ? {Authorization:"Bearer "+token}:{})},
          body:privateId?undefined:JSON.stringify({registration_phase:"all",tournament_ids:scope.split(",").map(Number),character_ids:key.split(",").map(Number),limit:1})
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        const card = data.teams.find((row:Card)=>row.canonical_id===key);
        if(!controller.signal.aborted) setReply({query,card});
      } catch { if (!controller.signal.aborted) setReply({query,error:true}); }
    },350);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[valid,scope,key,privateId,query]);
  if(!valid) return null;
  if(reply?.query!==query) return <span>{t("common.loading")}</span>;
  if(reply.error) return <span>{t("common.error")}</span>;
  const c=reply.card;
  if(!c) return <span>{t("stats.noMatchRecords")}</span>;
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
    <span>{t("stats.winRate")} <b className="text-success-bright">{c.win_rate==null?"—":c.win_rate+"%"}</b> {t("stats.winsLosses",{wins:c.win_count,losses:c.total_matches-c.win_count})}</span>
    <span>{t("stats.adoptionRate")} <b className="text-info-bright">{c.adoption_rate}%</b></span>
    {c.composition_best_result && <span>{t("championArena.bestResult")} <b className="text-warning">{localizedTournamentResult(c.composition_best_result,t)}</b></span>}
  </div>;
}
