export type AvCodeKind = 'regular' | 'uncensored' | 'fc2' | 'amateur';

export interface CodeMatch {
  /** Normalized code, e.g. `ABP-123` or `FC2-PPV-1234567`. */
  code: string;
  kind: AvCodeKind;
  start: number;
  end: number;
}

const KIND_PRIORITY: Record<AvCodeKind, number> = {
  fc2: 0,
  uncensored: 1,
  amateur: 2,
  regular: 3,
};

/** Prefixes that look like codes but are formats, protocols, crypto, standards, etc. */
const EXCLUDED_PREFIXES = new Set([
  'UTF', 'UTF8', 'UTF16', 'HTTP', 'HTTPS', 'SHA', 'MD', 'CRC', 'COVID', 'WIN', 'ISO', 'IEC',
  'IEEE', 'RFC', 'GB', 'GBT', 'ANSI', 'ASTM', 'DIN', 'JIS', 'OSI', 'MP', 'MPG', 'MPEG', 'MKV',
  'AVI', 'RMVB', 'FLV', 'WMV', 'MOV', 'HEVC', 'AVC', 'AAC', 'DTS', 'FLAC', 'WAV', 'OGG',
  'PDF', 'DOC', 'DOCX', 'XLS', 'XLSX', 'PPT', 'PPTX', 'ZIP', 'RAR', 'TAR', 'GZIP', 'EXE', 'DLL',
  'MSI', 'BAT', 'CMD', 'PHP', 'HTML', 'HTM', 'CSS', 'JS', 'TS', 'JSON', 'XML', 'YAML', 'TOML',
  'SQL', 'API', 'SDK', 'URL', 'URI', 'URN', 'TCP', 'UDP', 'TLS', 'SSL', 'SSH', 'FTP', 'SFTP',
  'DNS', 'DHCP', 'SMTP', 'IMAP', 'IP', 'IPV', 'LAN', 'WAN', 'CPU', 'GPU', 'RAM', 'ROM', 'SSD',
  'HDD', 'NVME', 'USB', 'HDMI', 'VGA', 'DVI', 'RGB', 'CMYK', 'LCD', 'LED', 'OLED', 'QLED', 'HDR',
  'UHD', 'FHD', 'QHD', 'FPS', 'HZ', 'KHZ', 'MHZ', 'GHZ', 'BIT', 'BYTE', 'KB', 'MB', 'TB', 'PB',
  'KBPS', 'MBPS', 'GBPS', 'IOS', 'MAC', 'OSX', 'OS', 'LINUX', 'UNIX', 'UBUNTU', 'DEBIAN',
  'CHROME', 'ECMA', 'RS', 'WD', 'ERC', 'TRC', 'BEP', 'BIP', 'PG', 'CVE', 'CWE', 'CVSS', 'FIPS',
  'VER', 'REV', 'BUILD', 'MODEL', 'TYPE', 'CLASS', 'GRADE', 'LEVEL', 'STEP', 'PHASE', 'PART',
  'EP', 'SEASON', 'VOL', 'NO', 'NUM', 'PAGE', 'ROW', 'COL', 'LINE', 'ITEM', 'INDEX', 'ID',
  'CODE', 'PIN', 'KEY', 'AUTH', 'USER', 'ADMIN', 'TEST', 'DEMO', 'SAMPLE', 'EXAMPLE', 'TEMP',
  'TMP', 'COPY', 'FINAL', 'DRAFT', 'PATCH', 'HOTFIX', 'ALPHA', 'BETA', 'LTS', 'SNAPSHOT',
  'RELEASE', 'STABLE', 'DEV', 'STAGE', 'PROD', 'ISSUE', 'BUG', 'TICKET', 'TASK', 'JIRA', 'PR',
  'CH', 'EN', 'JA', 'JP', 'CN', 'ZH', 'TW', 'HK', 'US', 'UK', 'EU', 'FR', 'DE', 'IT', 'ES',
  'RU', 'KR', 'PT', 'BR', 'AV', 'FC', 'PPV', 'HEYZO', 'CARIB', 'PONDO',
]);

