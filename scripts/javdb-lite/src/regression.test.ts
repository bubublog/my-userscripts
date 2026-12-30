import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildSync } from 'esbuild';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { loadAdvancedSearch, loadAllComments, loadFc2Catalog, loadFc2Detail, loadMagnets } from './features.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { classifyAccess, getText } from './net.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { parsePagination } from './parse.ts';

/* -------------------------------------------------------------------------- */
/* Minimal DOM with selector matching for node --test (no extra dependencies)   */
/* -------------------------------------------------------------------------- */

type Listener = (event: Record<string, unknown>) => void;

class FakeEventTarget {
  listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, fn: Listener, options?: boolean | { once?: boolean; signal?: AbortSignal }): void {
    const once = typeof options === 'object' && Boolean(options.once);
    const signal = typeof options === 'object' ? options.signal : undefined;
    if (signal?.aborted) return;
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    const wrapped: Listener = once
      ? (ev) => { set.delete(wrapped); fn(ev); }
      : fn;
    set.add(wrapped);
    signal?.addEventListener('abort', () => set.delete(wrapped), { once: true });
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event: { type: string; [key: string]: unknown }): boolean {
    const ev = { persisted: false, ...event } as Record<string, unknown>;
    for (const fn of [...(this.listeners.get(event.type) ?? [])]) fn(ev);
    return true;
  }

  emit(type: string, extra: Record<string, unknown> = {}): void {
    this.dispatchEvent({ type, ...extra });
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

interface FakeNode {
  nodeType: number;
  textContent: string;
  parentNode: FakeElement | null;
}

function splitTopLevel(input: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    else if (depth === 0 && ch === sep && (sep !== ' ' || input[i - 1] !== ' ')) {
      const part = input.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function matchCompound(el: FakeElement, compound: string, scope: FakeElement | null): boolean {
  let i = 0;
  const tagMatch = /^[a-zA-Z][\w-]*|^\*/.exec(compound);
  if (tagMatch) {
    if (tagMatch[0] !== '*' && el.tagName !== tagMatch[0].toUpperCase()) return false;
    i = tagMatch[0].length;
  }
  while (i < compound.length) {
    const rest = compound.slice(i);
    if (rest.startsWith(':scope')) {
      if (el !== scope) return false;
      i += 6;
      continue;
    }
    if (rest[0] === '#') {
      const m = /^#([\w-]+)/.exec(rest)!;
      if (el.id !== m[1]) return false;
      i += m[0].length;
      continue;
    }
    if (rest[0] === '.') {
      const m = /^\.([\w-]+)/.exec(rest)!;
      if (!el.classList.contains(m[1])) return false;
      i += m[0].length;
      continue;
    }
    if (rest[0] === '[') {
      const end = rest.indexOf(']');
      const inner = rest.slice(1, end).trim();
      const attrMatch = /^([\w-]+)\s*(?:(\^=|\~=|=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/.exec(inner);
      if (!attrMatch) return false;
      const actual = el.getAttribute(attrMatch[1]);
      if (actual === null) return false;
      const expected = attrMatch[3] ?? attrMatch[4] ?? attrMatch[5] ?? '';
      if (attrMatch[2] === '^=' && !actual.startsWith(expected)) return false;
      if (attrMatch[2] === '~=' && !actual.split(/\s+/).includes(expected)) return false;
      if (attrMatch[2] === '=' && actual !== expected) return false;
      i += end + 1;
      continue;
    }
    if (rest.startsWith(':has(') || rest.startsWith(':not(')) {
      const isHas = rest.startsWith(':has(');
      let depth = 0;
      let end = -1;
      for (let k = 4; k < rest.length; k++) {
        if (rest[k] === '(') depth++;
        else if (rest[k] === ')') { if (depth === 0) { end = k; break; } depth--; }
      }
      const inner = rest.slice(5, end);
      const found = el.querySelector(inner) !== null;
      if (isHas && !found) return false;
      if (!isHas && found) return false;
      i += end + 1;
      continue;
    }
    throw new Error(`Unsupported selector fragment: ${compound}`);
  }
  return true;
}

function parseSelectorParts(selector: string): Array<{ part: string; combinator: ' ' | '>' }> {
  const normalized = selector.replace(/\s*>\s*/g, ' > ').replace(/\s+/g, ' ').trim();
  const tokens: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of normalized) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth--;
    if (depth === 0 && (ch === ' ' || ch === '>')) {
      if (cur) { tokens.push(cur); cur = ''; }
      if (ch === '>') tokens.push('>');
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  const parts: Array<{ part: string; combinator: ' ' | '>' }> = [];
  let combinator: ' ' | '>' = ' ';
  for (const token of tokens) {
    if (token === '>') { combinator = '>'; continue; }
    parts.push({ part: token, combinator: parts.length === 0 ? ' ' : combinator });
    combinator = ' ';
  }
  return parts;
}

function matchesSelector(el: FakeElement, selector: string, scope: FakeElement | null = el): boolean {
  return splitTopLevel(selector, ',').some((branch) => {
    const parts = parseSelectorParts(branch);
    const matchAt = (node: FakeElement | null, index: number): boolean => {
      if (!node || node.nodeType !== 1) return false;
      if (!matchCompound(node, parts[index].part, scope)) return false;
      if (index === 0) return true;
      if (parts[index].combinator === '>') return matchAt(node.parentNode, index - 1);
      let ancestor = node.parentNode;
      while (ancestor && ancestor !== scope?.parentNode) {
        if (matchAt(ancestor, index - 1)) return true;
        ancestor = ancestor.parentNode;
      }
      return false;
    };
    return matchAt(el, parts.length - 1);
  });
}

class FakeElement extends FakeEventTarget implements FakeNode {
  nodeType = 1;
  tagName: string;
  childNodes: FakeNode[] = [];
  parentNode: FakeElement | null = null;
  attrs: Record<string, string> = {};
  dataset: Record<string, string>;
  style: Record<string, string> = {};
  _text = '';
  className = '';
  id = '';
  value = '';
  type = '';
  checked = false;
  hidden = false;
  href = '';
  placeholder = '';
  title = '';

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
    const attrsRef = this.attrs;
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (target, prop) => {
        if (typeof prop !== 'string') return Reflect.get(target, prop);
        return Reflect.get(target, prop) ?? attrsRef[`data-${prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`];
      },
      set: (target, prop, value) => {
        if (typeof prop === 'string') {
          attrsRef[`data-${prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`] = String(value);
        }
        return Reflect.set(target, prop, value);
      },
      deleteProperty: (target, prop) => {
        if (typeof prop === 'string') delete attrsRef[`data-${prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`];
        return Reflect.deleteProperty(target, prop);
      },
    });
  }

  get parentElement(): FakeElement | null {
    return this.parentNode;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => n.nodeType === 1);
  }

  get textContent(): string {
    return this._text + this.childNodes.map((n) => n.textContent).join('');
  }

  set textContent(value: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this._text = String(value ?? '');
  }

  get classList(): { contains: (c: string) => boolean } {
    return { contains: (c: string) => this.className.split(/\s+/).includes(c) };
  }

  setAttribute(name: string, value: string): void {
    const str = String(value);
    this.attrs[name] = str;
    if (name === 'class') this.className = str;
    if (name === 'id') this.id = str;
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  getAttribute(name: string): string | null {
    if (name === 'class') return this.className || null;
    if (name === 'id') return this.id || null;
    return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this as FakeElement;
    this.childNodes.push(child);
    return child;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const node of nodes) this.appendChild(typeof node === 'string' ? new FakeText(node) : node);
  }

  removeChild<T extends FakeNode>(child: T): T {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  replaceChildren(...nodes: Array<FakeNode | string>): void {
    for (const child of [...this.childNodes]) this.removeChild(child);
    this._text = '';
    this.append(...nodes);
  }

  contains(node: unknown): boolean {
    let cur = (node as FakeNode | null)?.parentNode ?? null;
    if (node === this) return true;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  cloneNode(deep = false): FakeElement {
    const copy = new FakeElement(this.tagName);
    copy.className = this.className;
    copy.attrs = { ...this.attrs };
    copy._text = this._text;
    copy.dataset = { ...this.dataset };
    if (deep) for (const child of this.childNodes) copy.appendChild(child.nodeType === 1 ? (child as FakeElement).cloneNode(true) : new FakeText(child.textContent));
    return copy;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (matchesSelector(child, selector, this)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeText implements FakeNode {
  nodeType = 3;
  textContent: string;
  parentNode: FakeElement | null = null;
  constructor(text: string) { this.textContent = text; }
}

class FakeDocument extends FakeEventTarget {
  nodeType = 9;
  readyState = 'complete';
  documentElement = new FakeElement('html');
  head = new FakeElement('head');
  body = new FakeElement('body');
  constructor() {
    super();
    this.documentElement.append(this.head, this.body);
  }
  createElement(tag: string): FakeElement { return new FakeElement(tag); }
  createTextNode(text: string): FakeText { return new FakeText(text); }
  querySelectorAll(selector: string): FakeElement[] {
    const all = this.documentElement.querySelectorAll(selector);
    if (matchesSelector(this.documentElement, selector, this.documentElement)) all.unshift(this.documentElement);
    return all;
  }
  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  getElementById(id: string): FakeElement | null { return this.querySelector(`#${id}`); }
}

function h(tag: string, attrs: Record<string, string> = {}, ...children: Array<FakeNode | string>): FakeElement {
  const node = new FakeElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
    if (key === 'class') node.className = value;
  }
  node.append(...children);
  return node;
}

function walkElements(root: FakeElement): FakeElement[] {
  return [root, ...root.children.flatMap(walkElements)];
}

function findSection(rootLike: unknown, feature: string): FakeElement {
  const found = walkElements(rootLike as FakeElement).find((n) => n.dataset.section === feature);
  assert.ok(found, `section not found: ${feature}`);
  return found;
}

function buttonByText(root: FakeElement, text: string): FakeElement {
  const btn = walkElements(root).find((n) => n.tagName === 'BUTTON' && n.textContent === text);
  assert.ok(btn, `button not found: ${text}`);
  return btn;
}

function inputByPlaceholder(root: FakeElement, placeholder: string): FakeElement {
  const input = walkElements(root).find((n) => n.tagName === 'INPUT' && n.placeholder === placeholder);
  assert.ok(input, `input not found: ${placeholder}`);
  return input;
}

const tick = async (): Promise<void> => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/* -------------------------------------------------------------------------- */
/* Global mocks and bundles                                                     */
/* -------------------------------------------------------------------------- */

const originalGlobals = {
  location: globalThis.location,
  window: globalThis.window,
  document: globalThis.document,
  navigator: globalThis.navigator,
  fetch: globalThis.fetch,
  DOMParser: (globalThis as Record<string, unknown>).DOMParser,
  GM_xmlhttpRequest: (globalThis as Record<string, unknown>).GM_xmlhttpRequest,
  GM_setClipboard: (globalThis as Record<string, unknown>).GM_setClipboard,
  GM_registerMenuCommand: (globalThis as Record<string, unknown>).GM_registerMenuCommand,
};

const htmlDocs = new Map<string, Document>();
const FakeDOMParser = class {
  parseFromString(text: string): Document {
    const doc = htmlDocs.get(text);
    if (!doc) throw new Error(`No fake Document registered for HTML marker: ${text}`);
    return doc;
  }
};
(globalThis as Record<string, unknown>).DOMParser = FakeDOMParser;

function restoreGlobals(): void {
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (key === 'DOMParser') continue;
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
    else Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  (globalThis as Record<string, unknown>).DOMParser = FakeDOMParser;
}

interface FetchCall {
  url: string;
  signal?: AbortSignal;
}

function mockJavDbFetch(handler: (url: URL, signal?: AbortSignal) => { status?: number; marker: string; doc: FakeDocument; finalUrl?: string } | Promise<{ status?: number; marker: string; doc: FakeDocument; finalUrl?: string }>, externalHandler?: (url: URL, signal?: AbortSignal) => { marker: string; doc: FakeDocument }) {
  const calls: FetchCall[] = [];
  const gmUrls: string[] = [];
  (globalThis as Record<string, unknown>).fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url: url.href, signal: init?.signal ?? undefined });
    const result = await handler(url, init?.signal ?? undefined);
    htmlDocs.set(result.marker, result.doc as unknown as Document);
    return {
      status: result.status ?? 200,
      url: result.finalUrl ?? url.href,
      text: async () => result.marker,
    };
  };
  (globalThis as Record<string, unknown>).GM_xmlhttpRequest = (details: { url: string; onload?: (r: { status: number; responseText: string; finalUrl: string }) => void; onerror?: (r: { status?: number }) => void }) => {
    gmUrls.push(details.url);
    const url = new URL(details.url);
    const result = externalHandler?.(url) ?? { marker: `gm:${details.url}`, doc: new FakeDocument() };
    htmlDocs.set(result.marker, result.doc as unknown as Document);
    queueMicrotask(() => details.onload?.({ status: 200, responseText: result.marker, finalUrl: details.url }));
    return { abort: () => details.onerror?.({ status: 0 }) };
  };
  return { calls, gmUrls };
}

function reviewDoc(page: number, hasNext: boolean, count = 2): FakeDocument {
  const doc = new FakeDocument();
  const list = h('dl', { class: 'review-items' });
  for (let i = 0; i < count; i++) {
    const dt = h('dt', { class: 'review-item', id: `r-${page}-${i}` },
      h('div', { class: 'review-title' }, h('span', { class: 'time' }, `2026-01-${String(page).padStart(2, '0')}`)),
      h('div', { class: 'content' }, `第${page}页评论${i}`));
    list.appendChild(dt);
  }
  doc.body.appendChild(list);
  if (hasNext) {
    const nav = h('nav', { class: 'pagination' });
    nav.appendChild(h('a', { class: 'pagination-next', 'rel': 'next', href: `/v/M1/reviews/lastest?page=${page + 1}` }, '下一页'));
    nav.appendChild(h('a', { class: 'pagination-link' }, String(page)));
    nav.appendChild(h('a', { class: 'pagination-link' }, String(page + 1)));
    doc.body.appendChild(nav);
  }
  return doc;
}

function relatedDoc(): FakeDocument {
  const doc = new FakeDocument();
  doc.body.append(
    h('a', { href: '/lists/a1' }, h('strong', {}, 'Alpha 清单')),
    h('a', { href: '/lists/b2' }, h('strong', {}, 'Beta 清单')),
  );
  return doc;
}

function magnetDoc(titles: string[], nextPage?: number): FakeDocument {
  const doc = new FakeDocument();
  const root = h('div', { id: 'magnets-content' });
  titles.forEach((title, index) => {
    const hex = (index + 1).toString(16).padStart(40, 'a').slice(0, 40);
    root.appendChild(h('div', { class: 'item', 'data-type': 'magnet', 'data-size': '2048' },
      h('div', { class: 'magnet-name' }, h('a', { href: `magnet:?xt=urn:btih:${hex}` })),
      h('div', { class: 'name' }, title),
      h('div', { class: 'date' }, h('span', { class: 'time' }, '2026-01-01'))));
  });
  doc.body.appendChild(root);
  return doc;
}

function torrentDoc(count: number, nextHref?: string, pageLinks: number[] = [], titleToken = 'CODE'): FakeDocument {
  const doc = new FakeDocument();
  const table = h('table', { class: 'torrent-list' });
  const tbody = h('tbody');
  for (let i = 0; i < count; i++) {
    const hex = (i + 1).toString(16).padStart(40, 'b').slice(0, 40);
    tbody.appendChild(h('tr', {},
      h('td', {}, h('a', { href: '/view/1' }, `${titleToken}-${i} 标题`)),
      h('td', {}, h('a', { href: `magnet:?xt=urn:btih:${hex}` }, '磁链')),
      h('td', {}, '2 GB'), h('td', {}, '2026-01-01'), h('td', {}, '10')));
  }
  table.appendChild(tbody);
  doc.body.appendChild(table);
  const nav = h('nav', { class: 'pagination' });
  for (const p of pageLinks) nav.appendChild(h('a', { href: `/?q=CODE&p=${p}` }, String(p)));
  if (nextHref) nav.appendChild(h('a', { rel: 'next', class: 'pagination-next', href: nextHref }, '下一页'));
  doc.body.appendChild(nav);
  return doc;
}

function createPageDom(initialHref = 'https://javdb.com/v/M1') {
  const windowObj = new FakeEventTarget() as FakeEventTarget & Record<string, unknown>;
  const documentObj = new FakeDocument();
  const timers = new Set<number>();
  const longTimers = new Set<number>();
  const trackedSetTimeout = (fn: (...args: unknown[]) => void, ms = 0, ...args: unknown[]): number => {
    let id: number;
    const handle = setTimeout((...cbArgs: unknown[]) => {
      timers.delete(id);
      longTimers.delete(id);
      fn(...cbArgs);
    }, ms, ...args);
    id = Number(handle);
    timers.add(id);
    if (ms >= 1000) longTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id: number): void => {
    clearTimeout(id);
    timers.delete(id);
    longTimers.delete(id);
  };
  windowObj.setTimeout = trackedSetTimeout;
  windowObj.clearTimeout = trackedClearTimeout;
  Object.defineProperty(globalThis, 'window', { value: windowObj, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: documentObj, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', { value: new URL(initialHref), configurable: true, writable: true });
  return { windowObj, documentObj, timers, longTimers, trackedClearTimeout, trackedSetTimeout };
}

const UI_BUNDLE = buildSync({
  entryPoints: ['scripts/javdb-lite/src/ui.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  write: false,
}).outputFiles[0].text;

async function loadUiModule(): Promise<typeof import('./ui.ts')> {
  const encoded = Buffer.from(UI_BUNDLE).toString('base64');
  return import(`data:text/javascript;base64,${encoded}#${Math.random()}`) as Promise<typeof import('./ui.ts')>;
}

/* -------------------------------------------------------------------------- */
/* Regressions                                                                  */
/* -------------------------------------------------------------------------- */

test('LitePanel passes AbortSignal, cancels in-flight work and refreshes inputs/results on context change', async (t) => {
  const env = createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  const signals: Array<AbortSignal | undefined> = [];
  const requested: string[] = [];
  mockJavDbFetch(async (url, signal) => {
    signals.push(signal);
    requested.push(url.href);
    await new Promise((resolve) => setTimeout(resolve, url.pathname.includes('M1') ? 40 : 5));
    return { marker: url.href, doc: relatedDoc() };
  });

  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({
    getContext: () => ({ movieId: 'M1', carNum: 'AAA-111', searchKeyword: 'old-q', fc2Id: '1111111', pathname: '/v/M1' }),
  });
  cleanups.push(() => panel.destroy());
  panel.select('related');
  const relatedSection = findSection(panel.root, 'related');
  const relatedInput = inputByPlaceholder(relatedSection, 'JavDB 影片 ID（详情页自动填入）');
  relatedInput.value = 'M1';
  buttonByText(relatedSection, '加载相关清单').emit('click');
  await tick();
  assert.ok(signals[0], 'related request must receive a non-undefined AbortSignal');
  assert.equal(signals[0]?.aborted, false);

  // Switch page context while the old related request is still pending.
  panel.refreshContext({ movieId: 'M2', carNum: 'BBB-222', searchKeyword: 'new-q', fc2Id: '2222222', pathname: '/v/M2' });
  assert.equal(signals[0]?.aborted, true, 'old in-flight request is aborted on context switch');
  assert.equal(relatedInput.value, 'M2');

  // Fire a fresh M2 request after clearing the previous signal list entry.
  const beforeCount = requested.length;
  relatedInput.value = 'M2';
  buttonByText(relatedSection, '加载相关清单').emit('click');
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.ok(requested.length > beforeCount);
  assert.equal(signals.at(-1)?.aborted, false, 'latest request signal is not aborted');
  assert.ok(relatedSection.querySelector('.jdb-lite-list')!.textContent.includes('Alpha 清单'));

  // Context changes again: old rendered results and other tab inputs must not stay stale.
  panel.refreshContext({ movieId: 'M3', carNum: 'CCC-333', searchKeyword: 'brand-new', fc2Id: null, pathname: '/v/M3' });
  assert.equal(inputByPlaceholder(relatedSection, 'JavDB 影片 ID（详情页自动填入）').value, 'M3');
  const magnetSection = findSection(panel.root, 'magnet');
  assert.equal(inputByPlaceholder(magnetSection, '番号 / 关键词（如 ABP-001）').value, 'CCC-333');
  assert.ok(!relatedSection.querySelector('.jdb-lite-list')!.textContent.includes('Alpha 清单'), 'old movie results cleared');
  panel.destroy();
});

test('related list keyword filter applies current input character immediately', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  mockJavDbFetch((url) => ({ marker: url.href, doc: relatedDoc() }));
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: 'M1', carNum: null, searchKeyword: '', fc2Id: null, pathname: '/v/M1' }) });
  cleanups.push(() => panel.destroy());
  panel.select('related');
  const section = findSection(panel.root, 'related');
  buttonByText(section, '加载相关清单').emit('click');
  await tick();

  const filter = inputByPlaceholder(section, '筛选清单名称');
  filter.value = 'Beta';
  filter.emit('input');
  let listText = section.querySelector('.jdb-lite-list')!.textContent;
  assert.ok(listText.includes('Beta 清单') && !listText.includes('Alpha 清单'), `expected only Beta, got: ${listText}`);

  filter.value = 'Alp';
  filter.emit('input');
  listText = section.querySelector('.jdb-lite-list')!.textContent;
  assert.ok(listText.includes('Alpha 清单') && !listText.includes('Beta 清单'), `expected only Alpha, got: ${listText}`);
});

