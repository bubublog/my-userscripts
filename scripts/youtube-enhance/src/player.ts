import type {
  AudioTrackLike,
  QualityMode,
  SelectedQuality,
  SubtitleSelection,
  SubtitleTrackLike,
  YtEnhanceConfig,
  YtPlayerApi,
} from './types';
// @ts-expect-error -- Node --test requires explicit .ts extension
import { clampPlaybackRate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE } from './config.ts';
// @ts-expect-error -- Node --test requires explicit .ts extension
import { getWatchVideoIdFromLocation } from './cleanup.ts';

const QUALITY_LADDER = ['hd2160', 'hd1440', 'hd1080', 'hd720', 'medium', 'small', 'tiny'] as const;

interface NormalizedQuality {
  quality: string;
  formatId?: string | number;
  isPremium: boolean;
}

function normalizeQualityList(available: unknown): NormalizedQuality[] {
  if (!Array.isArray(available)) return [];
  const out: NormalizedQuality[] = [];
  for (const item of available) {
    if (typeof item === 'string' && item) {
      out.push({ quality: item, isPremium: false });
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec.quality === 'string' && rec.quality) {
        const formatId =
          typeof rec.formatId === 'string' || typeof rec.formatId === 'number' ? rec.formatId : undefined;
        const labelPremium =
          typeof rec.qualityLabel === 'string' && /premium/i.test(rec.qualityLabel);
        out.push({
          quality: rec.quality,
          formatId,
          isPremium: rec.isPremium === true || labelPremium,
        });
      }
    }
  }
  return out;
}

/**
 * 纯逻辑：按目标画质阶梯选择画质；固定档缺失向下兜底；
 * 1080p 在开启 preferPremium1080 时仅在 Premium 可用且带 formatId 才选 Premium，否则回退普通 1080p。
 */
export function selectTargetQuality(
  available: unknown,
  mode: QualityMode,
  preferPremium1080 = true,
): SelectedQuality | null {
  if (mode === 'off') return null;
  const list = normalizeQualityList(available);
  if (list.length === 0) return null;

  const byQuality = new Map<string, NormalizedQuality[]>();
  for (const item of list) {
    const arr = byQuality.get(item.quality) ?? [];
    arr.push(item);
    byQuality.set(item.quality, arr);
  }

  const pickFromGroup = (quality: string): SelectedQuality | null => {
    const group = byQuality.get(quality);
    if (!group || group.length === 0) return null;
    if (quality === 'hd1080' && preferPremium1080) {
      const premium = group.find(
        (g) => g.isPremium && g.formatId !== undefined && g.formatId !== '',
      );
      if (premium) {
        return { quality: 'hd1080', formatId: premium.formatId, isPremium: true };
      }
    }
    const regular = group.find((g) => !g.isPremium) ?? group[0];
    return { quality: regular.quality, isPremium: false };
  };

  const startLadderIndex =
    mode === 'highest' ? 0 : QUALITY_LADDER.indexOf(mode as (typeof QUALITY_LADDER)[number]);
  const start = startLadderIndex >= 0 ? startLadderIndex : 0;
  for (let i = start; i < QUALITY_LADDER.length; i++) {
    const candidate = pickFromGroup(QUALITY_LADDER[i]);
    if (candidate) return candidate;
  }
  // 不在已知阶梯中的自定义档位兜底：仅在 highest 模式下按原顺序取首个非空档。
  if (mode === 'highest') {
    const first = list[0];
    return first ? { quality: first.quality, formatId: first.formatId, isPremium: first.isPremium } : null;
  }
  return null;
}

/** 纯逻辑：仅在存在可信原声标记（isOriginal === true）时返回原声轨，否则返回 null（不动）。 */
export function selectOriginalAudioTrack<T extends AudioTrackLike>(
  tracks: readonly T[] | unknown,
): T | null {
  if (!Array.isArray(tracks)) return null;
  const originals = tracks.filter(
    (t): t is T => !!t && typeof t === 'object' && (t as T).isOriginal === true,
  );
  if (originals.length === 0) return null;
  return originals.find((t) => t.isDefault === true) ?? originals[0];
}

function isSimplifiedChinese(lang: string): boolean {
  return lang === 'zh-hans' || lang === 'zh-cn' || lang === 'zh-hans-cn';
}

function isTraditionalChinese(lang: string): boolean {
  return lang === 'zh-hant' || lang === 'zh-tw' || lang === 'zh-hk' || lang === 'zh-hant-tw';
}

/**
 * 纯逻辑字幕优先级：人工简中 > 自动简中 > 繁中 > 机翻 zh-Hans > null。
 */
