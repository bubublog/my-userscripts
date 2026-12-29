export const SKIP_TAGS = [
  'script', 'style', 'noscript', 'pre', 'code', 'kbd', 'samp', 'svg', 'math', 'canvas',
  'iframe', 'form', 'input', 'textarea', 'select', 'button', 'nav', 'header', 'footer',
] as const;

const SKIP_TAG_SET = new Set<string>(SKIP_TAGS.map((t) => t.toUpperCase()));

export const BLOCK_TAG_SET = new Set([
  'P', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'FIGCAPTION', 'DD', 'DT', 'TD', 'TH',
]);

export const BLOCK_SELECTOR =
  'p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, dd, dt, td, th, [data-testid="tweetText"]';

export interface MinimalElementLike {
  tagName: string;
  parentElement?: MinimalElementLike | null;
  children?: ArrayLike<MinimalElementLike>;
  textContent?: string | null;
  hidden?: boolean;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  classList?: { contains(token: string): boolean };
}

export function isSkippedTagName(tagName: string): boolean {
  return SKIP_TAG_SET.has(tagName.toUpperCase());
}

export function isBlockCandidateElement(el: MinimalElementLike): boolean {
  const tag = (el.tagName || '').toUpperCase();
  if (BLOCK_TAG_SET.has(tag)) return true;
  return el.getAttribute('data-testid') === 'tweetText';
}

function isContentEditableFlag(value: string | null): boolean {
  return value !== null && value.toLowerCase() !== 'false';
}

/**
 * Returns true when an element must not be translated:
 * - inside skip tags (script/style/code/pre/nav/header/footer/form/button/etc.);
 * - inside script-owned UI (`data-bt-ui`) or injected translation (`data-bt-translation`);
 * - `[translate="no"]` or `.notranslate` (self or ancestor);
 * - contenteditable region (self or ancestor);
 * - hidden / aria-hidden="true" / inline display:none / computed display:none.
 */
export function shouldSkipElement(el: MinimalElementLike): boolean {
  let cur: MinimalElementLike | null = el;
  while (cur) {
    if (isSkippedTagName(cur.tagName || '')) return true;
    if (cur.getAttribute('data-bt-ui') !== null) return true;
    if (cur.getAttribute('data-bt-translation') !== null) return true;
    if ((cur.getAttribute('translate') ?? '').toLowerCase() === 'no') return true;
    if (cur.classList?.contains('notranslate')) return true;
    if (cur.isContentEditable || isContentEditableFlag(cur.getAttribute('contenteditable'))) return true;
    if (cur.hidden || cur.getAttribute('aria-hidden') === 'true') return true;
    const inlineStyle = cur.getAttribute('style');
    if (inlineStyle && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(inlineStyle)) return true;
    cur = cur.parentElement ?? null;
  }

  if (typeof getComputedStyle === 'function' && (el as unknown as { nodeType?: number }).nodeType === 1) {
    const cs = getComputedStyle(el as unknown as Element);
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
  }
  return false;
}

function childElements(el: MinimalElementLike): MinimalElementLike[] {
  if (!el.children) return [];
  return Array.from(el.children);
}

/** True if a descendant (not self) is itself a valid semantic block candidate. */
export function hasValidBlockDescendant(el: MinimalElementLike): boolean {
  for (const child of childElements(el)) {
    if (isBlockCandidateElement(child) && !shouldSkipElement(child)) return true;
    if (hasValidBlockDescendant(child)) return true;
  }
  return false;
}

/** Text quality gate for a page block candidate. */
export function isTranslatableBlockText(text: string | null | undefined): boolean {
  if (!text) return false;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return false;
  return /[A-Za-z\u3400-\u4dbf\u4e00-\u9fff]/.test(clean);
}

/**
 * Collect minimal (leaf-most) semantic blocks within a root element/node,
 * deduplicated and with parent-child double selection removed.
 */
export function filterMinimalBlocks(candidates: MinimalElementLike[]): MinimalElementLike[] {
  const valid = candidates.filter((el) =>
    isBlockCandidateElement(el) && !shouldSkipElement(el) && isTranslatableBlockText(el.textContent),
  );
  const validSet = new Set(valid);
  return valid.filter((el) => {
    for (const descendant of collectDescendants(el)) {
      if (descendant !== el && validSet.has(descendant)) return false;
    }
    return true;
  });
}

function collectDescendants(el: MinimalElementLike): MinimalElementLike[] {
  const out: MinimalElementLike[] = [];
  for (const child of childElements(el)) {
    out.push(child, ...collectDescendants(child));
  }
  return out;
}

interface NodeLike {
  nodeType: number;
  textContent?: string | null;
  nodeName?: string;
  tagName?: string;
  getAttribute?: (name: string) => string | null;
  childNodes?: ArrayLike<NodeLike>;
}

/**
 * Reads original source text excluding any injected `data-bt-translation` child blocks
 * (needed for `li` blocks whose translation is appended inside the `<li>`).
 */
export function readOriginalText(el: unknown): string {
  const node = el as NodeLike;
  if (!node) return '';
  if (!node.childNodes || node.childNodes.length === 0) {
    return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  }
  const parts: string[] = [];
  const walk = (n: NodeLike) => {
    if (n.nodeType === 3) {
      parts.push(n.textContent ?? '');
      return;
    }
    const tag = (n.tagName ?? n.nodeName ?? '').toUpperCase();
    if (tag && (SKIP_TAG_SET.has(tag) || n.getAttribute?.('data-bt-translation') === '1')) {
      // Skip non-content nodes and our own injected translations.
      return;
    }
    const kids = n.childNodes ? Array.from(n.childNodes) : [];
    for (const child of kids) walk(child);
  };
  for (const kid of Array.from(node.childNodes)) walk(kid);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** Insert translated block after original element, or inside end of `<li>`. Never uses HTML strings. */
export function insertTranslationElement(original: HTMLElement, text: string): HTMLDivElement {
  const node = document.createElement('div');
  node.setAttribute('data-bt-translation', '1');
  node.className = 'bt-bilingual-block';
  node.textContent = text;
  if (original.tagName.toUpperCase() === 'LI') {
    original.appendChild(node);
  } else {
    original.parentNode?.insertBefore(node, original.nextSibling);
  }
  return node;
}

/** Check whether an event target or selection anchor lies in an input / editable element. */
export function isEditableTarget(target: unknown): boolean {
  let cur = target as MinimalElementLike | null | undefined;
  while (cur && typeof cur.tagName === 'string') {
    const tag = cur.tagName.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (cur.isContentEditable || isContentEditableFlag(cur.getAttribute('contenteditable'))) return true;
    cur = cur.parentElement ?? null;
  }
  return false;
}

export function isOwnUiTarget(target: unknown): boolean {
  let cur = target as MinimalElementLike | null | undefined;
  while (cur) {
    if (cur.getAttribute && cur.getAttribute('data-bt-ui') !== null) return true;
    cur = cur.parentElement ?? null;
  }
  return false;
}
