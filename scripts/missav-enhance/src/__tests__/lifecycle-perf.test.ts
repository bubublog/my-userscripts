import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { STORAGE_KEYS, countUnreadFollows, invalidateLibrarySnapshots, saveCollectionEntry } from '../storage.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { markAllFollowsRead } from '../follow.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { createLibraryUi, mountMovieCardBadges } from '../library-ui.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { createMiniEnv, makeCard, type MiniElement, type MiniEnv } from './mini-dom.ts';

class PageTransitionEventLike extends Event {
  readonly persisted: boolean;
  constructor(type: string, persisted = false) { super(type); this.persisted = persisted; }
}

function seedLibrary(opts: { watched?: string[]; favorited?: string[]; unread?: string[] }): Record<string, unknown> {
  const history: Record<string, unknown> = {};
  for (const id of opts.watched ?? []) {
    history[id] = { movieId: id, slug: id.toLowerCase(), title: id, watchedSec: 120, completed: false, firstWatchedAt: 1, lastWatchedAt: 2, actresses: [], tags: [], maker: '' };
  }
  const collections: Record<string, unknown> = {};
  for (const id of opts.favorited ?? []) {
    collections[id] = { movieId: id, slug: id.toLowerCase(), title: id, actresses: [], tags: [], maker: '', favorited: true, rating: 0, customTags: [], note: '', updatedAt: 10 };
  }
  const follows = opts.unread?.length
    ? { 'actress-a': { slug: 'actress-a', name: 'Actress A', path: '/actresses/actress-a', knownIds: [], unreadIds: [...opts.unread], lastCheckedAt: 1, updatedAt: 1 } }
    : {};
  return {
    [STORAGE_KEYS.history]: history,
    [STORAGE_KEYS.collections]: collections,
    [STORAGE_KEYS.follows]: follows,
    [STORAGE_KEYS.settings]: { followAutoRefresh: false },
  };
}

function badgesIn(el: MiniElement): MiniElement[] {
  return el.querySelectorAll('.mve-card-badge');
}
function onlyBadgeText(el: MiniElement): string | null {
  const list = badgesIn(el);
  return list.length ? list.map((b) => b.textContent).join('|') : null;
}
async function flushMicrotasks(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}
async function settle(env: MiniEnv): Promise<void> {
  await flushMicrotasks();
  await env.flushAllFrames();
  await flushMicrotasks();
}

let importSeq = 0;
async function importFreshIndex(): Promise<void> {
  importSeq++;
  await import(`../index.ts?case=${importSeq}-${Date.now()}`);
}

function installCleanups(env: MiniEnv, t: { after: (fn: () => void) => void }): (fn: () => void) => void {
  invalidateLibrarySnapshots();
  const cleanups: Array<() => void> = [];
  t.after(() => {
    for (const fn of cleanups.reverse()) {
      try { fn(); } catch { /* already torn down */ }
    }
    try {
      env.window.dispatchEvent(new PageTransitionEventLike('pagehide', false));
    } catch { /* already torn down */ }
    env.restore();
    delete (globalThis as Record<string, unknown>).__missavEnhanceLoaded;
    invalidateLibrarySnapshots();
  });
  return (fn: () => void): void => { cleanups.push(fn); };
}