export function selectSubtitleTrack<T extends SubtitleTrackLike>(
  tracks: readonly T[] | unknown,
  opts: { autoChinese: boolean; autoTranslate: boolean },
): SubtitleSelection<T> {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  const valid = tracks.filter((t): t is T => !!t && typeof t === 'object');
  if (valid.length === 0) return null;
  const langOf = (t: T) => (typeof t.languageCode === 'string' ? t.languageCode.toLowerCase() : '');

  if (opts.autoChinese) {
    const manualZh = valid.find((t) => isSimplifiedChinese(langOf(t)) && t.kind !== 'asr');
    if (manualZh) return { action: 'track', track: manualZh };
    const autoZh = valid.find((t) => isSimplifiedChinese(langOf(t)) && t.kind === 'asr');
    if (autoZh) return { action: 'track', track: autoZh };
    const tradManual = valid.find((t) => isTraditionalChinese(langOf(t)) && t.kind !== 'asr');
    if (tradManual) return { action: 'track', track: tradManual };
    const tradAuto = valid.find((t) => isTraditionalChinese(langOf(t)));
    if (tradAuto) return { action: 'track', track: tradAuto };
  }

  if (opts.autoTranslate) {
    const manualEn = valid.find(
      (t) => langOf(t).startsWith('en') && t.kind !== 'asr',
    );
    const anyEn = valid.find((t) => langOf(t).startsWith('en'));
    const source = manualEn ?? anyEn ?? valid[0];
    return { action: 'translate', track: source, languageCode: 'zh-Hans' };
  }
  return null;
}

export interface PlayerSessionHooks {
  getConfig: () => YtEnhanceConfig;
  onSavePlaybackRate: (rate: number) => void;
}

function asPlayerApi(el: Element): YtPlayerApi {
  return el as unknown as YtPlayerApi;
}

/** 严格锁定 /watch 主播放器：排除 Miniplayer、Shorts、预览小窗。 */
export function findMainWatchPlayer(doc: Document): { playerEl: HTMLElement; video: HTMLVideoElement } | null {
  if (doc.location?.pathname && doc.location.pathname !== '/watch') {
    // 测试或非标准 document 环境可能无 location，浏览器下严格限定 /watch。
    return null;
  }
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>('#movie_player'));
  for (const playerEl of candidates) {
    if (
      playerEl.closest('ytd-miniplayer, ytd-video-preview, #video-preview-container, ytd-rich-item-renderer, [is-miniplayer]')
    ) {
      continue;
    }
    const watchFlexy = playerEl.closest('ytd-watch-flexy');
    if (!watchFlexy || watchFlexy.hasAttribute('hidden')) continue;
    const video = playerEl.querySelector<HTMLVideoElement>('video.html5-main-video, video');
    if (!video) continue;
    return { playerEl, video };
  }
  return null;
}

function isAdShowing(playerEl: HTMLElement): boolean {
  return playerEl.classList.contains('ad-showing') || playerEl.classList.contains('ad-interrupting');
}

/**
 * 启动当前路由周期的播放器偏好控制器。
 * 所有监听器、observer 与 timer 均绑定到传入 signal，路由切换/重配时整体销毁。
 */
export interface PlayerPersistentState {
  userChangedQualityForVideo?: string | null;
  theaterCheckedForVideo?: string | null;
}

