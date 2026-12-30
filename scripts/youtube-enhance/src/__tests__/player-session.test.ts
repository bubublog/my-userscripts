import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { DEFAULT_CONFIG } from '../config.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { startPlayerSession, type PlayerPersistentState } from '../player.ts';
import type { AudioTrackLike, SubtitleTrackLike, YtEnhanceConfig } from '../types';

type TimerCallback = () => void;

class FakeClock {
  now = 1_000_000;
  private nextId = 1;
  private nextOrder = 0;
  private timers = new Map<number, { id: number; at: number; order: number; fn: TimerCallback }>();

  setTimeout = (fn: TimerCallback, delay = 0): ReturnType<typeof setTimeout> => {
    const id = this.nextId++;
    this.timers.set(id, { id, at: this.now + Math.max(0, delay), order: this.nextOrder++, fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  clearTimeout = (id: ReturnType<typeof setTimeout>): void => {
    this.timers.delete(Number(id));
  };

  get pendingCount(): number {
    return this.timers.size;
  }

  advance(ms: number): void {
    const target = this.now + ms;
    let steps = 0;
    for (;;) {
      const due = [...this.timers.values()]
        .filter((timer) => timer.at <= target)
        .sort((a, b) => a.at - b.at || a.order - b.order)[0];
      if (!due) break;
      if (++steps > 10_000) throw new Error('FakeClock exceeded 10000 timer firings');
      this.timers.delete(due.id);
      this.now = due.at;
      due.fn();
    }
    this.now = target;
  }
}

class FakeListenerTarget {
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  addEventListener = (
    type: string,
    listener: (event: never) => void,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    const cb = listener as (event: unknown) => void;
    const set = this.listeners.get(type) ?? new Set<(event: unknown) => void>();
    set.add(cb);
    this.listeners.set(type, set);
    const signal = typeof options === 'object' ? options.signal : undefined;
    signal?.addEventListener('abort', () => set.delete(cb), { once: true });
  };

  get listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }
}

class FakeVideo extends FakeListenerTarget {
  playbackRate = 1;
  duration = 120;
  paused = false;
  currentTime = 0;
}

interface SizeButton {
  clicks: number;
  click: () => void;
}

function makeSizeButton(): SizeButton {
  const btn: SizeButton = {
    clicks: 0,
    click: () => {
      btn.clicks++;
    },
  };
  return btn;
}

const VIDEO_A = 'video000001';
const VIDEO_B = 'video000002';
const ZH_TRACK: SubtitleTrackLike = { languageCode: 'zh-Hans', kind: '' };
const EN_TRACK: SubtitleTrackLike = { languageCode: 'en', kind: '' };

function createSessionHarness(t: TestContext, overrides: Partial<YtEnhanceConfig> = {}) {
  const clock = new FakeClock();
  const docTarget = new FakeListenerTarget();
  const config: YtEnhanceConfig = {
    ...DEFAULT_CONFIG,
    qualityMode: 'off',
    forceOriginalAudio: false,
    rememberPlaybackRate: false,
    autoChineseSubtitles: false,
    autoTranslateSubtitles: false,
    autoTheaterMode: false,
    ...overrides,
  };

  const state = {
    videoId: VIDEO_A,
    playerVideoId: VIDEO_A,
    video: new FakeVideo(),
    tracklist: [ZH_TRACK, EN_TRACK] as SubtitleTrackLike[],
    audioTracks: [] as AudioTrackLike[],
    currentAudio: null as AudioTrackLike | null,
    sizeButton: null as SizeButton | null,
    flexyTheater: false,
    getVideoDataCalls: 0,
    setOptionCalls: [] as Array<[string, string, unknown]>,
  };

  const flexyAttrs = new Set<string>();
  const flexy = {
    hasAttribute: (name: string) => (name === 'theater' ? state.flexyTheater : flexyAttrs.has(name)),
  };
  const classList = { contains: () => false };
  const playerEl = {
    classList,
    closest: (selector: string) => (selector === 'ytd-watch-flexy' ? flexy : null),
    querySelector: (selector: string) => {
      if (selector.includes('video')) return state.video;
      if (selector === '.ytp-size-button') return state.sizeButton;
      return null;
    },
    getVideoData: () => {
      state.getVideoDataCalls++;
      return { video_id: state.playerVideoId };
    },
    getAvailableQualityData: () => [],
    getAvailableAudioTracks: () => state.audioTracks,
    getAudioTrack: () => state.currentAudio,
    setAudioTrack: (track: AudioTrackLike) => {
      state.currentAudio = track;
    },
    getOption: (module: string, option: string) =>
      module === 'captions' && option === 'tracklist' ? state.tracklist : undefined,
    setOption: (module: string, option: string, value: unknown) => {
      state.setOptionCalls.push([module, option, value]);
    },
    loadModule: () => {},
  };

  const location = { pathname: '/watch', search: `?v=${state.videoId}` };
  const fakeDocument = {
    location,
    body: { classList },
    documentElement: { hasAttribute: () => false },
    addEventListener: docTarget.addEventListener,
    querySelectorAll: (selector: string) => (selector === '#movie_player' ? [playerEl] : []),
  };
  const fakeWindow = { location };

  const saved = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    dateNow: Date.now,
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
  };

  globalThis.setTimeout = clock.setTimeout as typeof setTimeout;
  globalThis.clearTimeout = clock.clearTimeout as typeof clearTimeout;
  Date.now = () => clock.now;
  (globalThis as Record<string, unknown>).window = fakeWindow;
  (globalThis as Record<string, unknown>).document = fakeDocument;

  let restored = false;
  const dispose = () => {
    if (restored) return;
    restored = true;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
    Date.now = saved.dateNow;
    if (saved.window === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = saved.window;
    if (saved.document === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = saved.document;
  };
  t.after(dispose);

  const navigateTo = (videoId: string) => {
    state.videoId = videoId;
    state.playerVideoId = videoId;
    location.search = `?v=${videoId}`;
  };

  const start = (signal: AbortSignal, persistent: PlayerPersistentState = {}) => {
    state.videoId = location.search.slice('?v='.length);
    state.playerVideoId = state.videoId;
    startPlayerSession(
      { getConfig: () => config, onSavePlaybackRate: () => {} },
      signal,
      persistent,
    );
  };

  return {
    clock,
    config,
    state,
    docTarget,
    start,
    navigateTo,
    dispose,
    subtitleTrackCalls: () =>
      state.setOptionCalls.filter(([m, o]) => m === 'captions' && o === 'track').length,
  };
}

test('startPlayerSession: 字幕两项开关 4 种组合在影院关闭时均不空转，禁用项直接视为完成', (t) => {
  for (const [autoChinese, autoTranslate] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const h = createSessionHarness(t, {
      autoChineseSubtitles: autoChinese,
      autoTranslateSubtitles: autoTranslate,
      autoTheaterMode: false,
    });
    const controller = new AbortController();
    h.start(controller.signal);

    const subtitlesEnabled = autoChinese || autoTranslate;
    assert.equal(h.clock.pendingCount, 0, `combo ${autoChinese}/${autoTranslate} should stop polling`);
    assert.equal(h.state.getVideoDataCalls, 1, `combo ${autoChinese}/${autoTranslate} initial tick`);
    assert.equal(
      h.subtitleTrackCalls(),
      subtitlesEnabled ? 1 : 0,
      `combo ${autoChinese}/${autoTranslate} subtitle application`,
    );

    h.clock.advance(15_000);
    assert.equal(h.state.getVideoDataCalls, 1, 'no background ticks after completion');
    assert.equal(h.clock.pendingCount, 0);
    controller.abort();
    h.dispose();
  }
});

test('startPlayerSession: 影院模式关闭且字幕全关时只执行 1 次 tick 即停止', (t) => {
  const h = createSessionHarness(t, { autoTheaterMode: false });
  const controller = new AbortController();
  h.start(controller.signal);

  assert.equal(h.state.getVideoDataCalls, 1);
  assert.equal(h.clock.pendingCount, 0);
  h.clock.advance(12_000);
  assert.equal(h.state.getVideoDataCalls, 1, '10s window must not contain 23 idle ticks');
  controller.abort();
});

test('startPlayerSession: 影院模式开启时按钮延迟出现会重试点击，完成后不再空转', (t) => {
  const h = createSessionHarness(t, { autoTheaterMode: true });
  const controller = new AbortController();
  h.start(controller.signal);

  assert.equal(h.state.getVideoDataCalls, 1);
  assert.equal(h.clock.pendingCount, 1, 'waits for size button to appear');

  h.clock.advance(900);
  assert.equal(h.state.getVideoDataCalls, 3, 'retries while button is missing');

  const btn = makeSizeButton();
  h.state.sizeButton = btn;
  h.clock.advance(450);
  assert.equal(btn.clicks, 1, 'clicks size button once it appears');
  assert.equal(h.clock.pendingCount, 0, 'stops immediately after theater mode completes');

  h.clock.advance(15_000);
  assert.equal(h.state.getVideoDataCalls, 4);
  assert.equal(btn.clicks, 1);
  controller.abort();
});

test('startPlayerSession: 启用字幕时切原声后的延迟复核仍执行，且复核后不重启 tick', (t) => {
  const h = createSessionHarness(t, {
    autoChineseSubtitles: true,
    autoTranslateSubtitles: false,
    forceOriginalAudio: true,
    autoTheaterMode: true,
  });
  h.state.flexyTheater = true;
  h.state.audioTracks = [
    { id: 'dub', isOriginal: false },
    { id: 'orig', isOriginal: true, isDefault: true },
  ];
  h.state.currentAudio = h.state.audioTracks[0];

  const controller = new AbortController();
  h.start(controller.signal);

  assert.equal(h.state.currentAudio?.id, 'orig');
  assert.equal(h.subtitleTrackCalls(), 1, 'initial subtitle selection applied');
  assert.equal(h.clock.pendingCount, 1, 'only the 700ms subtitle recheck timer remains');

  h.clock.advance(450);
  assert.equal(h.state.getVideoDataCalls, 1, 'no 450ms polling tick scheduled');
  assert.equal(h.subtitleTrackCalls(), 1);

  h.clock.advance(250);
  assert.equal(h.subtitleTrackCalls(), 2, '700ms post-audio-switch recheck ran');
  assert.equal(h.clock.pendingCount, 0);

  h.clock.advance(10_000);
  assert.equal(h.state.getVideoDataCalls, 1);
  controller.abort();
});

test('startPlayerSession: 切视频后旧 tick 自停、新会话重置本地完成状态并独立收尾', (t) => {
  const h = createSessionHarness(t, {
    autoTheaterMode: true,
    rememberPlaybackRate: true,
    savedPlaybackRate: 1.5,
  });
  const persistent: PlayerPersistentState = {};

  // 视频 A 按钮尚未出现，会话保持 450ms 重试。
  const controllerA = new AbortController();
  h.start(controllerA.signal, persistent);
  assert.equal(h.clock.pendingCount, 1);
  assert.equal(h.state.video.playbackRate, 1.5);
  assert.equal(h.state.getVideoDataCalls, 1);

  // 路由已切到视频 B 但旧会话尚未 abort：下一拍应识别 videoId 变化并停止调度。
  h.navigateTo(VIDEO_B);
  h.clock.advance(450);
  assert.equal(h.state.getVideoDataCalls, 1, 'old tick stopped before touching the new video');
  assert.equal(h.clock.pendingCount, 0, 'old session did not reschedule after videoId mismatch');
  controllerA.abort();
  assert.equal(h.clock.pendingCount, 0);

  // 新视频使用全新 video 节点、按钮和配置，验证 rateApplied/subtitleDone/theaterChecked 均已重置。
  const videoB = new FakeVideo();
  const btnB = makeSizeButton();
  h.state.video = videoB;
  h.state.sizeButton = btnB;
  h.config.autoChineseSubtitles = true;
  h.config.autoTranslateSubtitles = false;
  const controllerB = new AbortController();
  h.start(controllerB.signal, persistent);

  assert.equal(videoB.playbackRate, 1.5, 'playback rate reapplied for new video');
  assert.equal(btnB.clicks, 1, 'theater mode applied for new video id');
  assert.equal(h.subtitleTrackCalls(), 1, 'subtitles applied for new video');
  assert.equal(persistent.theaterCheckedForVideo, VIDEO_B);
  assert.equal(h.clock.pendingCount, 0);

  h.clock.advance(15_000);
  assert.equal(h.state.getVideoDataCalls, 2);
  assert.equal(h.clock.pendingCount, 0);
  controllerB.abort();
});

test('startPlayerSession: abort 清理全部定时器与监听器，后续推进时间无任何回调', (t) => {
  const h = createSessionHarness(t, {
    autoChineseSubtitles: true,
    autoTranslateSubtitles: false,
    forceOriginalAudio: true,
    autoTheaterMode: true,
  });
  h.state.tracklist = []; // 字幕暂时选不中，使 tick 持续重试
  h.state.audioTracks = [
    { id: 'dub', isOriginal: false },
    { id: 'orig', isOriginal: true, isDefault: true },
  ];
  h.state.currentAudio = h.state.audioTracks[0];

  const controller = new AbortController();
  h.start(controller.signal);
  assert.equal(h.clock.pendingCount, 2, '450ms tick + 700ms subtitle recheck pending');
  assert.ok(docTargetHasListeners(h.docTarget), 'document listeners registered');

  controller.abort();
  assert.equal(h.clock.pendingCount, 0, 'abort clears every pending timer');
  assert.equal(docTargetHasListeners(h.docTarget), false, 'abort removes document listeners');
  assert.equal(h.state.video.listenerCount, 0, 'abort removes video listeners');

  const callsBefore = h.state.getVideoDataCalls;
  h.clock.advance(20_000);
  assert.equal(h.state.getVideoDataCalls, callsBefore);
  assert.equal(h.clock.pendingCount, 0);
});

function docTargetHasListeners(target: FakeListenerTarget): boolean {
  return target.listenerCount > 0;
}
