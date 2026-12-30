import { toSafeHttpUrl } from '@my-userscripts/shared';
import {
  loadAdvancedSearch, loadAllComments, loadComments, loadFc2Catalog, loadFc2Detail,
  loadMagnets, loadPlayback, loadRelated, loadTop250, SOURCE_INFO,
  type AdvancedQuery, type MagnetSourceId,
} from './features';
import { filterRows, localPage, type RowFilters } from './parse';
import type { AccessState, FeatureId, FeatureResult, PageContext, PageInfo, RowItem } from './types';

const FEATURES: FeatureId[] = ['fc2', 'playback', 'top250', 'comments', 'related', 'advanced', 'magnet'];

export const PANEL_STYLE = `
.jdb-lite-root { all: initial; font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 13px; color: #1f2937; }
.jdb-lite-root * { box-sizing: border-box; }
.jdb-lite-fab { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; border: 0; border-radius: 999px; padding: 10px 16px; background: #2563eb; color: #fff; font: 600 13px/1.2 inherit; cursor: pointer; box-shadow: 0 6px 18px rgba(0,0,0,.25); }
.jdb-lite-fab:hover { background: #1d4ed8; }
.jdb-lite-panel { position: fixed; right: 16px; bottom: 64px; z-index: 2147483000; width: min(840px, calc(100vw - 32px)); max-height: min(82vh, 760px); display: flex; flex-direction: column; background: #fff; color: #1f2937; border: 1px solid #d1d5db; border-radius: 12px; box-shadow: 0 12px 36px rgba(0,0,0,.28); overflow: hidden; }
.jdb-lite-panel[hidden], .jdb-lite-section[hidden] { display: none !important; }
.jdb-lite-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: #f3f4f6; border-bottom: 1px solid #e5e7eb; }
.jdb-lite-head strong { font-size: 14px; }
.jdb-lite-head-actions { display: flex; gap: 6px; }
.jdb-lite-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 10px; border-bottom: 1px solid #e5e7eb; background: #fafafa; }
.jdb-lite-tab { border: 1px solid transparent; border-radius: 6px; padding: 6px 10px; background: transparent; color: #374151; font: inherit; cursor: pointer; }
.jdb-lite-tab[aria-selected="true"] { background: #dbeafe; border-color: #93c5fd; color: #1d4ed8; font-weight: 600; }
.jdb-lite-body { padding: 10px 14px 14px; overflow: auto; flex: 1; }
.jdb-lite-section { display: flex; flex-direction: column; gap: 10px; }
.jdb-lite-intro { color: #4b5563; line-height: 1.5; margin: 0; }
.jdb-lite-controls { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 8px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; }
.jdb-lite-controls input[type="text"], .jdb-lite-controls input[type="date"], .jdb-lite-controls input[type="number"], .jdb-lite-controls select { border: 1px solid #d1d5db; border-radius: 6px; padding: 5px 8px; font: inherit; background: #fff; color: #1f2937; }
.jdb-lite-controls input[type="text"] { flex: 1 1 180px; min-width: 120px; }
.jdb-lite-btn { border: 1px solid #d1d5db; border-radius: 6px; padding: 5px 10px; background: #fff; color: #1f2937; font: inherit; cursor: pointer; }
.jdb-lite-btn:hover { background: #f3f4f6; }
.jdb-lite-btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.jdb-lite-btn-primary:hover { background: #1d4ed8; }
.jdb-lite-btn:disabled { opacity: .5; cursor: not-allowed; }
.jdb-lite-check { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.jdb-lite-status { padding: 6px 8px; border-radius: 6px; background: #f3f4f6; color: #374151; line-height: 1.45; }
.jdb-lite-status[data-state="login"], .jdb-lite-status[data-state="vip"], .jdb-lite-status[data-state="blocked"], .jdb-lite-status[data-state="error"] { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
.jdb-lite-status[data-state="ok"] { background: #ecfdf5; color: #065f46; }
.jdb-lite-source { font-weight: 600; }
.jdb-lite-scope { display: block; margin-top: 3px; color: #4b5563; font-size: 12px; }
.jdb-lite-list { display: flex; flex-direction: column; gap: 6px; }
.jdb-lite-row { display: flex; gap: 10px; padding: 8px; border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; align-items: flex-start; }
.jdb-lite-cover { width: 56px; height: 80px; object-fit: cover; border-radius: 4px; background: #f3f4f6; flex: 0 0 auto; }
.jdb-lite-row-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.jdb-lite-row-title { font-weight: 600; overflow-wrap: anywhere; }
.jdb-lite-row-title a { color: #1d4ed8; text-decoration: none; }
.jdb-lite-row-title a:hover { text-decoration: underline; }
.jdb-lite-row-meta { color: #6b7280; font-size: 12px; overflow-wrap: anywhere; }
.jdb-lite-row-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.jdb-lite-tag { padding: 1px 6px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-size: 11px; }
.jdb-lite-content { white-space: pre-wrap; overflow-wrap: anywhere; color: #374151; }
.jdb-lite-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.jdb-lite-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 4px; color: #4b5563; }
.jdb-lite-empty { padding: 16px; text-align: center; color: #6b7280; border: 1px dashed #d1d5db; border-radius: 8px; }
.jdb-lite-copy { border: 1px solid #bfdbfe; background: #eff6ff; color: #1d4ed8; border-radius: 6px; padding: 4px 8px; font: inherit; cursor: pointer; }
.jdb-lite-copy:hover { background: #dbeafe; }
@media (max-width: 600px) { .jdb-lite-panel { right: 8px; left: 8px; bottom: 60px; width: auto; } .jdb-lite-cover { width: 44px; height: 62px; } }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function mkButton(label: string, onClick: () => void, className = 'jdb-lite-btn'): HTMLButtonElement {
  const btn = el('button', className, label);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function mkSelect(options: Array<[string, string]>, onChange: (value: string) => void): HTMLSelectElement {
  const sel = el('select');
  for (const [value, label] of options) {
    const opt = el('option', undefined, label);
    opt.value = value;
    sel.appendChild(opt);
  }
  if (options.length) sel.value = options[0][0];
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

function mkInput(placeholder: string, onChange?: (value: string) => void): HTMLInputElement {
  const input = el('input');
  input.type = 'text';
  input.placeholder = placeholder;
  if (onChange) input.addEventListener('change', () => onChange(input.value));
  return input;
}

function copyMagnet(text: string, onDone: (ok: boolean) => void): void {
  let ok = false;
  try {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text');
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => onDone(true), () => onDone(false));
    return;
  }
  onDone(ok);
}

/** Render a single row with strictly safe DOM/safe http(s) links. */
function renderRow(
  row: RowItem,
  allowCopy: boolean,
  onCopy: (btn: HTMLButtonElement, magnet: string) => void,
): HTMLElement {
  const wrap = el('div', 'jdb-lite-row');
  if (row.cover) {
    const safe = toSafeHttpUrl(row.cover);
    if (safe) {
      const img = el('img', 'jdb-lite-cover');
      img.src = safe;
      img.alt = row.title.slice(0, 80);
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      wrap.appendChild(img);
    }
  }
  const main = el('div', 'jdb-lite-row-main');
  const title = el('div', 'jdb-lite-row-title');
  const displayTitle = !row.magnet && row.code && !row.title.includes(row.code)
    ? row.code + ' · ' + row.title
    : row.title;
  const safeHref = row.href ? toSafeHttpUrl(row.href) : null;
  if (safeHref) {
    const link = el('a', undefined, displayTitle);
    link.href = safeHref;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    title.appendChild(link);
  } else {
    title.textContent = displayTitle;
  }
  main.appendChild(title);
  const metaParts = [row.meta, row.extra].filter(Boolean);
  if (metaParts.length) main.appendChild(el('div', 'jdb-lite-row-meta', metaParts.join(' · ')));
  if (row.content) main.appendChild(el('div', 'jdb-lite-content', row.content));
  if (row.tags.length) {
    const tags = el('div', 'jdb-lite-row-tags');
    for (const tag of row.tags.slice(0, 14)) tags.appendChild(el('span', 'jdb-lite-tag', tag));
    main.appendChild(tags);
  }
  if (row.magnet && allowCopy) {
    const magnet = row.magnet;
    const actions = el('div', 'jdb-lite-actions');
    const btn = mkButton('复制磁力（纯文本）', () => onCopy(btn, magnet), 'jdb-lite-copy');
    actions.appendChild(btn);
    main.appendChild(actions);
  }
  wrap.appendChild(main);
  return wrap;
}

type QueryLoader = (page: number, signal: AbortSignal) => Promise<FeatureResult>;

interface TabState {
  section: HTMLElement;
  status: HTMLElement;
  list: HTMLElement;
  pager: HTMLElement;
  controls: HTMLElement;
  abort: AbortController | null;
  result: FeatureResult | null;
  query: QueryLoader | null;
  batchQuery: QueryLoader | null;
  page: number;
  loading: boolean;
  filters: RowFilters;
  syncContext?: (ctx: PageContext) => void;
  resetFilters?: () => void;
}

export interface PanelOptions {
  getContext: () => PageContext;
  initialFeature?: FeatureId;
  onClose?: () => void;
}

const defaultFilters = (): RowFilters => ({ keyword: '', onlyHd: false, onlySubtitle: false, minScore: 0, sort: 'default' });
const contextSignature = (ctx: PageContext): string =>
  [ctx.movieId, ctx.carNum, ctx.searchKeyword, ctx.fc2Id, ctx.pathname].map((v) => v ?? '').join('\u0001');

export class LitePanel {
  readonly root: HTMLElement;
  readonly fab: HTMLButtonElement;
  readonly panel: HTMLElement;
  private tabs = new Map<FeatureId, TabState>();
  private active: FeatureId = 'fc2';
  private ctxBanner: HTMLElement;
  private ctx: PageContext;
  private contextKey: string;
  private getContextFn: () => PageContext;
  private onClose?: () => void;
  private copyTimers = new Map<HTMLButtonElement, number>();
  private closed = false;

  constructor(options: PanelOptions) {
    this.getContextFn = options.getContext;
    this.ctx = options.getContext();
    this.contextKey = contextSignature(this.ctx);
    this.onClose = options.onClose;

    this.root = el('div', 'jdb-lite-root');
    this.root.id = 'javdb-lite-root';
    this.fab = mkButton('JavDB Lite', () => this.toggle(), 'jdb-lite-fab');
    this.fab.setAttribute('aria-label', '打开或关闭 JavDB Lite 七项增强面板');
    this.panel = el('section', 'jdb-lite-panel');
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'JavDB Lite 七项增强');
    this.panel.hidden = true;

    const head = el('div', 'jdb-lite-head');
    head.appendChild(el('strong', undefined, 'JavDB Lite · 普通用户七项增强'));
    const actions = el('div', 'jdb-lite-head-actions');
    actions.appendChild(mkButton('关闭', () => this.close()));
    head.appendChild(actions);

    this.ctxBanner = el('div', 'jdb-lite-status');
    const tabBar = el('div', 'jdb-lite-tabs');
    tabBar.setAttribute('role', 'tablist');
    const body = el('div', 'jdb-lite-body');

    for (const id of FEATURES) {
      const tab = mkButton(SOURCE_INFO[id].title, () => this.select(id), 'jdb-lite-tab');
      tab.setAttribute('role', 'tab');
      tab.dataset.feature = id;
      tabBar.appendChild(tab);
      const state = this.buildSection(id);
      state.section.hidden = true;
      body.appendChild(state.section);
      this.tabs.set(id, state);
    }

    this.panel.append(head, this.ctxBanner, tabBar, body);
    this.root.append(this.fab, this.panel);
    (document.body ?? document.documentElement).appendChild(this.root);
    this.refreshContext(this.ctx);
    this.select(this.active);
    if (options.initialFeature) this.open(options.initialFeature);
  }

  private buildSection(id: FeatureId): TabState {
    const section = el('div', 'jdb-lite-section');
    section.dataset.section = id;
    section.appendChild(el('p', 'jdb-lite-intro', SOURCE_INFO[id].intro));
    const controls = el('div', 'jdb-lite-controls');
    const status = el('div', 'jdb-lite-status');
    const list = el('div', 'jdb-lite-list');
    const pager = el('div', 'jdb-lite-pager');
    section.append(controls, status, list, pager);
    const state: TabState = {
      section, status, list, pager, controls,
      abort: null, result: null, query: null, batchQuery: null,
      page: 1, loading: false, filters: defaultFilters(),
    };
    this.buildControls(id, state);
    return state;
  }

  private buildControls(id: FeatureId, state: TabState): void {
    const c = state.controls;

    if (id === 'fc2') {
      const input = mkInput('FC2 编号（如 1234567 / FC2-1234567）');
      input.value = this.ctx.fc2Id ?? '';
      state.syncContext = (ctx) => { input.value = ctx.fc2Id ?? ''; };
      c.append(input, mkButton('查详情', () => {
        const value = input.value;
        this.submitQuery(id, (_page, signal) => loadFc2Detail(value, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));
      const catKw = mkInput('公开目录关键词 / 编号');
      c.append(catKw, mkButton('公开目录', () => {
        const value = catKw.value;
        this.submitQuery(id, (page, signal) => loadFc2Catalog(value, page, signal));
      }));
    }

    if (id === 'playback') {
      const mode = mkSelect([['playback', '热播榜（账号权限）'], ['public', '公开分类影片榜（有码，非热播）']], () => {});
      const period = mkSelect([['daily', '日榜'], ['weekly', '周榜'], ['monthly', '月榜']], () => {});
      c.append(mode, period, mkButton('加载榜单', () => {
        const modeValue = mode.value as 'playback' | 'public';
        const periodValue = period.value;
        this.submitQuery(id, (page, signal) => loadPlayback(periodValue, modeValue, page, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));
      this.attachLocalFilters(id, state);
    }

    if (id === 'top250') {
      const year = new Date().getFullYear();
      const options: Array<[string, string]> = [['all', '全部年份'], ['0', '分类 0'], ['1', '分类 1'], ['2', '分类 2'], ['3', '分类 3']];
      for (let y = year; y >= year - 6; y--) options.splice(1, 0, [`y${y}`, `${y} 年`]);
      const sel = mkSelect(options, () => {});
      c.append(sel, mkButton('加载 TOP250', () => {
        const selection = sel.value;
        this.submitQuery(id, (page, signal) => loadTop250(selection, page, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));
      this.attachLocalFilters(id, state);
    }

    if (id === 'comments') {
      const input = mkInput('JavDB 影片 ID（详情页自动填入）');
      input.value = this.ctx.movieId ?? '';
      state.syncContext = (ctx) => { input.value = ctx.movieId ?? ''; };
      c.append(input, mkButton('第 1 页', () => {
        const movieId = input.value.trim();
        this.submitQuery(
          id,
          (page, signal) => loadComments(movieId, page, signal),
          (page, signal) => loadAllComments(movieId, page, signal),
        );
      }, 'jdb-lite-btn jdb-lite-btn-primary'), mkButton('连续加载（最多 10 页）', () => {
        const movieId = input.value.trim();
        const batchLoader: QueryLoader = (page, signal) => loadAllComments(movieId, page, signal);
        this.submitQuery(id, batchLoader, batchLoader);
      }));
      this.attachLocalFilters(id, state);
    }

    if (id === 'related') {
      const input = mkInput('JavDB 影片 ID（详情页自动填入）');
      input.value = this.ctx.movieId ?? '';
      state.syncContext = (ctx) => { input.value = ctx.movieId ?? ''; };
      c.append(input, mkButton('加载相关清单', () => {
        const movieId = input.value.trim();
        this.submitQuery(id, (page, signal) => loadRelated(movieId, page, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));
      const kw = mkInput('筛选清单名称');
      kw.addEventListener('input', () => {
        state.filters.keyword = kw.value;
        this.renderCurrentRows(id);
      });
      state.resetFilters = () => { kw.value = ''; };
      c.append(kw);
    }

    if (id === 'advanced') {
      const q = mkInput('关键词 / 番号');
      q.value = this.ctx.searchKeyword;
      q.title = '原生进阶检索关键词参数 q（不是 keyword）；填写关键词时带 qm=all';
      state.syncContext = (ctx) => { q.value = ctx.searchKeyword; };
      const type = mkSelect([
        ['censored', '有码（默认）'],
        ['uncensored', '无码'],
        ['western', '欧美'],
        ['fc2', 'FC2'],
        ['anime', '动漫'],
      ], () => {});
      type.title = '原生进阶检索分区 type=0有码/1无码/2欧美/3FC2/4动漫（默认有码，无全分区选项）';
      const from = el('input');
      from.type = 'date';
      from.title = '发行起始日期（released_start，服务端）';
      const to = el('input');
      to.type = 'date';
      to.title = '发行结束日期（released_end，服务端）';
      const score = mkSelect([['0', '不限评分'], ['3', '≥ 3 分'], ['4', '≥ 4 分'], ['4.5', '≥ 4.5 分']], () => {});
      score.title = '服务端最低评分（score_min）';
      const sort = mkSelect([['default', '相关度（sb=0）'], ['date', '按发布日期（sb=1）']], () => {});
      sort.title = '服务端排序参数 sb：0 相关度，1 发布日期';
      const sub = el('label', 'jdb-lite-check');
      const subBox = el('input');
      subBox.type = 'checkbox';
      sub.append(subBox, document.createTextNode('仅中字/字幕'));
      const mag = el('label', 'jdb-lite-check');
      const magBox = el('input');
      magBox.type = 'checkbox';
      mag.append(magBox, document.createTextNode('仅含磁链'));
      const buildQuery = (): AdvancedQuery => ({
        q: q.value, type: type.value, dateFrom: from.value, dateTo: to.value,
        minScore: Number(score.value) || 0, subtitleOnly: subBox.checked, magnetOnly: magBox.checked,
        sort: sort.value as AdvancedQuery['sort'],
      });
      c.append(q, type, from, to, score, sort, sub, mag, mkButton('组合搜索', () => {
        const snapshot = buildQuery();
        this.submitQuery(id, (page, signal) => loadAdvancedSearch(snapshot, page, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));
    }

    if (id === 'magnet') {
      const kw = mkInput('番号 / 关键词（如 ABP-001）');
      kw.value = this.ctx.carNum ?? '';
      state.syncContext = (ctx) => { kw.value = ctx.carNum ?? ''; };
      const boxes: Array<[MagnetSourceId, string]> = [
        ['javdb', 'JavDB 本站'], ['sukebei', 'Sukebei'], ['u9a9', 'U9A9'], ['u3c3', 'U3C3'],
      ];
      const checks = new Map<MagnetSourceId, HTMLInputElement>();
      for (const [sid, label] of boxes) {
        const lab = el('label', 'jdb-lite-check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = sid !== 'u3c3';
        lab.append(box, document.createTextNode(label));
        checks.set(sid, box);
        c.appendChild(lab);
      }
      const onQueryControlEdit = () => {
        if (state.result || state.loading) {
          this.clearTabData(id, '磁力来源或关键词已修改，旧结果与翻页已失效，请重新点击「搜索磁力」。');
        }
      };
      kw.addEventListener('input', onQueryControlEdit);
      for (const box of checks.values()) box.addEventListener('change', onQueryControlEdit);

      const selectedSources = (): MagnetSourceId[] => [...checks.entries()].filter(([, b]) => b.checked).map(([sid]) => sid);
      c.append(kw, mkButton('搜索磁力', () => {
        const keywordValue = kw.value;
        const sourcesSnapshot = selectedSources();
        const movieIdSnapshot = this.ctx.movieId;
        this.submitQuery(id, (page, signal) => loadMagnets(keywordValue, sourcesSnapshot, page, movieIdSnapshot, signal));
      }, 'jdb-lite-btn jdb-lite-btn-primary'));

      const localKw = mkInput('结果内关键词');
      localKw.addEventListener('input', () => {
        state.filters.keyword = localKw.value;
        this.renderCurrentRows(id);
      });
      c.append(localKw);
      const hd = el('label', 'jdb-lite-check');
      const hdBox = el('input');
      hdBox.type = 'checkbox';
      hd.append(hdBox, document.createTextNode('仅高清'));
      const sub = el('label', 'jdb-lite-check');
      const subBox = el('input');
      subBox.type = 'checkbox';
      sub.append(subBox, document.createTextNode('仅中字/字幕'));
      c.append(hd, sub);
      hdBox.addEventListener('change', () => { state.filters.onlyHd = hdBox.checked; this.renderCurrentRows(id); });
      subBox.addEventListener('change', () => { state.filters.onlySubtitle = subBox.checked; this.renderCurrentRows(id); });
      state.resetFilters = () => { localKw.value = ''; hdBox.checked = false; subBox.checked = false; };
    }
  }

  private attachLocalFilters(id: FeatureId, state: TabState): void {
    const c = state.controls;
    const kw = mkInput('结果内关键词');
    kw.addEventListener('input', () => { state.filters.keyword = kw.value; this.renderCurrentRows(id); });
    const sort = mkSelect([['default', '默认顺序'], ['score', '评分高→低'], ['date', '日期新→旧']], () => {
      state.filters.sort = sort.value as RowFilters['sort'];
      this.renderCurrentRows(id);
    });
    const minScore = mkSelect([['0', '不限评分'], ['3', '≥ 3 分'], ['4', '≥ 4 分']], () => {
      state.filters.minScore = Number(minScore.value) || 0;
      this.renderCurrentRows(id);
    });
    const sub = el('label', 'jdb-lite-check');
    const subBox = el('input');
    subBox.type = 'checkbox';
    sub.append(subBox, document.createTextNode('仅含字幕'));
    subBox.addEventListener('change', () => { state.filters.onlySubtitle = subBox.checked; this.renderCurrentRows(id); });
    state.resetFilters = () => { kw.value = ''; sort.value = 'default'; minScore.value = '0'; subBox.checked = false; };
    c.append(kw, sort, minScore, sub);
  }

  refreshContext(ctx?: PageContext): void {
    const next = ctx ?? this.getContextFn();
    const nextKey = contextSignature(next);
    const changed = nextKey !== this.contextKey;
    this.ctx = next;
    this.contextKey = nextKey;
    const parts = ['当前页仅用于自动填充影片 ID / 番号，不自动请求额外数据。'];
    if (this.ctx.movieId) parts.push(`影片 ID：${this.ctx.movieId}`);
    if (this.ctx.carNum) parts.push(`番号：${this.ctx.carNum}`);
    if (this.ctx.fc2Id) parts.push(`FC2：${this.ctx.fc2Id}`);
    this.ctxBanner.textContent = parts.join(' · ');

    if (!changed) return;
    this.clearCopyTimers();
    for (const [id, state] of this.tabs) {
      const hadActivity = Boolean(state.result || state.query || state.loading);
      state.abort?.abort();
      state.abort = null;
      state.loading = false;
      state.result = null;
      state.query = null;
      state.batchQuery = null;
      state.page = 1;
      state.filters = defaultFilters();
      state.resetFilters?.();
      state.syncContext?.(next);
      state.list.replaceChildren();
      state.pager.replaceChildren();
      if (hadActivity) {
        this.setStatus(state, 'empty', SOURCE_INFO[id].title, '页面上下文已切换，已取消未完成请求并清空旧结果；确认输入后重新查询。');
      }
    }
  }

  /** Abort active work when entering BFCache or leaving, without tearing down a BFCache-preservable tree. */
  abortPending(): void {
    this.clearCopyTimers();
    for (const [id, state] of this.tabs) {
      if (!state.abort) continue;
      state.abort.abort();
      state.abort = null;
      state.loading = false;
      state.result = null;
      state.query = null;
      state.batchQuery = null;
      state.list.replaceChildren();
      state.pager.replaceChildren();
      this.setStatus(state, 'empty', SOURCE_INFO[id].title, '读取已中断（页面离开或进入缓存），返回后可重新查询。');
    }
  }

  private clearTabData(id: FeatureId, message: string): void {
    const state = this.tabs.get(id);
    if (!state) return;
    state.abort?.abort();
    state.abort = null;
    state.loading = false;
    state.result = null;
    state.query = null;
    state.batchQuery = null;
    state.page = 1;
    state.list.replaceChildren();
    state.pager.replaceChildren();
    this.setStatus(state, 'empty', SOURCE_INFO[id].title, message);
  }

  private submitQuery(id: FeatureId, query: QueryLoader, batchQuery?: QueryLoader): void {
    const state = this.tabs.get(id);
    if (!state) return;
    state.query = query;
    state.batchQuery = batchQuery ?? null;
    void this.run(id, (signal) => query(1, signal));
  }

  toggle(): void {
    if (this.panel.hidden) this.open(this.active);
    else this.close();
  }

  open(feature?: FeatureId): void {
    this.select(feature ?? this.active);
    this.panel.hidden = false;
  }

  close(): void {
    const wasOpen = !this.panel.hidden;
    this.panel.hidden = true;
    if (wasOpen) this.onClose?.();
  }

  select(feature: FeatureId): void {
    this.active = feature;
    this.refreshContext();
    for (const [id, state] of this.tabs) {
      state.section.hidden = id !== feature;
      const tab = this.panel.querySelector<HTMLButtonElement>(`button[data-feature="${id}"]`);
      tab?.setAttribute('aria-selected', String(id === feature));
    }
  }

  private renderCurrentRows(id: FeatureId): void {
    const state = this.tabs.get(id);
    const result = state?.result;
    if (!state || !result) return;
    const filters = state.filters;
    const rows = id === 'magnet' ? filterRows(result.items, filters) : this.applySimpleFilters(id, result.items, filters);
    const shownPage = result.page.localPaging
      ? localPage(rows, state.page, 20)
      : { items: rows, page: result.page };
    this.renderList(state, shownPage.items, id === 'magnet');
    this.renderPager(id, state, shownPage.page, rows.length, shownPage.items.length);
  }

  private applySimpleFilters(id: FeatureId, rows: RowItem[], filters: RowFilters): RowItem[] {
    if (id === 'magnet') return filterRows(rows, filters);
    const kw = filters.keyword.trim().toLowerCase();
    const out = rows.filter((row) => {
      const text = [row.title, row.code, row.meta, row.author, row.content, ...row.tags].join(' ').toLowerCase();
      if (kw && !text.includes(kw)) return false;
      if (filters.onlySubtitle && !/字幕|中字|cnsub/i.test(text)) return false;
      if (filters.minScore && (row.score ?? row.scoreStars ?? 0) < filters.minScore) return false;
      return true;
    });
    if (filters.sort === 'score') return [...out].sort((a, b) => (b.score ?? b.scoreStars ?? -1) - (a.score ?? a.scoreStars ?? -1));
    if (filters.sort === 'date') return [...out].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    return out;
  }

  private renderList(state: TabState, rows: RowItem[], allowCopy: boolean): void {
    this.clearCopyTimers();
    state.list.replaceChildren();
    if (!rows.length) {
      state.list.appendChild(el('div', 'jdb-lite-empty', '当前筛选条件下无条目。'));
      return;
    }
    for (const row of rows) state.list.appendChild(renderRow(row, allowCopy, (btn, magnet) => this.copyToClipboard(btn, magnet)));
  }

  private copyToClipboard(btn: HTMLButtonElement, magnet: string): void {
    copyMagnet(magnet, (ok) => {
      if (this.closed || !this.root.contains(btn)) return;
      const prev = this.copyTimers.get(btn);
      if (prev !== undefined) {
        window.clearTimeout(prev);
        this.copyTimers.delete(btn);
      }
      btn.textContent = ok ? '已复制到剪贴板' : '复制失败，请检查剪贴板权限';
      const timer = window.setTimeout(() => {
        this.copyTimers.delete(btn);
        if (!this.closed && this.root.contains(btn)) btn.textContent = '复制磁力（纯文本）';
      }, 1800);
      this.copyTimers.set(btn, timer);
    });
  }

  private clearCopyTimers(): void {
    for (const timer of this.copyTimers.values()) window.clearTimeout(timer);
    this.copyTimers.clear();
  }

  private renderPager(id: FeatureId, state: TabState, page: PageInfo, total: number, shownCount: number): void {
    state.pager.replaceChildren();
    const label = page.pageCount !== undefined && page.pageCount > 0
      ? `已显示 ${shownCount} 条（筛选后共 ${total} 条，合并读取站点 ${page.pageCount} 页，至第 ${page.currentPage} 页）`
      : `已显示 ${shownCount} 条${total !== shownCount ? ` / 筛选后共 ${total} 条` : ''} · 第 ${page.currentPage} 页${page.maxPage ? ` / 共 ${page.maxPage} 页` : ''}${page.localPaging ? '（本地分页）' : ''}`;
    state.pager.appendChild(el('span', undefined, label));

    const isCommentsBatch = id === 'comments' && page.pageCount !== undefined;
    if (!isCommentsBatch && page.hasPrev) {
      state.pager.appendChild(mkButton('上一页', () => this.gotoPage(id, page.prevPage ?? page.currentPage - 1, Boolean(page.localPaging))));
    }
    if (!isCommentsBatch && page.hasNext) {
      state.pager.appendChild(mkButton(page.localPaging ? '下一页（本地）' : '下一页（站点分页）', () => this.gotoPage(id, page.nextPage ?? page.currentPage + 1, Boolean(page.localPaging))));
    }

    if (id === 'comments' && page.hasNext && page.nextPage !== null) {
      const startAt = page.nextPage;
      const batchLoader = state.batchQuery;
      if (batchLoader) {
        state.pager.appendChild(mkButton(`继续加载下一批（从第 ${startAt} 页起，最多 10 页）`, () => {
          void this.run(id, (signal) => batchLoader(startAt, signal), { resetPage: false, append: true });
        }));
      }
    }
  }

  private gotoPage(id: FeatureId, next: number, isLocal: boolean): void {
    const state = this.tabs.get(id);
    if (!state) return;
    state.page = next;
    if (isLocal) {
      this.renderCurrentRows(id);
      return;
    }
    void this.reloadAtPage(id, next);
  }

  private async reloadAtPage(id: FeatureId, page: number): Promise<void> {
    const state = this.tabs.get(id);
    if (!state?.query) return;
    const query = state.query;
    return this.run(id, (signal) => query(page, signal), { resetPage: false });
  }

  private async run(
    id: FeatureId,
    task: (signal: AbortSignal) => Promise<FeatureResult>,
    options: { resetPage?: boolean; append?: boolean } = {},
  ): Promise<void> {
    const state = this.tabs.get(id);
    if (!state || this.closed) return;
    state.abort?.abort();
    const controller = new AbortController();
    state.abort = controller;
    state.loading = true;
    if (options.resetPage !== false) state.page = 1;

    if (options.append && state.result) {
      this.setStatus(state, 'ok', SOURCE_INFO[id].title, '正在追加读取下一批真实数据…');
    } else {
      state.result = null;
      this.clearCopyTimers();
      state.list.replaceChildren(el('div', 'jdb-lite-empty', '正在读取真实数据…'));
      state.pager.replaceChildren();
      this.setStatus(state, 'ok', SOURCE_INFO[id].title, '正在读取真实数据…');
    }

    try {
      const result = await task(controller.signal);
      if (controller.signal.aborted || this.closed || state.abort !== controller) return;
      if (options.append && state.result) {
        const previous = state.result;
        const seen = new Set(previous.items.map((row) => row.id));
        const merged = [...previous.items];
        for (const row of result.items) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          merged.push(row);
        }
        const priorPages = previous.page.pageCount ?? 1;
        const addedPages = result.page.pageCount ?? 1;
        state.result = {
          ...result,
          items: merged,
          message: [result.message, `（当前列表累计 ${merged.length} 条）`].filter(Boolean).join(' '),
          page: {
            ...result.page,
            pageCount: priorPages + addedPages,
            hasPrev: false,
            prevPage: null,
          },
        };
      } else {
        state.result = result;
      }
      const shownResult = state.result;
      this.setStatus(state, result.access, `${result.source}｜${result.scope}`, shownResult.message);
      this.renderCurrentRows(id);
    } catch {
      if (controller.signal.aborted || this.closed || state.abort !== controller) return;
      if (options.append && state.result) {
        this.setStatus(state, 'error', SOURCE_INFO[id].title, '追加读取发生异常，已保留此前已加载内容，可稍后重试。');
        this.renderCurrentRows(id);
      } else {
        state.result = null;
        state.list.replaceChildren();
        state.pager.replaceChildren();
        this.setStatus(state, 'error', SOURCE_INFO[id].title, '读取过程发生异常，请稍后重试。');
      }
    } finally {
      if (state.abort === controller) {
        state.loading = false;
        state.abort = null;
      }
    }
  }

  private setStatus(state: TabState, access: AccessState, sourceScope: string, message?: string): void {
    state.status.replaceChildren();
    state.status.dataset.state = access;
    const parts = sourceScope.split('｜');
    state.status.appendChild(el('span', 'jdb-lite-source', parts[0] || sourceScope));
    state.status.appendChild(el('span', 'jdb-lite-scope', parts.slice(1).join('｜') || ''));
    if (message) state.status.appendChild(el('div', undefined, message));
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    for (const state of this.tabs.values()) {
      state.abort?.abort();
      state.abort = null;
      state.loading = false;
    }
    this.clearCopyTimers();
    this.root.remove();
  }
}
