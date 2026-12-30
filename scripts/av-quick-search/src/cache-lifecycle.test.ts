import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildSync } from 'esbuild';
import { toSafeHttpUrl as toSharedSafeHttpUrl } from '@my-userscripts/shared';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { toSafeHttpUrl } from './engines.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { createDetailFetcher, CACHE_STORAGE_KEY, CACHE_TTL_MS, CACHE_MAX_ENTRIES, CACHE_FLUSH_DELAY_MS } from './fetcher.ts';
import type { AvDetail, CacheData, CacheEntry } from './fetcher';

/* -------------------------------------------------------------------------- */
/* URL whitelist & control-character guard                                    */
/* -------------------------------------------------------------------------- */

test('toSafeHttpUrl reuses shared guard and keeps protocol/control-char blocking behavior identical', () => {
  const src = readFileSync(fileURLToPath(new URL('./engines.ts', import.meta.url)), 'utf8');
  assert.match(src, /from '@my-userscripts\/shared'/, 'engines.ts must import from @my-userscripts/shared');

  const badStrings = [
    'javascript:alert(1)',
    '  JaVaScRiPt:alert(1)  ',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.com/uuid',
    'about:blank',
    'mailto:user@example.com',
    'ftp://example.com/file',
    'ht\rtps://example.com',
    'https://example.com/a\nb',
    'https://example.com/a\tb',
    'java\0script:alert(1)',
    'https://example.com/\u007f',
    'https://\u0001example.com',
    'https://example.com/\u001fpath',
    'javascript:alert(1)\u0000',
    '',
    '   \r\n\t  ',
    'https://[invalid-host',
  ];
  for (const bad of badStrings) {
    assert.equal(toSafeHttpUrl(bad), null, `expected null for ${JSON.stringify(bad)}`);
    assert.equal(toSafeHttpUrl(bad, 'https://javbus.com/'), null, `expected null with base for ${JSON.stringify(bad)}`);
  }

  assert.equal(toSafeHttpUrl(null), null);
  assert.equal(toSafeHttpUrl(undefined), null);
  assert.equal(toSafeHttpUrl('https://example.com/a b'), 'https://example.com/a%20b');
  assert.equal(toSafeHttpUrl('http://example.com/plain'), 'http://example.com/plain');
  assert.equal(toSafeHttpUrl('/pics/x.jpg', 'https://javbus.com/'), 'https://javbus.com/pics/x.jpg');
  assert.equal(toSafeHttpUrl('/relative/path'), null);
  assert.equal(toSafeHttpUrl('https://example.com/x', 'not-a-valid-base'), null);
  // Legacy parity: empty base string falls back to absolute-URL parsing.
  assert.equal(toSafeHttpUrl('https://example.com/a', ''), 'https://example.com/a');

  // Cross-check return values directly against the shared implementation across the corpus.
  const bases: Array<string | undefined> = [undefined, 'https://javbus.com/dir/', '', 'not-a-valid-base'];
  for (const input of [...badStrings, 'https://example.com/ok?a=1', '/rel', 'HTTP://Example.COM/Path']) {
    for (const base of bases) {
      assert.equal(toSafeHttpUrl(input, base), toSharedSafeHttpUrl(input, base || undefined));
    }
  }
});

/* -------------------------------------------------------------------------- */
/* Lifecycle harness (bundled index.ts in vm with minimal DOM/EventTarget)    */
/* -------------------------------------------------------------------------- */

type FakeListener = (event: Record<string, unknown>) => void;

class FakeEventTarget {
  protected listeners = new Map<string, Set<FakeListener>>();

  addEventListener(
    type: string,
    fn: FakeListener,
    options?: boolean | { signal?: AbortSignal; once?: boolean; [key: string]: unknown },
  ): void {
    const signal = typeof options === 'object' ? options.signal : undefined;
    if (signal?.aborted) return;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    const listener: FakeListener = typeof options === 'object' && options.once
      ? (ev) => {
          set.delete(listener);
          fn(ev);
        }
      : fn;
    set.add(listener);
    signal?.addEventListener('abort', () => set.delete(listener), { once: true });
  }

