import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { sanitizeHttpUrl, resolveDirectUrl, extractUrlFromDom, stripTrackingParams } from './resolver.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { REDIRECT_RULES, findMatchingRule, type RedirectRule } from './rules.ts';

const meta = JSON.parse(
  readFileSync(fileURLToPath(new URL('../meta.json', import.meta.url)), 'utf8'),
) as Record<string, unknown>;

function q(href: string, params: Record<string, string>): string {
  const url = new URL(href);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

test('representative sites extract target URLs from query params', () => {
  const dest = 'https://example.com/a?b=1#c';
  const cases: Array<[string, string]> = [
    [q('https://link.zhihu.com/', { target: dest }), dest],
    [q('https://link.csdn.net/', { target: dest }), dest],
    [q('https://link.juejin.cn/', { target: dest }), dest],
    [q('https://www.jianshu.com/go-wild', { url: dest }), dest],
    [q('https://www.douban.com/link2/', { url: dest }), dest],
    [q('https://gitee.com/link', { target: dest }), dest],
    [q('https://leetcode.cn/link/', { target: dest }), dest],
    [q('https://sspai.com/link', { target: dest }), dest],
    [q('https://www.oschina.net/action/GoToLink', { url: dest }), dest],
    [q('https://cloud.tencent.com/developer/tools/blog-entry', { target: dest }), dest],
    [q('https://www.yuque.com/r/goto', { url: dest }), dest],
    [q('https://c.pc.qq.com/middlem.html', { pfurl: dest }), dest],
    [q('https://www.youtube.com/redirect', { q: dest }), dest],
    [q('https://www.google.com/url', { url: dest }), dest],
    [q('https://jump2.bdimg.com/safecheck/index', { url: dest }), dest],
    [q('https://weibo.cn/sinaurl', { u: dest }), dest],
    [q('https://weibo.cn/sinaurl', { toasturl: dest }), dest],
    [q('https://link.bilibili.com/', { target: dest }), dest],
    [q('https://c.pc.qq.com/pc.html', { url: dest }), dest],
    [q('https://c.pc.qq.com/pc.html', { pfurl: dest }), dest],
    [q('https://www.bilibili.com/york/link-middle-page', { url: dest }), dest],
    [q('https://www.bilibili.com/york/link-middle-page', { target: dest }), dest],
    [q('https://game.bilibili.com/linkfilter', { url: dest }), dest],
    [q('https://open.work.weixin.qq.com/wwopen/uriconfirm', { uri: dest }), dest],
    [q('https://developers.weixin.qq.com/community/middlepage/href', { href: dest }), dest],
    [q('https://mail.qq.com/cgi-bin/readtemplate', { gourl: dest }), dest],
    [q('https://docs.qq.com/scenario/link.html', { url: dest }), dest],
    [q('https://security.feishu.cn/link/safety', { target: dest }), dest],
    [q('https://shimo.im/outlink/black', { url: dest }), dest],
    [q('https://shimo.im/outlink/gray', { url: dest }), dest],
    [q('https://gw-c.nowcoder.com/api/sparta/jump/link', { link: dest }), dest],
    [q('https://afdian.com/link', { target: dest }), dest],
    [q('https://developer.aliyun.com/redirect', { target: dest }), dest],
    [q('https://steamcommunity.com/linkfilter/', { u: dest }), dest],
    [q('https://steamcommunity.com/linkfilter/', { url: dest }), dest],
    [q('https://l.facebook.com/l.php', { u: dest }), dest],
    [q('https://lm.facebook.com/l.php', { u: dest }), dest],
    [q('https://l.instagram.com/', { u: dest }), dest],
    [q('https://www.pixiv.net/jump.php', { url: dest }), dest],
    [`https://www.pixiv.net/jump.php?${encodeURIComponent(dest)}`, dest],
    ['https://www.pixiv.net/jump.php?https://example.com/raw?b=1', 'https://example.com/raw?b=1'],
  ];
  for (const [href, expected] of cases) {
    assert.equal(resolveDirectUrl(href), new URL(expected).href, href);
  }
});

test('queryParams order prefers earlier params when valid', () => {
  const dest = 'https://example.com/qq-dest';
  assert.equal(
    resolveDirectUrl(q('https://c.pc.qq.com/ios.html', { url: 'javascript:alert(1)', pfurl: dest })),
    dest,
  );
  assert.equal(
    resolveDirectUrl(q('https://weibo.cn/sinaurl', { u: '', url: dest })),
    dest,
  );
});

test('double encoding unwraps and malformed percent encoding returns null without throwing', () => {
  const once = encodeURIComponent('https://example.com/path?x=1');
  const twice = encodeURIComponent(once);
  assert.equal(
    resolveDirectUrl(`https://link.zhihu.com/?target=${twice}`),
    'https://example.com/path?x=1',
  );
  assert.equal(sanitizeHttpUrl(once), 'https://example.com/path?x=1');
  assert.equal(sanitizeHttpUrl('http%3A%2F%2Fexample.com%2F%E0%A4%A'), null);
  assert.equal(sanitizeHttpUrl('https%3A%2F%2Fexample.com%2F%E0%A4%A'), null);
  assert.equal(resolveDirectUrl('https://link.zhihu.com/?target=%E0%A4%A'), null);
  assert.doesNotThrow(() => sanitizeHttpUrl('%E0%A4%A'));
});

test('dangerous and non-absolute protocols are rejected', () => {
  const bad = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    '//evil.com/a',
    '/foo/bar',
    '  javascript:alert(1)  ',
    'https://example.com/\tfoo',
    'https://example.com/\r\nbar',
    'https://example.com/\u0000baz',
    'https://example.com/\u007Fdel',
    'https%3A%2F%2Fexample.com%2F%0aevil',
    'http://',
    '',
  ];
  for (const raw of bad) {
    assert.equal(sanitizeHttpUrl(raw), null, raw);
    assert.equal(resolveDirectUrl(q('https://link.csdn.net/', { target: raw })), null, raw);
  }
});

