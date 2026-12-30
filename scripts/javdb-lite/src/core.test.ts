import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error -- node --test with TypeScript stripping requires explicit .ts extensions
import { classifyAccess, EXTERNAL_HOSTS, JAVDB_HOSTS, parseSafeHttpUrl } from './net.ts';
// @ts-expect-error -- node --test with TypeScript stripping requires explicit .ts extensions
import { buildPageUrl, dedupeRows, extractInfoHash, filterRows, isHdText, isSubtitleText, localPage, parseFc2CmadbDetail, parseSizeMb, sortRows } from './parse.ts';
// @ts-expect-error -- node --test with TypeScript stripping requires explicit .ts extensions
import { normalizeFc2Id } from './features.ts';

test('parseSafeHttpUrl rejects dangerous protocols and credentials', () => {
  assert.equal(parseSafeHttpUrl('https://javdb.com/v/E2630')?.href, 'https://javdb.com/v/E2630');
  assert.equal(parseSafeHttpUrl('/v/E2630', 'https://javdb.com/')?.href, 'https://javdb.com/v/E2630');
  assert.equal(parseSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(parseSafeHttpUrl('magnet:?xt=urn:btih:abc'), null);
  assert.equal(parseSafeHttpUrl('https://u:p@javdb.com/'), null);
  assert.equal(parseSafeHttpUrl('data:text/html,x'), null);
});

test('classifyAccess distinguishes login, vip, blocked and ok without bypassing', () => {
  assert.equal(classifyAccess(401, 'https://javdb.com/rankings/top', '{"ok":false,"login_required":true}', true).access, 'login');
  assert.equal(classifyAccess(200, 'https://javdb.com/v/E2630/lists/related', 'need_vip', true).access, 'vip');
  assert.equal(classifyAccess(302, 'https://javdb.com/plans?src_scene=web_related_lists', '', true).access, 'vip');
  assert.equal(classifyAccess(200, 'https://sukebei.nyaa.si/', '<title>Just a moment...</title>', false).access, 'blocked');
  assert.equal(classifyAccess(403, 'https://u9a9.com/', 'Forbidden', false).access, 'blocked');
  assert.equal(classifyAccess(200, 'https://javdb.com/v/E2630', '<div id="magnets-content"></div>', true).access, 'ok');
});

test('exact host allowlists contain no wildcards', () => {
  for (const host of [...EXTERNAL_HOSTS, ...JAVDB_HOSTS]) {
    assert.ok(!host.includes('*'), `wildcard host: ${host}`);
    assert.ok(!host.includes('/'), `host contains path: ${host}`);
  }
  assert.equal(EXTERNAL_HOSTS.has('u9a9.com'), true);
  assert.equal(EXTERNAL_HOSTS.has('fc2cmadb.com'), true);
});

test('extractInfoHash accepts 40-hex and 32-base32 magnet hashes only', () => {
  const hex = '0123456789abcdef0123456789abcdef01234567';
  assert.equal(extractInfoHash(`magnet:?xt=urn:btih:${hex}&dn=test`), hex.toUpperCase());
  assert.equal(extractInfoHash('magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
  assert.equal(extractInfoHash('https://example.com/file'), null);
  assert.equal(extractInfoHash('magnet:?xt=urn:btih:short'), null);
});

test('parseSizeMb normalizes JavDB numeric MB and tracker human sizes', () => {
  assert.equal(parseSizeMb('6010'), 6010);
  assert.equal(parseSizeMb('10.31 GB'), 10.31 * 1024);
  assert.equal(parseSizeMb('512MB'), 512);
  assert.equal(parseSizeMb('1.5 TB'), 1.5 * 1048576);
  assert.equal(parseSizeMb('unknown'), undefined);
});

test('tag detection covers Chinese and English labels', () => {
  assert.equal(isHdText('高清 1080P'), true);
  assert.equal(isHdText('字幕'), false);
  assert.equal(isSubtitleText('中字磁链'), true);
  assert.equal(isSubtitleText('HD'), false);
});

test('filterRows and sortRows apply actionable combined conditions', () => {
  const rows = [
    { id: '1', title: 'ABP-001 中字 高清', tags: ['中字', 'HD'], sizeMb: 5 * 1024, score: 4.5, date: '2026-01-01' },
    { id: '2', title: 'ABP-002', tags: [], sizeMb: 2 * 1024, score: 3.1, date: '2026-03-01' },
    { id: '3', title: 'XYZ-999 字幕', tags: ['字幕'], sizeMb: 12 * 1024, score: 4.9, date: '2025-12-01' },
  ];
  const hits = filterRows(rows, { keyword: 'abp', onlyHd: true, onlySubtitle: true, minSizeGb: 3, sort: 'date' });
  assert.deepEqual(hits.map((r) => r.id), ['1']);
  assert.deepEqual(sortRows(rows, 'score').map((r) => r.id), ['3', '1', '2']);
  assert.deepEqual(sortRows(rows, 'size').map((r) => r.id), ['3', '1', '2']);
});

test('dedupeRows removes duplicate infohash and duplicate hrefs', () => {
  const hash = '0123456789abcdef0123456789abcdef01234567';
  const rows = [
    { id: 'a', title: 'A', tags: [], magnet: `magnet:?xt=urn:btih:${hash}` },
    { id: 'b', title: 'B', tags: [], magnet: `magnet:?xt=urn:btih:${hash}&tr=udp://x` },
    { id: 'c', title: 'C', tags: [], href: 'https://javdb.com/lists/abc' },
    { id: 'd', title: 'D', tags: [], href: 'https://javdb.com/lists/abc' },
  ];
  assert.deepEqual(dedupeRows(rows).map((r) => r.id), ['a', 'c']);
});

test('localPage slices real loaded rows with explicit localPaging marker', () => {
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: String(i), title: `T${i}`, tags: [] }));
  const p1 = localPage(rows, 1, 20);
  assert.equal(p1.items.length, 20);
  assert.equal(p1.page.hasNext, true);
  assert.equal(p1.page.maxPage, 3);
  assert.equal(p1.page.localPaging, true);
  assert.equal(localPage(rows, 3, 20).items.length, 5);
});

