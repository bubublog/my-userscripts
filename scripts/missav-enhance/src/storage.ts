import type { ActressRef, CollectionEntry, DailyBucket, FollowEntry, FollowLock, HistoryEntry, PlaylistRule, ResumeEntry, Settings, SubtitleCacheEntry, SubtitleFormat } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { DEFAULT_SETTINGS, FOLLOW_COOLDOWN_HOURS } from './types.ts';

export const STORAGE_KEYS = {
  settings: 'mve:v1:settings',
  resume: 'mve:v1:resume',
  history: 'mve:v1:history',
  dailyIndex: 'mve:v1:daily:index',
  dailyPrefix: 'mve:v1:daily:',
  collections: 'mve:v1:collections',
  playlists: 'mve:v1:playlists',
  follows: 'mve:v1:follows',
  followLock: 'mve:v1:followLock',
  followBackoffUntil: 'mve:v1:followBackoffUntil',
  subtitleCache: 'mve:v1:subtitleCache',
  webdavConfig: 'mve:v1:webdavConfig',
  syncMeta: 'mve:v1:syncMeta',
} as const;

export const RESUME_MAX_ENTRIES = 500;
export const DAILY_MONTH_KEEP = 13;
export const SAVE_INTERVAL_MS = 20_000;
export const SUBTITLE_MAX_ENTRIES = 20;
export const SUBTITLE_ITEM_MAX_BYTES = 512 * 1024;
export const STORAGE_WARN_BYTES = 5 * 1024 * 1024;
export const FOLLOW_LOCK_TTL_MS = 120_000;

export function dailyBucketKey(month: string): string { return `${STORAGE_KEYS.dailyPrefix}${month}`; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function clampStep(value: unknown, fallback: number, max: number): number {
  return typeof value !== 'number' || !Number.isFinite(value) || value <= 0 ? fallback : Math.min(max, Math.max(1, Math.round(value)));
}
function num(v: unknown, fb = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : fb; }
function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, maxLength) : '';
}
export function isSafeKey(key: string): boolean { return key !== '__proto__' && key !== 'prototype' && key !== 'constructor'; }
export function putOwn<T>(target: Record<string, T>, key: string, value: T): void {
  if (isSafeKey(key)) Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}
export function utf8ByteLength(text: string): number {
  try { return new TextEncoder().encode(text).byteLength; } catch { return text.length * 2; }
}

export function sanitizeStringList(value: unknown, maxItems: number, maxLength = 60): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = cleanText(item, maxLength);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function sanitizeActressList(value: unknown): ActressRef[] {
  if (!Array.isArray(value)) return [];
  const out: ActressRef[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = cleanText(item.name, 60);
    const slug = cleanText(item.slug, 100).toLowerCase();
    const key = slug || name.toLowerCase();
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, slug });
    if (out.length >= 20) break;
  }
  return out;
}

export function sanitizeSettings(raw: unknown): Settings {
  const obj = isRecord(raw) ? raw : {};
  const bool = (k: keyof Settings): boolean => typeof obj[k] === 'boolean' ? obj[k] as boolean : DEFAULT_SETTINGS[k] as boolean;
  const cooldown = num(obj.followCooldownHours, DEFAULT_SETTINGS.followCooldownHours);
  return {
    seekStep: clampStep(obj.seekStep, DEFAULT_SETTINGS.seekStep, 300),
    seekLargeStep: clampStep(obj.seekLargeStep, DEFAULT_SETTINGS.seekLargeStep, 600),
    keepPlayingInBackground: bool('keepPlayingInBackground'),
    preventAccidentalClick: bool('preventAccidentalClick'),
    autoResume: bool('autoResume'),
    followAutoRefresh: bool('followAutoRefresh'),
    followCooldownHours: FOLLOW_COOLDOWN_HOURS.includes(cooldown) ? cooldown : DEFAULT_SETTINGS.followCooldownHours,
  };
}

function isResumeEntry(value: unknown): value is ResumeEntry {
  if (!isRecord(value)) return false;
  return typeof value.movieId === 'string' && value.movieId.length > 0
    && typeof value.slug === 'string' && value.slug.length > 0 && typeof value.title === 'string'
    && typeof value.time === 'number' && Number.isFinite(value.time) && value.time >= 0
    && typeof value.duration === 'number' && Number.isFinite(value.duration) && value.duration >= 0
    && typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt);
}

