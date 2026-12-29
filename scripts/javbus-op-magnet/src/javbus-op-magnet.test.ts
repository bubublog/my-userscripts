import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { isFirstPageThreadUrl, findOpPostMessage, extractMagnetsFromElement } from './extractor.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { parseMagnet, normalizeInfoHash, serializeMagnet, mergeMagnetRecord } from './magnet.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { copyToClipboard } from './clipboard.ts';

const HEX_A = '0123456789abcdef0123456789abcdef01234567';
const BASE32_A = 'AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH';
const HEX_B = '89abcdef0123456789abcdef0123456789abcdef';
const HEX_C = 'aaaaaaaa1111bbbbbbbb2222cccccccc33333333';
const HEX_QUOTE = 'deadbeefcafebabe1234567890abcdef01234567';
const BTMH_A = '1220' + 'a'.repeat(64);

test('isFirstPageThreadUrl accepts only page 1 viewthread and static thread pages', () => {
  const yes = [
    'https://www.javbus.com/forum/forum.php?mod=viewthread&tid=12345',
    'https://www.javbus.com/forum.php?mod=viewthread&tid=12345&page=1',
    'https://www.javbus.com/forum/forum.php?mod=viewthread&tid=12345&page=1#pid1',
    'https://www.javbus.com/thread-12345-1-1.html',
    'https://www.busfan.cfd/forum/thread-12345-1-1.html?from=board',
    'http://javbus.com/thread-12345-1-0.html',
  ];
  const no = [
    'https://www.javbus.com/forum/forum.php?mod=viewthread&tid=12345&page=2',
    'https://www.javbus.com/thread-12345-2-1.html',
    'https://www.javbus.com/forum/thread-12345-2-1.html',
    'https://www.javbus.com/forum.php?mod=forumdisplay&fid=20',
    'https://www.javbus.com/forum/forum.php?fid=20',
    'https://www.javbus.com/forum.php?mod=viewthread&tid=12345&page=',
    'https://www.javbus.com/',
    '',
  ];
  for (const href of yes) assert.equal(isFirstPageThreadUrl(href), true, href);
  for (const href of no) assert.equal(isFirstPageThreadUrl(href), false, href);
});

test('magnet parse/merge handles cross-encoding dedup, dn/tr merge, btmh and rejects bad input', () => {
  assert.equal(normalizeInfoHash(BASE32_A), HEX_A);
  assert.equal(normalizeInfoHash(BASE32_A.toLowerCase()), HEX_A);
  assert.equal(normalizeInfoHash('12345'), null);

  const link1 = parseMagnet(
    `magnet:?xt=urn:btih:${HEX_A.toUpperCase()}&dn=${encodeURIComponent('第一部')}&tr=${encodeURIComponent('udp://t1.example:80/announce')}&tr=${encodeURIComponent('udp://t2.example:80/announce')}`,
  );
  const link2 = parseMagnet(
    `magnet:?xt=urn:btih:${BASE32_A}&dn=${encodeURIComponent('第二名称')}&tr=${encodeURIComponent('udp://t2.example:80/announce')}&tr=${encodeURIComponent('udp://t3.example:80/announce')}`,
  );
  assert.ok(link1 && link2);

  const map = new Map<string, NonNullable<typeof link1>>();
  mergeMagnetRecord(map, link1);
  mergeMagnetRecord(map, link2);
  assert.equal(map.size, 1);
  const merged = map.get(HEX_A)!;
  assert.equal(merged.dn, '第一部');
  assert.deepEqual(merged.tr, [
    'udp://t1.example:80/announce',
    'udp://t2.example:80/announce',
    'udp://t3.example:80/announce',
  ]);

  // Bare hash appearing first then enriched by a later full magnet link.
  const map2 = new Map<string, NonNullable<typeof link1>>();
  const bare = parseMagnet(`magnet:?xt=urn:btih:${HEX_A}`);
  assert.ok(bare);
  mergeMagnetRecord(map2, { ...bare, dn: '', tr: [] });
  mergeMagnetRecord(map2, link2);
  assert.equal(map2.get(HEX_A)!.dn, '第二名称');
  assert.ok(serializeMagnet(map2.get(HEX_A)!).startsWith(`magnet:?xt=urn:btih:${HEX_A}&dn=`));

  // Hybrid btmh preserved, pure v2 and incomplete btih rejected.
  const hybrid = parseMagnet(`magnet:?xt=urn:btih:${HEX_A}&xt=urn:btmh:${BTMH_A}`);
  assert.ok(hybrid?.btmh);
  assert.ok(serializeMagnet(hybrid).includes(`xt=urn:btmh:${BTMH_A}`));
  assert.equal(parseMagnet(`magnet:?xt=urn:btmh:${BTMH_A}`), null);
  assert.equal(parseMagnet('magnet:?xt=urn:btih:12345'), null);
  assert.equal(parseMagnet('magnet:?xt=urn:btih:12345。'), null);
  const trailing = parseMagnet(`magnet:?xt=urn:btih:${HEX_A}，`);
  assert.equal(trailing?.hash, HEX_A);
  assert.equal(trailing?.tr.length, 0);
});