test('loadMagnets never falls back to default sources on empty selection and never sends empty keyword externally', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  const net = mockJavDbFetch(() => ({ marker: 'm1', doc: magnetDoc(['ABP-001 magnet']) }));

  const noneSelected = await loadMagnets('ABP-001', [], 1, 'M1');
  assert.equal(noneSelected.access, 'error');
  assert.equal(net.calls.length + net.gmUrls.length, 0, 'empty selection must trigger zero network requests');

  const emptyKwExternal = await loadMagnets('   ', ['sukebei'], 1, 'M1');
  assert.equal(emptyKwExternal.access, 'error');
  assert.equal(net.calls.length + net.gmUrls.length, 0, 'empty keyword must not be sent to external torrent site');

  const javdbOnlyEmptyKw = await loadMagnets('', ['javdb'], 1, 'M1');
  assert.equal(javdbOnlyEmptyKw.access, 'ok');
  assert.equal(javdbOnlyEmptyKw.items.length, 1, 'javdb detail magnets are still readable with javdb-only selection');
});

test('magnet keyword filters site magnets from detail page and pagination follows real links', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  let sukebeiMode: 'next-link' | 'full-no-pager' = 'next-link';
  const net = mockJavDbFetch(
    () => ({ marker: 'detail-m1', doc: magnetDoc(['ABP-001 OLD MOVIE', 'ABP-002 OLD MOVIE']) }),
    (url) => {
      assert.equal(url.hostname, 'sukebei.nyaa.si');
      assert.equal(url.searchParams.get('q'), 'ZZZ-999');
      if (sukebeiMode === 'next-link') return { marker: `sk:${url.href}`, doc: torrentDoc(3, `https://sukebei.nyaa.si/?q=ZZZ-999&p=${Number(url.searchParams.get('p') || 1) + 1}`, [], 'ZZZ-999') };
      return { marker: `sk:${url.href}`, doc: torrentDoc(30, undefined, [], 'ZZZ-999') };
    },
  );

  const changedKw = await loadMagnets('ZZZ-999', ['javdb', 'sukebei'], 1, 'M1');
  assert.ok(changedKw.items.every((row) => row.extra !== 'JavDB 本站'), 'must not mix unmatching old-detail magnets into changed keyword query');
  assert.ok(changedKw.items.some((row) => row.extra === 'Sukebei'), 'matching external results still returned');
  assert.equal(changedKw.page.hasNext, true);
  assert.equal(changedKw.page.nextPage, 2);

  sukebeiMode = 'full-no-pager';
  const fullPageNoPager = await loadMagnets('ZZZ-999', ['sukebei'], 1, null);
  assert.ok(fullPageNoPager.items.length >= 30);
  assert.equal(fullPageNoPager.page.hasNext, false, 'row count alone must not invent a next site page');
  assert.equal(net.gmUrls.length > 0, true);
});

