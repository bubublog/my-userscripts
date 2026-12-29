export const SCHEMA_VERSION = 1 as const;
export const STORAGE_KEY = 'minimalNewtabState';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface Settings {
  theme: ThemeMode;
  showClock: boolean;
  showSeconds: boolean;
  openInNewTab: boolean;
  bingWallpaperEnabled: boolean;
  activeEngineId: string;
  activeGroupId: string;
}

export interface SearchEngine {
  id: string;
  name: string;
  template: string;
}

export interface Shortcut {
  id: string;
  name: string;
  url: string;
  iconText?: string;
  backgroundColor?: string;
  iconData?: string;
  useFavicon: boolean;
}

export interface ShortcutGroup {
  id: string;
  name: string;
  shortcuts: Shortcut[];
}

export interface AppState {
  schemaVersion: typeof SCHEMA_VERSION;
  settings: Settings;
  groups: ShortcutGroup[];
  searchEngines: SearchEngine[];
}

export interface ShortcutInput {
  name: string;
  url: string;
  iconText?: string;
  backgroundColor?: string;
  iconData?: string;
  useFavicon?: boolean;
}

export type OpenTarget = 'current' | 'new';
