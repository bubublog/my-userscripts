import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { buildWatchUrlFromShorts } from '../cleanup.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { DEFAULT_CONFIG, parseConfigJson, sanitizeConfig } from '../config.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { selectOriginalAudioTrack, selectSubtitleTrack, selectTargetQuality } from '../player.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { formatConnectionSpeedWithMB, isContinueWatchingConfirmText } from '../guard.ts';
import type { QualityMode } from '../types';

test('buildWatchUrlFromShorts: 正常 /shorts/<id> 转同源 /watch?v=<id>', () => {
  assert.equal(
    buildWatchUrlFromShorts('https://www.youtube.com/shorts/dQw4w9WgXcQ'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  );
});

test('buildWatchUrlFromShorts: 仅保留合法 t、list 参数并过滤非法参数', () => {
  const out = buildWatchUrlFromShorts(
    'https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share&t=90s&list=PL1234567890&index=2',
  );
  assert.ok(out);
  const url = new URL(out);
  assert.equal(url.origin, 'https://www.youtube.com');
  assert.equal(url.pathname, '/watch');
  assert.equal(url.searchParams.get('v'), 'dQw4w9WgXcQ');
  assert.equal(url.searchParams.get('t'), '90s');
  assert.equal(url.searchParams.get('list'), 'PL1234567890');
  assert.equal(url.searchParams.get('index'), null);
  assert.equal(url.searchParams.get('feature'), null);

  const badT = buildWatchUrlFromShorts('https://www.youtube.com/shorts/dQw4w9WgXcQ?t=javascript:1');
  assert.ok(badT);
  assert.equal(new URL(badT).searchParams.get('t'), null);
});

test('buildWatchUrlFromShorts: 非法 ID 拒绝', () => {
  assert.equal(buildWatchUrlFromShorts('https://www.youtube.com/shorts/tooShort'), null);
  assert.equal(buildWatchUrlFromShorts('https://www.youtube.com/shorts/bad%20id!!'), null);
  assert.equal(buildWatchUrlFromShorts('https://www.youtube.com/shorts/abcdefghijk/extra'), null);
  assert.equal(buildWatchUrlFromShorts('https://www.youtube.com/shorts/'), null);
  assert.equal(buildWatchUrlFromShorts('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('buildWatchUrlFromShorts: 非同源或危险协议拒绝', () => {
  assert.equal(buildWatchUrlFromShorts('https://evil.example.com/shorts/dQw4w9WgXcQ'), null);
  assert.equal(buildWatchUrlFromShorts('https://m.youtube.com/shorts/dQw4w9WgXcQ'), null);
  assert.equal(buildWatchUrlFromShorts('javascript:alert(1)//shorts/dQw4w9WgXcQ'), null);
  assert.equal(
    buildWatchUrlFromShorts('http://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com'),
    null,
  );
});

test('sanitizeConfig: 坏 JSON / 非对象输入回退默认配置', () => {
  assert.deepEqual(parseConfigJson('{broken json'), DEFAULT_CONFIG);
  assert.deepEqual(parseConfigJson(null), DEFAULT_CONFIG);
  assert.deepEqual(sanitizeConfig('not an object'), DEFAULT_CONFIG);
  assert.deepEqual(sanitizeConfig(null), DEFAULT_CONFIG);
  assert.deepEqual(sanitizeConfig([1, 2]), DEFAULT_CONFIG);
});

test('sanitizeConfig: 越界钳制与字段白名单', () => {
  const sanitized = sanitizeConfig({
    homeItemsPerRow: 99,
    savedPlaybackRate: 12,
    qualityMode: 'hd4320',
    hideShorts: 'yes',
    forceOriginalAudio: false,
    configVersion: 999,
    unknownField: true,
  });
  assert.equal(sanitized.homeItemsPerRow, 6);
  assert.equal(sanitizeConfig({ homeItemsPerRow: 2 }).homeItemsPerRow, 3);
  assert.equal(sanitizeConfig({ homeItemsPerRow: 0 }).homeItemsPerRow, 0);
  assert.equal(sanitized.savedPlaybackRate, 4);
  assert.equal(sanitizeConfig({ savedPlaybackRate: -1 }).savedPlaybackRate, 0.25);
  assert.equal(sanitized.qualityMode, 'highest');
  assert.equal(sanitized.hideShorts, DEFAULT_CONFIG.hideShorts);
  assert.equal(sanitized.forceOriginalAudio, false);
  assert.equal(sanitized.configVersion, DEFAULT_CONFIG.configVersion);
  assert.equal('unknownField' in sanitized, false);
});

test('selectTargetQuality: 最高可用画质', () => {
  const result = selectTargetQuality(['hd720', 'hd2160', 'hd1080'], 'highest', false);
  assert.deepEqual(result, { quality: 'hd2160', isPremium: false });
});

test('selectTargetQuality: 指定档位缺失向下兜底', () => {
  const result = selectTargetQuality(['hd1080', 'hd720', 'medium'], 'hd2160' as QualityMode, false);
  assert.deepEqual(result, { quality: 'hd1080', isPremium: false });
  const lower = selectTargetQuality(['medium', 'hd720'], 'hd1080', false);
  assert.deepEqual(lower, { quality: 'hd720', isPremium: false });
  assert.equal(selectTargetQuality([], 'highest', true), null);
  assert.equal(selectTargetQuality(['hd1080'], 'off', true), null);
});

test('selectTargetQuality: Premium 1080p 有 formatId 选用、缺失 formatId 回退普通 1080p', () => {
  const withFormat = [
    { quality: 'hd1080', isPremium: true, formatId: 'premium-1080' },
    { quality: 'hd1080' },
    { quality: 'hd720' },
  ];
  const picked = selectTargetQuality(withFormat, 'highest', true);
  assert.deepEqual(picked, { quality: 'hd1080', formatId: 'premium-1080', isPremium: true });

  const withoutFormat = [
    { quality: 'hd1080', isPremium: true },
    { quality: 'hd1080' },
  ];
  const fallback = selectTargetQuality(withoutFormat, 'hd1080', true);
  assert.deepEqual(fallback, { quality: 'hd1080', isPremium: false });

  // 关闭 preferPremium1080 时即使存在 Premium 也选普通档
  assert.deepEqual(selectTargetQuality(withFormat, 'hd1080', false), { quality: 'hd1080', isPremium: false });

  // 支持 YouTube 真实返回的 qualityLabel: '1080p Premium'
  const byLabel = [
    { quality: 'hd1080', qualityLabel: '1080p Premium', formatId: 356 },
    { quality: 'hd1080', qualityLabel: '1080p' },
  ];
  assert.deepEqual(selectTargetQuality(byLabel, 'highest', true), {
    quality: 'hd1080',
    formatId: 356,
    isPremium: true,
  });
});

test('selectOriginalAudioTrack: 仅识别可信 isOriginal 标记', () => {
  const tracks = [
    { id: 'en-dub', isOriginal: false },
    { id: 'zh-dub' },
    { id: 'orig', isOriginal: true },
  ];
  assert.equal(selectOriginalAudioTrack(tracks)?.id, 'orig');
  assert.equal(selectOriginalAudioTrack([{ id: 'dub' }, { id: 'dub2', name: 'original' }]), null);
  assert.equal(selectOriginalAudioTrack(null), null);
});

test('selectSubtitleTrack: 人工简中 > 自动简中 > 繁中 > 机翻 zh-Hans', () => {
  const manualZh = { languageCode: 'zh-Hans', kind: '' };
  const autoZh = { languageCode: 'zh-CN', kind: 'asr' };
  const trad = { languageCode: 'zh-TW' };
  const en = { languageCode: 'en', kind: '' };
  const all = [en, trad, autoZh, manualZh];
  const opts = { autoChinese: true, autoTranslate: true };

  const s1 = selectSubtitleTrack(all, opts);
  assert.equal(s1?.action, 'track');
  assert.equal(s1 && s1.action === 'track' ? s1.track : null, manualZh);

  const s2 = selectSubtitleTrack([en, trad, autoZh], opts);
  assert.equal(s2 && s2.action === 'track' ? s2.track : null, autoZh);

  const s3 = selectSubtitleTrack([en, trad], opts);
  assert.equal(s3 && s3.action === 'track' ? s3.track : null, trad);

  const s4 = selectSubtitleTrack([en], opts);
  assert.equal(s4?.action, 'translate');
  if (s4?.action === 'translate') {
    assert.equal(s4.languageCode, 'zh-Hans');
    assert.equal(s4.track, en);
  }

  assert.equal(selectSubtitleTrack([en], { autoChinese: true, autoTranslate: false }), null);
});

test('formatConnectionSpeedWithMB: 十进制 Kbps ÷ 8000 附加 MB/s 并保留原值', () => {
  assert.equal(formatConnectionSpeedWithMB('80000 Kbps'), '80000 Kbps (10.00 MB/s)');
  assert.equal(formatConnectionSpeedWithMB('40000.5 Kbps'), '40000.5 Kbps (5.00 MB/s)');
  assert.equal(formatConnectionSpeedWithMB('80000 Kbps (10.00 MB/s)'), null);
  assert.equal(formatConnectionSpeedWithMB('unknown'), null);
});

test('isContinueWatchingConfirmText: 仅接受正向确认按钮，拒绝否定文案', () => {
  assert.equal(isContinueWatchingConfirmText('Yes'), true);
  assert.equal(isContinueWatchingConfirmText('Continue watching'), true);
  assert.equal(isContinueWatchingConfirmText('继续观看'), true);
  assert.equal(isContinueWatchingConfirmText('是'), true);
  assert.equal(isContinueWatchingConfirmText("Don't continue watching"), false);
  assert.equal(isContinueWatchingConfirmText('Do not continue'), false);
  assert.equal(isContinueWatchingConfirmText('不要继续观看'), false);
  assert.equal(isContinueWatchingConfirmText('Cancel'), false);
  assert.equal(isContinueWatchingConfirmText('No'), false);
});