test('nested redirects unwrap and cycles / maxDepth / self-jump terminate safely', () => {
  const dest = 'https://example.com/real';
  const zhihuHop = q('https://link.zhihu.com/', { target: dest });
  const googleHop = q('https://www.google.com/url', { q: zhihuHop });
  assert.equal(resolveDirectUrl(googleHop), dest);

  // 3 hops A -> B -> C -> target succeed at default maxDepth=3; 4 hops or smaller maxDepth stop safely.
  const hopA = 'https://link.zhihu.com/';
  const hopB = 'https://link.csdn.net/';
  const hopC = 'https://link.juejin.cn/';
  const hopD = 'https://www.google.com/url';
  const threeHops = q(hopA, { target: q(hopB, { target: q(hopC, { target: dest }) }) });
  assert.equal(resolveDirectUrl(threeHops), dest);
  assert.equal(resolveDirectUrl(threeHops, undefined, 2), null);
  const fourHops = q(hopA, { target: q(hopB, { target: q(hopC, { target: q(hopD, { q: dest }) }) }) });
  assert.equal(resolveDirectUrl(fourHops), null);

  const cycleA = 'https://link.zhihu.com/';
  const cycleB = 'https://link.csdn.net/';
  const loop = q(cycleA, { target: q(cycleB, { target: cycleA }) });
  assert.equal(resolveDirectUrl(loop), null);

  const selfJump = q(hopA, { target: hopA });
  assert.equal(resolveDirectUrl(selfJump), null);
});

test('extractUrlFromDom extracts href or text, filters self-jump, and unwraps nested redirects', () => {
  const rule: RedirectRule | undefined = findMatchingRule(
    new URL('https://weixin110.qq.com/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi'),
  );
  assert.ok(rule);

  const currentHref = 'https://weixin110.qq.com/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi?scene=1';
  const makeDoc = (items: Array<{ href?: string; text?: string }>, selectorHit = 0) =>
    ({
      querySelectorAll: (selector: string) =>
        selector === rule.domSelectors?.[selectorHit]
          ? items.map((item) => ({
              getAttribute: (name: string) => (name === 'href' ? item.href ?? null : null),
              textContent: item.text ?? null,
            }))
          : [],
    }) as unknown as Pick<Document, 'querySelectorAll'>;

  assert.equal(
    extractUrlFromDom(makeDoc([{ href: 'javascript:alert(1)' }, { href: 'https://example.com/ok' }]), rule, currentHref),
    'https://example.com/ok',
  );
  assert.equal(
    extractUrlFromDom(makeDoc([{ text: '  https://example.com/from-text  ' }]), rule, currentHref),
    'https://example.com/from-text',
  );
  assert.equal(
    extractUrlFromDom(makeDoc([{ href: currentHref }]), rule, currentHref),
    null,
  );
  // Same-site / excluded-host links (e.g. help or complaint pages) must be ignored in DOM fallback.
  assert.equal(
    extractUrlFromDom(
      makeDoc([
        { href: 'https://weixin110.qq.com/help' },
        { href: 'https://kf.qq.com/faq.html' },
        { href: 'https://example.com/external' },
      ]),
      rule,
      currentHref,
    ),
    'https://example.com/external',
  );
  // Unresolvable redirect-page link must not be returned as final target.
  assert.equal(
    extractUrlFromDom(makeDoc([{ href: 'https://link.zhihu.com/' }]), rule, currentHref),
    null,
  );
  const nested = q('https://link.zhihu.com/', { target: 'https://example.com/nested' });
  assert.equal(
    extractUrlFromDom(makeDoc([{ href: nested }]), rule, currentHref),
    'https://example.com/nested',
  );
});

