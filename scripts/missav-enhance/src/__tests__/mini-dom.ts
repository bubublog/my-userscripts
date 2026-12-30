// Minimal deterministic DOM + MutationObserver + rAF + GM environment for Node tests (no external deps).

type MutationRecordLike = {
  type: 'childList' | 'attributes';
  target: MiniNode;
  addedNodes: MiniNode[];
  removedNodes: MiniNode[];
  attributeName?: string | null;
};

interface ObserveEntry { target: MiniNode; options: { childList?: boolean; subtree?: boolean; attributes?: boolean; attributeFilter?: string[] } }

export interface MiniMetrics {
  fullPageScans: number; // document.querySelectorAll calls
  fullPageLinkScans: number; // document.querySelectorAll('a[href]') calls
  elementLinkQueries: number; // element.querySelectorAll('a[href]') calls
  anchorsEnumerated: number; // total anchors returned by querySelectorAll('a[href]')
  rafScheduled: number;
  rafCancelled: number;
  observerCallbacks: number;
}

class MiniClassList {
  private items = new Set<string>();
  private readonly sync: (value: string) => void;
  constructor(sync: (value: string) => void) { this.sync = sync; }
  private fromString(value: string): void { this.items = new Set(value.split(/\s+/).filter(Boolean)); }
  setFromAttribute(value: string): void { this.fromString(value); }
  private emit(): void { this.sync(Array.from(this.items).join(' ')); }
  add(...tokens: string[]): void { for (const t of tokens) if (t) this.items.add(t); this.emit(); }
  remove(...tokens: string[]): void { for (const t of tokens) this.items.delete(t); this.emit(); }
  contains(token: string): boolean { return this.items.has(token); }
  toggle(token: string, force?: boolean): boolean {
    const next = force === undefined ? !this.items.has(token) : Boolean(force);
    if (next) this.items.add(token); else this.items.delete(token);
    this.emit();
    return next;
  }
  toString(): string { return Array.from(this.items).join(' '); }
}

export type MiniNode = MiniElement | MiniText;

export class MiniText {
  readonly nodeType = 3;
  parentNode: MiniElement | MiniDocument | null = null;
  textContent: string;
  readonly ownerDocument: MiniDocument;
  constructor(textContent: string, ownerDocument: MiniDocument) { this.textContent = textContent; this.ownerDocument = ownerDocument; }
  get isConnected(): boolean {
    let cur: MiniNode | MiniDocument | null = this;
    while (cur) { if (cur.nodeType === 9) return true; cur = cur.parentNode; }
    return false;
  }
  remove(): void {
    if (this.parentNode instanceof MiniElement) this.parentNode.removeChild(this);
  }
}

export function matchesSimpleSelector(el: MiniElement, selector: string): boolean {
  return selector.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
    const m = /^([a-zA-Z0-9_-]+|\*)?((?:\.[a-zA-Z0-9_-]+|\[[^\]]+\])*)$/.exec(part);
    if (!m) return false;
    if (m[1] && m[1] !== '*' && el.tagName !== m[1].toUpperCase()) return false;
    const rest = m[2] ?? '';
    for (const t of rest.match(/\.[a-zA-Z0-9_-]+|\[[^\]]+\]/g) ?? []) {
      if (t.startsWith('.')) { if (!el.classList.contains(t.slice(1))) return false; continue; }
      const inner = t.slice(1, -1);
      const eq = /^([^*=]+)\*="([^"]*)"$/.exec(inner);
      if (eq) { if (!(el.getAttribute(eq[1]) ?? '').includes(eq[2])) return false; continue; }
      if (el.getAttribute(inner) === null) return false;
    }
    return true;
  });
}

export class MiniElement extends EventTarget {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly nodeName: string;
  readonly childNodes: MiniNode[] = [];
  parentNode: MiniElement | MiniDocument | null = null;
  readonly style: Record<string, string> = {};
  readonly classList: MiniClassList;
  private attrs = new Map<string, string>();
  private ownText = '';
  readonly ownerDocument: MiniDocument;

  constructor(tag: string, ownerDocument: MiniDocument) {
    super();
    this.ownerDocument = ownerDocument;
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.classList = new MiniClassList((value) => { this.attrs.set('class', value); });
  }

