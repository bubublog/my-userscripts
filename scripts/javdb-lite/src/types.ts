export type FeatureId = 'fc2' | 'playback' | 'top250' | 'comments' | 'related' | 'advanced' | 'magnet';

export type AccessState = 'ok' | 'login' | 'vip' | 'blocked' | 'empty' | 'error';

export interface HttpResult {
  status: number;
  text: string;
  finalUrl: string;
  access: AccessState;
  message?: string;
}

export interface RowItem {
  id: string;
  title: string;
  code?: string;
  meta?: string;
  tags: string[];
  href?: string;
  cover?: string;
  score?: number;
  date?: string;
  /** Plain magnet URI (only when the row is a magnet result). Never rendered as a link. */
  magnet?: string;
  sizeMb?: number;
  files?: number;
  seeders?: number;
  author?: string;
  likes?: number;
  scoreStars?: number;
  content?: string;
  extra?: string;
}

export interface PageInfo {
  hasNext: boolean;
  hasPrev: boolean;
  nextPage: number | null;
  prevPage: number | null;
  currentPage: number;
  maxPage: number | null;
  /** True when paging is local over already-loaded real site items, not a site page request. */
  localPaging?: boolean;
  /** Number of real site pages merged into this batch result (used by continuous comments). */
  pageCount?: number;
}

export interface FeatureResult {
  items: RowItem[];
  page: PageInfo;
  source: string;
  scope: string;
  access: AccessState;
  message?: string;
  /** Optional detail payload for FC2 detail drill-down. */
  detail?: RowItem[];
}

export interface PageContext {
  movieId: string | null;
  carNum: string | null;
  searchKeyword: string;
  fc2Id: string | null;
  pathname: string;
}