  removeEventListener(type: string, fn: FakeListener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, props: Record<string, unknown> = {}): void {
    const event: Record<string, unknown> = { type, persisted: false, ...props };
    for (const fn of Array.from(this.listeners.get(type) ?? [])) fn(event);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeElement extends FakeEventTarget {
  nodeType = 1;
  tagName: string;
  style: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  className = '';
  textContent = '';

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
  }

  setAttribute(key: string, value: string): void {
    this.attrs[key] = value;
  }
  getAttribute(key: string): string | null {
    return this.attrs[key] ?? null;
  }
  hasAttribute(key: string): boolean {
    return key in this.attrs;
  }
  appendChild<T extends FakeElement>(child: T): T {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild<T extends FakeElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
  contains(node: unknown): boolean {
    let cur = node as FakeElement | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

const INDEX_BUNDLE = buildSync({
  entryPoints: [fileURLToPath(new URL('./index.ts', import.meta.url))],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  write: false,
}).outputFiles[0].text;

function createPageSandbox(readyState: 'loading' | 'complete' = 'complete') {
  const windowObj = new FakeEventTarget();
  const documentTarget = new FakeEventTarget();
  const documentElement = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const document = Object.assign(documentTarget, {
    nodeType: 9,
    readyState,
    documentElement,
    head,
    body,
    activeElement: null,
    createElement: (tag: string) => new FakeElement(tag),
    createTreeWalker: () => ({ nextNode: () => null }),
    contains: (node: unknown) => documentElement.contains(node),
  });

  const observers: Array<{ observed: number; disconnected: boolean }> = [];
  class FakeMutationObserver {
    private rec: { observed: number; disconnected: boolean };
    constructor(_cb: unknown) {
      this.rec = { observed: 0, disconnected: false };
      observers.push(this.rec);
    }
    observe(): void {
      this.rec.observed++;
    }
    disconnect(): void {
      this.rec.disconnected = true;
    }
  }

  const sandbox: Record<string, unknown> = {
    document,
    window: windowObj,
    MutationObserver: FakeMutationObserver,
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    AbortController,
    URL,
    console,
    setTimeout,
    clearTimeout,
  };
  const context = vm.createContext(sandbox);
  const runScript = () => vm.runInContext(INDEX_BUNDLE, context);
  const flag = () => vm.runInContext('globalThis.__avQuickSearchLoaded', context);
  const snapshot = () => ({
    styles: head.children.filter((c) => c.tagName === 'STYLE').length,
    activeObservers: observers.filter((o) => o.observed > 0 && !o.disconnected).length,
    docMouseover: documentTarget.listenerCount('mouseover'),
    docMouseup: documentTarget.listenerCount('mouseup'),
    htmlMouseleave: documentElement.listenerCount('mouseleave'),
    winPagehide: windowObj.listenerCount('pagehide'),
    winBeforeunload: windowObj.listenerCount('beforeunload'),
    flag: flag(),
  });
  return { windowObj, documentTarget, runScript, snapshot };
}

test('lifecycle: beforeunload cancellation and two bfcache round-trips keep instance; non-persisted pagehide tears down', () => {
  const page = createPageSandbox('complete');
  page.runScript();
  const mounted = {
    styles: 1,
    activeObservers: 1,
    docMouseover: 1,
    docMouseup: 1,
    htmlMouseleave: 1,
    winPagehide: 1,
    winBeforeunload: 0,
    flag: true,
  };
  assert.deepEqual(page.snapshot(), mounted, 'mounted exactly once with pagehide and no beforeunload teardown');

  // Duplicate script injection in the same page must be a no-op.
  page.runScript();
  assert.deepEqual(page.snapshot(), mounted, 'no duplicate mount when script runs again');

  // User cancels navigation: beforeunload may fire, UI must stay alive.
  page.windowObj.dispatch('beforeunload');
  assert.deepEqual(page.snapshot(), mounted, 'beforeunload must not destroy the instance');

  // Two bfcache enter/restore round-trips must preserve the original instance without duplication.
  for (let trip = 1; trip <= 2; trip++) {
    page.windowObj.dispatch('pagehide', { persisted: true });
    assert.deepEqual(page.snapshot(), mounted, `trip ${trip}: bfcache pagehide must not tear down`);
    page.windowObj.dispatch('pageshow', { persisted: true });
    assert.deepEqual(page.snapshot(), mounted, `trip ${trip}: bfcache pageshow must not remount duplicates`);
  }

  // Final real navigation away: non-persisted pagehide performs idempotent cleanup.
  page.windowObj.dispatch('pagehide', { persisted: false });
  assert.deepEqual(page.snapshot(), {
    styles: 0,
    activeObservers: 0,
    docMouseover: 0,
    docMouseup: 0,
    htmlMouseleave: 0,
    winPagehide: 0,
    winBeforeunload: 0,
    flag: false,
  });

  page.windowObj.dispatch('pagehide', { persisted: false });
  page.windowObj.dispatch('pageshow', { persisted: false });
  assert.equal(page.snapshot().styles, 0, 'teardown is idempotent and pageshow does not resurrect torn-down page');
});

test('lifecycle: deferred DOMContentLoaded mount dedupes and clean re-init works after teardown', () => {
  const page = createPageSandbox('loading');
  page.runScript();
  page.runScript();
  assert.equal(page.snapshot().styles, 0, 'not mounted before DOMContentLoaded');
  assert.equal(page.documentTarget.listenerCount('DOMContentLoaded'), 1, 'only one DOMContentLoaded callback registered');

  (page.documentTarget as unknown as { readyState: string }).readyState = 'complete';
  page.documentTarget.dispatch('DOMContentLoaded');
  assert.equal(page.snapshot().styles, 1);
  assert.equal(page.snapshot().activeObservers, 1);
  assert.equal(page.documentTarget.listenerCount('DOMContentLoaded'), 0, 'once listener removed after firing');

  page.windowObj.dispatch('pagehide', { persisted: true });
  page.windowObj.dispatch('pageshow', { persisted: true });
  assert.equal(page.snapshot().styles, 1);
  assert.equal(page.snapshot().activeObservers, 1);

  page.windowObj.dispatch('pagehide', { persisted: false });
  assert.equal(page.snapshot().styles, 0);
  assert.equal(page.snapshot().activeObservers, 0);

  // A fresh injection on a new document in the same JS global can initialize cleanly once.
  page.runScript();
  assert.equal(page.snapshot().styles, 1);
  assert.equal(page.snapshot().activeObservers, 1);
  page.windowObj.dispatch('pagehide', { persisted: false });
  assert.equal(page.snapshot().styles, 0);
});

/* -------------------------------------------------------------------------- */
/* Cache hit write coalescing                                                  */
/* -------------------------------------------------------------------------- */

function makeDetail(code: string): AvDetail {
  return {
    code,
    title: `${code} Title`,
    coverUrl: `https://www.javbus.com/pics/${encodeURIComponent(code)}.jpg`,
    date: '2024-01-01',
    actors: ['演員A'],
    tags: ['標籤A'],
    detailUrl: `https://www.javbus.com/${encodeURIComponent(code)}`,
    source: 'javbus',
  };
}

function htmlFor(code: string): string {
  return `<!DOCTYPE html><html><head><title>${code} Title - JavBus</title></head><body>` +
    `<h3>${code} Title</h3><div class="bigImage"><img src="/pics/${code}.jpg"></div>` +
    `</body></html>`;
}

function installGmStorage(initial: CacheData = {}) {
  let store: CacheData = structuredClone(initial);
  let setCalls = 0;
  const g = globalThis as Record<string, unknown>;
  const prevGet = Object.getOwnPropertyDescriptor(g, 'GM_getValue');
  const prevSet = Object.getOwnPropertyDescriptor(g, 'GM_setValue');

  Object.defineProperty(g, 'GM_getValue', {
    configurable: true,
    writable: true,
    value: (_key: string, defaultValue?: unknown) => (store === undefined ? defaultValue : structuredClone(store)),
  });
  Object.defineProperty(g, 'GM_setValue', {
    configurable: true,
    writable: true,
    value: (key: string, value: unknown) => {
      assert.equal(key, CACHE_STORAGE_KEY);
      setCalls++;
      store = structuredClone(value as CacheData);
    },
  });

  return {
    get store(): CacheData {
      return store;
    },
    get setCalls(): number {
      return setCalls;
    },
    resetSetCalls(): void {
      setCalls = 0;
    },
    replaceStore(next: CacheData): void {
      store = structuredClone(next);
    },
    restore(): void {
      if (prevGet) Object.defineProperty(g, 'GM_getValue', prevGet);
      else delete g.GM_getValue;
      if (prevSet) Object.defineProperty(g, 'GM_setValue', prevSet);
      else delete g.GM_setValue;
    },
  };
}

test('cache write coalescing: repeated cache hits collapse 50 GM_setValue writes down to 1 delayed write', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_700_000_000_000;
  const gm = installGmStorage({ 'ABP-123': { ts: clock, detail: makeDetail('ABP-123') } });
  t.after(() => gm.restore());

  let networkCalls = 0;
  const fetcher = createDetailFetcher({
    now: () => clock,
    request: async () => {
      networkCalls++;
      return { status: 200, responseText: htmlFor('ABP-123') };
    },
  });
  gm.resetSetCalls();

  const HITS = 50;
  for (let i = 0; i < HITS; i++) {
    clock += 100;
    const detail = await fetcher.fetchDetail('ABP-123', 'regular');
    assert.equal(detail?.code, 'ABP-123');
  }
  assert.equal(networkCalls, 0, 'cache hits must not call network');
  assert.equal(gm.setCalls, 0, 'cache hits must not write GM storage synchronously per hit');
  assert.equal(gm.store['ABP-123'].ts, 1_700_000_000_000, 'persisted ts unchanged until flush');

  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS - 1);
  assert.equal(gm.setCalls, 0, 'still coalescing within delay window');

  t.mock.timers.tick(1);
  assert.equal(gm.setCalls, 1, 'all 50 hits coalesced into a single delayed write');
  assert.equal(gm.store['ABP-123'].ts, clock, 'flushed latest hit timestamp');
  t.diagnostic(`GM_setValue writes for ${HITS} cache hits: legacy=${HITS} (1 per hit), optimized=${gm.setCalls} (0 during burst, 1 after flush)`);

  // A subsequent hit in a new window schedules one more clean write.
  clock += 100;
  await fetcher.fetchDetail('ABP-123', 'regular');
  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS);
  assert.equal(gm.setCalls, 2);
});

test('sliding TTL and LRU eviction stay correct even before pending hit timestamps are flushed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  // Sliding TTL: pending hit extends lifetime on subsequent cache reads before flush runs.
  {
    const t0 = 1_700_000_000_000;
    let clock = t0;
    const gm = installGmStorage({ 'ABP-123': { ts: t0, detail: makeDetail('ABP-123') } });
    let networkCalls = 0;
    const fetcher = createDetailFetcher({
      now: () => clock,
      request: async () => {
        networkCalls++;
        return { status: 200, responseText: htmlFor('ABP-123') };
      },
    });

    clock = t0 + CACHE_TTL_MS - 1000;
    assert.ok(await fetcher.fetchDetail('ABP-123', 'regular'), 'hit before original expiry');
    assert.equal(gm.setCalls, 0);

    // Advance past the original stored timestamp's TTL, but within the refreshed hit's TTL; do not tick timer.
    clock = t0 + CACHE_TTL_MS + 60_000;
    assert.ok(await fetcher.fetchDetail('ABP-123', 'regular'), 'sliding TTL extended by unflushed hit');
    assert.equal(networkCalls, 0, 'must not refetch an entry kept alive by sliding TTL');
    assert.equal(gm.store['ABP-123'].ts, t0, 'still unflushed on disk');

    fetcher.flushCache();
    assert.equal(gm.store['ABP-123'].ts, clock, 'flushCache persists extended timestamp immediately');
    assert.equal(gm.setCalls, 1);
    t.mock.timers.tick(CACHE_FLUSH_DELAY_MS * 2);
    assert.equal(gm.setCalls, 1, 'manual flush cancels the scheduled timer');
  }

  // LRU: an unflushed hit on the oldest entry protects it from eviction when a new result is written.
  {
    const t0 = 1_700_000_000_000;
    let clock = t0 + 100_000;
    const initial: CacheData = {};
    for (let i = 0; i < CACHE_MAX_ENTRIES; i++) {
      initial[`CODE-${i}`] = { ts: t0 + i * 100, detail: makeDetail(`CODE-${i}`) }; // CODE-0 oldest
    }
    const gm = installGmStorage(initial);
    const fetcher = createDetailFetcher({
      now: () => clock,
      request: async () => ({ status: 200, responseText: htmlFor('NEW-1') }),
    });
    gm.resetSetCalls();

    await fetcher.fetchDetail('CODE-0', 'regular');
    assert.equal(gm.setCalls, 0);

    clock = t0 + 200_000;
    await fetcher.fetchDetail('NEW-1', 'regular');
    assert.equal(gm.setCalls, 1, 'new network result is persisted immediately without waiting for hit timer');
    const keys = Object.keys(gm.store);
    assert.equal(keys.length, CACHE_MAX_ENTRIES, 'LRU cap still enforced');
    assert.ok('CODE-0' in gm.store, 'recently hit oldest entry survives LRU eviction');
    assert.ok('NEW-1' in gm.store, 'newly fetched entry present');
    assert.ok(!('CODE-1' in gm.store), 'next oldest un-hit entry is evicted instead');
    assert.equal(gm.store['CODE-0'].ts, t0 + 100_000, 'CODE-0 timestamp folded into immediate write');

    t.mock.timers.tick(CACHE_FLUSH_DELAY_MS * 2);
    assert.equal(gm.setCalls, 1, 'folded pending hits do not trigger a redundant delayed write');
  }
});