test('stripTrackingParams removes safe tracking params by scope and keeps business params', () => {
  assert.equal(
    stripTrackingParams(
      'https://example.com/a?UTM_SOURCE=x&utm_medium=y&gclid=g&fbclid=f&yclid=1&mc_cid=c&mc_eid=e&igshid=i&utm_id=u&utm_campaign=k&utm_term=t&utm_content=c2&from=keep&p=7&t=3#frag',
    ),
    'https://example.com/a?from=keep&p=7&t=3#frag',
  );
  assert.equal(
    stripTrackingParams(
      'https://www.bilibili.com/video/BV1xx?spm_id_from=333&vd_source=v&from_spmid=s&share_source=ss&share_medium=sm&share_plat=sp&share_session_id=sid&share_tag=tag&unique_k=uk&p=2&t=10',
    ),
    'https://www.bilibili.com/video/BV1xx?p=2&t=10',
  );
  assert.equal(
    stripTrackingParams('https://www.youtube.com/watch?v=abc&si=x&feature=y&pp=z&t=5'),
    'https://www.youtube.com/watch?v=abc&t=5',
  );
  assert.equal(
    stripTrackingParams('https://youtu.be/abc?si=x&feature=share'),
    'https://youtu.be/abc',
  );
  assert.equal(
    stripTrackingParams('https://music.163.com/song?id=1&userid=42&uct2=9'),
    'https://music.163.com/song?id=1',
  );
  // Site-scoped params only apply on their own domain (or subdomains).
  assert.equal(
    stripTrackingParams('https://example.com/watch?si=keep&feature=keep&spm_id_from=keep&userid=keep'),
    'https://example.com/watch?si=keep&feature=keep&spm_id_from=keep&userid=keep',
  );
});

test('stripTrackingParams never touches protected, signature, or non-removable URLs', () => {
  const untouched = [
    'https://example.com/a?xsec_token=abc%2Fdef',
    'https://example.com/a?from=nav&source=home&ref=ref1&spm=123&p=1&t=2',
    'https://cdn.example.com/file?utm_source=x&signature=abc%2Fdef%3D',
    'https://bucket.s3.amazonaws.com/k?X-Amz-Signature=DEADBEEF&utm_source=x&X-Amz-Algorithm=AWS4-HMAC-SHA256',
    'https://example.com/path?sign=xyz%2B1&utm_medium=m',
    'https://example.com/path?sig=s&utm_source=x',
    'https://example.com/path?OSSAccessKeyId=ak&utm_source=x',
    'https://example.com/path?q-signature=qs&utm_source=x',
    // No removable params: must return byte-identical input without re-encoding.
    'https://example.com/a%20b?x=%20&y=1+2&z=%2f',
  ];
  for (const href of untouched) {
    assert.equal(stripTrackingParams(href), href, href);
  }
  // When deletion happens, remaining params keep their semantic values.
  const cleaned = new URL(stripTrackingParams('https://example.com/a?keep=a%2Fb%20c&utm_source=x'));
  assert.equal(cleaned.searchParams.get('keep'), 'a/b c');
  assert.equal(cleaned.searchParams.has('utm_source'), false);
});