test('buildPageUrl keeps same-origin relative path with encoded params', () => {
  assert.equal(buildPageUrl('/search', { q: 'ABP 001', f: 'all', sb: undefined }, 2), '/search?q=ABP+001&f=all&page=2');
  assert.equal(buildPageUrl('/rankings/top', { t: 'y2026' }, 1), '/rankings/top?t=y2026');
});

test('normalizeFc2Id accepts plain digits and FC2 prefixes', () => {
  assert.equal(normalizeFc2Id('FC2-1234567'), '1234567');
  assert.equal(normalizeFc2Id('FC2-PPV-5030661'), '5030661');
  assert.equal(normalizeFc2Id('12345'), '12345');
  assert.equal(normalizeFc2Id('FC2-abc'), null);
});

test('parseFc2CmadbDetail reads public JSON payload', () => {
  const html = '<html><script data-page="app" type="application/json">' + JSON.stringify({
    component: 'Articles/Show',
    props: {
      article: {
        video_id: 5030661, title: 'Public FC2 Title', release_date: '2026-12-29',
        duration: '02:14:55', image_url: 'https://contents-thumbnail2.fc2.com/a.png',
        writer: { name: 'Seller S' }, tags: [{ name: 'Tag A' }], comments: [{ id: 1 }],
      },
      actresses: [{ name: 'Actress A' }],
    },
  }) + '</script></html>';
  const rows = parseFc2CmadbDetail(html);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, 'FC2-5030661');
  assert.equal(rows[0].date, '2026-12-29');
  assert.equal(rows[0].cover, 'https://contents-thumbnail2.fc2.com/a.png');
  assert.ok(rows[0].tags.includes('Actress A'));
  assert.ok(rows[0].meta?.includes('公开评论 1'));
});