test('flush re-reads latest cache, preserves concurrent additions, and only updates entries that still exist', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_700_000_000_000;
  const initial: CacheData = {
    KEEP: { ts: clock - 5000, detail: makeDetail('KEEP') },
    NEWER: { ts: clock - 5000, detail: makeDetail('NEWER') },
    GONE: { ts: clock - 5000, detail: makeDetail('GONE') },
  };
  const gm = installGmStorage(initial);
  t.after(() => gm.restore());
  const fetcher = createDetailFetcher({ now: () => clock });

  await fetcher.fetchDetail('KEEP', 'regular');
  await fetcher.fetchDetail('NEWER', 'regular');
  await fetcher.fetchDetail('GONE', 'regular');
  assert.equal(gm.setCalls, 0);

  // Simulate concurrent storage writes by another tab/script instance before our flush timer fires.
  clock += 10_000;
  const external = structuredClone(gm.store);
  external['CONCURRENT'] = { ts: clock, detail: makeDetail('CONCURRENT') };
  external['NEWER'].ts = clock + 50_000; // another writer already wrote a newer timestamp
  delete external.GONE; // evicted/cleared elsewhere
  gm.replaceStore(external);
  gm.resetSetCalls();

  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS);
  assert.equal(gm.setCalls, 1, 'flush writes once');
  assert.ok('CONCURRENT' in gm.store, 'concurrent addition is not lost');
  assert.equal(gm.store.CONCURRENT.ts, clock, 'concurrent addition timestamp untouched');
  assert.ok(!('GONE' in gm.store), 'evicted entry is not resurrected');
  assert.equal(gm.store.KEEP.ts, 1_700_000_000_000, 'still-present hit entry timestamp updated');
  assert.equal(gm.store.NEWER.ts, clock + 50_000, 'newer external timestamp not regressed');

  // If every pending-hit key has been removed externally, flush does zero writes and resurrects nothing.
  await fetcher.fetchDetail('CONCURRENT', 'regular');
  gm.replaceStore({});
  gm.resetSetCalls();
  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS);
  assert.equal(gm.setCalls, 0, 'no write needed when no pending-hit keys exist anymore');
  assert.deepEqual(gm.store, {});
});

