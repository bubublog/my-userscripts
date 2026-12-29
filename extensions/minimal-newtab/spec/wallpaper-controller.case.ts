import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BING_ARCHIVE_ENDPOINTS,
  MAX_WALLPAPER_BYTES,
  getLocalDateKey,
} from '../src/core/bing.ts';
import { WALLPAPER_LOCK_NAME, createWallpaperController } from '../src/infra/wallpaper.ts';
import {
  WALLPAPER_CACHE_KEY,
  WALLPAPER_STORE_NAME,
  type WallpaperCacheRecord,
} from '../src/infra/wallpaper-cache.ts';

function makeJpegBytes(extra = 1024, marker = 'ok'): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(extra);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  if (marker !== 'ok') bytes.set(new TextEncoder().encode(marker), 4);
  return bytes;
}

function makeArchiveBody(_host: string, idToken: string, copyright: string): string {
  return JSON.stringify({
    images: [
      {
        url: `/th?id=${idToken}_1920x1080.jpg`,
        urlbase: `/th?id=${idToken}`,
        copyright,
        enddate: '20261230',
      },
    ],
  });
}

function jsonResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function imageResponse(bytes: Uint8Array, contentType: string): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy, {
    status: 200,
    headers: { 'Content-Type': contentType, 'Content-Length': String(bytes.byteLength) },
  });
}

interface Harness {
  cacheRecords: Map<string, unknown>;
  fetchCalls: string[];
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  createdUrls: Map<string, Blob>;
  revokedUrls: string[];
  createObjectUrl: (blob: Blob) => string;
  lockHooks: Array<() => Promise<void> | void>;
  lockNames: string[];
  restore: () => void;
  waitUntil: (predicate: () => boolean, maxMs?: number) => Promise<void>;
}

