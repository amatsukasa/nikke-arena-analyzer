'use client';

import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useId, useSyncExternalStore } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import { createThemeController, DEFAULT_THEME_PREFERENCE, type ThemePreference } from '@/lib/theme';

const choices = [
  { value: 'light', label: 'theme.light', Icon: Sun },
  { value: 'dark', label: 'theme.dark', Icon: Moon },
  { value: 'system', label: 'theme.system', Icon: Monitor },
] as const;

let controller: ReturnType<typeof createThemeController> | undefined;

function browserTheme() {
  return controller ??= createThemeController(window);
}

const subscribe = (notify: () => void) => browserTheme().subscribe(notify);
const getPreference = () => browserTheme().getPreference();
const getServerPreference = (): ThemePreference => DEFAULT_THEME_PREFERENCE;

export function ThemeSync() {
  useEffect(() => browserTheme().start(), []);
  return null;
}

export default function ThemeSettings() {
  const { t } = useI18n();
  const headingId = useId();
  const preference = useSyncExternalStore(subscribe, getPreference, getServerPreference);

  return (
    <div role="group" aria-labelledby={headingId} className="shrink-0 border-t border-line-soft px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <h2 id={headingId} className="mb-2 text-sm font-bold text-content">{t('theme.appearance')}</h2>
      <div className="grid grid-cols-3 gap-2">
        {choices.map(({ value, label, Icon }) => {
          const selected = preference === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => browserTheme().setPreference(value)}
              className={`control-focus flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-center text-xs font-semibold leading-tight ${
                selected
                  ? 'border-selection-line bg-selection text-selection-ink'
                  : 'border-control-line bg-surface text-content hover:bg-surface-hover'
              }`}
            >
              <span aria-hidden="true" className="flex items-center gap-1">
                <Icon className="size-4" />
                <Check className={`size-3.5 ${selected ? '' : 'invisible'}`} />
              </span>
              <span className="max-w-full break-words">{t(label)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
