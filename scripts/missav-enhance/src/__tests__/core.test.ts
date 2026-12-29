import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { buildResumeKey, extractMovieMeta, isMoviePage, isResumeEligible, normalizeMovieId } from '../site.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { DAILY_MONTH_KEEP, RESUME_MAX_ENTRIES, STORAGE_KEYS, WatchTimeAccumulator, addDailySeconds, dailyBucketKey, formatDayKey, formatMonthKey, loadHistoryEntry, monthCutoffKey, pruneMonthIndex, pruneResumeEntries, recentMonthKeys, recordDailyWatch, recordHistoryWatch, sanitizeSettings, saveResumeEntry } from '../storage.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { formatClock, formatSpeed, isEditableNode, shouldBlockPlayerLink, shouldIgnoreKeyEvent } from '../player.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { createSpaRouteWatcher, type HistoryLike } from '../router.ts';
import type { ResumeEntry } from '../types';

const meta = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../meta.json', import.meta.url)), 'utf8'),
) as Record<string, unknown>;

function resumeEntry(overrides: Partial<ResumeEntry> = {}): ResumeEntry {
  return {
    movieId: 'SSIS-001',
    slug: 'ssis-001',
    title: 'Sample',
    time: 120,
    duration: 1000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function asEventTarget(value: unknown): EventTarget {
  return value as EventTarget;
}

test('meta.json and source obey exact match/grant and safe DOM rules', () => {
  assert.deepEqual(meta.match, [
    'https://missav.ws/*',
    'https://missav.com/*',
    'https://missav.live/*',
    'https://missav.ai/*',
    'https://missav123.com/*',
    'https://missav.fans/*',
    'https://missav.media/*',
    'https://thisav.com/*',
  ]);
  assert.equal(meta.version, '0.3.0');
  assert.deepEqual(meta.grant, ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest']);
  assert.deepEqual(meta.connect, ['dav.jianguoyun.com', 'www.subtitlecat.com', 'www.avsubtitles.com']);
  for (const entry of [...meta.grant as string[], ...meta.connect as string[]]) assert.equal(entry.includes('*'), false);
  assert.equal(meta.runAt, 'document-idle');
  assert.equal('require' in meta, false);

  for (const file of ['index.ts', 'ui.ts', 'player.ts', 'site.ts', 'storage.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
    assert.equal(src.includes('inner' + 'HTML'), false, `${file} must not use unsafe HTML APIs`);
    assert.equal(src.includes('insertAdjacent' + 'HTML'), false, `${file} must not use insertAdjacentHTML`);
    assert.equal(src.includes('unsafe' + 'Window'), false, `${file} must not use unsafeWindow`);
    assert.equal(src.includes('GM_' + 'xmlhttpRequest'), false, `${file} must not use network GM APIs`);
  }
});

test('normalizeMovieId strips version suffixes and uppercases cross-mirror code', () => {
  for (const raw of [
    'ssis-001',
    'SSIS-001',
    'ssis-001-chinese-subtitle',
    'ssis-001-uncensored',
    'ssis-001-uncensored-leak',
    'ssis-001-leak',
    'ssis-001-ch',
    'ssis-001-hd',
    'ssis-001-4k',
    'ssis-001-chinese-subtitle-uncensored-leak',
    'ssis-001-leak-ch',
    'ssis-001中文字幕',
    'ssis-001 中文字幕',
  ]) {
    assert.equal(normalizeMovieId(raw), 'SSIS-001', raw);
  }
  assert.equal(normalizeMovieId('  fc2-ppv-1234567-uncensored  '), 'FC2-PPV-1234567');
  assert.equal(normalizeMovieId('200gana-1234'), '200GANA-1234');
  assert.equal(normalizeMovieId('   '), '');
});

test('buildResumeKey keeps version suffix and strips language prefix; list paths excluded', () => {
  assert.equal(buildResumeKey('/ssis-001'), 'ssis-001');
  assert.equal(buildResumeKey('/en/ssis-001'), 'ssis-001');
  assert.equal(buildResumeKey('/ja/ssis-001-chinese-subtitle/'), 'ssis-001-chinese-subtitle');
  assert.equal(buildResumeKey('/zh/ssis-001-uncensored-leak?x=1'), 'ssis-001-uncensored-leak');
  assert.equal(buildResumeKey('/ko/fc2-ppv-1234567'), 'fc2-ppv-1234567');

  assert.equal(buildResumeKey('/en/ssis-001-uncensored-leak'), buildResumeKey('/ssis-001-uncensored-leak'));
  assert.notEqual(buildResumeKey('/en/ssis-001'), buildResumeKey('/en/ssis-001-uncensored'));
  assert.notEqual(buildResumeKey('/en/ssis-001'), buildResumeKey('/en/ssis-001-chinese-subtitle'));

  for (const path of ['/ssis-001', '/en/ssis-001-uncensored-leak', '/fc2-ppv-1234567', '/012345-678']) {
    assert.equal(isMoviePage(path), true, path);
  }
  for (const path of [
    '/', '/en', '/search/ssis-001', '/en/search/ssis-001', '/genres/ssis-001',
    '/actresses/ssis-001', '/makers/ssis-001', '/series/ssis-001', '/new', '/en/new/ssis-001',
    '/dm18/ssis-001', '/fc2/ssis-001', '/genres/foo/ssis-001', '/login',
  ]) {
    assert.equal(isMoviePage(path), false, path);
  }
});

test('extractMovieMeta prefers Code/番号/品番 .font-medium and falls back to slug', () => {
  const fakeDocWithCode = (label: string, code: string, heading = '  页面标题  '): Document => {
    const block = {
      querySelector(sel: string) {
        if (sel === 'span') return { textContent: label };
        if (sel === '.font-medium') return { textContent: code };
        return null;
      },
    };
    return {
      title: 'doc title',
      querySelectorAll(sel: string) {
        return sel === '.text-secondary' ? [block] : [];
      },
      querySelector(sel: string) {
        return sel === 'h1' ? { textContent: heading } : null;
      },
    } as unknown as Document;
  };

  const fromDom = extractMovieMeta(fakeDocWithCode('番号:', 'MIDV-123-chinese-subtitle'), '/en/midv-123');
  assert.ok(fromDom);
  assert.equal(fromDom.movieId, 'MIDV-123');
  assert.equal(fromDom.rawId, 'MIDV-123-chinese-subtitle');
  assert.equal(fromDom.resumeKey, 'midv-123');
  assert.equal(fromDom.title, '页面标题');

  const labelMatch = extractMovieMeta(fakeDocWithCode('品番', 'abp-456'), '/en/xyz-999');
  assert.equal(labelMatch?.movieId, 'ABP-456');

  const fallback = extractMovieMeta(fakeDocWithCode('Series', 'WRONG-999'), '/en/ssis-001-uncensored-leak');
  assert.equal(fallback?.movieId, 'SSIS-001');
  assert.equal(fallback?.slug, 'ssis-001-uncensored-leak');
  assert.equal(extractMovieMeta(fakeDocWithCode('Code', 'ABP-456'), '/search/abp-456'), null);
});

test('resume eligibility boundaries: min time, end ratio, duration tolerance and finiteness', () => {
  const duration = 1000; // tolerance = max(60, 20) = 60
  assert.equal(isResumeEligible(resumeEntry({ time: 14.99, duration }), duration), false);
  assert.equal(isResumeEligible(resumeEntry({ time: 15, duration }), duration), true);
  assert.equal(isResumeEligible(resumeEntry({ time: duration * 0.95 - 0.01, duration }), duration), true);
  assert.equal(isResumeEligible(resumeEntry({ time: duration * 0.95, duration }), duration), false);
  assert.equal(isResumeEligible(resumeEntry({ time: 500, duration: duration + 60 }), duration), true);
  assert.equal(isResumeEligible(resumeEntry({ time: 500, duration: duration + 60.01 }), duration), false);
  assert.equal(isResumeEligible(resumeEntry({ time: 500, duration: duration - 60 }), duration), true);

  // Longer duration raises tolerance above 60s (5% is 250, max(60, 100)=100 at duration 5000).
  assert.equal(isResumeEligible(resumeEntry({ time: 1000, duration: 5100 }), 5000), true);
  assert.equal(isResumeEligible(resumeEntry({ time: 1000, duration: 5101 }), 5000), false);

  for (const badDuration of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(isResumeEligible(resumeEntry({ time: 100 }), badDuration), false);
  }
  assert.equal(isResumeEligible(null, 1000), false);
  assert.equal(isResumeEligible(resumeEntry({ time: Number.NaN }), 1000), false);
});

test('formatClock and formatSpeed handle boundaries', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(5), '0:05');
  assert.equal(formatClock(65.9), '1:05');
  assert.equal(formatClock(599), '9:59');
  assert.equal(formatClock(3600), '1:00:00');
  assert.equal(formatClock(3661), '1:01:01');
  assert.equal(formatClock(-10), '0:00');
  assert.equal(formatClock(Number.NaN), '0:00');
  assert.equal(formatSpeed(1), '1.0x');
  assert.equal(formatSpeed(1.25), '1.25x');
  assert.equal(formatSpeed(2), '2.0x');
});

test('keyboard guard ignores editable targets, own dialog, composing and modifiers', () => {
  const plain = { tagName: 'DIV' };
  assert.equal(isEditableNode(plain), false);
  assert.equal(isEditableNode({ tagName: 'INPUT' }), true);
  assert.equal(isEditableNode({ tagName: 'textarea' }), true);
  assert.equal(isEditableNode({ tagName: 'SELECT' }), true);
  assert.equal(isEditableNode({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableNode({ tagName: 'DIV', getAttribute: (n: string) => (n === 'contenteditable' ? '' : null) }), true);
  assert.equal(isEditableNode({ tagName: 'DIV', getAttribute: () => 'false', closest: () => null }), false);

  const ev = (target: unknown, extra: Record<string, unknown> = {}) => ({
    key: 'ArrowLeft',
    target: asEventTarget(target),
    composedPath: () => [asEventTarget(target)],
    ...extra,
  });

  assert.equal(shouldIgnoreKeyEvent(ev(plain)), false);
  assert.equal(shouldIgnoreKeyEvent(ev({ tagName: 'INPUT' })), true);
  assert.equal(shouldIgnoreKeyEvent(ev({ tagName: 'SPAN', closest: () => ({}) })), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain, { isComposing: true })), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain, { ctrlKey: true })), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain, { altKey: true })), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain, { metaKey: true })), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain, { shiftKey: true })), false);

  const inner = { tagName: 'DIV' };
  const dialog = { contains: (node: unknown) => node === inner };
  assert.equal(shouldIgnoreKeyEvent(ev(inner), dialog), true);
  assert.equal(shouldIgnoreKeyEvent({ ...ev(inner), composedPath: () => [asEventTarget(dialog)] }, dialog), true);
  assert.equal(shouldIgnoreKeyEvent(ev(plain), dialog), false);
});

