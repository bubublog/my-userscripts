export interface MagnetRecord {
  /** Normalized 40-char lowercase hex info hash (v1). */
  hash: string;
  /** Display name (first non-empty wins). */
  dn: string;
  /** Trackers in first-seen order, deduplicated. */
  tr: string[];
  /** Full `urn:btmh:...` value when present in a hybrid magnet. */
  btmh: string | null;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const HEX40_RE = /^[0-9a-fA-F]{40}$/;
const BASE32_32_RE = /^[A-Za-z2-7]{32}$/;

/** Punctuation commonly glued onto the end of a pasted magnet URL (CN/EN). */
const TRAILING_JUNK_RE = /[.,，。、;；:：!！?？'’‘"“”）)】\]》}」』&\s]+$/u;

function base32ToHex(value: string): string | null {
  const upper = value.toUpperCase();
  if (!BASE32_32_RE.test(upper)) return null;
  let hex = '';
  let buffer = 0;
  let bits = 0;
  for (const ch of upper) {
    buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      hex += ((buffer >> bits) & 0xff).toString(16).padStart(2, '0');
    }
  }
  return hex.length === 40 ? hex : null;
}

/** Convert a 40-char hex or 32-char base32 info hash to 40-char lowercase hex. */
export function normalizeInfoHash(raw: string): string | null {
  const value = raw.trim();
  if (HEX40_RE.test(value)) return value.toLowerCase();
  if (BASE32_32_RE.test(value)) return base32ToHex(value);
  return null;
}

export function magnetRecordFromHash(hexHash: string): MagnetRecord | null {
  const hash = normalizeInfoHash(hexHash);
  return hash ? { hash, dn: '', tr: [], btmh: null } : null;
}

/** Parse and normalize a `magnet:` URL; returns null when no valid v1 btih exists. */
export function parseMagnet(raw: string): MagnetRecord | null {
  const trimmed = raw.trim().replace(TRAILING_JUNK_RE, '');
  if (!/^magnet:/i.test(trimmed)) return null;
  const queryStart = trimmed.indexOf('?');
  const query = queryStart >= 0 ? trimmed.slice(queryStart + 1) : trimmed.slice(7);
  const params = new URLSearchParams(query);

  let hash: string | null = null;
  let btmh: string | null = null;
  for (const xt of params.getAll('xt')) {
    const btihMatch = /^urn:btih:(.+)$/i.exec(xt.trim());
    if (btihMatch && !hash) {
      hash = normalizeInfoHash(btihMatch[1]);
      continue;
    }
    const btmhMatch = /^urn:btmh:([0-9a-fA-F]{32,128})$/i.exec(xt.trim());
    if (btmhMatch && !btmh) {
      btmh = `urn:btmh:${btmhMatch[1].toLowerCase()}`;
    }
  }
  // Skip pure v2 magnets or incomplete/corrupt btih hashes (e.g. btih:12345).
  if (!hash) return null;

  let dn = '';
  for (const candidate of params.getAll('dn')) {
    const cleaned = candidate.trim();
    if (cleaned) {
      dn = cleaned;
      break;
    }
  }

  const tr: string[] = [];
  const seenTr = new Set<string>();
  for (const tracker of params.getAll('tr')) {
    const cleaned = tracker.trim();
    if (cleaned && !seenTr.has(cleaned)) {
      seenTr.add(cleaned);
      tr.push(cleaned);
    }
  }

  return { hash, dn, tr, btmh };
}

/** Merge a record into `map`, keeping first-seen key order. */
export function mergeMagnetRecord(map: Map<string, MagnetRecord>, incoming: MagnetRecord): void {
  const existing = map.get(incoming.hash);
  if (!existing) {
    map.set(incoming.hash, {
      hash: incoming.hash,
      dn: incoming.dn,
      tr: [...incoming.tr],
      btmh: incoming.btmh,
    });
    return;
  }
  if (!existing.dn && incoming.dn) existing.dn = incoming.dn;
  const seenTr = new Set(existing.tr);
  for (const tracker of incoming.tr) {
    if (!seenTr.has(tracker)) {
      seenTr.add(tracker);
      existing.tr.push(tracker);
    }
  }
  if (!existing.btmh && incoming.btmh) existing.btmh = incoming.btmh;
}

export function serializeMagnet(record: MagnetRecord): string {
  let out = `magnet:?xt=urn:btih:${record.hash}`;
  if (record.dn) out += `&dn=${encodeURIComponent(record.dn)}`;
  for (const tracker of record.tr) {
    out += `&tr=${encodeURIComponent(tracker)}`;
  }
  if (record.btmh) out += `&xt=${record.btmh}`;
  return out;
}

// Magnet URLs are ASCII; stop before quotes, angle brackets, backticks or CJK text.
const MAGNET_IN_TEXT_RE = /magnet:\?[^\s"'<>\\`\u007f-\uffff]+/gi;
const BARE_HASH_RE = /(?<![A-Za-z0-9])(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})(?![A-Za-z0-9])/g;

/**
 * Feed magnets and bare info hashes from a plain-text node into `map` in text order.
 * Bare hashes inside an already-matched magnet URL are not double-collected.
 */
export function collectMagnetsFromText(text: string, map: Map<string, MagnetRecord>): void {
  if (!text) return;
  type Hit = { index: number; end: number; raw: string; isMagnet: boolean };
  const hits: Hit[] = [];

  for (const match of text.matchAll(MAGNET_IN_TEXT_RE)) {
    const index = match.index ?? 0;
    const raw = match[0].replace(TRAILING_JUNK_RE, '');
    hits.push({ index, end: index + raw.length, raw, isMagnet: true });
  }

  const magnetSpans = hits.map((h) => ({ start: h.index, end: h.end }));
  for (const match of text.matchAll(BARE_HASH_RE)) {
    const index = match.index ?? 0;
    const raw = match[0];
    if (!/\d/.test(raw)) continue; // Avoid pure-letter words / uppercase strings.
    const overlaps = magnetSpans.some((s) => index >= s.start && index < s.end);
    if (!overlaps) hits.push({ index, end: index + raw.length, raw, isMagnet: false });
  }

  hits.sort((a, b) => a.index - b.index);
  for (const hit of hits) {
    const record = hit.isMagnet ? parseMagnet(hit.raw) : magnetRecordFromHash(hit.raw);
    if (record) mergeMagnetRecord(map, record);
  }
}
