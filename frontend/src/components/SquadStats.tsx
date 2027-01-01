"use client";

import { useI18n } from "@/i18n/I18nProvider";
import { localizedTournamentResult } from "@/lib/tournamentResult";
import type { Metric } from "@/lib/squadAuto";

export function MetricLine({metric:c}:{metric?:Metric}){
  const {t}=useI18n();
  if(!c)return <span>{t("stats.noMatchRecords")}</span>;
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
    <span>{t("stats.winRate")} <b className="text-success-bright">{c.total_matches?Math.round(c.win_count*1000/c.total_matches)/10+"%":"—"}</b> {t("stats.winsLosses",{wins:c.win_count,losses:c.total_matches-c.win_count})}</span>
    <span>{t("stats.adoptionRate")} <b className="text-info-bright">{c.adoption_rate}%</b></span>
    {c.composition_best_result && <span>{t("championArena.bestResult")} <b className="text-warning">{localizedTournamentResult(c.composition_best_result,t)}</b></span>}
  </div>;
}