test('resolveDirectUrl and extractUrlFromDom strip tracking params on final targets only', () => {
  assert.equal(
    resolveDirectUrl(q('https://link.zhihu.com/', { target: 'https://example.com/p?utm_source=x&p=1' })),
    'https://example.com/p?p=1',
  );
  // Intermediate hops are not stripped before nested resolution; final URL is cleaned.
  const hop = q('https://link.csdn.net/', { target: 'https://example.com/final?fbclid=abc&v=1' });
  assert.equal(resolveDirectUrl(q('https://www.google.com/url', { q: hop })), 'https://example.com/final?v=1');
  // Raw-query pixiv fallback still goes through sanitizeHttpUrl and tracking cleanup.
  const pixivDest = 'https://example.com/art?utm_source=pixiv&id=9';
  assert.equal(
    resolveDirectUrl(`https://www.pixiv.net/jump.php?${encodeURIComponent(pixivDest)}`),
    'https://example.com/art?id=9',
  );
  assert.equal(resolveDirectUrl(`https://link.zhihu.com/?${encodeURIComponent(pixivDest)}`), null);

  const rule = findMatchingRule(new URL('https://weixin110.qq.com/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi'));
  assert.ok(rule);
  const doc = {
    querySelectorAll: () => [
      { getAttribute: () => 'https://example.com/dom?utm_campaign=c&xsec_token=keep', textContent: '' },
    ],
  } as unknown as Pick<Document, 'querySelectorAll'>;
  assert.equal(
    extractUrlFromDom(doc, rule, 'https://weixin110.qq.com/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi'),
    'https://example.com/dom?xsec_token=keep',
  );
});

test('meta.json follows userscript safety rules', () => {
  assert.equal(meta.grant, 'none');
  assert.equal(meta['run-at'], 'document-start');
  assert.equal(meta.name, '外链直跳 (External Link Bypass)');
  assert.equal(meta.version, '0.2.0');
  assert.equal('connect' in meta, false);
  assert.ok(Array.isArray(meta.match));
  const matches = meta.match as string[];
  const expectedMatches = [
    'https://link.zhihu.com/*',
    'https://link.csdn.net/*',
    'https://link.juejin.cn/*',
    'https://www.jianshu.com/go-wild*',
    'https://www.douban.com/link2/*',
    'https://gitee.com/link*',
    'https://leetcode.cn/link/*',
    'https://sspai.com/link*',
    'https://www.oschina.net/action/GoToLink*',
    'https://cloud.tencent.com/developer/tools/blog-entry*',
    'https://www.yuque.com/r/goto*',
    'https://c.pc.qq.com/middlem.html*',
    'https://c.pc.qq.com/ios.html*',
    'https://c.pc.qq.com/index.html*',
    'https://c.pc.qq.com/pc.html*',
    'https://weixin110.qq.com/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi*',
    'https://www.youtube.com/redirect*',
    'https://www.google.com/url*',
    'https://jump2.bdimg.com/safecheck/index*',
    'https://tieba.baidu.com/mo/q/checkurl*',
    'https://weibo.cn/sinaurl*',
    'https://link.bilibili.com/*',
    'https://www.bilibili.com/york/link-middle-page*',
    'https://game.bilibili.com/linkfilter*',
    'https://open.work.weixin.qq.com/wwopen/uriconfirm*',
    'https://developers.weixin.qq.com/community/middlepage/href*',
    'https://mail.qq.com/cgi-bin/readtemplate*',
    'https://docs.qq.com/scenario/link.html*',
    'https://security.feishu.cn/link/safety*',
    'https://shimo.im/outlink/black*',
    'https://shimo.im/outlink/gray*',
    'https://gw-c.nowcoder.com/api/sparta/jump/link*',
    'https://afdian.com/link*',
    'https://developer.aliyun.com/redirect*',
    'https://steamcommunity.com/linkfilter/*',
    'https://l.facebook.com/l.php*',
    'https://lm.facebook.com/l.php*',
    'https://l.instagram.com/*',
    'https://www.pixiv.net/jump.php*',
    'https://vk.com/away.php*',
  ];
  assert.deepEqual(matches, expectedMatches);
  assert.equal(new Set(matches).size, expectedMatches.length);
  for (const pattern of matches) {
    assert.match(pattern, /^https:\/\/[^/]+\/.+/);
    assert.notEqual(pattern, '*://*/*');
    assert.notEqual(pattern, '<all_urls>');
    assert.ok(!pattern.includes('*://'));
    // Verify meta.json @match patterns align with runtime rules (including suffix paths).
    const baseUrl = pattern.replace(/\*$/, '');
    assert.ok(findMatchingRule(new URL(baseUrl)), `missing bare rule for ${pattern}`);
    assert.ok(findMatchingRule(new URL(`${baseUrl}?x=1`)), `missing rule for ${pattern}`);
    assert.ok(findMatchingRule(new URL(`${baseUrl}suffix?x=1`)), `suffix mismatch for ${pattern}`);
  }
  assert.equal(REDIRECT_RULES.length, 32);
  assert.equal(new Set(REDIRECT_RULES.map((r) => r.name)).size, 32);
});
