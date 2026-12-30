import { createStyle, onReady } from '@my-userscripts/shared';
// @ts-expect-error -- bundled by esbuild; .ts extension keeps Node TS resolution consistent
import { extractMovieMeta, isMoviePage, watchMainVideo } from './site.ts';
// @ts-expect-error -- bundled by esbuild
import { countUnreadFollows, invalidateLibrarySnapshots, loadSettings } from './storage.ts';
// @ts-expect-error -- bundled by esbuild
import { PlayerController } from './player.ts';
// @ts-expect-error -- bundled by esbuild
import { CSS, createEnhanceUi, type EnhanceUiHandle } from './ui.ts';
// @ts-expect-error -- bundled by esbuild
import { createSpaRouteWatcher, type SpaRouteWatcher } from './router.ts';
// @ts-expect-error -- bundled by esbuild
import { refreshFollows } from './follow.ts';
// @ts-expect-error -- bundled by esbuild
import { SubtitleTrackController } from './subtitle.ts';
// @ts-expect-error -- bundled by esbuild
import { LIBRARY_CSS, createLibraryUi, mountMovieCardBadges, type LibraryUiHandle } from './library-ui.ts';

const GLOBAL_FLAG = '__missavEnhanceLoaded';

interface ActiveMovieSession {
  pathname: string;
  meta: NonNullable<ReturnType<typeof extractMovieMeta>>;
  player: PlayerController;
  subtitle: SubtitleTrackController;
  setUnreadCount: (count: number) => void;
  dispose: () => void;
}

function mountMovieSession(pathname: string, libraryUi: LibraryUiHandle, onExternalPathDrift: () => void): ActiveMovieSession | null {
  if (!isMoviePage(pathname)) return null;
  const meta = extractMovieMeta(document, pathname);
  if (!meta) return null;

  let disposed = false;
  let enrichedMeta = meta.actresses.length > 0 || Boolean(meta.maker);
  const watchAbort = new AbortController();
  let ui: EnhanceUiHandle | null = null;
  const subtitle = new SubtitleTrackController();
  subtitle.restoreForMovie(meta.movieId);

  const player = new PlayerController(meta, loadSettings(), {
    onVideoChange: (video) => {
      ui?.ensureToolbar();
      subtitle.bindVideo(video);
      if (video && !enrichedMeta) {
        const refreshed = extractMovieMeta(document, window.location.pathname);
        if (refreshed && (refreshed.actresses.length || refreshed.maker || refreshed.tags.length)) {
          meta.actresses = refreshed.actresses;
          meta.tags = refreshed.tags;
          meta.maker = refreshed.maker;
          enrichedMeta = true;
        }
      }
    },
    onRateChange: (rate) => ui?.setRate(rate),
    onTheaterChange: (active) => ui?.setTheaterActive(active),
  });
  ui = createEnhanceUi(player, {
    onOpenLibrary: (action) => libraryUi.openLibrary(action),
    getUnreadCount: () => countUnreadFollows(),
  });

  const stopWatching = watchMainVideo((video) => {
    if (disposed) return;
    if (window.location.pathname !== pathname) { onExternalPathDrift(); return; }
    player.bindVideo(video);
  }, { signal: watchAbort.signal });

  return {
    pathname, meta, player, subtitle,
    setUnreadCount(count: number) { ui?.setUnreadCount(count); },
    dispose() {
      if (disposed) return;
      disposed = true;
      watchAbort.abort();
      stopWatching();
      subtitle.dispose();
      player.dispose();
      ui?.dispose();
      ui = null;
    },
  };
}

function bootstrap(): void {
  const scope = globalThis as Record<string, unknown>;
  if (scope[GLOBAL_FLAG]) return;
  scope[GLOBAL_FLAG] = true;

  let disposed = false;
  const lifecycleAbort = new AbortController();
  const followAbort = new AbortController();
  let activeSession: ActiveMovieSession | null = null;
  let cardBadges: ReturnType<typeof mountMovieCardBadges> | null = null;
  let routeWatcher: SpaRouteWatcher | null = null;
  let autoFollowTimer: number | null = null;
  const styleEl = createStyle(CSS + LIBRARY_CSS);

  const refreshUnreadUi = (): void => {
    if (disposed) return;
    const unread = countUnreadFollows();
    activeSession?.setUnreadCount(unread);
    libraryUi.refreshLauncher();
  };

  const libraryUi = createLibraryUi({
    getMovieMeta: () => activeSession?.meta ?? null,
    getSubtitleController: () => activeSession?.subtitle ?? null,
    setModalRoot: (root) => activeSession?.player.setModalRoot(root),
    onStateChange: () => { if (disposed) return; cardBadges?.refresh(); refreshUnreadUi(); },
  });

  const teardownPageEnhancements = (): void => {
    activeSession?.dispose();
    activeSession = null;
    cardBadges?.();
    cardBadges = null;
    libraryUi.closeLibrary();
  };

  const syncRoute = (pathname: string): void => {
    if (disposed) return;
    teardownPageEnhancements();
    if (isMoviePage(pathname)) {
      libraryUi.mountFloatingLauncher(false);
      activeSession = mountMovieSession(pathname, libraryUi, () => routeWatcher?.notifyIfChanged());
    } else {
      // Non-player pages only mount launcher and passive card badges; zero player timers.
      libraryUi.mountFloatingLauncher(true);
      cardBadges = mountMovieCardBadges({ signal: lifecycleAbort.signal });
    }
  };

  const teardownAll = (): void => {
    if (disposed) return;
    disposed = true;
    if (autoFollowTimer !== null) { window.clearTimeout(autoFollowTimer); autoFollowTimer = null; }
    libraryUi.dispose();
    teardownPageEnhancements();
    styleEl.remove();
    followAbort.abort();
    lifecycleAbort.abort();
    routeWatcher?.dispose();
    routeWatcher = null;
    delete scope[GLOBAL_FLAG];
  };

  const onPageRestoreOrVisible = (): void => {
    if (disposed) return;
    if (cardBadges) {
      // mountMovieCardBadges invalidates and reloads snapshots synchronously; reuse them on microtask.
      queueMicrotask(() => { if (!disposed) refreshUnreadUi(); });
    } else {
      invalidateLibrarySnapshots();
      refreshUnreadUi();
    }
  };

  routeWatcher = createSpaRouteWatcher({
    historyObj: window.history,
    getPathname: () => window.location.pathname,
    addPopStateListener: (handler) => {
      window.addEventListener('popstate', handler, { signal: lifecycleAbort.signal });
      return () => window.removeEventListener('popstate', handler);
    },
    onRouteChange: (nextPath) => syncRoute(nextPath),
  });

  window.addEventListener('pagehide', (e: PageTransitionEvent) => { if (!e.persisted) teardownAll(); }, { signal: lifecycleAbort.signal });
  window.addEventListener('pageshow', onPageRestoreOrVisible, { signal: lifecycleAbort.signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onPageRestoreOrVisible(); }, { signal: lifecycleAbort.signal });

  syncRoute(window.location.pathname);
  refreshUnreadUi();

  autoFollowTimer = window.setTimeout(() => {
    autoFollowTimer = null;
    if (disposed) return;
    void refreshFollows({ manual: false, signal: followAbort.signal }).then(() => refreshUnreadUi()).catch(() => undefined);
  }, 3000);
}

onReady(bootstrap);