export function startPlayerSession(
  hooks: PlayerSessionHooks,
  signal: AbortSignal,
  persistent: PlayerPersistentState = {},
): void {
  if (typeof window === 'undefined' || window.location.pathname !== '/watch') return;
  const expectedVideoId = getWatchVideoIdFromLocation(window.location);
  if (!expectedVideoId) return;

  const timers = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false;
  signal.addEventListener(
    'abort',
    () => {
      disposed = true;
      for (const id of timers) clearTimeout(id);
      timers.clear();
    },
    { once: true },
  );
  const schedule = (fn: () => void, delay: number) => {
    if (disposed || signal.aborted) return;
    const id = setTimeout(() => {
      timers.delete(id);
      if (!disposed && !signal.aborted) fn();
    }, delay);
    timers.add(id);
  };

  // 尊重用户在画质菜单中的手动选择：仅当点击画质菜单项时，本会话不再覆盖画质（避免误把字幕/倍速菜单当画质）。
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element | null;
      const menuItem = target?.closest?.('.ytp-menuitem');
      if (!menuItem) return;
      const inQualityMenu = !!menuItem.closest('.ytp-quality-menu');
      const labelText =
        menuItem.querySelector('.ytp-menuitem-label')?.textContent?.trim() ??
        menuItem.textContent?.trim() ??
        '';
      const looksLikeQualityOption =
        !!menuItem.closest('.ytp-settings-menu') &&
        (/\b(2160|1440|1080|720|480|360|240|144)p\b/i.test(labelText) ||
          /^(auto|自动|自動)(\s*\(|$)/i.test(labelText));
      if (inQualityMenu || looksLikeQualityOption) {
        persistent.userChangedQualityForVideo = expectedVideoId;
      }
    },
    { signal, capture: true },
  );

  const deadline = Date.now() + 10000;
  let qualityDone = false;
  let audioDone = false;
  let subtitleDone = false;
  let rateApplied = false;
  let theaterChecked = persistent.theaterCheckedForVideo === expectedVideoId;
  let subtitleRecheckDone = false;
  let boundVideo: HTMLVideoElement | null = null;
  let applyingSavedRate = false;
  let lastUserGestureAt = 0;
  let qualityAttempts = 0;

  const markUserGesture = () => {
    lastUserGestureAt = performance.now();
  };
  document.addEventListener('pointerdown', markUserGesture, { signal, passive: true });
  document.addEventListener('keydown', markUserGesture, { signal, passive: true });

  const applySubtitlesOnce = (player: YtPlayerApi, isRecheck: boolean) => {
    const cfg = hooks.getConfig();
    if (!cfg.autoChineseSubtitles && !cfg.autoTranslateSubtitles) return;
    try {
      player.loadModule?.('captions');
      const tracks = player.getOption?.('captions', 'tracklist');
      const selection = selectSubtitleTrack(tracks as SubtitleTrackLike[], {
        autoChinese: cfg.autoChineseSubtitles,
        autoTranslate: cfg.autoTranslateSubtitles,
      });
      if (!selection) return;
      if (selection.action === 'track') {
        player.setOption?.('captions', 'track', selection.track);
      } else {
        player.setOption?.('captions', 'track', selection.track);
        try {
          player.setOption?.('captions', 'translationLanguage', { languageCode: selection.languageCode });
        } catch {
          // 部分版本不支持机翻参数时静默忽略。
        }
      }
      if (isRecheck) subtitleRecheckDone = true;
      else subtitleDone = true;
    } catch {
      // 字幕 API 尚未就绪时由后续重试处理。
    }
  };

  const tick = () => {
    if (disposed || signal.aborted || Date.now() > deadline) return;
    if (getWatchVideoIdFromLocation(window.location) !== expectedVideoId) return;

    const found = findMainWatchPlayer(document);
    if (!found) {
      schedule(tick, 400);
      return;
    }
    const { playerEl, video } = found;
    const player = asPlayerApi(playerEl);

    if (isAdShowing(playerEl)) {
      schedule(tick, 500);
      return;
    }

    const videoData = player.getVideoData?.();
    if (!videoData || videoData.video_id !== expectedVideoId) {
      schedule(tick, 300);
      return;
    }

    // 影院模式：仅在确认已是影院模式或成功点击切换按钮后标记完成，按钮未就绪时继续重试。
    if (!theaterChecked && hooks.getConfig().autoTheaterMode) {
      const flexy = playerEl.closest('ytd-watch-flexy');
      const isTheater =
        flexy?.hasAttribute('theater') ||
        document.body?.classList.contains('theater') ||
        document.documentElement.hasAttribute('data-yte-theater');
      if (isTheater) {
        theaterChecked = true;
        persistent.theaterCheckedForVideo = expectedVideoId;
      } else {
        const sizeBtn = playerEl.querySelector<HTMLElement>('.ytp-size-button');
        if (sizeBtn) {
          sizeBtn.click();
          theaterChecked = true;
          persistent.theaterCheckedForVideo = expectedVideoId;
        }
      }
    }

    // 画质锁定
    const userChangedQuality = persistent.userChangedQualityForVideo === expectedVideoId;
    if (!qualityDone && !userChangedQuality && hooks.getConfig().qualityMode !== 'off') {
      const cfg = hooks.getConfig();
      let target: SelectedQuality | null = null;
      try {
        const rawQualityData = player.getAvailableQualityData?.();
        target = selectTargetQuality(rawQualityData, cfg.qualityMode, cfg.preferPremium1080);
        if (!target) {
          target = selectTargetQuality(player.getAvailableQualityLevels?.(), cfg.qualityMode, cfg.preferPremium1080);
        }
      } catch {
        target = null;
      }
      if (target) {
        const currentQuality = player.getPlaybackQuality?.();
        const needsPremiumFormat = target.isPremium && target.formatId !== undefined;
        if (currentQuality === target.quality && !needsPremiumFormat) {
          qualityDone = true;
        } else {
          try {
            if (player.setPlaybackQualityRange) {
              if (needsPremiumFormat) {
                player.setPlaybackQualityRange(target.quality, target.quality, target.formatId);
                qualityDone = true;
              } else {
                player.setPlaybackQualityRange(target.quality, target.quality);
              }
            } else {
              player.setPlaybackQuality?.(target.quality);
              if (needsPremiumFormat) qualityDone = true;
            }
          } catch {
            // 下一拍重试
          }
          qualityAttempts += 1;
          if (qualityAttempts >= 8) qualityDone = true;
        }
      }
    } else if (hooks.getConfig().qualityMode === 'off') {
      qualityDone = true;
    }

    // 原声音轨
    if (!audioDone) {
      const cfg = hooks.getConfig();
      if (cfg.forceOriginalAudio) {
        try {
          const tracks = player.getAvailableAudioTracks?.();
          if (Array.isArray(tracks) && tracks.length > 0) {
            const current = player.getAudioTrack?.();
            const original = selectOriginalAudioTrack(tracks);
            if (!original || current?.isOriginal === true) {
              audioDone = true;
            } else if (typeof player.setAudioTrack === 'function') {
              player.setAudioTrack(original);
              audioDone = true;
              // 切原声后音轨重载可能覆盖字幕，稍后复核一次字幕。
              schedule(() => {
                const latest = findMainWatchPlayer(document);
                if (!latest) return;
                applySubtitlesOnce(asPlayerApi(latest.playerEl), true);
              }, 700);
            }
          } else if (typeof player.getAvailableAudioTracks !== 'function') {
            audioDone = true;
          }
        } catch {
          // 音频 API 未就绪则稍后重试
        }
      } else {
        audioDone = true;
      }
    }

    // 字幕（先等原声判定完成或超时，避免被原声重载覆盖）
    if (!subtitleDone && (audioDone || qualityAttempts >= 3)) {
      applySubtitlesOnce(player, false);
    }
    // 若已切过原声且字幕曾设置过，确保复核完成
    if (audioDone && !subtitleRecheckDone && subtitleDone && !hooks.getConfig().forceOriginalAudio) {
      subtitleRecheckDone = true;
    }

    // 倍速记忆：绑定主 video 的 ratechange
    if (boundVideo !== video) {
      boundVideo = video;
      video.addEventListener('ratechange', () => {
        if (disposed || applyingSavedRate || !hooks.getConfig().rememberPlaybackRate) return;
        if (isAdShowing(playerEl)) return;
        const data = player.getVideoData?.();
        const isLive = data?.isLive === true || video.duration === Infinity;
        if (isLive) return;
        const rate = video.playbackRate;
        if (!Number.isFinite(rate) || rate < MIN_PLAYBACK_RATE || rate > MAX_PLAYBACK_RATE) return;
        const nearGesture = performance.now() - lastUserGestureAt < 2000;
        const activeWatchAdjust = !video.paused && video.currentTime > 2;
        if (!nearGesture && !activeWatchAdjust) return;
        const clamped = clampPlaybackRate(rate);
        if (Math.abs(clamped - hooks.getConfig().savedPlaybackRate) > 0.001) {
          hooks.onSavePlaybackRate(clamped);
        }
      }, { signal });
    }

    const cfgNow = hooks.getConfig();
    const isLiveNow = videoData.isLive === true || video.duration === Infinity;
    if (cfgNow.rememberPlaybackRate && !rateApplied && !isLiveNow) {
      const desired = clampPlaybackRate(cfgNow.savedPlaybackRate);
      if (Math.abs(video.playbackRate - desired) > 0.001) {
        applyingSavedRate = true;
        try {
          video.playbackRate = desired;
        } finally {
          applyingSavedRate = false;
        }
      }
      rateApplied = true;
    }

    // 未完成项有限重试直到截止时间；全部完成立即停止，不空转。
    const subtitlesDisabled =
      !cfgNow.autoChineseSubtitles && !cfgNow.autoTranslateSubtitles;
    const allDone =
      qualityDone &&
      audioDone &&
      (subtitleDone || subtitlesDisabled) &&
      (rateApplied || !cfgNow.rememberPlaybackRate) &&
      (theaterChecked || !cfgNow.autoTheaterMode);
    if (!allDone) schedule(tick, 450);
  };

  tick();
}
