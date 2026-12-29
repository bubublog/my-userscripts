export interface HistoryLike {
  pushState: (data: unknown, unused: string, url?: string | URL | null) => void;
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void;
}

export interface SpaRouteWatcherOptions {
  historyObj: HistoryLike;
  getPathname: () => string;
  addPopStateListener: (handler: () => void) => () => void;
  onRouteChange: (nextPath: string, prevPath: string) => void;
}

export interface SpaRouteWatcher {
  getCurrentPath: () => string;
  notifyIfChanged: () => boolean;
  dispose: () => void;
}

/**
 * Watches SPA route transitions triggered by `popstate`, `history.pushState`,
 * and `history.replaceState`, and cleanly restores patched methods on dispose.
 */
export function createSpaRouteWatcher(options: SpaRouteWatcherOptions): SpaRouteWatcher {
  const { historyObj, getPathname, addPopStateListener, onRouteChange } = options;
  let currentPath = getPathname();
  let disposed = false;

  const notifyIfChanged = (): boolean => {
    if (disposed) return false;
    const nextPath = getPathname();
    if (nextPath === currentPath) return false;
    const prevPath = currentPath;
    currentPath = nextPath;
    onRouteChange(nextPath, prevPath);
    return true;
  };

  const origPushState = historyObj.pushState;
  const origReplaceState = historyObj.replaceState;

  const wrappedPushState: HistoryLike['pushState'] = function (this: unknown, data, unused, url) {
    const result = origPushState.call(this, data, unused, url);
    notifyIfChanged();
    return result;
  };

  const wrappedReplaceState: HistoryLike['replaceState'] = function (this: unknown, data, unused, url) {
    const result = origReplaceState.call(this, data, unused, url);
    notifyIfChanged();
    return result;
  };

  historyObj.pushState = wrappedPushState;
  historyObj.replaceState = wrappedReplaceState;
  const removePopState = addPopStateListener(() => {
    notifyIfChanged();
  });

  return {
    getCurrentPath: () => currentPath,
    notifyIfChanged,
    dispose() {
      if (disposed) return;
      disposed = true;
      removePopState();
      if (historyObj.pushState === wrappedPushState) {
        historyObj.pushState = origPushState;
      }
      if (historyObj.replaceState === wrappedReplaceState) {
        historyObj.replaceState = origReplaceState;
      }
    },
  };
}
