import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { findCodes, extractFirstCode } from './matcher.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { ENGINES, getEnginesForKind, toSafeHttpUrl, buildSearchUrl } from './engines.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { parseJavBusHtml, parseJavDbHtml, parseFc2HubHtml, pruneCache, createDetailFetcher, CACHE_TTL_MS, CACHE_MAX_ENTRIES } from './fetcher.ts';
import type { AvDetail, FetchResponse } from './fetcher';

const meta = JSON.parse(
  readFileSync(fileURLToPath(new URL('../meta.json', import.meta.url)), 'utf8'),
) as Record<string, unknown>;

function firstMatch(text: string) {
  const matches = findCodes(text);
  assert.equal(matches.length, 1, `expected 1 match in ${text}: ${JSON.stringify(matches)}`);
  return matches[0];
}

test('matcher identifies regular, uncensored, FC2 and amateur codes with normalization', () => {
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('ABP-123')),
    { code: 'ABP-123', kind: 'regular' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('ssis-001')),
    { code: 'SSIS-001', kind: 'regular' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('123456-789')),
    { code: '123456-789', kind: 'uncensored' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('heyzo_1234')),
    { code: 'HEYZO-1234', kind: 'uncensored' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('CARIB-123456-789')),
    { code: 'CARIB-123456-789', kind: 'uncensored' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('FC2-PPV-1234567')),
    { code: 'FC2-PPV-1234567', kind: 'fc2' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('FC2-1234567')),
    { code: 'FC2-PPV-1234567', kind: 'fc2' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('SIRO-1234')),
    { code: 'SIRO-1234', kind: 'amateur' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('200GANA-1234')),
    { code: '200GANA-1234', kind: 'amateur' },
  );
  assert.deepEqual(
    (({ code, kind }) => ({ code, kind }))(firstMatch('259LUXU-1234')),
    { code: '259LUXU-1234', kind: 'amateur' },
  );

  const multi = findCodes('新片 SSIS-001 与 FC2-PPV-7654321、200GANA-5678 推荐');
  assert.deepEqual(
    multi.map((m) => m.code),
    ['SSIS-001', 'FC2-PPV-7654321', '200GANA-5678'],
  );
  assert.deepEqual(extractFirstCode(' 推荐: ABP-456 和 IPX-999 '), { code: 'ABP-456', kind: 'regular' });
});

test('matcher rejects technical tokens, ratings and URL fragments', () => {
  const bad = [
    'UTF-8',
    'HTTP-200',
    'MP4-1080',
    'COVID-19',
    'SHA-256',
    'WIN-10',
    'ISO-8601',
    'CRC-32',
    'PG-13',
    'WD-40',
    'ERC-20',
    'https://example.com/abc-123',
    'http://foo.com/ABP-123',
    'www.example.com/SSIS-001',
    'https://example.com/?redirect=ABP-123',
    'version UTF-8 or ISO-8601 (MP4-1080, HTTP-200)',
  ];
  for (const s of bad) {
    assert.deepEqual(findCodes(s), [], `unexpected match in ${s}`);
    assert.equal(extractFirstCode(s), null, `unexpected selection code in ${s}`);
  }
});

test('engines expose 7 engines, category lists and strict http(s) URLs with encoding', () => {
  assert.equal(ENGINES.length, 7);
  assert.equal(new Set(ENGINES.map((e) => e.id)).size, 7);

  for (const kind of ['regular', 'uncensored', 'fc2', 'amateur'] as const) {
    const list = getEnginesForKind(kind);
    assert.ok(list.length >= 4, `${kind} should have search engines`);
    if (kind === 'fc2') assert.equal(list[0].id, 'fc2hub');
  }

  const tricky = 'ABP 123&x=<script>';
  for (const engine of ENGINES) {
    const built = engine.buildUrl(tricky);
    assert.ok(built, `${engine.id} returned null`);
    const url = new URL(built!);
    assert.ok(url.protocol === 'http:' || url.protocol === 'https:');
    assert.ok(!built!.includes('<script>'));
    assert.ok(url.href.startsWith('https://'));
  }

  const javdbUrl = ENGINES.find((e) => e.id === 'javdb')!.buildUrl('ABP-123')!;
  assert.equal(new URL(javdbUrl).searchParams.get('q'), 'ABP-123');
  assert.equal(new URL(javdbUrl).searchParams.get('f'), 'all');
});

test('URL helpers and engine builder reject javascript: and data: protocols', () => {
  for (const bad of [
    'javascript:alert(1)',
    '  javascript:alert(1)  ',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '',
  ]) {
    assert.equal(toSafeHttpUrl(bad), null, bad);
    assert.equal(buildSearchUrl(bad, 'ABP-123'), null, bad);
  }
  assert.equal(toSafeHttpUrl('https://example.com/a b'), 'https://example.com/a%20b');
  assert.equal(toSafeHttpUrl('/pics/x.jpg', 'https://javbus.com/'), 'https://javbus.com/pics/x.jpg');
});