export function pruneResumeEntries(entries: Record<string, ResumeEntry>, maxEntries = RESUME_MAX_ENTRIES): Record<string, ResumeEntry> {
  const limit = Math.max(0, Math.floor(maxEntries));
  const keys = Object.keys(entries);
  const result: Record<string, ResumeEntry> = {};
  if (keys.length <= limit) {
    for (const key of keys) result[key] = entries[key];
    return result;
  }
  const sorted = keys.sort((a, b) => ((entries[b]?.updatedAt ?? 0) - (entries[a]?.updatedAt ?? 0)) || (a < b ? -1 : a > b ? 1 : 0));
  for (const key of sorted.slice(0, limit)) result[key] = entries[key];
  return result;
}

export function loadResumeMap(): Record<string, ResumeEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.resume, {});
  const clean: Record<string, ResumeEntry> = {};
  if (isRecord(raw)) for (const [key, value] of Object.entries(raw)) if (isSafeKey(key) && isResumeEntry(value)) clean[key] = { ...value };
  return clean;
}
export function getResumeEntry(resumeKey: string): ResumeEntry | null { return resumeKey ? loadResumeMap()[resumeKey] ?? null : null; }
export function saveResumeEntry(resumeKey: string, entry: ResumeEntry): void {
  if (!resumeKey || !isSafeKey(resumeKey) || !isResumeEntry(entry)) return;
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

export function mergeHistoryEntry(existing: HistoryEntry | null, update: {
  movieId: string; slug: string; title: string; addedSec: number; completed: boolean; now: number;
  actresses?: ActressRef[]; tags?: string[]; maker?: string;
}): HistoryEntry {
  const delta = Number.isFinite(update.addedSec) && update.addedSec > 0 ? update.addedSec : 0;
  const priorSec = existing && Number.isFinite(existing.watchedSec) && existing.watchedSec >= 0 ? existing.watchedSec : 0;
  return {
    movieId: update.movieId,
    slug: update.slug,
    title: update.title || existing?.title || update.slug,
    watchedSec: priorSec + delta,
    completed: Boolean(existing?.completed || update.completed),
    firstWatchedAt: existing && Number.isFinite(existing.firstWatchedAt) ? existing.firstWatchedAt : update.now,
    lastWatchedAt: update.now,
    actresses: sanitizeActressList([...(existing?.actresses ?? []), ...(update.actresses ?? [])]),
    tags: sanitizeStringList([...(existing?.tags ?? []), ...(update.tags ?? [])], 40),
    maker: cleanText(update.maker, 100) || cleanText(existing?.maker, 100),
  };
}

export function sanitizeHistoryEntry(movieId: string, raw: Record<string, unknown>): HistoryEntry | null {
  const slug = cleanText(raw.slug, 200);
  if (!slug) return null;
  return {
    movieId: cleanText(raw.movieId, 80) || movieId || slug, slug, title: cleanText(raw.title, 200) || slug,
    watchedSec: Math.max(0, num(raw.watchedSec)), completed: Boolean(raw.completed),
    firstWatchedAt: Math.max(0, num(raw.firstWatchedAt)), lastWatchedAt: Math.max(0, num(raw.lastWatchedAt)),
    actresses: sanitizeActressList(raw.actresses), tags: sanitizeStringList(raw.tags, 40), maker: cleanText(raw.maker, 100),
  };
}

export function loadHistoryMap(): Record<string, HistoryEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.history, {});
  const clean: Record<string, HistoryEntry> = {};
  if (isRecord(raw)) for (const [key, value] of Object.entries(raw)) {
    if (!isSafeKey(key) || !isRecord(value)) continue;
    const entry = sanitizeHistoryEntry(key, value);
    if (entry) putOwn(clean, entry.movieId, entry);
  }
  return clean;
}
export function saveHistoryMap(map: Record<string, HistoryEntry>): void { gmSet(STORAGE_KEYS.history, map); }