test('index.ts lifecycle: beforeunload + cancelled leave + two bfcache roundtrips preserve functionality and never duplicate mounts', async (t) => {
  const seed = seedLibrary({ watched: ['SSIS-001'], unread: ['SSIS-002'] });
  const env = createMiniEnv({ pathname: '/new', seed });
  installCleanups(env, t);

  const initial = makeCard(env.document, 'ssis-001');
  env.document.body.appendChild(initial.wrapper);
  const stylesBefore = env.document.head.querySelectorAll('style').length;
  const origPush = env.window.history.pushState;
  const origReplace = env.window.history.replaceState;

  await importFreshIndex();

  const scope = globalThis as Record<string, unknown>;
  const launcher = env.document.querySelector('.mve-float-launcher')!;
  assert.ok(launcher, 'launcher mounted on non-movie page');
  assert.equal(launcher.textContent, '片库(1)');
  assert.equal(initial.target.querySelector('.mve-card-badge')?.textContent, '已看');
  assert.equal(env.document.head.querySelectorAll('style').length, stylesBefore + 1);
  assert.equal(scope.__missavEnhanceLoaded, true);
  assert.notEqual(env.window.history.pushState, origPush);
  const patchedPush = env.window.history.pushState;
  assert.equal(env.activeObserverCount, 1, 'exactly one card badge observer');
  assert.equal(env.pendingTimerCount, 1, 'autoFollow timer scheduled');

  // 1) beforeunload (cancelled navigation) must NOT tear anything down.
  env.window.dispatchEvent(new Event('beforeunload'));
  assert.equal(scope.__missavEnhanceLoaded, true);
  assert.equal(env.window.history.pushState, patchedPush);
  assert.equal(launcher.isConnected, true);
  assert.equal(env.activeObserverCount, 1);
  assert.equal(env.pendingTimerCount, 1);

  // Functionality still works after cancelled leave.
  const afterCancel = makeCard(env.document, 'ssis-002');
  env.document.body.appendChild(afterCancel.wrapper);
  await settle(env);
  assert.equal(afterCancel.target.querySelector('.mve-card-badge')?.textContent, '新作');
  assert.equal(afterCancel.target.querySelector('.mve-card-badge')?.classList.contains('is-unread'), true);

  // 2) Two bfcache roundtrips (persisted pagehide/pageshow) keep everything intact.
  const styleEl = env.document.head.querySelector('style')!;
  for (let round = 1; round <= 2; round++) {
    // Simulate cross-tab GM write while page is in bfcache (bypass gmSet).
    const follows = structuredClone(env.gmStore[STORAGE_KEYS.follows]) as Record<string, { unreadIds: string[] }>;
    if (round === 1) follows['actress-a'].unreadIds.push('SSIS-009');
    env.gmStore[STORAGE_KEYS.follows] = follows;

    env.window.dispatchEvent(new PageTransitionEventLike('pagehide', true));
    assert.equal(env.pendingTimerCount, 1, `round ${round}: timer kept across bfcache pagehide`);
    assert.equal(launcher.isConnected, true, `round ${round}: launcher kept across bfcache`);
    env.window.dispatchEvent(new PageTransitionEventLike('pageshow', true));
    await settle(env);

    assert.equal(scope.__missavEnhanceLoaded, true);
    assert.equal(env.window.history.pushState, patchedPush, `round ${round}: history hook not replaced`);
    assert.equal(launcher.isConnected, true);
    assert.equal(env.document.querySelectorAll('.mve-float-launcher').length, 1, `round ${round}: single launcher`);
    assert.equal(env.document.head.querySelector('style') === styleEl, true, `round ${round}: same style element`);
    assert.equal(env.document.head.querySelectorAll('style').length, stylesBefore + 1);
    assert.equal(env.activeObserverCount, 1, `round ${round}: no stacked observers`);
    assert.equal(env.pendingTimerCount, 1, `round ${round}: timer not duplicated`);
    assert.equal(launcher.textContent, '片库(2)', `round ${round}: cross-tab unread reflected on pageshow`);
  }

  // SPA route changes after bfcache restore still mount cleanly without stacking.
  const beforeRouteBadges = env.document.querySelectorAll('.mve-card-badge').length;
  assert.ok(beforeRouteBadges >= 2);
  env.window.history.pushState({}, '', '/trending');
  assert.equal(env.window.history.pushState, patchedPush, 'route watcher patch installed once');
  assert.equal(env.document.querySelectorAll('.mve-float-launcher').length, 1);
  assert.equal(env.activeObserverCount, 1, 'old card observer disposed on SPA route change');
  await settle(env);
  for (const card of [initial.target, afterCancel.target]) {
    assert.equal(badgesIn(card).length, 1, 'no duplicate badges per card after SPA remount');
  }

  // Cross-tab visibilitychange on index.ts updates both badges and launcher with warm snapshot reuse.
  const visFollows = structuredClone(env.gmStore[STORAGE_KEYS.follows]) as Record<string, { unreadIds: string[] }>;
  visFollows['actress-a'].unreadIds.push('SSIS-001');
  env.gmStore[STORAGE_KEYS.follows] = visFollows;
  assert.equal(onlyBadgeText(initial.target), '已看');
  env.resetCounters();
  env.document.hidden = false;
  env.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(env.gmTotalReads, 3, 'index.ts visibility regain reloads 3 tables once, reusing follows for launcher');
  assert.equal(onlyBadgeText(initial.target), '已看·新作', 'existing badge updated on visibility regain (watched + unread)');
  await flushMicrotasks();
  assert.equal(env.gmTotalReads, 3, 'launcher unread refresh reuses cached follows snapshot (0 extra GM reads)');
  assert.equal(launcher.textContent, '片库(3)', 'launcher unread updated on visibility regain');

  // Final non-persisted pagehide cleans everything once.
  env.window.dispatchEvent(new PageTransitionEventLike('pagehide', false));
  assert.equal(env.window.history.pushState, origPush);
  assert.equal(env.window.history.replaceState, origReplace);
  assert.equal(env.pendingTimerCount, 0);
  assert.equal(env.pendingRafCount, 0);
  assert.equal(env.activeObserverCount, 0);
});

