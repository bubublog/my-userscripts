import type { TranslationProfile } from './config';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { BLOCK_SELECTOR, insertTranslationElement, isTranslatableBlockText, readOriginalText, shouldSkipElement } from './dom-rules.ts';
import type { TranslationCache } from './cache';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { buildCacheKey, detectDirection, directionLangs } from './lang.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { isAbortError, translateBatchWithFallback, type BatchItem, type GmRequestFn } from './provider.ts';

export const DEFAULT_PAGE_CHAR_BUDGET = 30_000;
export const MAX_BATCH_SEGMENTS = 8;
export const MAX_BATCH_CHARS = 3_000;
export const MAX_CONCURRENT_REQUESTS = 2;
export const MUTATION_DEBOUNCE_MS = 150;
export const MAX_REINSERT_COUNT = 2;

export const PAGE_TRANSLATION_CSS = `.bt-bilingual-block{margin:0.35em 0 0.65em 0;padding-left:0.65em;border-left:3px solid rgba(59,130,246,0.45);color:#556070;opacity:0.95;font-weight:normal;line-height:1.55}
@media (prefers-color-scheme: dark){.bt-bilingual-block{color:#b3bdc9;border-left-color:rgba(96,165,250,0.5)}}`;

export interface PageTranslatorState {
  enabled: boolean;
  translatedCount: number;
  activeCount: number;
  usedChars: number;
  budget: number;
  budgetReached: boolean;
  statusText: string;
}

interface BlockRecord {
  fingerprint: string;
  translation: string;
  node: HTMLElement | null;
  removals: number;
  suppressed: boolean;
}

interface QueuedBlock {
  el: HTMLElement;
  text: string;
  dir: 'en->zh' | 'zh->en';
}

/**
 * Splits oversized text into non-overlapping slices of length ≤ maxChars, preferring newline,
 * sentence punctuation, then whitespace boundaries; falls back to hard slicing for unbroken runs.
 * Invariant: `pieces.join('') === text` and every piece satisfies `1 <= length <= maxChars`.
 */
