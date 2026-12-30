import { createStyle } from '@my-userscripts/shared';
import type { PageContext } from './types';
import { LitePanel, PANEL_STYLE } from './ui';

const GLOBAL_MOUNT_KEY = '__javdbLiteMounted';

let panel: LitePanel | null = null;
let style: HTMLStyleElement | null = null;
let routeTimer: number | null = null;
let teardown: Array<() => void> = [];
let tornDown = false;
let disposed = false;

function globalFlag(): boolean {
  return Boolean((globalThis as unknown as Record<string, unknown>)[GLOBAL_MOUNT_KEY]);
}

function setGlobalFlag(value: boolean): void {
  const target = globalThis as unknown as Record<string, unknown>;
  if (value) target[GLOBAL_MOUNT_KEY] = true;
  else delete target[GLOBAL_MOUNT_KEY];
}

function readContext(): PageContext {
  const url = new URL(location.href);
  const pathname = url.pathname;
  const movieMatch = pathname.match(/^\/v\/([\w-]+)/);
  const carNode = document.querySelector('.movie-panel-info .first-block .value, .video-title strong');
  const carText = (carNode?.textContent ?? '').trim();
  const carNum = /^[A-Za-z0-9-]{3,32}$/.test(carText) ? carText : null;
  const fc2FromCar = carNum?.match(/^FC2(?:-PPV)?-?(\d+)$/i)?.[1] ?? null;
  const fc2FromQuery = url.searchParams.get('q')?.match(/^(?:FC2(?:-PPV)?)?[-_\s]?([1-9]\d{2,9})$/i)?.[1] ?? null;
  return {
    movieId: movieMatch?.[1] ?? null,
    carNum,
    searchKeyword: url.searchParams.get('q') ?? '',
    fc2Id: fc2FromCar ?? fc2FromQuery,
    pathname,
  };
}

function clearRouteTimer(): void {
  if (routeTimer !== null) window.clearTimeout(routeTimer);
  routeTimer = null;
}

function onRouteChange(): void {
  clearRouteTimer();
  routeTimer = window.setTimeout(() => {
    routeTimer = null;
    if (!panel || tornDown) return;
    panel.refreshContext(readContext());
  }, 120);
}

function patchHistory(): void {
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method];
    const wrapped: typeof original = function (data, unused, url) {
      const result = original.call(history, data, unused, url);
      onRouteChange();
      return result;
    };
    history[method] = wrapped;
    teardown.push(() => {
      if (history[method] === wrapped) history[method] = original;
    });
  }
}

function dispose(): void {
  if (disposed) return;
  disposed = true;
  tornDown = true;
  clearRouteTimer();
  for (const fn of teardown.splice(0)) {
    try { fn(); } catch { /* best-effort cleanup */ }
  }
  panel?.destroy();
  panel = null;
  style?.remove();
  style = null;
  setGlobalFlag(false);
}

function onPageHide(event: Event): void {
  clearRouteTimer();
  // BFCache keeps the document alive: keep one instance/listeners/history wrappers, stop in-flight work only.
  if ((event as PageTransitionEvent).persisted) {
    panel?.abortPending();
    return;
  }
  dispose();
}

function onPageShow(): void {
  clearRouteTimer();
  if (!panel || tornDown) return;
  panel.refreshContext(readContext());
}

function mount(): void {
  if (panel || tornDown || globalFlag() || document.getElementById('javdb-lite-root')) return;
  setGlobalFlag(true);
  style = createStyle(PANEL_STYLE);
  panel = new LitePanel({ getContext: readContext });
  panel.refreshContext(readContext());

  patchHistory();
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  teardown.push(() => {
    window.removeEventListener('popstate', onRouteChange);
    window.removeEventListener('hashchange', onRouteChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
  });

  try {
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('JavDB Lite · 打开七项增强面板', () => panel?.open());
    }
  } catch {
    // Menu registration is optional.
  }
}

if (document.readyState === 'loading') {
  const onDomReady = () => {
    document.removeEventListener('DOMContentLoaded', onDomReady);
    mount();
  };
  document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  teardown.push(() => document.removeEventListener('DOMContentLoaded', onDomReady));
} else {
  mount();
}
