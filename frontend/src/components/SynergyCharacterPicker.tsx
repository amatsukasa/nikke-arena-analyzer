"use client";

import { useEffect, useId, useRef, useState } from "react";
import { getCharIconUrl } from "@/utils/charIcon";
import { ArenaCharacterDisplayMode, CharacterUsageCount, groupSynergyCharacterOptions, mapAndSortSelectableSynergyCharacters, mapSynergyCharactersWithoutUsage, reconcileSynergySelection, shouldResetSynergySelection, SynergyCharacter, transitionSynergySelection } from "@/lib/synergyCharacters";
import { useI18n } from "@/i18n/I18nProvider";

type UsageState = "loading" | "ready" | "error";

export function useResetSynergyOnAnalysisChange(analysisKey: string | null, reset: () => void) {
  const previousKey = useRef<string | null>(null);
  const resetRef = useRef(reset);
  resetRef.current = reset;

  useEffect(() => {
    if (!analysisKey) return;
    if (shouldResetSynergySelection(previousKey.current, analysisKey)) {
      resetRef.current();
    }
    previousKey.current = analysisKey;
  }, [analysisKey]);
}

export function SynergyPickerInstructions() {
  const { t } = useI18n();
  return (
    <div className="mb-4 space-y-1">
      <p className="text-sm font-bold leading-relaxed text-content">
        {t('synergy.instructions')}
        <span className="ml-2 inline-block text-success">✅ {t('search.target')}</span>
        <span className="mx-1 text-subtle">→</span>
        <span className="inline-block text-danger">✖ {t('search.exclude')}</span>
        <span className="mx-1 text-subtle">→</span>
        <span className="inline-block">{t('synergy.clearSelection')}</span>
      </p>
      <p className="text-xs leading-relaxed text-subtle">{t('synergy.availableOnly')}</p>
    </div>
  );
}

export function ArenaCharacterDisplaySelect({
  value,
  onChange,
}: {
  value: ArenaCharacterDisplayMode;
  onChange: (value: ArenaCharacterDisplayMode) => void;
}) {
  const { t } = useI18n();
  const id = useId();

  return (
    <div className="mb-3 flex items-center gap-2">
      <label htmlFor={id} className="shrink-0 text-sm font-semibold text-muted">
        {t('search.display')}:
      </label>
      <select
        id={id}
        className="min-w-0 rounded-lg border border-emerald-500/30 bg-surface px-3 py-2 text-sm text-content-soft focus:outline-none focus:ring-1 focus:ring-focus"
        value={value}
        onChange={(event) => onChange(event.target.value as ArenaCharacterDisplayMode)}
      >
        <option value="only">{t('search.displayArenaOnly')}</option>
        <option value="all">{t('search.displayAllCharacters')}</option>
      </select>
    </div>
  );
}

export default function SynergyCharacterPicker({
  characters,
  characterUsage,
  usageState,
  includedIds,
  excludedIds,
  displayMode = "only",
  onChange,
}: {
  characters: SynergyCharacter[];
  characterUsage: CharacterUsageCount[];
  usageState: UsageState;
  includedIds: number[];
  excludedIds: number[];
  displayMode?: ArenaCharacterDisplayMode;
  onChange: (selection: { includedIds: number[]; excludedIds: number[] }) => void;
}) {
  const { t } = useI18n();
  const [notice, setNotice] = useState("");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const options = usageState === "ready"
    ? mapAndSortSelectableSynergyCharacters(characters, characterUsage, displayMode)
    : mapSynergyCharactersWithoutUsage(characters, displayMode);
  const groups = groupSynergyCharacterOptions(options);

  const selectableIdsKey = usageState === "ready"
    ? options.map((option) => option.character.id).join(",")
    : "";

  useEffect(() => {
    if (usageState !== "ready") return;
    const { includedIds: nextIncludedIds, excludedIds: nextExcludedIds } = reconcileSynergySelection(
      includedIds,
      excludedIds,
      options.map((option) => option.character.id),
    );
    if (nextIncludedIds.length !== includedIds.length || nextExcludedIds.length !== excludedIds.length) {
      onChangeRef.current({ includedIds: nextIncludedIds, excludedIds: nextExcludedIds });
      setNotice("");
    }
  }, [usageState, selectableIdsKey, includedIds.join(","), excludedIds.join(",")]);

  if (usageState === "ready" && options.length === 0) {
    return (
      <p className="rounded-lg bg-surface/40 px-4 py-6 text-center text-sm text-subtle">
        {t('synergy.noAvailable')}
      </p>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      {groups.map(({ key, label, options: groupOptions }) => <section key={key} className="min-w-0">
        <h3 className="mb-2 text-sm font-bold text-content-soft">{label}</h3>
        <div className="flex min-w-0 flex-wrap gap-2">
      {groupOptions.map(({ character, unavailable }) => {
        const isIncluded = includedIds.includes(character.id);
        const isExcluded = excludedIds.includes(character.id);
        const unavailableReason = t('synergy.unavailable');
        const unavailableByState = usageState !== "ready";
        const disabled = unavailable || unavailableByState;
        const title = unavailable
          ? unavailableReason
          : usageState === "loading"
            ? t('synergy.loading')
            : usageState === "error"
              ? t('synergy.error')
              : character.name || "";

        return (
          <button
            type="button"
            key={character.id}
            disabled={disabled}
            data-state={unavailable ? "unavailable" : isIncluded ? "include" : isExcluded ? "exclude" : "none"}
            aria-label={unavailable
              ? t('synergy.ariaUnavailable', { name: character.name })
              : isIncluded
                ? t('synergy.ariaIncluded', { name: character.name })
                : isExcluded
                  ? t('synergy.ariaExcluded', { name: character.name })
                  : character.name || ""}
            onClick={() => {
              if (disabled) return;
              const next = transitionSynergySelection(character.id, includedIds, excludedIds);
              onChange(next);
              setNotice(next.addedAsExclusionDueToLimit ? t('synergy.limitNotice') : "");
            }}
            className={`relative h-12 w-12 overflow-hidden rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              isIncluded
                ? "scale-110 ring-2 ring-emerald-500 shadow-lg"
                : isExcluded
                  ? "ring-2 ring-red-500 shadow-lg"
                : unavailable
                  ? "cursor-not-allowed opacity-35 grayscale ring-1 ring-tint/10"
                  : usageState === "loading"
                    ? "cursor-wait opacity-70 ring-1 ring-tint/10"
                    : usageState === "error"
                      ? "cursor-not-allowed opacity-70 ring-1 ring-tint/10"
                      : "opacity-70 ring-1 ring-tint/10 hover:opacity-100"
            }`}
            title={title}
          >
            {getCharIconUrl(character) ? (
              <img src={getCharIconUrl(character)} loading="lazy" decoding="async" alt={character.name || ""} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-surface-raised text-center text-[10px] font-bold leading-tight text-subtle">
                {(character.name || "").slice(0, 4)}
              </div>
            )}
            {isIncluded && <div aria-hidden="true" className="absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-bl-md bg-emerald-600 text-[11px] leading-none text-on-action">✅</div>}
            {isExcluded && <div aria-hidden="true" className="absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-bl-md bg-red-600 text-[11px] leading-none text-on-action">✕</div>}
          </button>
        );
      })}
        </div>
      </section>)}
      {notice && <div role="status" className="pt-1 text-xs text-warning-bright">{notice}</div>}
    </div>
  );
}
