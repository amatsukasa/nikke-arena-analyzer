"use client";
import { CompositionResultBadge } from "@/components/TeamStatisticsMeaning";

import { ChevronDown } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";

type Props = {
  positionStats: any[];
  open: boolean;
  onToggle: () => void;
};

export default function TeamPositionAnalysis({ positionStats, open, onToggle }: Props) {
  const { t } = useI18n();
  if (!Array.isArray(positionStats) || positionStats.length === 0) return null;
  return (
    <section className="space-y-3">
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between rounded-lg p-2 font-bold text-heading transition-colors hover:bg-tint/5">
        <span className="flex items-center gap-2"><span aria-hidden="true">📊</span>{t('team.positionTitle')}</span>
        <ChevronDown className={`h-5 w-5 text-subtle transition-transform ${open ? "" : "-rotate-90"}`} />
      </button>
      {open && (
        <div className="overflow-hidden rounded-xl bg-surface-raised/50 ring-1 ring-tint/10">
          <div className="hidden grid-cols-4 border-b border-tint/10 bg-surface/50 text-center text-sm font-bold text-subtle sm:grid">
            <div className="p-3">{t('team.position')}</div><div className="p-3">{t('stats.usageCount')}</div><div className="p-3">{t('stats.winRate')}</div><div className="p-3">{t('teamMeaning.compositionBest')}</div>
          </div>
          <div className="divide-y divide-tint/5">
            {[1, 2, 3, 4, 5].map((position) => {
              const stat = positionStats.find((item: any) => item.position === position) ?? { count: 0, pct: 0, wins: 0, total: 0, win_rate: null, best_result: null };
              return (
                <div key={position} className="grid grid-cols-2 gap-3 p-3 text-center sm:grid-cols-4 sm:items-center">
                  <div className="text-lg font-black text-heading">{t('team.positionValue', { position })}</div>
                  <div><strong className="text-lg text-heading">{stat.count}</strong><span className="ml-0.5 text-xs text-quiet">{t('team.people')}</span><div className="text-xs text-subtle">({stat.pct}%)</div></div>
                  <div>{stat.total > 0 && stat.win_rate != null ? <><strong className={`text-lg ${stat.win_rate >= 50 ? "text-success" : "text-warning"}`}>{stat.win_rate}%</strong><div className="text-[10px] text-subtle">{stat.wins}W {stat.total - stat.wins}L</div></> : <span className="text-xs text-subtle">{t('stats.noMatches')}</span>}</div>
                  <div><CompositionResultBadge team={stat}/></div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