test('copyToClipboard prefers GM_setClipboard and falls back cleanly without execCommand', async () => {
  const g = globalThis as Record<string, unknown>;
  const prevGm = g.GM_setClipboard;
  const prevClipboard = Object.getOwnPropertyDescriptor(g.navigator as object, 'clipboard');
  try {
    const calls: Array<[string, string | undefined]> = [];
    g.GM_setClipboard = (text: string, type?: string) => {
      calls.push([text, type]);
    };
    assert.equal(await copyToClipboard('hello'), true);
    assert.deepEqual(calls, [['hello', 'text']]);

    // GM throws -> falls back to navigator.clipboard.writeText.
    g.GM_setClipboard = () => {
      throw new Error('blocked');
    };
    const written: string[] = [];
    Object.defineProperty(g.navigator as object, 'clipboard', {
      value: { writeText: async (t: string) => { written.push(t); } },
      configurable: true,
    });
    assert.equal(await copyToClipboard('fallback'), true);
    assert.deepEqual(written, ['fallback']);

    // Both fail / writeText rejects -> returns false instead of throwing.
    Object.defineProperty(g.navigator as object, 'clipboard', {
      value: { writeText: async () => { throw new Error('denied'); } },
      configurable: true,
    });
    assert.equal(await copyToClipboard('nope'), false);
  } finally {
    if (prevGm === undefined) delete g.GM_setClipboard;
    else g.GM_setClipboard = prevGm;
    if (prevClipboard) Object.defineProperty(g.navigator as object, 'clipboard', prevClipboard);
  }
});

// --- Minimal fake DOM for extractor tests (supports tag, #id, .class, [attr^=val] and descendant combinators) ---
class FakeText {
  nodeType = 3;
  parent: FakeElement | null = null;
  nodeValue: string;
  constructor(value: string) {
    this.nodeValue = value;
  }
  get textContent(): string {
    return this.nodeValue;
  }
}

type FakeChild = FakeElement | FakeText;

class FakeElement {
  nodeType = 1;
  tagName: string;
  attrs: Record<string, string>;
  childNodes: FakeChild[] = [];
  parent: FakeElement | null = null;
  classList: { contains: (name: string) => boolean };