const JAVBUS_HTML = `<!DOCTYPE html>
<html><head><title>SSIS-001 サンプルタイトル - JavBus</title></head>
<body>
<div class="container">
  <h3>SSIS-001 サンプルタイトル</h3>
  <div class="screencap"><a class="bigImage" href="/pics/cover/xyz_b.jpg"><img src="/pics/cover/xyz.jpg" alt="cover"></a></div>
  <div class="info">
    <p><span class="header">發行日期:</span> 2024-05-01</p>
    <p><span class="star-name"><a href="/star/1">演員甲</a></span> <span class="star-name"><a href="/star/2">演員乙</a></span></p>
    <p>
      <span class="genre"><label><input type="checkbox" name="gr_sel" value="1">中文字幕</label></span>
      <span class="genre"><label><input type="checkbox" name="gr_sel" value="2">單體作品</label></span>
    </p>
  </div>
</div>
<script>if (1 < 2) { console.log("script < tag"); }</script>
</body></html>`;

const JAVDB_HTML = `<!DOCTYPE html>
<html><head><title>FC2-PPV-1234567 テスト作品 - JavDB</title></head>
<body>
<div class="video-meta-panel"><img src="/images/cover-javdb.jpg" class="video-cover"></div>
<strong class="current-title">FC2-PPV-1234567 テスト作品</strong>
<div class="panel-block"><strong>日期:</strong> 2023-10-11</div>
<div class="panel-block"><strong>演員:</strong><span><a href="/actors/1">女優A</a><strong class="symbol female">♀</strong>, <a href="/actors/2">女優B</a></span></div>
<div class="panel-block"><strong>類別:</strong><span><a href="/tags/1">素人</a>, <a href="/tags/2">美少女</a></span></div>
</body></html>`;

const FC2_HTML = `<!DOCTYPE html>
<html><head>
<meta property="videos:published_time" content="2023-08-01T12:00:00+09:00">
<meta name="keywords" content="FC2, 個人撮影, 素人">
</head>
<body>
<h1 class="fc2-title">FC2-PPV-1234567 個人撮影作品</h1>
<div class="col-xl-4"><div class="card-body"><div class="row">
<a href="/contents/cover-full.jpg"><img src="/thumb-small.jpg"></a>
</div></div></div>
</body></html>`;

test('fetcher parsers extract cover/title/date/actors/tags and resolve relative https URLs', () => {
  const jb = parseJavBusHtml(JAVBUS_HTML, 'SSIS-001');
  assert.ok(jb);
  assert.equal(jb.title, 'SSIS-001 サンプルタイトル');
  assert.equal(jb.coverUrl, 'https://www.javbus.com/pics/cover/xyz.jpg');
  assert.equal(jb.date, '2024-05-01');
  assert.deepEqual(jb.actors, ['演員甲', '演員乙']);
  assert.deepEqual(jb.tags, ['中文字幕', '單體作品']);
  assert.equal(jb.source, 'javbus');

  const jd = parseJavDbHtml(JAVDB_HTML, 'FC2-PPV-1234567');
  assert.ok(jd);
  assert.equal(jd.title, 'FC2-PPV-1234567 テスト作品');
  assert.equal(jd.coverUrl, 'https://javdb.com/images/cover-javdb.jpg');
  assert.equal(jd.date, '2023-10-11');
  assert.deepEqual(jd.actors, ['女優A', '女優B']);
  assert.deepEqual(jd.tags, ['素人', '美少女']);

  const fc2 = parseFc2HubHtml(FC2_HTML, 'FC2-PPV-1234567');
  assert.ok(fc2);
  assert.equal(fc2.title, 'FC2-PPV-1234567 個人撮影作品');
  assert.equal(fc2.coverUrl, 'https://fc2hub.com/contents/cover-full.jpg');
  assert.equal(fc2.date, '2023-08-01');
  assert.deepEqual(fc2.tags, ['FC2', '個人撮影', '素人']);

  // HTTP cover URLs are allowed (http:/https: whitelist), other schemes are not.
  const httpCover = JAVBUS_HTML.replace('src="/pics/cover/xyz.jpg"', 'src="http://pics.dmm.co.jp/mono/movie/adult/xpl.jpg"');
  assert.equal(parseJavBusHtml(httpCover, 'SSIS-001')?.coverUrl, 'http://pics.dmm.co.jp/mono/movie/adult/xpl.jpg');
});