async function createHarness(initialRecords: WallpaperCacheRecord[]): Promise<Harness> {
  const h: Harness = {
    cacheRecords: new Map(),
    fetchCalls: [],
    fetchImpl: async () => {
      throw new TypeError('unexpected network');
    },
    createdUrls: new Map(),
    revokedUrls: [],
    createObjectUrl: (blob: Blob) => {
      const url = `blob:mock-${h.createdUrls.size + 1}`;
      h.createdUrls.set(url, blob);
      return url;
    },
    lockHooks: [],
    lockNames: [],
    restore: () => {},
    waitUntil: async (predicate, maxMs = 2000) => {
      const start = Date.now();
      while (!predicate()) {
        if (Date.now() - start > maxMs) throw new Error('Timed out waiting for condition');
        await new Promise((r) => setTimeout(r, 2));
      }
    },
  };

  for (const record of initialRecords) {
    h.cacheRecords.set(WALLPAPER_CACHE_KEY, record);
  }

  const makeRequest = () => {
    const req: Record<string, unknown> = {
      result: undefined,
      error: undefined,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
    return req;
  };

  const fakeDb = {
    objectStoreNames: { contains: (name: string) => name === WALLPAPER_STORE_NAME },
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: (_store: string, _mode: string) => {
      let pendingOps = 0;
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: () => ({
          get: (key: string) => {
            const req = makeRequest();
            setTimeout(() => {
              req.result = h.cacheRecords.get(key);
              (req.onsuccess as (() => void) | null)?.();
              setTimeout(() => {
                if (pendingOps === 0) (tx.oncomplete as (() => void) | null)?.();
              }, 0);
            }, 0);
            return req;
          },
          put: (value: unknown, key: string) => {
            const req = makeRequest();
            pendingOps += 1;
            setTimeout(() => {
              h.cacheRecords.set(key, value);
              pendingOps -= 1;
              (req.onsuccess as (() => void) | null)?.();
              setTimeout(() => {
                if (pendingOps === 0) (tx.oncomplete as (() => void) | null)?.();
              }, 0);
            }, 0);
            return req;
          },
        }),
      };
      return tx;
    },
  };

  const fakeIndexedDb = {
    open: () => {
      const req = makeRequest();
      req.result = fakeDb;
      setTimeout(() => {
        (req.onupgradeneeded as (() => void) | null)?.();
        setTimeout(() => {
          (req.onsuccess as (() => void) | null)?.();
        }, 0);
      }, 0);
      return req;
    },
  };

  const fakeImage = class {
    decoding = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = '';
    get src(): string { return this._src; }
    set src(value: string) {
      this._src = value;
      queueMicrotask(() => {
        this.onload?.();
      });
    }
  };

  const orig = {
    indexedDB: (globalThis as Record<string, unknown>).indexedDB,
    Image: (globalThis as Record<string, unknown>).Image,
    fetch: globalThis.fetch,
    createImageBitmap: (globalThis as Record<string, unknown>).createImageBitmap,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
    locks: Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks'),
  };

  (globalThis as Record<string, unknown>).indexedDB = fakeIndexedDb;
  (globalThis as Record<string, unknown>).Image = fakeImage;
  (globalThis as Record<string, unknown>).createImageBitmap = async (blob: Blob) => {
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (head.includes(0x42) && new TextDecoder().decode(head).includes('BAD_DECODE')) {
      throw new Error('decode failure simulated');
    }
    return { close: () => undefined };
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    h.fetchCalls.push(url);
    return h.fetchImpl(url, init);
  }) as typeof fetch;
  URL.createObjectURL = h.createObjectUrl;
  URL.revokeObjectURL = (url: string) => {
    h.revokedUrls.push(url);
  };

  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: async (name: string, callback: (lock: { name: string }) => Promise<unknown>) => {
        h.lockNames.push(name);
        for (const hook of h.lockHooks.splice(0)) await hook();
        return callback({ name });
      },
    },
  });

  h.restore = () => {
    if (orig.indexedDB === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
    else (globalThis as Record<string, unknown>).indexedDB = orig.indexedDB;
    if (orig.Image === undefined) delete (globalThis as Record<string, unknown>).Image;
    else (globalThis as Record<string, unknown>).Image = orig.Image;
    globalThis.fetch = orig.fetch;
    if (orig.createImageBitmap === undefined) delete (globalThis as Record<string, unknown>).createImageBitmap;
    else (globalThis as Record<string, unknown>).createImageBitmap = orig.createImageBitmap;
    URL.createObjectURL = orig.createObjectURL;
    URL.revokeObjectURL = orig.revokeObjectURL;
    if (orig.locks) Object.defineProperty(globalThis.navigator, 'locks', orig.locks);
    else Reflect.deleteProperty(globalThis.navigator, 'locks');
  };

  return h;
}

function fakeImgElement(): HTMLImageElement & { classes: Set<string> } {
  const classes = new Set<string>();
  return {
    src: '',
    classes,
    classList: {
      add: (cls: string) => { classes.add(cls); },
      remove: (cls: string) => { classes.delete(cls); },
      contains: (cls: string) => classes.has(cls),
    },
  } as unknown as HTMLImageElement & { classes: Set<string> };
}

const TODAY = getLocalDateKey(new Date());

