// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { findCodes } from './matcher.ts';
import type { AvCodeKind } from './matcher';

export const CODE_CLASS = 'avqs-code';
export const MENU_SELECTOR = '#avqs-menu';
export const SKIP_SELECTOR =
  'a, script, style, textarea, input, select, button, code, pre, svg, noscript, [contenteditable], .avqs-code, #avqs-menu';

export interface ScannerOptions {
  root?: Document | HTMLElement;
  debounceMs?: number;
  /** Called after a scan pass with the number of newly wrapped codes. */
  onWrap?: (count: number) => void;
}

export interface CodeScanner {
  dispose(): void;
  scanNow(root?: Node): number;
}

function isElement(value: Node | null | undefined): value is Element {
  return !!value && value.nodeType === 1;
}

function isSkippedTextNode(textNode: Text): boolean {
  const parent = textNode.parentElement;
  if (!parent) return true;
  return typeof parent.closest === 'function' && parent.closest(SKIP_SELECTOR) !== null;
}

function wrapTextNode(textNode: Text, selfInserted: WeakSet<Node>): number {
  if (isSkippedTextNode(textNode)) return 0;
  const text = textNode.nodeValue ?? '';
  if (!text || !/\d/.test(text)) return 0;
  const matches = findCodes(text);
  if (matches.length === 0) return 0;

  const doc = textNode.ownerDocument;
  const parent = textNode.parentNode;
  if (!doc || !parent) return 0;

  const fragment = doc.createDocumentFragment();
  const inserted: Node[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      const before = doc.createTextNode(text.slice(cursor, match.start));
      fragment.appendChild(before);
      inserted.push(before);
    }
    const span = doc.createElement('span');
    span.className = CODE_CLASS;
    span.setAttribute('data-avqs-code', match.code);
    span.setAttribute('data-avqs-kind', match.kind satisfies AvCodeKind);
    span.textContent = text.slice(match.start, match.end);
    fragment.appendChild(span);
    inserted.push(span);
    cursor = match.end;
  }
  if (cursor < text.length) {
    const after = doc.createTextNode(text.slice(cursor));
    fragment.appendChild(after);
    inserted.push(after);
  }
  parent.replaceChild(fragment, textNode);
  for (const node of inserted) selfInserted.add(node);
  return matches.length;
}

function collectTextNodes(root: Node): Text[] {
  if (root.nodeType === 3) {
    return isSkippedTextNode(root as Text) ? [] : [root as Text];
  }
  if (isElement(root) && root.matches(SKIP_SELECTOR)) return [];

  const doc = root.ownerDocument ?? (root as Document);
  if (typeof doc.createTreeWalker !== 'function' || typeof NodeFilter === 'undefined') return [];

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const t = node as Text;
      if (!t.nodeValue || !/\d/.test(t.nodeValue)) return NodeFilter.FILTER_REJECT;
      if (isSkippedTextNode(t)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  let current: Node | null = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }
  return nodes;
}

export function createScanner(options: ScannerOptions = {}): CodeScanner {
  const fallbackDoc = typeof document !== 'undefined' ? document : undefined;
  const root: Document | HTMLElement | undefined = options.root ?? fallbackDoc;
  const debounceMs = options.debounceMs ?? 80;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let observer: MutationObserver | null = null;
  const pendingNodes = new Set<Node>();
  /** Nodes produced by our own replacements so observer callbacks ignore them (no self-excitation). */
  const selfInserted = new WeakSet<Node>();

  function scanNode(target: Node): number {
    let count = 0;
    for (const textNode of collectTextNodes(target)) {
      if (disposed) break;
      if (!textNode.parentNode || selfInserted.has(textNode)) continue;
      count += wrapTextNode(textNode, selfInserted);
    }
    return count;
  }

  function drain(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (disposed || pendingNodes.size === 0) return;
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();

    // Drop nodes nested inside other pending nodes so subtrees are scanned once.
    const roots: Node[] = [];
    for (const node of batch) {
      if (root && !root.contains(node)) continue;
      const covered = batch.some((other) => other !== node && other.contains(node));
      if (!covered) roots.push(node);
    }

    let total = 0;
    for (const r of roots) {
      if (isElement(r) && (r.matches(SKIP_SELECTOR) || r.closest(SKIP_SELECTOR))) continue;
      if (r.nodeType === 3 && r.parentElement?.closest(SKIP_SELECTOR)) continue;
      total += scanNode(r);
    }
    if (total > 0) options.onWrap?.(total);
  }

  function schedule(): void {
    if (disposed) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(drain, debounceMs);
  }

  function isOwnMutationNode(node: Node): boolean {
    if (selfInserted.has(node)) return true;
    if (isElement(node)) {
      if (node.matches('.avqs-code, #avqs-menu')) return true;
      if (typeof node.closest === 'function' && node.closest('#avqs-menu, .avqs-code')) return true;
    }
    const parent = node.parentElement;
    return !!(parent && typeof parent.closest === 'function' && parent.closest('#avqs-menu, .avqs-code'));
  }

  if (root && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver((mutations) => {
      if (disposed) return;
      for (const mutation of mutations) {
        if (mutation.type === 'characterData') {
          if (!isOwnMutationNode(mutation.target)) pendingNodes.add(mutation.target);
          continue;
        }
        for (const added of Array.from(mutation.addedNodes)) {
          if (!isOwnMutationNode(added)) pendingNodes.add(added);
        }
      }
      if (pendingNodes.size > 0) schedule();
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true });
  }

  if (root) {
    const initialTotal = scanNode(root);
    if (initialTotal > 0) options.onWrap?.(initialTotal);
  }

  return {
    scanNow(target?: Node): number {
      if (disposed) return 0;
      const t = target ?? root;
      return t ? scanNode(t) : 0;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingNodes.clear();
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    },
  };
}
