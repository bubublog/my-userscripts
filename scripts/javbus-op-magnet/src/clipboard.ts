export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text');
      return true;
    }
  } catch {
    // Fall through to the native async Clipboard API below.
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Rejected permissions / insecure context -> caller shows manual fallback.
  }
  return false;
}

let activeDialogCleanup: (() => void) | null = null;

/** Show a lightweight modal with a readonly selectable textarea for manual Ctrl+C. */
export function showManualCopyDialog(text: string): () => void {
  activeDialogCleanup?.();

  const overlay = document.createElement('div');
  overlay.className = 'jbm-manual-overlay';

  const panel = document.createElement('div');
  panel.className = 'jbm-manual-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '手动复制磁力');

  const title = document.createElement('div');
  title.className = 'jbm-manual-title';
  title.textContent = '自动复制失败，请手动复制';

  const tip = document.createElement('p');
  tip.className = 'jbm-manual-tip';
  tip.textContent = '下方文本已全选（或按 Ctrl+A），请按 Ctrl+C 复制：';

  const textarea = document.createElement('textarea');
  textarea.className = 'jbm-manual-textarea';
  textarea.readOnly = true;
  textarea.value = text;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'jbm-manual-close';
  closeBtn.textContent = '关闭';

  panel.append(title, tip, textarea, closeBtn);
  overlay.appendChild(panel);

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown, true);
    overlay.remove();
    if (activeDialogCleanup === cleanup) activeDialogCleanup = null;
  };
  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') cleanup();
  }

  closeBtn.addEventListener('click', cleanup);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) cleanup();
  });
  document.addEventListener('keydown', onKeydown, true);
  (document.body ?? document.documentElement).appendChild(overlay);

  try {
    textarea.focus();
    textarea.select();
  } catch {
    // Selection is best-effort only.
  }

  activeDialogCleanup = cleanup;
  return cleanup;
}