test('fetcher parsers reject javascript:/data: cover URLs and empty pages', () => {
  const evilJavBus = JAVBUS_HTML.replace('src="/pics/cover/xyz.jpg"', 'src="javascript:alert(1)"');
  assert.equal(parseJavBusHtml(evilJavBus, 'SSIS-001')?.coverUrl, null);

  const evilJavDb = JAVDB_HTML.replace('src="/images/cover-javdb.jpg"', 'src="data:text/html,<script>alert(1)</script>"');
  assert.equal(parseJavDbHtml(evilJavDb, 'FC2-PPV-1234567')?.coverUrl, null);

  const evilFc2 = FC2_HTML.replace('href="/contents/cover-full.jpg"', 'href="javascript:alert(2)"');
  assert.equal(parseFc2HubHtml(evilFc2, 'FC2-PPV-1234567')?.coverUrl, null);

  assert.equal(parseJavBusHtml('<html><head><title>JavBus</title></head><body></body></html>', 'ABP-1'), null);
  assert.equal(parseJavDbHtml('<html><body><div class="movie-list"><div class="item">ABP-1</div></div></body></html>', 'ABP-1'), null);
  assert.equal(parseFc2HubHtml('<html><body>search results</body></html>', 'FC2-PPV-1'), null);
});

function makeDetail(code: string): AvDetail {
  return {
    code,
    title: `${code} Title`,
    coverUrl: `https://www.javbus.com/pics/${encodeURIComponent(code)}.jpg`,
    date: '2024-01-01',
    actors: ['演員A'],
    tags: ['標籤A'],
    detailUrl: `https://www.javbus.com/${encodeURIComponent(code)}`,
    source: 'javbus',
  };
}

test('pruneCache expires entries older than 7 days and caps size at 200 LRU entries', () => {
  const now = 1_700_000_000_000;
  const store: Record<string, { ts: number; detail: AvDetail }> = {
    FRESH: { ts: now - 1000, detail: makeDetail('FRESH') },
    EXPIRED: { ts: now - CACHE_TTL_MS - 1, detail: makeDetail('EXPIRED') },
  };
  for (let i = 0; i < 250; i++) {
    store[`CODE-${i}`] = { ts: now - 5000 + i, detail: makeDetail(`CODE-${i}`) };
  }
  const pruned = pruneCache(store, now);
  const keys = Object.keys(pruned);
  assert.equal(keys.length, CACHE_MAX_ENTRIES);
  assert.equal('EXPIRED' in pruned, false);
  assert.equal('FRESH' in pruned, true);
  // FRESH takes 1 slot, so 199 CODE entries survive: CODE-0..CODE-50 evicted, CODE-51..CODE-249 kept.
  assert.equal('CODE-0' in pruned, false);
  assert.equal('CODE-50' in pruned, false);
  assert.equal('CODE-51' in pruned, true);
  assert.equal('CODE-249' in pruned, true);
});

test('createDetailFetcher deduplicates concurrent requests and respects cache TTL', async () => {
  const nowBase = 1_700_000_000_000;
  let clock = nowBase;
  let networkCalls = 0;
  const persisted: Record<string, { ts: number; detail: AvDetail }> = {};

  const fetcher = createDetailFetcher({
    now: () => clock,
    loadCache: () => persisted,
    saveCache: (data) => {
      for (const k of Object.keys(persisted)) delete persisted[k];
      Object.assign(persisted, data);
    },
    request: async (url) => {
      networkCalls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { status: 200, responseText: JAVBUS_HTML, finalUrl: url };
    },
  });

  const [r1, r2, r3] = await Promise.all([
    fetcher.fetchDetail('SSIS-001', 'regular'),
    fetcher.fetchDetail('SSIS-001', 'regular'),
    fetcher.fetchDetail('SSIS-001', 'regular'),
  ]);
  assert.equal(networkCalls, 1, 'concurrent requests must share one network fetch');
  assert.equal(r1?.title, 'SSIS-001 サンプルタイトル');
  assert.equal(r1, r2);

  await fetcher.fetchDetail('SSIS-001', 'regular');
  assert.equal(networkCalls, 1, 'cache hit must not call network');

  clock += CACHE_TTL_MS + 1000;
  await fetcher.fetchDetail('SSIS-001', 'regular');
  assert.equal(networkCalls, 2, 'expired cache entry must be refetched');
});