export function recordHistoryWatch(update: { movieId: string; slug: string; title: string; addedSec: number; completed: boolean; actresses?: ActressRef[]; tags?: string[]; maker?: string }, now = Date.now()): void {
  if (!update.movieId || !isSafeKey(update.movieId)) return;
  const raw = gmGet<unknown>(STORAGE_KEYS.history, {});
  const map: Record<string, HistoryEntry> = isRecord(raw) ? { ...(raw as Record<string, HistoryEntry>) } : {};
  const priorRaw = map[update.movieId];
  const prior = isRecord(priorRaw) ? sanitizeHistoryEntry(update.movieId, priorRaw as unknown as Record<string, unknown>) : null;
  putOwn(map, update.movieId, mergeHistoryEntry(prior, { ...update, now }));
  gmSet(STORAGE_KEYS.history, map);
}
export function loadHistoryEntry(movieId: string): HistoryEntry | null {
  const raw = gmGet<unknown>(STORAGE_KEYS.history, {});
  if (!isRecord(raw) || !isSafeKey(movieId) || !isRecord(raw[movieId])) return null;
  return sanitizeHistoryEntry(movieId, raw[movieId] as Record<string, unknown>);
}

export function formatDayKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}
export function formatMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
export const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export function monthCutoffKey(now: Date, keepMonths = DAILY_MONTH_KEEP): string {
  return formatMonthKey(new Date(now.getFullYear(), now.getMonth() - (Math.max(1, Math.floor(keepMonths)) - 1), 1));
}
export function recentMonthKeys(now: Date, keepMonths = DAILY_MONTH_KEEP): string[] {
  const count = Math.max(1, Math.floor(keepMonths));
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) keys.push(formatMonthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return keys;
}
export function pruneMonthIndex(index: readonly string[], now: Date, keepMonths = DAILY_MONTH_KEEP): { kept: string[]; removed: string[] } {
  const cutoff = monthCutoffKey(now, keepMonths);
  const unique = Array.from(new Set(index.filter((m) => MONTH_KEY_RE.test(m)))).sort();
  return { kept: unique.filter((m) => m >= cutoff), removed: unique.filter((m) => m < cutoff) };
}
function sanitizeDailyBucket(raw: unknown): DailyBucket {
  if (!isRecord(raw)) return {};
  const bucket: DailyBucket = {};
  for (const [day, value] of Object.entries(raw)) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) bucket[day] = value;
  return bucket;
}
export function addDailySeconds(bucket: DailyBucket, dayKey: string, seconds: number): DailyBucket {
  const next = { ...bucket };
  next[dayKey] = (next[dayKey] ?? 0) + (Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
  return next;
}
export function maintainDailyIndex(now: Date): { kept: string[]; removed: string[] } {
  const raw = gmGet<unknown>(STORAGE_KEYS.dailyIndex, []);
  const index = Array.isArray(raw) ? raw.filter((m): m is string => typeof m === 'string') : [];
  const result = pruneMonthIndex(index, now, DAILY_MONTH_KEEP);
  for (const month of result.removed) gmSet(dailyBucketKey(month), null);
  const current = formatMonthKey(now);
  if (!result.kept.includes(current)) result.kept.push(current);
  result.kept.sort();
  gmSet(STORAGE_KEYS.dailyIndex, result.kept);
  return result;
}
export function recordDailyWatch(seconds: number, now: Date = new Date()): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const bucketKey = dailyBucketKey(formatMonthKey(now));
  const bucket = sanitizeDailyBucket(gmGet<unknown>(bucketKey, {}));
  gmSet(bucketKey, addDailySeconds(bucket, formatDayKey(now), seconds));
  maintainDailyIndex(now);
}
export function loadSettings(): Settings { return sanitizeSettings(gmGet<unknown>(STORAGE_KEYS.settings, DEFAULT_SETTINGS)); }
export function saveSettings(settings: Settings): Settings {
  const clean = sanitizeSettings(settings);
  gmSet(STORAGE_KEYS.settings, clean);
  return clean;
}