test('index.ts lifecycle: final non-persisted pagehide is idempotent with zero post-unload refresh or GM reads', async (t) => {
  const seed = seedLibrary({ watched: ['SSIS-001'], unread: ['SSIS-003'] });
  const env = createMiniEnv({ pathname: '/new', seed });
  installCleanups(env, t);

  env.document.body.appendChild(makeCard(env.document, 'ssis-001').wrapper);
  const origPush = env.window.history.pushState;
  await importFreshIndex();
  await settle(env);
  assert.notEqual(env.window.history.pushState, origPush, 'bootstrap patched history.pushState');
  // Queue pending observer delivery and pending rAF right before unload.
  env.document.body.appendChild(makeCard(env.document, 'ssis-003').wrapper);
  await flushMicrotasks(2);
  assert.equal(env.pendingRafCount, 1, 'rAF scheduled before unload');
  const stylesMounted = env.document.head.querySelectorAll('style').length;

  const readsBeforeUnload = env.gmTotalReads;
  env.window.dispatchEvent(new Event('beforeunload'));
  env.window.dispatchEvent(new PageTransitionEventLike('pagehide', false));

  assert.equal(env.gmTotalReads, readsBeforeUnload, 'teardown itself performs zero GM reads');
  assert.equal(env.window.pendingRafCount ?? env.pendingRafCount, 0, 'pending rAF cancelled on unload');
  assert.equal(env.pendingTimerCount, 0, 'autoFollow timer cleared on unload');
  assert.equal(env.activeObserverCount, 0, 'MutationObserver disconnected on unload');
  assert.equal(env.document.querySelector('.mve-float-launcher'), null, 'launcher removed');
  assert.equal(env.document.querySelectorAll('.mve-card-badge').length, 0, 'all badges removed');
  assert.equal(env.document.head.querySelectorAll('style').length, stylesMounted - 1, 'style removed');
  assert.equal(env.window.history.pushState !== origPush, false, 'history.pushState restored');
  assert.equal((globalThis as Record<string, unknown>).__missavEnhanceLoaded, undefined);

  // Try to trigger post-unload work: rAF, microtasks, timers, visibility/pageshow, DOM mutations, refresh.
  await settle(env);
  env.runAllTimers();
  env.document.hidden = false;
  env.document.dispatchEvent(new Event('visibilitychange'));
  env.window.dispatchEvent(new PageTransitionEventLike('pageshow', true));
  env.window.dispatchEvent(new PageTransitionEventLike('pagehide', false)); // repeated pagehide idempotent
  env.document.body.appendChild(makeCard(env.document, 'ssis-001').wrapper);
  await settle(env);
  env.window.history.pushState({}, '', '/trending');

  assert.equal(env.gmTotalReads, readsBeforeUnload, 'zero GM reads after non-persisted teardown');
  assert.equal(env.document.querySelectorAll('.mve-card-badge').length, 0, 'no badges re-created after unload');
  assert.equal(env.document.querySelectorAll('.mve-float-launcher').length, 0, 'no launcher re-created after unload');
});