  get children(): MiniElement[] { return this.childNodes.filter((n): n is MiniElement => n.nodeType === 1); }
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastElementChild(): MiniElement | null { return this.children[this.children.length - 1] ?? null; }
  get isConnected(): boolean {
    let cur: MiniNode | MiniDocument | null = this;
    while (cur) { if (cur.nodeType === 9) return true; cur = cur.parentNode; }
    return false;
  }
  get textContent(): string { return this.ownText + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(value: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    this.ownText = String(value);
  }
  get className(): string { return this.attrs.get('class') ?? ''; }
  set className(value: string) { this.attrs.set('class', String(value)); this.classList.setFromAttribute(String(value)); }
  get href(): string { return this.getAttribute('href') ?? ''; }
  set href(value: string) { this.setAttribute('href', value); }

  getAttribute(name: string): string | null { return this.attrs.has(name) ? this.attrs.get(name)! : null; }
  setAttribute(name: string, value: unknown): void {
    const str = String(value);
    this.attrs.set(name, str);
    if (name === 'class') this.classList.setFromAttribute(str);
    if (name === 'href') this.ownerDocument.env.enqueueMutation({ type: 'attributes', target: this, addedNodes: [], removedNodes: [], attributeName: 'href' });
  }
  removeAttribute(name: string): void { this.attrs.delete(name); }

  appendChild<T extends MiniNode>(child: T): T {
    if (child.parentNode instanceof MiniElement) child.parentNode.removeChild(child);
    else if (child.parentNode) child.parentNode = null;
    child.parentNode = this;
    this.childNodes.push(child);
    this.ownerDocument.env.enqueueMutation({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
    return child;
  }
  append(...nodes: Array<MiniNode | string>): void {
    for (const n of nodes) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n);
  }
  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx === -1) return child;
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    this.ownerDocument.env.enqueueMutation({ type: 'childList', target: this, removedNodes: [child], addedNodes: [] });
    return child;
  }
  remove(): void { if (this.parentNode instanceof MiniElement) this.parentNode.removeChild(this); }

  contains(other: MiniNode | MiniDocument | null): boolean {
    let cur: MiniNode | MiniDocument | null = other;
    while (cur) { if (cur === this) return true; cur = cur.parentNode; }
    return false;
  }
  matches(selector: string): boolean { return matchesSimpleSelector(this, selector); }
  closest(selector: string): MiniElement | null {
    let cur: MiniElement | MiniDocument | null = this;
    while (cur && cur.nodeType === 1) {
      const el = cur as MiniElement;
      if (el.matches(selector)) return el;
      cur = el.parentNode;
    }
    return null;
  }
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const visit = (node: MiniElement): void => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        const el = child as MiniElement;
        if (el.matches(selector)) out.push(el);
        visit(el);
      }
    };
    visit(this);
    this.ownerDocument.env.recordElementQuery(selector, out.length);
    return out;
  }
  querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
}

export class MiniDocument extends EventTarget {
  readonly nodeType = 9;
  readonly parentNode = null;
  readonly documentElement: MiniElement;
  readonly head: MiniElement;
  readonly body: MiniElement;
  readyState = 'complete';
  hidden = false;
  title = '';
  env: MiniEnv;
  constructor(env: MiniEnv) {
    super();
    this.env = env;
    this.documentElement = new MiniElement('html', this);
    this.documentElement.parentNode = this;
    this.head = new MiniElement('head', this);
    this.body = new MiniElement('body', this);
    this.head.parentNode = this.documentElement;
    this.body.parentNode = this.documentElement;
    this.documentElement.childNodes.push(this.head, this.body);
  }
  get visibilityState(): string { return this.hidden ? 'hidden' : 'visible'; }
  get isConnected(): boolean { return true; }
  createElement(tag: string): MiniElement { return new MiniElement(tag, this); }
  createTextNode(text: string): MiniText { return new MiniText(text, this); }
  contains(node: MiniNode | MiniDocument | null): boolean { return node === this || this.documentElement.contains(node); }
  querySelectorAll(selector: string): MiniElement[] {
    this.env.metrics.fullPageScans++;
    const all = this.documentElement.querySelectorAll(selector);
    const out = this.documentElement.matches(selector) ? [this.documentElement, ...all] : all;
    if (selector === 'a[href]') this.env.metrics.fullPageLinkScans++;
    return out;
  }
  querySelector(selector: string): MiniElement | null { return this.querySelectorAll(selector)[0] ?? null; }
}

