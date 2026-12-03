export const THEME_STORAGE_KEY = 'nikke-arena-theme';
export const THEME_MEDIA_QUERY = '(prefers-color-scheme: dark)';
export const DEFAULT_THEME_PREFERENCE = 'system';

const themesByPreference = {
  system: { light: 'light', dark: 'dark' },
  light: { light: 'light', dark: 'light' },
  dark: { light: 'dark', dark: 'dark' },
} as const;

export type ThemePreference = keyof typeof themesByPreference;

function normalizePreference(value: string | null | undefined): ThemePreference {
  return value && Object.hasOwn(themesByPreference, value)
    ? value as ThemePreference
    : DEFAULT_THEME_PREFERENCE;
}

// Runs in the document head before the first paint, independently of Next.js chunks.
// Both the initializer and the live controller use the same preference table and keys.
export const themeInitializationScript = `(() => {
  const themes = ${JSON.stringify(themesByPreference)};
  let stored;
  try { stored = window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}); } catch {}
  const preference = Object.hasOwn(themes, stored) ? stored : ${JSON.stringify(DEFAULT_THEME_PREFERENCE)};
  const systemTheme = (window.matchMedia?.(${JSON.stringify(THEME_MEDIA_QUERY)}).matches ?? true) ? 'dark' : 'light';
  const root = document.documentElement;
  root.dataset.theme = themes[preference][systemTheme];
  root.dataset.themePreference = preference;
})();`;

type ThemeBrowser = Pick<Window, 'document' | 'localStorage' | 'matchMedia' | 'addEventListener' | 'removeEventListener'>;

export function createThemeController(browser: ThemeBrowser) {
  const root = browser.document.documentElement;
  const media = browser.matchMedia?.(THEME_MEDIA_QUERY);
  let preference = normalizePreference(root.dataset.themePreference);
  const subscribers = new Set<() => void>();

  function applyPreference(next: ThemePreference) {
    const systemTheme = (media?.matches ?? true) ? 'dark' : 'light';
    root.dataset.theme = themesByPreference[next][systemTheme];
    root.dataset.themePreference = next;
    if (preference === next) return;
    preference = next;
    subscribers.forEach(notify => notify());
  }

  function onSystemChange() {
    if (preference === 'system') applyPreference(preference);
  }

  function onStorageChange(event: StorageEvent) {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    try {
      if (event.storageArea !== browser.localStorage) return;
    } catch {
      return;
    }
    applyPreference(normalizePreference(event.newValue));
  }

  return {
    getPreference: () => preference,
    setPreference(next: ThemePreference) {
      applyPreference(next);
      try {
        browser.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // The current document can still use the selected theme.
      }
    },
    subscribe(notify: () => void) {
      subscribers.add(notify);
      return () => { subscribers.delete(notify); };
    },
    start() {
      let stored = preference;
      try {
        stored = normalizePreference(browser.localStorage.getItem(THEME_STORAGE_KEY));
      } catch {
        // Keep the current preference if browser storage becomes inaccessible.
      }
      applyPreference(stored);
      media?.addEventListener('change', onSystemChange);
      browser.addEventListener('storage', onStorageChange);
      return () => {
        media?.removeEventListener('change', onSystemChange);
        browser.removeEventListener('storage', onStorageChange);
      };
    },
  };
}
