// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { getText, JAVDB_HOSTS, parseSafeHttpUrl } from './net.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { buildPageUrl, dedupeRows, documentFromHtml, emptyPage, parse123AvCatalog, parse123AvDetail, parseFc2CmadbDetail, parseJavDbDetail, parseMagnets, parseMovieCards, parsePagination, parseRelatedLists, parseReviews, parseTorrentPagination, parseTorrentRows, sortRows } from './parse.ts';
import type { AccessState, FeatureResult, PageInfo, RowItem } from './types';

const JAVDB_ORIGIN = typeof location !== 'undefined' && JAVDB_HOSTS.has(location.hostname)
  ? location.origin
  : 'https://javdb.com';
const MAX_CONSECUTIVE_COMMENT_PAGES = 10;
const ALL_MAGNET_SOURCES = ['javdb', 'sukebei', 'u9a9', 'u3c3'] as const;

function safePage(page: number): number {
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

function denied(access: AccessState, message: string | undefined, source: string, scope: string): FeatureResult {
  return { items: [], page: emptyPage(), source, scope, access, message };
}

function urlError(result: { access: AccessState; message?: string }, source: string, scope: string): FeatureResult | null {
  if (result.access === 'ok') return null;
  return denied(result.access, result.message, source, scope);
}

export function normalizeFc2Id(input: string): string | null {
  const match = input.trim().match(/^(?:FC2(?:-PPV)?)?[-_\s]?([1-9]\d{2,9})$/i);
  return match ? match[1] : null;
}

/** A.1 FC2 public catalog (123AV) with real site pagination. */
export async function loadFc2Catalog(query: string, page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const source = '123AV 公开 FC2 目录';
  const scope = '公开可访问页面；条目与分页来自 123AV，不代表 JavDB 站内 FC2 数据，也不保证全站完整。';
  const q = query.trim();
  const currentPage = safePage(page);
  const base = q
    ? `https://123av.com/cn/search?keyword=${encodeURIComponent(q)}`
    : 'https://123av.com/cn/makers/fc2';
  const res = await getText(`${base}${q ? '&' : '?'}page=${currentPage}`, signal);
  const err = urlError(res, source, scope);
  if (err) return err;
  const doc = documentFromHtml(res.text);
  const { items, maxPage, nextPage } = parse123AvCatalog(doc, res.finalUrl, currentPage);
  const hasNext = nextPage !== null;
  return {
    items,
    page: {
      hasNext,
      hasPrev: currentPage > 1,
      nextPage,
      prevPage: currentPage > 1 ? currentPage - 1 : null,
      currentPage,
      maxPage,
    },
    source,
    scope,
    access: items.length ? 'ok' : 'empty',
    message: items.length ? undefined : '本页没有匹配的 FC2 公开目录条目，可换关键词或翻页。',
  };
}

/** A.2 FC2 detail: public 123AV + FC2CMADB, plus JavDB same-origin detail when the user can read it. */
export async function loadFc2Detail(input: string, signal?: AbortSignal): Promise<FeatureResult> {
  const id = normalizeFc2Id(input);
  const source = '123AV 公开详情 + FC2CMADB 公开条目 + JavDB 本站（按账号权限）';
  const scope = '前两项无需登录；JavDB 本站详情使用你当前浏览器的登录态读取，若站点要求登录或会员会明确提示。';
  if (!id) return denied('error', '请输入 FC2 编号，例如 1234567 或 FC2-1234567。', source, scope);

  const [av123, cmadb, javdb] = await Promise.all([
    getText(`https://123av.com/cn/v/fc2-ppv-${id}`, signal),
    getText(`https://fc2cmadb.com/articles/${id}`, signal),
    getText(`${JAVDB_ORIGIN}/search?q=FC2-${id}&f=all`, signal),
  ]);
  const details: RowItem[] = [];
  const notices: string[] = [];
  if (signal?.aborted) return denied('error', '请求已取消。', source, scope);

  if (av123.access === 'ok') {
    const rows = parse123AvDetail(documentFromHtml(av123.text), av123.finalUrl);
    if (rows.length) details.push(...rows); else notices.push('123AV：该编号暂无公开详情');
  } else notices.push(`123AV：${av123.message ?? '读取失败'}`);

  if (cmadb.access === 'ok') {
    const rows = parseFc2CmadbDetail(cmadb.text);
    if (rows.length) details.push(...rows); else notices.push('FC2CMADB：该编号暂无公开条目');
  } else notices.push(`FC2CMADB：${cmadb.message ?? '读取失败'}`);

  if (javdb.access === 'ok') {
    const doc = documentFromHtml(javdb.text);
    const match = parseMovieCards(doc, javdb.finalUrl).find((c) => normalizeFc2Id(c.code || c.title) === id);
    if (match?.href && !signal?.aborted) {
      const detailRes = await getText(new URL(match.href, JAVDB_ORIGIN).href, signal);
      if (detailRes.access === 'ok') {
        details.push(...parseJavDbDetail(documentFromHtml(detailRes.text), detailRes.finalUrl));
      } else notices.push(`JavDB 本站详情：${detailRes.message ?? '读取失败'}`);
    } else if (!match?.href) notices.push('JavDB 本站：未检索到该 FC2 编号的站内条目');
  } else notices.push(`JavDB 本站：${javdb.message ?? '读取失败'}`);

  return {
    items: details,
    page: emptyPage(),
    source,
    scope,
    access: details.length ? 'ok' : 'empty',
    message: notices.length ? notices.join('；') : undefined,
    detail: details,
  };
}

/** B. JavDB playback ranking (user permission) or clearly-labeled public category ranking. */
export async function loadPlayback(period: string, mode: 'playback' | 'public', page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const isPlayback = mode === 'playback';
  const source = isPlayback ? 'JavDB 热播排行 /rankings/playback' : 'JavDB 公开分类影片榜 /rankings/movies（有码）';
  const scope = isPlayback
    ? '按你当前 JavDB 账号权限读取热播榜真实分页；若提示登录或会员限制，不会以其他榜单冒充热播榜。'
    : '公开可访问的 JavDB 有码分类影片榜（日/周/月，单页 60 条，站点本身不提供该榜翻页；面板仅对已加载的 60 条作本地分页）。它不是热播榜。';
  const p = ['daily', 'weekly', 'monthly'].includes(period) ? period : 'daily';
  const currentPage = safePage(page);
  const path = isPlayback
    ? buildPageUrl('/rankings/playback', { p, t: 'high_score' }, currentPage)
    : '/rankings/movies?p=' + encodeURIComponent(p) + '&t=censored';
  const res = await getText(new URL(path, JAVDB_ORIGIN).href, signal);
  const err = urlError(res, source, scope);
  if (err) return err;
  const doc = documentFromHtml(res.text);
  const items = parseMovieCards(doc, res.finalUrl);
  if (!items.length) return denied('empty', '该周期暂无可读取的榜单条目。', source, scope);
  const pageInfo = isPlayback ? parsePagination(doc, res.finalUrl, currentPage) : { ...emptyPage(1, 1), localPaging: true };
  return { items, page: pageInfo, source, scope, access: 'ok' };
}

/** C. JavDB TOP250 native ranking with real pagination. */
export async function loadTop250(selection: string, page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const source = 'JavDB TOP250 /rankings/top';
  const scope = 'JavDB 原生 TOP250 榜单，按你的账号权限逐页读取（约 40 条/页）；需要登录或会员时会明确提示，不伪造榜单。';
  const t = /^(?:all|y\d{4}|[0-3])$/.test(selection) ? selection : 'all';
  const currentPage = safePage(page);
  const path = buildPageUrl('/rankings/top', { t }, currentPage);
  const res = await getText(new URL(path, JAVDB_ORIGIN).href, signal);
  const err = urlError(res, source, scope);
  if (err) return err;
  const doc = documentFromHtml(res.text);
  const items = parseMovieCards(doc, res.finalUrl);
  if (!items.length) return denied('empty', '本页没有读取到 TOP250 条目，可切换榜单分类或翻页。', source, scope);
  return { items, page: parsePagination(doc, res.finalUrl, currentPage), source, scope, access: 'ok' };
}

/** D. JavDB short reviews tab (`/v/<id>/reviews/lastest`), one real site page per request (XHR fragment). */
export async function loadComments(movieId: string, page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const source = 'JavDB 短评 /v/<id>/reviews/lastest';
  const scope = '仅读取你当前账号有权访问的站内短评，按站点真实分页（约 10 条/页）；单批次连续翻页最多 10 页，登录或会员拦截时如实提示。';
  const id = movieId.trim();
  const currentPage = safePage(page);
  if (!/^[\w-]{1,128}$/.test(id)) return denied('error', '请输入有效的 JavDB 影片 ID（如 /v/E2630 中的 E2630）。', source, scope);
  const path = buildPageUrl(`/v/${id}/reviews/lastest`, {}, currentPage);
  const res = await getText(new URL(path, JAVDB_ORIGIN).href, signal, { xhr: true });
  const err = urlError(res, source, scope);
  if (err) return err;
  const doc = documentFromHtml(res.text);
  const items = parseReviews(doc);
  if (!items.length && !doc.querySelector('dl.review-items')) {
    return { ...denied('empty', '该作品当前页无可读取短评（或站点返回了非短评页面）。', source, scope), page: parsePagination(doc, res.finalUrl, currentPage) };
  }
  return { items, page: parsePagination(doc, res.finalUrl, currentPage), source, scope, access: items.length ? 'ok' : 'empty' };
}

export async function loadAllComments(movieId: string, startPage: number, signal?: AbortSignal): Promise<FeatureResult> {
  const source = 'JavDB 短评 /v/<id>/reviews/lastest（连续分页）';
  const scope = '使用你的账号权限按站点真实分页逐页读取，单批最多连续 10 页；不会绕过登录或会员限制。';
  const id = movieId.trim();
  const start = safePage(startPage);
  if (!/^[\w-]{1,128}$/.test(id)) return denied('error', '请输入有效的 JavDB 影片 ID。', source, scope);

  const items: RowItem[] = [];
  const seen = new Set<string>();
  let pagesRead = 0;
  let lastReadPage = start - 1;
  let nextAfterLast: number | null = null;
  let failedPage = start;
  let failureAccess: AccessState = 'error';
  let failureMessage = '';
  let stop: 'cap' | 'end' | 'interrupted' | 'aborted' = 'end';
  let current = start;

  for (let i = 0; i < MAX_CONSECUTIVE_COMMENT_PAGES; i++) {
    if (signal?.aborted) { stop = 'aborted'; break; }
    failedPage = current;
    const result = await loadComments(id, current, signal);
    if (signal?.aborted) { stop = 'aborted'; break; }
    if (result.access !== 'ok' && result.access !== 'empty') {
      stop = 'interrupted';
      failureAccess = result.access;
      failureMessage = result.message ?? '请求失败';
      break;
    }

    for (const row of result.items) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      items.push(row);
    }
    pagesRead++;
    lastReadPage = current;

    if (result.items.length === 0) {
      if (result.page.hasNext) {
        stop = 'interrupted';
        failureMessage = '该页未返回短评条目但声明存在下一页，为避免跳页已停止连续读取';
      } else stop = 'end';
      break;
    }
    if (!result.page.hasNext) {
      stop = 'end';
      nextAfterLast = null;
      break;
    }
    const candidateNext = result.page.nextPage ?? current + 1;
    if (candidateNext <= current) {
      stop = 'interrupted';
      failureMessage = '站点分页游标未前进，已停止连续读取';
      break;
    }
    nextAfterLast = candidateNext;
    current = candidateNext;
    if (i === MAX_CONSECUTIVE_COMMENT_PAGES - 1) stop = 'cap';
  }

  if (stop === 'aborted' || signal?.aborted) {
    return {
      items: [],
      page: { ...emptyPage(start), currentPage: start },
      source,
      scope,
      access: 'error',
      message: `连续读取已取消/中断（中断前已读取 ${pagesRead} 页）。`,
    };
  }

  if (stop === 'interrupted') {
    const detail = `连续读取在第 ${failedPage} 页中断（${failureMessage}）`;
    return {
      items,
      page: {
        hasNext: false,
        hasPrev: false,
        nextPage: null,
        prevPage: null,
        currentPage: lastReadPage >= start ? lastReadPage : start,
        maxPage: null,
        pageCount: pagesRead,
      },
      source,
      scope,
      access: items.length ? 'ok' : failureAccess,
      message: items.length ? `${detail}；已保留前 ${pagesRead} 页共 ${items.length} 条评论，可稍后重试。` : `${detail}，未读取到评论。`,
    };
  }

  const hasNext = stop === 'cap';
  const nextPage = hasNext ? (nextAfterLast ?? lastReadPage + 1) : null;
  return {
    items,
    page: {
      hasNext,
      hasPrev: false,
      nextPage,
      prevPage: null,
      currentPage: lastReadPage >= start ? lastReadPage : start,
      maxPage: null,
      pageCount: pagesRead,
    },
    source,
    scope,
    access: items.length ? 'ok' : 'empty',
    message: hasNext
      ? `已连续读取上限 10 页（站点第 ${start}–${lastReadPage} 页）；可点「继续加载下一批」从第 ${nextPage} 页继续。`
      : pagesRead > 1
        ? `已读取至站点最后一页（共 ${pagesRead} 页、${items.length} 条评论）。`
        : undefined,
  };
}

