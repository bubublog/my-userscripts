// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { collectMagnetsFromText, mergeMagnetRecord, parseMagnet, serializeMagnet, type MagnetRecord } from './magnet.ts';

/**
 * Returns true only for page 1 of a Discuz thread (mod=viewthread or thread-*-1-*.html).
 */
export function isFirstPageThreadUrl(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href, 'https://www.javbus.com/');
  } catch {
    return false;
  }
  const path = url.pathname;
  if (/(?:^|\/)forum\.php$/i.test(path)) {
    if (url.searchParams.get('mod') !== 'viewthread') return false;
    const page = url.searchParams.get('page');
    return page === null || page === '1';
  }
  const staticMatch = /\/thread-\d+-(\d+)-\d+\.html$/i.exec(path);
  return staticMatch !== null && staticMatch[1] === '1';
}

function parseFloor(text: string | null | undefined): number | null {
  if (!text) return null;
  if (text.includes('楼主')) return 1;
  const match = /(\d+)/.exec(text);
  return match ? Number.parseInt(match[1], 10) : null;
}

function isStickyOrAuditPost(post: Element): boolean {
  const cls = (post.getAttribute('class') ?? '').toLowerCase();
  if (/\b(stick|sticky|pinned|stickreply|audit|locked)\b/.test(cls)) return true;
  const headerText = post.querySelector('.pi')?.textContent ?? '';
  if (headerText.includes('置顶') || headerText.includes('审核')) return true;
  return false;
}

/**
 * Locate the OP (1st floor) `#postmessage_<pid>` element, skipping non-OP floors
 * and audit/sticky placeholders that lack a real first-post message body.
 */
export function findOpPostMessage(doc: Document): Element | null {
  let posts = Array.from(doc.querySelectorAll('#postlist div[id^="post_"]'));
  if (posts.length === 0) {
    posts = Array.from(doc.querySelectorAll('div[id^="post_"]'));
  }

  let unconfirmedFallback: Element | null = null;
  let sawAnyFloorMarker = false;

  for (const post of posts) {
    const id = post.getAttribute('id') ?? '';
    const pid = id.startsWith('post_') ? id.slice(5) : '';
    if (!pid) continue;

    if (isStickyOrAuditPost(post)) continue;

    const floorEl = post.querySelector('.pi strong a em');
    const floor = parseFloor(floorEl?.textContent);
    if (floor !== null) sawAnyFloorMarker = true;
    if (floor !== null && floor !== 1) continue;

    const expectedMsgId = `postmessage_${pid}`;
    const messages = post.querySelectorAll('[id^="postmessage_"]');
    let messageNode: Element | null = null;
    for (const candidate of Array.from(messages)) {
      if (candidate.getAttribute('id') === expectedMsgId) {
        messageNode = candidate;
        break;
      }
    }

    if (floor === 1) {
      if (messageNode) return messageNode;
      const fallback = post.querySelector('.t_f');
      if (fallback) return fallback;
      continue;
    }

    if (messageNode && !unconfirmedFallback) {
      unconfirmedFallback = messageNode;
    }
  }

  // Only accept an unconfirmed post (floor === null) when the page has no floor markers at all.
  return sawAnyFloorMarker ? null : unconfirmedFallback;
}

const SKIP_TAGS = new Set(['BLOCKQUOTE', 'SCRIPT', 'STYLE', 'NOSCRIPT']);

function hasClass(el: Element, className: string): boolean {
  if (el.classList) return el.classList.contains(className);
  const raw = el.getAttribute('class') ?? '';
  return raw.split(/\s+/).includes(className);
}

/**
 * Single-pass in-order DOM traversal of the OP body. Skips quoted blocks,
 * collapses/dedupes magnets by normalized hex hash, and preserves first-seen order.
 */
export function extractMagnetsFromElement(root: Element): string[] {
  const map = new Map<string, MagnetRecord>();
  const stack: Node[] = [root];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeType === 3) {
      collectMagnetsFromText(node.nodeValue ?? '', map);
      continue;
    }
    if (node.nodeType !== 1) continue;

    const el = node as Element;
    const tag = (el.tagName || '').toUpperCase();
    if (SKIP_TAGS.has(tag) || hasClass(el, 'quote') || hasClass(el, 'cm')) continue;

    if (tag === 'A') {
      const href = el.getAttribute('href');
      if (href && /^\s*magnet:/i.test(href)) {
        const record = parseMagnet(href);
        if (record) mergeMagnetRecord(map, record);
      }
    }

    const children = el.childNodes;
    if (children) {
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child) stack.push(child);
      }
    }
  }

  return Array.from(map.values()).map(serializeMagnet);
}
