import type { ActressRef, CollectionEntry, DailyBucket, FollowEntry, HistoryEntry, PlaylistRule, PlaylistSort, SubtitleCacheEntry } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { STORAGE_KEYS, clampRating, dailyBucketKey, formatDayKey, gmGet, gmSet, isSafeKey, loadCollectionsMap, loadFollowsMap, loadHistoryMap, loadPlaylists, loadRecentDailyBuckets, loadSubtitleCache, pruneSubtitleCache, putOwn, sanitizeCollectionEntry, sanitizeFollowEntry, sanitizeHistoryEntry, sanitizePlaylistRule, sanitizeStringList, sanitizeSubtitleCacheEntry, saveCollectionsMap, saveFollowsMap, saveHistoryMap, savePlaylists } from './storage.ts';

export interface HeatmapDay { date: string; seconds: number; level: 0 | 1 | 2 | 3 }
export interface HeatmapData { days: HeatmapDay[]; leadingEmpty: number; totalSec: number; activeDays: number; levelCounts: [number, number, number, number] }
export interface RankItem { label: string; slug?: string; count: number; watchedSec: number }
export interface LibraryStats {
  totalWatchedSec: number; watchedCount: number; favoritedCount: number; last365Sec: number;
  topActresses: RankItem[]; topTags: RankItem[]; topMakers: RankItem[];
}
export interface LibraryItem {
  movieId: string; slug: string; title: string; actresses: ActressRef[]; tags: string[]; customTags: string[]; maker: string;
  watched: boolean; watchedSec: number; lastWatchedAt: number; favorited: boolean; rating: number; note: string; updatedAt: number;
}

/** 4 levels: 0 = none, 1 = <=30m, 2 = <=60m, 3 = >60m. */
export function heatmapLevel(seconds: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds <= 1800 ? 1 : seconds <= 3600 ? 2 : 3;
}
function isValidDayKey(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
export function mergeDailyBuckets(buckets: Record<string, DailyBucket>): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const bucket of Object.values(buckets)) {
    if (!bucket || typeof bucket !== 'object') continue;
    for (const [day, sec] of Object.entries(bucket)) {
      if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0 && isValidDayKey(day)) merged[day] = (merged[day] ?? 0) + sec;
    }
  }
  return merged;
}
export function buildHeatmapData(dailySeconds: Record<string, number>, now = new Date(), days = 365): HeatmapData {
  const count = Math.max(1, Math.min(400, Math.floor(days)));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1));
  const levelCounts: [number, number, number, number] = [0, 0, 0, 0];
  const result: HeatmapDay[] = [];
  let totalSec = 0, activeDays = 0;
  for (let i = 0; i < count; i++) {
    const key = formatDayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const raw = dailySeconds[key];
    const seconds = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    const level = heatmapLevel(seconds);
    levelCounts[level] += 1;
    totalSec += seconds;
    if (seconds > 0) activeDays += 1;
    result.push({ date: key, seconds, level });
  }
  return { days: result, leadingEmpty: (start.getDay() + 6) % 7, totalSec, activeDays, levelCounts };
}