/** E. JavDB related lists tab (`/v/<id>/lists/related`, XHR fragment). */
export async function loadRelated(movieId: string, page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const source = 'JavDB 相关清单 /v/<id>/lists/related';
  const scope = '仅读取你当前账号有权访问的站内相关清单，按站点真实分页；清单链接指向 JavDB 本站，会员拦截时如实提示。';
  const id = movieId.trim();
  const currentPage = safePage(page);
  if (!/^[\w-]{1,128}$/.test(id)) return denied('error', '请输入有效的 JavDB 影片 ID。', source, scope);
  const path = buildPageUrl(`/v/${id}/lists/related`, {}, currentPage);
  const res = await getText(new URL(path, JAVDB_ORIGIN).href, signal, { xhr: true });
  const err = urlError(res, source, scope);
  if (err) return err;
  const doc = documentFromHtml(res.text);
  const items = parseRelatedLists(doc, res.finalUrl);
  return {
    items,
    page: parsePagination(doc, res.finalUrl, currentPage),
    source,
    scope,
    access: items.length ? 'ok' : 'empty',
    message: items.length ? undefined : '该作品本页暂无可读取的相关清单。',
  };
}

export interface AdvancedQuery {
  q: string;
  type: string;
  dateFrom: string;
  dateTo: string;
  minScore: number;
  subtitleOnly: boolean;
  magnetOnly: boolean;
  sort: 'default' | 'date';
}

