"use client";

import { useMemo, useState } from "react";
import TeamDisplay from "./TeamDisplay";
import { BookmarkStar } from "./TeamBookmarks";
import { formatMatchStageForDisplay, localizedMatchStage, sortUniqueMatchStageDisplays } from "@/lib/matchStageDisplay";
import { groupOpponentMatchups, matchupSideResults, type MatchupResult } from "@/lib/teamMatchupPerspective";
import type { RegistrationScope } from "@/lib/tournaments";
import { tournamentResultClass } from "@/lib/tournamentResult";
import { useI18n } from "@/i18n/I18nProvider";
import { RegistrationPhaseLabel } from "./TeamStatisticsMeaning";

type MatchupFilterResult = "ALL" | "WIN" | "LOSE";
type MatchupFilterSide = "ALL" | "ATTACK" | "DEFENSE";

type Props = {
  matchupDetails: any[];
  allCharacters: any[];
  onSelectCharacter: (characterId: number) => void;
  onSelectOpponent: (canonicalId: string, team?: any) => void;
  registrationScope?: RegistrationScope | null;
  registrationScopeByTournamentId?: Record<number, RegistrationScope | undefined>;
  groupByOpponent?: boolean;
};

export function MatchStageBadge({ stage }: { stage?: string | null }) {
  const { t } = useI18n();
  const label = stage || "不明";
  const colorClass = label === "FINAL"
    ? "bg-amber-400/20 text-warning-bright ring-amber-400/50"
    : tournamentResultClass(label);
  return (
    <div className={`self-start rounded px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ring-1 ${colorClass}`}>
      {localizedMatchStage(label, t)}
    </div>
  );
}