export function buildLibraryItems(history: Record<string, HistoryEntry>, collections: Record<string, CollectionEntry>): LibraryItem[] {
  const byId = new Map<string, LibraryItem>();
  const ensure = (movieId: string): LibraryItem => {
    let item = byId.get(movieId);
    if (!item) {
      item = { movieId, slug: '', title: movieId, actresses: [], tags: [], customTags: [], maker: '', watched: false,
        watchedSec: 0, lastWatchedAt: 0, favorited: false, rating: 0, note: '', updatedAt: 0 };
      byId.set(movieId, item);
    }
    return item;
  };
  for (const h of Object.values(history)) {
    if (!h?.movieId || !isSafeKey(h.movieId)) continue;
    const item = ensure(h.movieId);
    item.slug = h.slug; item.title = h.title || h.slug;
    item.actresses = h.actresses ? [...h.actresses] : []; item.tags = h.tags ? [...h.tags] : [];
    item.maker = h.maker ?? ''; item.watchedSec = Math.max(0, h.watchedSec || 0);
    item.watched = item.watchedSec > 0 || Boolean(h.completed);
    item.lastWatchedAt = h.lastWatchedAt || 0; item.updatedAt = item.lastWatchedAt;
  }
  for (const c of Object.values(collections)) {
    if (!c?.movieId || c.deletedAt || !isSafeKey(c.movieId)) continue;
    const item = ensure(c.movieId);
    if (c.slug) item.slug = c.slug;
    if (c.title) item.title = c.title;
    if (c.actresses.length) item.actresses = [...c.actresses];
    item.tags = Array.from(new Set([...item.tags, ...c.tags]));
    item.customTags = [...c.customTags];
    if (c.maker) item.maker = c.maker;
    item.favorited = Boolean(c.favorited); item.rating = c.rating; item.note = c.note;
    item.updatedAt = Math.max(item.updatedAt, c.updatedAt || 0);
  }
  return Array.from(byId.values());
}

export function aggregateLibraryStats(history: Record<string, HistoryEntry>, collections: Record<string, CollectionEntry>, dailySeconds: Record<string, number> = {}, now = new Date()): LibraryStats {
  const activeCols: Record<string, CollectionEntry> = {};
  for (const [k, v] of Object.entries(collections)) if (v && !v.deletedAt && isSafeKey(k)) activeCols[k] = v;
  const items = buildLibraryItems(history, activeCols);
  const actressMap = new Map<string, RankItem>(), tagMap = new Map<string, RankItem>(), makerMap = new Map<string, RankItem>();
  const bump = (map: Map<string, RankItem>, key: string, label: string, slug: string | undefined, sec: number): void => {
    const prev = map.get(key);
    if (prev) { prev.count += 1; prev.watchedSec += sec; } else map.set(key, { label, slug, count: 1, watchedSec: sec });
  };
  let totalWatchedSec = 0, watchedCount = 0;
  for (const item of items) {
    totalWatchedSec += item.watchedSec;
    if (item.watched) watchedCount += 1;
    const sa = new Set<string>(), st = new Set<string>();
    for (const a of item.actresses) {
      const k = a.slug || a.name.toLowerCase();
      if (!k || sa.has(k)) continue;
      sa.add(k); bump(actressMap, k, a.name, a.slug || undefined, item.watchedSec);
    }
    for (const t of [...item.tags, ...item.customTags]) {
      const k = t.toLowerCase();
      if (!k || st.has(k)) continue;
      st.add(k); bump(tagMap, k, t, undefined, item.watchedSec);
    }
    if (item.maker) bump(makerMap, item.maker.toLowerCase(), item.maker, undefined, item.watchedSec);
  }
  const top = (map: Map<string, RankItem>): RankItem[] => Array.from(map.values())
    .sort((a, b) => (b.count - a.count) || (b.watchedSec - a.watchedSec) || a.label.localeCompare(b.label)).slice(0, 10);
  return { totalWatchedSec, watchedCount, favoritedCount: Object.values(activeCols).filter((c) => c.favorited).length,
    last365Sec: buildHeatmapData(dailySeconds, now, 365).totalSec,
    topActresses: top(actressMap), topTags: top(tagMap), topMakers: top(makerMap) };
}