const ADVANCED_ZONES: Record<string, { type: string; label: string }> = {
  censored: { type: '0', label: '有码' },
  uncensored: { type: '1', label: '无码' },
  western: { type: '2', label: '欧美' },
  fc2: { type: '3', label: 'FC2' },
  anime: { type: '4', label: '动漫' },
};

const ADVANCED_ZONE_HELP = '原生 /search_advanced 仅支持有码 censored(type=0，默认)、无码 uncensored(type=1)、欧美 western(type=2)、FC2 fc2(type=3)、动漫 anime(type=4)，没有全分区选项；省略 type 会被站点默认当作有码。';

interface AdvancedFilterOptions {
  localKeyword?: boolean;
  /** Re-apply server-side score/date filters locally (used on /search fallback, not on native /search_advanced). */
  localServerFields?: boolean;
}

function filterAdvancedRows(rows: RowItem[], query: AdvancedQuery, options: AdvancedFilterOptions = {}): RowItem[] {
  const localKeyword = options.localKeyword ?? false;
  const localServerFields = options.localServerFields ?? true;
  const kw = query.q.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (localKeyword && kw) {
      const text = [row.title, row.code, row.meta, ...row.tags].join(' ').toLowerCase();
      if (!text.includes(kw)) return false;
    }
    if (localServerFields) {
      if (query.dateFrom && (!row.date || row.date < query.dateFrom)) return false;
      if (query.dateTo && (!row.date || row.date > query.dateTo)) return false;
      if (query.minScore && (row.score ?? 0) < query.minScore) return false;
    }
    const tags = [...row.tags, row.title, row.meta ?? ''].join(' ');
    if (query.subtitleOnly && !/字幕|中字|cnsub/i.test(tags)) return false;
    if (query.magnetOnly && !/磁鏈|磁链|磁力|magnet|可播放|playable/i.test(tags)) return false;
    return true;
  });
  return sortRows(filtered, query.sort === 'date' ? 'date' : 'default');
}

