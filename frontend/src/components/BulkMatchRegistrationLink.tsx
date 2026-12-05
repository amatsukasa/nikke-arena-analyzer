"use client";

import type { MouseEventHandler } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { BULK_MATCH_ENABLED, type MatchStage } from "@/lib/bulkMatchTypes";

export default function BulkMatchRegistrationLink({ tournamentId, group, stage, onClick }: {
  tournamentId:number; group?:number; stage?:MatchStage; onClick?:MouseEventHandler<HTMLAnchorElement>;
}) {
  const { href,t }=useI18n();
  if (!BULK_MATCH_ENABLED) return null;
  const query=new URLSearchParams();
  if (group) query.set("group",String(group));
  if (stage) query.set("stage",String(stage));
  return <a className="bulk-deck-button control-focus" onClick={onClick}
    href={href(`/tournament/${tournamentId}/bulk-match-results`)+(query.size ? `?${query}` : "")}>
    {t("bulkMatch.title")}
  </a>;
}
