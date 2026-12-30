// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { parseSafeHttpUrl } from './net.ts';
import type { PageInfo, RowItem } from './types';

export function documentFromHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

export function textOf(node: Element | null | undefined): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function attr(node: Element | null | undefined, name: string): string {
  return node?.getAttribute(name) ?? '';
}

/** Extract a normalized 40-char hex or 32-char base32 BT info hash from any magnet URI. */
export function extractInfoHash(magnet: string): string | null {
  try {
    const url = new URL(magnet);
    if (url.protocol !== 'magnet:') return null;
    const xt = url.searchParams.get('xt') || '';
    const match = /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.exec(xt.trim());
    return match ? match[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

/** Parse JavDB `data-size` (MB) or human sizes like `10.31 GB` into MB. */
export function parseSizeMb(raw: string | number | undefined): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  const value = String(raw ?? '').trim();
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)?$/i.exec(value);
  if (!match) return undefined;
  const num = Number(match[1]);
  const unit = (match[2] || 'MB').toUpperCase();
  const factor: Record<string, number> = {
    B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024, TB: 1048576,
    KIB: 1 / 1024, MIB: 1, GIB: 1024, TIB: 1048576,
  };
  return factor[unit] !== undefined ? num * factor[unit] : undefined;
}

export function isHdText(text: string): boolean {
  return /\b(?:HD|720P|1080P|4K|2160P|FullHD|高清)\b/i.test(text);
}

export function isSubtitleText(text: string): boolean {
  return /字幕|中字|[Cc][Nn][Ss]ub|subtitl/i.test(text);
}

export interface RowFilters {
  keyword: string;
  onlyHd?: boolean;
  onlySubtitle?: boolean;
  minSizeGb?: number;
  minScore?: number;
  sort: 'default' | 'score' | 'date' | 'size' | 'seeders' | 'title';
}

export function filterRows(rows: RowItem[], filters: RowFilters): RowItem[] {
  const kw = filters.keyword.trim().toLowerCase();
  const out = rows.filter((row) => {
    const haystack = [row.title, row.code, row.meta, row.author, row.content, ...row.tags].join(' ').toLowerCase();
    if (kw && !haystack.includes(kw)) return false;
    const tagText = [...row.tags, row.title].join(' ');
    if (filters.onlyHd && !isHdText(tagText)) return false;
    if (filters.onlySubtitle && !isSubtitleText(tagText)) return false;
    if (filters.minSizeGb && row.sizeMb !== undefined && row.sizeMb < filters.minSizeGb * 1024) return false;
    if (filters.minScore && (row.score ?? 0) < filters.minScore) return false;
    return true;
  });
  return sortRows(out, filters.sort);
}

export function sortRows(rows: RowItem[], sort: RowFilters['sort']): RowItem[] {
  const copy = [...rows];
  switch (sort) {
    case 'score': return copy.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    case 'date': return copy.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    case 'size': return copy.sort((a, b) => (b.sizeMb ?? -1) - (a.sizeMb ?? -1));
    case 'seeders': return copy.sort((a, b) => (b.seeders ?? -1) - (a.seeders ?? -1));
    case 'title': return copy.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    default: return copy;
  }
}

export function dedupeRows(rows: RowItem[]): RowItem[] {
  const seen = new Set<string>();
  const out: RowItem[] = [];
  for (const row of rows) {
    const key = row.magnet ? extractInfoHash(row.magnet) ?? row.magnet : row.href || `${row.title}|${row.date ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export function emptyPage(currentPage = 1, maxPage: number | null = null): PageInfo {
  return { hasNext: false, hasPrev: false, nextPage: null, prevPage: null, currentPage, maxPage };
}

export function localPage(rows: RowItem[], page: number, pageSize: number): { items: RowItem[]; page: PageInfo } {
  const maxPage = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), maxPage);
  return {
    items: rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    page: {
      hasNext: currentPage < maxPage,
      hasPrev: currentPage > 1,
      nextPage: currentPage < maxPage ? currentPage + 1 : null,
      prevPage: currentPage > 1 ? currentPage - 1 : null,
      currentPage,
      maxPage,
      localPaging: true,
    },
  };
}

export function buildPageUrl(path: string, params: Record<string, string | number | undefined>, page: number): string {
  const base = new URL(path, 'https://javdb.com');
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') base.searchParams.set(key, String(value));
  }
  if (page > 1) base.searchParams.set('page', String(page));
  return base.pathname + base.search;
}

function isPaginationLinkDisabled(node: Element): boolean {
  let cur: Element | null = node;
  for (let depth = 0; cur && depth < 4; depth++) {
    const tag = cur.tagName;
    if (tag !== 'A' && tag !== 'LI') break;
    if (cur.hasAttribute('disabled') || cur.getAttribute('aria-disabled') === 'true') return true;
    if (/(?:^|\s)(?:is-)?disabled(?:\s|$)/i.test(cur.getAttribute('class') ?? '')) return true;
    cur = cur.parentElement;
  }
  return false;
}

function pageNumberFromUrl(url: URL): number | null {
  const raw = url.searchParams.get('page') ?? url.searchParams.get('p');
  let value = raw !== null ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isSafeInteger(value) || value <= 0) {
    const pathMatch = url.pathname.match(/\/page\/(\d+)(?:\/|$)/i);
    value = pathMatch ? Number.parseInt(pathMatch[1], 10) : NaN;
  }
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function sameOriginLink(href: string, base: URL | null): URL | null {
  if (!href.trim()) return null;
  const target = parseSafeHttpUrl(href, base?.href);
  if (!target || (base && target.origin !== base.origin)) return null;
  return target;
}

export function parsePagination(doc: Document, baseUrl: string, fallbackPage: number): PageInfo {
  const fallback = Number.isSafeInteger(fallbackPage) && fallbackPage > 0 ? fallbackPage : 1;
  const nav = doc.querySelector('nav.pagination');
  if (!nav) return emptyPage(fallback);
  const base = parseSafeHttpUrl(baseUrl);
  const pickEnabled = (selector: string): Element | null =>
    [...nav.querySelectorAll(selector)].find((node) => !isPaginationLinkDisabled(node)) ?? null;

  const nextNode = pickEnabled('a[rel="next"], a.pagination-next, li.pagination-next a');
  const prevNode = pickEnabled('a[rel="prev"], a.pagination-previous, li.pagination-previous a');
  const numbers = [...nav.querySelectorAll('a.pagination-link, a.pagination-pages a')]
    .filter((a) => !isPaginationLinkDisabled(a))
    .map((a) => Number.parseInt(textOf(a), 10))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  const currentRaw = Number.parseInt(textOf(nav.querySelector('.pagination-link.is-current')), 10);
  const current = Number.isSafeInteger(currentRaw) && currentRaw > 0 ? currentRaw : fallback;
  const maxPage = numbers.length ? Math.max(...numbers) : null;

  const resolveLinkPage = (node: Element | null, direction: 'next' | 'prev'): number | null => {
    if (!node || isPaginationLinkDisabled(node)) return null;
    const href = attr(node, 'href').trim();
    if (!href || href === '#') return null;
    const target = sameOriginLink(href, base);
    if (!target) return null;
    const fromParam = pageNumberFromUrl(target);
    if (fromParam !== null) return fromParam;
    return direction === 'next' ? current + 1 : Math.max(1, current - 1);
  };

  let nextPage = resolveLinkPage(nextNode, 'next');
  if (nextPage !== null && nextPage <= current) nextPage = null;
  let prevPage = current > 1 ? resolveLinkPage(prevNode, 'prev') : null;
  if (prevPage !== null && (prevPage >= current || prevPage < 1)) prevPage = null;
  return {
    hasNext: nextPage !== null,
    hasPrev: prevPage !== null,
    nextPage,
    prevPage,
    currentPage: current,
    maxPage,
  };
}

/** Pagination for public torrent sites: follows real links (`p` / `page` / `/page/N`), never row-count guesses. */
export function parseTorrentPagination(doc: Document, baseUrl: string, fallbackPage: number): PageInfo {
  const current = Number.isSafeInteger(fallbackPage) && fallbackPage > 0 ? fallbackPage : 1;
  const base = parseSafeHttpUrl(baseUrl);
  const links = [...doc.querySelectorAll('a[href]')].filter((a) => !isPaginationLinkDisabled(a));
  const isNext = (a: Element): boolean =>
    /\bnext\b/i.test(attr(a, 'rel')) || /(?:^|\s)(?:next|pagination-next)(?:\s|$)/i.test(attr(a, 'class')) ||
    /^(?:下一页|下一頁|next|»|›|>>)$/i.test(textOf(a));
  const isPrev = (a: Element): boolean =>
    /\bprev\b/i.test(attr(a, 'rel')) || /(?:^|\s)(?:prev|previous|pagination-prev|pagination-previous)(?:\s|$)/i.test(attr(a, 'class')) ||
    /^(?:上一页|上一頁|prev|previous|«|‹|<<)$/i.test(textOf(a));

  const nextTargets: number[] = [];
  const prevTargets: number[] = [];
  const numbers: number[] = [];
  for (const link of links) {
    const target = sameOriginLink(attr(link, 'href'), base);
    if (!target) continue;
    const num = pageNumberFromUrl(target);
    if (num !== null) numbers.push(num);
    if (isNext(link)) {
      const candidate = num ?? current + 1;
      if (candidate > current) nextTargets.push(candidate);
    } else if (isPrev(link) && current > 1) {
      const candidate = num ?? current - 1;
      if (candidate >= 1 && candidate < current) prevTargets.push(candidate);
    }
  }
  const maxPage = numbers.length ? Math.max(...numbers) : null;
  const higherNumbers = numbers.filter((n) => n > current);
  const nextPage = nextTargets.length
    ? Math.min(...nextTargets)
    : higherNumbers.length ? Math.min(...higherNumbers) : null;
  const prevPage = current > 1 ? (prevTargets.length ? Math.max(...prevTargets) : (numbers.length ? current - 1 : null)) : null;
  return {
    hasNext: nextPage !== null,
    hasPrev: prevPage !== null,
    nextPage,
    prevPage,
    currentPage: current,
    maxPage,
  };
}

/** JavDB `.movie-list .item` cards (search, rankings, catalogs). */
export function parseMovieCards(doc: Document, baseUrl: string): RowItem[] {
  const root = doc.querySelector('.movie-list');
  if (!root) return [];
  const rows: RowItem[] = [];
  for (const item of root.querySelectorAll(':scope > .item')) {
    const link = item.querySelector('a.box[href], a[href^="/v/"]');
    const href = parseSafeHttpUrl(attr(link, 'href'), baseUrl)?.href;
    if (!href) continue;
    const id = href.match(/\/v\/([\w-]+)/)?.[1];
    if (!id) continue;
    const titleNode = item.querySelector('.video-title');
    const code = textOf(titleNode?.querySelector('strong'));
    const title = textOf(titleNode).replace(new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`), '') || code;
    const scoreText = textOf(item.querySelector('.score .value, .score'));
    const score = Number.parseFloat(scoreText.match(/(\d+(?:\.\d+)?)\s*分/)?.[1] ?? '') || undefined;
    const coverRaw = attr(item.querySelector('img'), 'src');
    const cover = parseSafeHttpUrl(coverRaw, baseUrl)?.href;
    const tags = [...item.querySelectorAll('.tags .tag, .tag-can-play')].map(textOf).filter(Boolean);
    rows.push({
      id,
      title: title || code || id,
      code,
      href,
      cover,
      score,
      date: textOf(item.querySelector('.meta')).match(/\d{4}-\d{2}-\d{2}/)?.[0] || undefined,
      tags,
      meta: [scoreText, textOf(item.querySelector('.meta'))].filter(Boolean).join(' · '),
    });
  }
  return rows;
}

