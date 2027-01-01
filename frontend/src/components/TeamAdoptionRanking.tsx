"use client";
import { CompositionBestResult, TeamRegistrationUsage } from "@/components/TeamStatisticsMeaning";

import TeamDisplay from "./TeamDisplay";
import { BookmarkStar } from "./TeamBookmarks";
import { adoptionDisplay } from "@/lib/adoptionRate";
import { useI18n } from "@/i18n/I18nProvider";

type Props = { title?:string; teams: any[]; totalRegisteredPlayers: number; registeredPlayersByPhase?: Record<string,number>; visibleCount: number; onShowMore: () => void; allCharacters: any[]; onTeamClick: (canonicalId: string, team: any) => void };

export default function TeamAdoptionRanking({ title, teams, totalRegisteredPlayers, registeredPlayersByPhase, visibleCount, onShowMore, allCharacters, onTeamClick }: Props) {
  const { t } = useI18n();
  return <section>
    <h2 className="mb-6 text-xl font-bold text-heading">{title ?? t('team.rankingTitle')}</h2>
    <div className="space-y-3">
      <div className="hidden grid-cols-12 gap-4 rounded-xl border border-tint/5 bg-surface/80 px-6 py-3 text-xs font-bold text-subtle md:grid">
        <div className="col-span-7">{t('stats.team')}</div><div className="col-span-3 text-center">{t('stats.adoptionRate')}</div><div className="col-span-2 text-right">{t('stats.winRate')}</div>
      </div>
      {teams.slice(0, visibleCount).map((team, index) => {
        const adoption = adoptionDisplay(team, registeredPlayersByPhase?.[team.registration_phase] ?? totalRegisteredPlayers);
        const ids = team.character_ids ?? team.characters?.map((character: { id: number }) => character.id) ?? [];
        return <div key={`${team.registration_phase}:${team.canonical_id ?? index}`} className="relative">
          <div className="absolute right-1 top-1 z-10"><BookmarkStar ids={ids} characters={allCharacters}/></div>
          <button type="button" onClick={() => onTeamClick(team.canonical_id, team)} className="grid w-full grid-cols-1 gap-4 rounded-xl bg-surface-raised/40 p-4 text-left ring-1 ring-tint/5 transition-colors hover:bg-surface-hover/50 md:grid-cols-12 md:items-center md:pl-6 md:pr-14">
          <div className="min-w-0 md:col-span-7"><div><TeamDisplay charIds={ids} allCharacters={allCharacters} /><TeamRegistrationUsage team={team}/><div className="mt-2"><CompositionBestResult team={team}/></div></div></div>
          <div className="md:col-span-3 md:text-center"><div className="text-xs font-bold text-subtle md:hidden">{t('stats.adoptionRate')}</div><div className="text-2xl font-black text-success-bright">{adoption.adoptionRate.toFixed(1)}%</div><div className="text-xs font-bold text-subtle">{t('stats.players', { total: adoption.totalRegisteredPlayers, count: adoption.playerCount })}</div></div>

          <div className="md:col-span-2 md:text-right"><div className="text-xs font-bold text-subtle md:hidden">{t('stats.winRate')}</div>{team.total_matches > 0 ? <><div className="text-lg font-black text-heading">{Number(team.win_rate ?? team.win_count / team.total_matches * 100).toFixed(1)}%</div><div className="text-xs text-subtle">{team.win_count}W {team.total_matches - team.win_count}L</div></> : <span className="text-xs text-subtle">{t('stats.noMatchRecords')}</span>}</div>
        </button></div>;
      })}
      {teams.length === 0 && <div className="rounded-xl bg-surface/50 p-8 text-center text-quiet">{t('common.noData')}</div>}
      {teams.length > visibleCount && <button type="button" onClick={onShowMore} className="w-full rounded-xl bg-surface-raised/80 py-3 text-sm font-bold text-muted ring-1 ring-tint/10 hover:bg-surface-hover">{t('common.showMore')}</button>}
    </div>
  </section>;
}