test('LitePanel magnet pagination keeps initial sources and query consistent', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  const externalUrls: string[] = [];
  mockJavDbFetch(
    () => ({ marker: 'unused', doc: new FakeDocument() }),
    (url) => {
      externalUrls.push(url.href);
      const page = Number(url.searchParams.get('p') || 1);
      return { marker: url.href, doc: torrentDoc(2, page === 1 ? 'https://u9a9.com/?search=CODE-1&p=2' : undefined, [], 'CODE-1') };
    },
  );
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: 'M1', carNum: 'CODE-1', searchKeyword: '', fc2Id: null, pathname: '/v/M1' }) });
  cleanups.push(() => panel.destroy());
  panel.select('magnet');
  const section = findSection(panel.root, 'magnet');
  const checks = walkElements(section).filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox');
  // Default: javdb, sukebei, u9a9 checked. Uncheck javdb + sukebei so only u9a9 is selected.
  checks[0].checked = false;
  checks[1].checked = false;
  buttonByText(section, '搜索磁力').emit('click');
  await tick();
  assert.equal(externalUrls.length, 1);
  assert.ok(externalUrls[0].includes('u9a9.com'));

  const nextButton = walkElements(section).find((n) => n.tagName === 'BUTTON' && n.textContent.includes('下一页'));
  assert.ok(nextButton, 'next page button rendered from real next link');
  nextButton.emit('click');
  await tick();
  assert.equal(externalUrls.length, 2);
  assert.ok(externalUrls[1].includes('u9a9.com') && !externalUrls[1].includes('sukebei.nyaa.si'), 'page 2 must use u9a9 only');
  assert.ok(externalUrls[1].includes('CODE-1'), 'page 2 keeps submitted keyword');
});

