export interface RedirectRule {
  readonly name: string;
  readonly match: (url: URL) => boolean;
  readonly queryParams: readonly string[];
  readonly domSelectors?: readonly string[];
  readonly domExcludeHosts?: readonly string[];
  readonly allowRawQuery?: boolean;
}

const isPathPrefix = (prefix: string) => (url: URL) => url.pathname.startsWith(prefix);
const host =
  (hostname: string, pathPrefix = '/') =>
  (url: URL): boolean =>
    url.hostname === hostname && url.pathname.startsWith(pathPrefix);

export const REDIRECT_RULES: readonly RedirectRule[] = [
  { name: 'zhihu', match: host('link.zhihu.com'), queryParams: ['target'] },
  { name: 'csdn', match: host('link.csdn.net'), queryParams: ['target'] },
  { name: 'juejin', match: host('link.juejin.cn'), queryParams: ['target'] },
  { name: 'jianshu', match: host('www.jianshu.com', '/go-wild'), queryParams: ['url'] },
  { name: 'douban', match: host('www.douban.com', '/link2/'), queryParams: ['url'] },
  { name: 'gitee', match: host('gitee.com', '/link'), queryParams: ['target'] },
  { name: 'leetcode', match: host('leetcode.cn', '/link/'), queryParams: ['target'] },
  { name: 'sspai', match: host('sspai.com', '/link'), queryParams: ['target'] },
  { name: 'oschina', match: host('www.oschina.net', '/action/GoToLink'), queryParams: ['url'] },
  {
    name: 'tencent-cloud',
    match: host('cloud.tencent.com', '/developer/tools/blog-entry'),
    queryParams: ['target'],
  },
  { name: 'yuque', match: host('www.yuque.com', '/r/goto'), queryParams: ['url'] },
  {
    name: 'qq',
    match: (url) =>
      url.hostname === 'c.pc.qq.com' &&
      (isPathPrefix('/middlem.html')(url) ||
        isPathPrefix('/ios.html')(url) ||
        isPathPrefix('/index.html')(url) ||
        isPathPrefix('/pc.html')(url)),
    queryParams: ['pfurl', 'url'],
  },
  {
    name: 'weixin110',
    match: host('weixin110.qq.com', '/cgi-bin/mmspamsupport-bin/newredirectconfirmcgi'),
    queryParams: ['url'],
    domSelectors: ['a#url', '#url', '.weui-msg__desc', '.ui-url', 'a.weui-btn'],
    domExcludeHosts: ['weixin110.qq.com', 'qq.com', 'weixin.qq.com'],
  },
  { name: 'youtube', match: host('www.youtube.com', '/redirect'), queryParams: ['q'] },
  { name: 'google', match: host('www.google.com', '/url'), queryParams: ['q', 'url'] },
  {
    name: 'baidu-tieba',
    match: (url) =>
      (url.hostname === 'jump2.bdimg.com' && isPathPrefix('/safecheck/index')(url)) ||
      (url.hostname === 'tieba.baidu.com' && isPathPrefix('/mo/q/checkurl')(url)),
    queryParams: ['url'],
    domSelectors: ['.url a[href]', '#url a[href]', 'a.url[href]', '.link', 'a.btn-next'],
    domExcludeHosts: ['bdimg.com', 'baidu.com'],
  },
  { name: 'weibo', match: host('weibo.cn', '/sinaurl'), queryParams: ['u', 'toasturl', 'url'] },
  {
    name: 'bilibili',
    match: (url) =>
      (url.hostname === 'link.bilibili.com' && url.pathname.startsWith('/')) ||
      (url.hostname === 'www.bilibili.com' && isPathPrefix('/york/link-middle-page')(url)) ||
      (url.hostname === 'game.bilibili.com' && isPathPrefix('/linkfilter')(url)),
    queryParams: ['target', 'url'],
  },
  {
    name: 'wecom',
    match: host('open.work.weixin.qq.com', '/wwopen/uriconfirm'),
    queryParams: ['uri'],
  },
  {
    name: 'weixin-dev',
    match: host('developers.weixin.qq.com', '/community/middlepage/href'),
    queryParams: ['href'],
  },
  { name: 'qq-mail', match: host('mail.qq.com', '/cgi-bin/readtemplate'), queryParams: ['gourl'] },
  { name: 'tencent-docs', match: host('docs.qq.com', '/scenario/link.html'), queryParams: ['url'] },
  { name: 'feishu', match: host('security.feishu.cn', '/link/safety'), queryParams: ['target'] },
  {
    name: 'shimo',
    match: (url) =>
      url.hostname === 'shimo.im' &&
      (isPathPrefix('/outlink/black')(url) || isPathPrefix('/outlink/gray')(url)),
    queryParams: ['url'],
  },
  {
    name: 'nowcoder',
    match: host('gw-c.nowcoder.com', '/api/sparta/jump/link'),
    queryParams: ['link'],
  },
  { name: 'afdian', match: host('afdian.com', '/link'), queryParams: ['target'] },
  { name: 'aliyun', match: host('developer.aliyun.com', '/redirect'), queryParams: ['target'] },
  {
    name: 'steam',
    match: host('steamcommunity.com', '/linkfilter/'),
    queryParams: ['u', 'url'],
  },
  {
    name: 'facebook',
    match: (url) =>
      (url.hostname === 'l.facebook.com' || url.hostname === 'lm.facebook.com') &&
      isPathPrefix('/l.php')(url),
    queryParams: ['u'],
  },
  { name: 'instagram', match: host('l.instagram.com'), queryParams: ['u'] },
  {
    name: 'pixiv',
    match: host('www.pixiv.net', '/jump.php'),
    queryParams: ['url'],
    allowRawQuery: true,
  },
  { name: 'vk', match: host('vk.com', '/away.php'), queryParams: ['to'] },
];

export function findMatchingRule(
  url: URL,
  rules: readonly RedirectRule[] = REDIRECT_RULES,
): RedirectRule | undefined {
  return rules.find((rule) => rule.match(url));
}
