export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'keke_theme';

export const getThemePreference = (): ThemePreference => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore storage errors
  }
  return 'system';
};

export const applyTheme = (preference: ThemePreference): void => {
  const root = document.documentElement;
  const prefersDark = typeof window !== 'undefined'
    && window.matchMedia
    && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;

  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#0B1210' : '#047857');
  }
};

export const setThemePreference = (preference: ThemePreference): void => {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // ignore storage errors
  }
  applyTheme(preference);
};

export const initTheme = (): void => {
  applyTheme(getThemePreference());
  if (typeof window !== 'undefined' && window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => {
      if (getThemePreference() === 'system') {
        applyTheme('system');
      }
    };
    media.addEventListener?.('change', listener);
  }
};