/** JavDB `#magnets-content` rows. Magnet URIs stay plain text; never attached to anchors. */
export function parseMagnets(doc: Document, baseUrl: string): RowItem[] {
  const root = doc.querySelector('#magnets-content');
  if (!root) return [];
  const rows: RowItem[] = [];
  for (const item of root.querySelectorAll('.item[data-type="magnet"], .item:has(.magnet-name)')) {
    const href = attr(item.querySelector('.magnet-name a[href^="magnet:?"]'), 'href');
    const hash = extractInfoHash(href);
    if (!hash) continue;
    const tags = [...item.querySelectorAll('.tags .tag')].map(textOf).filter(Boolean);
    const sizeMb = parseSizeMb(attr(item, 'data-size'));
    const files = Number.parseInt(attr(item, 'data-files'), 10) || undefined;
    const date = (attr(item, 'data-date').match(/^\d{8}$/) ?
      `${attr(item, 'data-date').slice(0, 4)}-${attr(item, 'data-date').slice(4, 6)}-${attr(item, 'data-date').slice(6, 8)}` :
      textOf(item.querySelector('.date .time'))) || undefined;
    const title = textOf(item.querySelector('.name')) || attr(item.querySelector('.magnet-name a'), 'title') || hash;
    rows.push({
      id: hash,
      title,
      code: hash.slice(0, 12),
      tags,
      magnet: href,
      sizeMb,
      files,
      date,
      meta: [sizeMb !== undefined ? `${(sizeMb / 1024).toFixed(2)} GB` : '', files ? `${files} 个文件` : '', date || ''].filter(Boolean).join(' · '),
      extra: 'JavDB 本站',
    });
  }
  return rows;
}