export class WatchTimeAccumulator {
  private lastTimestamp: number | null = null;
  private lastActive = false;
  private remainderMs = 0;
  private readonly maxGapMs: number;
  constructor(maxGapMs = 3000) { this.maxGapMs = maxGapMs; }
  sample(isActive: boolean, timestampMs: number): number {
    if (!Number.isFinite(timestampMs)) return 0;
    let wholeSeconds = 0;
    if (this.lastTimestamp !== null) {
      const rawDelta = timestampMs - this.lastTimestamp;
      if (this.lastActive && Number.isFinite(rawDelta) && rawDelta > 0) {
        this.remainderMs += Math.min(rawDelta, this.maxGapMs);
        const gained = Math.floor(this.remainderMs / 1000);
        if (gained > 0) { wholeSeconds = gained; this.remainderMs -= gained * 1000; }
      }
    }
    this.lastTimestamp = timestampMs;
    this.lastActive = isActive;
    return wholeSeconds;
  }
  reset(): void { this.lastTimestamp = null; this.lastActive = false; this.remainderMs = 0; }
}

export function clampRating(value: unknown): number {
  return typeof value !== 'number' || !Number.isFinite(value) ? 0 : Math.min(5, Math.max(0, Math.round(value * 2) / 2));
}

export function sanitizeCollectionEntry(raw: unknown, fallbackId = ''): CollectionEntry | null {
  if (!isRecord(raw)) return null;
  const movieId = cleanText(raw.movieId, 80) || cleanText(fallbackId, 80);
  if (!movieId || !isSafeKey(movieId)) return null;
  const entry: CollectionEntry = {
    movieId, slug: cleanText(raw.slug, 200) || movieId.toLowerCase(), title: cleanText(raw.title, 200) || movieId,
    actresses: sanitizeActressList(raw.actresses), tags: sanitizeStringList(raw.tags, 40), maker: cleanText(raw.maker, 100),
    favorited: Boolean(raw.favorited), rating: clampRating(raw.rating), customTags: sanitizeStringList(raw.customTags, 30),
    note: typeof raw.note === 'string' ? raw.note.slice(0, 4000) : '', updatedAt: Math.max(0, num(raw.updatedAt)),
  };
  const tomb = num(raw.deletedAt);
  if (tomb > 0) entry.deletedAt = tomb;
  return entry;
}

export function loadCollectionsMap(includeDeleted = false): Record<string, CollectionEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.collections, {});
  const clean: Record<string, CollectionEntry> = {};
  if (isRecord(raw)) for (const [key, value] of Object.entries(raw)) {
    const entry = isSafeKey(key) ? sanitizeCollectionEntry(value, key) : null;
    if (entry && (includeDeleted || !entry.deletedAt)) putOwn(clean, entry.movieId, entry);
  }
  return clean;
}
export function saveCollectionsMap(map: Record<string, CollectionEntry>): void { gmSet(STORAGE_KEYS.collections, map); }
export function getCollectionEntry(movieId: string, includeDeleted = true): CollectionEntry | null {
  return movieId && isSafeKey(movieId) ? loadCollectionsMap(includeDeleted)[movieId] ?? null : null;
}
export function saveCollectionEntry(entry: CollectionEntry): CollectionEntry | null {
  const clean = sanitizeCollectionEntry(entry, entry.movieId);
  if (!clean) return null;
  const map = loadCollectionsMap(true);
  putOwn(map, clean.movieId, clean);
  saveCollectionsMap(map);
  return clean;
}
export function softDeleteCollection(movieId: string, now = Date.now()): void {
  const existing = getCollectionEntry(movieId, true);
  if (existing) saveCollectionEntry({ ...existing, favorited: false, updatedAt: now, deletedAt: now });
}