test('loadAllComments after 10 pages exposes real next page and continues from nextPage in UI', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  const requestedPages: number[] = [];
  mockJavDbFetch((url) => {
    const page = Number(url.searchParams.get('page') || 1);
    requestedPages.push(page);
    return { marker: `reviews:${url.href}`, doc: reviewDoc(page, page < 12) };
  });

  const result = await loadAllComments('M1', 1);
  assert.equal(requestedPages.length, 10);
  assert.equal(result.items.length, 20);
  assert.equal(result.page.hasNext, true, 'must still have next page after hitting 10-page batch cap');
  assert.equal(result.page.nextPage, 11);
  assert.match(result.message ?? '', /10 页/);

  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: 'M1', carNum: null, searchKeyword: '', fc2Id: null, pathname: '/v/M1' }) });
  cleanups.push(() => panel.destroy());
  panel.select('comments');
  const section = findSection(panel.root, 'comments');
  buttonByText(section, '连续加载（最多 10 页）').emit('click');
  await tick();
  assert.equal(requestedPages.length, 20);
  const continueBtn = walkElements(section).find((n) => n.tagName === 'BUTTON' && /继续|下一批/.test(n.textContent));
  assert.ok(continueBtn, 'continuation button rendered after 10-page batch');
  const beforeContinue = requestedPages.length;
  continueBtn.emit('click');
  await tick();
  assert.equal(requestedPages[beforeContinue], 11, 'continuation starts from site page 11 instead of restarting at 1');
});

test('loadAllComments reports early interruption without false hasNext and handles abort', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  let mode: 'login-stop' | 'natural-end' | 'abort' = 'login-stop';
  const abortController = new AbortController();
  mockJavDbFetch((url, signal) => {
    const page = Number(url.searchParams.get('page') || 1);
    if (mode === 'login-stop' && page === 3) {
      return { status: 401, marker: `login:${url.href}`, doc: hLoginDoc() };
    }
    if (mode === 'natural-end' && page === 2) return { marker: `ok:${url.href}`, doc: reviewDoc(page, false) };
    if (mode === 'abort' && page === 2) {
      abortController.abort();
      return { marker: `ok:${url.href}`, doc: reviewDoc(page, true) };
    }
    void signal;
    return { marker: `ok:${url.href}`, doc: reviewDoc(page, true) };
  });

  const interrupted = await loadAllComments('M1', 1);
  assert.equal(interrupted.page.hasNext, false, 'permission interruption must not report next page');
  assert.equal(interrupted.page.nextPage, null);
  assert.doesNotMatch(interrupted.message ?? '', /已连续读取上限 10 页/);
  assert.match(interrupted.message ?? '', /中断|停止|第 3 页/);
  assert.equal(interrupted.items.length, 4, 'already-read pages are preserved');

  mode = 'natural-end';
  const ended = await loadAllComments('M1', 1);
  assert.equal(ended.page.hasNext, false);
  assert.equal(ended.page.nextPage, null);

  mode = 'abort';
  const aborted = await loadAllComments('M1', 1, abortController.signal);
  assert.equal(aborted.page.hasNext, false);
  assert.match(aborted.message ?? '', /取消|中断/);
});

function hLoginDoc(): FakeDocument {
  const doc = new FakeDocument();
  doc.body.appendChild(h('form', { action: '/login' }));
  return doc;
}

test('loadAdvancedSearch uses native /search_advanced q/sb/type for every explicit zone and never narrows all to censored', async (t) => {
  createPageDom('https://javdb.com/censored');
  t.after(restoreGlobals);
  const requested: string[] = [];
  const doc = new FakeDocument();
  const list = h('div', { class: 'movie-list' });
  for (let i = 1; i <= 40; i++) {
    const code = `OTHER-${String(i).padStart(3, '0')}`;
    list.appendChild(h('div', { class: 'item' },
      h('a', { class: 'box', href: `/v/${code}` },
        h('div', { class: 'video-title' }, h('strong', {}, code), `${code} 标题不含检索词`),
        h('div', { class: 'meta' }, '2026-01-02'))));
  }
  doc.body.appendChild(list);

  mockJavDbFetch((url) => {
    requested.push(url.href);
    return { marker: `ok:${url.href}`, doc };
  });
  const base = { q: '', dateFrom: '', dateTo: '', minScore: 0, subtitleOnly: false, magnetOnly: false, sort: 'default' as const };

  const zones: Array<[string, string]> = [['censored', '0'], ['uncensored', '1'], ['western', '2'], ['fc2', '3'], ['anime', '4']];
  for (const [zone, expectedType] of zones) {
    requested.length = 0;
    const result = await loadAdvancedSearch({
      ...base, q: 'ABP', type: zone, minScore: 4, dateFrom: '2025-01-01', dateTo: '2025-12-31', sort: 'date',
    }, 2);
    assert.equal(result.access, 'ok', `${zone}: native advanced search should succeed`);
    assert.equal(result.items.length, 40, `${zone}: server-side q results must not be filtered by local first-page keyword/score/date heuristics`);
    assert.equal(result.page.currentPage, 2);
    assert.equal(requested.length, 1, `${zone}: must issue exactly one native advanced request, got ${requested.join(', ')}`);
    const url = new URL(requested[0]);
    assert.equal(url.pathname, '/search_advanced');
    assert.equal(url.searchParams.get('q'), 'ABP');
    assert.equal(url.searchParams.get('keyword'), null, 'must not send ignored keyword param');
    assert.equal(url.searchParams.get('qm'), 'all');
    assert.equal(url.searchParams.get('sb'), '1');
    assert.equal(url.searchParams.get('type'), expectedType);
    assert.equal(url.searchParams.get('score_min'), '4');
    assert.equal(url.searchParams.get('released_start'), '2025-01-01');
    assert.equal(url.searchParams.get('released_end'), '2025-12-31');
    assert.equal(url.searchParams.get('page'), '2');
    assert.equal(url.searchParams.get('vft'), null, 'vft is not part of native /search_advanced GET form');
    assert.match(result.scope, /服务端全站检索/);
    assert.match(result.scope, /type=/);
    assert.match(result.source, /search_advanced/);
  }

  requested.length = 0;
  const relevance = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'western', sort: 'default' }, 1);
  assert.equal(relevance.access, 'ok');
  assert.equal(new URL(requested[0]).searchParams.get('sb'), '0', 'default sort maps to sb=0 relevance');

  requested.length = 0;
  const typeOnly = await loadAdvancedSearch({ ...base, type: 'western' }, 1);
  assert.notEqual(typeOnly.access, 'error', 'type-only condition must be accepted');
  const typeOnlyUrl = new URL(requested[0]);
  assert.equal(typeOnlyUrl.pathname, '/search_advanced');
  assert.equal(typeOnlyUrl.searchParams.get('type'), '2', 'explicit western zone maps to type=2');
  assert.equal(typeOnlyUrl.searchParams.get('q'), null);
  assert.equal(typeOnlyUrl.searchParams.get('qm'), null);
  assert.equal(typeOnlyUrl.searchParams.get('sb'), '0');

  // Explicit cross-zone mode: native has no all-zone type, so never call /search_advanced without type (would default to censored=0).
  requested.length = 0;
  const allZones = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'all' }, 1);
  assert.equal(requested.length, 1, `all must use one cross-zone keyword search, got ${requested.join(', ')}`);
  const allUrl = new URL(requested[0]);
  assert.equal(allUrl.pathname, '/search');
  assert.equal(allUrl.searchParams.get('q'), 'ABP');
  assert.equal(allUrl.searchParams.get('f'), 'all');
  assert.ok(!requested.some((u) => /search_advanced|\/(?:censored|uncensored|western|fc2|anime)(?:\?|$)/.test(u)), `all must not hit a single-zone path: ${requested.join(', ')}`);
  assert.match(allZones.scope, /无全分区选项/);
  assert.match(allZones.scope, /跨全站所有分区/);
  assert.match(allZones.scope, /不限分区/);

  requested.length = 0;
  const allNoKeyword = await loadAdvancedSearch({ ...base, q: '', type: 'all', minScore: 4 }, 1);
  assert.equal(allNoKeyword.access, 'error');
  assert.equal(requested.length, 0, 'all-zone mode without keyword must not request /search or default to censored');
  assert.match(allNoKeyword.message ?? '', /没有「全部分区」选项/);

  requested.length = 0;
  const badType = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'bogus' }, 1);
  assert.equal(badType.access, 'error');
  assert.equal(requested.length, 0);
  assert.match(badType.scope, /没有全分区选项/);
});