const NO_DASH_EXCLUDED_PREFIXES = new Set([
  'TV', 'BT', 'VR', 'AI', 'AR', 'BD', 'CD', 'DVD', 'UHD', 'HDR', 'TOP', 'BIG', 'NEW', 'HOT',
  'BEST', 'SEX', 'GIRL', 'OPEN', 'FREE', 'FULL', 'HIGH', 'REAL', 'LIVE', 'LOVE', 'STAR',
]);

const AMATEUR_PREFIXES =
  'SIRO|GANA|LUXU|MAAN|MIUM|OREC|ORECO|SIMM|EROFV|INSTC|INST|PPZ|MCHT|HMDNC|DCV|FKNP|FTHT|ARA|SHE';

interface Candidate {
  code: string;
  kind: AvCodeKind;
  start: number;
  end: number;
}

const FC2_RE = /(?<![\w/\-.])FC2(?:[-_ ]?PPV)?[-_ ]?(\d{6,7})(?![\dA-Za-z_])/gi;
const HEYZO_RE = /(?<![\w/\-.])HEYZO[-_ ]?(\d{3,4})(?![\dA-Za-z_])/gi;
const CARIB_PREFIX_RE = /(?<![\w/\-.])(CARIB|1PONDO)[-_ ](\d{6})[-_](\d{3})(?!\d|[A-Za-z])/gi;
const SIX_THREE_RE = /(?<![\w/\-.])(\d{6})[-_](\d{3})(?!\d|[A-Za-z]|-\d)/g;
const NUM_PREFIX_AMATEUR_RE = /(?<![\w/\-.])(\d{3}[A-Z]{2,5})[-_ ]?(\d{3,4})(?!\w|-\d)/gi;
const LETTER_AMATEUR_RE = new RegExp(
  `(?<![\\w/\\-.])(${AMATEUR_PREFIXES})[-_ ]?(\\d{3,5})(?!\\w|-\\d)`,
  'gi',
);
const REGULAR_DASH_RE = /(?<![\w/\-.])([A-Z]{2,6})[-_](\d{2,5})(?:[-_](?:C|4K))?(?![\w]|-\d|\.[A-Za-z])/gi;
const REGULAR_PLAIN_RE = /(?<![\w/\-.])([A-Z]{2,6})(\d{3,4})(?![\w]|-\d|\.[A-Za-z])/g;

function isAllZeros(digits: string): boolean {
  return /^0+$/.test(digits);
}

function isYearNumber(digits: string): boolean {
  return /^(?:19[89]\d|20[0-3]\d)$/.test(digits);
}

function validPrefix(prefix: string): boolean {
  const upper = prefix.toUpperCase();
  if (upper.length < 2 || upper.length > 6) return false;
  if (EXCLUDED_PREFIXES.has(upper)) return false;
  // Pure consonant-less or trivial short words rarely used as prefixes.
  return true;
}

function addCandidate(
  out: Candidate[],
  text: string,
  rawStart: number,
  rawEnd: number,
  code: string,
  kind: AvCodeKind,
): void {
  // Guard against URL-like contexts even when lookbehind misses multi-char prefixes (e.g. `://`, `.co`).
  const before = text.slice(Math.max(0, rawStart - 12), rawStart);
  if (/(?:https?:\/\/|[a-z0-9-]+\.[a-z]{2,}\/[^\s]*|\?[^\s=]*=)$/i.test(before)) return;
  out.push({ code, kind, start: rawStart, end: rawEnd });
}

/**
 * Find all AV codes in a text string, returning normalized codes, kinds, and positions.
 * Overlaps are resolved in favor of specific categories (FC2 > uncensored > amateur > regular).
 */
