import type { QualityMode, YtEnhanceConfig } from './types';

export const CONFIG_STORAGE_KEY = 'yt_enhance_config_v1';
export const CONFIG_VERSION = 1;
export const MIN_PLAYBACK_RATE = 0.25;
export const MAX_PLAYBACK_RATE = 4;

export const DEFAULT_CONFIG: YtEnhanceConfig = {
  configVersion: CONFIG_VERSION,
  hideShorts: true,
  redirectShortsToWatch: true,
  hideEndscreen: true,
  hideWatermark: true,
  hideHomeNoise: true,
  homeItemsPerRow: 5,
  disableHoverPreview: false,
  autoExpandDescription: false,
  hideSidebarRelated: false,
  hideComments: false,
  disableAutoplay: false,
  qualityMode: 'highest',
  preferPremium1080: true,
  forceOriginalAudio: true,
  autoChineseSubtitles: true,
  autoTranslateSubtitles: true,
  autoTheaterMode: true,
  rememberPlaybackRate: true,
  savedPlaybackRate: 1,
  dismissContinueWatching: true,
  preventBackgroundPause: true,
  convertStatsSpeed: true,
};

const QUALITY_MODES: readonly QualityMode[] = ['off', 'highest', 'hd2160', 'hd1440', 'hd1080', 'hd720'];
const BOOL_KEYS = [
  'hideShorts',
  'redirectShortsToWatch',
  'hideEndscreen',
  'hideWatermark',
  'hideHomeNoise',
  'disableHoverPreview',
  'autoExpandDescription',
  'hideSidebarRelated',
  'hideComments',
  'disableAutoplay',
  'preferPremium1080',
  'forceOriginalAudio',
  'autoChineseSubtitles',
  'autoTranslateSubtitles',
  'autoTheaterMode',
  'rememberPlaybackRate',
  'dismissContinueWatching',
  'preventBackgroundPause',
  'convertStatsSpeed',
] as const;

function clampHomeItemsPerRow(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CONFIG.homeItemsPerRow;
  if (value <= 0) return 0;
  return Math.min(6, Math.max(3, Math.round(value)));
}

export function clampPlaybackRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CONFIG.savedPlaybackRate;
  return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, value));
}

export function sanitizeConfig(input: unknown): YtEnhanceConfig {
  const next: YtEnhanceConfig = { ...DEFAULT_CONFIG };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return next;
  const raw = input as Record<string, unknown>;

  for (const key of BOOL_KEYS) {
    if (typeof raw[key] === 'boolean') next[key] = raw[key] as boolean;
  }
  if (typeof raw.qualityMode === 'string' && (QUALITY_MODES as readonly string[]).includes(raw.qualityMode)) {
    next.qualityMode = raw.qualityMode as QualityMode;
  }
  next.homeItemsPerRow = clampHomeItemsPerRow(raw.homeItemsPerRow);
  next.savedPlaybackRate = clampPlaybackRate(raw.savedPlaybackRate);
  next.configVersion = CONFIG_VERSION;
  return next;
}

export function parseConfigJson(rawJson: string | null): YtEnhanceConfig {
  if (!rawJson) return { ...DEFAULT_CONFIG };
  try {
    return sanitizeConfig(JSON.parse(rawJson) as unknown);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

// 隐私模式或存储禁用时退化为内存态，保证当前会话内开关仍可用。
let memoryConfig: YtEnhanceConfig = { ...DEFAULT_CONFIG };

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadConfig(): YtEnhanceConfig {
  const storage = getStorage();
  if (!storage) return { ...memoryConfig };
  try {
    const raw = storage.getItem(CONFIG_STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_CONFIG };
    memoryConfig = parseConfigJson(raw);
    return { ...memoryConfig };
  } catch {
    return { ...memoryConfig };
  }
}

export function saveConfig(config: YtEnhanceConfig): boolean {
  const clean = sanitizeConfig(config);
  memoryConfig = clean;
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}
