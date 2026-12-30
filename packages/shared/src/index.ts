/**
 * Run `fn` once the DOM is ready (immediately if it already is).
 */
export function onReady(fn: () => void): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  } else {
    fn();
  }
}

/**
 * Inject a `<style>` tag into `<head>` and return it for later removal.
 */
export function createStyle(css: string): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = css;
  (document.head ?? document.documentElement).appendChild(style);
  return style;
}

/**
 * Parse a URL and return its href only when it uses http: or https:.
 * Rejects empty strings and ASCII control characters; resolves relative URLs against `base` when given.
 */
export function toSafeHttpUrl(raw: string, base?: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const url = base === undefined ? new URL(trimmed) : new URL(trimmed, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