const PLAYLIST_SORTS = new Set(['updatedDesc', 'watchedDesc', 'ratingDesc', 'titleAsc']);
export function sanitizePlaylistRule(raw: unknown): PlaylistRule | null {
  if (!isRecord(raw)) return null;
  const id = cleanText(raw.id, 80);
  if (!id) return null;
  const sort = typeof raw.sort === 'string' && PLAYLIST_SORTS.has(raw.sort) ? raw.sort as PlaylistRule['sort'] : 'updatedDesc';
  return { id, name: cleanText(raw.name, 80) || '未命名片单', keyword: cleanText(raw.keyword, 120),
    onlyFavorited: Boolean(raw.onlyFavorited), onlyWatched: Boolean(raw.onlyWatched), minRating: clampRating(raw.minRating),
    tags: sanitizeStringList(raw.tags, 20), actress: cleanText(raw.actress, 80), sort, updatedAt: Math.max(0, num(raw.updatedAt)) };
}
export function loadPlaylists(): PlaylistRule[] {
  const raw = gmGet<unknown>(STORAGE_KEYS.playlists, []);
  if (!Array.isArray(raw)) return [];
  const out: PlaylistRule[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const rule = sanitizePlaylistRule(item);
    if (!rule || seen.has(rule.id)) continue;
    seen.add(rule.id);
    out.push(rule);
  }
  return out;
}
export function savePlaylists(rules: readonly PlaylistRule[]): void {
  const clean: PlaylistRule[] = [];
  const seen = new Set<string>();
  for (const item of rules.slice(0, 100)) {
    const rule = sanitizePlaylistRule(item);
    if (!rule || seen.has(rule.id)) continue;
    seen.add(rule.id);
    clean.push(rule);
  }
  gmSet(STORAGE_KEYS.playlists, clean);
}

export function sanitizeFollowEntry(raw: unknown, fallbackSlug = ''): FollowEntry | null {
  if (!isRecord(raw)) return null;
  const slug = (cleanText(raw.slug, 100) || cleanText(fallbackSlug, 100)).toLowerCase();
  if (!slug || !isSafeKey(slug)) return null;
  const rawPath = cleanText(raw.path, 300) || `/actresses/${encodeURIComponent(slug)}`;
  if (!rawPath.startsWith('/') || rawPath.startsWith('//') || !rawPath.toLowerCase().includes('/actresses/')) return null;
  const entry: FollowEntry = { slug, name: cleanText(raw.name, 80) || slug, path: rawPath,
    knownIds: sanitizeStringList(raw.knownIds, 500, 80), unreadIds: sanitizeStringList(raw.unreadIds, 200, 80),
    lastCheckedAt: Math.max(0, num(raw.lastCheckedAt)), updatedAt: Math.max(0, num(raw.updatedAt)) };
  const tomb = num(raw.deletedAt);
  if (tomb > 0) entry.deletedAt = tomb;
  return entry;
}
export function loadFollowsMap(includeDeleted = false): Record<string, FollowEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.follows, {});
  const clean: Record<string, FollowEntry> = {};
  if (isRecord(raw)) for (const [key, value] of Object.entries(raw)) {
    const entry = isSafeKey(key) ? sanitizeFollowEntry(value, key) : null;
    if (entry && (includeDeleted || !entry.deletedAt)) putOwn(clean, entry.slug, entry);
  }
  return clean;
}
export function saveFollowsMap(map: Record<string, FollowEntry>): void { gmSet(STORAGE_KEYS.follows, map); }
export function saveFollowEntry(entry: FollowEntry): void {
  const clean = sanitizeFollowEntry(entry);
  if (!clean) return;
  const map = loadFollowsMap(true);
  putOwn(map, clean.slug, clean);
  saveFollowsMap(map);
}
export function countUnreadFollows(): number {
  return getFollowsSnapshot().unreadCount;
}

export function isFollowLockActive(lock: unknown, now: number, requesterOwner?: string): boolean {
  if (!isRecord(lock) || typeof lock.expiresAt !== 'number' || !Number.isFinite(lock.expiresAt) || lock.expiresAt <= now) return false;
  return !(requesterOwner !== undefined && lock.owner === requesterOwner);
}
export function tryAcquireFollowLock(owner: string, now = Date.now(), ttlMs = FOLLOW_LOCK_TTL_MS): boolean {
  if (!owner) return false;
  if (isFollowLockActive(gmGet<unknown>(STORAGE_KEYS.followLock, null), now, owner)) return false;
  const next: FollowLock = { owner, expiresAt: now + Math.max(1000, ttlMs) };
  gmSet(STORAGE_KEYS.followLock, next);
  return true;
}
export function extendFollowLock(owner: string, now = Date.now(), ttlMs = FOLLOW_LOCK_TTL_MS): void {
  const current = gmGet<unknown>(STORAGE_KEYS.followLock, null);
  if (isRecord(current) && current.owner === owner) gmSet(STORAGE_KEYS.followLock, { owner, expiresAt: now + ttlMs } satisfies FollowLock);
}
export function releaseFollowLock(owner?: string): void {
  const current = gmGet<unknown>(STORAGE_KEYS.followLock, null);
  if (!owner || (isRecord(current) && current.owner === owner)) gmSet(STORAGE_KEYS.followLock, null);
}
export function getFollowBackoffUntil(): number { return Math.max(0, num(gmGet<unknown>(STORAGE_KEYS.followBackoffUntil, 0))); }
export function setFollowBackoffUntil(until: number): void { gmSet(STORAGE_KEYS.followBackoffUntil, Number.isFinite(until) && until > 0 ? until : 0); }