test('mountMovieCardBadges: infinite scroll batches into rAF, processes incrementally, and reuses cached GM snapshots', async (t) => {
  const watched = Array.from({ length: 40 }, (_, i) => `SSIS-${String(i + 1).padStart(3, '0')}`);
  const favorited = Array.from({ length: 40 }, (_, i) => `SSIS-${String(i + 21).padStart(3, '0')}`);
  const unread = Array.from({ length: 30 }, (_, i) => `SSIS-${String(i + 51).padStart(3, '0')}`);
  const env = createMiniEnv({ pathname: '/new', seed: seedLibrary({ watched, favorited, unread }) });
  const addCleanup = installCleanups(env, t);

  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  const allTargets: MiniElement[] = [];
  for (let i = 1; i <= 42; i++) {
    // Include ssis-065 (unread only) and ssis-055 (favorited + unread) among initial cards.
    const n = i <= 40 ? i : i === 41 ? 65 : 55;
    const card = makeCard(env.document, `ssis-${String(n).padStart(3, '0')}`);
    container.appendChild(card.wrapper);
    allTargets.push(card.target);
  }

  env.resetCounters();
  const handle = mountMovieCardBadges();
  addCleanup(handle);

  // Initial mount: exactly 1 full scan and 3 GM table reads.
  assert.equal(env.metrics.fullPageLinkScans, 1);
  assert.equal(env.gmTotalReads, 3);
  assert.equal(env.gmReads[STORAGE_KEYS.history], 1);
  assert.equal(env.gmReads[STORAGE_KEYS.collections], 1);
  assert.equal(env.gmReads[STORAGE_KEYS.follows], 1);
  assert.equal(container.querySelectorAll('.mve-card-badge').length, 42, 'each card badged once despite 2 same-slug anchors');
  assert.equal(onlyBadgeText(allTargets[0]), '已看');
  assert.equal(onlyBadgeText(allTargets[20]), '已藏', 'favorited takes precedence over history');
  assert.equal(onlyBadgeText(allTargets[40]), '新作');
  assert.equal(onlyBadgeText(allTargets[41]), '已藏·新作');

  // Warm snapshots shared with countUnreadFollows (no extra follows read).
  assert.equal(countUnreadFollows(), unread.length);
  assert.equal(env.gmTotalReads, 3);

  env.resetCounters();

  // Phase A: multiple microtask-separated DOM changes coalesce into ONE animation frame.
  const batchACards: MiniElement[] = [];
  for (let i = 0; i < 5; i++) {
    const c = makeCard(env.document, `ssis-${String(61 + i).padStart(3, '0')}`);
    container.appendChild(c.wrapper);
    batchACards.push(c.target);
  }
  await flushMicrotasks(2); // MutationObserver callback has run (schedules rAF), rAF not yet run
  assert.equal(env.pendingRafCount, 1, 'exactly 1 rAF scheduled for burst');
  assert.equal(badgesIn(batchACards[0]).length, 0, 'incremental badge work deferred to rAF, not per-microtask');

  for (let turn = 0; turn < 3; turn++) {
    await flushMicrotasks(1);
    const c = makeCard(env.document, `ssis-${String(66 + turn).padStart(3, '0')}`);
    container.appendChild(c.wrapper);
    batchACards.push(c.target);
    const spinner = env.document.createElement('div');
    spinner.className = 'spinner';
    container.appendChild(spinner);
    spinner.remove();
    await flushMicrotasks(2);
  }
  assert.equal(env.pendingRafCount, 1, 'still only 1 pending rAF across many microtasks');
  assert.equal(env.metrics.rafScheduled, 1, 'coalesced to a single rAF request');

  env.flushAnimationFrame();
  await settle(env);
  for (const tEl of batchACards) {
    assert.equal(onlyBadgeText(tEl), '新作', 'all burst cards badged after single frame');
  }
  assert.equal(env.gmTotalReads, 0, 'zero GM reads for incremental burst (snapshots warm)');
  assert.equal(env.metrics.fullPageScans, 0, 'zero document.querySelectorAll scans during incremental burst');
  assert.equal(env.pendingRafCount, 0, 'own badge DOM writes do not trigger follow-up rAF loops');

  // Phase B: 10 rounds of infinite scroll (20 new cards per round) + micro-mutations between frames.
  env.resetCounters();
  const newScrollTargets: MiniElement[] = [];
  for (let round = 0; round < 10; round++) {
    for (let j = 0; j < 20; j++) {
      const idx = (round * 20 + j) % 60 + 1;
      const slug = `ssis-${String(idx).padStart(3, '0')}`;
      const c = makeCard(env.document, slug);
      container.appendChild(c.wrapper);
      newScrollTargets.push(c.target);
    }
    // Non-card micro-mutations in separate microtask turns (no new rAF flush yet).
    for (let k = 0; k < 3; k++) {
      const node = env.document.createElement('div');
      node.textContent = `loading ${round}:${k}`;
      container.appendChild(node);
      await flushMicrotasks(1);
      node.remove();
      await flushMicrotasks(1);
    }
    env.flushAnimationFrame();
    await settle(env);
  }

  assert.equal(env.metrics.fullPageScans, 0, 'zero full-page scans across 10 infinite scroll rounds');
  assert.equal(env.metrics.fullPageLinkScans, 0, 'zero full-page link scans across infinite scroll');
  assert.equal(env.gmTotalReads, 0, 'zero GM_getValue calls across 10 infinite scroll rounds');
  assert.ok(env.metrics.anchorsEnumerated < 4000, `only added subtrees queried (${env.metrics.anchorsEnumerated} anchors vs ~${allTargets.length * 2 + 200 * 2} on page)`);
  for (const target of newScrollTargets) {
    assert.equal(badgesIn(target).length, 1, 'each new card has exactly one badge');
  }
  // Removed cards get cleaned and can be reinserted without duplicate badges.
  const removedSample = newScrollTargets.slice(0, 5);
  for (const target of removedSample) target.remove();
  await settle(env);
  for (const target of removedSample) assert.equal(badgesIn(target).length, 0, 'detached card badge removed from node');
  for (const target of removedSample) container.appendChild(target);
  await settle(env);
  for (const target of removedSample) assert.equal(badgesIn(target).length, 1, 'reinserted card has exactly one badge');

  // Unrelated non-card removals trigger neither link queries nor GM reads nor badge DOM changes.
  env.resetCounters();
  for (let i = 0; i < 5; i++) {
    const indicator = env.document.createElement('div');
    indicator.textContent = `status-${i}`;
    env.document.body.appendChild(indicator);
    await flushMicrotasks(1);
    indicator.remove();
    await flushMicrotasks(2);
    env.flushAnimationFrame();
  }
  await settle(env);
  assert.equal(env.metrics.elementLinkQueries, 0, 'unrelated non-card DOM add/remove performs zero a[href] queries');
  assert.equal(env.gmTotalReads, 0, 'unrelated non-card DOM add/remove performs zero GM reads');
  assert.equal(env.pendingRafCount, 0, 'no self-triggered rAF loop from badge writes');

  handle();
});

