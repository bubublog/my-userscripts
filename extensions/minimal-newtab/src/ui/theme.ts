import type { ThemeMode } from '../core/types.ts';

export const THEME_CYCLE: readonly ThemeMode[] = ['system', 'light', 'dark'];

export const THEME_LABELS: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
};

export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): 'light' | 'dark' {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return systemPrefersDark ? 'dark' : 'light';
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const index = THEME_CYCLE.indexOf(mode);
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length]!;
}

export function applyThemeToDocument(mode: ThemeMode, systemPrefersDark: boolean): void {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(mode, systemPrefersDark);
  root.dataset.themeMode = mode;
}