test('wallpaper controller: today cache renders from IndexedDB with zero network and revokes replaced URLs on manual refresh', async () => {
  const cached: WallpaperCacheRecord = {
    blob: new Blob([makeJpegBytes(512)], { type: 'image/jpeg' }),
    localDate: TODAY,
    imageId: 'cached-today-id',
    copyright: '今日缓存版权',
  };
  const h = await createHarness([cached]);
  try {
    h.fetchImpl = async (url) => {
      if (url.includes('HPImageArchive')) return jsonResponse(makeArchiveBody('www.bing.com', 'NEW_ID', '新壁纸版权'));
      return imageResponse(makeJpegBytes(800), 'image/jpeg');
    };
    const img = fakeImgElement();
    const controller = createWallpaperController({ img });
    controller.init(true);

    await h.waitUntil(() => controller.getView().active && controller.getView().source === 'cache');
    assert.equal(h.fetchCalls.length, 0, 'today cache must not trigger network fetch');
    assert.equal(h.lockNames.length, 1);
    assert.equal(controller.getView().copyright, '今日缓存版权');
    assert.equal(img.src, [...h.createdUrls.keys()][0]);
    const firstUrl = img.src;

    const outcome = await controller.refreshManually();
    assert.equal(outcome.ok, true);
    assert.equal(controller.getView().copyright, '新壁纸版权');
    assert.notEqual(img.src, firstUrl);
    assert.ok(h.revokedUrls.includes(firstUrl), 'old object URL must be revoked after new image is displayed');
    assert.ok(h.lockNames.every((name) => name === WALLPAPER_LOCK_NAME));

    const written = h.cacheRecords.get(WALLPAPER_CACHE_KEY) as WallpaperCacheRecord;
    assert.equal(written.localDate, TODAY);
    assert.equal(written.copyright, '新壁纸版权');
    controller.dispose();
    assert.ok(h.revokedUrls.includes(img.src), 'dispose revokes current object URL');
  } finally {
    h.restore();
  }
});

test('wallpaper controller: cross-day fetch is skipped after in-lock double-check finds another tab refreshed', async () => {
  const yesterdayKey = getLocalDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000)) === TODAY
    ? getLocalDateKey(new Date(Date.now() - 48 * 60 * 60 * 1000))
    : getLocalDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const staleCache: WallpaperCacheRecord = {
    blob: new Blob([makeJpegBytes(512)], { type: 'image/jpeg' }),
    localDate: yesterdayKey,
    imageId: 'yesterday-id',
    copyright: '昨日旧图版权',
  };
  const h = await createHarness([staleCache]);
  try {
    // Simulate another tab updating the IndexedDB cache right before this tab acquires the refresh lock.
    h.lockHooks.push(async () => {
      h.cacheRecords.set(WALLPAPER_CACHE_KEY, {
        blob: new Blob([makeJpegBytes(700)], { type: 'image/jpeg' }),
        localDate: TODAY,
        imageId: 'other-tab-fresh-id',
        copyright: '其他标签页已刷新的今日图',
      } satisfies WallpaperCacheRecord);
    });
    const img = fakeImgElement();
    const controller = createWallpaperController({ img });
    controller.init(true);

    // Cross-day background refresh inside Web Locks re-checks cache and skips redundant network fetch.
    await h.waitUntil(() => controller.getView().copyright === '其他标签页已刷新的今日图');
    assert.equal(controller.getView().active, true);
    assert.equal(h.fetchCalls.length, 0, 'second-check inside lock must prevent redundant network fetch');
    assert.ok(h.lockNames.includes(WALLPAPER_LOCK_NAME));
    assert.ok(h.revokedUrls.length >= 1, 'stale cache object URL revoked after swap');
    controller.dispose();
  } finally {
    h.restore();
  }
});