export function filterPlaylistItems(rule: PlaylistRule, items: readonly LibraryItem[]): LibraryItem[] {
  const keyword = rule.keyword.trim().toLowerCase();
  const reqTags = rule.tags.map((t) => t.toLowerCase()).filter(Boolean);
  const act = rule.actress.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (rule.onlyFavorited && !item.favorited) return false;
    if (rule.onlyWatched && !item.watched) return false;
    if (item.rating < rule.minRating) return false;
    if (act && !item.actresses.some((a) => a.name.toLowerCase().includes(act) || a.slug.toLowerCase().includes(act))) return false;
    if (reqTags.length) {
      const own = [...item.tags, ...item.customTags].map((t) => t.toLowerCase());
      if (!reqTags.every((t) => own.some((tag) => tag.includes(t)))) return false;
    }
    if (keyword) {
      const hay = [item.title, item.movieId, item.slug, item.maker, item.note, ...item.tags, ...item.customTags, ...item.actresses.map((a) => a.name)].join(' ').toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });
  const sorters: Record<PlaylistSort, (a: LibraryItem, b: LibraryItem) => number> = {
    updatedDesc: (a, b) => b.updatedAt - a.updatedAt,
    watchedDesc: (a, b) => b.watchedSec - a.watchedSec || b.lastWatchedAt - a.lastWatchedAt,
    ratingDesc: (a, b) => b.rating - a.rating || b.updatedAt - a.updatedAt,
    titleAsc: (a, b) => a.title.localeCompare(b.title),
  };
  return filtered.sort(sorters[rule.sort] ?? sorters.updatedDesc);
}

export function loadLibraryItems(): LibraryItem[] { return buildLibraryItems(loadHistoryMap(), loadCollectionsMap(false)); }

export function patchCollectionEntry(meta: { movieId: string; slug: string; title: string; actresses?: ActressRef[]; tags?: string[]; maker?: string }, patch: Partial<Pick<CollectionEntry, 'favorited' | 'rating' | 'customTags' | 'note'>>, now = Date.now()): CollectionEntry {
  const existing = loadCollectionsMap(true)[meta.movieId];
  return sanitizeCollectionEntry({ movieId: meta.movieId, slug: meta.slug || existing?.slug || meta.movieId.toLowerCase(),
    title: meta.title || existing?.title || meta.movieId, actresses: meta.actresses?.length ? meta.actresses : existing?.actresses ?? [],
    tags: meta.tags?.length ? meta.tags : existing?.tags ?? [], maker: meta.maker || existing?.maker || '',
    favorited: patch.favorited ?? existing?.favorited ?? false, rating: clampRating(patch.rating ?? existing?.rating ?? 0),
    customTags: patch.customTags ? sanitizeStringList(patch.customTags, 30) : existing?.customTags ?? [],
    note: typeof patch.note === 'string' ? patch.note.slice(0, 4000) : existing?.note ?? '', updatedAt: now, deletedAt: undefined }) as CollectionEntry;
}

export function escapeXml(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function buildNfoXml(item: Pick<LibraryItem, 'title' | 'movieId' | 'slug' | 'maker' | 'actresses' | 'tags' | 'customTags' | 'rating' | 'note' | 'watchedSec'>): string {
  const tags = Array.from(new Set([...item.tags, ...item.customTags]));
  const lines = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', '<movie>',
    `  <title>${escapeXml(item.title)}</title>`, `  <originaltitle>${escapeXml(item.movieId)}</originaltitle>`,
    `  <num>${escapeXml(item.movieId)}</num>`, `  <studio>${escapeXml(item.maker)}</studio>`,
    `  <genre>${escapeXml(item.tags.join(' / '))}</genre>`, `  <rating>${clampRating(item.rating)}</rating>`,
    `  <plot>${escapeXml(item.note)}</plot>`, ...tags.map((t) => `  <tag>${escapeXml(t)}</tag>`),
    ...item.actresses.flatMap((a) => ['  <actor>', `    <name>${escapeXml(a.name)}</name>`, '  </actor>']), '</movie>'];
  return lines.join('\n');
}

export function isSafeHttpUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string' || /[\u0000-\u001f\u007f]/.test(raw)) return false;
  try { const u = new URL(raw); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}