  constructor(tag: string, attrs: Record<string, string> = {}, children: FakeChild[] = []) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.classList = {
      contains: (name: string) => (this.attrs.class ?? '').split(/\s+/).includes(name),
    };
    for (const child of children) this.append(child);
  }

  append(child: FakeChild): void {
    child.parent = this;
    this.childNodes.push(child);
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  private matchesCompound(compound: string): boolean {
    const tokens = compound.match(/(\[[^\]]+\]|#[\w-]+|\.[\w-]+|[A-Za-z][\w-]*)/g) ?? [];
    return tokens.every((token) => {
      if (token.startsWith('#')) return this.attrs.id === token.slice(1);
      if (token.startsWith('.')) return this.classList.contains(token.slice(1));
      if (token.startsWith('[')) {
        const m = /^\[([\w-]+)\^="([^"]*)"\]$/.exec(token);
        return m ? (this.attrs[m[1]] ?? '').startsWith(m[2]) : false;
      }
      return this.tagName === token.toUpperCase();
    });
  }

  private matchesSelector(selector: string, stopAt: FakeElement): boolean {
    const parts = selector.trim().split(/\s+/);
    if (!this.matchesCompound(parts[parts.length - 1])) return false;
    let partIdx = parts.length - 2;
    let cur: FakeElement | null = this.parent;
    while (partIdx >= 0 && cur) {
      if (cur.matchesCompound(parts[partIdx])) partIdx--;
      if (cur === stopAt) break;
      cur = cur.parent;
    }
    return partIdx < 0;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (el: FakeElement) => {
      for (const child of el.childNodes) {
        if (child.nodeType !== 1) continue;
        const elChild = child as FakeElement;
        if (elChild.matchesSelector(selector, this)) out.push(elChild);
        walk(elChild);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const el = (tag: string, attrs: Record<string, string> = {}, children: FakeChild[] = []) =>
  new FakeElement(tag, attrs, children);
const txt = (value: string): FakeText => new FakeText(value);

function buildPostList(): FakeElement {
  const auditPlaceholder = el('div', { id: 'post_900' }, [
    el('div', { class: 'pi' }, [el('span', {}, [txt('审核中')])]),
  ]);
  const reply2 = el('div', { id: 'post_901' }, [
    el('div', { class: 'pi' }, [el('strong', {}, [el('a', {}, [el('em', {}, [txt('2')])])])]),
    el('div', { id: 'postmessage_901' }, [txt('二楼回帖不要抓')]),
  ]);
  const op100 = el('div', { id: 'post_100' }, [
    el('div', { class: 'pi' }, [el('strong', {}, [el('a', {}, [el('em', {}, [txt('1')])])])]),
    el('div', { id: 'postmessage_100' }, [txt('楼主正文')]),
  ]);
  return el('div', { id: 'postlist' }, [auditPlaceholder, reply2, op100]);
}

test('findOpPostMessage skips sticky/audit placeholders and non-1 floors', () => {
  const postlist = buildPostList();
  const root = el('body', {}, [postlist]);
  const doc = {
    querySelectorAll: (sel: string) => (sel.startsWith('#postlist') ? root.querySelectorAll(sel) : root.querySelectorAll(sel)),
  } as unknown as Document;
  const op = findOpPostMessage(doc);
  assert.ok(op);
  assert.equal(op.getAttribute('id'), 'postmessage_100');

  // Without #postlist wrapper, fallback selector still finds OP; without OP returns null.
  const standalone = el('div', {}, [postlist]);
  const docNoList = { querySelectorAll: (sel: string) => standalone.querySelectorAll(sel) } as unknown as Document;
  assert.equal(findOpPostMessage(docNoList)?.getAttribute('id'), 'postmessage_100');

  const onlyReplies = el('div', { id: 'postlist' }, [
    el('div', { id: 'post_902' }, [
      el('div', { class: 'pi' }, [el('strong', {}, [el('a', {}, [el('em', {}, [txt('2')])])])]),
      el('div', { id: 'postmessage_902' }, [txt('hi')]),
    ]),
  ]);
  const docReplies = {
    querySelectorAll: (sel: string) => onlyReplies.querySelectorAll(sel),
  } as unknown as Document;
  assert.equal(findOpPostMessage(docReplies), null);
});

test('extractMagnetsFromElement keeps DOM order, dedupes encodings, and skips quote/.cm subtrees', () => {
  const magnetC = `magnet:?xt=urn:btih:${HEX_C}`;
  const root = el('div', { id: 'postmessage_100' }, [
    txt(`第一条：${magnetC}，`),
    el('a', { href: `magnet:?xt=urn:btih:${HEX_A}&dn=${encodeURIComponent('正片')}` }, [txt('磁力A')]),
    txt(`接着贴裸哈希 ${HEX_B} 与 base32 ${BASE32_A}，重复 C 哈希 ${HEX_C}`),
    el('blockquote', {}, [
      txt(`引用里的 ${HEX_QUOTE}`),
      el('a', { href: `magnet:?xt=urn:btih:${HEX_QUOTE}` }, [txt('引用磁力')]),
    ]),
    el('div', { class: 'quote' }, [txt(`quote class ${HEX_QUOTE}`)]),
    el('div', { class: 'cm' }, [txt(`折叠 cm ${HEX_QUOTE}`)]),
    el('script', {}, [txt(`magnet:?xt=urn:btih:${HEX_QUOTE}`)]),
    el('style', {}, [txt(`magnet:?xt=urn:btih:${HEX_QUOTE}`)]),
    // Pure-letter 40-char hex-like word and 32-char base32-like word must not match bare hash rules.
    txt(' abcdefabcdefabcdefabcdefabcdefabcdefabcd ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEF '),
  ]);

  const magnets = extractMagnetsFromElement(root as unknown as Element);
  assert.deepEqual(magnets, [
    magnetC,
    `magnet:?xt=urn:btih:${HEX_A}&dn=${encodeURIComponent('正片')}`,
    `magnet:?xt=urn:btih:${HEX_B}`,
  ]);
});

test('meta.json follows userscript safety rules', () => {
  const meta = JSON.parse(
    readFileSync(fileURLToPath(new URL('../meta.json', import.meta.url)), 'utf8'),
  ) as Record<string, unknown>;

  assert.equal(meta.name, 'JavBus 论坛 · 一键复制楼主磁力');
  assert.equal(meta.namespace, 'my-userscripts');
  assert.equal(meta.version, '1.0.0');
  assert.equal(meta.runAt, 'document-idle');
  assert.deepEqual(meta.grant, ['GM_setClipboard']);
  assert.equal('connect' in meta, false);
  assert.equal('include' in meta, false);

  const matches = meta.match as string[];
  assert.ok(Array.isArray(matches));
  assert.equal(matches.length, 64);
  assert.equal(new Set(matches).size, 64);
  const allowedHosts = new Set([
    'www.javbus.com',
    'javbus.com',
    'www.busfan.cfd',
    'www.buscdn.cfd',
    'www.busdmm.cfd',
    'www.javsee.cfd',
    'www.dmmbus.cfd',
    'www.seejav.cfd',
  ]);
  for (const pattern of matches) {
    assert.ok(!pattern.includes('*://'), pattern);
    assert.ok(!pattern.includes('<all_urls>'), pattern);
    assert.notEqual(pattern, '*://*/*');
    const m = /^(https?):\/\/([^/]+)(\/.*)$/.exec(pattern);
    assert.ok(m, pattern);
    assert.ok(allowedHosts.has(m[2]), pattern);
    assert.ok(
      ['/forum/forum.php*', '/forum.php*', '/forum/thread-*.html*', '/thread-*.html*'].includes(m[3]),
      pattern,
    );
  }
});
