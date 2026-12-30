import type { MovieMeta, PlaylistRule } from './types';
// @ts-expect-error -- bundled by esbuild; .ts extension keeps Node TS resolution consistent
import { FOLLOW_COOLDOWN_HOURS } from './types.ts';
// @ts-expect-error -- bundled by esbuild
import { extractMovieCardLinkFromAnchor, extractMovieCardLinks, isMoviePage, type MovieCardLink } from './site.ts';
// @ts-expect-error -- bundled by esbuild
import { STORAGE_WARN_BYTES, clampRating, countUnreadFollows, estimateStorageBytes, getCollectionEntry, getFollowBackoffUntil, getLibraryBadgeSnapshot, invalidateLibrarySnapshots, loadCollectionsMap, loadFollowsMap, loadHistoryEntry, loadHistoryMap, loadPlaylists, loadRecentDailyBuckets, loadSettings, loadSubtitleCache, saveCollectionEntry, savePlaylists, saveSettings, softDeleteCollection } from './storage.ts';
// @ts-expect-error -- bundled by esbuild
import { aggregateLibraryStats, buildHeatmapData, buildNfoXml, buildYtDlpCommand, createBackupSnapshot, filterPlaylistItems, importBackupSnapshot, loadLibraryItems, mergeDailyBuckets, parseBackupSnapshot, patchCollectionEntry, serializeBackupSnapshot } from './library.ts';
// @ts-expect-error -- bundled by esbuild
import { followActress, isFollowRefreshing, markAllFollowsRead, markFollowRead, refreshFollows, unfollowActress } from './follow.ts';
// @ts-expect-error -- bundled by esbuild
import { SUBTITLE_FILE_MAX_BYTES, type SubtitleTrackController } from './subtitle.ts';
// @ts-expect-error -- bundled by esbuild
import { DEFAULT_WEBDAV_ENDPOINT, loadWebdavConfig, loadWebdavSyncMeta, saveWebdavConfig, syncWithWebdav, testWebdavConnection } from './webdav.ts';
// @ts-expect-error -- bundled by esbuild
import { downloadRemoteSubtitle, searchRemoteSubtitles, type RemoteSubtitleCandidate } from './subtitle-remote.ts';
// @ts-expect-error -- bundled by esbuild
import { libraryButtonLabel, type LibraryToolbarAction } from './ui.ts';

export const LIBRARY_CSS = `.mve-card-badge{position:absolute;top:4px;left:4px;z-index:4;pointer-events:none;padding:1px 5px;border-radius:4px;font:600 10px/1.4 system-ui,sans-serif;background:rgba(24,24,27,.86);color:#e4e4e7;border:1px solid rgba(255,255,255,.16)}.mve-card-badge.is-unread{background:rgba(225,29,72,.94);color:#fff;border-color:#e11d48}.mve-float-launcher{position:fixed;right:16px;bottom:18px;z-index:2147483000;border:1px solid rgba(255,255,255,.18);border-radius:20px;padding:7px 13px;background:rgba(24,24,27,.95);color:#f4f4f5;font:600 12px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.35)}.mve-float-launcher.is-unread{border-color:#e11d48;color:#fda4af}.mve-lib-panel{width:min(920px,calc(100vw - 28px));max-height:min(86vh,860px);display:flex;flex-direction:column;box-sizing:border-box;border-radius:12px;border:1px solid rgba(255,255,255,.12);background:#18181b;color:#e4e4e7;box-shadow:0 22px 64px rgba(0,0,0,.58);font:13px/1.5 system-ui,sans-serif}.mve-lib-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px 8px}.mve-lib-head h2{margin:0;font-size:16px;color:#fafafa}.mve-lib-warn{margin:0 16px 8px;padding:7px 10px;border-radius:6px;background:rgba(217,119,6,.16);color:#fcd34d}.mve-lib-tabs{display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 10px;border-bottom:1px solid rgba(255,255,255,.08)}.mve-lib-tabs button,.mve-lib-btn{appearance:none;border:1px solid rgba(255,255,255,.14);border-radius:6px;background:#27272a;color:#e4e4e7;padding:5px 10px;font:inherit;cursor:pointer}.mve-lib-tabs button.is-active,.mve-lib-btn.is-active{background:#e11d48!important;border-color:#e11d48!important;color:#fff!important}.mve-lib-btn:disabled{opacity:.5;cursor:default}.mve-lib-body{padding:12px 16px 16px;overflow-y:auto}.mve-lib-status{padding:6px 16px;min-height:18px;border-top:1px solid rgba(255,255,255,.08);color:#a1a1aa;font-size:12px}.mve-sec{margin-bottom:14px;padding:10px 12px;border:1px solid rgba(255,255,255,.09);border-radius:8px;background:rgba(255,255,255,.025)}.mve-sec h3{margin:0 0 8px;font-size:14px;color:#fafafa}.mve-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-bottom:12px}.mve-stat{padding:10px;border-radius:8px;background:#27272a}.mve-stat b{display:block;font-size:18px;color:#fff}.mve-stat span{color:#a1a1aa;font-size:12px}.mve-heat-wrap{overflow-x:auto;padding-bottom:4px}.mve-heat{display:grid;grid-template-rows:repeat(7,12px);grid-auto-flow:column;gap:2px;width:max-content}.mve-heat i{display:block;width:12px;height:12px;border-radius:2px;background:#27272a}.mve-heat i.pad{background:transparent}.mve-heat i.l1{background:#4c0519}.mve-heat i.l2{background:#be123c}.mve-heat i.l3{background:#fb7185}.mve-legend{display:flex;align-items:center;gap:4px;margin-top:6px;color:#a1a1aa;font-size:11px}.mve-legend i{width:11px;height:11px;border-radius:2px;display:inline-block}.mve-ranks{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.mve-rank{display:grid;grid-template-columns:minmax(70px,1fr) 1.2fr auto;align-items:center;gap:6px;margin:4px 0;font-size:12px}.mve-rank-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mve-track{height:8px;border-radius:4px;background:#27272a;overflow:hidden}.mve-fill{height:100%;background:#e11d48;border-radius:4px}.mve-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06)}.mve-row-main{min-width:0;flex:1 1 220px}.mve-row-main a{color:#e4e4e7;text-decoration:none;font-weight:600}.mve-row-main a:hover{text-decoration:underline;color:#fb7185}.mve-sub{color:#a1a1aa;font-size:12px;word-break:break-word}.mve-acts{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}.mve-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px 12px;margin:8px 0}.mve-grid label{display:flex;flex-direction:column;gap:3px;color:#d4d4d8;font-size:12px}.mve-lib-panel input[type=text],.mve-lib-panel input[type=password],.mve-lib-panel input[type=number],.mve-lib-panel select,.mve-lib-panel textarea{box-sizing:border-box;width:100%;padding:5px 8px;border-radius:6px;border:1px solid rgba(255,255,255,.16);background:#27272a;color:#f4f4f5;font:inherit}.mve-lib-panel textarea{min-height:64px;resize:vertical}.mve-ck{display:inline-flex!important;flex-direction:row!important;align-items:center;gap:6px;margin-right:10px;cursor:pointer}.mve-ck input{accent-color:#e11d48}.mve-drop{border:1px dashed rgba(255,255,255,.28);border-radius:8px;padding:14px;text-align:center;color:#d4d4d8;cursor:pointer;margin:8px 0}.mve-drop.is-drag{border-color:#fb7185;background:rgba(225,29,72,.1)}.mve-pill{display:inline-block;padding:1px 6px;margin-left:6px;border-radius:10px;background:#e11d48;color:#fff;font-size:11px}.mve-muted{color:#a1a1aa;font-size:12px}.mve-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.mve-lib-panel textarea.mve-cmd{min-height:72px;margin-top:8px;font-family:ui-monospace,monospace;font-size:12px}`;

