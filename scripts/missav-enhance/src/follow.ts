import type { FollowEntry } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { buildResumeKey, isMoviePage, normalizeMovieId } from './site.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { extendFollowLock, getFollowBackoffUntil, isFollowLockActive, loadFollowsMap, loadSettings, releaseFollowLock, saveFollowEntry, setFollowBackoffUntil, tryAcquireFollowLock } from './storage.ts';

export const FOLLOW_LOCK_TTL_MS = 120_000;
export const FOLLOW_REQUEST_INTERVAL_MS = 1500;
export const FOLLOW_MAX_PER_RUN = 10;
export const FOLLOW_DEFAULT_BACKOFF_MS = 30 * 60 * 1000;
const FOLLOW_FETCH_TIMEOUT_MS = 15_000;

export type FollowRefreshStatus = 'completed' | 'disabled' | 'cooldown' | 'locked' | 'backoff' | 'empty' | 'aborted' | 'cancelled';
export interface FollowRefreshResult { status: FollowRefreshStatus; checked: number; newUnread: number; failed: number; reason?: string; retryAt?: number }
export interface FollowRefreshOptions {
  manual?: boolean; origin?: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  now?: () => number; backoffMs?: number; signal?: AbortSignal;
  onProgress?: (info: { done: number; total: number; currentName?: string }) => void;
}

export function safeFollowPath(path: string): string | null {
  if (!path || !path.startsWith('/') || path.startsWith('//') || /[\u0000-\u001f]/.test(path)) return null;
  try {
    const url = new URL(path, 'https://missav.local');
    return url.pathname.toLowerCase().includes('/actresses/') ? url.pathname + url.search : null;
  } catch { return null; }
}

export function createFollowEntry(input: { slug: string; name: string; path?: string }, now = Date.now()): FollowEntry | null {
  const slug = input.slug.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(slug)) return null;
  const path = safeFollowPath(input.path || `/actresses/${encodeURIComponent(slug)}`);
  if (!path) return null;
  return { slug, name: input.name.trim().slice(0, 80) || slug, path, knownIds: [], unreadIds: [], lastCheckedAt: 0, updatedAt: now };
}

export function diffFollowIds(knownIds: readonly string[], fetchedIds: readonly string[], previousUnread: readonly string[] = []): { knownIds: string[]; unreadIds: string[]; newIds: string[] } {
  const known = new Set(knownIds.filter(Boolean));
  const fetchedClean = Array.from(new Set(fetchedIds.filter(Boolean))).slice(0, 500);
  const newIds = fetchedClean.filter((id) => !known.has(id));
  const unreadIds = Array.from(new Set([...previousUnread.filter(Boolean), ...newIds])).slice(0, 200);
  return { knownIds: Array.from(new Set([...fetchedClean, ...knownIds.filter(Boolean)])).slice(0, 500), unreadIds, newIds };
}

/** First successful check baselines knownIds so following an actress does not flag her whole backlog unread. */
export function applyFollowFetch(entry: FollowEntry, fetchedIds: readonly string[]): { knownIds: string[]; unreadIds: string[]; newIds: string[] } {
  const ids = Array.from(new Set(fetchedIds.filter(Boolean))).slice(0, 500);
  if (entry.lastCheckedAt <= 0) return { knownIds: ids, unreadIds: entry.unreadIds.slice(0, 200), newIds: [] };
  return diffFollowIds(entry.knownIds, ids, entry.unreadIds);
}

export function isFollowCooldownElapsed(lastCheckedAtMax: number, cooldownHours: number, now: number): boolean {
  if (!Number.isFinite(lastCheckedAtMax) || lastCheckedAtMax <= 0) return true;
  return now - lastCheckedAtMax >= (cooldownHours > 0 ? cooldownHours : 8) * 3600_000;
}
export function isFollowBackoffFailure(status: number): boolean { return status === 403 || status === 429 || status >= 500; }
export function isFollowLockValid(lock: unknown, now: number): boolean { return isFollowLockActive(lock, now); }
export function normalizeFollowMovieId(slug: string): string { return normalizeMovieId(slug); }

