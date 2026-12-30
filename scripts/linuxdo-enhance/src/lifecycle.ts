export interface PageLifecycle {
  readonly disposed: boolean;
  dispose(): void;
}

/**
 * Teardown on a real leave only. A persisted pagehide means the page is entering
 * bfcache and must keep its toolbar, listeners and observer intact for restore.
 * beforeunload is intentionally not used because it can fire when leaving is cancelled.
 */
export function installPageLifecycle(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  onDispose: () => void,
): PageLifecycle {
  let disposed = false;

  const onPagehide = (event: PageTransitionEvent): void => {
    if (!event.persisted) dispose();
  };

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    target.removeEventListener('pagehide', onPagehide);
    onDispose();
  }

  target.addEventListener('pagehide', onPagehide);

  return {
    get disposed() {
      return disposed;
    },
    dispose,
  };
}