test('clearCache cancels delayed flush and pending queue so cleared data never resurrects', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_700_000_000_000;
  const gm = installGmStorage({
    'ABP-123': { ts: clock, detail: makeDetail('ABP-123') },
    'IPX-456': { ts: clock, detail: makeDetail('IPX-456') },
  });
  t.after(() => gm.restore());

  const fetcher = createDetailFetcher({
    now: () => clock,
    request: async (url) => ({ status: 200, responseText: htmlFor(decodeURIComponent(url.split('/').pop() ?? '')) }),
  });
  gm.resetSetCalls();

  clock += 1000;
  await fetcher.fetchDetail('ABP-123', 'regular');
  await fetcher.fetchDetail('IPX-456', 'regular');
  assert.equal(gm.setCalls, 0, 'hits are queued, not written');

  fetcher.clearCache();
  assert.equal(gm.setCalls, 1, 'clearCache writes empty table immediately');
  assert.deepEqual(gm.store, {});

  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS * 10);
  assert.equal(gm.setCalls, 1, 'no delayed flush fires after clearCache');
  assert.deepEqual(gm.store, {}, 'cleared cache never repopulated by old pending hits');

  // Fetcher remains usable for fresh fetches after clearing.
  const fresh = await fetcher.fetchDetail('ABP-123', 'regular');
  assert.ok(fresh);
  assert.equal(gm.store['ABP-123'].ts, clock);
});