test('mountMovieCardBadges: duplicate slugs, card node reuse via href attribute and child replacement, detach/reinsert', async (t) => {
  const env = createMiniEnv({
    pathname: '/new',
    seed: seedLibrary({ watched: ['SSIS-001'], favorited: ['SSIS-002'], unread: ['SSIS-003'] }),
  });
  const addCleanup = installCleanups(env, t);

  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  const handle = mountMovieCardBadges();
  addCleanup(handle);

  // Duplicate slug across two separate cards -> 1 badge per card, stable under refresh.
  const cardA = makeCard(env.document, 'ssis-001');
  const cardB = makeCard(env.document, 'ssis-001');
  container.appendChild(cardA.wrapper);
  container.appendChild(cardB.wrapper);
  await settle(env);
  assert.equal(onlyBadgeText(cardA.target), '已看');
  assert.equal(onlyBadgeText(cardB.target), '已看');
  assert.equal(badgesIn(cardA.target).length, 1);
  assert.equal(badgesIn(cardB.target).length, 1);
  handle.refresh();
  assert.equal(badgesIn(cardA.target).length, 1, 'explicit refresh keeps 1 badge on duplicate-slug card A');
  assert.equal(badgesIn(cardB.target).length, 1, 'explicit refresh keeps 1 badge on duplicate-slug card B');

  // Duplicate slug: multiple same-slug anchors inside one .thumbnail -> only 1 badge on target.
  const multiLink = makeCard(env.document, 'ssis-002');
  const extraA = env.document.createElement('a');
  extraA.setAttribute('href', '/ssis-002');
  multiLink.target.appendChild(extraA);
  container.appendChild(multiLink.wrapper);
  await settle(env);
  assert.equal(badgesIn(multiLink.target).length, 1, '3 same-slug anchors in one .thumbnail yield 1 badge');
  assert.equal(onlyBadgeText(multiLink.target), '已藏');

  // Removing one duplicate-slug card does not affect the other; reinsert restores cleanly.
  cardA.wrapper.remove();
  await settle(env);
  assert.equal(badgesIn(cardA.target).length, 0);
  assert.equal(onlyBadgeText(cardB.target), '已看');
  container.appendChild(cardA.wrapper);
  await settle(env);
  assert.equal(badgesIn(cardA.target).length, 1);

  // Card node reuse via href attribute on the SAME anchor / SAME .thumbnail node.
  const recycled = makeCard(env.document, 'ssis-001');
  const setCardHref = (slug: string): void => {
    for (const a of recycled.target.querySelectorAll('a[href]')) a.setAttribute('href', `/${slug}`);
  };
  container.appendChild(recycled.wrapper);
  await settle(env);
  assert.equal(onlyBadgeText(recycled.target), '已看');
  const badgeSpan = recycled.target.querySelector('.mve-card-badge')!;

  setCardHref('ssis-002'); // watched -> favorited
  await settle(env);
  assert.equal(badgesIn(recycled.target).length, 1);
  assert.equal(onlyBadgeText(recycled.target), '已藏', 'badge text updated in place on href reuse');
  assert.equal(recycled.target.querySelector('.mve-card-badge'), badgeSpan, 'same badge span reused');

  setCardHref('ssis-999'); // no library data -> old badge must NOT linger
  await settle(env);
  assert.equal(badgesIn(recycled.target).length, 0, 'stale badge removed when reused node points to unbadged movie');

  setCardHref('ssis-003'); // unread
  await settle(env);
  assert.equal(onlyBadgeText(recycled.target), '新作');
  assert.equal(badgesIn(recycled.target)[0].classList.contains('is-unread'), true, 'is-unread class set on reuse');

  // Also verify href-only attribute mutation on a bare <a> target (no .thumbnail wrapper).
  const bare = makeCard(env.document, 'ssis-001', { wrapInThumbnail: false });
  container.appendChild(bare.wrapper);
  await settle(env);
  assert.equal(onlyBadgeText(bare.target), '已看');
  bare.anchor.setAttribute('href', '/ssis-003');
  await settle(env);
  assert.equal(onlyBadgeText(bare.target), '新作', 'single href attribute mutation on bare anchor updates badge');
  bare.anchor.setAttribute('href', '/ssis-888');
  await settle(env);
  assert.equal(badgesIn(bare.target).length, 0, 'href mutation to unbadged movie removes badge');

  // Reuse by replacing inner anchor child (childList mutation only, no href attribute mutation).
  for (const a of recycled.target.querySelectorAll('a[href]')) a.remove();
  const newAnchor = env.document.createElement('a');
  newAnchor.setAttribute('href', '/ssis-001');
  newAnchor.textContent = 'SSIS-001';
  recycled.target.appendChild(newAnchor);
  await settle(env);
  assert.equal(onlyBadgeText(recycled.target), '已看');
  assert.equal(badgesIn(recycled.target)[0].classList.contains('is-unread'), false, 'is-unread class cleared when reusing target');
  assert.equal(badgesIn(recycled.target).length, 1);

  // Removing all links from a still-connected badged .thumbnail clears its stale badge without GM reads.
  setCardHref('ssis-001');
  await settle(env);
  assert.equal(onlyBadgeText(recycled.target), '已看');
  for (const a of recycled.target.querySelectorAll('a[href]')) a.remove();
  env.resetCounters();
  await settle(env);
  assert.equal(badgesIn(recycled.target).length, 0, 'badge removed when last anchor removed from connected card target');
  assert.equal(env.gmTotalReads, 0, 'removal cleanup uses cached snapshot without GM reads');

  // Detach -> change href while detached -> reinsert.
  recycled.target.appendChild(newAnchor);
  setCardHref('ssis-001');
  recycled.wrapper.remove();
  container.appendChild(recycled.wrapper);
  await settle(env);
  assert.equal(onlyBadgeText(recycled.target), '已看');
  recycled.wrapper.remove();
  await settle(env);
  assert.equal(badgesIn(recycled.target).length, 0);
  setCardHref('ssis-999');
  container.appendChild(recycled.wrapper);
  await settle(env);
  assert.equal(badgesIn(recycled.target).length, 0, 'no stale badge re-attached on detached node reuse');
});

