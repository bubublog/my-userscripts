import { onReady } from '@my-userscripts/shared';
import { findMatchingRule } from './rules';
import { extractUrlFromDom, resolveDirectUrl } from './resolver';

const GLOBAL_FLAG = '__externalLinkBypassLoaded';

function main(): void {
  const globalScope = globalThis as Record<string, unknown>;
  if (globalScope[GLOBAL_FLAG]) return;
  globalScope[GLOBAL_FLAG] = true;

  const target = resolveDirectUrl(window.location.href);
  if (target !== null) {
    window.location.replace(target);
    return;
  }

  let currentUrl: URL;
  try {
    currentUrl = new URL(window.location.href);
  } catch {
    return;
  }
  const rule = findMatchingRule(currentUrl);
  if (!rule || !rule.domSelectors || rule.domSelectors.length === 0) return;

  onReady(() => {
    const initialDomTarget = extractUrlFromDom(document, rule, window.location.href);
    if (initialDomTarget !== null) {
      window.location.replace(initialDomTarget);
      return;
    }

    const root = document.documentElement;
    if (!root) return;

    let cleanedUp = false;
    const observer = new MutationObserver(() => {
      if (cleanedUp) return;
      const found = extractUrlFromDom(document, rule, window.location.href);
      if (found !== null) {
        cleanup();
        window.location.replace(found);
      }
    });

    const timerId = window.setTimeout(() => cleanup(), 5000);

    function cleanup(): void {
      if (cleanedUp) return;
      cleanedUp = true;
      observer.disconnect();
      window.clearTimeout(timerId);
      window.removeEventListener('pagehide', cleanup);
    }

    window.addEventListener('pagehide', cleanup);
    observer.observe(root, { childList: true, subtree: true });
  });
}

main();