test('wallpaper controller: www.bing.com failure falls back to cn.bing.com; offline keeps old wallpaper and URL', async () => {
  const h = await createHarness([]);
  try {
    let failAll = false;
    h.fetchImpl = async (url) => {
      if (failAll) throw new TypeError('offline');
      if (url.includes('www.bing.com')) throw new TypeError('www unreachable');
      if (url.includes('HPImageArchive')) return jsonResponse(makeArchiveBody('cn.bing.com', 'CN_IMG', 'cn 图床壁纸'));
      assert.ok(url.startsWith('https://cn.bing.com/th?'), 'image URL must come from validated cn.bing.com host');
      return imageResponse(makeJpegBytes(900), 'image/jpeg');
    };

    const img = fakeImgElement();
    const controller = createWallpaperController({ img });
    controller.init(true);
    await h.waitUntil(() => controller.getView().active && controller.getView().source === 'network');

    const hostOrder = h.fetchCalls.slice(0, 4).map((u) => new URL(u).hostname);
    assert.deepEqual(hostOrder, ['www.bing.com', 'cn.bing.com', 'cn.bing.com']);

    const shownUrl = img.src;
    failAll = true;
    const manual = await controller.refreshManually();
    assert.equal(manual.ok, false);
    assert.ok(manual.message.includes('已保留旧壁纸'), manual.message);
    assert.equal(controller.getView().active, true);
    assert.equal(img.src, shownUrl, 'offline failure must keep the existing wallpaper image');
    assert.ok(!h.revokedUrls.includes(shownUrl), 'old object URL must not be revoked when refresh fails');

    // Toggle pure gradient off -> on restores from IDB cache.
    await controller.applyEnabled(false);
    assert.equal(controller.getView().active, false);
    assert.equal(controller.getView().source, 'gradient');
    assert.equal(img.classes.has('is-visible'), false);
    assert.ok(h.revokedUrls.includes(shownUrl));
    assert.ok(BING_ARCHIVE_ENDPOINTS.every((endpoint) => endpoint.includes('mkt=zh-CN')));

    const fetchesBeforeToggle = h.fetchCalls.length;
    const whileDisabled = await controller.refreshManually();
    assert.equal(whileDisabled.ok, false);
    assert.equal(h.fetchCalls.length, fetchesBeforeToggle, 'manual refresh must not hit network when wallpaper disabled');

    await controller.applyEnabled(true);
    await h.waitUntil(() => controller.getView().active && controller.getView().source === 'cache');
    assert.equal(controller.getView().copyright, 'cn 图床壁纸');
    controller.dispose();
  } finally {
    h.restore();
  }
});

test('wallpaper controller rejects bad MIME, mismatched magic bytes, oversize stream and failed decode without touching cache', async () => {
  const originalCache: WallpaperCacheRecord = {
    blob: new Blob([makeJpegBytes(512)], { type: 'image/jpeg' }),
    localDate: TODAY,
    imageId: 'keep-me',
    copyright: '保留缓存',
  };

  const variants: Array<{ label: string; body: () => Uint8Array<ArrayBuffer>; mime: string }> = [
    { label: 'svg-mime', body: () => makeJpegBytes(512), mime: 'image/svg+xml' },
    { label: 'fake-jpeg-magic', body: () => new TextEncoder().encode('<svg onload=alert(1)>'.padEnd(512, ' ')), mime: 'image/jpeg' },
    { label: 'oversize-8MiB', body: () => makeJpegBytes(MAX_WALLPAPER_BYTES + 32), mime: 'image/jpeg' },
    { label: 'decode-failure', body: () => makeJpegBytes(1024, 'BAD_DECODE'), mime: 'image/jpeg' },
  ];

  for (const variant of variants) {
    const h = await createHarness([originalCache]);
    try {
      h.fetchImpl = async (url) => {
        if (url.includes('HPImageArchive')) return jsonResponse(makeArchiveBody('www.bing.com', 'BAD_VARIANT', '不应采用'));
        return imageResponse(variant.body(), variant.mime);
      };
      const img = fakeImgElement();
      const controller = createWallpaperController({ img });
      controller.init(true);
      await h.waitUntil(() => controller.getView().copyright === '保留缓存');

      const result = await controller.refreshManually();
      assert.equal(result.ok, false, variant.label + ' should fail');
      const stillCached = h.cacheRecords.get(WALLPAPER_CACHE_KEY) as WallpaperCacheRecord;
      assert.equal(stillCached.imageId, 'keep-me', variant.label + ' must not write invalid cache');
      assert.equal(controller.getView().copyright, '保留缓存');
      controller.dispose();
    } finally {
      h.restore();
    }
  }
});