export function selectStalestFollows(follows: readonly FollowEntry[], maxCount = FOLLOW_MAX_PER_RUN): FollowEntry[] {
  return follows.filter((f) => f && !f.deletedAt)
    .sort((a, b) => (a.lastCheckedAt - b.lastCheckedAt) || (a.updatedAt - b.updatedAt) || a.slug.localeCompare(b.slug))
    .slice(0, Math.max(0, maxCount));
}

export function extractMovieIdsFromDoc(doc: { querySelectorAll?: unknown }, baseOrigin = 'https://missav.local'): string[] {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  let nodes: ArrayLike<unknown>;
  try { nodes = (doc.querySelectorAll as (s: string) => ArrayLike<unknown>).call(doc, 'a[href]'); } catch { return []; }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < nodes.length && i < 2000 && ids.length < 80; i++) {
    const node = nodes[i] as { getAttribute?: (k: string) => string | null } | null;
    if (!node || typeof node.getAttribute !== 'function') continue;
    const href = node.getAttribute('href') ?? '';
    if (!href || /^(?:javascript|data|vbscript):/i.test(href.trim())) continue;
    try {
      const url = new URL(href, baseOrigin);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      if (!isMoviePage(url.pathname)) continue;
      const id = normalizeMovieId(buildResumeKey(url.pathname));
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    } catch { /* ignore malformed link */ }
  }
  return ids;
}