export type LibraryTab = 'dashboard' | 'collections' | 'follows' | 'subtitles' | 'sync';
export interface LibraryUiContext {
  getMovieMeta: () => MovieMeta | null;
  getSubtitleController: () => SubtitleTrackController | null;
  setModalRoot: (root: Element | null) => void;
  onStateChange?: () => void;
}
export interface LibraryUiHandle {
  openLibrary: (action?: LibraryToolbarAction) => void;
  closeLibrary: () => void;
  isOpen: () => boolean;
  refreshLauncher: () => void;
  mountFloatingLauncher: (show: boolean) => void;
  dispose: () => void;
}

interface MountedBadge { target: Element; badge: HTMLSpanElement; slug: string; movieId: string }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function inp(value: string, type = 'text'): HTMLInputElement { const i = el('input'); i.type = type; i.value = value; return i; }
function sel(options: ReadonlyArray<readonly [string, string]>, current: string): HTMLSelectElement {
  const s = el('select');
  for (const [v, label] of options) { const o = el('option', '', label); o.value = v; s.appendChild(o); }
  s.value = current;
  return s;
}
function lab(text: string, control: HTMLElement, inline = false): HTMLLabelElement {
  const l = el('label', inline ? 'mve-ck' : '', '');
  if (inline) l.append(control, document.createTextNode(text)); else l.append(document.createTextNode(text), control);
  return l;
}
function check(text: string, checked: boolean): HTMLInputElement {
  const i = inp('', 'checkbox'); i.checked = checked; return i;
}
function isSafeRel(path: string): boolean { return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\'); }
function safeMovieHref(slug: string): string { return `/${slug.replace(/[^a-z0-9_-]/gi, '')}`; }
function fmtDur(seconds: number): string {
  const min = Math.floor((Number.isFinite(seconds) && seconds > 0 ? seconds : 0) / 60);
  const h = Math.floor(min / 60);
  return h ? `${h} 小时 ${min % 60} 分` : `${min} 分钟`;
}
function fmtTime(ts: number): string { if (!ts) return '从未'; try { return new Date(ts).toLocaleString(); } catch { return String(ts); } }
function downloadText(fileName: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = el('a'); a.href = url; a.download = fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 140) || 'export.txt';
  (document.body ?? document.documentElement).appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function guessLang(name: string): string {
  const s = name.toLowerCase();
  return /zh|chs|cht|sc|tc|中/.test(s) ? 'zh' : /ja|jp|日/.test(s) ? 'ja' : /en/.test(s) ? 'en' : 'zh';
}

export function mountMovieCardBadges(options: { signal?: AbortSignal } = {}): (() => void) & { refresh: () => void } {
  const badges = new Map<Element, MountedBadge>();
  const pendingAdded = new Set<Element>();
  const dirtyTargets = new Set<Element>();
  let needsRemovalSweep = false;
  let frameId: number | null = null;
  let disposed = false;
  const localAbort = new AbortController();
  const view = window;
  type BadgeSnapshot = ReturnType<typeof getLibraryBadgeSnapshot>;

  const baseUrl = (): string => view.location.href;
  const linksIn = (node: Element): MovieCardLink[] => {
    const self = extractMovieCardLinkFromAnchor(node, baseUrl());
    const inner = extractMovieCardLinks(node, baseUrl());
    return self ? [self, ...inner] : inner;
  };
  const removeBadgeAt = (target: Element): void => {
    const existing = badges.get(target);
    if (!existing) return;
    existing.badge.remove();
    badges.delete(target);
  };
  const applyTarget = (target: Element, snapshot: BadgeSnapshot): void => {
    if (!target.isConnected || target.closest('.mve-lib-panel')) { removeBadgeAt(target); return; }
    let link: MovieCardLink | null = null;
    for (const candidate of linksIn(target)) {
      if (!candidate.anchor.closest('.mve-lib-panel')) { link = candidate; break; }
    }
    if (!link) { removeBadgeAt(target); return; }
    const labels: string[] = [];
    if (snapshot.collections[link.movieId]?.favorited) labels.push('已藏');
    else if (snapshot.history[link.movieId]) labels.push('已看');
    const isNew = snapshot.unreadIds.has(link.movieId);
    if (isNew) labels.push('新作');
    const text = labels.slice(0, 2).join('·');
    const existing = badges.get(target);
    if (!text) { removeBadgeAt(target); return; }
    if (existing) {
      existing.slug = link.slug;
      existing.movieId = link.movieId;
      if (existing.badge.textContent !== text) existing.badge.textContent = text;
      if (existing.badge.classList.contains('is-unread') !== isNew) existing.badge.classList.toggle('is-unread', isNew);
      return;
    }
    if (target instanceof HTMLElement && view.getComputedStyle(target).position === 'static') target.style.position = 'relative';
    const badge = el('span', `mve-card-badge${isNew ? ' is-unread' : ''}`, text);
    target.appendChild(badge);
    badges.set(target, { target, badge, slug: link.slug, movieId: link.movieId });
  };

  const flushIncremental = (): void => {
    if (disposed) return;
    const addedRoots = Array.from(pendingAdded);
    const targets = new Set<Element>(dirtyTargets);
    pendingAdded.clear();
    dirtyTargets.clear();
    const sweepRemovals = needsRemovalSweep;
    needsRemovalSweep = false;
    if (!addedRoots.length && !targets.size && !sweepRemovals) return;

    for (const root of addedRoots) {
      if (!root.isConnected || root.closest('.mve-lib-panel')) continue;
      for (const link of linksIn(root)) {
        if (link.anchor.closest('.mve-lib-panel')) continue;
        targets.add(link.anchor.closest('.thumbnail') ?? link.anchor);
      }
    }
    if (sweepRemovals) {
      for (const target of Array.from(badges.keys())) if (!target.isConnected) removeBadgeAt(target);
    }
    if (!targets.size) return;
    const snapshot = getLibraryBadgeSnapshot();
    for (const target of targets) applyTarget(target, snapshot);
  };

  const scheduleFrame = (): void => {
    if (disposed || frameId !== null) return;
    frameId = typeof view.requestAnimationFrame === 'function'
      ? view.requestAnimationFrame(() => { frameId = null; flushIncremental(); })
      : view.setTimeout(() => { frameId = null; flushIncremental(); }, 16);
  };
  const cancelFrame = (): void => {
    if (frameId === null) return;
    if (typeof view.cancelAnimationFrame === 'function') view.cancelAnimationFrame(frameId);
    else view.clearTimeout(frameId);
    frameId = null;
  };

  const reconcileAll = (invalidate: boolean): void => {
    if (disposed) return;
    cancelFrame();
    pendingAdded.clear();
    dirtyTargets.clear();
    needsRemovalSweep = false;
    if (invalidate) invalidateLibrarySnapshots();
    const targets = new Set<Element>(badges.keys());
    for (const link of extractMovieCardLinks(document, baseUrl())) {
      if (link.anchor.closest('.mve-lib-panel')) continue;
      targets.add(link.anchor.closest('.thumbnail') ?? link.anchor);
    }
    const snapshot = getLibraryBadgeSnapshot();
    for (const target of targets) applyTarget(target, snapshot);
  };
  const refresh = (): void => reconcileAll(true);
  const onPageshow = (): void => { if (!disposed) reconcileAll(true); };
  const onVisibilitychange = (): void => { if (!disposed && !document.hidden) reconcileAll(true); };

  const observer = new MutationObserver((records) => {
    if (disposed) return;
    for (const record of records) {
      if (record.type === 'attributes') {
        const node = record.target as Element | null;
        if (node && typeof node.closest === 'function') dirtyTargets.add(node.closest('.thumbnail') ?? node);
        continue;
      }
      const parent = record.target as Element | null;
      for (const node of record.removedNodes) {
        if (node.nodeType === 1 && (node as Element).classList.contains('mve-card-badge')) continue;
        needsRemovalSweep = true;
        if (parent && typeof parent.closest === 'function') {
          const cardTarget = parent.closest('.thumbnail')
            ?? (typeof parent.matches === 'function' && parent.matches('a[href]') ? parent : null);
          if (cardTarget) dirtyTargets.add(cardTarget);
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const element = node as Element;
        if (element.classList.contains('mve-card-badge')) continue;
        pendingAdded.add(element);
      }
    }
    if (needsRemovalSweep || pendingAdded.size || dirtyTargets.size) scheduleFrame();
  });

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    cancelFrame();
    observer.disconnect();
    localAbort.abort();
    options.signal?.removeEventListener('abort', cleanup);
    pendingAdded.clear();
    dirtyTargets.clear();
    needsRemovalSweep = false;
    for (const b of badges.values()) b.badge.remove();
    badges.clear();
  };

  options.signal?.addEventListener('abort', cleanup, { once: true });
  if (options.signal?.aborted) cleanup();
  if (!disposed) {
    view.addEventListener('pageshow', onPageshow, { signal: localAbort.signal });
    document.addEventListener('visibilitychange', onVisibilitychange, { signal: localAbort.signal });
    reconcileAll(false);
    if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  }
  return Object.assign(cleanup, { refresh });
}

export function createLibraryUi(ctx: LibraryUiContext): LibraryUiHandle {
  let launcher: HTMLButtonElement | null = null;
  let overlay: HTMLDivElement | null = null, panel: HTMLDivElement | null = null, warnBox: HTMLDivElement | null = null;
  let bodyBox: HTMLDivElement | null = null, statusBox: HTMLDivElement | null = null;
  let modalAbort: AbortController | null = null;
  let opAbort: AbortController | null = null;
  let opToken = 0;
  let activeTab: LibraryTab = 'dashboard', selectedPlaylistId: string | null = null, disposed = false;
  let remoteCandidates: RemoteSubtitleCandidate[] = [], remoteErrors: string[] = [], remoteQuery = '';
  let remoteSearching = false, remoteMountingUrl = '';

  function cancelAsyncOps(): void {
    opToken++;
    opAbort?.abort();
    opAbort = null;
    remoteSearching = false;
    remoteMountingUrl = '';
  }
  function beginAsyncOp(): { signal: AbortSignal; token: number } {
    cancelAsyncOps();
    opAbort = new AbortController();
    return { signal: opAbort.signal, token: opToken };
  }

  const tabFor = (a?: LibraryToolbarAction): LibraryTab =>
    a === 'favorite' ? 'collections' : a === 'follow' ? 'follows' : a === 'subtitle' ? 'subtitles' : a === 'sync' ? 'sync' : 'dashboard';
  const onSignal = (): AddEventListenerOptions | undefined => modalAbort ? { signal: modalAbort.signal } : undefined;

  function btn(label: string, onClick: () => void, active = false): HTMLButtonElement {
    const b = el('button', `mve-lib-btn${active ? ' is-active' : ''}`, label);
    b.type = 'button';
    b.addEventListener('click', onClick, onSignal());
    return b;
  }
  function section(parent: HTMLElement, title: string): HTMLElement {
    const s = el('section', 'mve-sec'); s.appendChild(el('h3', '', title)); parent.appendChild(s); return s;
  }
  function setStatus(msg: string): void { if (statusBox) statusBox.textContent = msg; }
  function notifyChange(): void { if (disposed) return; refreshLauncher(); ctx.onStateChange?.(); }

  function updateWarn(): void {
    if (!warnBox) return;
    const bytes = estimateStorageBytes();
    warnBox.hidden = bytes <= STORAGE_WARN_BYTES;
    warnBox.textContent = warnBox.hidden ? '' : `本地存储占用约 ${(bytes / 1048576).toFixed(2)} MiB，已超过 5 MiB 警戒线。建议导出备份后清理字幕缓存或精简笔记。`;
  }
  function refreshLauncher(): void {
    if (disposed || !launcher) return;
    const unread = countUnreadFollows();
    launcher.textContent = libraryButtonLabel(unread);
    launcher.classList.toggle('is-unread', unread > 0);
  }
  function mountFloatingLauncher(show: boolean): void {
    if (disposed) return;
    if (!show) { launcher?.remove(); launcher = null; return; }
    if (!launcher) {
      launcher = el('button', 'mve-float-launcher'); launcher.type = 'button';
      launcher.setAttribute('aria-label', '打开本地片库与观影看板');
      launcher.addEventListener('click', () => openLibrary('library'));
      (document.body ?? document.documentElement).appendChild(launcher);
    }
    refreshLauncher();
  }
  function closeLibrary(): void {
    if (!overlay) return;
    cancelAsyncOps();
    modalAbort?.abort(); modalAbort = null;
    overlay.remove(); overlay = null; panel = null; warnBox = null; bodyBox = null; statusBox = null;
    ctx.setModalRoot(null);
    notifyChange();
  }
  function openLibrary(action?: LibraryToolbarAction): void {
    if (disposed) return;
    activeTab = tabFor(action);
    if (overlay) { renderBody(); return; }
    const abort = new AbortController(); modalAbort = abort;
    overlay = el('div', 'mve-modal-backdrop'); overlay.setAttribute('data-mve-ui', 'library');
    panel = el('div', 'mve-lib-panel');
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', '本地片库');
    const head = el('div', 'mve-lib-head'); head.appendChild(el('h2', '', '本地片库 · 观影看板'));
    const close = el('button', 'mve-lib-btn', '关闭 ✕'); close.type = 'button';
    close.addEventListener('click', closeLibrary, { signal: abort.signal });
    head.appendChild(close);
    warnBox = el('div', 'mve-lib-warn'); warnBox.hidden = true;
    panel.append(head, warnBox); overlay.appendChild(panel);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeLibrary(); }, { signal: abort.signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLibrary(); }
    }, { capture: true, signal: abort.signal });
    (document.body ?? document.documentElement).appendChild(overlay);
    ctx.setModalRoot(overlay);
    renderBody();
  }

  function renderBody(): void {
    if (!panel || !warnBox) return;
    for (const child of Array.from(panel.children)) if (!child.classList.contains('mve-lib-head') && child !== warnBox) child.remove();
    const tabs = el('div', 'mve-lib-tabs');
    for (const [id, label] of [['dashboard', '观影看板'], ['collections', '收藏与片单'], ['follows', '追番关注'], ['subtitles', '字幕与导出'], ['sync', '云同步']] as const) {
      const b = el('button', activeTab === id ? 'is-active' : '', label); b.type = 'button';
      b.addEventListener('click', () => { if (activeTab !== id) { cancelAsyncOps(); activeTab = id; renderBody(); } }, onSignal());
      tabs.appendChild(b);
    }
    bodyBox = el('div', 'mve-lib-body'); statusBox = el('div', 'mve-lib-status'); statusBox.setAttribute('role', 'status');
    statusBox.textContent = '本地数据默认仅存本机；云同步仅在手动点击后执行。';
    panel.append(tabs, bodyBox, statusBox);
    try {
      if (activeTab === 'dashboard') renderDashboard(bodyBox);
      else if (activeTab === 'collections') renderCollections(bodyBox);
      else if (activeTab === 'follows') renderFollows(bodyBox);
      else if (activeTab === 'sync') renderSync(bodyBox);
      else renderSubtitles(bodyBox);
    } catch (err) { bodyBox.appendChild(el('p', 'mve-muted', `加载失败：${err instanceof Error ? err.message : String(err)}`)); }
    updateWarn();
  }

  function renderDashboard(root: HTMLElement): void {
    const daily = mergeDailyBuckets(loadRecentDailyBuckets());
    const stats = aggregateLibraryStats(loadHistoryMap(), loadCollectionsMap(false), daily);
    const cards = el('div', 'mve-stats');
    for (const [v, l] of [[fmtDur(stats.totalWatchedSec), '累计观影时长'], [String(stats.watchedCount), '累计观影部数'],
      [String(stats.favoritedCount), '当前收藏数'], [fmtDur(stats.last365Sec), '近 365 天观影']]) {
      const c = el('div', 'mve-stat'); c.append(el('b', '', v), el('span', '', l)); cards.appendChild(c);
    }
    root.appendChild(cards);
    const heatSec = section(root, '过去 365 天观影热力（4 档强度）');
    const heat = buildHeatmapData(daily), grid = el('div', 'mve-heat');
    for (let i = 0; i < heat.leadingEmpty; i++) grid.appendChild(el('i', 'pad'));
    for (const d of heat.days) { const cell = el('i', d.level ? `l${d.level}` : ''); cell.title = `${d.date}：${Math.round(d.seconds / 60)} 分钟`; grid.appendChild(cell); }
    const wrap = el('div', 'mve-heat-wrap'); wrap.appendChild(grid);
    const legend = el('div', 'mve-legend'); legend.appendChild(document.createTextNode('少'));
    for (const bg of ['#27272a', '#4c0519', '#be123c', '#fb7185']) {
      const sw = el('i'); sw.style.background = bg; legend.appendChild(sw);
    }
    legend.appendChild(document.createTextNode('多（≤30分 / ≤60分 / >60分）'));
    heatSec.append(wrap, legend);

    const rankGrid = el('div', 'mve-ranks');
    for (const [title, rows] of [['女优 Top 10', stats.topActresses], ['题材 Top 10', stats.topTags], ['厂牌 Top 10', stats.topMakers]] as const) {
      const box = el('div'); box.appendChild(el('div', 'mve-sub', title));
      if (!rows.length) box.appendChild(el('div', 'mve-muted', '暂无数据'));
      const max = Math.max(1, ...rows.map((r) => r.count));
      for (const r of rows) {
        const row = el('div', 'mve-rank'), name = el('span', 'mve-rank-name', r.label); name.title = r.label;
        const track = el('div', 'mve-track'), fill = el('div', 'mve-fill');
        fill.style.width = `${Math.max(4, Math.round(r.count / max * 100))}%`;
        track.appendChild(fill); row.append(name, track, el('span', 'mve-muted', String(r.count))); box.appendChild(row);
      }
      rankGrid.appendChild(box);
    }
    section(root, '女优 / 题材 / 厂牌 Top 10').appendChild(rankGrid);
  }

  function itemLikeCurrent(meta: MovieMeta): Parameters<typeof buildNfoXml>[0] {
    const col = getCollectionEntry(meta.movieId, false), hist = loadHistoryEntry(meta.movieId);
    return { title: col?.title || meta.title, movieId: meta.movieId, slug: col?.slug || meta.slug,
      maker: col?.maker || meta.maker || '', actresses: col?.actresses?.length ? col.actresses : meta.actresses,
      tags: col?.tags?.length ? col.tags : meta.tags, customTags: col?.customTags ?? [], rating: col?.rating ?? 0, note: col?.note ?? '', watchedSec: hist?.watchedSec ?? 0 };
  }
  function appendItemRow(parent: HTMLElement, item: Parameters<typeof buildNfoXml>[0] & { watched: boolean }): void {
    const row = el('div', 'mve-row'), main = el('div', 'mve-row-main'), a = el('a', '', item.title || item.movieId);
    a.href = safeMovieHref(item.slug); a.target = '_blank'; a.rel = 'noopener noreferrer';
    main.append(a, el('div', 'mve-sub', `${item.movieId}${item.rating ? ` · ★${item.rating}` : ''}${item.watched ? ` · 已看 ${fmtDur(item.watchedSec)}` : ''}${item.tags.length ? ` · ${item.tags.slice(0, 4).join(', ')}` : ''}`));
    const acts = el('div', 'mve-acts');
    acts.appendChild(btn('NFO', () => { triggerNfo(item.movieId, item); }));
    row.append(main, acts); parent.appendChild(row);
  }
  function triggerNfo(name: string, item: Parameters<typeof buildNfoXml>[0]): void {
    downloadText(`${name}.nfo`, buildNfoXml(item), 'application/xml');
    setStatus(`已导出 ${name}.nfo`);
  }

  function renderCollections(root: HTMLElement): void {
    const meta = ctx.getMovieMeta();
    if (meta) {
      const sec = section(root, '当前影片收藏与评分');
      sec.appendChild(el('div', 'mve-sub', meta.title));
      const existing = getCollectionEntry(meta.movieId, false);
      const favBtn = btn(existing?.favorited ? '★ 已收藏（点击取消）' : '☆ 加入收藏', () => {
        const cur = getCollectionEntry(meta.movieId, true)?.favorited ?? false;
        saveCollectionEntry(patchCollectionEntry(meta, { favorited: !cur }));
        setStatus(!cur ? '已加入收藏' : '已取消收藏'); renderBody(); notifyChange();
      }, Boolean(existing?.favorited));
      favBtn.style.margin = '6px 0';
      const ratingSel = sel([['0', '未评分 (0)'], ['1', '1 星'], ['2', '2 星'], ['3', '3 星'], ['4', '4 星'], ['5', '5 星']], String(Math.round(existing?.rating ?? 0)));
      const tagInp = inp((existing?.customTags ?? []).join(', ')), noteArea = el('textarea');
      noteArea.maxLength = 4000; noteArea.value = existing?.note ?? '';
      sec.appendChild(el('div', 'mve-grid'));
      sec.lastElementChild?.append(lab('评分', ratingSel), lab('自定义标签（逗号分隔）', tagInp));
      const noteLab = el('label', 'mve-muted', '私人笔记'); noteLab.appendChild(noteArea); sec.appendChild(noteLab);
      const acts = el('div', 'mve-acts');
      acts.appendChild(btn('保存评分/标签/笔记', () => {
        saveCollectionEntry(patchCollectionEntry(meta, { rating: clampRating(Number(ratingSel.value)),
          customTags: tagInp.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean), note: noteArea.value }));
        setStatus('收藏与笔记已保存'); updateWarn();
      }));
      if (existing) acts.appendChild(btn('软删除记录', () => {
        softDeleteCollection(meta.movieId); setStatus('已移出片库（保留同步墓碑标记）'); renderBody(); notifyChange();
      }));
      sec.appendChild(acts);
    }

    const allItems = loadLibraryItems(), plList = loadPlaylists();
    const plSec = section(root, '智能片单（仅存筛选规则，命中实时计算）');
    plSec.appendChild(btn('＋ 新建智能片单', () => {
      const id = `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      savePlaylists([...plList, { id, name: `智能片单 ${plList.length + 1}`, keyword: '', onlyFavorited: false, onlyWatched: false,
        minRating: 0, tags: [], actress: '', sort: 'updatedDesc', updatedAt: Date.now() }]);
      selectedPlaylistId = id; renderBody();
    }));
    const chips = el('div', 'mve-chips');
    for (const r of plList) chips.appendChild(btn(`${r.name}（${filterPlaylistItems(r, allItems).length}）`, () => { selectedPlaylistId = r.id; renderBody(); }, selectedPlaylistId === r.id));
    plSec.appendChild(chips);
    if (!plList.length) plSec.appendChild(el('div', 'mve-muted', '暂无智能片单。'));

    const selected = plList.find((p) => p.id === selectedPlaylistId) ?? plList[0];
    if (selected) {
      selectedPlaylistId = selected.id;
      const nameI = inp(selected.name), kwI = inp(selected.keyword), actI = inp(selected.actress), tagsI = inp(selected.tags.join(', '));
      const sortS = sel([['updatedDesc', '最近更新'], ['watchedDesc', '观影时长最多'], ['ratingDesc', '评分最高'], ['titleAsc', '标题 A-Z']], selected.sort);
      const minRS = sel([0, 1, 2, 3, 4, 5].map((n) => [String(n), `${n} 星以上`] as const), String(selected.minRating));
      const grid = el('div', 'mve-grid');
      grid.append(lab('名称', nameI), lab('关键词', kwI), lab('女优', actI), lab('标签（逗号分隔，全部匹配）', tagsI), lab('排序', sortS), lab('最低星级', minRS));
      plSec.appendChild(grid);
      const favC = check('', selected.onlyFavorited), watchC = check('', selected.onlyWatched);
      const ckRow = el('div'); ckRow.append(lab('仅收藏', favC, true), lab('仅已看', watchC, true)); plSec.appendChild(ckRow);
      const draft = (): PlaylistRule => ({ ...selected, name: nameI.value.trim() || selected.name, keyword: kwI.value,
        actress: actI.value, tags: tagsI.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        onlyFavorited: favC.checked, onlyWatched: watchC.checked, minRating: Number(minRS.value), sort: sortS.value as PlaylistRule['sort'], updatedAt: Date.now() });
      const acts = el('div', 'mve-acts');
      acts.append(btn('保存规则并刷新', () => { savePlaylists(plList.map((r) => r.id === selected.id ? draft() : r)); renderBody(); setStatus('智能片单规则已保存'); }),
        btn('删除该片单', () => { savePlaylists(plList.filter((r) => r.id !== selected.id)); selectedPlaylistId = null; renderBody(); }));
      plSec.appendChild(acts);
      const hits = filterPlaylistItems(draft(), allItems);
      plSec.appendChild(el('div', 'mve-muted', `实时命中 ${hits.length} 部（最多展示前 80 部）`));
      for (const item of hits.slice(0, 80)) appendItemRow(plSec, item);
    }

    const cols = Object.values(loadCollectionsMap(false)).sort((a, b) => Number(b.favorited) - Number(a.favorited) || b.updatedAt - a.updatedAt);
    const colSec = section(root, `收藏与评分记录（${cols.length}）`);
    if (!cols.length) colSec.appendChild(el('div', 'mve-muted', '还没有收藏记录。可在播放页工具栏点击「收藏/评分」添加。'));
    for (const c of cols.slice(0, 80)) {
      const row = el('div', 'mve-row'), main = el('div', 'mve-row-main'), a = el('a', '', `${c.favorited ? '★ ' : ''}${c.title || c.movieId}`);
      a.href = safeMovieHref(c.slug);
      main.append(a, el('div', 'mve-sub', `${c.movieId}${c.rating ? ` · ★${c.rating}` : ''}${c.customTags.length ? ` · ${c.customTags.join(', ')}` : ''}`));
      const acts = el('div', 'mve-acts');
      acts.append(btn(c.favorited ? '取消收藏' : '设为收藏', () => { saveCollectionEntry({ ...c, favorited: !c.favorited, updatedAt: Date.now(), deletedAt: undefined }); renderBody(); notifyChange(); }),
        btn('NFO', () => triggerNfo(c.movieId, { title: c.title, movieId: c.movieId, slug: c.slug, maker: c.maker, actresses: c.actresses, tags: c.tags, customTags: c.customTags, rating: c.rating, note: c.note, watchedSec: 0 })));
      row.append(main, acts); colSec.appendChild(row);
    }
  }

  function renderFollows(root: HTMLElement): void {
    const settings = loadSettings(), sec = section(root, '追番后台自动刷新');
    const autoI = check('', settings.followAutoRefresh);
    const cdS = sel(FOLLOW_COOLDOWN_HOURS.map((h) => [String(h), `${h} 小时`] as const), String(settings.followCooldownHours));
    autoI.addEventListener('change', () => { saveSettings({ ...loadSettings(), followAutoRefresh: autoI.checked }); setStatus('自动刷新设置已保存'); }, onSignal());
    cdS.addEventListener('change', () => { saveSettings({ ...loadSettings(), followCooldownHours: Number(cdS.value) }); setStatus('冷却周期已保存'); }, onSignal());
    const sRow = el('div'); sRow.append(lab('开启后台自动刷新', autoI, true), lab('冷却：', cdS, true)); sec.appendChild(sRow);

    const refreshBtn = btn(isFollowRefreshing() ? '正在刷新…' : '立即刷新追番', () => { void runRefresh(); });
    refreshBtn.disabled = isFollowRefreshing();
    const acts = el('div', 'mve-acts');
    acts.append(refreshBtn, btn('全部标为已读', () => { markAllFollowsRead(); notifyChange(); renderBody(); setStatus('全部追番已标为已读'); }));
    sec.appendChild(acts);
    const backoff = getFollowBackoffUntil();
    if (backoff > Date.now()) sec.appendChild(el('div', 'mve-muted', `接口限流/失败退避中，预计恢复：${new Date(backoff).toLocaleTimeString()}`));

    async function runRefresh(): Promise<void> {
      refreshBtn.disabled = true; refreshBtn.textContent = '正在刷新…';
      setStatus('正在串行低频刷新关注女优（请求间隔 ≥1.5s）…');
      const r = await refreshFollows({ manual: true, onProgress: (p) => setStatus(`正在检查 ${p.currentName ?? ''}（${Math.min(p.done + 1, p.total)}/${p.total}）`) });
      const msg: Record<string, string> = {
        completed: `刷新完成：检查 ${r.checked} 位，新增未读 ${r.newUnread} 部${r.failed ? `，失败 ${r.failed} 位` : ''}`,
        aborted: `遇到限流或服务异常（${r.reason ?? '网络错误'}），已立即中止并记录 30 分钟退避。`,
        locked: '其他标签页正在刷新追番，本次未重复发起。', backoff: '当前处于失败退避期，请稍后再试。',
        empty: '暂无关注的女优。', cooldown: '尚在冷却周期内。', disabled: '自动刷新已关闭。', cancelled: '刷新已取消。',
      };
      notifyChange();
      if (overlay && activeTab === 'follows') renderBody();
      setStatus(msg[r.status] ?? r.status);
    }

    const meta = ctx.getMovieMeta();
    if (meta?.actresses.length) {
      const chips = el('div', 'mve-chips'), follows = loadFollowsMap(false);
      for (const a of meta.actresses) {
        const active = Boolean(follows[a.slug] && !follows[a.slug].deletedAt);
        chips.appendChild(btn(active ? `已关注 ${a.name}` : `＋ 关注 ${a.name}`, () => {
          if (active) unfollowActress(a.slug);
          else followActress({ slug: a.slug, name: a.name, path: `/actresses/${encodeURIComponent(a.slug)}` });
          notifyChange(); renderBody();
        }, active));
      }
      section(root, '本片女优一键关注').appendChild(chips);
    }

    const listSec = section(root, '我的追番女优');
    const follows = Object.values(loadFollowsMap(false)).sort((a, b) => a.name.localeCompare(b.name));
    if (!follows.length) listSec.appendChild(el('div', 'mve-muted', '尚未关注任何女优。可在影片页点击「关注女优」添加。'));
    for (const f of follows) {
      const row = el('div', 'mve-row'), main = el('div', 'mve-row-main'), a = el('a', '', f.name);
      if (isSafeRel(f.path)) { a.href = f.path; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      if (f.unreadIds.length) a.appendChild(el('span', 'mve-pill', `${f.unreadIds.length} 未读`));
      main.append(a, el('div', 'mve-sub', `上次检查：${fmtTime(f.lastCheckedAt)} · 已知影片 ${f.knownIds.length} 部`));
      const ra = el('div', 'mve-acts');
      ra.append(btn('标为已读', () => { markFollowRead(f.slug); notifyChange(); renderBody(); }),
        btn('取消关注', () => { unfollowActress(f.slug); notifyChange(); renderBody(); }));
      row.append(main, ra); listSec.appendChild(row);
    }
  }

  function renderSubtitles(root: HTMLElement): void {
    const meta = ctx.getMovieMeta(), subCtl = ctx.getSubtitleController();
    const sec = section(root, '离线字幕导入与原生挂载');
    if (!meta || !subCtl) sec.appendChild(el('div', 'mve-muted', '离线字幕导入与偏移调节需在影片播放页使用。'));
    else {
      const state = subCtl.getState(), cacheCount = Object.keys(loadSubtitleCache()).length;
      sec.appendChild(el('div', 'mve-sub', `字幕缓存：${cacheCount} / 20 份（单份 ≤ 512 KiB，超出自动按 LRU 淘汰）`));
      const drop = el('div', 'mve-drop', '拖放 .vtt / .srt / .ass / .ssa 文件到这里（≤ 2 MiB），或点击选择文件');
      const fileI = inp('', 'file'); fileI.accept = '.vtt,.srt,.ass,.ssa'; fileI.style.display = 'none'; drop.appendChild(fileI);
      const handleFile = async (file: File | undefined): Promise<void> => {
        if (!file) return;
        if (file.size > SUBTITLE_FILE_MAX_BYTES) { setStatus('字幕文件超过 2 MiB 上限，未导入。'); return; }
        setStatus(`正在解析 ${file.name}…`);
        let message = '';
        try { const count = subCtl.loadContent(meta.movieId, file.name, await file.text(), guessLang(file.name)); message = `已挂载字幕 ${file.name}（${count} 条）并缓存。`; }
        catch (err) { message = `导入失败：${err instanceof Error ? err.message : String(err)}`; }
        if (overlay && activeTab === 'subtitles') renderBody();
        setStatus(message);
      };
      drop.addEventListener('click', (e) => { if (e.target !== fileI) fileI.click(); }, onSignal());
      fileI.addEventListener('change', () => { void handleFile(fileI.files?.[0]); fileI.value = ''; }, onSignal());
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-drag'); }, onSignal());
      drop.addEventListener('dragleave', () => drop.classList.remove('is-drag'), onSignal());
      drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('is-drag'); void handleFile(e.dataTransfer?.files?.[0]); }, onSignal());
      sec.appendChild(drop);

      if (state.cueCount > 0 && state.format) {
        sec.appendChild(el('div', 'mve-sub', `当前字幕：${state.fileName} · ${state.format.toUpperCase()} · ${state.cueCount} 条 · 偏移 ${state.offsetSec >= 0 ? '+' : ''}${state.offsetSec.toFixed(1)}s`));
        const offI = inp(String(state.offsetSec), 'number'); offI.step = '0.5'; offI.style.width = '86px';
        const controls = el('div', 'mve-acts');
        controls.append(btn(state.visible ? '隐藏字幕' : '显示字幕', () => { subCtl.setVisible(!state.visible); renderBody(); }, state.visible),
          btn('-0.5s', () => { subCtl.adjustOffset(-0.5); renderBody(); }), btn('+0.5s', () => { subCtl.adjustOffset(0.5); renderBody(); }),
          lab('偏移 ', offI, true), btn('应用', () => { subCtl.setOffset(Number(offI.value)); renderBody(); }),
          btn('卸载字幕', () => { subCtl.clear(false); renderBody(); setStatus('已卸载当前字幕（缓存保留）'); }),
          btn('删除本片字幕缓存', () => { subCtl.clear(true); renderBody(); setStatus('已删除本片字幕缓存'); }));
        sec.appendChild(controls);
      } else sec.appendChild(el('div', 'mve-muted', '当前未挂载本地字幕。导入后会自动记忆，下次播放本片自动恢复。'));
    }

    const onlineSec = section(root, '在线搜索字幕（SubtitleCat / AVSubtitles）');
    onlineSec.appendChild(el('div', 'mve-muted', '双源独立检索、互不影响；下载后经原生字幕轨挂载并自动缓存。'));
    const queryI = inp(remoteQuery || meta?.movieId || '');
    queryI.placeholder = '输入番号（如 SSIS-001）'; queryI.maxLength = 80; queryI.style.flex = '1 1 200px';
    const onlineActs = el('div', 'mve-acts');
    const searchBtn = btn(remoteSearching ? '搜索中…' : '在线搜索字幕', () => { void runSearch(); });
    searchBtn.disabled = remoteSearching;
    onlineActs.append(queryI, searchBtn);
    onlineSec.appendChild(onlineActs);
    for (const errText of remoteErrors) onlineSec.appendChild(el('div', 'mve-sub', errText));
    if (!meta || !subCtl) onlineSec.appendChild(el('div', 'mve-muted', '当前不在影片播放页，可搜索字幕；「挂载」需在播放页使用。'));
    if (!remoteCandidates.length && !remoteSearching) onlineSec.appendChild(el('div', 'mve-muted', '暂无候选字幕，输入番号后点击搜索。'));
    for (const cand of remoteCandidates.slice(0, 30)) {
      const row = el('div', 'mve-row'), main = el('div', 'mve-row-main');
      const a = el('a', '', cand.title || cand.fileName);
      a.href = cand.detailUrl; a.target = '_blank'; a.rel = 'noopener noreferrer';
      main.append(a, el('div', 'mve-sub', `${cand.fileName} · 语言 ${cand.lang} · 来源 ${cand.source === 'subtitlecat' ? 'SubtitleCat' : 'AVSubtitles'}`));
      const acts = el('div', 'mve-acts');
      const mountBtn = btn('挂载', () => { void runMount(cand); });
      mountBtn.disabled = !meta || !subCtl || remoteMountingUrl !== '';
      acts.appendChild(mountBtn); row.append(main, acts); onlineSec.appendChild(row);
    }

    async function runSearch(): Promise<void> {
      const q = queryI.value.trim();
      if (!q) { setStatus('请先输入要搜索的番号'); return; }
      const { signal, token } = beginAsyncOp();
      remoteQuery = q; remoteSearching = true;
      setStatus(`正在 SubtitleCat / AVSubtitles 搜索「${q}」…`);
      let message = '';
      try {
        const res = await searchRemoteSubtitles(q, { signal });
        if (signal.aborted || !overlay || token !== opToken || activeTab !== 'subtitles') return;
        remoteCandidates = res.candidates; remoteErrors = res.errors;
        message = remoteCandidates.length
          ? `找到 ${remoteCandidates.length} 个字幕候选${remoteErrors.length ? `（${remoteErrors.length} 个源搜索失败）` : ''}`
          : (remoteErrors.length ? remoteErrors.join('；') : '未找到匹配的字幕');
      } catch (err) {
        if (signal.aborted || !overlay || token !== opToken || activeTab !== 'subtitles') return;
        remoteCandidates = []; remoteErrors = [];
        message = `字幕搜索失败：${err instanceof Error ? err.message : String(err)}`;
      } finally {
        if (token === opToken) remoteSearching = false;
      }
      if (!signal.aborted && overlay && token === opToken && activeTab === 'subtitles') {
        renderBody();
        setStatus(message);
      }
    }

    async function runMount(cand: RemoteSubtitleCandidate): Promise<void> {
      const targetMeta = ctx.getMovieMeta(), ctl = ctx.getSubtitleController();
      if (!targetMeta || !ctl) { setStatus('挂载字幕需在影片播放页进行'); return; }
      const { signal, token } = beginAsyncOp();
      remoteMountingUrl = cand.downloadUrl;
      if (overlay && activeTab === 'subtitles') renderBody();
      setStatus(`正在从 ${cand.source === 'subtitlecat' ? 'SubtitleCat' : 'AVSubtitles'} 下载字幕…`);
      let message = '';
      try {
        const dl = await downloadRemoteSubtitle(cand, { signal });
        if (signal.aborted || !overlay || token !== opToken || activeTab !== 'subtitles') return;
        const stillMeta = ctx.getMovieMeta(), stillCtl = ctx.getSubtitleController();
        if (!stillMeta || stillMeta.movieId !== targetMeta.movieId || !stillCtl || stillCtl !== ctl) {
          message = '影片页面已切换，已取消本次挂载';
        } else {
          const count = stillCtl.loadContent(targetMeta.movieId, dl.fileName, dl.content, dl.lang);
          message = `已挂载 ${dl.fileName}（${count} 条）并写入字幕缓存`;
        }
      } catch (err) {
        if (signal.aborted || !overlay || token !== opToken || activeTab !== 'subtitles') return;
        message = `字幕下载/挂载失败：${err instanceof Error ? err.message : String(err)}`;
      } finally {
        if (token === opToken) remoteMountingUrl = '';
      }
      if (!signal.aborted && overlay && token === opToken && activeTab === 'subtitles') {
        renderBody();
        setStatus(message);
      }
    }

    const expSec = section(root, '本地导出与备份（不上传任何服务器）');
    const actions = el('div', 'mve-acts');
    actions.appendChild(btn('导出收藏 NFO 合集', () => {
      const items = loadLibraryItems().filter((i) => i.favorited);
      const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<movies>\n${items.map((it) => buildNfoXml(it).split('\n').slice(1, -1).join('\n')).join('\n')}\n</movies>\n`;
      downloadText('missav-favorites-nfo.xml', xml, 'application/xml');
      setStatus(`已导出 ${items.length} 条收藏的 NFO 合集`);
    }));
    if (meta) {
      const cmd = buildYtDlpCommand(new URL(safeMovieHref(meta.slug), window.location.origin).href);
      const cmdBox = el('textarea', 'mve-cmd'); cmdBox.readOnly = true; cmdBox.value = cmd ?? '';
      actions.append(btn('导出本片 NFO', () => triggerNfo(meta.movieId, itemLikeCurrent(meta))),
        btn('复制 yt-dlp 命令', () => {
          if (!cmd) { setStatus('当前影片链接不安全，未生成命令'); return; }
          cmdBox.value = cmd;
          if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(cmd).then(() => setStatus('yt-dlp 命令已复制到剪贴板'),
            () => { cmdBox.select(); setStatus('剪贴板受限，已选中命令文本，请手动复制'); });
          else { cmdBox.select(); setStatus('已选中命令文本，请手动复制'); }
        }));
      expSec.appendChild(actions); expSec.appendChild(cmdBox);
    } else expSec.appendChild(actions);

    const bRow = el('div', 'mve-acts'), importI = inp('', 'file'); importI.accept = 'application/json,.json'; importI.style.display = 'none';
    importI.addEventListener('change', () => {
      const file = importI.files?.[0]; importI.value = '';
      if (!file) return;
      if (file.size > 33554432) { setStatus('备份文件超过 32 MiB 上限'); return; }
      void file.text().then((text) => {
        try {
          const result = importBackupSnapshot(parseBackupSnapshot(text));
          notifyChange();
          if (overlay && activeTab === 'subtitles') renderBody();
          setStatus(`备份导入完成：更新收藏 ${result.collections} 项、追番 ${result.follows} 项，片单与历史已合并。`);
        } catch (err) { setStatus(`导入失败：${err instanceof SyntaxError ? 'JSON 格式不正确' : err instanceof Error ? err.message : String(err)}`); }
      });
    }, onSignal());
    bRow.append(btn('导出 JSON 备份', () => {
      downloadText(`missav-enhance-backup-${new Date().toISOString().slice(0, 10)}.json`, serializeBackupSnapshot(createBackupSnapshot()), 'application/json');
      setStatus('JSON 备份已导出（含 tombstone 标记，供后续 WebDAV 同步复用）');
    }), btn('导入 JSON 备份', () => importI.click()));
    bRow.appendChild(importI); expSec.appendChild(bRow);
  }

  function renderSync(root: HTMLElement): void {
    const cfg = loadWebdavConfig();
    const sec = section(root, '坚果云 WebDAV 双向同步（仅手动触发，无后台定时同步）');
    sec.appendChild(el('div', 'mve-muted', '邮箱与应用专用密码仅存于本地独立 GM 键，绝不写入备份快照、导出文件或日志，也不会自动回填到页面输入框。请在坚果云安全设置中生成应用专用密码。'));
    // Never prefill saved password back into page DOM input.value.
    const endpointI = inp(cfg.endpointUrl), remoteI = inp(cfg.remotePath), userI = inp(cfg.username), passI = inp('', 'password');
    passI.autocomplete = 'new-password'; userI.autocomplete = 'username';
    endpointI.placeholder = DEFAULT_WEBDAV_ENDPOINT; remoteI.placeholder = '可选：自定义远程目录或文件名';
    passI.placeholder = cfg.password ? '已保存（留空保持不变，输入可覆盖）' : '请输入坚果云应用专用密码';
    modalAbort?.signal.addEventListener('abort', () => { passI.value = ''; }, { once: true });
    const grid = el('div', 'mve-grid');
    grid.append(lab('WebDAV 地址', endpointI), lab('远程路径（可选）', remoteI), lab('坚果云邮箱', userI), lab('应用专用密码', passI));
    sec.appendChild(grid);

    const info = el('div', 'mve-sub'); info.style.marginTop = '8px';
    const updateInfo = (): void => {
      const m = loadWebdavSyncMeta();
      const st = m.lastStatus === 'success' ? '成功' : m.lastStatus === 'error' ? '失败' : m.lastStatus === 'never' ? '从未同步' : m.lastStatus;
      info.textContent = `上次同步时间：${fmtTime(m.lastSyncAt)} · 状态：${st}${m.lastError ? ` · ${m.lastError}` : ''}`;
    };
    updateInfo(); sec.appendChild(info);

    const acts = el('div', 'mve-acts'); acts.style.marginTop = '8px';
    let busy = false;
    const resolveDraft = (): Parameters<typeof saveWebdavConfig>[0] => {
      const stored = loadWebdavConfig();
      const nextPass = passI.value || stored.password;
      passI.value = '';
      passI.placeholder = nextPass ? '已保存（留空保持不变，输入可覆盖）' : '请输入坚果云应用专用密码';
      return { endpointUrl: endpointI.value, remotePath: remoteI.value, username: userI.value, password: nextPass };
    };
    const setBusy = (b: boolean): void => { busy = b; saveBtn.disabled = testBtn.disabled = syncBtn.disabled = b; };
    const saveBtn = btn('保存配置', () => {
      if (busy) return;
      saveWebdavConfig(resolveDraft()); setStatus('WebDAV 配置已保存到本地独立存储');
    });
    const testBtn = btn('测试连接', () => {
      if (busy) return;
      const { signal, token } = beginAsyncOp();
      const config = resolveDraft();
      setBusy(true); saveWebdavConfig(config); setStatus('正在测试坚果云 WebDAV 连接…');
      void testWebdavConnection({ config, signal })
        .then((r) => { if (!signal.aborted && overlay && token === opToken && activeTab === 'sync') { setStatus(r.message); updateInfo(); } })
        .catch((err) => { if (!signal.aborted && overlay && token === opToken && activeTab === 'sync') setStatus(`连接测试异常：${err instanceof Error ? err.message : String(err)}`); })
        .finally(() => { if (token === opToken) setBusy(false); });
    });
    const syncBtn = btn('立即双向同步', () => {
      if (busy) return;
      const { signal, token } = beginAsyncOp();
      const config = resolveDraft();
      setBusy(true); saveWebdavConfig(config); setStatus('正在双向同步（拉取远端合并 → 条件 PUT 上传）…');
      void syncWithWebdav({ config, signal })
        .then((r) => { if (!signal.aborted && overlay && token === opToken && activeTab === 'sync') { updateInfo(); setStatus(r.message); notifyChange(); } })
        .catch((err) => { if (!signal.aborted && overlay && token === opToken && activeTab === 'sync') setStatus(`同步异常：${err instanceof Error ? err.message : String(err)}`); })
        .finally(() => { if (token === opToken) setBusy(false); });
    });
    acts.append(saveBtn, testBtn, syncBtn); sec.appendChild(acts);
  }

  return {
    openLibrary, closeLibrary, isOpen: () => overlay !== null, refreshLauncher, mountFloatingLauncher,
    dispose(): void { if (disposed) return; disposed = true; closeLibrary(); cancelAsyncOps(); launcher?.remove(); launcher = null; },
  };
}

export function shouldMountListBadges(pathname: string): boolean { return !isMoviePage(pathname); }
