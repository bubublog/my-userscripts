import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { gmRequest, type GmTransportRequest } from '../net.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { extractBestSubtitleFromZip, parseZipCentralDirectory, unzipEntries } from '../zip.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { DEFAULT_WEBDAV_ENDPOINT, encodeBasicAuth, isPrivateOrLocalHost, loadWebdavConfig, loadWebdavSyncMeta, resolveWebdavFileUrl, saveWebdavConfig, syncWithWebdav, testWebdavConnection } from '../webdav.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { downloadRemoteSubtitle, parseAvSubtitlesMovieLinks, parseAvSubtitlesSubtitleLinks, parseSubtitleCatSearchLinks, parseSubtitleCatSrtLinks, searchRemoteSubtitles, type HtmlDocumentLike, type HtmlNodeLike } from '../subtitle-remote.ts';
import type { BackupSnapshot } from '../library';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { createBackupSnapshot, parseBackupSnapshot, serializeBackupSnapshot, patchCollectionEntry } from '../library.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { loadCollectionsMap, saveCollectionEntry, STORAGE_KEYS } from '../storage.ts';

function installMemoryGm(seed: Record<string, unknown> = {}): { store: Record<string, unknown>; restore: () => void } {
  const store: Record<string, unknown> = structuredClone(seed);
  const prevGet = Object.getOwnPropertyDescriptor(globalThis, 'GM_getValue');
  const prevSet = Object.getOwnPropertyDescriptor(globalThis, 'GM_setValue');
  Object.defineProperty(globalThis, 'GM_getValue', { configurable: true, writable: true,
    value: (key: string, fallback?: unknown) => key in store ? structuredClone(store[key]) : fallback });
  Object.defineProperty(globalThis, 'GM_setValue', { configurable: true, writable: true,
    value: (key: string, value: unknown) => { store[key] = value === undefined ? undefined : structuredClone(value); } });
  return { store, restore() {
    if (prevGet) Object.defineProperty(globalThis, 'GM_getValue', prevGet); else delete (globalThis as Record<string, unknown>).GM_getValue;
    if (prevSet) Object.defineProperty(globalThis, 'GM_setValue', prevSet); else delete (globalThis as Record<string, unknown>).GM_setValue;
  } };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function buildZip(items: Array<{ name: string; content: string | Uint8Array; method?: 0 | 8; fakeUncompressedSize?: number }>): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let offset = 0;
  for (const item of items) {
    const nameBytes = enc.encode(item.name);
    const raw = typeof item.content === 'string' ? enc.encode(item.content) : item.content;
    const method = item.method ?? 0;
    const comp = method === 8 ? await deflateRaw(raw) : raw;
    const crc = crc32(raw);
    const uncompField = item.fakeUncompressedSize ?? raw.byteLength;

    const lh = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.byteLength, true); lv.setUint32(22, uncompField, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lh.set(nameBytes, 30);
    const local = new Uint8Array(lh.byteLength + comp.byteLength);
    local.set(lh, 0); local.set(comp, lh.byteLength);
    locals.push(local);

    const ch = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.byteLength, true); cv.setUint32(24, uncompField, true);
    cv.setUint16(28, nameBytes.byteLength, true); cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centrals.push(ch);
    offset += local.byteLength;
  }
  const cdSize = centrals.reduce((s, c) => s + c.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, items.length, true); ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const l of locals) { out.set(l, pos); pos += l.byteLength; }
  for (const c of centrals) { out.set(c, pos); pos += c.byteLength; }
  out.set(eocd, pos);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