export default function TeamMatchupHistory({
  matchupDetails,
  allCharacters,
  onSelectCharacter,
  onSelectOpponent,
  registrationScope,
  registrationScopeByTournamentId,
  groupByOpponent = false,
}: Props) {
  const { t } = useI18n();
  const [resultFilter, setResultFilter] = useState<MatchupFilterResult>("ALL");
  const [sideFilter, setSideFilter] = useState<MatchupFilterSide>("ALL");
  const [stageFilter, setStageFilter] = useState("ALL");

  const displayMatchups = useMemo(
    () => matchupDetails.map((match) => ({
      ...match,
      displayStage: formatMatchStageForDisplay({
        registrationScope: registrationScope
          ?? registrationScopeByTournamentId?.[Number(match.tournament_id)],
        rawStage: match.stage,
        bracketStage: match.bracket_stage,
        bracketSlot: match.bracket_slot,
      }),
    })),
    [matchupDetails, registrationScope, registrationScopeByTournamentId],
  );

  const availableStages = useMemo(
    () => sortUniqueMatchStageDisplays(displayMatchups.map((match) => match.displayStage)),
    [displayMatchups],
  );

  const stageMatchups = displayMatchups.filter((match) =>
    stageFilter === "ALL" || (match.displayStage || "不明") === stageFilter,
  );
  const filteredMatchups = stageMatchups.filter((match) => {
    if (resultFilter === "WIN" && !match.isWin) return false;
    if (resultFilter === "LOSE" && match.isWin) return false;
    if (sideFilter === "ATTACK" && !match.isAttacker) return false;
    if (sideFilter === "DEFENSE" && match.isAttacker) return false;
    return true;
  });
  const opponentGroups = groupByOpponent ? groupOpponentMatchups(stageMatchups, filteredMatchups) : null;

  const resultBadge = (result: MatchupResult, emphasized: boolean, sideLabel: string) => (
    <span
      aria-label={t('match.resultAria', { side: sideLabel, result: result === 'WIN' ? t('match.win') : t('match.loss'), target: emphasized ? t('match.targetSuffix') : '' })}
      className={`shrink-0 rounded-md tracking-wider ring-1 ${
        emphasized
          ? "px-1 py-2 text-center text-sm font-black xl:min-w-16 xl:px-3 xl:text-lg"
          : "px-1 py-1 text-[10px] font-bold xl:px-2 xl:text-xs"
      } ${
        result === "WIN"
          ? "bg-emerald-500/20 text-success-bright ring-emerald-500/40"
          : "bg-red-500/15 text-danger-bright ring-red-500/30"
      }`}>
      {result}
    </span>
  );

  const renderRounds = (rounds: typeof filteredMatchups) => (
        <div className="space-y-2">
          {rounds.map((match, index) => {
            const sideResults = matchupSideResults(match);
            return (
              <div
                key={match.participationKey || `${match.tournamentName ?? ""}-${match.stage ?? ""}-${index}`}
                onClick={() => onSelectOpponent(match.opponentCanonical, {
                  character_ids: match.opponent,
                  canonical_id: match.opponentCanonical,
                })}
                className="cursor-pointer space-y-2 rounded-xl bg-surface-raised/30 p-1 ring-1 ring-tint/5 transition-colors hover:bg-surface-hover/50 sm:p-4"
              >
                <div className="flex min-w-0 items-center space-x-2 text-xs">
                  <span className="shrink-0 whitespace-nowrap rounded bg-indigo-500/10 px-2 py-0.5 font-bold text-navigation ring-1 ring-indigo-500/20">
                    {match.tournamentName || t('common.unknown')}
                  </span>
                  <span className="min-w-0 truncate text-subtle">
                    {match.attackerName} <span className="text-subtle">vs</span> {match.defenderName}
                  </span>
                </div>
                {match.registration_phase && <div className="text-xs text-info-bright"><RegistrationPhaseLabel phase={match.registration_phase}/></div>}

              <div className="flex min-w-0 flex-col gap-4 xl:flex-row xl:items-center">
                <MatchStageBadge stage={match.displayStage} />

                <div className="grid min-w-0 flex-1 grid-cols-[2.5rem_auto] items-center justify-center gap-x-1 gap-y-3 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:justify-stretch xl:gap-3">
                  <div className="contents xl:col-start-1 xl:row-start-1 xl:flex xl:min-w-0 xl:items-center xl:justify-center xl:gap-2">
                    <div className="col-start-1 row-start-1 justify-self-center xl:block">
                      {resultBadge(sideResults.attacker, match.isAttacker, t('match.attack'))}
                    </div>
                    <div data-matchup-side="attacker" className={`col-start-2 row-start-1 w-fit max-w-full min-w-0 justify-self-center rounded-xl p-1 sm:p-2 xl:col-start-auto xl:row-start-auto xl:justify-self-auto ${match.isAttacker ? "bg-purple-500/10 ring-2 ring-purple-400/60" : "ring-1 ring-tint/5"}`}>
                      <div className="mb-2 flex items-center justify-center gap-2">
                        <span className="rounded bg-blue-500/20 px-2 py-0.5 text-[10px] font-bold text-info">{t('match.attack')}</span>
                        <BookmarkStar ids={match.attackerTeam} characters={allCharacters}/>
                        {match.isAttacker && <span className="rounded bg-purple-500/20 px-2 py-0.5 text-[10px] font-black text-analysis-emphasis ring-1 ring-purple-400/40">{t('match.target')}</span>}
                      </div>
                      <div data-matchup-characters="attacker" className="flex min-w-0 justify-center [&>div]:justify-center">
                        <TeamDisplay charIds={match.attackerTeam} allCharacters={allCharacters}
                          collectionLevels={match.attackerCollections} onCharacterClick={onSelectCharacter}/>
                      </div>
                    </div>
                  </div>
                  <div className="col-start-2 row-start-2 shrink-0 text-center text-sm font-black text-subtle xl:col-start-2 xl:row-start-1">VS</div>
                  <div className="contents xl:col-start-3 xl:row-start-1 xl:flex xl:min-w-0 xl:items-center xl:justify-center xl:gap-2">
                    <div data-matchup-side="defender" className={`col-start-2 row-start-3 w-fit max-w-full min-w-0 justify-self-center rounded-xl p-1 sm:p-2 xl:col-start-auto xl:row-start-auto xl:justify-self-auto ${!match.isAttacker ? "bg-purple-500/10 ring-2 ring-purple-400/60" : "ring-1 ring-tint/5"}`}>
                      <div className="mb-2 flex items-center justify-center gap-2">
                        <span className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-danger">{t('match.defense')}</span>
                        <BookmarkStar ids={match.defenderTeam} characters={allCharacters}/>
                        {!match.isAttacker && <span className="rounded bg-purple-500/20 px-2 py-0.5 text-[10px] font-black text-analysis-emphasis ring-1 ring-purple-400/40">{t('match.target')}</span>}
                      </div>
                      <div data-matchup-characters="defender" className="flex min-w-0 justify-center [&>div]:justify-center">
                        <TeamDisplay charIds={match.defenderTeam} allCharacters={allCharacters}
                          collectionLevels={match.defenderCollections} onCharacterClick={onSelectCharacter}/>
                      </div>
                    </div>
                    <div className="col-start-1 row-start-3 shrink-0 justify-self-center xl:block">
                      {resultBadge(sideResults.defender, !match.isAttacker, t('match.defense'))}
                    </div>
                  </div>
                </div>
              </div>
              </div>
            );
          })}
        </div>
  );

  return (
    <div className="mt-8 space-y-4">
      <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <h3 className="font-bold text-heading">{t('match.history')}</h3>
        <div className="flex flex-wrap gap-2">
          <select
            className="rounded-lg border border-control-line bg-surface px-3 py-1.5 text-xs text-muted control-focus"
            value={resultFilter}
            onChange={(event) => setResultFilter(event.target.value as MatchupFilterResult)}
          >
            <option value="ALL">{t('match.result')}：{t('common.all')}</option>
            <option value="WIN">{t('match.win')}</option>
            <option value="LOSE">{t('match.loss')}</option>
          </select>
          <select
            className="rounded-lg border border-control-line bg-surface px-3 py-1.5 text-xs text-muted control-focus"
            value={sideFilter}
            onChange={(event) => setSideFilter(event.target.value as MatchupFilterSide)}
          >
            <option value="ALL">{t('match.side')}：{t('common.all')}</option>
            <option value="ATTACK">{t('match.attack')}</option>
            <option value="DEFENSE">{t('match.defense')}</option>
          </select>
          <select
            className="rounded-lg border border-control-line bg-surface px-3 py-1.5 text-xs text-muted control-focus"
            value={stageFilter}
            onChange={(event) => setStageFilter(event.target.value)}
          >
            <option value="ALL">{t('match.round')}：{t('common.all')}</option>
            {availableStages.map((stage) => (
              <option key={stage} value={stage}>{localizedMatchStage(stage, t)}</option>
            ))}
          </select>
        </div>
      </div>

      {filteredMatchups.length > 0 ? (
        opponentGroups ? <div className="space-y-2">
          {Array.from(opponentGroups, ([key, { rows, wins, losses }]) => {
            const rate = Math.round(wins / (wins + losses) * 1000) / 10;
            return <section key={key} className="space-y-3 rounded-xl bg-surface-raised/50 p-2 ring-1 ring-tint/10 sm:p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2 sm:gap-3">
                  <span className="shrink-0 rounded-md bg-purple-500/20 px-2 py-1 text-xs font-black tracking-wider text-analysis-emphasis ring-1 ring-inset ring-purple-400/40 sm:px-3 sm:text-sm">VS</span>
                  <TeamDisplay charIds={rows[0].opponent} allCharacters={allCharacters}/>
                </div>
                <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap rounded-lg bg-surface-inset/60 px-2.5 py-1.5 text-base font-extrabold tabular-nums text-heading ring-1 ring-inset ring-tint/15 sm:px-3 sm:text-lg">
                  {t("stats.winsLosses", { wins, losses })}
                  <span className="text-subtle">·</span>
                  <span className="text-analysis-emphasis">{rate}%</span>
                </span>
              </div>
              {renderRounds(rows)}
            </section>;
          })}
        </div> : renderRounds(filteredMatchups)
      ) : (
        <div className="rounded-xl bg-surface-raised/30 p-8 text-center text-subtle ring-1 ring-tint/5">
          {t('common.noData')}
        </div>
      )}
    </div>
  );
}