const SUBTITLE_FORMATS = new Set(['vtt', 'srt', 'ass', 'ssa']);
export function sanitizeSubtitleCacheEntry(raw: unknown, fallbackId = ''): SubtitleCacheEntry | null {
  if (!isRecord(raw)) return null;
  const movieId = cleanText(raw.movieId, 80) || cleanText(fallbackId, 80);
  const format = typeof raw.format === 'string' ? raw.format.toLowerCase() : '';
  if (!movieId || !isSafeKey(movieId) || !SUBTITLE_FORMATS.has(format) || typeof raw.content !== 'string') return null;
  if (utf8ByteLength(raw.content) > SUBTITLE_ITEM_MAX_BYTES) return null;
  return { movieId, fileName: cleanText(raw.fileName, 200) || `subtitle.${format}`, language: cleanText(raw.language, 40) || 'zh',
    format: format as SubtitleFormat, content: raw.content, offsetSec: Math.max(-3600, Math.min(3600, num(raw.offsetSec))),
    updatedAt: Math.max(0, num(raw.updatedAt)), lastUsedAt: Math.max(0, num(raw.lastUsedAt, num(raw.updatedAt))) };
}
export function pruneSubtitleCache(entries: Record<string, SubtitleCacheEntry>, maxEntries = SUBTITLE_MAX_ENTRIES, maxItemBytes = SUBTITLE_ITEM_MAX_BYTES): Record<string, SubtitleCacheEntry> {
  const valid = Object.entries(entries).filter(([k, v]) => isSafeKey(k) && v && typeof v.content === 'string' && utf8ByteLength(v.content) <= maxItemBytes).map(([, v]) => v);
  valid.sort((a, b) => ((b.lastUsedAt || b.updatedAt) - (a.lastUsedAt || a.updatedAt)) || (a.movieId < b.movieId ? -1 : 1));
  const out: Record<string, SubtitleCacheEntry> = {};
  for (const item of valid.slice(0, Math.max(0, Math.floor(maxEntries)))) putOwn(out, item.movieId, item);
  return out;
}
export function loadSubtitleCache(): Record<string, SubtitleCacheEntry> {
  const raw = gmGet<unknown>(STORAGE_KEYS.subtitleCache, {});
  const clean: Record<string, SubtitleCacheEntry> = {};
  if (isRecord(raw)) for (const [key, value] of Object.entries(raw)) {
    const entry = isSafeKey(key) ? sanitizeSubtitleCacheEntry(value, key) : null;
    if (entry) putOwn(clean, entry.movieId, entry);
  }
  return clean;
}
export function getSubtitleCacheEntry(movieId: string, touch = false): SubtitleCacheEntry | null {
  const map = loadSubtitleCache();
  const entry = map[movieId] ?? null;
  if (entry && touch) {
    entry.lastUsedAt = Date.now();
    gmSet(STORAGE_KEYS.subtitleCache, pruneSubtitleCache(map));
  }
  return entry ? { ...entry } : null;
}
export function saveSubtitleCacheEntry(entry: SubtitleCacheEntry): boolean {
  const clean = sanitizeSubtitleCacheEntry(entry, entry.movieId);
  if (!clean) return false;
  const map = loadSubtitleCache();
  putOwn(map, clean.movieId, clean);
  gmSet(STORAGE_KEYS.subtitleCache, pruneSubtitleCache(map));
  return true;
}
export function updateSubtitleCacheOffset(movieId: string, offsetSec: number): void {
  const entry = getSubtitleCacheEntry(movieId);
  if (!entry || !Number.isFinite(offsetSec)) return;
  entry.offsetSec = Math.max(-3600, Math.min(3600, Math.round(offsetSec * 100) / 100));
  entry.updatedAt = Date.now();
  saveSubtitleCacheEntry(entry);
}
export function deleteSubtitleCacheEntry(movieId: string): void {
  const map = loadSubtitleCache();
  if (!Object.prototype.hasOwnProperty.call(map, movieId)) return;
  delete map[movieId];
  gmSet(STORAGE_KEYS.subtitleCache, map);
}