test('shouldBlockPlayerLink blocks non-http(s) and cross-origin _blank links only', () => {
  const base = 'https://missav.ws/en/ssis-001';
  const origin = 'https://missav.ws';
  assert.equal(shouldBlockPlayerLink('javascript:alert(1)', base, origin, '_blank'), true);
  assert.equal(shouldBlockPlayerLink('data:text/html,hi', base, origin, ''), true);
  assert.equal(shouldBlockPlayerLink('https://ads.example/pop', base, origin, '_blank'), true);
  assert.equal(shouldBlockPlayerLink('http://ads.example/pop', base, origin, '_BLANK'), true);
  assert.equal(shouldBlockPlayerLink('https://missav.ws/en/other', base, origin, '_blank'), false);
  assert.equal(shouldBlockPlayerLink('/en/other', base, origin, '_self'), false);
  assert.equal(shouldBlockPlayerLink('https://external.example/', base, origin, '_self'), false);
});

test('resume LRU pruning keeps newest 500 without mutating input', () => {
  const input: Record<string, ResumeEntry> = {};
  for (let i = 0; i < 505; i++) {
    input[`k${i}`] = resumeEntry({ updatedAt: 10_000 + i });
  }
  const pruned = pruneResumeEntries(input);
  assert.equal(Object.keys(pruned).length, RESUME_MAX_ENTRIES);
  for (let i = 0; i < 5; i++) assert.equal(`k${i}` in pruned, false);
  for (let i = 5; i < 505; i++) assert.equal(`k${i}` in pruned, true);
  assert.equal(Object.keys(input).length, 505);
  assert.deepEqual(pruneResumeEntries(input, 0), {});
});