test('dispose flushes pending hit timestamps once and cancels the pending timer (idempotent teardown)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_700_000_000_000;
  const gm = installGmStorage({ 'ABP-123': { ts: clock - 1000, detail: makeDetail('ABP-123') } });
  t.after(() => gm.restore());

  const fetcher = createDetailFetcher({ now: () => clock });
  clock += 500;
  await fetcher.fetchDetail('ABP-123', 'regular');
  assert.equal(gm.setCalls, 0);

  fetcher.dispose();
  assert.equal(gm.setCalls, 1, 'dispose persists pending hit timestamps once on real navigation away');
  assert.equal(gm.store['ABP-123'].ts, clock);

  fetcher.dispose();
  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS * 5);
  assert.equal(gm.setCalls, 1, 'repeated dispose and timer ticks produce no extra writes');
});

test('custom loadCache/saveCache deps also coalesce hit writes and preserve memory-only caches', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_700_000_000_000;
  let persisted: CacheData = { 'SSIS-001': { ts: clock, detail: makeDetail('SSIS-001') } };
  let saves = 0;

  const fetcher = createDetailFetcher({
    now: () => clock,
    loadCache: () => structuredClone(persisted),
    saveCache: (data) => {
      saves++;
      persisted = structuredClone(data);
    },
  });

  for (let i = 0; i < 20; i++) {
    clock += 50;
    await fetcher.fetchDetail('SSIS-001', 'regular');
  }
  assert.equal(saves, 0);
  t.mock.timers.tick(CACHE_FLUSH_DELAY_MS);
  assert.equal(saves, 1);
  assert.equal(persisted['SSIS-001'].ts, clock);

  fetcher.clearCache();
  assert.deepEqual(persisted as Record<string, CacheEntry>, {});
});
