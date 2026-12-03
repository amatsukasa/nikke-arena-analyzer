import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createThemeController, THEME_MEDIA_QUERY, THEME_STORAGE_KEY, themeInitializationScript } from './theme.ts';

function fixture({ initial = null as string | null, systemDark = false, inaccessible = false, readOnly = false } = {}) {
  const values = new Map<string, string>();
  if (initial !== null) values.set(THEME_STORAGE_KEY, initial);
  const dataset: Record<string, string> = { theme: 'dark' };
  const document = { documentElement: { dataset } };
  const windowEvents = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches: systemDark });
  const localStorage = {
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) {
      if (readOnly) throw new Error('Quota exceeded');
      values.set(key, value);
    },
  };
  const browser = {
    document,
    get localStorage() {
      if (inaccessible) throw new Error('Storage unavailable');
      return localStorage;
    },
    matchMedia(query: string) {
      assert.equal(query, THEME_MEDIA_QUERY);
      return media;
    },
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
  };
  return {
    dataset,
    values,
    initialize: () => runInNewContext(themeInitializationScript, { window: browser, document }),
    controller: () => createThemeController(browser as unknown as Window),
    setSystem(dark: boolean) {
      media.matches = dark;
      media.dispatchEvent(new Event('change'));
    },
    storageEvent(key: string | null, newValue: string | null, fromLocalStorage = true) {
      const change = { key, newValue, storageArea: fromLocalStorage ? localStorage : {} };
      windowEvents.dispatchEvent(Object.assign(new Event('storage'), change));
    },
  };
}

const initialCases = [
  { name: 'empty storage with OS light', initial: null, systemDark: false, preference: 'system', theme: 'light' },
  { name: 'empty storage with OS dark', initial: null, systemDark: true, preference: 'system', theme: 'dark' },
  { name: 'light overrides OS dark', initial: 'light', systemDark: true, preference: 'light', theme: 'light' },
  { name: 'dark overrides OS light', initial: 'dark', systemDark: false, preference: 'dark', theme: 'dark' },
  { name: 'saved system follows OS', initial: 'system', systemDark: true, preference: 'system', theme: 'dark' },
  { name: 'invalid storage uses system', initial: 'invalid', systemDark: false, preference: 'system', theme: 'light' },
  { name: 'inherited property name is invalid', initial: 'constructor', systemDark: true, preference: 'system', theme: 'dark' },
  { name: 'inaccessible storage uses system', initial: null, systemDark: false, inaccessible: true, preference: 'system', theme: 'light' },
];

for (const scenario of initialCases) {
  test(`theme pre-paint and hydration agree for ${scenario.name}`, () => {
    const browser = fixture(scenario);
    browser.initialize();
    const expected = { theme: scenario.theme, themePreference: scenario.preference };
    assert.deepEqual(browser.dataset, expected);
    const controller = browser.controller();
    const stop = controller.start();
    assert.equal(controller.getPreference(), scenario.preference);
    assert.deepEqual(browser.dataset, expected);
    stop();
  });
}

test('changing preference only writes the theme key and a fresh document restores it', () => {
  const browser = fixture({ systemDark: true });
  browser.values.set('nikke_filter_server', 'JP');
  const controller = browser.controller();
  const stop = controller.start();
  controller.setPreference('light');
  assert.equal(browser.dataset.theme, 'light');
  assert.deepEqual([...browser.values], [['nikke_filter_server', 'JP'], [THEME_STORAGE_KEY, 'light']]);
  const reloaded = fixture({ initial: browser.values.get(THEME_STORAGE_KEY), systemDark: true });
  reloaded.initialize();
  assert.equal(reloaded.dataset.theme, 'light');
  stop();
});

test('system follows changes and explicit preferences ignore them', () => {
  const browser = fixture();
  const controller = browser.controller();
  const stop = controller.start();
  browser.setSystem(true);
  assert.equal(browser.dataset.theme, 'dark');
  controller.setPreference('light');
  browser.setSystem(false);
  browser.setSystem(true);
  assert.equal(browser.dataset.theme, 'light');
  controller.setPreference('system');
  assert.equal(browser.dataset.theme, 'dark');
  assert.equal(browser.values.get(THEME_STORAGE_KEY), 'system');
  stop();
});

test('unavailable writes leave the current document interactive', () => {
  for (const browser of [fixture({ readOnly: true }), fixture({ inaccessible: true })]) {
    browser.initialize();
    const controller = browser.controller();
    const stop = controller.start();
    controller.setPreference('dark');
    assert.equal(browser.dataset.theme, 'dark');
    assert.equal(controller.getPreference(), 'dark');
    assert.equal(browser.values.has(THEME_STORAGE_KEY), false);
    stop();
  }
});

test('storage events synchronize tabs, including invalid values and clear', () => {
  const browser = fixture();
  const controller = browser.controller();
  const stop = controller.start();
  browser.storageEvent('other-key', 'dark');
  browser.storageEvent(THEME_STORAGE_KEY, 'dark', false);
  assert.equal(controller.getPreference(), 'system');
  browser.storageEvent(THEME_STORAGE_KEY, 'dark');
  assert.equal(controller.getPreference(), 'dark');
  assert.equal(browser.dataset.theme, 'dark');
  browser.storageEvent(THEME_STORAGE_KEY, 'invalid');
  assert.equal(browser.dataset.theme, 'light');
  browser.storageEvent(THEME_STORAGE_KEY, 'dark');
  browser.storageEvent(null, null);
  assert.equal(controller.getPreference(), 'system');
  assert.equal(browser.dataset.theme, 'light');
  stop();
});

test('unsubscribe and effect cleanup remove preference, media, and storage listeners', () => {
  const browser = fixture();
  const controller = browser.controller();
  controller.start()();
  const stop = controller.start();
  let changes = 0;
  const unsubscribe = controller.subscribe(() => { changes++; });
  browser.storageEvent(THEME_STORAGE_KEY, 'dark');
  assert.equal(changes, 1);
  browser.storageEvent(THEME_STORAGE_KEY, null);
  assert.equal(changes, 2);
  unsubscribe();
  stop();
  browser.setSystem(true);
  browser.storageEvent(THEME_STORAGE_KEY, 'dark');
  assert.equal(changes, 2);
  assert.equal(browser.dataset.theme, 'light');
});