test('loadAdvancedSearch fallback /search labels cross-zone scope, local-only filters, no-keyword refusal, and abort', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const requested: string[] = [];
  const fallbackDoc = new FakeDocument();
  const list = h('div', { class: 'movie-list' });
  const makeCard = (code: string, label: string, date: string, score: string): FakeElement => h('div', { class: 'item' },
    h('a', { class: 'box', href: `/v/${code}` },
      h('div', { class: 'video-title' }, h('strong', {}, code), `${label}`),
      h('div', { class: 'meta' }, date),
      h('div', { class: 'score' }, h('span', { class: 'value' }, score))));
  list.append(
    makeCard('ABP-001', '中字 磁链', '2026-01-02', '4.5分'),
    makeCard('ABP-002', '中字 磁链', '2026-01-03', '4.2分'),
    makeCard('ABP-003', '无字幕', '2025-01-01', '3.5分'),
  );
  fallbackDoc.body.appendChild(list);
  fallbackDoc.body.appendChild(h('nav', { class: 'pagination' },
    h('a', { rel: 'next', class: 'pagination-next', href: '/search?q=ABP&f=all&page=2' }, '下一页')));

  mockJavDbFetch((url) => {
    requested.push(url.href);
    if (url.pathname === '/search_advanced') return { status: 403, marker: 'adv403', doc: hLoginDoc() };
    return { marker: `pub:${url.href}`, doc: fallbackDoc };
  });

  const base = { q: '', dateFrom: '', dateTo: '', minScore: 0, subtitleOnly: false, magnetOnly: false, sort: 'default' as const };
  const fallback = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'uncensored', minScore: 4, subtitleOnly: true, sort: 'date' }, 1);
  assert.equal(requested.length, 2, `expected /search_advanced then /search fallback, got ${requested.join(', ')}`);
  assert.equal(new URL(requested[0]).pathname, '/search_advanced');
  assert.equal(new URL(requested[0]).searchParams.get('type'), '1');
  const fallbackUrl = new URL(requested[1]);
  assert.equal(fallbackUrl.pathname, '/search');
  assert.equal(fallbackUrl.searchParams.get('q'), 'ABP');
  assert.equal(fallbackUrl.searchParams.get('f'), 'all');
  assert.equal(fallbackUrl.searchParams.get('sb'), '1');
  assert.equal(fallback.access, 'ok');
  assert.equal(fallback.items.length, 2, 'fallback applies score/date/subtitle locally only on loaded page');
  assert.equal(fallback.page.hasNext, true);
  assert.match(fallback.scope, /回退公开检索/);
  assert.match(fallback.scope, /全站全部分区/);
  assert.match(fallback.scope, /不再限定原定「无码 type=1」/);
  assert.match(fallback.scope, /本地过滤/);
  assert.match(fallback.message ?? '', /已回退公开检索/);
  assert.match(fallback.message ?? '', /全站全部分区/);
  assert.match(fallback.message ?? '', /不限原定无码/);
  assert.match(fallback.message ?? '', /403/);

  // No keyword: do not fall back to /search and preserve native permission state; scope still explains fallback range.
  requested.length = 0;
  const noKeyword = await loadAdvancedSearch({ ...base, type: 'fc2', minScore: 4 }, 1);
  assert.equal(noKeyword.access, 'login');
  assert.equal(requested.length, 1, 'must not call /search without a keyword');
  assert.equal(new URL(requested[0]).pathname, '/search_advanced');
  assert.match(noKeyword.scope, /原定范围：FC2\(type=3\)/);
  assert.match(noKeyword.scope, /全站全部分区/);
  assert.match(noKeyword.scope, /不再限定原定「FC2 type=3」/);
  assert.match(noKeyword.message ?? '', /未填写关键词/);
  assert.match(noKeyword.message ?? '', /补充关键词/);

  // Fallback also failing: scope still shows the cross-zone range instead of generic text.
  requested.length = 0;
  mockJavDbFetch((url) => {
    requested.push(url.href);
    return { status: url.pathname === '/search_advanced' ? 403 : 500, marker: `fail:${url.href}`, doc: new FakeDocument() };
  });
  const bothFail = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'western' }, 1);
  assert.equal(requested.length, 2);
  assert.equal(bothFail.access, 'error');
  assert.match(bothFail.scope, /全站全部分区/);
  assert.match(bothFail.scope, /不再限定原定「欧美 type=2」/);
  assert.match(bothFail.message ?? '', /已回退公开检索/);
  assert.match(bothFail.message ?? '', /不限欧美/);

  // Aborted request must never chain into /search fallback.
  requested.length = 0;
  mockJavDbFetch((url) => {
    requested.push(url.href);
    return { status: 403, marker: `abort:${url.href}`, doc: new FakeDocument() };
  });
  const controller = new AbortController();
  controller.abort();
  const aborted = await loadAdvancedSearch({ ...base, q: 'ABP', type: 'western' }, 1, controller.signal);
  assert.equal(aborted.access, 'error');
  assert.equal(requested.length, 1, 'aborted native request must not issue /search fallback');
  assert.match(aborted.message ?? '', /取消/);
});

