import { createStyle, onReady } from '@my-userscripts/shared';
// @ts-expect-error -- bundled by esbuild; .ts extension keeps Node TS resolution consistent
import { extractMovieMeta, isMoviePage, watchMainVideo } from './site.ts';
// @ts-expect-error -- bundled by esbuild
import { loadSettings } from './storage.ts';
// @ts-expect-error -- bundled by esbuild
import { PlayerController } from './player.ts';
// @ts-expect-error -- bundled by esbuild
import { CSS, createEnhanceUi, type EnhanceUiHandle } from './ui.ts';
// @ts-expect-error -- bundled by esbuild
import { createSpaRouteWatcher, type SpaRouteWatcher } from './router.ts';

const GLOBAL_FLAG = '__missavEnhanceLoaded';

interface ActiveMovieSession {
  pathname: string;
  dispose: () => void;
}

function mountMovieSession(pathname: string, onExternalPathDrift: () => void): ActiveMovieSession | null {
  if (!isMoviePage(pathname)) return null;
  const meta = extractMovieMeta(document, pathname);
  if (!meta) return null;

  let disposed = false;
  const watchAbort = new AbortController();
  const styleEl = createStyle(CSS);
  let ui: EnhanceUiHandle | null = null;

  const player = new PlayerController(meta, loadSettings(), {
    onVideoChange: () => ui?.ensureToolbar(),
    onRateChange: (rate) => ui?.setRate(rate),
    onTheaterChange: (active) => ui?.setTheaterActive(active),
  });
  ui = createEnhanceUi(player);

  const stopWatching = watchMainVideo((video) => {
    if (disposed) return;
    if (window.location.pathname !== pathname) {
      onExternalPathDrift();
      return;
    }
    player.bindVideo(video);
  }, { signal: watchAbort.signal });

  return {
    pathname,
    dispose() {
      if (disposed) return;
      disposed = true;
      watchAbort.abort();
      stopWatching();
      player.dispose();
      ui?.dispose();
      ui = null;
      styleEl.remove();
    },
  };
}

function bootstrap(): void {
  const scope = globalThis as Record<string, unknown>;
  if (scope[GLOBAL_FLAG]) return;
  scope[GLOBAL_FLAG] = true;

  let disposed = false;
  const lifecycleAbort = new AbortController();
  let activeSession: ActiveMovieSession | null = null;
  let routeWatcher: SpaRouteWatcher | null = null;

  const syncRoute = (pathname: string): void => {
    if (disposed) return;
    activeSession?.dispose();
    activeSession = mountMovieSession(pathname, () => {
      routeWatcher?.notifyIfChanged();
    });
  };

  const teardownAll = (): void => {
    if (disposed) return;
    disposed = true;
    activeSession?.dispose();
    activeSession = null;
    routeWatcher?.dispose();
    routeWatcher = null;
    lifecycleAbort.abort();
    delete scope[GLOBAL_FLAG];
  };

  routeWatcher = createSpaRouteWatcher({
    historyObj: window.history,
    getPathname: () => window.location.pathname,
    addPopStateListener: (handler) => {
      window.addEventListener('popstate', handler, { signal: lifecycleAbort.signal });
      return () => window.removeEventListener('popstate', handler);
    },
    onRouteChange: (nextPath) => {
      syncRoute(nextPath);
    },
  });

  window.addEventListener('pagehide', (e: PageTransitionEvent) => {
    if (e.persisted) return;
    teardownAll();
  }, { signal: lifecycleAbort.signal });

  window.addEventListener('beforeunload', () => {
    teardownAll();
  }, { signal: lifecycleAbort.signal });

  syncRoute(window.location.pathname);
}

onReady(bootstrap);