/** F. Advanced combined search: native /search_advanced uses q/qm/sb/type; /search fallback is cross-zone and labeled as such. */
export async function loadAdvancedSearch(query: AdvancedQuery, page: number, signal?: AbortSignal): Promise<FeatureResult> {
  const advancedSource = 'JavDB 进阶检索 /search_advanced';
  const publicSource = 'JavDB 公开检索 /search（跨全部分区关键词）';
  const q = query.q.trim();
  const type = query.type.trim();
  const currentPage = safePage(page);
  if (type !== 'all' && !Object.hasOwn(ADVANCED_ZONES, type)) {
    return denied('error', `不支持的影片分区类型：${type || '(空)'}。${ADVANCED_ZONE_HELP}`, 'JavDB 检索', ADVANCED_ZONE_HELP);
  }
  const hasConditions = Boolean(q || type !== 'all' || query.dateFrom || query.dateTo || query.minScore || query.subtitleOnly || query.magnetOnly);
  if (!hasConditions) {
    return denied('error', `请至少填写一个检索条件（关键词/番号、分区、日期、评分、字幕或磁链）。${ADVANCED_ZONE_HELP}`, 'JavDB 检索', ADVANCED_ZONE_HELP);
  }
  const isDateSort = query.sort === 'date';
  const sb = isDateSort ? '1' : '0';
  const sortLabel = isDateSort ? '按发布日期' : '相关度';
  const minScore = Number.isFinite(query.minScore) && query.minScore > 0 ? String(query.minScore) : undefined;
  const bothFiltersNote = query.subtitleOnly && query.magnetOnly
    ? '字幕与磁链已同时勾选：两项均在当前已读取页本地过滤。'
    : '';

  // Explicit cross-zone request: native /search_advanced has NO all-zone type (omitting type defaults to censored=0).
  if (type === 'all') {
    const allZoneScope = '全部分区请求不走原生进阶检索：原生 /search_advanced 无全分区选项（省略 type 默认有码）。回退 /search?q=...&f=all 仅由服务端按关键词跨全站所有分区检索（不限分区）；日期/评分/字幕/磁链只能在当前已读取页本地过滤，翻页仍是未按这些本地条件过滤的跨分区结果页。';
    if (!q) {
      return denied('error', '原生进阶检索没有「全部分区」选项（省略 type 默认有码）；全部分区回退到 /search 需要填写关键词，请补充关键词或改选具体分区。', advancedSource, allZoneScope);
    }
    const publicPath = buildPageUrl('/search', {
      q,
      f: 'all',
      sb: isDateSort ? '1' : undefined,
    }, currentPage);
    const publicRes = await getText(new URL(publicPath, JAVDB_ORIGIN).href, signal);
    if (signal?.aborted) return denied('error', '请求已取消。', publicSource, allZoneScope);
    const err = urlError(publicRes, publicSource, allZoneScope);
    if (err) {
      return { ...err, message: `全部分区关键词回退检索失败（未把全部分区悄悄改成默认有码）：${err.message ?? '未知错误'}` };
    }
    const doc = documentFromHtml(publicRes.text);
    const filtered = filterAdvancedRows(parseMovieCards(doc, publicRes.finalUrl), query, { localKeyword: false, localServerFields: true });
    return {
      items: filtered,
      page: parsePagination(doc, publicRes.finalUrl, currentPage),
      source: publicSource,
      scope: allZoneScope,
      access: filtered.length ? 'ok' : 'empty',
      message: ['原生进阶检索无全分区选项，本次直接走 /search?f=all 跨全部分区关键词检索（服务端关键词生效，非首屏本地过滤关键词）。', bothFiltersNote, !filtered.length ? '当前页无符合全部本地组合条件的结果，可放宽条件或翻页（翻页仍为跨分区关键词结果）。' : undefined].filter(Boolean).join(' '),
    };
  }

  // Specific zone: always query /search_advanced with explicit type=0..4 and correct q / sb / score_min / released_* params.
  const zone = ADVANCED_ZONES[type];
  const params: Record<string, string | undefined> = {
    q: q || undefined,
    qm: q ? 'all' : undefined,
    sb,
    type: zone.type,
    score_min: minScore,
    released_start: query.dateFrom || undefined,
    released_end: query.dateTo || undefined,
  };
  const advancedUrl = new URL(buildPageUrl('/search_advanced', params, currentPage), JAVDB_ORIGIN).href;
  const serverParts = [
    `分区=${zone.label}(type=${zone.type})`,
    q ? `q=${q}(qm=all)` : '关键词未填',
    `sb=${sb}(${sortLabel})`,
    minScore ? `score_min=${minScore}` : '',
    query.dateFrom ? `released_start=${query.dateFrom}` : '',
    query.dateTo ? `released_end=${query.dateTo}` : '',
  ].filter(Boolean);
  const localParts = [query.subtitleOnly ? '中字/字幕' : '', query.magnetOnly ? '磁链' : ''].filter(Boolean);
  const scope = `原生 /search_advanced 在「${zone.label}」分区（type=${zone.type}）内由服务端全站检索并返回真实分页（非首屏本地过滤）：${serverParts.join('、')} 由服务端生效；${localParts.length ? `${localParts.join('与')}仅在当前已加载页本地过滤（不覆盖后续页）` : '字幕/磁链本地过滤未启用（以上条件均由服务端执行）'}。`;
  const advancedRes = await getText(advancedUrl, signal);
  if (signal?.aborted) return denied('error', '请求已取消。', advancedSource, scope);

  if (advancedRes.access === 'ok') {
    const doc = documentFromHtml(advancedRes.text);
    const raw = parseMovieCards(doc, advancedRes.finalUrl);
    const filtered = filterAdvancedRows(raw, query, { localKeyword: false, localServerFields: false });
    const messages: string[] = [];
    if (bothFiltersNote) messages.push(bothFiltersNote);
    if (raw.length && filtered.length !== raw.length) {
      messages.push(`服务端本页返回 ${raw.length} 条，经本地字幕/磁链筛选后剩 ${filtered.length} 条（本地筛选仅覆盖本页，其他页仍可能存在匹配）。`);
    }
    if (!filtered.length) {
      messages.push(raw.length
        ? '服务端本页结果被字幕/磁链本地条件全部过滤，可取消本地勾选或翻页查看。'
        : '该分区当前页服务端未返回符合条件的结果，可放宽关键词/日期/评分条件或翻页。');
    }
    return {
      items: filtered,
      page: parsePagination(doc, advancedRes.finalUrl, currentPage),
      source: `${advancedSource}（${zone.label} type=${zone.type}）`,
      scope,
      access: filtered.length ? 'ok' : 'empty',
      message: messages.join(' ') || undefined,
    };
  }

  // Fallback when native /search_advanced is unavailable: /search only does cross-zone keyword search server-side.
  const fallbackReason = advancedRes.message ?? '权限或站点限制';
  const fallbackNote = `进阶检索页当前不可用（${fallbackReason}）`;
  const fallbackRange = `回退 /search?q=...&f=all 会在【全站全部分区】服务端检索关键词（跨全部分区，不再限定原定「${zone.label} type=${zone.type}」分区）；日期/评分/字幕/磁链只能在已读取页本地过滤，翻页仍是未按这些条件过滤的跨分区关键词页。`;
  if (!q) {
    return denied(
      advancedRes.access,
      `${fallbackNote}，且未填写关键词，无法在保持原定「${zone.label}」分区的前提下用公开检索回退。${fallbackRange} 请补充关键词后重试（注意回退将跨全部分区），或登录/稍后重试原生进阶检索。`,
      advancedSource,
      `原定范围：${zone.label}(type=${zone.type})。${fallbackRange}`,
    );
  }
  const publicPath = buildPageUrl('/search', {
    q,
    f: 'all',
    sb: isDateSort ? '1' : undefined,
  }, currentPage);
  const publicScope = `已回退公开检索 /search（因原生进阶检索不可用）：关键词 q=${q} 与 f=all 由服务端在【全站全部分区】检索（跨全部分区，不再限定原定「${zone.label} type=${zone.type}」分区）；日期/评分/字幕/磁链仅对已读取页本地过滤，翻页仍是未按这些条件过滤的跨分区关键词页。`;
  const publicRes = await getText(new URL(publicPath, JAVDB_ORIGIN).href, signal);
  if (signal?.aborted) return denied('error', '请求已取消。', publicSource, publicScope);
  const err = urlError(publicRes, publicSource, publicScope);
  if (err) {
    return {
      ...err,
      message: `已回退公开检索：${fallbackNote}。回退本应为全站全部分区关键词检索（不限${zone.label}），但回退请求也失败：${err.message ?? '未知错误'}`,
    };
  }
  const doc = documentFromHtml(publicRes.text);
  const filtered = filterAdvancedRows(parseMovieCards(doc, publicRes.finalUrl), query, { localKeyword: false, localServerFields: true });
  return {
    items: filtered,
    page: parsePagination(doc, publicRes.finalUrl, currentPage),
    source: publicSource,
    scope: publicScope,
    access: filtered.length ? 'ok' : 'empty',
    message: [`已回退公开检索：${fallbackNote}；范围是全站全部分区关键词检索（不限原定${zone.label}分区）。`, bothFiltersNote, !filtered.length ? '当前页无符合全部本地组合条件的结果（回退关键词由服务端跨区检索成功，其他条件仅本地过滤本页），可放宽条件或翻页。' : undefined].filter(Boolean).join(' '),
  };
}

