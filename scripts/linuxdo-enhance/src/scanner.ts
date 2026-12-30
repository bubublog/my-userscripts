// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { parsePostNumberFromAttrs, readPostNumber } from './discourse.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { applyPostDecorations, isInsideLdxDecoration, isLdxDecorationNode } from './ui.ts';

export const POST_SELECTOR = '.topic-post, article[data-post-number]';
const TOPIC_ROW_SELECTOR = '.topic-list-item, tr.topic-list-item';
const CHROME_SELECTOR = '.ldx-toolbar, .ldx-fab-group';

export function getUsernameOfPost(postEl: Element): string {
  const link = postEl.querySelector<HTMLElement>(
    '.names .username, .creator .username, .post-info .username, a.username[data-user-card], a.username',
  );
  const userCard = link?.getAttribute('data-user-card')?.trim();
  return userCard || link?.textContent?.trim() || '';
}

export function getPostNumberOf(postEl: Element): number | null {
  return readPostNumber(postEl) ?? parsePostNumberFromAttrs(postEl.getAttribute('data-post-number'), postEl.id);
}

export function findFloorOneUsername(posts: Iterable<Element>): string | null {
  for (const el of posts) {
    if (getPostNumberOf(el) !== 1) continue;
    const name = getUsernameOfPost(el);
    if (name) return name;
  }
  return null;
}

/** Tracks known OP identity per topic and reports when newly discovered/changed identity needs a full pass. */
export class OpIdentityTracker {
  private readonly byTopic = new Map<number, string>();
  private topicId: number | null = null;
  private resolved: string | null = null;

  get current(): string | null {
    return this.resolved;
  }

  setTopic(topicId: number | null): void {
    this.topicId = topicId;
    this.resolved = topicId === null ? null : this.byTopic.get(topicId) ?? null;
  }

  get(topicId: number): string | null {
    return this.byTopic.get(topicId) ?? null;
  }

  remember(topicId: number, username: string): void {
    if (!username) return;
    this.byTopic.set(topicId, username);
    if (this.topicId === topicId) this.resolved = username;
  }

  resolveFull(topicId: number | null, posts: Iterable<Element>): string | null {
    this.setTopic(topicId);
    if (topicId === null) return null;
    const cached = this.byTopic.get(topicId);
    if (cached) return cached;
    const found = findFloorOneUsername(posts);
    if (found) this.remember(topicId, found);
    return found;
  }

  /** Returns true only when an affected floor #1 reveals or changes the current topic's OP identity. */
  inspectAffected(posts: Iterable<Element>): boolean {
    if (this.topicId === null) return false;
    let changed = false;
    for (const el of posts) {
      if (getPostNumberOf(el) !== 1) continue;
      const name = getUsernameOfPost(el);
      if (!name) continue;
      const previous = this.resolved ?? this.byTopic.get(this.topicId) ?? null;
      if (!previous || previous.toLowerCase() !== name.toLowerCase()) {
        this.remember(this.topicId, name);
        changed = true;
      }
    }
    return changed;
  }
}

export interface PostScanOptions {
  topicId: number | null;
  opUsername: string | null;
  keywords: readonly string[];
  showFloorNumber: boolean;
  highlightOp: boolean;
}

/** Decorate one floor only; keyword expansion state survives while the matched signature is unchanged. */
export function scanPostElement(el: HTMLElement, options: PostScanOptions): void {
  const { keywords, opUsername } = options;
  const postNum = getPostNumberOf(el);
  const author = getUsernameOfPost(el);
  const isOp = Boolean(opUsername && author && author.toLowerCase() === opUsername.toLowerCase());
  const cookedEl = el.querySelector<HTMLElement>('.cooked');
  let matched: string[] = [];
  if (keywords.length) {
    const bodyText = (cookedEl ?? el).textContent?.toLowerCase() ?? '';
    matched = keywords.filter((kw) => bodyText.includes(kw.toLowerCase()));
  }

  if (keywords.length && matched.length) {
    const sig = matched.join('\u0001');
    if (el.dataset.ldxKwSig !== sig) {
      el.dataset.ldxKwSig = sig;
      el.dataset.ldxKwExpanded = '0';
    }
  } else {
    delete el.dataset.ldxKwSig;
    delete el.dataset.ldxKwExpanded;
  }

  applyPostDecorations(
    {
      postEl: el,
      floorHost: el.querySelector<HTMLElement>('.post-info') ?? el.querySelector<HTMLElement>('.names'),
      usernameNode: el.querySelector<HTMLElement>('.names .username, .creator .username, .post-info .username, a.username'),
      bodyHost: cookedEl?.parentElement ?? el,
      cookedEl,
    },
    {
      postNumber: postNum,
      showFloorNumber: options.showFloorNumber,
      isOp,
      highlightOp: options.highlightOp,
      matchedKeywords: matched,
      expanded: el.dataset.ldxKwExpanded === '1',
    },
  );

  // Single-post Markdown copy button (delegated via data-ldx-action).
  let copyBtn = el.querySelector<HTMLButtonElement>('.ldx-copy-post-md');
  if (options.topicId !== null) {
    if (!copyBtn) {
      copyBtn = el.ownerDocument.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ldx-btn ldx-copy-post-md';
      copyBtn.dataset.ldxAction = 'copy-post-md';
      copyBtn.textContent = '复制 MD';
      copyBtn.title = '复制本楼 Markdown';
      const host = el.querySelector('.post-controls .actions') ?? el.querySelector('.post-controls') ?? el.querySelector('.topic-body') ?? el;
      host.appendChild(copyBtn);
    }
    if (postNum !== null) copyBtn.dataset.postNumber = String(postNum);
  } else {
    copyBtn?.remove();
  }
}