/** JavDB short reviews (`dl.review-items > dt.review-item`). */
export function parseReviews(doc: Document): RowItem[] {
  const root = doc.querySelector('dl.review-items');
  if (!root) return [];
  const rows: RowItem[] = [];
  for (const item of root.querySelectorAll(':scope > dt.review-item')) {
    const title = item.querySelector('.review-title');
    if (!title) continue;
    const clone = title.cloneNode(true) as Element;
    clone.querySelectorAll('.report, .likes, .score-stars, .time').forEach((n) => n.remove());
    const author = textOf(clone) || '匿名用户';
    const scoreStars = title.querySelectorAll('.score-stars .icon-star:not(.gray)').length;
    const likes = Number.parseInt(textOf(title.querySelector('.likes-count')) || '0', 10) || 0;
    const date = textOf(title.querySelector('.time')) || undefined;
    const content = (item.querySelector('.content')?.textContent ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    rows.push({
      id: attr(item, 'id') || `${author}|${date ?? ''}|${content.slice(0, 24)}`,
      title: content.split('\n')[0].slice(0, 120) || author,
      content,
      author,
      scoreStars,
      likes,
      date,
      tags: scoreStars ? [`${scoreStars} 星`] : [],
      meta: [author, date, scoreStars ? `${scoreStars} 星` : '', `赞 ${likes}`].filter(Boolean).join(' · '),
    });
  }
  return rows;
}

/** JavDB related list links (`/lists/<id>`). */
export function parseRelatedLists(doc: Document, baseUrl: string): RowItem[] {
  const seen = new Set<string>();
  const rows: RowItem[] = [];
  for (const link of doc.querySelectorAll('a[href]')) {
    const target = parseSafeHttpUrl(attr(link, 'href'), baseUrl);
    if (!target) continue;
    const id = target.pathname.match(/^\/lists\/([\w-]+)\/?$/)?.[1];
    if (!id || target.origin !== new URL(baseUrl).origin || seen.has(id)) continue;
    const title = textOf(link.querySelector('.title, .name, strong')) || textOf(link) || attr(link, 'title');
    if (!title) continue;
    seen.add(id);
    rows.push({ id, title, href: target.href, meta: `/lists/${id}`, tags: [] });
  }
  return rows;
}

/** JavDB detail page info panel (title, code, release date, duration, rating, tags, actors). */
export function parseJavDbDetail(doc: Document, baseUrl: string): RowItem[] {
  const fields = [...doc.querySelectorAll('.movie-panel-info .panel-block')];
  const field = (re: RegExp): string => {
    const block = fields.find((b) => re.test(textOf(b.querySelector('strong, .label'))));
    return textOf(block?.querySelector('.value'));
  };
  const title = textOf(doc.querySelector('.video-detail .current-title, h2.title .current-title')) || 'JavDB 详情';
  const code = field(/番[号號]|ID/i);
  const cover = parseSafeHttpUrl(attr(doc.querySelector('img.video-cover'), 'src'), baseUrl)?.href;
  const tags = [...doc.querySelectorAll('.movie-panel-info a[href^="/tags/"], .movie-panel-info .tag')].map(textOf).filter(Boolean);
  const actors = [...doc.querySelectorAll('.movie-panel-info a[href^="/actors/"]')].map(textOf).filter(Boolean);
  const magnets = parseMagnets(doc, baseUrl);
  return [{
    id: code || title,
    title,
    code,
    cover,
    date: field(/日期|發行|发行|Released/i).match(/\d{4}-\d\d-\d\d/)?.[0],
    score: Number.parseFloat(field(/評分|评分|Rating/i)) || undefined,
    tags: [...tags, ...actors],
    meta: [field(/日期|發行|发行|Released/i), field(/時長|时长|Duration/i), field(/片商|Maker|Studio/i), `${magnets.length} 条本站磁力`].filter(Boolean).join(' · '),
    extra: `JavDB 本站详情（磁力 ${magnets.length} 条）`,
  }];
}

/** 123AV public FC2 catalog cards and real pagination (never guessed from row count). */
export function parse123AvCatalog(
  doc: Document,
  baseUrl: string,
  currentPage = 1,
): { items: RowItem[]; maxPage: number | null; nextPage: number | null } {
  const items: RowItem[] = [];
  for (const card of doc.querySelectorAll('.card')) {
    const link = card.querySelector('a.card__link[href*="/cn/v/fc2-ppv-"]');
    const href = parseSafeHttpUrl(attr(link, 'href'), baseUrl)?.href;
    const id = textOf(link).match(/FC2-PPV-(\d+)/i)?.[1];
    if (!href || !id) continue;
    const title = textOf(link).replace(new RegExp(`^FC2-PPV-${id}\\s*[—–-]\\s*`), '').trim();
    const cover = parseSafeHttpUrl(attr(card.querySelector('img.card__img'), 'src'), baseUrl)?.href;
    items.push({ id, title: title || `FC2-${id}`, code: `FC2-${id}`, href, cover, tags: ['123AV 公开目录'], meta: `FC2-${id}` });
  }

  const base = parseSafeHttpUrl(baseUrl);
  const current = Number.isSafeInteger(currentPage) && currentPage > 0 ? currentPage : 1;
  const positiveInt = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return Number.isSafeInteger(value) ? value : null;
  };
  const pageParamNumber = (url: URL): number | null => {
    const raw = url.searchParams.get('page') ?? url.searchParams.get('p');
    return raw !== null ? positiveInt(raw) : pageNumberFromUrl(url);
  };

  const inputMax = positiveInt(attr(doc.querySelector('input.pager__input'), 'max'));
  const lastNode = doc.querySelector('a[rel="last"]');
  const lastUrl = lastNode && !isPaginationLinkDisabled(lastNode) ? sameOriginLink(attr(lastNode, 'href'), base) : null;
  const lastPage = lastUrl ? pageParamNumber(lastUrl) : null;
  const maxPage = inputMax ?? lastPage;

  const nextTargets: number[] = [];
  for (const link of doc.querySelectorAll('a[rel="next"], a.pagination-next, li.pagination-next a, .pager a[href], nav.pagination a[href]')) {
    if (isPaginationLinkDisabled(link)) continue;
    const looksNext = /\bnext\b/i.test(attr(link, 'rel')) ||
      /(?:^|\s)(?:next|pagination-next|pager__next)(?:\s|$)/i.test(attr(link, 'class')) ||
      /^(?:下一页|下一頁|next|»|›|>>)$/i.test(textOf(link));
    if (!looksNext) continue;
    const rawHref = attr(link, 'href').trim();
    if (!rawHref || rawHref === '#') continue;
    const target = sameOriginLink(rawHref, base);
    if (!target) continue;
    const targetPage = pageParamNumber(target);
    if (targetPage === null || targetPage <= current) continue;
    if (maxPage !== null && targetPage > maxPage) continue;
    nextTargets.push(targetPage);
  }
  const explicitNext = nextTargets.length ? Math.min(...nextTargets) : null;
  const nextPage = maxPage !== null
    ? (current < maxPage ? (explicitNext ?? current + 1) : null)
    : explicitNext;
  return { items, maxPage, nextPage };
}

