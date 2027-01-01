"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { teamMatchupPerspective } from "@/lib/teamMatchupPerspective";
import { detailsKey, type Lineup } from "@/lib/teamBookmarks";
import type { RegistrationScope } from "@/lib/tournaments";
import TeamDisplay from "./TeamDisplay";
import { BookmarkStar } from "./TeamBookmarks";
import { ShareButton } from "./TeamShare";
import TeamMatchupHistory from "./TeamMatchupHistory";
import TeamPositionAnalysis from "./TeamPositionAnalysis";
import { CompositionBestResult, TeamRegistrationUsage, TeamStageFilter, TeamUsageCounts } from "./TeamStatisticsMeaning";

type Props = {
  savedLineup?: Lineup | null;
  tournamentId?: number;
  tournamentIds?: number[];
  playServer?: string;
  championshipId?: number;
  phase: string;
  canonicalId: string;
  onPhaseChange: (phase: string) => void;
  onTeamChange: (canonicalId: string) => void;
  allCharacters: any[];
  onSelectCharacter: (id: number) => void;
  registrationScopeByTournamentId: Record<number, RegistrationScope | undefined>;
  formal: boolean;
  legacyOnly?: boolean;
};

export default function CompositionDetails({
  tournamentId, tournamentIds, playServer, championshipId, phase, canonicalId, onPhaseChange,
  onTeamChange, allCharacters, onSelectCharacter, registrationScopeByTournamentId, formal, legacyOnly = false, savedLineup,
}: Props) {
  const { t } = useI18n();
  const [response, setResponse] = useState<{ key: string; scope: string; data?: any; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [positionOpen, setPositionOpen] = useState(true);
  const scopeIds = tournamentIds?.join(",") ?? "";
  const selected = canonicalId.replaceAll("-", ",");
  const scopes = Object.values(registrationScopeByTournamentId);
  const eightOnly = scopes.length > 0 && scopes.every(scope => scope === "champion_8");
  const stages = eightOnly ? ["championship", "final"] : ["league", "championship", "final"];
  const normalizedPhase = phase === "initial" ? (eightOnly ? "championship" : "league")
    : phase === "best8" ? "championship" : phase;
  const stage = legacyOnly ? "legacy" : formal && stages.includes(normalizedPhase) ? normalizedPhase : "all";
  const query = new URLSearchParams({ registration_phase: stage, detail_team: selected }).toString();
  const scopeKey = JSON.stringify([tournamentId, scopeIds, playServer, championshipId]);
  const requestKey = JSON.stringify([scopeKey, query, attempt]);

  useEffect(() => {
    if (!tournamentId && !scopeIds) return;
    const controller = new AbortController();
    const scope = { tournament_ids: scopeIds.split(",").map(Number), play_server: playServer,
      championship_id: championshipId, registration_phase: stage, detail_team: selected };
    const url = tournamentId ? `/api/tournaments/${tournamentId}/dashboard/teams?${query}`
      : "/api/dashboard/cross-tournament/teams";
    const options = tournamentId ? {} : { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(scope) };
    fetch(url, { ...options, cache: "no-store", signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      }).then(data => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, scope: scopeKey, data });
      }).catch(() => {
        if (!controller.signal.aborted) setResponse({ key: requestKey, scope: scopeKey, failed: true });
      });
    return () => controller.abort();
  }, [tournamentId, scopeIds, playServer, championshipId, stage, selected, query, requestKey, scopeKey]);

  // Keep the selectors available while another phase or composition loads.
  const result = response?.key === requestKey ? response : undefined;
  const data = result?.data;
  const choices: { canonical_id: string; character_ids: number[] }[] = response?.scope === scopeKey ? response.data?.choices ?? [] : [];
  const characterNames = new Map(allCharacters.map(char => [char.id, char.name]));
  const selectedKey = data?.canonical_id ?? selected;
  const label = (ids: number[]) => ids.map(id => id === 9999 ? t("character.emptySlot") : characterNames.get(id) ?? String(id)).join(" / ");
  const team = data?.team;
  const fromBookmarks = savedLineup && detailsKey(savedLineup) === selectedKey;
  const displayedIds = fromBookmarks ? [...savedLineup] : team?.character_ids;
  useEffect(() => {
    const target = window.location.hash;
    if (team && (target === "#detail-attack" || target === "#detail-defense")) {
      document.getElementById(target.slice(1))?.scrollIntoView({ block: "nearest" });
    }
  }, [team]);
  const defenseWins = team ? team.win_count - team.attack_wins : 0;
  const defenseRounds = team ? team.total_matches - team.attack_matches : 0;
  const perspective = teamMatchupPerspective(data?.matchups ?? [], selectedKey, value => String(value ?? ""));
  const winRate = (rate: number | null) => rate == null ? t("stats.noMatchRecords") : `${rate}%`;
  const sideRate = (wins: number, rounds: number) => winRate(rounds ? Math.round(wins / rounds * 1000) / 10 : null);

  return <div className="space-y-6">
    <div className="flex flex-wrap gap-3 rounded-xl bg-purple-500/10 p-4 ring-1 ring-purple-500/20">
      <select aria-label={t("stats.selectTeam")} className="min-w-0 flex-1 rounded-lg border border-control-line bg-surface p-2 text-field-ink"
        value={selectedKey} onChange={event => onTeamChange(event.target.value)}>
        {!choices.some(row => row.canonical_id === selectedKey) && <option value={selectedKey}>
          {selectedKey ? label(selectedKey.split(",").map(Number)) : t("stats.selectTeam")}
        </option>}
        {choices.map(row => <option key={row.canonical_id} value={row.canonical_id}>{label(row.character_ids)}</option>)}
      </select>
      <TeamStageFilter stage={stage} onStageChange={onPhaseChange} formal={formal} stages={stages}/>
    </div>
    {!result && (tournamentId || scopeIds) ? <p role="status">{t("common.loading")}</p> : null}
    {result?.failed && <div role="alert">
      {t("error.matchHistory")}
      <button type="button" className="ml-3 underline" onClick={() => setAttempt(value => value + 1)}>{t("action.retry")}</button>
    </div>}
    {fromBookmarks && <div className="space-y-2 text-sm text-subtle">
      <p>{t("bookmarks.scope")}</p>
      {!team && <div className="flex flex-wrap items-start gap-1 sm:gap-2">
        <TeamDisplay charIds={displayedIds} allCharacters={allCharacters}/>
        <BookmarkStar ids={displayedIds} characters={allCharacters}/>
      </div>}
    </div>}
    {data && !team && <p className="text-subtle">{t("stats.teamDataEmpty")}</p>}
    {team && <>
      <div className="flex flex-wrap items-center gap-6 rounded-xl bg-surface-raised/50 p-3 ring-1 ring-tint/10 sm:p-4">
        <div className="grow">
          <div className="flex flex-wrap items-start gap-1 sm:gap-2">
            <TeamDisplay charIds={displayedIds} allCharacters={allCharacters} onCharacterClick={onSelectCharacter}/>
            <BookmarkStar ids={displayedIds} characters={allCharacters}/>
            {!tournamentId && tournamentIds && <ShareButton slots={displayedIds} tournaments={tournamentIds} phase={stage}/>}
          </div>
          <TeamRegistrationUsage team={team}/>
          <p className="mt-2 text-sm text-muted"><TeamUsageCounts team={team}/></p>
        </div>
        <CompositionBestResult team={team}/>
        <div className="text-right">
          <p className="text-sm text-subtle">{t("stats.overallWinRate")}</p>
          <p className="text-3xl font-black text-success-bright">{winRate(team.win_rate)}</p>
          <p className="text-sm text-subtle">{t("stats.winsLosses", { wins: team.win_count, losses: team.total_matches - team.win_count })}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div id="detail-attack" className="flex flex-col items-center justify-center rounded-2xl bg-blue-500/10 p-6 text-center ring-1 ring-blue-500/20 target:ring-2">
          <p className="mb-2 text-sm text-info">{t("stats.attackWinRate")}</p>
          <p className="text-4xl font-black text-info">{sideRate(team.attack_wins, team.attack_matches)}</p>
          <p className="mt-2 text-sm text-info-bright">
            {t("stats.winsLosses", { wins: team.attack_wins, losses: team.attack_matches - team.attack_wins })}
          </p>
        </div>
        <div id="detail-defense" className="flex flex-col items-center justify-center rounded-2xl bg-red-500/10 p-6 text-center ring-1 ring-red-500/20 target:ring-2">
          <p className="mb-2 text-sm text-danger">{t("stats.defenseWinRate")}</p>
          <p className="text-4xl font-black text-danger">
            {sideRate(defenseWins, defenseRounds)}
          </p>
          <p className="mt-2 text-sm text-danger-bright">
            {t("stats.winsLosses", { wins: defenseWins, losses: defenseRounds - defenseWins })}
          </p>
        </div>
      </div>
      <TeamPositionAnalysis positionStats={team.position_stats} open={positionOpen} onToggle={() => setPositionOpen(value => !value)}/>
    </>}
    {perspective.details.length > 0 && <TeamMatchupHistory key={`${selectedKey}:${stage}`}
      groupByOpponent matchupDetails={perspective.details} allCharacters={allCharacters}
      onSelectCharacter={onSelectCharacter} onSelectOpponent={onTeamChange}
      registrationScopeByTournamentId={registrationScopeByTournamentId}/>}
  </div>;
}
