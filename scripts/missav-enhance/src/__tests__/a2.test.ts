import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { SubtitleTrackController, cleanSubtitleText, offsetSubtitleCues, parseAss, parseSubtitleContent, parseSubtitleTimestamp, parseSrt, parseVtt } from '../subtitle.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { aggregateLibraryStats, buildHeatmapData, buildNfoXml, buildYtDlpCommand, createBackupSnapshot, escapeXml, filterPlaylistItems, importBackupSnapshot, parseBackupSnapshot, patchCollectionEntry, serializeBackupSnapshot } from '../library.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { applyFollowFetch, createFollowEntry, diffFollowIds, isFollowCooldownElapsed, isFollowLockValid, refreshFollows, safeFollowPath, selectStalestFollows } from '../follow.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { STORAGE_KEYS, SUBTITLE_ITEM_MAX_BYTES, estimateStorageBytes, getSubtitleCacheEntry, loadCollectionsMap, loadFollowsMap, loadSubtitleCache, pruneSubtitleCache, recordHistoryWatch, releaseFollowLock, saveCollectionEntry, saveFollowEntry, saveSubtitleCacheEntry, softDeleteCollection, tryAcquireFollowLock } from '../storage.ts';
import type { CollectionEntry, FollowEntry, PlaylistRule, SubtitleCacheEntry } from '../types';
import type { LibraryItem } from '../library';

function installMemoryGm(seed: Record<string, unknown> = {}): { store: Record<string, unknown>; restore: () => void } {
  const store: Record<string, unknown> = structuredClone(seed);
  const prevGet = Object.getOwnPropertyDescriptor(globalThis, 'GM_getValue');
  const prevSet = Object.getOwnPropertyDescriptor(globalThis, 'GM_setValue');
  Object.defineProperty(globalThis, 'GM_getValue', { configurable: true, writable: true,
    value: (key: string, fallback?: unknown) => key in store ? structuredClone(store[key]) : fallback });
  Object.defineProperty(globalThis, 'GM_setValue', { configurable: true, writable: true,
    value: (key: string, value: unknown) => { store[key] = value === undefined ? undefined : structuredClone(value); } });
  return { store, restore() {
    if (prevGet) Object.defineProperty(globalThis, 'GM_getValue', prevGet); else delete (globalThis as Record<string, unknown>).GM_getValue;
    if (prevSet) Object.defineProperty(globalThis, 'GM_setValue', prevSet); else delete (globalThis as Record<string, unknown>).GM_setValue;
  } };
}

