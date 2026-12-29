import type { DailyBucket, HistoryEntry, ResumeEntry, Settings } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { DEFAULT_SETTINGS } from './types.ts';

export const STORAGE_KEYS = {
  settings: 'mve:v1:settings',
  resume: 'mve:v1:resume',
  history: 'mve:v1:history',
  dailyIndex: 'mve:v1:daily:index',
  dailyPrefix: 'mve:v1:daily:',
} as const;

export const RESUME_MAX_ENTRIES = 500;
export const DAILY_MONTH_KEEP = 13;
export const SAVE_INTERVAL_MS = 20_000;

export function dailyBucketKey(month: string): string {
  return `${STORAGE_KEYS.dailyPrefix}${month}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampStep(value: unknown, fallback: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.round(value)));
}

export function sanitizeSettings(raw: unknown): Settings {
  const obj = isRecord(raw) ? raw : {};
  return {
    seekStep: clampStep(obj.seekStep, DEFAULT_SETTINGS.seekStep, 300),
    seekLargeStep: clampStep(obj.seekLargeStep, DEFAULT_SETTINGS.seekLargeStep, 600),
    keepPlayingInBackground: typeof obj.keepPlayingInBackground === 'boolean'
      ? obj.keepPlayingInBackground : DEFAULT_SETTINGS.keepPlayingInBackground,
    preventAccidentalClick: typeof obj.preventAccidentalClick === 'boolean'
      ? obj.preventAccidentalClick : DEFAULT_SETTINGS.preventAccidentalClick,
    autoResume: typeof obj.autoResume === 'boolean'
      ? obj.autoResume : DEFAULT_SETTINGS.autoResume,
  };
}

function isResumeEntry(value: unknown): value is ResumeEntry {
  if (!isRecord(value)) return false;
  return typeof value.movieId === 'string' && value.movieId.length > 0
    && typeof value.slug === 'string' && value.slug.length > 0
    && typeof value.title === 'string'
    && typeof value.time === 'number' && Number.isFinite(value.time) && value.time >= 0
    && typeof value.duration === 'number' && Number.isFinite(value.duration) && value.duration >= 0
    && typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt);
}

export function pruneResumeEntries(
  entries: Record<string, ResumeEntry>,
  maxEntries = RESUME_MAX_ENTRIES,
): Record<string, ResumeEntry> {
  const limit = Math.max(0, Math.floor(maxEntries));
  const keys = Object.keys(entries);
  const result: Record<string, ResumeEntry> = {};
  if (keys.length <= limit) {
    for (const key of keys) result[key] = entries[key];
    return result;
  }
  const sorted = keys.sort((a, b) => {
    const diff = (entries[b]?.updatedAt ?? 0) - (entries[a]?.updatedAt ?? 0);
    if (diff !== 0) return diff;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  for (const key of sorted.slice(0, limit)) result[key] = entries[key];
  return result;
}

export function loadResumeMap(): Record<string, ResumeEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.resume, {});
  if (!isRecord(raw)) return {};
  const clean: Record<string, ResumeEntry> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isResumeEntry(value)) clean[key] = { ...value };
  }
  return clean;
}

export function getResumeEntry(resumeKey: string): ResumeEntry | null {
  if (!resumeKey) return null;
  return loadResumeMap()[resumeKey] ?? null;
}

export function saveResumeEntry(resumeKey: string, entry: ResumeEntry): void {
  if (!resumeKey || !isResumeEntry(entry)) return;
  const map = loadResumeMap();
  map[resumeKey] = { ...entry };
  gmSet(STORAGE_KEYS.resume, pruneResumeEntries(map, RESUME_MAX_ENTRIES));
}

export function deleteResumeEntry(resumeKey: string): void {
  if (!resumeKey) return;
  const map = loadResumeMap();
  if (!(resumeKey in map)) return;
  delete map[resumeKey];
  gmSet(STORAGE_KEYS.resume, map);
}

export function mergeHistoryEntry(
  existing: HistoryEntry | null,
  update: {
    movieId: string;
    slug: string;
    title: string;
    addedSec: number;
    completed: boolean;
    now: number;
  },
): HistoryEntry {
  const delta = Number.isFinite(update.addedSec) && update.addedSec > 0 ? update.addedSec : 0;
  const priorSec = existing && Number.isFinite(existing.watchedSec) && existing.watchedSec >= 0
    ? existing.watchedSec : 0;
  const firstWatchedAt = existing && Number.isFinite(existing.firstWatchedAt)
    ? existing.firstWatchedAt : update.now;
  return {
    movieId: update.movieId,
    slug: update.slug,
    title: update.title,
    watchedSec: priorSec + delta,
    completed: Boolean(existing?.completed || update.completed),
    firstWatchedAt,
    lastWatchedAt: update.now,
  };
}

export function recordHistoryWatch(
  update: { movieId: string; slug: string; title: string; addedSec: number; completed: boolean },
  now = Date.now(),
): void {
  if (!update.movieId) return;
  const raw = gmGet<unknown>(STORAGE_KEYS.history, {});
  const map: Record<string, HistoryEntry> = isRecord(raw)
    ? (raw as Record<string, HistoryEntry>)
    : {};
  map[update.movieId] = mergeHistoryEntry(
    isRecord(map[update.movieId]) ? map[update.movieId] : null,
    { ...update, now },
  );
  gmSet(STORAGE_KEYS.history, map);
}

export function loadHistoryEntry(movieId: string): HistoryEntry | null {
  const raw = gmGet<unknown>(STORAGE_KEYS.history, {});
  if (!isRecord(raw) || !isRecord(raw[movieId])) return null;
  return raw[movieId] as unknown as HistoryEntry;
}

export function formatDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Local cutoff month string; current month + previous (keepMonths - 1) months are retained. */
export function monthCutoffKey(now: Date, keepMonths = DAILY_MONTH_KEEP): string {
  const count = Math.max(1, Math.floor(keepMonths));
  return formatMonthKey(new Date(now.getFullYear(), now.getMonth() - (count - 1), 1));
}

export function recentMonthKeys(now: Date, keepMonths = DAILY_MONTH_KEEP): string[] {
  const count = Math.max(1, Math.floor(keepMonths));
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    keys.push(formatMonthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }
  return keys;
}

export function pruneMonthIndex(
  index: readonly string[],
  now: Date,
  keepMonths = DAILY_MONTH_KEEP,
): { kept: string[]; removed: string[] } {
  const cutoff = monthCutoffKey(now, keepMonths);
  const unique = Array.from(new Set(index.filter((m) => MONTH_KEY_RE.test(m)))).sort();
  return {
    kept: unique.filter((m) => m >= cutoff),
    removed: unique.filter((m) => m < cutoff),
  };
}

function sanitizeDailyBucket(raw: unknown): DailyBucket {
  if (!isRecord(raw)) return {};
  const bucket: DailyBucket = {};
  for (const [day, value] of Object.entries(raw)) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) bucket[day] = value;
  }
  return bucket;
}

export function addDailySeconds(
  bucket: DailyBucket,
  dayKey: string,
  seconds: number,
): DailyBucket {
  const next = { ...bucket };
  const add = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  next[dayKey] = (next[dayKey] ?? 0) + add;
  return next;
}

export function maintainDailyIndex(now: Date): { kept: string[]; removed: string[] } {
  const raw = gmGet<unknown>(STORAGE_KEYS.dailyIndex, []);
  const index = Array.isArray(raw) ? raw.filter((m): m is string => typeof m === 'string') : [];
  const result = pruneMonthIndex(index, now, DAILY_MONTH_KEEP);
  for (const month of result.removed) {
    // Only GM_getValue / GM_setValue are granted: clear expired buckets via GM_setValue(null).
    gmSet(dailyBucketKey(month), null);
  }
  const current = formatMonthKey(now);
  if (!result.kept.includes(current)) result.kept.push(current);
  result.kept.sort();
  gmSet(STORAGE_KEYS.dailyIndex, result.kept);
  return result;
}

export function recordDailyWatch(seconds: number, now: Date = new Date()): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const bucketKey = dailyBucketKey(formatMonthKey(now));
  const day = formatDayKey(now);
  const bucket = sanitizeDailyBucket(gmGet<unknown>(bucketKey, {}));
  gmSet(bucketKey, addDailySeconds(bucket, day, seconds));
  maintainDailyIndex(now);
}

export function loadSettings(): Settings {
  return sanitizeSettings(gmGet<unknown>(STORAGE_KEYS.settings, DEFAULT_SETTINGS));
}

export function saveSettings(settings: Settings): Settings {
  const clean = sanitizeSettings(settings);
  gmSet(STORAGE_KEYS.settings, clean);
  return clean;
}

/**
 * Wall-clock accumulator for real playback time. Only intervals where the previous
 * sample was in an active playback state count; gaps after suspension are capped.
 * Whole seconds are emitted while sub-second remainders carry forward.
 */
export class WatchTimeAccumulator {
  private lastTimestamp: number | null = null;
  private lastActive = false;
  private remainderMs = 0;
  private readonly maxGapMs: number;

  constructor(maxGapMs = 3000) {
    this.maxGapMs = maxGapMs;
  }

  sample(isActive: boolean, timestampMs: number): number {
    if (!Number.isFinite(timestampMs)) return 0;
    let wholeSeconds = 0;
    if (this.lastTimestamp !== null) {
      const rawDelta = timestampMs - this.lastTimestamp;
      if (this.lastActive && Number.isFinite(rawDelta) && rawDelta > 0) {
        this.remainderMs += Math.min(rawDelta, this.maxGapMs);
        const gained = Math.floor(this.remainderMs / 1000);
        if (gained > 0) {
          wholeSeconds = gained;
          this.remainderMs -= gained * 1000;
        }
      }
    }
    this.lastTimestamp = timestampMs;
    this.lastActive = isActive;
    return wholeSeconds;
  }

  reset(): void {
    this.lastTimestamp = null;
    this.lastActive = false;
    this.remainderMs = 0;
  }
}

function gmGet<T>(key: string, fallback: T): T {
  try {
    if (typeof GM_getValue === 'function') {
      const value = GM_getValue<T>(key, fallback);
      return value === undefined || value === null ? fallback : value;
    }
  } catch {
    // Ignore storage read errors (quota, sandbox teardown).
  }
  return fallback;
}

function gmSet(key: string, value: unknown): void {
  try {
    if (typeof GM_setValue === 'function') GM_setValue(key, value);
  } catch {
    // Best-effort persistence; never break playback on quota errors.
  }
}