class MiniMutationObserver {
  private entries: ObserveEntry[] = [];
  private records: MutationRecordLike[] = [];
  private scheduled = false;
  private readonly cb: (records: MutationRecordLike[], observer: unknown) => void;
  private readonly env: MiniEnv;
  constructor(cb: (records: MutationRecordLike[], observer: unknown) => void, env: MiniEnv) {
    this.cb = cb;
    this.env = env;
    env.observers.add(this);
  }
  observe(target: MiniNode, options: ObserveEntry['options']): void { this.entries.push({ target, options }); }
  disconnect(): void { this.entries = []; this.records = []; }
  get isActive(): boolean { return this.entries.length > 0; }
  deliverIfNeeded(): void {
    if (!this.entries.length || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.entries.length) { this.records = []; return; }
      const batch = this.records.splice(0);
      if (!batch.length) return;
      this.env.metrics.observerCallbacks++;
      this.cb(batch, this);
    });
  }
  enqueue(record: MutationRecordLike): void {
    if (!this.entries.length) return;
    for (const entry of this.entries) {
      const inside = entry.target === record.target || (entry.options.subtree && (entry.target instanceof MiniElement ? entry.target.contains(record.target) : false));
      if (!inside) continue;
      if (record.type === 'childList' && !entry.options.childList) continue;
      if (record.type === 'attributes') {
        if (!entry.options.attributes && !entry.options.attributeFilter) continue;
        if (entry.options.attributeFilter && record.attributeName && !entry.options.attributeFilter.includes(record.attributeName)) continue;
      }
      this.records.push(record);
      this.deliverIfNeeded();
      return;
    }
  }
}

export interface MiniEnv {
  window: EventTarget & Record<string, any>;
  document: MiniDocument;
  gmStore: Record<string, unknown>;
  gmReads: Record<string, number>;
  gmTotalReads: number;
  gmWrites: number;
  observers: Set<MiniMutationObserver>;
  metrics: MiniMetrics;
  readonly pendingRafCount: number;
  readonly pendingTimerCount: number;
  readonly activeObserverCount: number;
  enqueueMutation(record: MutationRecordLike): void;
  recordElementQuery(selector: string, count: number): void;
  flushAnimationFrame(): void;
  flushAllFrames(): Promise<void>;
  runAllTimers(): void;
  resetCounters(): void;
  snapshotMetrics(): { gmReads: number; fullPageScans: number; fullPageLinkScans: number; anchorsEnumerated: number; observerCallbacks: number; rafScheduled: number };
  restore(): void;
}