test('daily month math and 13-month index pruning handle year boundaries', () => {
  const now = new Date(2026, 4, 20, 12, 0, 0); // 2026-05-20 local
  assert.equal(formatDayKey(now), '2026-05-20');
  assert.equal(formatMonthKey(now), '2026-05');
  assert.equal(DAILY_MONTH_KEEP, 13);
  assert.equal(monthCutoffKey(now), '2025-05');
  const months = recentMonthKeys(now);
  assert.equal(months.length, 13);
  assert.equal(months[0], '2025-05');
  assert.equal(months[12], '2026-05');

  const jan = new Date(2026, 0, 10);
  assert.equal(monthCutoffKey(jan), '2025-01');
  assert.equal(formatMonthKey(new Date(jan.getFullYear(), jan.getMonth() - 12, 1)), '2025-01');

  const { kept, removed } = pruneMonthIndex(['2025-05', '2025-04', '2025-05', '2024-12', 'invalid'], now);
  assert.deepEqual(kept, ['2025-05']);
  assert.deepEqual(removed, ['2024-12', '2025-04']);

  const added = addDailySeconds(addDailySeconds({}, '2026-05-20', 7), '2026-05-20', 3);
  assert.deepEqual(added, { '2026-05-20': 10 });
});

function installMemoryGm(seed: Record<string, unknown> = {}): {
  store: Record<string, unknown>;
  restore: () => void;
} {
  const store: Record<string, unknown> = { ...seed };
  const prevGet = Object.getOwnPropertyDescriptor(globalThis, 'GM_getValue');
  const prevSet = Object.getOwnPropertyDescriptor(globalThis, 'GM_setValue');
  Object.defineProperty(globalThis, 'GM_getValue', {
    configurable: true,
    writable: true,
    value: (key: string, fallback?: unknown) => (key in store ? store[key] : fallback),
  });
  Object.defineProperty(globalThis, 'GM_setValue', {
    configurable: true,
    writable: true,
    value: (key: string, value: unknown) => {
      store[key] = value === undefined || value === null ? value : structuredClone(value);
    },
  });
  return {
    store,
    restore() {
      if (prevGet) Object.defineProperty(globalThis, 'GM_getValue', prevGet);
      else delete (globalThis as Record<string, unknown>).GM_getValue;
      if (prevSet) Object.defineProperty(globalThis, 'GM_setValue', prevSet);
      else delete (globalThis as Record<string, unknown>).GM_setValue;
    },
  };
}