/** 123AV public FC2 detail page. */
export function parse123AvDetail(doc: Document, baseUrl: string): RowItem[] {
  const title = textOf(doc.querySelector('h1.watch__title'));
  if (!title) return [];
  const rows = [...doc.querySelectorAll('.watch__info-row, .watch__meta--stats')];
  const field = (re: RegExp): string => {
    const row = rows.find((r) => re.test(textOf(r.querySelector('dt')) || textOf(r)));
    return textOf(row?.querySelector('dd')) || '';
  };
  const id = textOf(doc.querySelector('h1.watch__title')).match(/FC2-PPV-(\d+)/i)?.[1] ?? '';
  const cleaned = title.replace(new RegExp(`^FC2-PPV-${id}\\s*[—–-]\\s*`), '').trim();
  return [{
    id,
    title: cleaned || title,
    code: id ? `FC2-${id}` : undefined,
    date: field(/发布日期/).match(/\d{4}-\d{2}-\d{2}/)?.[0],
    meta: [field(/发布日期/), field(/时长/), field(/制作商/)].filter(Boolean).join(' · '),
    tags: ['123AV 公开详情'],
    extra: '来源：123AV 公开详情页',
  }];
}

/** FC2CMADB public article JSON (`script[data-page="app"]`). */
export function parseFc2CmadbDetail(html: string): RowItem[] {
  const raw = html.match(/<script[^>]+data-page="app"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!raw) return [];
  try {
    const payload = JSON.parse(raw) as { props?: { article?: Record<string, unknown>; actresses?: Array<{ name?: string }> } };
    const article = payload?.props?.article;
    if (!article || article.not_found === true) return [];
    const id = String(article.video_id ?? '');
    const cover = parseSafeHttpUrl(String(article.image_url ?? ''));
    const writer = article.writer as { name?: string } | undefined;
    const tags = Array.isArray(article.tags)
      ? (article.tags as Array<{ name?: string }>).map((t) => String(t.name ?? '').trim()).filter(Boolean)
      : [];
    const actresses = Array.isArray(payload.props?.actresses)
      ? payload.props.actresses.map((a) => String(a?.name ?? '').trim()).filter(Boolean)
      : [];
    const comments = Array.isArray(article.comments) ? article.comments.length : 0;
    return [{
      id,
      title: String(article.title ?? '').trim() || `FC2-${id}`,
      code: id ? `FC2-${id}` : undefined,
      cover: cover?.protocol === 'https:' ? cover.href : undefined,
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(article.release_date ?? '')) ? String(article.release_date) : undefined,
      tags: ['FC2CMADB 公开条目', ...actresses, ...tags],
      meta: [`发布 ${article.release_date ?? '未知'}`, `时长 ${article.duration ?? '未知'}`, writer?.name ? `卖家 ${writer.name}` : '', `公开评论 ${comments}`].filter(Boolean).join(' · '),
      extra: '来源：FC2CMADB 公开条目（无需登录）',
    }];
  } catch {
    return [];
  }
}