export type MagnetSourceId = (typeof ALL_MAGNET_SOURCES)[number];

const TORRENT_SOURCES: Record<Exclude<MagnetSourceId, 'javdb'>, { name: string; buildUrl: (kw: string, page: number) => string }> = {
  sukebei: {
    name: 'Sukebei',
    buildUrl: (kw, p) => `https://sukebei.nyaa.si/?f=0&c=0_0&q=${encodeURIComponent(kw)}&p=${p}`,
  },
  u9a9: {
    name: 'U9A9',
    buildUrl: (kw, p) => `https://u9a9.com/?type=2&search=${encodeURIComponent(kw)}&p=${p}`,
  },
  u3c3: {
    name: 'U3C3',
    buildUrl: (kw, p) => `https://u3c3.com/?search2=a8lr16lo&search=${encodeURIComponent(kw)}&p=${p}`,
  },
};

/** G. Magnet aggregation: strict selected sources, no default fallback, keyword-matched, real external pagination. */
export async function loadMagnets(
  keyword: string,
  sources: MagnetSourceId[],
  page: number,
  javdbMovieId: string | null,
  signal?: AbortSignal,
): Promise<FeatureResult> {
  const source = 'JavDB 本站磁力 + Sukebei / U9A9 / U3C3 公开种子检索';
  const scope = '仅请求已勾选的磁力来源；JavDB 本站按你的登录/会员权限读取并遵循当前关键词过滤，其余为公开种子站真实分页检索。磁力仅作纯文本复制。';
  const kw = keyword.trim();
  const currentPage = safePage(page);
  const selected = ALL_MAGNET_SOURCES.filter((id) => sources.includes(id));
  if (!selected.length) {
    return denied('error', '请至少勾选一个磁力来源；未勾选任何来源时不会发起请求。', source, scope);
  }
  const externalIds = selected.filter((id): id is Exclude<MagnetSourceId, 'javdb'> => id !== 'javdb');
  if (externalIds.length && !kw) {
    return denied('error', '已勾选外部种子来源，关键词不能为空；为避免空关键词外发，本次未发起任何请求。', source, scope);
  }
  const validMovieId = javdbMovieId && /^[\w-]{1,128}$/.test(javdbMovieId) ? javdbMovieId : null;
  if (!externalIds.length && !validMovieId) {
    return denied('error', '仅勾选 JavDB 本站磁力时需要在影片详情页（或有效的当前影片上下文）读取；请补充关键词或勾选公开来源。', source, scope);
  }

  const tasks = selected.map(async (id): Promise<{ id: MagnetSourceId; rows: RowItem[]; notice: string; access: AccessState; page: PageInfo | null }> => {
    if (id === 'javdb') {
      if (!validMovieId) {
        return { id, rows: [], notice: 'JavDB 本站：当前页面不是影片详情页，未读取本站磁力', access: 'empty', page: null };
      }
      const res = await getText(`${JAVDB_ORIGIN}/v/${validMovieId}`, signal);
      if (res.access !== 'ok') return { id, rows: [], notice: `JavDB 本站：${res.message ?? '读取失败'}`, access: res.access, page: null };
      const allRows = parseMagnets(documentFromHtml(res.text), res.finalUrl);
      const lowerKw = kw.toLowerCase();
      const rows = lowerKw
        ? allRows.filter((row) => [row.title, row.meta, ...row.tags].join(' ').toLowerCase().includes(lowerKw))
        : allRows;
      const notice = rows.length
        ? `JavDB 本站：${rows.length} 条${lowerKw ? `（详情页 ${allRows.length} 条中匹配关键词）` : ''}`
        : lowerKw ? `JavDB 本站：详情页 ${allRows.length} 条磁力中无匹配「${kw}」的条目` : 'JavDB 本站：本页未展示磁力';
      return { id, rows, notice, access: rows.length ? 'ok' : 'empty', page: null };
    }
    const cfg = TORRENT_SOURCES[id];
    const url = cfg.buildUrl(kw, currentPage);
    const safe = parseSafeHttpUrl(url);
    if (!safe || !['sukebei.nyaa.si', 'u9a9.com', 'u3c3.com'].includes(safe.hostname)) {
      return { id, rows: [], notice: `${cfg.name}：来源地址无效`, access: 'error', page: null };
    }
    const res = await getText(safe.href, signal);
    if (res.access !== 'ok') return { id, rows: [], notice: `${cfg.name}：${res.message ?? '读取失败'}`, access: res.access, page: null };
    const doc = documentFromHtml(res.text);
    const rows = parseTorrentRows(doc, res.finalUrl, cfg.name, kw);
    const pageInfo = parseTorrentPagination(doc, res.finalUrl, currentPage);
    return { id, rows, notice: `${cfg.name}：第 ${currentPage} 页 ${rows.length} 条${pageInfo.hasNext ? '（站点有下一页）' : ''}`, access: rows.length ? 'ok' : 'empty', page: pageInfo };
  });

  const outcomes = await Promise.all(tasks);
  const items = dedupeRows(outcomes.flatMap((o) => o.rows));
  const externalPages = outcomes.map((o) => o.page).filter((p): p is PageInfo => p !== null);
  const nextCandidates = externalPages
    .filter((p) => p.hasNext && p.nextPage !== null && p.nextPage > currentPage)
    .map((p) => p.nextPage as number);
  const hasNext = nextCandidates.length > 0;
  const nextPage = hasNext ? Math.min(...nextCandidates) : null;
  const hasPrev = externalPages.length > 0 && currentPage > 1;

  let access: AccessState = 'ok';
  if (!items.length) {
    const anyReadableSource = outcomes.some((o) => o.access === 'ok' || o.access === 'empty');
    const firstFailure = outcomes.find((o) => o.access !== 'ok' && o.access !== 'empty');
    access = anyReadableSource || !firstFailure ? 'empty' : firstFailure.access;
  }
  return {
    items,
    page: {
      hasNext,
      hasPrev,
      nextPage,
      prevPage: hasPrev ? currentPage - 1 : null,
      currentPage,
      maxPage: null,
    },
    source,
    scope,
    access,
    message: outcomes.map((o) => o.notice).join('；'),
  };
}