test('GM-backed storage writes resume LRU, permanent history and cleaned daily buckets', (t) => {
  const seededResume: Record<string, ResumeEntry> = {};
  for (let i = 0; i < 500; i++) {
    seededResume[`old-${i}`] = resumeEntry({ updatedAt: 1000 + i });
  }
  const now = new Date(2026, 4, 20, 12, 0, 0);
  const oldMonth = '2025-04';
  const edgeMonth = '2025-05';
  const currentMonth = formatMonthKey(now);
  const gm = installMemoryGm({
    [STORAGE_KEYS.resume]: seededResume,
    [STORAGE_KEYS.dailyIndex]: [oldMonth, edgeMonth, currentMonth, oldMonth],
    [dailyBucketKey(oldMonth)]: { '2025-04-02': 99 },
    [dailyBucketKey(edgeMonth)]: { '2025-05-03': 42 },
  });
  t.after(() => gm.restore());

  saveResumeEntry('brand-new', resumeEntry({ updatedAt: 999_999 }));
  const resumeMap = gm.store[STORAGE_KEYS.resume] as Record<string, ResumeEntry>;
  assert.equal(Object.keys(resumeMap).length, RESUME_MAX_ENTRIES);
  assert.equal('old-0' in resumeMap, false);
  assert.equal('brand-new' in resumeMap, true);

  recordHistoryWatch({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'A', addedSec: 20, completed: false }, 111);
  recordHistoryWatch({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'A', addedSec: 15, completed: true }, 222);
  const history = loadHistoryEntry('SSIS-001');
  assert.ok(history);
  assert.equal(history.watchedSec, 35);
  assert.equal(history.completed, true);
  assert.equal(history.firstWatchedAt, 111);
  assert.equal(history.lastWatchedAt, 222);

  recordDailyWatch(7, now);
  recordDailyWatch(3, now);
  const bucket = gm.store[dailyBucketKey(currentMonth)] as Record<string, number>;
  assert.equal(bucket[formatDayKey(now)], 10);
  const index = gm.store[STORAGE_KEYS.dailyIndex] as string[];
  assert.equal(index.includes(oldMonth), false);
  assert.equal(index.includes(edgeMonth), true);
  assert.equal(index.includes(currentMonth), true);
  assert.equal(gm.store[dailyBucketKey(oldMonth)], null);
  assert.deepEqual(gm.store[dailyBucketKey(edgeMonth)], { '2025-05-03': 42 });

  const clean = sanitizeSettings({ seekStep: -5, seekLargeStep: 45, autoResume: false });
  assert.equal(clean.seekStep, 10);
  assert.equal(clean.seekLargeStep, 45);
  assert.equal(clean.autoResume, false);
});

