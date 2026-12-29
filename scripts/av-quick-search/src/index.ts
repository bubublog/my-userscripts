import { onReady, createStyle } from '@my-userscripts/shared';
import { createScanner } from './scanner';
import { createDetailFetcher } from './fetcher';
import { getEnginesForKind } from './engines';
import { createMenu } from './menu';

const GLOBAL_FLAG = '__avQuickSearchLoaded';

const CSS = `
.avqs-code {
  cursor: pointer;
  border-bottom: 1px dashed rgba(30, 136, 229, 0.75);
  border-radius: 2px;
  transition: background-color 0.15s ease;
}
.avqs-code:hover {
  background-color: rgba(30, 136, 229, 0.14);
}
#avqs-menu {
  position: fixed;
  z-index: 2147483640;
  width: 320px;
  max-height: 82vh;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 10px 12px 12px;
  border-radius: 10px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: #ffffff;
  color: #1f2328;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  text-align: left;
}
#avqs-menu * {
  box-sizing: border-box;
}
#avqs-menu .avqs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
#avqs-menu .avqs-code-label {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.3px;
}
#avqs-menu .avqs-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
}
#avqs-menu .avqs-close:hover {
  background: rgba(0, 0, 0, 0.08);
}
#avqs-menu .avqs-cover-wrap {
  margin-bottom: 8px;
  text-align: center;
}
#avqs-menu .avqs-cover {
  max-width: 100%;
  max-height: 220px;
  border-radius: 6px;
  display: block;
  margin: 0 auto;
  object-fit: contain;
}
#avqs-menu .avqs-title {
  font-weight: 600;
  margin-bottom: 6px;
  word-break: break-word;
}
#avqs-menu .avqs-meta {
  margin-top: 3px;
  color: #444c56;
  word-break: break-word;
}
#avqs-menu .avqs-tags {
  margin-top: 4px;
  font-size: 12px;
  color: #57606a;
  max-height: 4.2em;
  overflow: hidden;
}
#avqs-menu .avqs-status {
  padding: 12px 4px;
  text-align: center;
  color: #57606a;
}
#avqs-menu .avqs-error {
  color: #9a6700;
}
#avqs-menu .avqs-engines {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
}
#avqs-menu .avqs-engine-link {
  display: inline-block;
  padding: 4px 9px;
  border-radius: 5px;
  background: #1e88e5;
  color: #ffffff !important;
  font-size: 12px;
  text-decoration: none !important;
}
#avqs-menu .avqs-engine-link:hover {
  background: #1565c0;
}
@media (prefers-color-scheme: dark) {
  #avqs-menu {
    background: #1f2328;
    color: #e6edf3;
    border-color: rgba(255, 255, 255, 0.14);
  }
  #avqs-menu .avqs-meta,
  #avqs-menu .avqs-status {
    color: #adbac7;
  }
  #avqs-menu .avqs-tags {
    color: #8b949e;
  }
  #avqs-menu .avqs-close:hover {
    background: rgba(255, 255, 255, 0.12);
  }
  #avqs-menu .avqs-engines {
    border-top-color: rgba(255, 255, 255, 0.1);
  }
}
`;

function main(): void {
  const globalScope = globalThis as Record<string, unknown>;
  if (globalScope[GLOBAL_FLAG]) return;
  globalScope[GLOBAL_FLAG] = true;

  onReady(() => {
    if (!document.documentElement) return;
    const styleEl = createStyle(CSS);
    const fetcher = createDetailFetcher();
    const menu = createMenu({
      fetchDetail: (code, kind) => fetcher.fetchDetail(code, kind),
      getEngines: (kind) => getEnginesForKind(kind),
    });
    const scanner = createScanner({ root: document });

    const lifecycleAbort = new AbortController();
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      lifecycleAbort.abort();
      scanner.dispose();
      menu.dispose();
      styleEl.remove();
      globalScope[GLOBAL_FLAG] = false;
    };

    window.addEventListener('beforeunload', cleanup, { signal: lifecycleAbort.signal });
    window.addEventListener(
      'pagehide',
      (event: PageTransitionEvent) => {
        // Preserve instance if entering bfcache; clean up on real navigation away.
        if (!event.persisted) cleanup();
      },
      { signal: lifecycleAbort.signal },
    );
  });
}

main();