export const SOURCE_INFO = {
  fc2: {
    title: 'A · FC2 详情',
    intro: '公开 FC2 目录/详情 + 你的 JavDB 账号可读的站内详情，按来源标明范围。',
  },
  playback: {
    title: 'B · 热播排行',
    intro: 'JavDB 热播榜按账号权限读取；另提供明确标注的公开分类影片榜（非热播榜）。',
  },
  top250: {
    title: 'C · TOP250',
    intro: 'JavDB 原生 TOP250 真实分页，按年份/类别筛选；权限受限时如实提示。',
  },
  comments: {
    title: 'D · 全部评论',
    intro: '按站点短评分页逐页加载（单次最多连续 10 页），支持关键词/评分筛选与排序。',
  },
  related: {
    title: 'E · 相关清单',
    intro: '按站点相关清单接口逐页读取，仅展示你账号有权访问的清单。',
  },
  advanced: {
    title: 'F · 进阶组合搜索',
    intro: '原生 /search_advanced 仅有码(默认,type=0)、无码(1)、欧美(2)、FC2(3)、动漫(4)五区，无全分区选项。以 q（非 keyword，有词时 qm=all）、sb（0相关度/1发布日期）、type、score_min、released_start/released_end 在所选分区服务端全站检索并真实分页，不是首屏本地过滤；字幕/磁链仅在当前已加载页本地筛选。原生检索不可用（或显式全分区关键词请求）回退 /search?f=all 时，仅关键词跨全站所有分区服务端检索（不限所选分区），其他条件只本地过滤当前页，结果范围会明示。',
  },
  magnet: {
    title: 'G · 磁力',
    intro: '本站磁力（账号权限）与公开种子站聚合，按信息哈希去重，磁力纯文本复制。',
  },
} as const;