test('LitePanel advanced UI offers five explicit native zones (default censored, no all), explains scope, and queries type/q/sb', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const requested: string[] = [];
  const doc = new FakeDocument();
  const list = h('div', { class: 'movie-list' });
  list.appendChild(h('div', { class: 'item' },
    h('a', { class: 'box', href: '/v/ABP-001' },
      h('div', { class: 'video-title' }, h('strong', {}, 'ABP-001'), '示例标题'),
      h('div', { class: 'meta' }, '2026-01-02'))));
  doc.body.appendChild(list);
  mockJavDbFetch((url) => {
    requested.push(url.href);
    return { marker: `ui:${url.href}`, doc };
  });
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: null, carNum: null, searchKeyword: '', fc2Id: null, pathname: '/' }) });
  t.after(() => { panel.destroy(); restoreGlobals(); });
  panel.select('advanced');
  const section = findSection(panel.root, 'advanced');
  const intro = walkElements(section).find((n) => n.className.includes('jdb-lite-intro'));
  assert.ok(intro, 'advanced intro scope description must exist');
  assert.match(intro.textContent, /无全分区选项/);
  assert.match(intro.textContent, /有码\(默认,type=0\)/);
  assert.match(intro.textContent, /q（非 keyword/);
  assert.match(intro.textContent, /sb（0相关度\/1发布日期）/);
  assert.match(intro.textContent, /服务端全站检索/);
  assert.match(intro.textContent, /回退 \/search\?f=all/);
  assert.match(intro.textContent, /跨全站所有分区/);
  assert.match(intro.textContent, /不限所选分区/);

  const selects = walkElements(section).filter((n) => n.tagName === 'SELECT');
  assert.equal(selects.length, 3, 'type / score / sort selects');
  const typeSelect = selects[0];
  assert.equal(typeSelect.value, 'censored', 'native default is censored');
  const options = walkElements(typeSelect).filter((n) => n.tagName === 'OPTION');
  assert.deepEqual(options.map((o) => o.value), ['censored', 'uncensored', 'western', 'fc2', 'anime']);
  assert.ok(options.some((o) => /动漫/.test(o.textContent)), 'anime zone (type=4) must be selectable');
  assert.ok(options.every((o) => o.value !== 'all'), 'native advanced form has no all-zone option');

  inputByPlaceholder(section, '关键词 / 番号').value = 'ABP';
  typeSelect.value = 'western';
  typeSelect.emit('change');
  buttonByText(section, '组合搜索').emit('click');
  await tick();
  assert.equal(section.querySelector('.jdb-lite-row-title')?.textContent, 'ABP-001 · 示例标题');
  assert.equal(requested.length, 1);
  const url = new URL(requested[0]);
  assert.equal(url.pathname, '/search_advanced');
  assert.equal(url.searchParams.get('q'), 'ABP');
  assert.equal(url.searchParams.get('keyword'), null);
  assert.equal(url.searchParams.get('qm'), 'all');
  assert.equal(url.searchParams.get('sb'), '0');
  assert.equal(url.searchParams.get('type'), '2');
  const scopeEl = walkElements(section).find((n) => n.className.includes('jdb-lite-scope'));
  assert.ok(scopeEl);
  assert.match(scopeEl.textContent, /欧美/);
  assert.match(scopeEl.textContent, /type=2/);
  assert.match(scopeEl.textContent, /服务端全站检索/);
  assert.match(scopeEl.textContent, /本地过滤/);
});

function emptyNavPageDoc(): FakeDocument {
  return new FakeDocument();
}
void emptyNavPageDoc;

test('BFCache round trips keep instance and history wrappers; real pagehide cleans up and timers are disposed', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  const envWindow = globalThis.window as unknown as FakeEventTarget & Record<string, unknown>;
  const documentObj = globalThis.document as unknown as FakeDocument;
  const sandbox: Record<string, unknown> = {
    window: envWindow,
    document: documentObj,
    location: globalThis.location,
    history: {
      pushState: (_d: unknown, _u: unknown, url?: string | URL | null) => {
        if (url) sandbox.location = new URL(String(url), String(sandbox.location));
      },
      replaceState: (_d: unknown, _u: unknown, url?: string | URL | null) => {
        if (url) sandbox.location = new URL(String(url), String(sandbox.location));
      },
    },
    navigator: { clipboard: undefined },
    URL,
    AbortController,
    AbortSignal,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    console,
    GM_setClipboard: () => {},
    GM_registerMenuCommand: (_caption: string, fn: () => void) => { menuCommands.push(fn); return 1; },
  };
  sandbox.location = new URL('https://javdb.com/v/M1');
  envWindow.location = sandbox.location;
  envWindow.history = sandbox.history;
  sandbox.globalThis = sandbox;
  const originalPush = (sandbox.history as Record<string, unknown>).pushState;
  const menuCommands: Array<() => void> = [];

  const code = buildSync({
    entryPoints: ['scripts/javdb-lite/src/index.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
  }).outputFiles[0].text;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx);
  assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 1);
  assert.notEqual((sandbox.history as Record<string, unknown>).pushState, originalPush);
  assert.equal(envWindow.listenerCount('pagehide'), 1);
  // Menu first open selects default tab via real registered menu callback.
  assert.equal(menuCommands.length, 1);
  menuCommands[0]();
  const rootEl = documentObj.getElementById('javdb-lite-root')!;
  const visiblePanels = rootEl.querySelectorAll('.jdb-lite-panel').filter((el) => !el.hidden);
  assert.equal(visiblePanels.length, 1);
  const visibleSections = rootEl.querySelectorAll('.jdb-lite-section').filter((el) => !el.hidden);
  assert.equal(visibleSections.length, 1);
  assert.equal(visibleSections[0].dataset.section, 'fc2');

  for (let i = 0; i < 2; i++) {
    envWindow.emit('pagehide', { persisted: true });
    assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 1, 'BFCache pagehide must not tear down DOM');
    assert.equal(documentObj.querySelectorAll('style').length, 1, 'BFCache pagehide keeps style');
    assert.notEqual((sandbox.history as Record<string, unknown>).pushState, originalPush, 'history stays patched in BFCache');
    envWindow.emit('pageshow', { persisted: true });
    assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 1, 'no duplicate root after restore');
    assert.equal(envWindow.listenerCount('pagehide'), 1, 'no duplicate listeners after restore');
  }

  // Search-only URL change via pushState updates context input.
  (sandbox.history as { pushState: (d: unknown, u: unknown, url: string) => void }).pushState({}, '', '/search?q=NEWKW');
  await new Promise((resolve) => setTimeout(resolve, 160));
  const advInput = inputByPlaceholder(documentObj.querySelector('#javdb-lite-root')!, '关键词 / 番号');
  assert.equal(advInput.value, 'NEWKW');

  envWindow.emit('pagehide', { persisted: false });
  assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 0, 'non-persisted pagehide removes root');
  assert.equal(documentObj.querySelectorAll('style').length, 0, 'non-persisted pagehide removes style');
  assert.equal((sandbox.history as Record<string, unknown>).pushState, originalPush, 'history.pushState restored');
  assert.equal(envWindow.listenerCount('popstate'), 0);
  assert.equal(envWindow.listenerCount('pagehide'), 0);
  assert.equal(envWindow.listenerCount('pageshow'), 0);

  // Duplicate non-persisted pagehide is idempotent; a fresh script injection in a live document mounts cleanly once.
  envWindow.emit('pagehide', { persisted: false });
  vm.runInContext(code, ctx);
  assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 1, 'clean re-init after full teardown mounts once');
  assert.equal(documentObj.querySelectorAll('style').length, 1);
  vm.runInContext(code, ctx);
  assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 1, 'duplicate script injection is a no-op');
  envWindow.emit('pagehide', { persisted: false });
  assert.equal(documentObj.querySelectorAll('#javdb-lite-root').length, 0);
});