export interface MutationScanBatch {
  full: boolean;
  posts: HTMLElement[];
  topicRows: HTMLElement[];
  chrome: boolean;
}

function asElement(node: unknown): Element | null {
  let cur = node as { nodeType?: number; parentElement?: Element | null; parentNode?: Node | null } | null;
  while (cur) {
    if (cur.nodeType === 1) return cur as unknown as Element;
    cur = (cur.parentElement ?? cur.parentNode) as typeof cur;
  }
  return null;
}

function isElementLike(el: Element | null, selector: string): boolean {
  return Boolean(el && typeof el.matches === 'function' && el.matches(selector));
}

function closestMatch(el: Element | null, selector: string): HTMLElement | null {
  if (!el || typeof el.closest !== 'function') return null;
  return el.closest(selector) as HTMLElement | null;
}

function collectSubtreeTargets(
  el: Element,
  posts: Set<HTMLElement>,
  topicRows: Set<HTMLElement>,
): void {
  const ancestorPost = closestMatch(el, POST_SELECTOR);
  if (ancestorPost) posts.add(ancestorPost);
  if (isElementLike(el, POST_SELECTOR)) posts.add(el as HTMLElement);
  for (const nested of Array.from(el.querySelectorAll?.(POST_SELECTOR) ?? [])) {
    posts.add(nested as HTMLElement);
  }

  const ancestorRow = closestMatch(el, TOPIC_ROW_SELECTOR);
  if (ancestorRow) topicRows.add(ancestorRow);
  if (isElementLike(el, TOPIC_ROW_SELECTOR)) topicRows.add(el as HTMLElement);
  for (const nested of Array.from(el.querySelectorAll?.(TOPIC_ROW_SELECTOR) ?? [])) {
    topicRows.add(nested as HTMLElement);
  }
}

/**
 * Classify DOM mutations into affected floors, affected topic-list rows and chrome repair.
 * Own decoration insertions/text updates and modal/toast/panel updates are ignored so our own
 * decoration writes never schedule another pass (toolbar removal is kept for rebuild).
 */
export function collectMutationBatch(records: readonly MutationRecord[]): Omit<MutationScanBatch, 'full'> {
  const posts = new Set<HTMLElement>();
  const topicRows = new Set<HTMLElement>();
  let chrome = false;

  for (const record of records) {
    if (record.type !== 'childList' && record.type !== 'attributes' && record.type !== 'characterData') continue;
    const targetEl = asElement(record.target);
    if (!targetEl) continue;

    const addedNodes: Node[] = record.type === 'childList' ? Array.from(record.addedNodes ?? []) : [];
    const removedNodes: Node[] = record.type === 'childList' ? Array.from(record.removedNodes ?? []) : [];
    const removedChrome = removedNodes.some((node) => isElementLike(asElement(node), CHROME_SELECTOR));
    if (removedChrome) chrome = true;

    if (isInsideLdxDecoration(targetEl) && !removedChrome) continue;

    if (record.type === 'childList') {
      const allAddedOwned = addedNodes.every(isLdxDecorationNode);
      const allRemovedOwned = removedNodes.every(isLdxDecorationNode);
      if (!removedChrome && allAddedOwned && allRemovedOwned) continue;
    }

    const targetPost = closestMatch(targetEl, POST_SELECTOR);
    if (targetPost) posts.add(targetPost);
    const targetRow = closestMatch(targetEl, TOPIC_ROW_SELECTOR);
    if (targetRow) topicRows.add(targetRow);

    for (const node of addedNodes) {
      const el = asElement(node);
      if (!el || isLdxDecorationNode(node)) continue;
      collectSubtreeTargets(el, posts, topicRows);
    }
  }

  return { posts: Array.from(posts), topicRows: Array.from(topicRows), chrome };
}

/** Coalesces incremental mutation targets until the scheduled animation frame takes the batch. */
export class MutationScanQueue {
  private full = false;
  private readonly posts = new Set<HTMLElement>();
  private readonly topicRows = new Set<HTMLElement>();
  private chrome = false;

  requestFull(): void {
    this.full = true;
    this.posts.clear();
    this.topicRows.clear();
    this.chrome = false;
  }

  enqueuePost(post: HTMLElement): void {
    if (!this.full) this.posts.add(post);
  }

  collect(records: readonly MutationRecord[]): boolean {
    if (!this.full) {
      const batch = collectMutationBatch(records);
      for (const post of batch.posts) this.posts.add(post);
      for (const row of batch.topicRows) this.topicRows.add(row);
      if (batch.chrome) this.chrome = true;
    }
    return this.hasPending();
  }

  hasPending(): boolean {
    return this.full || this.chrome || this.posts.size > 0 || this.topicRows.size > 0;
  }

  take(): MutationScanBatch {
    const batch: MutationScanBatch = this.full
      ? { full: true, posts: [], topicRows: [], chrome: false }
      : {
          full: false,
          posts: Array.from(this.posts),
          topicRows: Array.from(this.topicRows),
          chrome: this.chrome,
        };
    this.full = false;
    this.posts.clear();
    this.topicRows.clear();
    this.chrome = false;
    return batch;
  }
}
