import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY } from '../src/core/types.ts';
import { addShortcut, createDefaultState } from '../src/core/state.ts';
import { STATE_LOCK_NAME, subscribeState, updateState } from '../src/infra/storage.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('Web Locks serialize concurrent updateState read-modify-write across tabs and storage.onChanged syncs', async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  const originalLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');

  let stored: unknown = createDefaultState();
  let activeLocks = 0;
  let maxConcurrent = 0;
  let lockRequests = 0;
  const lockNames: string[] = [];
  const lockQueue: Array<() => void> = [];
  let chain = Promise.resolve();

  type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void;
  const listeners = new Set<Listener>();

  const fakeLocks = {
    request(name: string, callback: (lock: unknown) => Promise<unknown>): Promise<unknown> {
      lockRequests += 1;
      lockNames.push(name);
      const run = async (): Promise<unknown> => {
        activeLocks += 1;
        maxConcurrent = Math.max(maxConcurrent, activeLocks);
        try {
          await sleep(1);
          return await callback({ name });
        } finally {
          activeLocks -= 1;
          lockQueue.shift();
        }
      };
      const next = chain.then(run, run);
      chain = next.then(() => undefined, () => undefined);
      void lockQueue;
      return next;
    },
  };

  const fakeChrome = {
    storage: {
      local: {
        async get(key: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
          await sleep(1 + Math.floor(Math.random() * 3));
          if (typeof key === 'string') return { [key]: stored };
          return { [STORAGE_KEY]: stored };
        },
        async set(items: Record<string, unknown>): Promise<void> {
          await sleep(1 + Math.floor(Math.random() * 3));
          const previous = stored;
          stored = items[STORAGE_KEY];
          for (const listener of listeners) {
            listener({ [STORAGE_KEY]: { oldValue: previous, newValue: stored } }, 'local');
          }
          // Fire an unrelated area event that must be ignored by subscribers.
          for (const listener of listeners) {
            listener({ [STORAGE_KEY]: { newValue: { garbage: true } } }, 'sync');
          }
        },
      },
      onChanged: {
        addListener(listener: Listener) {
          listeners.add(listener);
        },
        removeListener(listener: Listener) {
          listeners.delete(listener);
        },
      },
    },
    runtime: {
      getURL(path: string): string {
        return `chrome-extension://test-extension-id${path.startsWith('/') ? path : '/' + path}`;
      },
    },
  };

  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: fakeChrome });
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: fakeLocks });

  try {
    const observed: unknown[] = [];
    const unsubscribe = subscribeState((state) => {
      assert.ok(!('garbage' in state), 'sync area events must be ignored');
      observed.push(state);
    });

    const tasks = Array.from({ length: 20 }, (_, index) =>
      updateState((current) =>
        addShortcut(current, current.groups[0]!.id, {
          name: `并发站点${index}`,
          url: `https://concurrent-${index}.example.com/page`,
        }),
      ),
    );
    const results = await Promise.all(tasks);
    assert.equal(results.length, 20);
    assert.equal(maxConcurrent, 1, 'Web Locks must never run two critical sections concurrently');
    assert.ok(lockRequests >= 20);
    assert.ok(lockNames.every((name) => name === STATE_LOCK_NAME));

    const finalState = stored as ReturnType<typeof createDefaultState>;
    const urls = finalState.groups[0]!.shortcuts.map((s) => s.url);
    for (let index = 0; index < 20; index += 1) {
      assert.ok(urls.includes(`https://concurrent-${index}.example.com/page`), `lost update for index ${index}`);
    }
    assert.ok(observed.length > 0, 'storage.onChanged should notify subscribers');

    unsubscribe();
    const countAfterUnsub = observed.length;
    await updateState((current) => current);
    assert.equal(observed.length, countAfterUnsub);
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, 'chrome', originalChrome);
    else delete (globalThis as Record<string, unknown>).chrome;
    if (originalLocks) Object.defineProperty(globalThis.navigator, 'locks', originalLocks);
    else Reflect.deleteProperty(globalThis.navigator, 'locks');
  }
});
