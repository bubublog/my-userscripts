export interface Settings {
  /** Default seek step in seconds for ArrowLeft/ArrowRight and j/l. */
  seekStep: number;
  /** Shift + ArrowLeft/ArrowRight seek step in seconds. */
  seekLargeStep: number;
  keepPlayingInBackground: boolean;
  preventAccidentalClick: boolean;
  autoResume: boolean;
  followAutoRefresh: boolean;
  /** Background follow refresh cooldown in hours (4/8/12/24). */
  followCooldownHours: number;
}

export const FOLLOW_COOLDOWN_HOURS: readonly number[] = [4, 8, 12, 24];

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  seekStep: 10,
  seekLargeStep: 30,
  keepPlayingInBackground: true,
  preventAccidentalClick: true,
  autoResume: true,
  followAutoRefresh: true,
  followCooldownHours: 8,
};

export interface ResumeEntry {
  movieId: string;
  slug: string;
  title: string;
  time: number;
  duration: number;
  updatedAt: number;
}

export interface ActressRef {
  name: string;
  slug: string;
}

export interface HistoryEntry {
  movieId: string;
  slug: string;
  title: string;
  watchedSec: number;
  completed: boolean;
  firstWatchedAt: number;
  lastWatchedAt: number;
  actresses?: ActressRef[];
  tags?: string[];
  maker?: string;
}

export interface CollectionEntry {
  movieId: string;
  slug: string;
  title: string;
  actresses: ActressRef[];
  tags: string[];
  maker: string;
  favorited: boolean;
  /** 0..5 */
  rating: number;
  customTags: string[];
  note: string;
  updatedAt: number;
  /** Soft-delete tombstone for future sync anti-resurrection. */
  deletedAt?: number;
}

export type PlaylistSort = 'updatedDesc' | 'watchedDesc' | 'ratingDesc' | 'titleAsc';

export interface PlaylistRule {
  id: string;
  name: string;
  keyword: string;
  onlyFavorited: boolean;
  onlyWatched: boolean;
  minRating: number;
  tags: string[];
  actress: string;
  sort: PlaylistSort;
  updatedAt: number;
}

export interface FollowEntry {
  slug: string;
  name: string;
  path: string;
  knownIds: string[];
  unreadIds: string[];
  lastCheckedAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface FollowLock {
  owner: string;
  expiresAt: number;
}

export type SubtitleFormat = 'vtt' | 'srt' | 'ass' | 'ssa';

export interface SubtitleCacheEntry {
  movieId: string;
  fileName: string;
  language: string;
  format: SubtitleFormat;
  content: string;
  offsetSec: number;
  updatedAt: number;
  lastUsedAt: number;
}

export type DailyBucket = Record<string, number>;

export interface WebdavConfig {
  endpointUrl: string;
  username: string;
  password: string;
  remotePath: string;
}

export interface WebdavSyncMeta {
  etag: string;
  lastSyncAt: number;
  lastStatus: string;
  lastError: string;
}

export interface MovieMeta {
  /** Normalized cross-mirror code key, e.g. SSIS-001. */
  movieId: string;
  /** Raw code text from page metadata when available. */
  rawId: string;
  /** Version-preserving slug, e.g. ssis-001-uncensored-leak. */
  slug: string;
  /** Resume map primary key (slug without language prefix). */
  resumeKey: string;
  title: string;
  actresses: ActressRef[];
  tags: string[];
  maker: string;
}
