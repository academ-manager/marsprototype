// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const open = async (saved) => {
  vi.resetModules(); // a fresh page load
  if (saved) localStorage.setItem('i18nextLng', saved);
  const { default: i18n, i18nReady } = await import('./i18n');
  await i18nReady;
  return i18n;
};

describe('language of the site', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it.each(['uz', 'en', 'ru'])('keeps %s after the page is reloaded', async (code) => {
    const i18n = await open(code);
    expect(i18n.resolvedLanguage).toBe(code);
    expect(localStorage.getItem('i18nextLng')).toBe(code);
    expect(i18n.exists('common.save', { lng: code, fallbackLng: [] })).toBe(true);
  });

  it.each([['en-US', 'en'], ['uz-UZ', 'uz'], ['fr-FR', 'ru']])('first visit with a %s browser opens in %s', async (browser, code) => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue([browser]);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
    expect((await open()).resolvedLanguage).toBe(code);
  });

  it('keeps a language chosen with the switch', async () => {
    await (await open('ru')).changeLanguage('uz');
    expect((await open()).resolvedLanguage).toBe('uz');
  });
});