export function loadRecentDailyBuckets(now = new Date()): Record<string, DailyBucket> {
  const indexRaw = gmGet<unknown>(STORAGE_KEYS.dailyIndex, []);
  const fromIndex = Array.isArray(indexRaw) ? indexRaw.filter((m): m is string => typeof m === 'string' && MONTH_KEY_RE.test(m)) : [];
  const months = Array.from(new Set([...fromIndex, ...recentMonthKeys(now, DAILY_MONTH_KEEP)])).sort();
  const cutoff = monthCutoffKey(now, DAILY_MONTH_KEEP);
  const buckets: Record<string, DailyBucket> = {};
  for (const month of months) if (month >= cutoff) putOwn(buckets, month, sanitizeDailyBucket(gmGet<unknown>(dailyBucketKey(month), {})));
  return buckets;
}
export function estimateStorageBytes(): number {
  let total = 0;
  const add = (key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    try { total += utf8ByteLength(key) + utf8ByteLength(JSON.stringify(value)); } catch { total += utf8ByteLength(key) + 1024; }
  };
  for (const key of [STORAGE_KEYS.settings, STORAGE_KEYS.resume, STORAGE_KEYS.history, STORAGE_KEYS.dailyIndex,
    STORAGE_KEYS.collections, STORAGE_KEYS.playlists, STORAGE_KEYS.follows, STORAGE_KEYS.followLock,
    STORAGE_KEYS.followBackoffUntil, STORAGE_KEYS.subtitleCache]) add(key, gmGet<unknown>(key, undefined));
  for (const [month, bucket] of Object.entries(loadRecentDailyBuckets())) add(dailyBucketKey(month), bucket);
  return total;
}

export function gmGet<T>(key: string, fallback: T): T {
  try {
    if (typeof GM_getValue === 'function') {
      const value = GM_getValue<T>(key, fallback);
      return value === undefined || value === null ? fallback : value;
    }
  } catch { /* storage read best-effort */ }
  return fallback;
}

// Read-only badge/launcher snapshots of the 3 GM tables; callers must not mutate returned maps.
interface FollowsSnapshot { unreadIds: Set<string>; unreadCount: number }
let historySnapshot: Record<string, HistoryEntry> | null = null;
let collectionsSnapshot: Record<string, CollectionEntry> | null = null;
let followsSnapshot: FollowsSnapshot | null = null;

function getFollowsSnapshot(): FollowsSnapshot {
  if (!followsSnapshot) {
    const unreadIds = new Set<string>();
    let unreadCount = 0;
    for (const f of Object.values(loadFollowsMap(false))) {
      unreadCount += f.unreadIds.length;
      for (const id of f.unreadIds) unreadIds.add(id);
    }
    followsSnapshot = { unreadIds, unreadCount };
  }
  return followsSnapshot;
}

export function getLibraryBadgeSnapshot(): {
  history: Record<string, HistoryEntry>;
  collections: Record<string, CollectionEntry>;
  unreadIds: ReadonlySet<string>;
} {
  if (!historySnapshot) historySnapshot = loadHistoryMap();
  if (!collectionsSnapshot) collectionsSnapshot = loadCollectionsMap(false);
  return { history: historySnapshot, collections: collectionsSnapshot, unreadIds: getFollowsSnapshot().unreadIds };
}

export function invalidateLibrarySnapshots(): void {
  historySnapshot = null;
  collectionsSnapshot = null;
  followsSnapshot = null;
}

export function gmSet(key: string, value: unknown): void {
  if (key === STORAGE_KEYS.history) historySnapshot = null;
  else if (key === STORAGE_KEYS.collections) collectionsSnapshot = null;
  else if (key === STORAGE_KEYS.follows) followsSnapshot = null;
  try { if (typeof GM_setValue === 'function') GM_setValue(key, value); } catch { /* storage write best-effort */ }
}