test('mountMovieCardBadges + storage snapshots: invalidation on own writes, explicit refresh, visibilitychange & pageshow', async (t) => {
  const env = createMiniEnv({
    pathname: '/new',
    seed: seedLibrary({ watched: ['SSIS-001'], favorited: ['SSIS-002'], unread: ['SSIS-001', 'SSIS-003'] }),
  });
  const addCleanup = installCleanups(env, t);

  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  const card1 = makeCard(env.document, 'ssis-001');
  const card3 = makeCard(env.document, 'ssis-003');
  container.appendChild(card1.wrapper);
  container.appendChild(card3.wrapper);

  const handle = mountMovieCardBadges();
  addCleanup(handle);
  assert.equal(onlyBadgeText(card1.target), '已看·新作');
  assert.equal(onlyBadgeText(card3.target), '新作');

  // Own write via gmSet invalidates ONLY the affected table snapshot; other snapshots stay warm.
  saveCollectionEntry({ movieId: 'SSIS-003', slug: 'ssis-003', title: 'SSIS-003', actresses: [], tags: [], maker: '', favorited: true, rating: 0, customTags: [], note: '', updatedAt: 99 });
  env.resetCounters();
  handle.refresh(); // explicit refresh invalidates & reloads all 3 once
  assert.equal(env.gmTotalReads, 3, 'explicit refresh reloads all 3 snapshots once');
  assert.equal(onlyBadgeText(card3.target), '已藏·新作', 'badge reflects own write after explicit refresh');
  env.resetCounters();
  await settle(env);
  assert.equal(env.gmTotalReads, 0, 'snapshots warm again after explicit refresh');

  // Own write without explicit refresh: next incremental rAF re-reads ONLY follows table and then caches it.
  markAllFollowsRead();
  env.resetCounters();
  assert.equal(countUnreadFollows(), 0, 'countUnreadFollows never serves stale data after own write');
  assert.equal(env.gmReads[STORAGE_KEYS.follows], 1, 'follows snapshot lazily reloaded once after invalidation');
  assert.equal(env.gmReads[STORAGE_KEYS.history] ?? 0, 0, 'history snapshot not invalidated by follows write');
  assert.equal(env.gmReads[STORAGE_KEYS.collections] ?? 0, 0, 'collections snapshot not invalidated by follows write');
  env.resetCounters();
  const cardNew = makeCard(env.document, 'ssis-002');
  container.appendChild(cardNew.wrapper);
  await settle(env);
  assert.equal(env.gmTotalReads, 0, 'reloaded follows snapshot cached warm for subsequent rAF');
  assert.equal(onlyBadgeText(cardNew.target), '已藏', 'new card badge uses fresh follows snapshot (no stale 新作)');
  handle.refresh();
  assert.equal(onlyBadgeText(card1.target), '已看', 'reconcileAll updates existing badge after own write');
  env.resetCounters();
  await settle(env);
  assert.equal(env.gmTotalReads, 0);

  // Cross-tab writes directly to GM store (no gmSet) stay invisible until pageshow/visibilitychange/explicit refresh.
  const writeCrossTabFollows = (ids: string[]): void => {
    const follows = structuredClone(env.gmStore[STORAGE_KEYS.follows]) as Record<string, { unreadIds: string[] }>;
    follows['actress-a'].unreadIds = ids;
    env.gmStore[STORAGE_KEYS.follows] = follows;
  };
  writeCrossTabFollows(['SSIS-002']); // mark SSIS-002 unread from "another tab"

  env.document.hidden = true;
  env.resetCounters();
  env.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(env.gmTotalReads, 0, 'hidden visibilitychange does not invalidate or refresh');
  assert.equal(onlyBadgeText(cardNew.target), '已藏', 'hidden visibilitychange keeps badges untouched');

  env.document.hidden = false;
  env.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(env.gmTotalReads, 3, 'visible visibilitychange invalidates and reloads 3 snapshots');
  assert.equal(onlyBadgeText(cardNew.target), '已藏·新作', 'cross-tab update reflected on visibility regain');
  env.resetCounters();
  container.appendChild(makeCard(env.document, 'ssis-001').wrapper);
  await settle(env);
  assert.equal(env.gmTotalReads, 0, 'snapshot re-cached warm after visibility refresh');

  writeCrossTabFollows(['SSIS-001', 'SSIS-002']);
  env.window.dispatchEvent(new PageTransitionEventLike('pageshow', true));
  assert.equal(env.gmTotalReads, 3, 'pageshow invalidates and reloads 3 snapshots');
  assert.equal(onlyBadgeText(cardNew.target), '已藏·新作', 'pageshow refresh updated badges');

  writeCrossTabFollows([]);
  env.resetCounters();
  handle.refresh();
  assert.equal(env.gmTotalReads, 3, 'explicit refresh invalidates cache and re-reads GM tables');
  assert.equal(onlyBadgeText(cardNew.target), '已藏', 'explicit refresh sees cross-tab clear');

  // Also verify launcher shares the cached follows snapshot (0 extra GM reads once warm).
  env.resetCounters();
  const libUi = createLibraryUi({
    getMovieMeta: () => null, getSubtitleController: () => null, setModalRoot: () => undefined,
  });
  libUi.mountFloatingLauncher(true);
  assert.equal(env.gmTotalReads, 0, 'launcher unread count served from warm follows snapshot');
  assert.equal(libUi.isOpen(), false);
  libUi.dispose();
  assert.equal(env.document.querySelector('.mve-float-launcher'), null, 'launcher removed on libraryUi dispose');
});