export function splitLongText(text: string, maxChars: number = MAX_BATCH_CHARS): string[] {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.max(1, Math.floor(maxChars)) : MAX_BATCH_CHARS;
  if (!text || text.length <= limit) return text ? [text] : [];
  const pieces: string[] = [];
  const minBoundary = Math.max(1, Math.floor(limit * 0.3));
  let start = 0;
  while (text.length - start > limit) {
    const window = text.slice(start, start + limit);
    let cut = -1;
    const nl = window.lastIndexOf('\n');
    if (nl >= minBoundary) {
      cut = nl + 1;
    } else {
      const sentenceRe = /[.!?。！？；;]/g;
      let match: RegExpExecArray | null;
      while ((match = sentenceRe.exec(window)) !== null) {
        if (match.index + 1 >= minBoundary) cut = match.index + 1;
      }
      if (cut === -1) {
        const ws = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'));
        if (ws >= minBoundary) cut = ws + 1;
      }
    }
    const relativeEnd = cut > 0 && cut <= limit ? cut : limit;
    pieces.push(text.slice(start, start + relativeEnd));
    start += relativeEnd;
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

/** Joins translated chunks after all pieces succeed; returns null if any piece is missing. */
export function joinTranslatedChunks(parts: readonly (string | undefined)[], targetLang: string): string | null {
  if (!parts.length) return null;
  const out: string[] = [];
  for (const part of parts) {
    if (typeof part !== 'string' || !part.trim()) return null;
    out.push(part.trim());
  }
  return out.join(targetLang.toUpperCase() === 'EN' ? ' ' : '');
}

/**
 * Pure strict batch packer: EVERY returned batch has ≤ maxCount items and total text length
 * strictly ≤ maxChars. Oversized single segments are split into smaller cloned sub-items first.
 */
export function packIntoBatches<T extends { text: string }>(
  items: readonly T[],
  maxCount: number = MAX_BATCH_SEGMENTS,
  maxChars: number = MAX_BATCH_CHARS,
): T[][] {
  const countLimit = Math.max(1, Math.floor(maxCount));
  const charLimit = Math.max(1, Math.floor(maxChars));
  const expanded: T[] = [];
  for (const item of items) {
    if (item.text.length <= charLimit) {
      expanded.push(item);
    } else {
      for (const piece of splitLongText(item.text, charLimit)) {
        expanded.push({ ...item, text: piece });
      }
    }
  }

  const batches: T[][] = [];
  let current: T[] = [];
  let currentChars = 0;
  for (const item of expanded) {
    const len = item.text.length;
    if (current.length > 0 && (current.length >= countLimit || currentChars + len > charLimit)) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += len;
    if (current.length >= countLimit || currentChars >= charLimit) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
  }
  if (current.length) batches.push(current);
  return batches;
}

function isTranslationNode(node: Node): boolean {
  return node.nodeType === 1 && (node as Element).getAttribute('data-bt-translation') === '1';
}

function isOwnUiNode(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  if (el.getAttribute('data-bt-ui') !== null) return true;
  return typeof el.closest === 'function' && el.closest('[data-bt-ui]') !== null;
}

export interface PageTranslatorOptions {
  getProfile: () => TranslationProfile;
  onStateChange?: (state: PageTranslatorState) => void;
  cache: TranslationCache;
  requestFn?: GmRequestFn;
}

export class PageTranslator {
  private readonly options: PageTranslatorOptions;
  private records = new WeakMap<HTMLElement, BlockRecord>();
  private readonly activeControllers = new Set<AbortController>();
  private translationNodes = new Map<HTMLElement, HTMLElement>(); // injected node -> original element
  private io: IntersectionObserver | null = null;
  private mo: MutationObserver | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private observed = new Set<HTMLElement>();
  private queues: Record<'en->zh' | 'zh->en', HTMLElement[]> = { 'en->zh': [], 'zh->en': [] };
  private queuedSet = new Set<HTMLElement>();
  private runningBatches = 0;
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private pageEpoch = 1;
  private lastUrl = typeof location !== 'undefined' ? location.href : '';
  private enabled = false;
  private destroyed = false;
  private cleaning = false;
  private usedChars = 0;
  private budget = DEFAULT_PAGE_CHAR_BUDGET;
  private budgetReached = false;
  private translatedCount = 0;
  private statusText = '整页双语未开启';

  constructor(options: PageTranslatorOptions) {
    this.options = options;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  getState(): PageTranslatorState {
    return {
      enabled: this.enabled,
      translatedCount: this.translatedCount,
      activeCount: this.runningBatches,
      usedChars: this.usedChars,
      budget: this.budget,
      budgetReached: this.budgetReached,
      statusText: this.statusText,
    };
  }

  private emitState(): void {
    this.options.onStateChange?.(this.getState());
  }

  toggle(): void {
    this.setEnabled(!this.enabled);
  }

  setEnabled(on: boolean): void {
    if (this.destroyed || this.enabled === on) return;
    if (!on) {
      this.disableAndClean('整页双语已关闭');
      return;
    }
    this.enabled = true;
    this.pageEpoch++;
    this.lastUrl = location.href;
    this.usedChars = 0;
    this.budget = DEFAULT_PAGE_CHAR_BUDGET;
    this.budgetReached = false;
    this.translatedCount = 0;
    this.statusText = '整页双语已开启，正在扫描可见段落…';
    this.ensureStyle();
    this.setupObservers();
    this.scanAndObserve();
    this.emitState();
  }

  /** Called when budget is exhausted and user clicks "continue". */
  continueBudget(): void {
    if (this.destroyed || !this.enabled) return;
    this.budget += DEFAULT_PAGE_CHAR_BUDGET;
    this.budgetReached = false;
    this.statusText = `已追加预算至 ${this.budget} 字符，继续翻译…`;
    this.scanAndObserve();
    this.schedulePump();
    this.emitState();
  }

  /** Route change entry: turns off bilingual mode and clears everything for the new page. */
  notifyUrlMaybeChanged(): void {
    const next = location.href;
    if (next === this.lastUrl) return;
    this.lastUrl = next;
    this.pageEpoch++;
    if (this.enabled || this.translationNodes.size > 0) {
      this.disableAndClean('已切换页面，自动关闭整页双语');
    } else {
      this.emitState();
    }
  }

  private ensureStyle(): void {
    if (this.styleEl?.isConnected) return;
    this.styleEl = document.createElement('style');
    this.styleEl.setAttribute('data-bt-page-style', '1');
    this.styleEl.textContent = PAGE_TRANSLATION_CSS;
    (document.head ?? document.documentElement).appendChild(this.styleEl);
  }

  private setupObservers(): void {
    this.teardownObservers();
    if (typeof IntersectionObserver === 'function') {
      this.io = new IntersectionObserver(
        (entries) => {
          if (!this.enabled || this.destroyed) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target as HTMLElement;
            this.io?.unobserve(el);
            this.observed.delete(el);
            this.enqueueElement(el);
          }
        },
        { rootMargin: '400px 0px' },
      );
    }
    if (typeof MutationObserver === 'function') {
      this.mo = new MutationObserver((records) => this.onMutations(records));
      const target = document.body ?? document.documentElement;
      if (target) this.mo.observe(target, { childList: true, subtree: true });
    }
  }

  private teardownObservers(): void {
    this.io?.disconnect();
    this.io = null;
    this.mo?.disconnect();
    this.mo = null;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private insertCached(owner: HTMLElement, rec: BlockRecord): void {
    if (rec.suppressed || rec.removals >= MAX_REINSERT_COUNT || !owner.isConnected) return;
    const fresh = insertTranslationElement(owner, rec.translation);
    rec.node = fresh;
    this.translationNodes.set(fresh, owner);
    this.translatedCount++;
  }

  private onMutations(records: MutationRecord[]): void {
    if (!this.enabled || this.destroyed || this.cleaning) return;
    this.notifyUrlMaybeChanged();
    if (!this.enabled) return;

    for (const record of records) {
      for (const node of Array.from(record.removedNodes)) {
        if (!isTranslationNode(node)) continue;
        const owner = this.translationNodes.get(node as HTMLElement);
        if (!owner) continue;
        this.translationNodes.delete(node as HTMLElement);
        const rec = this.records.get(owner);
        if (!rec || rec.node !== node) continue;
        rec.node = null;
        // Track external removal by frameworks; stop re-inserting after >=2 removals.
        rec.removals += 1;
        if (rec.removals >= MAX_REINSERT_COUNT) {
          rec.suppressed = true;
          continue;
        }
        if (owner.isConnected && readOriginalText(owner) === rec.fingerprint) {
          this.insertCached(owner, rec);
        }
      }

      let relevant = false;
      for (const node of Array.from(record.addedNodes)) {
        if (isOwnUiNode(node) || isTranslationNode(node)) continue;
        relevant = true;
        break;
      }
      for (const node of Array.from(record.removedNodes)) {
        if (isOwnUiNode(node) || isTranslationNode(node)) continue;
        relevant = true;
        break;
      }
      if (relevant) this.scheduleRescan();
    }
  }

  private scheduleRescan(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.enabled && !this.destroyed) this.scanAndObserve();
    }, MUTATION_DEBOUNCE_MS);
  }

  scanAndObserve(): void {
    if (!this.enabled || this.destroyed) return;
    const scopes = Array.from(document.querySelectorAll<HTMLElement>('main, article')).filter(
      (el) => !shouldSkipElement(el),
    );
    const roots: ParentNode[] = scopes.length ? scopes : [document];
    const candidateSet = new Set<HTMLElement>();
    for (const root of roots) {
      if (root.nodeType === 1 && shouldSkipElement(root as unknown as HTMLElement)) continue;
      for (const node of Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))) {
        if (!node || (node as Node).nodeType !== 1) continue;
        candidateSet.add(node);
      }
    }

    const valid = Array.from(candidateSet).filter((el) => {
      if (shouldSkipElement(el)) return false;
      const rec = this.records.get(el);
      if (rec?.suppressed) return false;
      const text = readOriginalText(el);
      if (!isTranslatableBlockText(text)) return false;
      if (rec && rec.translation && rec.node?.isConnected && rec.fingerprint === text) return false;
      return true;
    });

    const minimal = valid.filter(
      (el) => !Array.from(el.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).some((inner) => valid.includes(inner)),
    );

    let added = 0;
    for (const el of minimal) {
      const text = readOriginalText(el);
      let rec = this.records.get(el);
      if (rec && rec.fingerprint !== text) {
        if (rec.node) {
          rec.node.remove();
          this.translationNodes.delete(rec.node);
        }
        rec = undefined;
      }
      if (!rec) {
        rec = { fingerprint: text, translation: '', node: null, removals: 0, suppressed: false };
        this.records.set(el, rec);
      }
      if (rec.translation && !rec.node) {
        this.insertCached(el, rec);
        continue;
      }
      if (this.queuedSet.has(el) || rec.node?.isConnected || this.observed.has(el)) continue;
      this.observed.add(el);
      added++;
      if (this.io) this.io.observe(el);
      else this.enqueueElement(el);
    }

    if (added > 0) {
      this.statusText = `正在按需懒翻译可见段落（已译 ${this.translatedCount} 段）`;
      this.emitState();
    }
  }

  private enqueueElement(el: HTMLElement): void {
    if (!this.enabled || this.queuedSet.has(el)) return;
    const rec = this.records.get(el);
    if (rec && (rec.suppressed || rec.removals >= MAX_REINSERT_COUNT)) return;
    const text = readOriginalText(el);
    if (!isTranslatableBlockText(text)) return;
    this.queuedSet.add(el);
    this.queues[detectDirection(text)].push(el);
    this.schedulePump();
  }

  private schedulePump(): void {
    if (this.pumpTimer !== null || this.budgetReached || !this.enabled || this.destroyed) return;
    this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null;
      this.pump();
    }, 0);
  }

  private pump(): void {
    if (!this.enabled || this.destroyed) return;
    while (this.runningBatches < MAX_CONCURRENT_REQUESTS && !this.budgetReached) {
      const batch = this.takeNextBatch();
      if (!batch.length) break;
      this.runningBatches++;
      void this.runBatch(batch).finally(() => {
        this.runningBatches--;
        if (this.enabled && !this.destroyed) this.schedulePump();
        this.emitState();
      });
    }
    if (this.budgetReached || this.queues['en->zh'].length + this.queues['zh->en'].length === 0) {
      this.emitState();
    }
  }

  private takeNextBatch(): QueuedBlock[] {
    for (const dir of ['en->zh', 'zh->en'] as const) {
      const q = this.queues[dir];
      const candidates: QueuedBlock[] = [];
      while (q.length) {
        const el = q.shift()!;
        this.queuedSet.delete(el);
        const text = readOriginalText(el);
        if (!el.isConnected || shouldSkipElement(el) || !isTranslatableBlockText(text)) continue;
        candidates.push({ el, text, dir });
      }
      if (!candidates.length) continue;
      // Pack whole elements per HTTP batch size hints; oversized elements form a solo unit whose
      // chunks are split, translated and atomically reassembled inside runBatch (never split across
      // concurrent runBatch invocations, which could apply partial paragraph text).
      const wholeBatches: QueuedBlock[][] = [];
      let current: QueuedBlock[] = [];
      let currentChars = 0;
      for (const item of candidates) {
        const len = item.text.length;
        if (current.length > 0 && (current.length >= MAX_BATCH_SEGMENTS || currentChars + len > MAX_BATCH_CHARS)) {
          wholeBatches.push(current);
          current = [];
          currentChars = 0;
        }
        current.push(item);
        currentChars += len;
        if (len > MAX_BATCH_CHARS) {
          wholeBatches.push(current);
          current = [];
          currentChars = 0;
        }
      }
      if (current.length) wholeBatches.push(current);
      const first = wholeBatches[0] ?? [];
      const remaining = wholeBatches.slice(1).flat();
      for (let i = remaining.length - 1; i >= 0; i--) {
        q.unshift(remaining[i]!.el);
        this.queuedSet.add(remaining[i]!.el);
      }
      return first;
    }
    return [];
  }

  private cacheKeyFor(profile: TranslationProfile, text: string, dir: 'en->zh' | 'zh->en'): string {
    const { source, target } = directionLangs(dir);
    return buildCacheKey({
      profileId: profile.id,
      type: profile.type,
      endpoint: profile.endpoint,
      model: profile.model,
      systemPrompt: profile.systemPrompt,
      sourceLang: source,
      targetLang: target,
      text,
    });
  }

  private async runBatch(batch: QueuedBlock[]): Promise<void> {
    const epoch = this.pageEpoch;
    const batchChars = batch.reduce((sum, b) => sum + b.text.length, 0);
    if (this.usedChars + batchChars > this.budget) {
      this.requeueFront(batch);
      this.budgetReached = true;
      this.statusText = `已达本页字符预算（${this.budget}），点击悬浮球「继续」追加额度`;
      this.emitState();
      return;
    }

    this.usedChars += batchChars;
    this.statusText = `正在翻译 ${batch.length} 个段落…（已用 ${this.usedChars}/${this.budget} 字符）`;
    this.emitState();

    const profile = this.options.getProfile();
    const dir = batch[0]!.dir;
    const { source, target } = directionLangs(dir);

    const pieceResults = new Map<string, string>();
    const misses: BatchItem[] = [];
    const missKeys = new Map<string, string>();
    const plans: Array<{ el: HTMLElement; fullText: string; pieceIds: string[] }> = [];

    let pieceSeq = 0;
    for (const item of batch) {
      const pieces = splitLongText(item.text, MAX_BATCH_CHARS);
      const pieceIds: string[] = [];
      for (const piece of pieces) {
        const pid = `p${++pieceSeq}`;
        pieceIds.push(pid);
        const key = this.cacheKeyFor(profile, piece, dir);
        const cached = this.options.cache.get(key);
        if (cached !== undefined) pieceResults.set(pid, cached);
        else {
          misses.push({ id: pid, text: piece });
          missKeys.set(pid, key);
        }
      }
      plans.push({ el: item.el, fullText: item.text, pieceIds });
    }

    const controller = new AbortController();
    this.activeControllers.add(controller);

    try {
      if (misses.length) {
        // Every piece is already <= MAX_BATCH_CHARS; packIntoBatches enforces strict <=8 / <=3000 HTTP payloads.
        const missGroups = packIntoBatches(misses, MAX_BATCH_SEGMENTS, MAX_BATCH_CHARS);
        for (const group of missGroups) {
          if (controller.signal.aborted || epoch !== this.pageEpoch) break;
          const batchResult = await translateBatchWithFallback({
            profile,
            items: group,
            sourceLang: source,
            targetLang: target,
            signal: controller.signal,
            requestFn: this.options.requestFn,
            concurrency: 1, // outer runningBatches <= 2 -> global HTTP concurrency <= 2
          });
          for (const [id, translated] of batchResult) pieceResults.set(id, translated);
        }
        for (const [pid, key] of missKeys) {
          const val = pieceResults.get(pid);
          if (val) this.options.cache.set(key, val);
        }
      }

      if (epoch !== this.pageEpoch || !this.enabled || this.destroyed || controller.signal.aborted) return;
      for (const plan of plans) {
        const joined = joinTranslatedChunks(plan.pieceIds.map((pid) => pieceResults.get(pid)), target);
        if (joined) this.applyTranslation(plan.el, plan.fullText, joined);
      }
      if (this.queues['en->zh'].length + this.queues['zh->en'].length === 0) {
        this.statusText = `本页可见段落已翻译（共 ${this.translatedCount} 段，已用 ${this.usedChars}/${this.budget} 字符）`;
      } else {
        this.statusText = `已插入 ${this.translatedCount} 段译文（已用 ${this.usedChars}/${this.budget} 字符）`;
      }
    } catch (err) {
      if (!isAbortError(err) && epoch === this.pageEpoch) {
        this.statusText = `本批翻译失败：${err instanceof Error ? err.message : String(err)}`;
      }
    } finally {
      this.activeControllers.delete(controller);
      if (epoch === this.pageEpoch && !controller.signal.aborted) {
        const remaining = this.queues['en->zh'].length + this.queues['zh->en'].length;
        if (remaining > 0 && this.usedChars >= this.budget) {
          this.budgetReached = true;
          this.statusText = `已达本页字符预算（${this.budget}），点击悬浮球「继续」追加额度`;
        }
      }
      this.emitState();
    }
  }

  private requeueFront(batch: QueuedBlock[]): void {
    for (let i = batch.length - 1; i >= 0; i--) {
      const item = batch[i]!;
      if (this.queuedSet.has(item.el)) continue;
      this.queuedSet.add(item.el);
      this.queues[item.dir].unshift(item.el);
    }
  }

  private applyTranslation(el: HTMLElement, sourceText: string, translation: string): void {
    if (!el.isConnected || this.cleaning || !this.enabled) return;
    if (readOriginalText(el) !== sourceText) return;
    if (shouldSkipElement(el)) return;
    const existing = this.records.get(el);
    const rec: BlockRecord = existing ?? {
      fingerprint: sourceText,
      translation: '',
      node: null,
      removals: 0,
      suppressed: false,
    };
    if (rec.suppressed || rec.removals >= MAX_REINSERT_COUNT) return;
    if (rec.node?.isConnected) return;
    rec.translation = translation;
    const node = insertTranslationElement(el, translation);
    rec.node = node;
    this.translationNodes.set(node, el);
    this.records.set(el, rec);
    this.translatedCount++;
  }

  private disableAndClean(message: string): void {
    this.enabled = false;
    this.pageEpoch++;
    this.cleaning = true;
    try {
      this.teardownObservers();
      for (const controller of this.activeControllers) controller.abort();
      this.activeControllers.clear();
      if (this.pumpTimer !== null) {
        clearTimeout(this.pumpTimer);
        this.pumpTimer = null;
      }
      this.observed.clear();
      this.queues = { 'en->zh': [], 'zh->en': [] };
      this.queuedSet.clear();
      for (const node of Array.from(this.translationNodes.keys())) node.remove();
      this.translationNodes.clear();
      for (const node of Array.from(document.querySelectorAll('[data-bt-translation="1"]'))) node.remove();
      this.styleEl?.remove();
      this.styleEl = null;
    } finally {
      this.cleaning = false;
    }
    this.records = new WeakMap();
    // runningBatches is decremented by in-flight promises' own finally handlers.
    this.usedChars = 0;
    this.budget = DEFAULT_PAGE_CHAR_BUDGET;
    this.budgetReached = false;
    this.translatedCount = 0;
    this.statusText = message;
    this.emitState();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.disableAndClean('已销毁');
    this.destroyed = true;
  }
}
