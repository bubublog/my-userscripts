import { onReady, createStyle } from '@my-userscripts/shared';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { isFirstPageThreadUrl, findOpPostMessage, extractMagnetsFromElement } from './extractor.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { copyToClipboard, showManualCopyDialog } from './clipboard.ts';

const BUTTON_ID = 'jbm-op-magnet-btn';
const OBSERVER_TIMEOUT_MS = 8000;
const EMPTY_TIP = '楼主正文里没找到磁力（若含隐藏/权限内容请先解锁）';

const CSS = `
#${BUTTON_ID} {
  position: fixed;
  right: 24px;
  bottom: 96px;
  z-index: 99990;
  padding: 10px 18px;
  border: none;
  border-radius: 999px;
  background: #2563eb;
  color: #fff;
  font: 600 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
  cursor: pointer;
  user-select: none;
}
#${BUTTON_ID}:hover { background: #1d4ed8; }
#${BUTTON_ID}:disabled { opacity: 0.7; cursor: default; }
.jbm-toast {
  position: fixed;
  right: 24px;
  bottom: 152px;
  z-index: 99991;
  max-width: 360px;
  padding: 10px 14px;
  border-radius: 8px;
  background: rgba(17, 24, 39, 0.94);
  color: #fff;
  font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  opacity: 1;
  transition: opacity 0.4s ease;
  pointer-events: none;
}
.jbm-toast-fade { opacity: 0; }
.jbm-manual-overlay {
  position: fixed;
  inset: 0;
  z-index: 99999;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}
.jbm-manual-panel {
  width: min(640px, 90vw);
  padding: 18px 20px;
  border-radius: 10px;
  background: #fff;
  color: #111827;
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3);
}
.jbm-manual-title { font-size: 16px; font-weight: 600; margin-bottom: 6px; }
.jbm-manual-tip { margin: 0 0 10px; color: #4b5563; font-size: 13px; }
.jbm-manual-textarea {
  width: 100%;
  height: 180px;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid #d1d5db;
  border-radius: 6px;
  font: 12px/1.5 monospace;
  resize: vertical;
  margin-bottom: 12px;
}
.jbm-manual-close {
  padding: 6px 16px;
  border: none;
  border-radius: 6px;
  background: #2563eb;
  color: #fff;
  cursor: pointer;
}
`;

onReady(() => {
  if (!isFirstPageThreadUrl(window.location.href)) return;
  if (document.getElementById(BUTTON_ID)) return;

  const styleEl = createStyle(CSS);
  const button = document.createElement('button');
  button.type = 'button';
  button.id = BUTTON_ID;
  button.textContent = '复制楼主磁力';

  let observer: MutationObserver | null = null;
  let observerTimer: ReturnType<typeof setTimeout> | null = null;
  let toastFadeTimer: ReturnType<typeof setTimeout> | null = null;
  let toastRemoveTimer: ReturnType<typeof setTimeout> | null = null;
  let toastEl: HTMLDivElement | null = null;
  let manualDialogCleanup: (() => void) | null = null;
  let disposed = false;
  let copying = false;

  function clearObserver(): void {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (observerTimer !== null) {
      clearTimeout(observerTimer);
      observerTimer = null;
    }
  }

  function updateButtonCount(): void {
    const op = findOpPostMessage(document);
    const magnets = op ? extractMagnetsFromElement(op) : [];
    button.textContent = `复制楼主磁力 (${magnets.length})`;
  }

  function showToast(message: string): void {
    if (toastFadeTimer !== null) {
      clearTimeout(toastFadeTimer);
      toastFadeTimer = null;
    }
    if (toastRemoveTimer !== null) {
      clearTimeout(toastRemoveTimer);
      toastRemoveTimer = null;
    }
    toastEl?.remove();
    toastEl = document.createElement('div');
    toastEl.className = 'jbm-toast';
    toastEl.textContent = message;
    (document.body ?? document.documentElement).appendChild(toastEl);

    toastFadeTimer = setTimeout(() => {
      toastFadeTimer = null;
      toastEl?.classList.add('jbm-toast-fade');
    }, 2200);
    toastRemoveTimer = setTimeout(() => {
      toastRemoveTimer = null;
      toastEl?.remove();
      toastEl = null;
    }, 2600);
  }

  async function onClick(): Promise<void> {
    if (copying || disposed) return;
    copying = true;
    button.disabled = true;
    try {
      // Re-collect on every click so expanded / unlocked content is included.
      const op = findOpPostMessage(document);
      const magnets = op ? extractMagnetsFromElement(op) : [];
      button.textContent = `复制楼主磁力 (${magnets.length})`;

      if (magnets.length === 0) {
        showToast(EMPTY_TIP);
        return;
      }

      const text = magnets.join('\n');
      const ok = await copyToClipboard(text);
      if (disposed) return;
      if (ok) {
        showToast(`已复制 ${magnets.length} 条磁力到剪贴板`);
      } else {
        showToast('自动复制失败，请在弹窗中手动复制');
        manualDialogCleanup?.();
        manualDialogCleanup = showManualCopyDialog(text);
      }
    } finally {
      copying = false;
      if (!disposed) button.disabled = false;
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearObserver();
    if (toastFadeTimer !== null) clearTimeout(toastFadeTimer);
    if (toastRemoveTimer !== null) clearTimeout(toastRemoveTimer);
    toastFadeTimer = null;
    toastRemoveTimer = null;
    button.removeEventListener('click', onClick);
    window.removeEventListener('pagehide', onPageHide);
    manualDialogCleanup?.();
    manualDialogCleanup = null;
    toastEl?.remove();
    toastEl = null;
    button.remove();
    styleEl.remove();
  }

  function onPageHide(event: PageTransitionEvent): void {
    // Keep the mounted UI when entering bfcache; only tear down on real navigation away.
    if (!event.persisted) dispose();
  }

  button.addEventListener('click', onClick);
  window.addEventListener('pagehide', onPageHide);
  (document.body ?? document.documentElement).appendChild(button);

  // Initial count + bounded wait for late-rendered #postlist.
  const initialOp = findOpPostMessage(document);
  if (initialOp) {
    updateButtonCount();
  } else {
    const target = document.getElementById('postlist') ?? document.body;
    if (target) {
      observer = new MutationObserver(() => {
        if (findOpPostMessage(document)) {
          clearObserver();
          updateButtonCount();
        }
      });
      observer.observe(target, { childList: true, subtree: true });
      observerTimer = setTimeout(() => {
        clearObserver();
        if (!disposed) updateButtonCount();
      }, OBSERVER_TIMEOUT_MS);
    }
  }
});