test('WatchTimeAccumulator counts only active playback intervals and ignores pauses/gaps', () => {
  const acc = new WatchTimeAccumulator(3000);
  assert.equal(acc.sample(true, 0), 0);
  assert.equal(acc.sample(true, 1000), 1);
  // Pause transition at t=2500: the 1000..2500 interval was active play.
  assert.equal(acc.sample(false, 2500), 1);
  // Long inactive interval produces no watch time.
  assert.equal(acc.sample(false, 100_000), 0);
  // Resuming playback does not retro-count the pause gap (500ms remainder carries).
  assert.equal(acc.sample(true, 101_000), 0);
  assert.equal(acc.sample(true, 101_500), 1); // 500ms remainder + 500ms active = 1s
  assert.equal(acc.sample(true, 102_500), 1);
  acc.reset();
  assert.equal(acc.sample(true, 200_000), 0);
});

test('createSpaRouteWatcher switches movie context on pushState/replaceState even with reused video node', () => {
  let pathname = '/en/ssis-001';
  const popListeners = new Set<() => void>();
  const origPush: HistoryLike['pushState'] = (_data, _unused, url) => {
    if (typeof url === 'string') pathname = url;
  };
  const origReplace: HistoryLike['replaceState'] = (_data, _unused, url) => {
    if (typeof url === 'string') pathname = url;
  };
  const historyObj: HistoryLike = { pushState: origPush, replaceState: origReplace };

  const events: string[] = [];
  const reusedVideo = { id: 'shared-video-node' };
  const state: { activeMovie: { id: string; video: unknown } | null } = {
    activeMovie: {
      id: normalizeMovieId(pathname.split('/').pop() ?? ''),
      video: reusedVideo,
    },
  };

  const watcher = createSpaRouteWatcher({
    historyObj,
    getPathname: () => pathname,
    addPopStateListener: (fn) => {
      popListeners.add(fn);
      return () => popListeners.delete(fn);
    },
    onRouteChange: (nextPath, prevPath) => {
      events.push(`${prevPath}->${nextPath}`);
      if (state.activeMovie) {
        events.push(`teardown:${state.activeMovie.id}`);
        state.activeMovie = null;
      }
      if (isMoviePage(nextPath)) {
        const nextId = normalizeMovieId(nextPath.split('/').pop() ?? '');
        state.activeMovie = { id: nextId, video: reusedVideo };
        events.push(`mount:${nextId}`);
      }
    },
  });

  const getActiveMovie = () => state.activeMovie;

  // pushState from movie A to movie B while reusing the same video element
  historyObj.pushState({}, '', '/en/abw-123-uncensored-leak');
  assert.equal(getActiveMovie()?.id, 'ABW-123');
  assert.equal(getActiveMovie()?.video, reusedVideo);
  assert.deepEqual(events, ['/en/ssis-001->/en/abw-123-uncensored-leak', 'teardown:SSIS-001', 'mount:ABW-123']);

  // replaceState to non-movie page tears down without mounting
  historyObj.replaceState({}, '', '/en/search');
  assert.equal(getActiveMovie(), null);
  assert.equal(events.at(-1), 'teardown:ABW-123');

  // pushState from non-movie page to movie C mounts cleanly
  historyObj.pushState({}, '', '/ja/fc2-ppv-1234567');
  assert.equal(getActiveMovie()?.id, 'FC2-PPV-1234567');
  assert.equal(events.at(-1), 'mount:FC2-PPV-1234567');

  // dispose restores original history methods and removes popstate listener
  watcher.dispose();
  assert.equal(historyObj.pushState, origPush);
  assert.equal(historyObj.replaceState, origReplace);
  assert.equal(popListeners.size, 0);
});