function parseMiniHtml(html: string): HtmlDocumentLike {
  type Node = HtmlNodeLike & { tag: string; attrs: Record<string, string> };
  const nodes: Node[] = [];
  const readAttrs = (raw: string): Record<string, string> => {
    const attrs: Record<string, string> = {};
    for (const m of raw.matchAll(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
    }
    return attrs;
  };
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>|<input\b([^>]*)>|<form\b([^>]*)>/gi)) {
    const tag = m[1] !== undefined ? 'a' : m[3] !== undefined ? 'input' : 'form';
    const attrs = readAttrs(m[1] ?? m[3] ?? m[4] ?? '');
    const inner = (m[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    nodes.push({ tag, attrs, textContent: inner, getAttribute: (k: string) => attrs[k.toLowerCase()] ?? null });
  }
  return {
    querySelectorAll(sel: string): ArrayLike<HtmlNodeLike> {
      if (sel === 'a[href]') return nodes.filter((n) => n.tag === 'a' && 'href' in n.attrs);
      if (sel === 'input') return nodes.filter((n) => n.tag === 'input');
      if (sel === 'form[action]') return nodes.filter((n) => n.tag === 'form' && 'action' in n.attrs);
      return [];
    },
  };
}

test('A3 meta permissions and static source safety rules', () => {
  const meta = JSON.parse(readFileSync(fileURLToPath(new URL('../../meta.json', import.meta.url)), 'utf8')) as Record<string, unknown>;
  assert.equal(meta.version, '0.3.0');
  assert.deepEqual(meta.grant, ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest']);
  assert.deepEqual(meta.connect, ['dav.jianguoyun.com', 'www.subtitlecat.com', 'www.avsubtitles.com']);
  for (const f of ['net.ts', 'zip.ts', 'webdav.ts', 'subtitle-remote.ts', 'library-ui.ts', 'ui.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
    for (const banned of ['inner' + 'HTML', 'insertAdjacent' + 'HTML', 'unsafe' + 'Window']) {
      assert.equal(src.includes(banned), false, `${f} must not contain ${banned}`);
    }
    if (f !== 'net.ts') assert.equal(src.includes('GM_' + 'xmlhttpRequest'), false, `${f} must use net.ts gmRequest`);
  }
});

test('gmRequest enforces HTTPS, host whitelist, finalUrl redirect check, anonymous and timeout', async () => {
  let calls = 0;
  const transport = async (req: GmTransportRequest) => {
    calls++;
    assert.equal(req.anonymous, true);
    assert.equal(req.timeoutMs, 15000);
    return { status: 200, responseText: 'ok', responseHeaders: 'ETag: "abc"\r\nContent-Type: text/plain', finalUrl: req.url };
  };
  await assert.rejects(gmRequest({ url: 'http://dav.jianguoyun.com/a', allowedHosts: ['dav.jianguoyun.com'], transport }), /HTTPS/);
  await assert.rejects(gmRequest({ url: 'https://evil.com/a', allowedHosts: ['dav.jianguoyun.com'], transport }), /白名单/);
  await assert.rejects(gmRequest({ url: 'https://dav.jianguoyun.com/a', allowedHosts: ['*'], transport }), /非法/);
  await assert.rejects(gmRequest({ url: 'https://dav.jianguoyun.com/a', allowedHosts: [], transport }), /白名单/);
  assert.equal(calls, 0);

  const ok = await gmRequest({ url: 'https://dav.jianguoyun.com/dav/a.json', allowedHosts: ['DAV.jianguoyun.com'], transport });
  assert.equal(ok.status, 200);
  assert.equal(ok.header('etag'), '"abc"');
  assert.equal(calls, 1);

  // Cross-site 302 redirect (reported via finalUrl) must be rejected.
  const redirectTransport = async () => ({ status: 200, responseText: 'stolen', finalUrl: 'https://evil.example/harvest' });
  await assert.rejects(gmRequest({ url: 'https://www.subtitlecat.com/index.php?search=X', allowedHosts: ['www.subtitlecat.com'], transport: redirectTransport }), /白名单/);
  const httpRedirect = async () => ({ status: 200, responseText: 'x', finalUrl: 'http://www.subtitlecat.com/insecure' });
  await assert.rejects(gmRequest({ url: 'https://www.subtitlecat.com/a', allowedHosts: ['www.subtitlecat.com'], transport: httpRedirect }), /HTTPS/);

  const ctrl = new AbortController(); ctrl.abort();
  await assert.rejects(gmRequest({ url: 'https://www.subtitlecat.com/a', allowedHosts: ['www.subtitlecat.com'], signal: ctrl.signal, transport }), (e: Error) => e.name === 'AbortError');
});

test('ZIP Stored and Deflate extraction prefers Chinese subtitles and decodes UTF-8', async () => {
  const srtText = '1\n00:00:01,000 --> 00:00:03,000\n你好，世界（中文字幕）\n';
  const stored = await buildZip([
    { name: 'readme.txt', content: 'not a subtitle' },
    { name: 'movie.en.srt', content: '1\n00:00:01,000 --> 00:00:02,000\nEnglish\n' },
    { name: 'subs/movie.zh-CN.srt', content: srtText },
  ]);
  const bestStored = await extractBestSubtitleFromZip(stored);
  assert.ok(bestStored);
  assert.equal(bestStored.fileName, 'movie.zh-CN.srt');
  assert.equal(bestStored.content, srtText);
  assert.equal(bestStored.lang, 'zh');

  const vttText = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好 VTT\n';
  const deflated = await buildZip([
    { name: 'folder/', content: '' },
    { name: 'A.zh.vtt', content: vttText, method: 8 },
  ]);
  const bestDef = await extractBestSubtitleFromZip(deflated);
  assert.ok(bestDef);
  assert.equal(bestDef.format, 'vtt');
  assert.equal(bestDef.content, vttText);
});

test('ZIP blocks bombs (count, single size, total size, lying headers) and ignores path traversal', async () => {
  // >30 files
  const many = await buildZip(Array.from({ length: 31 }, (_, i) => ({ name: `f${i}.txt`, content: 'x' })));
  await assert.rejects(unzipEntries(many), /30/);

  // Single file > 2 MiB declared
  const bigSingle = await buildZip([{ name: 'big.srt', content: new Uint8Array(2 * 1024 * 1024 + 10), method: 8 }]);
  await assert.rejects(extractBestSubtitleFromZip(bigSingle), /2 MiB/);

  // Total > 4 MiB (3 x 1.5 MiB, each individually under 2 MiB)
  const chunk = new Uint8Array(1536 * 1024).fill(65);
  const bigTotal = await buildZip([1, 2, 3].map((n) => ({ name: `part${n}.srt`, content: chunk, method: 8 })));
  await assert.rejects(extractBestSubtitleFromZip(bigTotal), /4 MiB/);

  // Lying central/local uncompressed size claiming 10 bytes while actual stream inflates > 2 MiB
  const lying = await buildZip([{ name: 'lie.srt', content: new Uint8Array(3 * 1024 * 1024).fill(66), method: 8, fakeUncompressedSize: 10 }]);
  await assert.rejects(extractBestSubtitleFromZip(lying), /2 MiB/);

  // Traversal and absolute paths ignored
  const traversal = await buildZip([
    { name: '../evil.zh-CN.srt', content: '1\n00:00:01,000 --> 00:00:02,000\nBAD\n' },
    { name: '/abs.zh.srt', content: '1\n00:00:01,000 --> 00:00:02,000\nABS\n' },
    { name: 'ok.zh.srt', content: '1\n00:00:01,000 --> 00:00:02,000\nGOOD\n' },
  ]);
  const files = await unzipEntries(traversal);
  assert.deepEqual(files.map((f) => f.fileName), ['ok.zh.srt']);
  const best = await extractBestSubtitleFromZip(traversal);
  assert.ok(best);
  assert.equal(best.fileName, 'ok.zh.srt');
  assert.ok(parseZipCentralDirectory(traversal).length >= 1);
});

test('SubtitleCat parsers filter hosts and prefer Chinese; full search + SRT download works', async () => {
  const searchHtml = `
    <a href="/subs/100/SSIS-001.html">SSIS-001 detail</a>
    <a href="https://evil.example/subs/9/evil.html">evil</a>
    <a href="javascript:alert(1)">js</a>`;
  const links = parseSubtitleCatSearchLinks(parseMiniHtml(searchHtml), 'https://www.subtitlecat.com/index.php?search=SSIS-001');
  assert.deepEqual(links.detailUrls, ['https://www.subtitlecat.com/subs/100/SSIS-001.html']);

  const detailHtml = `
    <a href="/subs/100/SSIS-001.en.srt">English</a>
    <a href="/subs/100/SSIS-001.zh-TW.srt">繁體中文</a>
    <a href="/subs/100/SSIS-001.zh-CN.srt">简体中文</a>
    <a href="https://other.com/subs/x.zh.srt">offsite</a>`;
  const srtCands = parseSubtitleCatSrtLinks(parseMiniHtml(detailHtml), 'https://www.subtitlecat.com/subs/100/SSIS-001.html');
  assert.equal(srtCands.length, 3);
  assert.equal(srtCands[0].lang, 'zh-CN');
  assert.equal(srtCands[1].lang, 'zh-TW');

  // Use default DOMParser code path via a temporary global DOMParser stub.
  const prevDom = (globalThis as Record<string, unknown>).DOMParser;
  (globalThis as Record<string, unknown>).DOMParser = class { parseFromString(html: string) { return parseMiniHtml(html); } };
  try {
    const srtText = '1\n00:00:00,500 --> 00:00:03,000\n字幕猫内容\n';
    const transport = async (req: GmTransportRequest) => {
      assert.equal(req.anonymous, true);
      if (req.url.includes('index.php?search=')) return { status: 200, responseText: searchHtml, finalUrl: req.url };
      if (req.url.endsWith('SSIS-001.html')) return { status: 200, responseText: detailHtml, finalUrl: req.url };
      if (req.url.endsWith('.zh-CN.srt')) return { status: 200, responseText: srtText, response: srtText, finalUrl: req.url };
      return { status: 404, responseText: '', finalUrl: req.url };
    };
    const res = await searchRemoteSubtitles('SSIS-001', { transport, maxResults: 5 });
    assert.ok(res.candidates.some((c) => c.source === 'subtitlecat' && c.lang === 'zh-CN'));
    const sc = res.candidates.find((c) => c.lang === 'zh-CN')!;
    const dl = await downloadRemoteSubtitle(sc, { transport });
    assert.equal(dl.content, srtText);
    assert.equal(dl.fileName, 'SSIS-001.zh-CN.srt');

    // SubtitleCat failing must NOT block AVSubtitles candidates.
    const partialFailTransport = async (req: GmTransportRequest) => {
      if (req.url.includes('subtitlecat.com')) throw new Error('subtitlecat down');
      if (req.url.includes('search_results.php')) return { status: 200, responseText: '<a href="/movie99/">M</a>', finalUrl: req.url };
      if (req.url.endsWith('/movie99/')) return { status: 200, responseText: '<a href="/subtitles/zh/777">中文字幕</a>', finalUrl: req.url };
      return { status: 404, responseText: '', finalUrl: req.url };
    };
    const partial = await searchRemoteSubtitles('SSIS-001', { transport: partialFailTransport });
    assert.equal(partial.errors.length, 1);
    assert.match(partial.errors[0], /SubtitleCat/);
    assert.ok(partial.candidates.some((c) => c.source === 'avsubtitles' && c.subid === '777'));
  } finally {
    if (prevDom === undefined) delete (globalThis as Record<string, unknown>).DOMParser;
    else (globalThis as Record<string, unknown>).DOMParser = prevDom;
  }
});

test('AVSubtitles parsers and full subid/revid -> download_page -> download_sub ZIP flow', async () => {
  const movieLinks = parseAvSubtitlesMovieLinks(parseMiniHtml(`
    <a href="/movie123/">A</a><a href="https://evil.com/movie9/">bad</a><a href="/about/">about</a>
  `), 'https://www.avsubtitles.com/search_results.php?search=X');
  assert.deepEqual(movieLinks, ['https://www.avsubtitles.com/movie123/']);

  const subLinks = parseAvSubtitlesSubtitleLinks(parseMiniHtml(`
    <a href="/subtitles/en/11">English</a><a href="/subtitles/zh/22">Chinese</a><a href="/subtitles/zh/">bad</a>
  `), 'https://www.avsubtitles.com/movie123/');
  assert.equal(subLinks.length, 2);
  assert.equal(subLinks[0].lang, 'zh');

  const zipBuf = await buildZip([{ name: 'AV.zh-CN.srt', content: '1\n00:00:01,000 --> 00:00:04,000\nAV字幕内容\n', method: 8 }]);
  const seenPosts: Array<{ url: string; data: string }> = [];
  const transport = async (req: GmTransportRequest) => {
    assert.equal(req.anonymous, true);
    if (req.method === 'GET') {
      assert.ok(req.url.startsWith('https://www.avsubtitles.com/subtitles/'));
      return { status: 200, responseText: '<input type="hidden" name="subid" value="22"><input type="hidden" name="revid" value="33">', finalUrl: req.url };
    }
    seenPosts.push({ url: req.url, data: String(req.data) });
    if (req.url.endsWith('/download_page.php')) {
      return { status: 200, response: new TextEncoder().encode('<form action="download_sub.php"><input type="hidden" name="subid" value="22"><input type="hidden" name="revid" value="33"><input type="hidden" name="token" value="tok9"></form>').buffer as ArrayBuffer, finalUrl: req.url };
    }
    if (req.url.endsWith('/download_sub.php')) return { status: 200, response: zipBuf, finalUrl: req.url };
    return { status: 404, response: new ArrayBuffer(0), finalUrl: req.url };
  };
  const out = await downloadRemoteSubtitle({
    source: 'avsubtitles', title: 'Chinese', lang: 'zh', fileName: '22-zh.zip',
    detailUrl: 'https://www.avsubtitles.com/movie123/', downloadUrl: 'https://www.avsubtitles.com/subtitles/zh/22', subid: '22',
  }, { transport, parseHtml: (h) => parseMiniHtml(h) });
  assert.equal(out.fileName, 'AV.zh-CN.srt');
  assert.match(out.content, /AV字幕内容/);
  assert.equal(seenPosts.length, 2);
  assert.ok(seenPosts[0].url.endsWith('/download_page.php'));
  assert.match(seenPosts[0].data, /subid=22/);
  assert.match(seenPosts[0].data, /revid=33/);
  assert.ok(seenPosts[1].url.endsWith('/download_sub.php'));
  assert.match(seenPosts[1].data, /token=tok9/);

  // Direct ZIP response from download_page.php also works.
  const directTransport = async (req: GmTransportRequest) => {
    if (req.method === 'GET') return { status: 200, responseText: '<input type="hidden" name="subid" value="22"><input type="hidden" name="revid" value="33">', finalUrl: req.url };
    return { status: 200, response: zipBuf, finalUrl: req.url };
  };
  const direct = await downloadRemoteSubtitle({
    source: 'avsubtitles', title: 'Chinese', lang: 'zh', fileName: '22-zh.zip',
    detailUrl: 'https://www.avsubtitles.com/movie123/', downloadUrl: 'https://www.avsubtitles.com/subtitles/zh/22',
  }, { transport: directTransport, parseHtml: (h) => parseMiniHtml(h) });
  assert.equal(direct.content, out.content);
});

test('WebDAV config validation, Basic Auth and endpoint host restrictions', () => {
  assert.equal(DEFAULT_WEBDAV_ENDPOINT, 'https://dav.jianguoyun.com/dav/missav-enhance/backup.json');
  const b64 = encodeBasicAuth('me@example.com', '密码token').slice('Basic '.length);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  assert.equal(new TextDecoder().decode(bytes), 'me@example.com:密码token');

  assert.equal(isPrivateOrLocalHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLocalHost('192.168.1.2'), true);
  assert.equal(isPrivateOrLocalHost('10.0.0.1'), true);
  assert.equal(isPrivateOrLocalHost('localhost'), true);
  assert.equal(isPrivateOrLocalHost('dav.jianguoyun.com'), false);

  assert.throws(() => resolveWebdavFileUrl({ endpointUrl: 'http://dav.jianguoyun.com/dav/a.json', username: '', password: '', remotePath: '' }), /HTTPS/);
  assert.throws(() => resolveWebdavFileUrl({ endpointUrl: 'https://evil.com/dav/a.json', username: '', password: '', remotePath: '' }), /白名单/);
  const custom = resolveWebdavFileUrl({ endpointUrl: DEFAULT_WEBDAV_ENDPOINT, username: '', password: '', remotePath: 'folder 1/sub 备份.json' });
  assert.equal(custom.href, 'https://dav.jianguoyun.com/dav/missav-enhance/folder%201/sub%20%E5%A4%87%E4%BB%BD.json');
});

test('WebDAV sync MKCOL -> GET -> conditional PUT, ETag If-Match, 412 merge retries and credential isolation', async (t) => {
  const gm = installMemoryGm();
  t.after(() => gm.restore());
  saveCollectionEntry(patchCollectionEntry({ movieId: 'SSIS-001', slug: 'ssis-001', title: 'Local' }, { favorited: true }, 1000));

  const calls: GmTransportRequest[] = [];
  let remoteBody: string | null = null;
  let remoteEtag = '"v1"';

  const transport = async (req: GmTransportRequest) => {
    calls.push(req);
    assert.equal(req.anonymous, true);
    assert.equal(req.headers.Authorization, encodeBasicAuth('dav-user@example.com', 'dav-app-pass'));
    assert.ok(req.url.startsWith('https://dav.jianguoyun.com/'));
    if (req.method === 'MKCOL') return { status: 201, responseHeaders: '', finalUrl: req.url };
    if (req.method === 'GET') {
      return remoteBody === null
        ? { status: 404, responseText: '', responseHeaders: '', finalUrl: req.url }
        : { status: 200, responseText: remoteBody, responseHeaders: `ETag: ${remoteEtag}`, finalUrl: req.url };
    }
    if (req.method === 'PUT') {
      return { status: 201, responseHeaders: 'ETag: "v-new"', responseText: '', finalUrl: req.url };
    }
    return { status: 405, responseHeaders: '', finalUrl: req.url };
  };

  const cfg = saveWebdavConfig({ endpointUrl: DEFAULT_WEBDAV_ENDPOINT, username: 'dav-user@example.com', password: 'dav-app-pass', remotePath: '' });
  assert.deepEqual(loadWebdavConfig(), cfg);

  // First sync: remote 404 -> If-None-Match: *
  const r1 = await syncWithWebdav({ config: cfg, transport, now: () => 1_700_000_000_000 });
  assert.equal(r1.ok, true);
  assert.deepEqual(calls.filter((c) => c.method === 'MKCOL').map((c) => c.url), [
    'https://dav.jianguoyun.com/dav/',
    'https://dav.jianguoyun.com/dav/missav-enhance/',
  ]);
  const put1 = calls.find((c) => c.method === 'PUT')!;
  assert.equal(put1.headers['If-None-Match'], '*');
  assert.equal(put1.headers['If-Match'], undefined);
  assert.equal(loadWebdavSyncMeta().lastStatus, 'success');
  assert.equal(loadWebdavSyncMeta().lastSyncAt, 1_700_000_000_000);

  // Simulate remote containing a separate favorite + new ETag -> merge -> If-Match
  const remoteSnap = parseBackupSnapshot(serializeBackupSnapshot(createBackupSnapshot(500)));
  remoteSnap.data.collections['SSIS-002'] = { movieId: 'SSIS-002', slug: 'ssis-002', title: 'RemoteOnly', actresses: [], tags: [], maker: '', favorited: true, rating: 0, customTags: [], note: '', updatedAt: 2000 };
  remoteBody = JSON.stringify(remoteSnap);
  remoteEtag = '"v1"';

  // Inject a transient 412 on the FIRST PUT of the next sync to exercise re-GET -> merge -> PUT.
  let firstPutOfRound = true;
  let roundEtag = '"v2"';
  const conflictTransport = async (req: GmTransportRequest) => {
    if (req.method === 'PUT') {
      if (firstPutOfRound) {
        firstPutOfRound = false;
        roundEtag = '"v3"'; // someone else updated remote concurrently
        return { status: 412, responseText: '', responseHeaders: '', finalUrl: req.url };
      }
      calls.push(req);
      return { status: 204, responseHeaders: 'ETag: "v3-done"', finalUrl: req.url };
    }
    if (req.method === 'GET') return { status: 200, responseText: remoteBody!, responseHeaders: `ETag: ${roundEtag}`, finalUrl: req.url };
    return { status: 405, responseHeaders: '', finalUrl: req.url };
  };
  const r2 = await syncWithWebdav({ config: cfg, transport: conflictTransport, now: () => 1_700_000_100_000 });
  assert.equal(r2.ok, true);
  assert.equal(r2.attempts, 2);
  const put2 = calls.find((c) => c.headers['If-Match'])!;
  assert.equal(put2.headers['If-Match'], '"v3"'); // fresh ETag from re-GET after 412
  assert.equal(put2.headers['If-None-Match'], undefined);
  const uploadedSnap = JSON.parse(String(put2.data)) as BackupSnapshot;
  assert.ok(uploadedSnap.data.collections['SSIS-001']);
  assert.ok(uploadedSnap.data.collections['SSIS-002']);

  // Tombstone merge check from A2 still intact after sync merges
  const tomb = { ...uploadedSnap.data.collections['SSIS-001'], deletedAt: 5_000, favorited: false, updatedAt: 5_000 };
  remoteBody = JSON.stringify({ ...uploadedSnap, data: { ...uploadedSnap.data, collections: { 'SSIS-001': tomb } } });
  roundEtag = '"v4"';
  const r3 = await syncWithWebdav({ config: cfg, transport: conflictTransport, now: () => 1_700_000_200_000 });
  assert.equal(r3.ok, true);
  assert.equal(loadCollectionsMap(true)['SSIS-001']?.deletedAt, 5_000);
  assert.equal(loadCollectionsMap(false)['SSIS-001'], undefined);

  // Persistent 412 never overwrites unconditionally and gives up after max 2 retries (3 attempts total)
  let always412Puts = 0;
  const always412 = async (req: GmTransportRequest) => {
    if (req.method === 'PUT') { always412Puts++; assert.ok(req.headers['If-Match'] || req.headers['If-None-Match']); return { status: 412, responseHeaders: '', finalUrl: req.url }; }
    if (req.method === 'GET') return { status: 200, responseText: remoteBody!, responseHeaders: 'ETag: "v5"', finalUrl: req.url };
    return { status: 405, responseHeaders: '', finalUrl: req.url };
  };
  const r4 = await syncWithWebdav({ config: cfg, transport: always412 });
  assert.equal(r4.ok, false);
  assert.equal(always412Puts, 3); // initial + 2 retries
  assert.equal(loadWebdavSyncMeta().lastStatus, 'error');
  assert.ok(loadWebdavSyncMeta().lastError.length > 0);

  // 401 auth error message
  const authFail = async (req: GmTransportRequest) => req.method === 'MKCOL'
    ? { status: 401, responseHeaders: '', finalUrl: req.url } : { status: 401, responseHeaders: '', finalUrl: req.url };
  const r5 = await syncWithWebdav({ config: cfg, transport: authFail });
  assert.equal(r5.ok, false);
  assert.match(r5.message, /认证失败，请检查坚果云邮箱与应用专用密码/);
  const tFail = await testWebdavConnection({ config: cfg, transport: authFail });
  assert.equal(tFail.ok, false);
  assert.match(tFail.message, /认证失败/);

  // Credentials never enter backup snapshots, exported JSON or PUT payloads; syncMeta has no secrets.
  const snapJson = JSON.stringify(createBackupSnapshot());
  assert.ok(!snapJson.includes('dav-app-pass'));
  assert.ok(!snapJson.includes('dav-user@example.com'));
  for (const req of calls) {
    if (req.method === 'PUT') {
      assert.ok(!String(req.data).includes('dav-app-pass'));
      assert.ok(!String(req.data).includes('dav-user@example.com'));
    }
  }
  const syncMetaStored = JSON.stringify(gm.store[STORAGE_KEYS.syncMeta]);
  assert.ok(!syncMetaStored.includes('dav-app-pass'));
  // WebDAV config lives ONLY in its dedicated GM key
  assert.deepEqual(gm.store[STORAGE_KEYS.webdavConfig], cfg);
});

test('testWebdavConnection succeeds on MKCOL + GET 200/404', async (t) => {
  const gm = installMemoryGm();
  t.after(() => gm.restore());
  const cfg = { endpointUrl: DEFAULT_WEBDAV_ENDPOINT, username: 'u', password: 'p', remotePath: '' };
  const ok = await testWebdavConnection({ config: cfg, transport: async (req) => ({ status: req.method === 'MKCOL' ? 405 : 404, responseHeaders: '', finalUrl: req.url }) });
  assert.equal(ok.ok, true);
  assert.equal(loadWebdavSyncMeta().lastStatus, 'never');
});

test('A3 Codex security regressions: WebDAV rejects subtitle hosts, single-encodes MKCOL paths, and propagates AbortError', async (t) => {
  const gm = installMemoryGm();
  t.after(() => gm.restore());

  // 1. Subtitle hosts MUST NOT be accepted as WebDAV endpoints (zero Basic Auth requests sent)
  let subtitleHostRequests = 0;
  for (const badEndpoint of ['https://www.subtitlecat.com/dav/b.json', 'https://www.avsubtitles.com/dav/b.json']) {
    const res = await syncWithWebdav({
      config: { endpointUrl: badEndpoint, username: 'u@example.com', password: 'secret', remotePath: '' },
      transport: async () => { subtitleHostRequests++; return { status: 200, responseText: '{}', finalUrl: badEndpoint }; },
    });
    assert.equal(res.ok, false);
    assert.match(res.message, /白名单/);
  }
  assert.equal(subtitleHostRequests, 0);

  // 2. Custom remotePath with spaces and Chinese characters must only be percent-encoded ONCE in MKCOL
  const mkcolUrls: string[] = [];
  const res2 = await testWebdavConnection({
    config: { endpointUrl: DEFAULT_WEBDAV_ENDPOINT, username: 'u', password: 'p', remotePath: 'folder 1/sub 备份/backup.json' },
    transport: async (req) => {
      if (req.method === 'MKCOL') mkcolUrls.push(req.url);
      return { status: req.method === 'MKCOL' ? 405 : 404, responseHeaders: '', finalUrl: req.url };
    },
  });
  assert.equal(res2.ok, true);
  assert.ok(mkcolUrls.some((u) => u.endsWith('/folder%201/')));
  assert.ok(mkcolUrls.some((u) => u.endsWith('/folder%201/sub%20%E5%A4%87%E4%BB%BD/')));
  assert.ok(mkcolUrls.every((u) => !u.includes('%25')));

  // 3. Aborted searchRemoteSubtitles rejects with AbortError instead of returning empty/partial results
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => searchRemoteSubtitles('SSIS-001', { signal: ac.signal, transport: async () => ({ status: 200, responseText: '', finalUrl: 'https://www.subtitlecat.com/' }) }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});