/** Generic `.torrent-list tbody tr` parser shared by Sukebei / U9A9 / U3C3. */
export function parseTorrentRows(doc: Document, baseUrl: string, source: string, keyword: string): RowItem[] {
  const rows: RowItem[] = [];
  const kw = keyword.trim().toLowerCase();
  for (const tr of doc.querySelectorAll('.torrent-list tbody tr')) {
    if (textOf(tr).includes('置顶')) continue;
    const magnetLink = tr.querySelector('a[href^="magnet:?"]');
    const magnet = attr(magnetLink, 'href');
    const hash = extractInfoHash(magnet);
    if (!hash) continue;
    const cells = [...tr.querySelectorAll(':scope > td')];
    const linkCellIndex = cells.findIndex((td) => td.contains(magnetLink));
    if (linkCellIndex < 1) continue;
    const titleNode = [...cells[linkCellIndex - 1].querySelectorAll('a[title], a')]
      .find((a) => !a.classList.contains('comments') && textOf(a)) ?? cells[linkCellIndex - 1];
    const title = attr(titleNode, 'title') || textOf(titleNode);
    if (!title || (kw && !title.toLowerCase().includes(kw))) continue;
    const size = textOf(cells[linkCellIndex + 1]);
    const date = textOf(cells[linkCellIndex + 2]);
    const seedersRaw = textOf(cells[linkCellIndex + 3]);
    const seeders = /^\d+$/.test(seedersRaw) ? Number.parseInt(seedersRaw, 10) : undefined;
    const tags = [...title.matchAll(/(中字|字幕|高清|HD|720p|1080p|4K|无码|破解)/gi)].map((m) => m[1]);
    rows.push({
      id: hash,
      title,
      code: hash.slice(0, 12),
      magnet,
      tags: [...new Set(tags)],
      sizeMb: parseSizeMb(size),
      date: date.match(/\d{4}-\d{2}-\d{2}/)?.[0] || date || undefined,
      seeders,
      meta: [size, date, seeders !== undefined ? `做种 ${seeders}` : ''].filter(Boolean).join(' · '),
      extra: source,
    });
  }
  return rows;
}