export function shellQuote(value: string): string { return `'${String(value).replace(/'/g, `'\\''`)}'`; }
export function buildYtDlpCommand(rawUrl: string): string | null {
  return isSafeHttpUrl(rawUrl) ? `yt-dlp --no-playlist --write-subs --write-thumbnail -- ${shellQuote(rawUrl)}` : null;
}

export const BACKUP_APP_ID = 'missav-enhance';
export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_MAX_BYTES = 32 * 1024 * 1024;

export interface BackupSnapshot {
  app: typeof BACKUP_APP_ID; schemaVersion: typeof BACKUP_SCHEMA_VERSION; exportedAt: number;
  data: {
    collections: Record<string, CollectionEntry>; playlists: PlaylistRule[]; follows: Record<string, FollowEntry>;
    history: Record<string, HistoryEntry>; subtitleCache: Record<string, SubtitleCacheEntry>; daily: Record<string, DailyBucket>;
  };
}

export function createBackupSnapshot(now = Date.now()): BackupSnapshot {
  const buckets = loadRecentDailyBuckets();
  const daily: Record<string, DailyBucket> = {};
  for (const [m, b] of Object.entries(buckets)) daily[m] = { ...b };
  return { app: BACKUP_APP_ID, schemaVersion: BACKUP_SCHEMA_VERSION, exportedAt: now,
    data: { collections: loadCollectionsMap(true), playlists: loadPlaylists(), follows: loadFollowsMap(true), history: loadHistoryMap(), subtitleCache: loadSubtitleCache(), daily } };
}

function recordFromArrayOrMap<T>(raw: unknown, sanitize: (item: unknown, key?: string) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  const put = (key: string, item: unknown): void => {
    if (!isSafeKey(key)) return;
    const clean = sanitize(item, key);
    if (!clean) return;
    const idKey = (clean as { movieId?: string; slug?: string }).movieId ?? (clean as { slug?: string }).slug ?? key;
    if (idKey) putOwn(out, idKey, clean);
  };
  if (Array.isArray(raw)) for (const item of raw.slice(0, 20_000)) {
    const key = (item as { movieId?: unknown; slug?: unknown } | null)?.movieId ?? (item as { slug?: unknown } | null)?.slug;
    if (typeof key === 'string') put(key, item);
  } else if (raw && typeof raw === 'object') for (const [key, item] of Object.entries(raw)) put(key, item);
  return out;
}

export function parseBackupSnapshot(input: string | unknown): BackupSnapshot {
  if (typeof input === 'string') {
    if (input.length > BACKUP_MAX_BYTES) throw new Error('备份文件过大');
    return parseBackupSnapshot(JSON.parse(input) as unknown);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('备份格式无效');
  const root = input as Record<string, unknown>;
  if (root.app !== BACKUP_APP_ID || root.schemaVersion !== BACKUP_SCHEMA_VERSION) throw new Error('备份来源或版本不受支持');
  const dataRaw = root.data;
  if (!dataRaw || typeof dataRaw !== 'object' || Array.isArray(dataRaw)) throw new Error('备份缺少 data 数据区');
  const d = dataRaw as Record<string, unknown>;
  const dailyRaw = d.daily && typeof d.daily === 'object' ? d.daily as Record<string, unknown> : {};
  const daily: Record<string, DailyBucket> = {};
  for (const [month, value] of Object.entries(dailyRaw).slice(0, 36)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !value || typeof value !== 'object') continue;
    const bucket: DailyBucket = {};
    for (const [day, sec] of Object.entries(value)) {
      if (isValidDayKey(day) && typeof sec === 'number' && Number.isFinite(sec) && sec > 0) bucket[day] = Math.round(sec);
    }
    putOwn(daily, month, bucket);
  }
  const playlists: PlaylistRule[] = [];
  const seen = new Set<string>();
  for (const item of (Array.isArray(d.playlists) ? d.playlists.slice(0, 200) : [])) {
    const rule = sanitizePlaylistRule(item);
    if (rule && !seen.has(rule.id)) { seen.add(rule.id); playlists.push(rule); }
  }
  return { app: BACKUP_APP_ID, schemaVersion: BACKUP_SCHEMA_VERSION, exportedAt: typeof root.exportedAt === 'number' ? root.exportedAt : 0,
    data: { collections: recordFromArrayOrMap(d.collections, sanitizeCollectionEntry), playlists,
      follows: recordFromArrayOrMap(d.follows, sanitizeFollowEntry),
      history: recordFromArrayOrMap(d.history, (raw, key) => raw && typeof raw === 'object' ? sanitizeHistoryEntry(key ?? '', raw as Record<string, unknown>) : null),
      subtitleCache: recordFromArrayOrMap(d.subtitleCache, (raw, key) => sanitizeSubtitleCacheEntry(raw, key ?? '')), daily } };
}

export function serializeBackupSnapshot(snapshot: BackupSnapshot = createBackupSnapshot()): string {
  return JSON.stringify(snapshot, null, 2);
}

function entryVersion(entry: { updatedAt: number; deletedAt?: number }): number {
  return Math.max(entry.updatedAt || 0, entry.deletedAt ?? 0);
}

function mergeLwwMap<T extends { updatedAt: number; deletedAt?: number }>(local: Record<string, T>, incoming: Record<string, T>): number {
  let changed = 0;
  for (const [id, value] of Object.entries(incoming)) {
    if (!isSafeKey(id)) continue;
    const existing = local[id];
    if (!existing) { putOwn(local, id, value); changed++; continue; }
    const localVer = entryVersion(existing);
    const incVer = entryVersion(value);
    if (incVer > localVer || (incVer === localVer && Boolean(value.deletedAt) && !existing.deletedAt)) {
      putOwn(local, id, value);
      changed++;
    }
  }
  return changed;
}

/** Tombstone-aware LWW import; history/daily counters merge with max() for idempotency. */
export function importBackupSnapshot(snapshot: BackupSnapshot): { collections: number; follows: number; playlists: number; history: number } {
  const collections = loadCollectionsMap(true);
  const collectionChanges = mergeLwwMap(collections, snapshot.data.collections);
  saveCollectionsMap(collections);
  const follows = loadFollowsMap(true);
  const followChanges = mergeLwwMap(follows, snapshot.data.follows);
  saveFollowsMap(follows);

  const byId = new Map<string, PlaylistRule>();
  for (const r of [...loadPlaylists(), ...snapshot.data.playlists]) if (!byId.get(r.id) || r.updatedAt >= byId.get(r.id)!.updatedAt) byId.set(r.id, r);
  savePlaylists(Array.from(byId.values()));

  const history = loadHistoryMap();
  let historyChanges = 0;
  for (const [id, inc] of Object.entries(snapshot.data.history)) {
    if (!isSafeKey(id)) continue;
    const local = history[id];
    const merged: HistoryEntry = local ? { ...inc,
      watchedSec: Math.max(local.watchedSec, inc.watchedSec), completed: local.completed || inc.completed,
      firstWatchedAt: Math.min(local.firstWatchedAt || inc.firstWatchedAt, inc.firstWatchedAt || local.firstWatchedAt),
      lastWatchedAt: Math.max(local.lastWatchedAt, inc.lastWatchedAt),
      actresses: local.actresses?.length ? local.actresses : inc.actresses,
      tags: Array.from(new Set([...(local.tags ?? []), ...(inc.tags ?? [])])).slice(0, 40), maker: local.maker || inc.maker || '' } : inc;
    putOwn(history, id, merged);
    historyChanges++;
  }
  saveHistoryMap(history);

  for (const [month, bucket] of Object.entries(snapshot.data.daily)) {
    const key = dailyBucketKey(month);
    const raw = gmGet<unknown>(key, {});
    const merged: DailyBucket = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as DailyBucket) } : {};
    for (const [day, sec] of Object.entries(bucket)) merged[day] = Math.max(merged[day] ?? 0, sec);
    gmSet(key, merged);
  }
  const cache = loadSubtitleCache();
  for (const [id, inc] of Object.entries(snapshot.data.subtitleCache)) if (!cache[id] || inc.updatedAt >= cache[id].updatedAt) cache[id] = inc;
  gmSet(STORAGE_KEYS.subtitleCache, pruneSubtitleCache(cache));
  return { collections: collectionChanges, follows: followChanges, playlists: byId.size, history: historyChanges };
}