export function followActress(input: { slug: string; name: string; path?: string }, now = Date.now()): FollowEntry | null {
  const existing = loadFollowsMap(true)[input.slug.trim().toLowerCase()];
  if (existing && !existing.deletedAt) return existing;
  const created = createFollowEntry(input, now);
  if (!created) return null;
  if (existing?.deletedAt) created.knownIds = existing.knownIds;
  saveFollowEntry(created);
  return created;
}
export function unfollowActress(slug: string, now = Date.now()): void {
  const entry = loadFollowsMap(true)[slug.toLowerCase()];
  if (entry && !entry.deletedAt) saveFollowEntry({ ...entry, unreadIds: [], updatedAt: now, deletedAt: now });
}
export function markFollowRead(slug: string, now = Date.now()): void {
  const entry = loadFollowsMap(false)[slug];
  if (entry && entry.unreadIds.length) saveFollowEntry({ ...entry, unreadIds: [], updatedAt: now });
}
export function markAllFollowsRead(now = Date.now()): void {
  for (const entry of Object.values(loadFollowsMap(false))) {
    if (entry.unreadIds.length) saveFollowEntry({ ...entry, unreadIds: [], updatedAt: now });
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let activeRefreshPromise: Promise<FollowRefreshResult> | null = null;
function makeOwner(): string {
  try { return crypto.randomUUID(); } catch { return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }
}
export function isFollowRefreshing(): boolean { return activeRefreshPromise !== null; }
export function refreshFollows(options: FollowRefreshOptions = {}): Promise<FollowRefreshResult> {
  if (!activeRefreshPromise) activeRefreshPromise = executeFollowRefresh(options).finally(() => { activeRefreshPromise = null; });
  return activeRefreshPromise;
}

async function executeFollowRefresh(options: FollowRefreshOptions): Promise<FollowRefreshResult> {
  const now = options.now ?? (() => Date.now());
  const base = (status: FollowRefreshStatus, extra: Partial<FollowRefreshResult> = {}): FollowRefreshResult => ({ status, checked: 0, newUnread: 0, failed: 0, ...extra });
  if (!options.manual && !loadSettings().followAutoRefresh) return base('disabled');
  const now0 = now();
  const backoffUntil = getFollowBackoffUntil();
  if (backoffUntil > now0) return base('backoff', { retryAt: backoffUntil });

  const allActive = Object.values(loadFollowsMap(false));
  if (!allActive.length) return base('empty');
  const cooldownHours = loadSettings().followCooldownHours;
  const hasStale = allActive.some((f) => isFollowCooldownElapsed(f.lastCheckedAt, cooldownHours, now0));
  if (!options.manual && !hasStale) {
    return base('cooldown');
  }

  let originStr = options.origin || '';
  if (!originStr) { try { originStr = location.origin; } catch { /* empty */ } }
  let originUrl: URL;
  try { originUrl = new URL(originStr); } catch { return base('cancelled', { reason: 'invalid origin' }); }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return base('cancelled', { reason: 'unsafe origin' });

  const owner = makeOwner();
  if (!tryAcquireFollowLock(owner, now0, FOLLOW_LOCK_TTL_MS)) return base('locked');

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const targets = selectStalestFollows(allActive, FOLLOW_MAX_PER_RUN);
  const backoffMs = options.backoffMs ?? FOLLOW_DEFAULT_BACKOFF_MS;
  let checked = 0, newUnread = 0, failed = 0;
  let aborted = false, cancelled = false, reason: string | undefined, retryAt: number | undefined;

  try {
    for (let i = 0; i < targets.length; i++) {
      if (options.signal?.aborted) { cancelled = true; break; }
      if (i > 0) await sleep(FOLLOW_REQUEST_INTERVAL_MS);
      if (options.signal?.aborted) { cancelled = true; break; }
      const target = targets[i];
      extendFollowLock(owner, now(), FOLLOW_LOCK_TTL_MS);
      options.onProgress?.({ done: i, total: targets.length, currentName: target.name });
      let parsed: URL;
      try { parsed = new URL(target.path, originUrl.origin); } catch { failed++; continue; }
      if (parsed.origin !== originUrl.origin) { failed++; continue; }

      const timeoutCtrl = new AbortController();
      const timer = setTimeout(() => timeoutCtrl.abort(), FOLLOW_FETCH_TIMEOUT_MS);
      const onExternalAbort = (): void => timeoutCtrl.abort();
      options.signal?.addEventListener('abort', onExternalAbort, { once: true });
      try {
        const response = await fetchImpl(parsed.href, { method: 'GET', credentials: 'include', redirect: 'manual', signal: timeoutCtrl.signal });
        if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
          aborted = true; retryAt = now() + backoffMs;
          setFollowBackoffUntil(retryAt); reason = `HTTP ${response.status || 302} redirect blocked`; break;
        }
        if (response.url) {
          try {
            if (new URL(response.url).origin !== originUrl.origin) {
              aborted = true; retryAt = now() + backoffMs;
              setFollowBackoffUntil(retryAt); reason = 'cross-origin redirect blocked'; break;
            }
          } catch { /* ignore invalid mock url */ }
        }
        if (!response.ok) {
          if (isFollowBackoffFailure(response.status)) {
            aborted = true; retryAt = now() + backoffMs;
            setFollowBackoffUntil(retryAt); reason = `HTTP ${response.status}`; break;
          }
          failed++; continue;
        }
        const html = await response.text();
        if (typeof DOMParser !== 'function') { failed++; continue; }
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const fetchedIds = extractMovieIdsFromDoc(doc, originUrl.origin);
        const stamp = now();
        const current = loadFollowsMap(true)[target.slug];
        if (!current || current.deletedAt) continue;
        const diff = applyFollowFetch(current, fetchedIds);
        newUnread += diff.newIds.length;
        saveFollowEntry({ ...current, knownIds: diff.knownIds, unreadIds: diff.unreadIds, lastCheckedAt: stamp, updatedAt: stamp });
        checked++;
      } catch (err) {
        if (options.signal?.aborted) { cancelled = true; break; }
        aborted = true; retryAt = now() + backoffMs;
        setFollowBackoffUntil(retryAt);
        reason = err instanceof Error ? err.name || 'network error' : 'network error';
        break;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onExternalAbort);
      }
    }
  } finally {
    releaseFollowLock(owner);
  }
  if (!aborted && !cancelled) setFollowBackoffUntil(0);
  return base(cancelled ? 'cancelled' : aborted ? 'aborted' : 'completed', { checked, newUnread, failed, reason, retryAt });
}
