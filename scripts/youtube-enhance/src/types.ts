export type QualityMode = 'off' | 'highest' | 'hd2160' | 'hd1440' | 'hd1080' | 'hd720';

export interface YtEnhanceConfig {
  configVersion: number;
  // 页面净化
  hideShorts: boolean;
  redirectShortsToWatch: boolean;
  hideEndscreen: boolean;
  hideWatermark: boolean;
  hideHomeNoise: boolean;
  homeItemsPerRow: number;
  disableHoverPreview: boolean;
  autoExpandDescription: boolean;
  hideSidebarRelated: boolean;
  hideComments: boolean;
  disableAutoplay: boolean;
  // 播放偏好
  qualityMode: QualityMode;
  preferPremium1080: boolean;
  forceOriginalAudio: boolean;
  autoChineseSubtitles: boolean;
  autoTranslateSubtitles: boolean;
  autoTheaterMode: boolean;
  rememberPlaybackRate: boolean;
  savedPlaybackRate: number;
  // 挂机与统计
  dismissContinueWatching: boolean;
  preventBackgroundPause: boolean;
  convertStatsSpeed: boolean;
}

export interface SelectedQuality {
  quality: string;
  formatId?: string | number;
  isPremium: boolean;
}

export interface AudioTrackLike {
  id?: string;
  isOriginal?: unknown;
  isDefault?: unknown;
  [key: string]: unknown;
}

export interface SubtitleTrackLike {
  languageCode?: string;
  kind?: string;
  [key: string]: unknown;
}

export type SubtitleSelection<T extends SubtitleTrackLike = SubtitleTrackLike> =
  | { action: 'track'; track: T }
  | { action: 'translate'; track: T; languageCode: string }
  | null;

export interface YtPlayerApi {
  getVideoData?: () => { video_id?: string; isLive?: boolean; [key: string]: unknown } | undefined;
  getAvailableQualityData?: () => unknown;
  getAvailableQualityLevels?: () => unknown;
  setPlaybackQualityRange?: (low: string, high?: string, formatId?: string | number) => void;
  setPlaybackQuality?: (q: string) => void;
  getPlaybackQuality?: () => string;
  getAvailableAudioTracks?: () => unknown;
  getAudioTrack?: () => AudioTrackLike | null | undefined;
  setAudioTrack?: (track: AudioTrackLike) => void;
  getOption?: (module: string, option: string) => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  loadModule?: (module: string) => void;
  getPlayerState?: () => number;
}