test('copy button timer is reset on repeated clicks and cleared on destroy/re-render', async (t) => {
  const env = createPageDom('https://javdb.com/v/M1');
  const cleanups: Array<() => void> = [];
  t.after(() => { try { for (const fn of cleanups) fn(); } finally { restoreGlobals(); } });
  (globalThis as Record<string, unknown>).GM_setClipboard = () => {};
  mockJavDbFetch(
    () => ({ marker: 'm1', doc: magnetDoc(['ABP-001 magnet']) }),
    (url) => ({ marker: url.href, doc: torrentDoc(1) }),
  );
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: 'M1', carNum: 'ABP-001', searchKeyword: '', fc2Id: null, pathname: '/v/M1' }) });
  panel.select('magnet');
  const section = findSection(panel.root, 'magnet');
  // Select javdb only so copyable site magnets appear.
  const checks = walkElements(section).filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox');
  checks[1].checked = false;
  checks[2].checked = false;
  buttonByText(section, '搜索磁力').emit('click');
  await tick();
  const copyBtn = buttonByText(section, '复制磁力（纯文本）');
  assert.equal(section.querySelector('.jdb-lite-row-title')?.textContent, 'ABP-001 magnet');
  copyBtn.emit('click');
  assert.equal(env.longTimers.size, 1, 'one copy reset timer scheduled');
  copyBtn.emit('click');
  assert.equal(env.longTimers.size, 1, 'repeated click clears previous copy timer');
  assert.equal(copyBtn.textContent, '已复制到剪贴板');
  panel.destroy();
  assert.equal(env.longTimers.size, 0, 'destroy clears pending copy timers');
});


test('FC2 detail search card code strips FC2 prefix correctly via normalizeFc2Id', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const requested: string[] = [];
  mockJavDbFetch((url) => {
    requested.push(url.href);
    if (url.pathname === '/search') {
      const doc = new FakeDocument();
      doc.body.appendChild(h('div', { class: 'movie-list' },
        h('div', { class: 'item' },
          h('a', { class: 'box', href: '/v/fc2slug' },
            h('div', { class: 'video-title' }, h('strong', {}, 'FC2-1234567'), ' Sample Title')),
          h('div', { class: 'meta' }, '2026-01-01'))));
      return { marker: url.href, doc };
    }
    const detail = new FakeDocument();
    detail.body.append(h('h2', { class: 'title' }, h('span', { class: 'current-title' }, 'FC2 本站详情')));
    return { marker: url.href, doc: detail };
  });
  const result = await loadFc2Detail('FC2-1234567');
  assert.ok(requested.some((u) => new URL(u).pathname === '/v/fc2slug'), `expected detail fetch for matched card, got ${requested.join(', ')}`);
  assert.ok(result.detail?.some((row) => row.title === 'FC2 本站详情'));
});

test('classifyAccess ignores normal nav login/VIP chrome and scopes checks by site and explicit signals', () => {
  const normalJavDbHtml = `<html><body>
    <nav><a href="/plans">升级会员</a><button onclick="openAuthModal()">登录</button></nav>
    <div class="modal" id="login-modal"><span class="need_login">need_login</span><form action="/login"><input name="u"></form></div>
    <span class="tag need_vip">VIP</span>
    <div class="movie-list"><div class="item">正常内容</div></div>
  </body></html>`;
  assert.equal(classifyAccess(200, 'https://javdb.com/search?q=ABP', normalJavDbHtml, true).access, 'ok');
  assert.equal(classifyAccess(200, 'https://123av.com/cn/search?keyword=x', normalJavDbHtml, false).access, 'ok');
  assert.equal(classifyAccess(200, 'https://javdb.com/api', '{"login_required":true}', true).access, 'login');
  assert.equal(classifyAccess(200, 'https://javdb.com/v/x', 'need_vip', true).access, 'vip');
  assert.equal(classifyAccess(200, 'https://javdb.com/plans', '<html>plans</html>', true).access, 'vip');
  assert.equal(classifyAccess(200, 'https://javdb.com/search', '<html>Powered by Cloudflare DNS</html>', true).access, 'ok');
  assert.equal(classifyAccess(200, 'https://sukebei.nyaa.si/', '<html><title>Just a moment...</title></html>', false).access, 'blocked');
});

test('same-origin full pages omit X-Requested-With while comment fragment keeps it', async (t) => {
  createPageDom('https://javdb.com/v/M1');
  t.after(restoreGlobals);
  const headerLog: Array<{ url: string; xhr: string | undefined }> = [];
  (globalThis as Record<string, unknown>).fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    headerLog.push({ url: url.href, xhr: headers.get('X-Requested-With') ?? undefined });
    const marker = url.pathname;
    htmlDocs.set(marker, (url.pathname === '/v/M1/reviews/lastest' ? reviewDoc(1, false) : magnetDoc(['ABP-001'])) as unknown as Document);
    return { status: 200, url: url.href, text: async () => marker };
  };
  await getText('https://javdb.com/v/M1');
  await loadAllComments('M1', 1);
  const fullPage = headerLog.find((h) => h.url.endsWith('/v/M1'));
  const fragment = headerLog.find((h) => h.url.includes('/reviews/lastest'));
  assert.ok(fullPage && fullPage.xhr === undefined, 'full page must not send X-Requested-With');
  assert.ok(fragment && fragment.xhr === 'XMLHttpRequest', 'reviews fragment keeps XHR header');
});

test('GM external finalUrl must be http(s) and exact allowlisted host or response is discarded', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const badUrls = ['https://evil.example/hijack', 'https://sukebei.nyaa.si.evil.example/', 'javascript:alert(1)', 'http://user:pass@sukebei.nyaa.si/'];
  for (const finalUrl of badUrls) {
    (globalThis as Record<string, unknown>).GM_xmlhttpRequest = (d: { onload?: (r: { status: number; responseText: string; finalUrl: string }) => void }) => {
      d.onload?.({ status: 200, responseText: 'SHOULD_BE_DISCARDED', finalUrl });
      return { abort: () => {} };
    };
    try {
      const res = await getText('https://sukebei.nyaa.si/?q=x');
      assert.equal(res.access, 'error', `unexpected redirect accepted: ${finalUrl}`);
      assert.equal(res.text, '', `redirected payload leaked: ${finalUrl}`);
    } finally {
      restoreGlobals();
    }
  }
});

test('parsePagination ignores disabled/href-less next/prev links and invalid page numbers', () => {
  const makeNav = (current: number, opts: { nextHtml?: FakeElement[]; prevHtml?: FakeElement[] }): FakeDocument => {
    const doc = new FakeDocument();
    const nav = h('nav', { class: 'pagination' });
    for (const p of [1, current, current + 1]) {
      if (p < 1) continue;
      nav.appendChild(h('a', { class: p === current ? 'pagination-link is-current' : 'pagination-link', href: `?page=${p}` }, String(p)));
    }
    for (const n of opts.prevHtml ?? []) nav.appendChild(n);
    for (const n of opts.nextHtml ?? []) nav.appendChild(n);
    doc.body.appendChild(nav);
    return doc;
  };

  const first = parsePagination(makeNav(1, {
    prevHtml: [h('a', { class: 'pagination-previous is-disabled', 'aria-disabled': 'true', href: '?page=1' }, '上一页')],
    nextHtml: [h('a', { class: 'pagination-next', rel: 'next', href: '?page=2' }, '下一页')],
  }) as unknown as Document, 'https://javdb.com/v/M1/reviews/lastest', 1);
  assert.equal(first.hasPrev, false);
  assert.equal(first.prevPage, null);
  assert.equal(first.hasNext, true);
  assert.equal(first.nextPage, 2);

  const last = parsePagination(makeNav(5, {
    nextHtml: [
      h('a', { class: 'pagination-next', rel: 'next' }, '下一页'),
      h('a', { class: 'pagination-next is-disabled', rel: 'next', href: '?page=6' }, '下一页'),
      h('a', { class: 'pagination-next', rel: 'next', disabled: '', href: '?page=6' }, '下一页'),
    ],
  }) as unknown as Document, 'https://javdb.com/v/M1/reviews/lastest', 5);
  assert.equal(last.hasNext, false, 'href-less/disabled next links must not create a next page');
  assert.equal(last.nextPage, null);

  const crossOrigin = parsePagination(makeNav(2, {
    nextHtml: [h('a', { rel: 'next', href: 'https://evil.example/?page=3' }, '下一页')],
  }) as unknown as Document, 'https://javdb.com/v/M1', 2);
  assert.equal(crossOrigin.hasNext, false);

  const singleNumericDoc = new FakeDocument();
  singleNumericDoc.body.appendChild(h('nav', { class: 'pagination' },
    h('a', { class: 'pagination-link is-current', href: '?page=1' }, '1'),
    h('a', { class: 'pagination-next', rel: 'next', href: '?page=2' }, '下一页')));
  const partialNumbers = parsePagination(singleNumericDoc as unknown as Document, 'https://javdb.com/search', 1);
  assert.equal(partialNumbers.hasNext, true, 'partial numeric link list must not suppress a valid next link');

  for (const badPage of [0, -3, Number.NaN]) {
    const emptyDoc = new FakeDocument();
    const info = parsePagination((emptyDoc) as unknown as Document, 'https://javdb.com/search', badPage);
    assert.equal(info.currentPage, 1);
    assert.equal(info.hasPrev, false);
    assert.equal(info.prevPage, null);
  }
});