test('mountMovieCardBadges: cleanup and signal abort leave zero residual refresh, timers, rAF or GM reads', async () => {
  for (const mode of ['manual', 'signal'] as const) {
    const env = createMiniEnv({ pathname: '/new', seed: seedLibrary({ watched: ['SSIS-001'], unread: ['SSIS-002'] }) });
    invalidateLibrarySnapshots();
    env.document.body.appendChild(makeCard(env.document, 'ssis-001').wrapper);
    const ac = new AbortController();
    const handle = mountMovieCardBadges({ signal: ac.signal });
    try {
      await settle(env);
      assert.equal(env.document.querySelectorAll('.mve-card-badge').length, 1);

      // Queue pending rAF + pending MutationObserver records.
      env.document.body.appendChild(makeCard(env.document, 'ssis-002').wrapper);
      await flushMicrotasks(2);
      assert.equal(env.pendingRafCount, 1);
      env.resetCounters();

      if (mode === 'manual') handle(); else ac.abort();
      assert.equal(env.pendingRafCount, 0, `${mode}: pending rAF cancelled`);
      assert.equal(env.activeObserverCount, 0, `${mode}: observer disconnected`);
      assert.equal(env.document.querySelectorAll('.mve-card-badge').length, 0, `${mode}: badges removed on cleanup`);
      assert.equal(env.gmTotalReads, 0, `${mode}: cleanup itself reads no GM storage`);

      // Aggressively provoke refresh after disposal.
      await settle(env);
      env.document.hidden = false;
      env.document.dispatchEvent(new Event('visibilitychange'));
      env.window.dispatchEvent(new PageTransitionEventLike('pageshow', true));
      for (let i = 0; i < 5; i++) env.document.body.appendChild(makeCard(env.document, 'ssis-002').wrapper);
      ac.abort(); // repeated abort / manual cleanup idempotent
      handle();
      handle.refresh(); // explicit refresh after dispose must be a complete no-op
      await settle(env);

      assert.equal(env.gmTotalReads, 0, `${mode}: zero GM reads after dispose`);
      assert.equal(env.pendingRafCount, 0, `${mode}: zero pending rAF after dispose`);
      assert.equal(env.document.querySelectorAll('.mve-card-badge').length, 0, `${mode}: zero badges after dispose`);
    } finally {
      handle();
      env.restore();
      invalidateLibrarySnapshots();
    }
  }

  // Pre-aborted signal never mounts or reads GM.
  invalidateLibrarySnapshots();
  const env2 = createMiniEnv({ pathname: '/new', seed: seedLibrary({ watched: ['SSIS-001'] }) });
  const pre = new AbortController(); pre.abort();
  try {
    const h2 = mountMovieCardBadges({ signal: pre.signal });
    assert.equal(env2.gmTotalReads, 0);
    assert.equal(env2.activeObserverCount, 0);
    h2.refresh();
    assert.equal(env2.gmTotalReads, 0);
  } finally {
    env2.restore();
    invalidateLibrarySnapshots();
  }
});

test('index.ts lifecycle source contract: no unconditional beforeunload teardown', () => {
  const src = readFileSync(fileURLToPath(new URL('../index.ts', import.meta.url)), 'utf8');
  assert.equal(src.includes("addEventListener('beforeunload'"), false, 'beforeunload listener removed');
  assert.match(src, /addEventListener\('pagehide', \(e: PageTransitionEvent\) => \{ if \(!e\.persisted\) teardownAll\(\); \}/);
});