export function createMiniEnv(options: { pathname?: string; seed?: Record<string, unknown> } = {}): MiniEnv {
  const pathname = options.pathname ?? '/new';
  const gmStore: Record<string, unknown> = structuredClone(options.seed ?? {});
  const metrics: MiniMetrics = { fullPageScans: 0, fullPageLinkScans: 0, elementLinkQueries: 0, anchorsEnumerated: 0, rafScheduled: 0, rafCancelled: 0, observerCallbacks: 0 };
  const observers = new Set<MiniMutationObserver>();
  const gmReads: Record<string, number> = {};
  const counters = { gmTotalReads: 0, gmWrites: 0 };

  const document = new MiniDocument(null as unknown as MiniEnv);
  const win = new EventTarget() as EventTarget & Record<string, any>;

  const rafMap = new Map<number, (ts: number) => void>();
  let nextRafId = 1;
  const timers = new Map<number, () => void>();
  let nextTimerId = 1000;

  const applyUrl = (url?: string | URL | null): void => {
    if (url === undefined || url === null) return;
    const u = new URL(String(url), win.location.href);
    win.location.href = u.href;
    win.location.pathname = u.pathname;
    win.location.origin = u.origin;
    win.location.search = u.search;
  };

  win.location = { href: `https://missav.ws${pathname}`, pathname, origin: 'https://missav.ws', protocol: 'https:', host: 'missav.ws' };
  win.history = {
    pushState(_d: unknown, _u: string, url?: string | URL | null) { applyUrl(url); },
    replaceState(_d: unknown, _u: string, url?: string | URL | null) { applyUrl(url); },
  };
  win.getComputedStyle = (el: MiniElement) => ({ position: el.style.position || 'static' });
  win.requestAnimationFrame = (cb: (ts: number) => void): number => {
    const id = nextRafId++;
    rafMap.set(id, cb);
    metrics.rafScheduled++;
    return id;
  };
  win.cancelAnimationFrame = (id: number): void => { if (rafMap.delete(id)) metrics.rafCancelled++; };
  win.setTimeout = (cb: () => void, _ms?: number): number => { const id = nextTimerId++; timers.set(id, cb); return id; };
  win.clearTimeout = (id: number): void => { timers.delete(id); };

  class BoundMutationObserver {
    private readonly inner: MiniMutationObserver;
    constructor(cb: (records: MutationRecordLike[], observer: unknown) => void) { this.inner = new MiniMutationObserver(cb, env); }
    observe(target: MiniNode, opts: ObserveEntry['options']): void { this.inner.observe(target, opts); }
    disconnect(): void { this.inner.disconnect(); }
  }

  const env: MiniEnv = {
    window: win,
    document,
    gmStore,
    gmReads,
    get gmTotalReads() { return counters.gmTotalReads; },
    get gmWrites() { return counters.gmWrites; },
    observers,
    metrics,
    get pendingRafCount() { return rafMap.size; },
    get pendingTimerCount() { return timers.size; },
    get activeObserverCount() { let n = 0; for (const o of observers) if (o.isActive) n++; return n; },
    enqueueMutation(record) {
      for (const obs of observers) {
        // Route to private handler through public helper
        (obs as unknown as { enqueue(r: MutationRecordLike): void }).enqueue(record);
      }
    },
    recordElementQuery(selector, count) {
      if (selector === 'a[href]') { metrics.elementLinkQueries++; metrics.anchorsEnumerated += count; }
    },
    flushAnimationFrame() {
      const batch = Array.from(rafMap.entries());
      rafMap.clear();
      for (const [, cb] of batch) cb(16);
    },
    async flushAllFrames() {
      for (let i = 0; i < 25 && (rafMap.size > 0); i++) {
        env.flushAnimationFrame();
        await Promise.resolve();
      }
    },
    runAllTimers() {
      const batch = Array.from(timers.entries());
      timers.clear();
      for (const [, cb] of batch) cb();
    },
    resetCounters() {
      for (const k of Object.keys(gmReads)) delete gmReads[k];
      counters.gmTotalReads = 0;
      counters.gmWrites = 0;
      metrics.fullPageScans = 0;
      metrics.fullPageLinkScans = 0;
      metrics.elementLinkQueries = 0;
      metrics.anchorsEnumerated = 0;
      metrics.rafScheduled = 0;
      metrics.rafCancelled = 0;
      metrics.observerCallbacks = 0;
    },
    snapshotMetrics() {
      return {
        gmReads: counters.gmTotalReads,
        fullPageScans: metrics.fullPageScans,
        fullPageLinkScans: metrics.fullPageLinkScans,
        anchorsEnumerated: metrics.anchorsEnumerated,
        observerCallbacks: metrics.observerCallbacks,
        rafScheduled: metrics.rafScheduled,
      };
    },
    restore() {
      for (const o of observers) o.disconnect();
      for (const [k, desc] of Object.entries(prevDescriptors)) {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete (globalThis as Record<string, unknown>)[k];
      }
    },
  };
  (document as unknown as { env: MiniEnv }).env = env;

  const keys = ['window', 'document', 'MutationObserver', 'HTMLElement', 'Element', 'GM_getValue', 'GM_setValue'] as const;
  const prevDescriptors: Record<string, PropertyDescriptor | undefined> = {};
  for (const k of keys) prevDescriptors[k] = Object.getOwnPropertyDescriptor(globalThis, k);

  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: document });
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, writable: true, value: BoundMutationObserver });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: MiniElement });
  Object.defineProperty(globalThis, 'Element', { configurable: true, writable: true, value: MiniElement });
  Object.defineProperty(globalThis, 'GM_getValue', {
    configurable: true, writable: true,
    value: (key: string, fallback?: unknown) => {
      counters.gmTotalReads++;
      gmReads[key] = (gmReads[key] ?? 0) + 1;
      const v = gmStore[key];
      return v === undefined || v === null ? fallback : structuredClone(v);
    },
  });
  Object.defineProperty(globalThis, 'GM_setValue', {
    configurable: true, writable: true,
    value: (key: string, value: unknown) => { counters.gmWrites++; gmStore[key] = value === undefined ? undefined : structuredClone(value); },
  });

  return env;
}

export function makeCard(doc: MiniDocument, slug: string, opts: { withTitleLink?: boolean; wrapInThumbnail?: boolean } = {}): { target: MiniElement; anchor: MiniElement; wrapper: MiniElement } {
  const wrap = doc.createElement('div');
  wrap.className = 'card-item';
  const host = opts.wrapInThumbnail === false ? null : doc.createElement('div');
  if (host) host.className = 'thumbnail';
  const anchor = doc.createElement('a');
  anchor.setAttribute('href', `/${slug}`);
  anchor.textContent = `Title ${slug}`;
  (host ?? wrap).appendChild(anchor);
  if (host && opts.withTitleLink !== false) {
    const titleA = doc.createElement('a');
    titleA.setAttribute('href', `/${slug}`);
    titleA.textContent = `Title ${slug}`;
    host.appendChild(titleA);
  }
  wrap.appendChild(host ?? anchor);
  return { target: host ?? anchor, anchor, wrapper: wrap };
}