test('loadFc2Catalog follows real 123AV pagination signals and never guesses from 12 rows', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);

  const catalogDoc = (opts: { pagerMax?: string; lastHref?: string; nextLinks?: FakeElement[] }): FakeDocument => {
    const doc = new FakeDocument();
    for (let i = 1; i <= 12; i++) {
      const id = String(5000000 + i);
      doc.body.appendChild(h('div', { class: 'card' },
        h('a', { class: 'card__link', href: `/cn/v/fc2-ppv-${id}` }, `FC2-PPV-${id} — 标题${i}`),
        h('img', { class: 'card__img', src: `/img/${id}.jpg` })));
    }
    if (opts.pagerMax || opts.lastHref) {
      const pager = h('div', { class: 'pager' });
      if (opts.pagerMax) pager.appendChild(h('input', { class: 'pager__input', max: opts.pagerMax }));
      if (opts.lastHref) pager.appendChild(h('a', { rel: 'last', href: opts.lastHref }, '末页'));
      doc.body.appendChild(pager);
    }
    if (opts.nextLinks?.length) {
      const nav = h('nav', { class: 'pagination' });
      for (const link of opts.nextLinks) nav.appendChild(link);
      doc.body.appendChild(nav);
    }
    return doc;
  };

  let doc = catalogDoc({});
  const net = mockJavDbFetch(() => ({ marker: 'unused', doc: new FakeDocument() }), () => ({ marker: 'av123', doc }));

  // 1) Full 12-row page without pagination metadata must NOT invent a next page.
  const noPager = await loadFc2Catalog('', 1);
  assert.equal(noPager.items.length, 12);
  assert.equal(noPager.page.hasNext, false, '12 items without maxPage or next link must not imply a next page');
  assert.equal(noPager.page.nextPage, null);

  // 2) Valid same-origin next link jumps to its actual page number (not current+1).
  doc = catalogDoc({ nextLinks: [h('a', { rel: 'next', class: 'pager__next', href: 'https://123av.com/cn/makers/fc2?page=5' }, '下一页')] });
  const validNext = await loadFc2Catalog('', 2);
  assert.equal(validNext.page.hasNext, true);
  assert.equal(validNext.page.nextPage, 5, 'must jump to explicit target page 5 instead of current+1=3');
  assert.ok(net.gmUrls[1].includes('page=2'));

  // 3) Disabled, cross-origin, invalid-protocol, non-numeric and non-forward next links are all rejected.
  const nextLink = (href: string, extra: Record<string, string> = {}): FakeElement => h('a', { rel: 'next', href, ...extra }, '下一页');
  doc = catalogDoc({
    nextLinks: [
      nextLink('?page=3', { 'aria-disabled': 'true' }),
      nextLink('?page=4', { class: 'pagination-next is-disabled' }),
      h('li', { class: 'disabled' }, nextLink('?page=4')),
      nextLink('https://evil.example/cn/makers/fc2?page=9'),
      nextLink('javascript:alert(1)'),
      nextLink('?page=abc'),
      nextLink('?page=0'),
      nextLink('?page=2'),
    ],
  });
  const invalidNext = await loadFc2Catalog('', 2);
  assert.equal(invalidNext.page.hasNext, false, 'disabled/cross-origin/invalid/non-forward next links must not create next page');
  assert.equal(invalidNext.page.nextPage, null);

  // Cross-origin rel=last must not be trusted as maxPage either.
  doc = catalogDoc({ lastHref: 'https://evil.example/cn/makers/fc2?page=99' });
  const crossLast = await loadFc2Catalog('', 1);
  assert.equal(crossLast.page.maxPage, null);
  assert.equal(crossLast.page.hasNext, false);

  // 4) Last page with valid maxPage and/or disabled next exposes no next page.
  doc = catalogDoc({
    pagerMax: '3',
    nextLinks: [h('a', { rel: 'next', class: 'pagination-next disabled', href: '?page=4' }, '下一页')],
  });
  const lastPage = await loadFc2Catalog('', 3);
  assert.equal(lastPage.page.maxPage, 3);
  assert.equal(lastPage.page.hasNext, false);
  assert.equal(lastPage.page.nextPage, null);

  // Valid maxPage still allows advancing to current+1 when pager omits an explicit next link.
  doc = catalogDoc({ pagerMax: '5' });
  const beforeLast = await loadFc2Catalog('', 4);
  assert.equal(beforeLast.page.hasNext, true);
  assert.equal(beforeLast.page.nextPage, 5);
});

test('loadMagnets dedupes identical infohash across sources', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  mockJavDbFetch(() => ({ marker: 'unused', doc: new FakeDocument() }), () => ({ marker: 'shared', doc: torrentDoc(2) }));
  const result = await loadMagnets('CODE', ['sukebei', 'u9a9'], 1, null);
  assert.equal(result.items.length, 2, 'identical infohash from two sources deduped to 2 unique items');
});

test('open() without arguments selects default tab (menu first-open is never blank)', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: null, carNum: null, searchKeyword: '', fc2Id: null, pathname: '/' }) });
  t.after(() => { panel.destroy(); restoreGlobals(); });
  assert.equal(panel.panel.hidden, true);
  panel.open();
  assert.equal(panel.panel.hidden, false);
  const sections = walkElements(panel.root as unknown as FakeElement).filter((n) => n.dataset.section);
  const visible = sections.filter((s) => !s.hidden);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].dataset.section, 'fc2');
  const fc2Tab = walkElements(panel.root as unknown as FakeElement).find((n) => n.dataset.feature === 'fc2');
  assert.equal(fc2Tab?.getAttribute('aria-selected'), 'true');
});


test('LitePanel unchecking all magnet sources after search invalidates stale pager and never sends default source', async (t) => {
  createPageDom('https://javdb.com/');
  t.after(restoreGlobals);
  const externalUrls: string[] = [];
  mockJavDbFetch(
    () => ({ marker: 'unused', doc: new FakeDocument() }),
    (url) => {
      externalUrls.push(url.href);
      return { marker: url.href, doc: torrentDoc(3, 'https://sukebei.nyaa.si/?q=CODE&p=2', [], 'CODE') };
    },
  );
  const { LitePanel } = await loadUiModule();
  const panel = new LitePanel({ getContext: () => ({ movieId: null, carNum: 'CODE', searchKeyword: '', fc2Id: null, pathname: '/' }) });
  t.after(() => { panel.destroy(); restoreGlobals(); });
  panel.select('magnet');
  const section = findSection(panel.root, 'magnet');
  const sourceBoxes = walkElements(section).filter((n) => n.tagName === 'INPUT' && n.type === 'checkbox').slice(0, 4);
  // Keep sukebei only (index 1).
  sourceBoxes[0].checked = false;
  sourceBoxes[2].checked = false;
  buttonByText(section, '搜索磁力').emit('click');
  await tick();
  assert.equal(externalUrls.length, 1);
  assert.ok(externalUrls[0].includes('sukebei.nyaa.si'));

  // Uncheck all sources: old next-page button/results must be invalidated immediately.
  sourceBoxes[1].checked = false;
  sourceBoxes[1].emit('change');
  const nextButtons = walkElements(section).filter((n) => n.tagName === 'BUTTON' && n.textContent.includes('下一页'));
  assert.equal(nextButtons.length, 0, 'stale next-page button removed when sources are unchecked');
  buttonByText(section, '搜索磁力').emit('click');
  await tick();
  assert.equal(externalUrls.length, 1, 'empty selection still sends zero external requests');
  assert.equal(section.querySelector('.jdb-lite-status')!.dataset.state, 'error');
});
