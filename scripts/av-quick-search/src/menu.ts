// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { extractFirstCode, isAvCodeKind } from './matcher.ts';
import type { AvCodeKind } from './matcher';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { toSafeHttpUrl } from './engines.ts';
import type { SearchEngine } from './engines';
import type { AvDetail } from './fetcher';

export const MENU_ID = 'avqs-menu';

export interface MenuDeps {
  fetchDetail: (code: string, kind: AvCodeKind) => Promise<AvDetail | null>;
  getEngines: (kind: AvCodeKind) => SearchEngine[];
  hoverDelayMs?: number;
  closeDelayMs?: number;
}

export interface MenuController {
  dispose(): void;
  showForCode(code: string, kind: AvCodeKind, anchorRect?: Partial<DOMRect> | null): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function isInEditableContext(node: Node | null): boolean {
  let cur: Node | null = node;
  while (cur) {
    if (cur.nodeType === 1) {
      const element = cur as Element;
      const tag = element.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (element.hasAttribute('contenteditable') && element.getAttribute('contenteditable') !== 'false') {
        return true;
      }
    }
    cur = cur.parentNode;
  }
  return false;
}

export function createMenu(deps: MenuDeps): MenuController {
  const hoverDelay = deps.hoverDelayMs ?? 150;
  const closeDelay = deps.closeDelayMs ?? 320;
  const abort = new AbortController();
  const { signal } = abort;

  const root = el('div');
  root.id = MENU_ID;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '番号快捷搜索');
  root.style.display = 'none';

  let appended = false;
  let disposed = false;
  let visible = false;
  let activeCode = '';
  let activeKind: AvCodeKind = 'regular';
  let currentTrigger: Element | null = null;
  let requestSeq = 0;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  const extraTimers = new Set<ReturnType<typeof setTimeout>>();

  function clearShowTimer(): void {
    if (showTimer !== null) {
      clearTimeout(showTimer);
      showTimer = null;
    }
  }

  function clearHideTimer(): void {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function positionNear(anchorRect?: Partial<DOMRect> | null, point?: { x: number; y: number }): void {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = root.offsetWidth || 320;
    const height = root.offsetHeight || 360;

    let left = 20;
    let top = 20;
    if (point) {
      left = point.x + 12;
      top = point.y + 16;
    } else if (anchorRect && typeof anchorRect.left === 'number') {
      const rectLeft = anchorRect.left;
      const rectBottom = anchorRect.bottom ?? anchorRect.top ?? rectLeft;
      const rectTop = anchorRect.top ?? rectLeft;
      left = rectLeft;
      top = rectBottom + 8;
      if (top + height > vh - 8) top = rectTop - height - 8;
    }

    const maxLeft = Math.max(8, vw - width - 8);
    const maxTop = Math.max(8, vh - height - 8);
    root.style.left = `${Math.round(Math.min(Math.max(8, left), maxLeft))}px`;
    root.style.top = `${Math.round(Math.min(Math.max(8, top), maxTop))}px`;
  }

  function renderDetail(detail: AvDetail, body: HTMLElement): void {
    const nodes: HTMLElement[] = [];
    const safeCover = detail.coverUrl ? toSafeHttpUrl(detail.coverUrl) : null;
    if (safeCover) {
      const imgWrap = el('div', 'avqs-cover-wrap');
      const img = el('img', 'avqs-cover');
      img.src = safeCover;
      img.alt = detail.title || detail.code;
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        img.style.display = 'none';
      }, { once: true });
      imgWrap.appendChild(img);
      nodes.push(imgWrap);
    }