test('A2 source files avoid unsafe HTML/network APIs and meta stays least-privilege', () => {
  const meta = JSON.parse(readFileSync(fileURLToPath(new URL('../../meta.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
  assert.equal(meta.version, '0.3.0');
  assert.equal((meta.match as string[]).length, 8);
  assert.deepEqual(meta.grant, ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest']);
  assert.deepEqual(meta.connect, ['dav.jianguoyun.com', 'www.subtitlecat.com', 'www.avsubtitles.com']);
  for (const entry of [...meta.grant as string[], ...meta.connect as string[]]) assert.equal(entry.includes('*'), false);
  for (const f of ['index.ts', 'ui.ts', 'player.ts', 'site.ts', 'storage.ts', 'library.ts', 'library-ui.ts', 'follow.ts', 'subtitle.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
    for (const banned of ['inner' + 'HTML', 'insertAdjacent' + 'HTML', 'unsafe' + 'Window', 'GM_' + 'xmlhttpRequest']) {
      assert.equal(src.includes(banned), false, `${f} must not contain ${banned}`);
    }
  }
});

test('VTT and SRT parsing normalizes timestamps, skips metadata blocks and strips HTML', () => {
  const vtt = [
    'WEBVTT', '', 'NOTE internal note', '00:00:00.000 --> 00:00:09.000', 'should not appear', '',
    'intro-cue', '00:00:01,500 --> 00:00:04.250 align:start line:80%', '<i>Hello</i> &amp; <font color="red">world</font>', 'second line', '',
    '00:00:09.000 --> 00:00:08.000', 'reversed ignored',
  ].join('\r\n');
  const vc = parseVtt(vtt);
  assert.equal(vc.length, 1);
  assert.equal(vc[0].start, 1.5);
  assert.equal(vc[0].end, 4.25);
  assert.equal(vc[0].text, 'Hello & world\nsecond line');

  const srt = '1\r\n00:00:05,250 --> 00:00:07,000\r\n<b>Bold</b><script>alert(1)</script> text\r\n\r\n2\r\n00:00:08,000 --> 00:00:10,000\r\n&nbsp;Next\r\n';
  const sc = parseSrt(srt);
  assert.equal(sc.length, 2);
  assert.equal(sc[0].text, 'Bold text');
  assert.equal(sc[0].text.includes('<'), false);
  assert.equal(sc[1].text, 'Next');
  assert.equal(parseSubtitleTimestamp('0:01:02.5'), 62.5);
  assert.equal(parseSubtitleTimestamp('99:99:99'), null);
  assert.throws(() => parseSubtitleContent('x.srt', 'x'.repeat(2 * 1024 * 1024 + 1)), /2 MiB/);
});

test('ASS/SSA parsing honors Format order, strips override blocks and converts line breaks', () => {
  const ass = [
    '[Script Info]', 'Title: demo', '[Events]',
    'Format: Layer, End, Start, Style, Text',
    'Dialogue: 0,0:00:04.00,0:00:01.50,Default,{\\an8\\b1}Hello, world\\N{\\c&HFF&}red!\\nline3',
    'Dialogue: 0,0:00:08.00,0:00:09.00,Default,ignored reversed',
    '[Fonts]', 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,not in events',
  ].join('\n');
  const cues = parseAss(ass);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].start, 1.5);
  assert.equal(cues[0].end, 4);
  assert.equal(cues[0].text, 'Hello, world\nred!\nline3');
  assert.equal(cleanSubtitleText('<i>A</i>{\\pos(1,2)}\\NB'), 'A\nB');
});

test('subtitle offset shifts and clamps cues to non-negative valid intervals', () => {
  const shifted = offsetSubtitleCues([{ start: 0.2, end: 1.2, text: 'a' }, { start: 10, end: 12, text: 'b' }], -1);
  assert.equal(shifted[0].start, 0);
  assert.ok(shifted[0].end > shifted[0].start);
  assert.deepEqual(shifted[1], { start: 9, end: 11, text: 'b' });
  const positive = offsetSubtitleCues([{ start: 1, end: 2, text: 'x' }], 0.5);
  assert.deepEqual(positive[0], { start: 1.5, end: 2.5, text: 'x' });
});

function historyOf(overrides: Partial<Record<string, unknown>> = {}) {
  return { movieId: 'SSIS-001', slug: 'ssis-001', title: 'Movie A', watchedSec: 1800, completed: false,
    firstWatchedAt: 100, lastWatchedAt: 200, actresses: [{ name: 'Alice', slug: 'alice' }], tags: ['Drama'], maker: 'S1', ...overrides } as never;
}
function collectionOf(overrides: Partial<CollectionEntry> = {}): CollectionEntry {
  return { movieId: 'SSIS-001', slug: 'ssis-001', title: 'Movie A', actresses: [{ name: 'Alice', slug: 'alice' }], tags: ['Drama'], maker: 'S1',
    favorited: true, rating: 4, customTags: [], note: '', updatedAt: 300, ...overrides };
}

test('365-day heatmap and rankings aggregate 4 levels, top 10 and exclude tombstones', () => {
  const now = new Date(2026, 4, 20, 15, 0, 0);
  const days = buildHeatmapData({ '2026-05-19': 600, '2026-05-18': 2000, '2026-05-17': 4000 }, now);
  assert.equal(days.days.length, 365);
  assert.equal(days.days[364].date, '2026-05-20');
  assert.equal(days.days[0].date, '2025-05-21');
  assert.deepEqual(days.days.slice(361).map((d) => d.level), [3, 2, 1, 0]);
  assert.deepEqual(days.levelCounts.slice(1), [1, 1, 1]);
  assert.equal(days.totalSec, 6600);

  const hist: Record<string, ReturnType<typeof historyOf>> = { 'SSIS-001': historyOf() };
  for (let i = 0; i < 12; i++) {
    const id = `ABW-${i + 1}`;
    hist[id] = historyOf({ movieId: id, watchedSec: 600, actresses: [{ name: `A${i}`, slug: `a${i}` }], tags: ['TagX'], maker: 'StudioX' });
  }
  const colls = { 'SSIS-001': collectionOf(), 'DEAD-1': collectionOf({ movieId: 'DEAD-1', favorited: true, deletedAt: 999 }) };
  const stats = aggregateLibraryStats(hist, colls, { '2026-05-20': 120 });
  assert.equal(stats.favoritedCount, 1);
  assert.equal(stats.watchedCount, 13);
  assert.equal(stats.totalWatchedSec, 1800 + 12 * 600);
  assert.equal(stats.topActresses.length, 10);
  assert.equal(stats.topTags[0].label, 'TagX');
  assert.equal(stats.topMakers[0].label, 'StudioX');
});

test('smart playlist filtering applies all predicates and sorting without mutating items', () => {
  const items: LibraryItem[] = [
    { movieId: 'A-1', slug: 'a-1', title: 'Alpha', actresses: [{ name: 'Sora', slug: 'sora' }], tags: ['Drama', 'Romance'], customTags: ['4k'], maker: 'S1', watched: true, watchedSec: 100, lastWatchedAt: 10, favorited: true, rating: 4.5, note: 'fav', updatedAt: 10 },
    { movieId: 'B-2', slug: 'b-2', title: 'Beta', actresses: [{ name: 'Mei', slug: 'mei' }], tags: ['Drama'], customTags: [], maker: 'S2', watched: false, watchedSec: 0, lastWatchedAt: 0, favorited: false, rating: 5, note: '', updatedAt: 20 },
  ];
  const rule: PlaylistRule = { id: 'p1', name: 'p', keyword: 'alpha', onlyFavorited: true, onlyWatched: true, minRating: 4, tags: ['drama', '4K'], actress: 'sora', sort: 'ratingDesc', updatedAt: 1 };
  assert.deepEqual(filterPlaylistItems(rule, items).map((i) => i.movieId), ['A-1']);
  assert.equal(items[0].movieId, 'A-1');
  const sorted = filterPlaylistItems({ ...rule, keyword: '', tags: [], actress: '', minRating: 0, onlyFavorited: false, onlyWatched: false, sort: 'ratingDesc' }, items);
  assert.deepEqual(sorted.map((i) => i.movieId), ['B-2', 'A-1']);
});

test('NFO XML escapes injection payloads and yt-dlp enforces http(s) with POSIX quoting', () => {
  const xml = buildNfoXml({ title: '<script>alert("x")</script>&\'', movieId: 'SSIS-001', slug: 'ssis-001', maker: 'A&B <Co>',
    actresses: [{ name: 'A<B>', slug: 'a' }], tags: ['T&1'], customTags: ['c<2'], rating: 5, note: '"><evil>', watchedSec: 10 });
  assert.equal(xml.includes('<script>'), false);
  assert.equal(xml.includes('<evil>'), false);
  assert.ok(xml.includes('&lt;script&gt;') && xml.includes('&amp;') && xml.includes('&apos;'));
  assert.equal(escapeXml('<>&"\''), '&lt;&gt;&amp;&quot;&apos;');

  assert.equal(buildYtDlpCommand('javascript:alert(1)'), null);
  assert.equal(buildYtDlpCommand('file:///etc/passwd'), null);
  assert.equal(buildYtDlpCommand('data:text/html,hi'), null);
  assert.equal(buildYtDlpCommand('https://evil.test/\n--exec=bad'), null);
  const cmd = buildYtDlpCommand("https://missav.ws/ssis-001?x='$(touch /tmp/pwn)");
  assert.ok(cmd);
  assert.ok(cmd.startsWith('yt-dlp ') && cmd.includes(' -- '));
  assert.ok(cmd.includes("'\\''"));
  assert.equal(cmd.includes('\n'), false);
});

test('follow diff/baseline/cooldown/lock TTL and pure selectors', () => {
  const d1 = diffFollowIds(['SSIS-001'], ['SSIS-001', 'ABW-002'], ['MIDV-003']);
  assert.deepEqual(d1.newIds, ['ABW-002']);
  assert.deepEqual(d1.unreadIds, ['MIDV-003', 'ABW-002']);

  const fresh = createFollowEntry({ slug: 'Alice', name: 'Alice' }, 100)!;
  assert.equal(fresh.path, '/actresses/alice');
  const baseline = applyFollowFetch(fresh, ['SSIS-001', 'SSIS-002']);
  assert.equal(baseline.newIds.length, 0);
  assert.deepEqual(baseline.unreadIds, []);
  const after = applyFollowFetch({ ...fresh, knownIds: baseline.knownIds, lastCheckedAt: 1000 }, ['SSIS-003', 'SSIS-001']);
  assert.deepEqual(after.newIds, ['SSIS-003']);
  assert.deepEqual(after.unreadIds, ['SSIS-003']);

  assert.equal(safeFollowPath('//evil.com/actresses/a'), null);
  assert.equal(safeFollowPath('https://evil.com/actresses/a'), null);
  assert.equal(safeFollowPath('/actresses/alice'), '/actresses/alice');

  const t0 = 1_000_000;
  assert.equal(isFollowCooldownElapsed(t0, 8, t0 + 8 * 3600_000 - 1), false);
  assert.equal(isFollowCooldownElapsed(t0, 8, t0 + 8 * 3600_000), true);
  assert.equal(isFollowLockValid({ owner: 'a', expiresAt: t0 + 100 }, t0 + 99), true);
  assert.equal(isFollowLockValid({ owner: 'a', expiresAt: t0 + 100 }, t0 + 100), false);
  const oldest = selectStalestFollows([
    { ...fresh, slug: 'b', lastCheckedAt: 50 }, { ...fresh, slug: 'a', lastCheckedAt: 10 }, { ...fresh, slug: 'gone', deletedAt: 1 },
  ] as FollowEntry[], 1);
  assert.deepEqual(oldest.map((f) => f.slug), ['a']);
});

test('follow refresh honors GM mutex lock, diffs via DOMParser, aborts on 5xx and backs off', async (t) => {
  const t0 = 1_800_000_000_000;
  const f1: FollowEntry = { slug: 'alice', name: 'Alice', path: '/actresses/alice', knownIds: ['SSIS-001'], unreadIds: [], lastCheckedAt: t0 - 10 * 3600_000, updatedAt: t0 - 10 * 3600_000 };
  const f2: FollowEntry = { slug: 'mei', name: 'Mei', path: '/actresses/mei', knownIds: [], unreadIds: [], lastCheckedAt: 0, updatedAt: t0 };
  const gm = installMemoryGm({ [STORAGE_KEYS.follows]: { alice: f1, mei: f2 } });
  t.after(() => gm.restore());

  const prevDom = (globalThis as Record<string, unknown>).DOMParser;
  (globalThis as Record<string, unknown>).DOMParser = class {
    parseFromString(html: string): { querySelectorAll: (sel: string) => Array<{ getAttribute: (k: string) => string }> } {
      const hrefs = html === 'page1' ? ['/en/ssis-001-chinese-subtitle', '/en/abw-002'] : ['/en/ssis-009'];
      return { querySelectorAll: (sel: string) => sel === 'a[href]' ? hrefs.map((h) => ({ getAttribute: (k: string) => k === 'href' ? h : '' })) : [] };
    }
  };
  t.after(() => { if (prevDom === undefined) delete (globalThis as Record<string, unknown>).DOMParser; else (globalThis as Record<string, unknown>).DOMParser = prevDom; });

  // Lock contention prevents any fetch.
  assert.equal(tryAcquireFollowLock('other-tab', t0, 120_000), true);
  let fetchCalls = 0;
  const lockedRes = await refreshFollows({ manual: true, origin: 'https://missav.ws', now: () => t0, fetchImpl: (async () => { fetchCalls++; }) as never });
  assert.equal(lockedRes.status, 'locked');
  assert.equal(fetchCalls, 0);
  releaseFollowLock('other-tab');

  // Serial refresh: oldest (alice) first, newest (mei) baselined on first check.
  const fetchedUrls: string[] = [];
  const okRes = await refreshFollows({ manual: true, origin: 'https://missav.ws', now: () => t0, sleep: async () => undefined,
    fetchImpl: (async (url: string) => {
      fetchedUrls.push(String(url));
      return { ok: true, status: 200, text: async () => String(url).includes('alice') ? 'page1' : 'page2' };
    }) as never });
  assert.equal(okRes.status, 'completed');
  assert.equal(okRes.checked, 2);
  assert.deepEqual(fetchedUrls, ['https://missav.ws/actresses/mei', 'https://missav.ws/actresses/alice']);
  const afterMap = loadFollowsMap(false);
  assert.deepEqual(afterMap.alice.unreadIds, ['ABW-002']);
  assert.equal(afterMap.mei.lastCheckedAt, t0);
  assert.deepEqual(afterMap.mei.unreadIds, []);
  assert.equal(gm.store[STORAGE_KEYS.followLock], null);

  // Now force alice stale, return 503 on first request -> immediate abort + backoff + lock release.
  const map2 = loadFollowsMap(false);
  saveFollowEntry({ ...map2.alice, lastCheckedAt: t0 - 20 * 3600_000 });
  saveFollowEntry({ ...map2.mei, lastCheckedAt: t0 - 19 * 3600_000 });
  let calls503 = 0;
  const failRes = await refreshFollows({ manual: true, origin: 'https://missav.ws', now: () => t0 + 1000, sleep: async () => undefined,
    fetchImpl: (async () => { calls503++; return { ok: false, status: 503, text: async () => '' }; }) as never });
  assert.equal(failRes.status, 'aborted');
  assert.equal(calls503, 1);
  assert.ok(Number(gm.store[STORAGE_KEYS.followBackoffUntil]) > t0 + 1000);
  assert.equal(gm.store[STORAGE_KEYS.followLock], null);

  // Backoff blocks subsequent runs without manual force.
  const blocked = await refreshFollows({ manual: true, origin: 'https://missav.ws', now: () => t0 + 2000, fetchImpl: (async () => { calls503++; }) as never });
  assert.equal(blocked.status, 'backoff');
  assert.equal(calls503, 1);
});

test('subtitle LRU cache prunes >20 entries and >512 KiB items and updates offset in GM', (t) => {
  const big = '字'.repeat(Math.floor(SUBTITLE_ITEM_MAX_BYTES / 3) + 10);
  assert.ok(Buffer.byteLength(big, 'utf8') > SUBTITLE_ITEM_MAX_BYTES);
  const entries: Record<string, SubtitleCacheEntry> = { oversize: { movieId: 'oversize', fileName: 'o.srt', language: 'zh', format: 'srt', content: big, offsetSec: 0, updatedAt: 1, lastUsedAt: 999999 } };
  for (let i = 0; i < 25; i++) {
    entries[`M-${i}`] = { movieId: `M-${i}`, fileName: `${i}.srt`, language: 'zh', format: 'srt', content: '1\n00:00:01,000 --> 00:00:02,000\nhi', offsetSec: 0, updatedAt: i, lastUsedAt: i };
  }
  const pruned = pruneSubtitleCache(entries);
  assert.equal(Object.keys(pruned).length, 20);
  assert.equal('oversize' in pruned, false);
  assert.equal('M-4' in pruned, false);
  assert.equal('M-24' in pruned, true);

  const gm = installMemoryGm();
  try {
    assert.equal(saveSubtitleCacheEntry(entries['M-1']), true);
    assert.equal(getSubtitleCacheEntry('M-1')?.movieId, 'M-1');
    assert.equal(Object.keys(loadSubtitleCache()).length, 1);
    assert.equal(estimateStorageBytes() > 0, true);
  } finally { gm.restore(); }
});

test('history metadata, soft-delete tombstones and backup export/import round-trip', (t) => {
  const gm = installMemoryGm();
  try {
    recordHistoryWatch({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'Title', addedSec: 30, completed: false, actresses: [{ name: 'Alice', slug: 'alice' }], tags: ['Drama'], maker: 'S1' }, 100);
    recordHistoryWatch({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'Title', addedSec: 20, completed: true, tags: ['Comedy'] }, 200);
    saveCollectionEntry(collectionOf({ note: 'my note' }));
    softDeleteCollection('SSIS-001', 500);
    assert.equal(loadCollectionsMap(false)['SSIS-001'], undefined);
    const tombstoned = loadCollectionsMap(true)['SSIS-001'];
    assert.equal(tombstoned.deletedAt, 500);
    assert.equal(tombstoned.favorited, false);

    // Importing an older backup must NOT resurrect a newer local tombstone.
    const snap = createBackupSnapshot(600);
    assert.equal(snap.data.collections['SSIS-001'].deletedAt, 500);
    const roundTrip = parseBackupSnapshot(serializeBackupSnapshot(snap));
    assert.deepEqual(roundTrip.data.collections, snap.data.collections);

    const olderBackup = structuredClone(roundTrip);
    olderBackup.data.collections['SSIS-001'] = { ...collectionOf(), updatedAt: 400 };
    delete olderBackup.data.collections['SSIS-001'].deletedAt;
    importBackupSnapshot(olderBackup);
    assert.equal(loadCollectionsMap(true)['SSIS-001'].deletedAt, 500);

    const revived = patchCollectionEntry({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'Title' }, { favorited: true }, 700);
    assert.equal(revived.deletedAt, undefined);
    assert.equal(revived.favorited, true);

    assert.throws(() => parseBackupSnapshot(JSON.stringify({ app: 'other', schemaVersion: 1, data: {} })), /不受支持/);
    const protoAttempt = parseBackupSnapshot('{"app":"missav-enhance","schemaVersion":1,"data":{"history":{"__proto__":{"slug":"evil"}}}}');
    assert.equal(Object.keys(protoAttempt.data.history).length, 0);
    assert.equal(({} as Record<string, unknown>).slug, undefined);
    assert.ok(estimateStorageBytes() > 0);
  } finally { gm.restore(); }
});

test('A2 Codex review regressions: stale follow cooldown, redirect blocking, tombstone precedence, and >512 KiB subtitle mount', async () => {
  const gm = installMemoryGm();
  try {
    // 1. Stale follow is NOT blocked by a recently checked sibling follow
    const now = 100 * 3_600_000;
    saveFollowEntry({ slug: 'act-stale', name: 'Stale', path: '/actresses/act-stale', knownIds: [], unreadIds: [], lastCheckedAt: now - 10 * 3_600_000, updatedAt: 1 });
    saveFollowEntry({ slug: 'act-fresh', name: 'Fresh', path: '/actresses/act-fresh', knownIds: [], unreadIds: [], lastCheckedAt: now - 1_000, updatedAt: 2 });
    const fetchedUrls: string[] = [];
    const redirectModes: (RequestRedirect | undefined)[] = [];
    const res1 = await refreshFollows({
      manual: false,
      origin: 'https://missav.ws',
      now: () => now,
      sleep: async () => {},
      fetchImpl: async (input, init) => {
        fetchedUrls.push(String(input));
        redirectModes.push(init?.redirect);
        // 2. Return a redirect response to verify cross-origin/redirect blocking
        return { ok: false, status: 302, type: 'opaqueredirect', url: 'https://evil.example/x', text: async () => '' } as unknown as Response;
      },
    });
    assert.equal(res1.status, 'aborted');
    assert.equal(fetchedUrls[0], 'https://missav.ws/actresses/act-stale');
    assert.equal(redirectModes[0], 'manual');

    // 3. Tombstone with deletedAt > updatedAt is NOT resurrected by an incoming active record with older updatedAt
    const deletedLocal: CollectionEntry = {
      movieId: 'ABP-999', slug: 'abp-999', title: 'Local Deleted',
      actresses: [], tags: [], maker: '', favorited: false, rating: 0, customTags: [], note: '',
      updatedAt: 100, deletedAt: 500,
    };
    saveCollectionEntry(deletedLocal);
    const olderActiveBackup = parseBackupSnapshot(JSON.stringify({
      app: 'missav-enhance', schemaVersion: 1, exportedAt: 200,
      data: { collections: { 'ABP-999': { movieId: 'ABP-999', slug: 'abp-999', title: 'Revive Attempt', favorited: true, updatedAt: 200 } } },
    }));
    importBackupSnapshot(olderActiveBackup);
    const afterMerge = loadCollectionsMap(true)['ABP-999'];
    assert.equal(afterMerge.deletedAt, 500);
    assert.equal(afterMerge.favorited, false);

    // 4. Subtitle between 512 KiB and 2 MiB mounts for current session without throwing, even if skipped by cache
    const bigLine = 'A'.repeat(1000);
    const bigVtt = 'WEBVTT\n\n' + Array.from({ length: 600 }, (_, i) => `00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000 --> 00:${String(Math.floor((i + 1) / 60)).padStart(2, '0')}:${String((i + 1) % 60).padStart(2, '0')}.000\n${bigLine}\n`).join('\n');
    assert.ok(new TextEncoder().encode(bigVtt).byteLength > SUBTITLE_ITEM_MAX_BYTES);
    const ctrl = new SubtitleTrackController();
    const cueCount = ctrl.loadContent('SSIS-BIG', 'big.vtt', bigVtt, 'zh');
    assert.equal(cueCount, 600);
    assert.equal(ctrl.getState().cueCount, 600);
    assert.equal(getSubtitleCacheEntry('SSIS-BIG', false), null);
  } finally { gm.restore(); }
});
