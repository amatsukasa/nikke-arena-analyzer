"use client";

import { tournamentResultClass } from "@/lib/tournamentResult";
import { CommanderResultBadge, TeamBestResults, TeamRegistrationUsage } from "@/components/TeamStatisticsMeaning";

import { useRouter } from "next/navigation";
import { ChevronLeft, Users } from "lucide-react";
import React from "react";
import Link from "./LocalizedLink";
import { getCharIconUrl } from "@/utils/charIcon";
import { useI18n } from "@/i18n/I18nProvider";

export interface CharacterDetailViewProps {
  mode: "cross" | "single";
  characterId: number;
  tournamentId?: number;
  registrationPhase?: string;
  tournamentIds?: number[];
  stats: {
    character_usage?: any[];
    team_usage?: any[];
  } | null;
  allCharacters: any[];
  title: string;
}

export default function CharacterDetailView({
  mode,
  characterId,
  tournamentId,
  registrationPhase="initial",
  tournamentIds,
  stats,
  allCharacters,
  title,
}: CharacterDetailViewProps) {
  const router = useRouter();
  const { t, href } = useI18n();

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      if (mode === "cross") {
        router.push(href(`/?registration_phase=${registrationPhase}`));
      } else {
        router.push(href(`/tournament/${tournamentId || ""}`));
      }
    }
  };

  const c = allCharacters.find(x => x.id === characterId);
  if (!c) {
    return (
      <main className="p-6 md:p-12 max-w-4xl mx-auto">
        <p className="text-subtle text-center py-12">{t('character.notFound', { id: characterId })}</p>
        <div className="text-center">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center space-x-2 text-info hover:text-info-bright font-bold transition-colors cursor-pointer"
          >
            <ChevronLeft size={18} />
            <span>{t('common.back')}</span>
          </button>
        </div>
      </main>
    );
  }

  const usageData = stats?.character_usage?.find((x: any) => x.id === characterId || x.character_id === characterId);
  const usageCount = usageData?.count || 0;
  const winRate = usageData?.total_matches > 0 ? usageData.win_rate : null;
  const charWins = usageData?.win_count || 0;
  const totalMatches = usageData?.total_matches || 0;
  const charLosses = totalMatches - charWins;
  const hasPositionStats = Array.isArray(usageData?.position_stats) && usageData.position_stats.length > 0;
  const hasTeamPositionStats = Array.isArray(usageData?.team_position_stats) && usageData.team_position_stats.length > 0;
  const relatedTeams = stats?.team_usage?.filter((t: any) => (t.character_ids || []).includes(characterId)) || [];

  // シナジー（一緒によく編成されるキャラクター）の集計
  const synergyCounts: Record<number, number> = {};
  relatedTeams.forEach((t: any) => {
    (t.character_ids || []).forEach((cid: number) => {
      if (cid !== characterId) {
        synergyCounts[cid] = (synergyCounts[cid] || 0) + t.count;
      }
    });
  });

  const synergisticChars = Object.entries(synergyCounts)
    .map(([idStr, count]) => {
      const ch = allCharacters.find(x => x.id === Number(idStr));
      return { ...ch, synergyCount: count as number };
    })
    .filter(ch => ch.id)
    .sort((a, b) => b.synergyCount - a.synergyCount);

  const burst1Chars = synergisticChars.filter(ch => ch.burst_phase === "1");
  const burst2Chars = synergisticChars.filter(ch => ch.burst_phase === "2");
  const burst3Chars = synergisticChars.filter(ch => ch.burst_phase === "3");

  // 編成表示コンポーネント
  const TeamDisplay = ({ charIds }: { charIds: number[] }) => {
    const displayChars = charIds.map(cid => allCharacters.find(ch => ch.id === cid)).filter(Boolean);
    return (
      <div className="flex space-x-2">
        {displayChars.map((ch: any, i: number) => {
          const teamMemberCharacterId = ch.id;
          const href = mode === "cross"
            ? `/character/${teamMemberCharacterId}?tournaments=${tournamentIds?.join(',') || ''}`
            : `/tournament/${tournamentId}/dashboard/character/${teamMemberCharacterId}?registration_phase=${registrationPhase}`;
          return (
              <Link
              key={i}
              href={href}
              className="flex flex-col items-center space-y-1 group"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-10 rounded-lg bg-surface-raised ring-1 ring-tint/10 group-hover:ring-blue-500 overflow-hidden flex items-center justify-center transition-all">
                {getCharIconUrl(ch) ? (
                  <img src={getCharIconUrl(ch)} loading="lazy" decoding="async" alt={ch?.name || t('common.unknown')} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[10px] text-quiet font-bold leading-tight text-center">{ch?.name?.slice(0, 3) || t('common.unknown')}</span>
                )}
              </div>
              <span className="text-[9px] text-subtle w-10 truncate text-center" title={ch?.name || t('common.unknown')}>{ch?.name || t('common.unknown')}</span>
              </Link>
          );
        })}
      </div>
    );
  };

  // 成績カラーマップ

  return (
    <main className="p-6 md:p-12 max-w-4xl mx-auto space-y-8 pb-24">
      {/* ナビゲーション */}
      <div className="flex items-center space-x-4">
        <button
          type="button"
          onClick={handleBack}
          className="p-2 bg-surface-raised hover:bg-surface-hover rounded-full transition-colors cursor-pointer ring-1 ring-tint/10 shadow-lg"
          aria-label={t('common.back')}
        >
          <ChevronLeft size={24} className="text-muted" />
        </button>
        <div className="flex-1">
          <p className="text-quiet text-xs font-bold uppercase tracking-wider">
            {title}
          </p>
          <h1 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-emerald-400">
            {c.name}
          </h1>
        </div>
      </div>

      {/* 横断モードバッジ */}
      {mode === "cross" && tournamentIds && (
        <div className="bg-cyan-500/10 px-4 py-2 rounded-xl ring-1 ring-cyan-500/30 flex items-center space-x-2">
          <span className="text-[10px] font-black text-highlight">{t('character.crossMode', { count: tournamentIds.length })}</span>
        </div>
      )}

      {/* プロフィールヘッダー */}
      <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-8 rounded-3xl shadow-2xl">
        <div className="flex items-center space-x-6 mb-8">
          <div className="w-28 h-28 rounded-2xl bg-surface-raised ring-2 ring-blue-500 overflow-hidden shadow-xl flex items-center justify-center shrink-0">
            {getCharIconUrl(c) ? (
              <img src={getCharIconUrl(c)} loading="lazy" decoding="async" alt={c.name} className="w-full h-full object-cover" />
            ) : (
              <span className="text-3xl text-quiet font-black">{c.name.slice(0, 3)}</span>
            )}
          </div>
          <div>
          <h2 className="text-4xl font-black text-heading mb-3">{c.name}</h2>
          <p className="mt-2 text-xs text-quiet">{t('character.officialNamesNotice')}</p>
            <div className="flex flex-wrap gap-2">
              <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-sm">
                {c.rarity || t('common.unknown')}
              </span>
              {c.element && (
                <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-sm">
                  {c.element}
                </span>
              )}
              {c.manufacturer && (
                <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-sm">
                  {c.manufacturer}
                </span>
              )}
              {c.burst_phase && (
                <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-sm">
                  Burst {c.burst_phase}
                </span>
              )}
              {c.weapon && (
                <span className="px-3 py-1 bg-surface-raised text-muted font-bold rounded-lg ring-1 ring-tint/10 text-sm">
                  {c.weapon}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 統計カード */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-blue-500/10 p-5 rounded-2xl ring-1 ring-blue-500/20 flex flex-col items-center justify-center">
            <p className="text-info text-xs font-bold mb-1">{t('stats.tournamentPicks')}</p>
            <p className="text-3xl font-black text-info">{t('stats.countTimes', { count: usageCount })}</p>
          </div>
          <div className="bg-emerald-500/10 p-5 rounded-2xl ring-1 ring-emerald-500/20 flex flex-col items-center justify-center">
            <p className="text-success text-xs font-bold mb-1">{t('stats.nonMirrorWinRate')}</p>
            <p className="text-3xl font-black text-success">{winRate==null?t("stats.noMatchRecords"):<>{winRate}<span className="text-lg">%</span></>}</p>
          </div>
          <div className="bg-green-500/10 p-5 rounded-2xl ring-1 ring-green-500/20 flex flex-col items-center justify-center">
            <p className="text-green-400 text-xs font-bold mb-1">{t('match.win')}</p>
            <p className="text-3xl font-black text-green-400">{charWins}</p>
          </div>
          <div className="bg-surface-hover/30 p-5 rounded-2xl ring-1 ring-tint/10 flex flex-col items-center justify-center">
            <p className="text-subtle text-xs font-bold mb-1">{t('match.loss')}</p>
            <p className="text-3xl font-black text-subtle">{charLosses}</p>
          </div>
        </div>
      </div>

      {/* よく一緒に編成されるキャラクター */}
      <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-8 rounded-3xl shadow-2xl space-y-4">
        <h3 className="text-xl font-black text-heading flex items-center space-x-2">
          <Users size={20} className="text-subtle" />
          <span>{t('character.synergy')}</span>
        </h3>
        
        <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-hidden divide-y divide-tint/5">
          {/* Burst 1 */}
          <div className="flex flex-col md:flex-row">
            <div className="md:w-32 bg-surface-raised/80 p-4 flex items-center justify-center shrink-0 border-b md:border-b-0 md:border-r border-tint/5">
              <span className="font-black text-muted tracking-wider">BURST 1</span>
            </div>
            <div className="p-4 flex flex-wrap gap-4 flex-1">
              {burst1Chars.map(synergyChar => {
                const synergyCharacterId = synergyChar.id;
                const synergyHref = mode === "cross"
                  ? `/character/${synergyCharacterId}?tournaments=${tournamentIds?.join(',') || ''}`
                  : `/tournament/${tournamentId}/dashboard/character/${synergyCharacterId}?registration_phase=${registrationPhase}`;
                return (
                  <Link
                    key={synergyCharacterId}
                    href={synergyHref}
                    className="flex flex-col items-center space-y-2 group p-2 rounded-xl hover:bg-surface-hover/50 transition-colors cursor-pointer"
                  >
                    <div className="w-12 h-12 rounded-xl bg-surface-raised ring-1 ring-tint/10 group-hover:ring-blue-500 overflow-hidden flex items-center justify-center transition-all">
                      {getCharIconUrl(synergyChar) ? (
                        <img src={getCharIconUrl(synergyChar)} loading="lazy" decoding="async" alt={synergyChar.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] text-quiet font-bold">{synergyChar.name?.slice(0, 3)}</span>
                      )}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] text-muted w-16 truncate text-center font-bold" title={synergyChar.name}>{synergyChar.name}</span>
                      <span className="text-[10px] text-success font-bold bg-emerald-400/10 px-1.5 py-0.5 rounded-full mt-1">
                        {t('stats.countTimes', { count: synergyChar.synergyCount })} ({usageCount > 0 ? Math.round((synergyChar.synergyCount / usageCount) * 100) : 0}%)
                      </span>
                    </div>
                  </Link>
                );
              })}
              {burst1Chars.length === 0 && <span className="text-quiet text-sm p-2 flex items-center">{t('character.noMatch')}</span>}
            </div>
          </div>

          {/* Burst 2 */}
          <div className="flex flex-col md:flex-row">
            <div className="md:w-32 bg-surface-raised/80 p-4 flex items-center justify-center shrink-0 border-b md:border-b-0 md:border-r border-tint/5">
              <span className="font-black text-muted tracking-wider">BURST 2</span>
            </div>
            <div className="p-4 flex flex-wrap gap-4 flex-1">
              {burst2Chars.map(synergyChar => {
                const synergyCharacterId = synergyChar.id;
                const synergyHref = mode === "cross"
                  ? `/character/${synergyCharacterId}?tournaments=${tournamentIds?.join(',') || ''}`
                  : `/tournament/${tournamentId}/dashboard/character/${synergyCharacterId}?registration_phase=${registrationPhase}`;
                return (
                  <Link
                    key={synergyCharacterId}
                    href={synergyHref}
                    className="flex flex-col items-center space-y-2 group p-2 rounded-xl hover:bg-surface-hover/50 transition-colors cursor-pointer"
                  >
                    <div className="w-12 h-12 rounded-xl bg-surface-raised ring-1 ring-tint/10 group-hover:ring-emerald-500 overflow-hidden flex items-center justify-center transition-all">
                      {getCharIconUrl(synergyChar) ? (
                        <img src={getCharIconUrl(synergyChar)} loading="lazy" decoding="async" alt={synergyChar.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] text-quiet font-bold">{synergyChar.name?.slice(0, 3)}</span>
                      )}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] text-muted w-16 truncate text-center font-bold" title={synergyChar.name}>{synergyChar.name}</span>
                      <span className="text-[10px] text-success font-bold bg-emerald-400/10 px-1.5 py-0.5 rounded-full mt-1">
                        {t('stats.countTimes', { count: synergyChar.synergyCount })} ({usageCount > 0 ? Math.round((synergyChar.synergyCount / usageCount) * 100) : 0}%)
                      </span>
                    </div>
                  </Link>
                );
              })}
              {burst2Chars.length === 0 && <span className="text-quiet text-sm p-2 flex items-center">{t('character.noMatch')}</span>}
            </div>
          </div>

          {/* Burst 3 */}
          <div className="flex flex-col md:flex-row">
            <div className="md:w-32 bg-surface-raised/80 p-4 flex items-center justify-center shrink-0 border-r border-tint/5">
              <span className="font-black text-muted tracking-wider">BURST 3</span>
            </div>
            <div className="p-4 flex flex-wrap gap-4 flex-1">
              {burst3Chars.map(synergyChar => {
                const synergyCharacterId = synergyChar.id;
                const synergyHref = mode === "cross"
                  ? `/character/${synergyCharacterId}?tournaments=${tournamentIds?.join(',') || ''}`
                  : `/tournament/${tournamentId}/dashboard/character/${synergyCharacterId}?registration_phase=${registrationPhase}`;
                return (
                  <Link
                    key={synergyCharacterId}
                    href={synergyHref}
                    className="flex flex-col items-center space-y-2 group p-2 rounded-xl hover:bg-surface-hover/50 transition-colors cursor-pointer"
                  >
                    <div className="w-12 h-12 rounded-xl bg-surface-raised ring-1 ring-tint/10 group-hover:ring-amber-500 overflow-hidden flex items-center justify-center transition-all">
                      {getCharIconUrl(synergyChar) ? (
                        <img src={getCharIconUrl(synergyChar)} loading="lazy" decoding="async" alt={synergyChar.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[10px] text-quiet font-bold">{synergyChar.name?.slice(0, 3)}</span>
                      )}
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] text-muted w-16 truncate text-center font-bold" title={synergyChar.name}>{synergyChar.name}</span>
                      <span className="text-[10px] text-success font-bold bg-emerald-400/10 px-1.5 py-0.5 rounded-full mt-1">
                        {t('stats.countTimes', { count: synergyChar.synergyCount })} ({usageCount > 0 ? Math.round((synergyChar.synergyCount / usageCount) * 100) : 0}%)
                      </span>
                    </div>
                  </Link>
                );
              })}
              {burst3Chars.length === 0 && <span className="text-quiet text-sm p-2 flex items-center">{t('character.noMatch')}</span>}
            </div>
          </div>
        </div>
      </div>

      {/* 配置ポジション分析 */}
      {hasPositionStats && (
        <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-4 sm:p-8 rounded-3xl shadow-2xl space-y-4">
          <h3 className="text-lg sm:text-xl font-black text-heading flex items-center space-x-2">
            <span className="text-lg">📊</span>
            <span>{t('character.positionTrend')}</span>
          </h3>
          <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-x-auto">
            <table className="w-full text-center">
              <thead>
                <tr className="border-b border-tint/10">
                  {[1, 2, 3, 4, 5].map(p => (
                    <th key={p} className="py-3 sm:py-4 px-2 sm:px-4 text-subtle font-black text-base sm:text-xl">{p}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* 配置回数（割合） */}
                <tr className="border-b border-tint/5">
                  {usageData.position_stats.map((ps: any) => (
                    <td key={ps.position} className="py-3 sm:py-4 px-1 sm:px-4">
                      <span className="text-heading font-bold text-lg sm:text-2xl">{ps.count}</span>
                      <span className="text-quiet text-xs sm:text-sm ml-0.5">{t('unit.times')}</span>
                      <br />
                      <span className="text-subtle text-xs sm:text-sm">({ps.pct}%)</span>
                    </td>
                  ))}
                </tr>
                {/* ポジション別勝率 */}
                <tr>
                  {usageData.position_stats.map((ps: any) => (
                    <td key={ps.position} className="py-3 sm:py-4 px-1 sm:px-4">
                      {ps.total > 0 && ps.win_rate != null ? (
                        <>
                          <span className={`font-black text-lg sm:text-2xl ${ps.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                            {ps.win_rate}%
                          </span>
                          <br />
                          <span className="text-quiet text-[10px] sm:text-xs">{ps.wins}W {ps.total - ps.wins}L</span>
                        </>
                      ) : (
                        <span className="text-quiet text-xs sm:text-sm">-</span>
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
            <div className="px-4 py-3 bg-surface/50 border-t border-tint/5 flex justify-between text-[10px] sm:text-xs text-quiet">
              <span>{t('character.positionLegendTop')}</span>
              <span>{t('character.positionLegendBottom')}</span>
            </div>
          </div>
        </div>
      )}

      {/* 編成の配置傾向 */}
      {hasTeamPositionStats && (
        <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-4 sm:p-8 rounded-3xl shadow-2xl space-y-4">
          <h3 className="text-lg sm:text-xl font-black text-heading flex items-center space-x-2">
            <span className="text-lg">📊</span>
            <span>{t('character.teamPositionTrend')}</span>
          </h3>
          <div className="bg-surface-raised/50 rounded-xl ring-1 ring-tint/10 overflow-x-auto">
            <table className="w-full text-center">
              <thead>
                <tr className="border-b border-tint/10 bg-surface/50">
                  <th className="py-3 sm:py-4 px-2 sm:px-4 text-subtle font-bold text-xs sm:text-sm">{t('team.position')}</th>
                  <th className="py-3 sm:py-4 px-2 sm:px-4 text-subtle font-bold text-xs sm:text-sm">{t('stats.usageCount')}</th>
                  <th className="py-3 sm:py-4 px-2 sm:px-4 text-subtle font-bold text-xs sm:text-sm">{t('stats.winRate')}</th>
                  <th className="py-3 sm:py-4 px-2 sm:px-4 text-subtle font-bold text-xs sm:text-sm">{t('teamMeaning.commanderResults')}</th>
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5].map(pos => {
                  const ps = usageData.team_position_stats.find((p:any) => p.position === pos) || { count: 0, pct: 0, wins: 0, total: 0, win_rate: null, best_result: null };
                  return (
                    <tr key={pos} className="border-b border-tint/5 last:border-0 hover:bg-tint/5 transition-colors">
                      <td className="py-3 sm:py-4 px-2 sm:px-4 text-heading font-black text-sm sm:text-lg">{t('team.positionValue', { position: pos })}</td>
                      <td className="py-3 sm:py-4 px-2 sm:px-4">
                        <span className="text-heading font-bold text-base sm:text-xl">{ps.count}</span>
                        <span className="text-quiet text-xs sm:text-sm ml-0.5">{t('unit.people')}</span>
                        <br />
                        <span className="text-subtle text-xs sm:text-sm">({ps.pct}%)</span>
                      </td>
                      <td className="py-3 sm:py-4 px-2 sm:px-4">
                        {ps.total > 0 && ps.win_rate != null ? (
                          <>
                            <span className={`font-black text-base sm:text-xl ${ps.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                              {ps.win_rate}%
                            </span>
                            <br />
                            <span className="text-quiet text-[10px] sm:text-xs">{ps.wins}W {ps.total - ps.wins}L</span>
                          </>
                        ) : (
                          <span className="text-subtle text-xs sm:text-sm">{t('stats.noMatches')}</span>
                        )}
                      </td>
                      <td className="py-3 sm:py-4 px-2 sm:px-4">
                        {<CommanderResultBadge team={ps}/>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 採用されている編成リスト */}
      <div className="bg-surface/80 backdrop-blur-xl ring-1 ring-tint/10 p-4 sm:p-8 rounded-3xl shadow-2xl space-y-6">
        <h3 className="text-lg sm:text-xl font-black text-heading flex items-center space-x-2">
          <Users size={20} className="text-subtle" />
          <span>{t('character.relatedTeams')}</span>
          <span className="text-sm font-bold text-quiet ml-2">({t('stats.countItems', { count: relatedTeams.length })})</span>
        </h3>

        <div className="space-y-3">
          {[...relatedTeams]
            .sort((a: any, b: any) => {
              const resultScores: Record<string, number> = {
                "優勝": 1, "準優勝": 2, "ベスト4": 4,
                "ベスト8": 8, "ベスト16": 16, "ベスト32": 32, "ベスト64": 64
              };
              const sa = resultScores[a.best_result] ?? 999;
              const sb = resultScores[b.best_result] ?? 999;
              return sa !== sb ? sa - sb : b.win_rate - a.win_rate;
            })
            .map((team: any, idx: number) => {
              const teamResultClass = tournamentResultClass(team.best_result);
              return (
                <div
                  key={idx}
                  onClick={() => {
                    if (mode === "cross") {
                      const tIds = team.character_ids || team.characters?.map((c:any) => c.id) || [];
                      const tKey = tIds.length > 0 ? [...tIds].map(Number).sort((a, b) => a - b).join("-") : team.canonical_id;
                      router.push(`/?tab=matchups&teamKey=${encodeURIComponent(tKey)}&team=${encodeURIComponent(tKey)}&tournaments=${tournamentIds?.join(',') || ''}`);
                    } else {
                      router.push(`/tournament/${tournamentId}/dashboard?tab=matchups&registration_phase=${registrationPhase}&team=${encodeURIComponent(team.canonical_id)}`);
                    }
                  }}
                  className="flex flex-col bg-surface-raised/50 hover:bg-surface-hover/60 transition-colors p-4 sm:p-5 rounded-xl ring-1 ring-tint/5 hover:ring-purple-500/30 space-y-3 cursor-pointer"
                >
                  {/* 編成アイコン行 */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-0">
                    <div className="flex justify-center sm:justify-start overflow-x-auto py-1">
                      <div><TeamDisplay charIds={team.character_ids || []} /><TeamRegistrationUsage team={team}/></div>
                    </div>
                    <div className="flex items-center justify-center sm:justify-end space-x-2 shrink-0">
                      <TeamBestResults team={team}/>
                      <span className="text-subtle font-bold bg-surface px-2.5 py-1 rounded-lg ring-1 ring-tint/10 text-xs">
                        {t('stats.teamPick', { count: team.count })}
                      </span>
                    </div>
                  </div>
                  {/* 勝率・勝敗行 */}
                  {team.total_matches > 0 && (
                    <div className="flex items-center justify-around sm:justify-start space-x-0 sm:space-x-4 pt-2 border-t border-tint/5">
                      <div className="flex items-center space-x-2">
                        <span className="text-[10px] text-quiet font-bold uppercase">{t('stats.winRate')}</span>
                        <span className={`text-lg font-black ${team.win_rate >= 50 ? 'text-success' : 'text-warning'}`}>
                          {!team.total_matches || team.win_rate==null?t("stats.noMatchRecords"):`${team.win_rate}%`}
                        </span>
                      </div>
                      <div className="h-4 w-px bg-tint/10"></div>
                      <div className="flex items-center space-x-2 text-xs font-bold">
                        <span className="text-success">{t('stats.winsLosses', { wins: team.win_count, losses: team.total_matches - team.win_count })}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          {relatedTeams.length === 0 && (
            <p className="text-quiet text-sm text-center py-8">{t('common.noData')}</p>
          )}
        </div>
      </div>

      {/* フッターナビゲーション */}
      <div className="text-center pt-4">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center space-x-2 text-info hover:text-info-bright font-bold transition-colors cursor-pointer"
        >
          <ChevronLeft size={18} />
          <span>{t('common.back')}</span>
        </button>
      </div>
    </main>
  );
}