export function findCodes(text: string): CodeMatch[] {
  if (!text || text.length < 5) return [];
  const candidates: Candidate[] = [];

  for (const m of text.matchAll(FC2_RE)) {
    if (m.index === undefined || !m[1] || isAllZeros(m[1])) continue;
    addCandidate(candidates, text, m.index, m.index + m[0].length, `FC2-PPV-${m[1]}`, 'fc2');
  }

  for (const m of text.matchAll(HEYZO_RE)) {
    if (m.index === undefined || !m[1]) continue;
    addCandidate(candidates, text, m.index, m.index + m[0].length, `HEYZO-${m[1]}`, 'uncensored');
  }

  for (const m of text.matchAll(CARIB_PREFIX_RE)) {
    if (m.index === undefined || !m[1] || !m[2] || !m[3]) continue;
    const prefix = m[1].toUpperCase() === 'CARIB' ? 'CARIB' : '1PONDO';
    addCandidate(
      candidates,
      text,
      m.index,
      m.index + m[0].length,
      `${prefix}-${m[2]}-${m[3]}`,
      'uncensored',
    );
  }

  for (const m of text.matchAll(SIX_THREE_RE)) {
    if (m.index === undefined || !m[1] || !m[2]) continue;
    if (m[1].startsWith('20') && m[1].endsWith('0')) continue; // common timestamp-like tokens
    addCandidate(candidates, text, m.index, m.index + m[0].length, `${m[1]}-${m[2]}`, 'uncensored');
  }

  for (const m of text.matchAll(NUM_PREFIX_AMATEUR_RE)) {
    if (m.index === undefined || !m[1] || !m[2]) continue;
    if (!validPrefix(m[1].slice(3))) continue;
    addCandidate(
      candidates,
      text,
      m.index,
      m.index + m[0].length,
      `${m[1].toUpperCase()}-${m[2]}`,
      'amateur',
    );
  }

  for (const m of text.matchAll(LETTER_AMATEUR_RE)) {
    if (m.index === undefined || !m[1] || !m[2]) continue;
    if (!validPrefix(m[1])) continue;
    addCandidate(
      candidates,
      text,
      m.index,
      m.index + m[0].length,
      `${m[1].toUpperCase()}-${m[2]}`,
      'amateur',
    );
  }

  for (const m of text.matchAll(REGULAR_DASH_RE)) {
    if (m.index === undefined || !m[1] || !m[2]) continue;
    if (!validPrefix(m[1]) || isAllZeros(m[2])) continue;
    addCandidate(
      candidates,
      text,
      m.index,
      m.index + m[0].length,
      `${m[1].toUpperCase()}-${m[2]}`,
      'regular',
    );
  }

  for (const m of text.matchAll(REGULAR_PLAIN_RE)) {
    if (m.index === undefined || !m[1] || !m[2]) continue;
    const prefix = m[1].toUpperCase();
    if (!validPrefix(prefix) || NO_DASH_EXCLUDED_PREFIXES.has(prefix)) continue;
    if (isAllZeros(m[2]) || isYearNumber(m[2])) continue;
    // Require a dash for prefixes like `MP` or numbers that look like resolutions.
    if (/^(?:1080|720|480|2160|1440|1024|2048|4096|8080)$/.test(m[2])) continue;
    addCandidate(
      candidates,
      text,
      m.index,
      m.index + m[0].length,
      `${prefix}-${m[2]}`,
      'regular',
    );
  }

  candidates.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const pa = KIND_PRIORITY[a.kind];
    const pb = KIND_PRIORITY[b.kind];
    if (pa !== pb) return pa - pb;
    return b.end - b.start - (a.end - a.start);
  });

  const result: CodeMatch[] = [];
  let lastEnd = -1;
  for (const c of candidates) {
    if (c.start < lastEnd) continue;
    result.push({ code: c.code, kind: c.kind, start: c.start, end: c.end });
    lastEnd = c.end;
  }
  return result;
}

/** Return the first valid code found inside a block of text (e.g. selected text). */
export function extractFirstCode(text: string): { code: string; kind: AvCodeKind } | null {
  const matches = findCodes(text);
  const first = matches[0];
  return first ? { code: first.code, kind: first.kind } : null;
}

export function isAvCodeKind(value: string | undefined): value is AvCodeKind {
  return value === 'regular' || value === 'uncensored' || value === 'fc2' || value === 'amateur';
}
