export interface Settings {
  /** Default seek step in seconds for ArrowLeft/ArrowRight and j/l. */
  seekStep: number;
  /** Shift + ArrowLeft/ArrowRight seek step in seconds. */
  seekLargeStep: number;
  keepPlayingInBackground: boolean;
  preventAccidentalClick: boolean;
  autoResume: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  seekStep: 10,
  seekLargeStep: 30,
  keepPlayingInBackground: true,
  preventAccidentalClick: true,
  autoResume: true,
};

export interface ResumeEntry {
  movieId: string;
  slug: string;
  title: string;
  time: number;
  duration: number;
  updatedAt: number;
}

export interface HistoryEntry {
  movieId: string;
  slug: string;
  title: string;
  watchedSec: number;
  completed: boolean;
  firstWatchedAt: number;
  lastWatchedAt: number;
}

export type DailyBucket = Record<string, number>;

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
}