    nodes.push(el('div', 'avqs-title', detail.title));
    if (detail.date) nodes.push(el('div', 'avqs-meta', `日期：${detail.date}`));
    if (detail.actors.length > 0) {
      nodes.push(el('div', 'avqs-meta', `演员：${detail.actors.join('、')}`));
    }
    if (detail.tags.length > 0) {
      nodes.push(el('div', 'avqs-tags', `标签：${detail.tags.join(' / ')}`));
    }
    body.replaceChildren(...nodes);
  }

  function showForCode(code: string, kind: AvCodeKind, anchorRect?: Partial<DOMRect> | null): void {
    if (disposed) return;
    const safeCode = code.trim();
    if (!safeCode) return;

    clearShowTimer();
    clearHideTimer();

    const isNewCode = safeCode !== activeCode || kind !== activeKind;
    activeCode = safeCode;
    activeKind = kind;
    visible = true;
    const seq = ++requestSeq;

    if (!appended) {
      const host = document.body ?? document.documentElement;
      if (host) {
        host.appendChild(root);
        appended = true;
      }
    }

    const header = el('div', 'avqs-header');
    header.appendChild(el('span', 'avqs-code-label', safeCode));
    const closeBtn = el('button', 'avqs-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.addEventListener('click', () => hide(), { signal });
    header.appendChild(closeBtn);

    const body = el('div', 'avqs-body');
    body.appendChild(el('div', 'avqs-status', '详情加载中…'));

    const footer = el('div', 'avqs-engines');
    for (const engine of deps.getEngines(kind)) {
      const url = engine.buildUrl(safeCode);
      const safeUrl = url ? toSafeHttpUrl(url) : null;
      if (!safeUrl) continue;
      const a = el('a', 'avqs-engine-link', engine.label);
      a.href = safeUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      footer.appendChild(a);
    }

    root.replaceChildren(header, body, footer);
    root.style.display = 'block';
    positionNear(anchorRect);

    const pending = deps.fetchDetail(safeCode, kind);
    Promise.resolve(pending)
      .then((detail) => {
        if (disposed || seq !== requestSeq || !visible) return;
        if (detail) {
          renderDetail(detail, body);
        } else {
          body.replaceChildren(el('div', 'avqs-status avqs-error', '详情加载失败，可直接使用下方搜索'));
        }
        if (anchorRect) positionNear(anchorRect);
      })
      .catch(() => {
        if (disposed || seq !== requestSeq || !visible) return;
        body.replaceChildren(el('div', 'avqs-status avqs-error', '详情加载失败，可直接使用下方搜索'));
      });

    if (!isNewCode && anchorRect) positionNear(anchorRect);
  }

  function hide(): void {
    clearShowTimer();
    clearHideTimer();
    visible = false;
    currentTrigger = null;
    requestSeq++;
    root.style.display = 'none';
  }

  function scheduleHide(): void {
    clearShowTimer();
    if (!visible) return;
    clearHideTimer();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      hide();
    }, closeDelay);
  }

  function onMouseOver(event: MouseEvent): void {
    if (disposed) return;
    const target = event.target as Node | null;
    if (!target || target.nodeType !== 1) return;
    const targetEl = target as Element;

    if (root.contains(targetEl)) {
      clearShowTimer();
      clearHideTimer();
      return;
    }

    const codeEl = typeof targetEl.closest === 'function' ? targetEl.closest('.avqs-code') : null;
    if (codeEl) {
      clearHideTimer();
      const code = codeEl.getAttribute('data-avqs-code') ?? '';
      const kindAttr = codeEl.getAttribute('data-avqs-kind') ?? undefined;
      if (!code || !isAvCodeKind(kindAttr)) return;

      if (visible && activeCode === code && currentTrigger === codeEl) return;
      if (showTimer !== null && currentTrigger === codeEl) return;

      clearShowTimer();
      currentTrigger = codeEl;
      const rect = (codeEl as HTMLElement).getBoundingClientRect();
      showTimer = setTimeout(() => {
        showTimer = null;
        showForCode(code, kindAttr, rect);
      }, hoverDelay);
      return;
    }

    // Moving somewhere else on the page.
    if (visible || showTimer !== null) scheduleHide();
  }

  function onMouseLeaveDocument(): void {
    if (visible || showTimer !== null) scheduleHide();
  }

  function onMouseUp(event: MouseEvent): void {
    if (disposed) return;
    const target = event.target as Node | null;
    if (target && target.nodeType === 1) {
      const targetEl = target as Element;
      if (root.contains(targetEl)) return;
      if (
        typeof targetEl.closest === 'function' &&
        targetEl.closest('input, textarea, select, [contenteditable]')
      ) {
        return;
      }
    }

    const clientX = event.clientX;
    const clientY = event.clientY;
    const timer = setTimeout(() => {
      extraTimers.delete(timer);
      if (disposed) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;

      const selection = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!selection || selection.isCollapsed) return;
      if (isInEditableContext(selection.anchorNode) || isInEditableContext(selection.focusNode)) return;
      const text = selection.toString();
      if (!text || text.length > 500) return;
      const found = extractFirstCode(text);
      if (!found) return;
      showForCode(found.code, found.kind, {
        left: clientX,
        right: clientX,
        top: clientY,
        bottom: clientY,
      });
    }, 0);
    extraTimers.add(timer);
  }

  document.addEventListener('mouseover', onMouseOver, { signal, passive: true });
  document.addEventListener('mouseup', onMouseUp, { signal, passive: true });
  document.documentElement?.addEventListener('mouseleave', onMouseLeaveDocument, { signal });
  root.addEventListener('mouseleave', () => scheduleHide(), { signal });

  return {
    showForCode,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearShowTimer();
      clearHideTimer();
      for (const t of extraTimers) clearTimeout(t);
      extraTimers.clear();
      abort.abort();
      if (root.parentNode) root.parentNode.removeChild(root);
      appended = false;
      visible = false;
    },
  };
}