test('createDetailFetcher falls back JavBus->JavDB and FC2Hub->JavDB and never rejects on errors', async () => {
  const requestedUrls: string[] = [];
  const javdbSearchHtml = `<html><body><div class="movie-list">
    <div class="item"><a href="https://evil.javdb.com/v/evil1"><span>SSIS-001</span></a></div>
    <div class="item"><a href="/v/abc123"><span>FC2-PPV-9999999</span></a></div>
    <div class="item"><a href="/v/def456"><span>SSIS-001</span></a></div>
    <div class="item"><a href="/v/wrong999"><span>MISMATCH-123</span></a></div>
    <div class="item"><a href="javascript:alert(1)">SSIS-001 bad</a></div>
  </div></body></html>`;

  const fetcher = createDetailFetcher({
    request: async (url): Promise<FetchResponse> => {
      requestedUrls.push(url);
      if (url.startsWith('https://www.javbus.com/')) {
        return { status: 404, responseText: 'not found' };
      }
      if (url.startsWith('https://fc2hub.com/')) {
        throw new Error('fc2hub timeout');
      }
      if (url.startsWith('https://javdb.com/search')) {
        return { status: 200, responseText: javdbSearchHtml, finalUrl: url };
      }
      if (url === 'https://javdb.com/v/def456') {
        return { status: 200, responseText: `${JAVDB_HTML}<!-- SSIS-001 -->`, finalUrl: url };
      }
      if (url === 'https://javdb.com/v/abc123') {
        return { status: 200, responseText: `${JAVDB_HTML}<!-- FC2-PPV-9999999 -->`, finalUrl: url };
      }
      if (url === 'https://javdb.com/v/wrong999') {
        return { status: 200, responseText: JAVDB_HTML, finalUrl: url };
      }
      return { status: 500, responseText: '' };
    },
  });

  const regular = await fetcher.fetchDetail('SSIS-001', 'regular');
  assert.ok(regular, 'JavBus failure should fall back to JavDB result');
  assert.equal(regular.source, 'javdb');
  assert.ok(requestedUrls.some((u) => u.startsWith('https://www.javbus.com/')));
  assert.ok(requestedUrls.includes('https://javdb.com/v/def456'), 'must follow matching JavDB result URL');
  assert.equal(requestedUrls.some((u) => u.includes('evil.javdb.com')), false, 'must reject arbitrary javdb subdomain');

  const mismatched = await fetcher.fetchDetail('MISMATCH-123', 'regular');
  assert.equal(mismatched, null, 'must reject same-domain detail page whose content does not match code');

  requestedUrls.length = 0;
  const fc2 = await fetcher.fetchDetail('FC2-PPV-9999999', 'fc2');
  assert.ok(fc2, 'FC2Hub failure should fall back to JavDB');
  assert.equal(fc2.source, 'javdb');
  assert.equal(requestedUrls[0], 'https://fc2hub.com/search?kw=FC2-PPV-9999999');

  const alwaysFailing = createDetailFetcher({
    request: async () => {
      throw new Error('network down');
    },
  });
  const failed = await alwaysFailing.fetchDetail('ABP-123', 'regular');
  assert.equal(failed, null);
  assert.equal(await alwaysFailing.fetchDetail('javascript:alert(1)', 'regular'), null);
});

test('meta.json obeys match/grant/connect/permission safety rules', () => {
  assert.equal(meta.name, '番号快捷搜索 (AV Quick Search)');
  assert.equal(meta.namespace, 'my-userscripts');
  assert.equal(meta.version, '0.1.0');
  assert.equal(meta.runAt, 'document-idle');
  assert.deepEqual(meta.grant, ['GM_xmlhttpRequest', 'GM_getValue', 'GM_setValue']);
  assert.deepEqual(meta.connect, ['javbus.com', 'www.javbus.com', 'javdb.com', 'fc2hub.com']);
  assert.equal('require' in meta, false, 'no external CDN @require allowed');

  assert.ok(Array.isArray(meta.match));
  const matches = meta.match as string[];
  assert.ok(matches.length >= 18);
  for (const pattern of matches) {
    assert.ok(pattern.startsWith('https://'), `match must be https: ${pattern}`);
    assert.ok(!pattern.includes('*://'));
    assert.notEqual(pattern, '*://*/*');
    assert.notEqual(pattern, '<all_urls>');
    assert.match(pattern, /^https:\/\/[a-z0-9.-]+\/\*$/i);
  }
});

test('UI source uses safe DOM APIs (no innerHTML concatenation)', () => {
  for (const file of ['index.ts', 'menu.ts', 'scanner.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8');
    assert.ok(!src.includes('innerHTML'), `${file} must not use innerHTML`);
    assert.ok(!src.includes('insertAdjacentHTML'), `${file} must not use insertAdjacentHTML`);
  }
  const menuSrc = readFileSync(fileURLToPath(new URL('./menu.ts', import.meta.url)), 'utf8');
  assert.ok(menuSrc.includes('noopener noreferrer'));
});
