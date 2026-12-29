import type { TranslationProfile } from './config';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { directionLangs } from './lang.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { getEndpointScope, isTokenLikePathSegment, resolveDeeplxRequestUrl, validateEndpointUrl } from './url.ts';

export const DEFAULT_TIMEOUT_MS = 90_000;
export const STREAM_FALLBACK_STATUSES = new Set([400, 404, 405, 406, 415, 422]);
export const DEFAULT_RETRY_AFTER_CAP_MS = 15_000;

export type GmRequestFn = (details: GmXmlhttpRequestDetails) => GmXmlhttpRequestHandle | void;

export interface TaskHandle<T> {
  promise: Promise<T>;
  abort: () => void;
}

export class HttpStatusError extends Error {
  readonly status: number;
  readonly retryAfterHeader: string | null;

  constructor(status: number, message: string, retryAfterHeader: string | null = null) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
    this.retryAfterHeader = retryAfterHeader;
  }
}

export function createAbortError(): Error {
  const err = new Error('已取消翻译请求');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError');
}

function defaultRequestFn(details: GmXmlhttpRequestDetails): GmXmlhttpRequestHandle | void {
  if (typeof GM_xmlhttpRequest !== 'function') {
    throw new Error('当前环境未提供 GM_xmlhttpRequest');
  }
  return GM_xmlhttpRequest(details);
}

function getResponseHeader(headersText: string | undefined, name: string): string | null {
  if (!headersText) return null;
  const target = name.toLowerCase();
  for (const line of headersText.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    if (line.slice(0, idx).trim().toLowerCase() === target) return line.slice(idx + 1).trim();
  }
  return null;
}

/**
 * Redacts echoed secrets from untrusted server error strings: raw / URL-encoded API key,
 * `Bearer ...` tokens, URL path tokens / query parameter values, and `key=...` assignments.
 */
export function redactSensitiveText(text: string, apiKey = ''): string {
  let out = typeof text === 'string' ? text.slice(0, 2000) : '';
  const key = (apiKey ?? '').trim();
  if (key.length >= 2) {
    for (const needle of new Set([key, encodeURIComponent(key)])) {
      if (needle) out = out.split(needle).join('[REDACTED]');
    }
  }
  out = out.replace(/\bBearer\s+[^\s,;'"<>]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/https?:\/\/[^\s"'<>\\]+/gi, (match) => {
    const trailing = /[.,;]+$/.exec(match)?.[0] ?? '';
    const candidate = trailing ? match.slice(0, -trailing.length) : match;
    try {
      const u = new URL(candidate);
      const segments = u.pathname.split('/');
      const safePath = segments
        .map((seg, idx) => {
          if (!seg) return '';
          if (seg === '[REDACTED]' || seg.includes('%5BREDACTED%5D')) return '[REDACTED]';
          const prev = idx > 0 ? segments[idx - 1]! : '';
          if (seg.length >= 14 || isTokenLikePathSegment(seg, prev)) return '***';
          return seg;
        })
        .join('/') || '/';
      let safeQuery = '';
      if (u.search && u.search !== '?') {
        const pairs: string[] = [];
        u.searchParams.forEach((_, name) => {
          pairs.push(`${encodeURIComponent(name)}=[REDACTED]`);
        });
        safeQuery = `?${pairs.join('&') || '[REDACTED]'}`;
      }
      return `${u.origin}${safePath}${safeQuery}${trailing}`;
    } catch {
      return '[URL_REDACTED]' + trailing;
    }
  });
  out = out.replace(/\b(api[_-]?key|apikey|token|password|secret|auth)\s*[:=]\s*[^\s&,;'"<>]+/gi, '$1=[REDACTED]');
  return out.replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** Extracts at most a short API error message; all extracted text goes through redactSensitiveText. */
export function safeErrorDetail(responseText: string, apiKey = ''): string {
  let detail = '';
  try {
    const parsed = JSON.parse(responseText) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      if (parsed.error && typeof parsed.error === 'object') {
        const msg = (parsed.error as Record<string, unknown>).message;
        if (typeof msg === 'string') detail = msg;
      } else if (typeof parsed.error === 'string') {
        detail = parsed.error;
      } else if (typeof parsed.message === 'string') {
        detail = parsed.message;
      } else if (typeof parsed.msg === 'string') {
        detail = parsed.msg;
      }
    }
  } catch {
    // Non-JSON error body: omit raw body from error to avoid leaking sensitive payloads.
  }
  return detail ? redactSensitiveText(detail, apiKey) : '';
}

function buildHttpError(status: number, responseText: string, responseHeaders: string | undefined, apiKey: string): HttpStatusError {
  const detail = safeErrorDetail(responseText, apiKey);
  const retryAfter = getResponseHeader(responseHeaders, 'retry-after');
  let prefix = `请求失败（HTTP ${status}）`;
  if (status === 401 || status === 403) prefix = `鉴权失败（HTTP ${status}），请检查 apiKey`;
  else if (status === 429) prefix = '请求触发限流（HTTP 429），请稍后重试';
  return new HttpStatusError(status, `${prefix}${detail ? `：${detail}` : ''}`, retryAfter);
}

/** Strictly read choices[0].message.content from a non-stream OpenAI JSON body. */
export function parseOpenAiCompletionText(responseText: string, apiKey = ''): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    throw new Error('接口返回的不是有效 JSON（可能是流式或非兼容格式）');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('接口返回了非对象 JSON');
  const root = parsed as Record<string, unknown>;
  if (root.error) {
    const detail = safeErrorDetail(responseText, apiKey);
    throw new Error(`接口报错：${detail || '未知错误'}`);
  }
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first && first.message && typeof first.message === 'object'
    ? (first.message as Record<string, unknown>)
    : null;
  const content = message && typeof message.content === 'string'
    ? message.content
    : first && typeof first.text === 'string'
      ? first.text
      : '';
  if (!content.trim()) throw new Error('接口响应中 message.content 为空');
  return content.trim();
}

/**
 * Incremental SSE parser handling cross-chunk splits, CRLF / LF / CR line endings,
 * multi-line `data:` fields, blank-line event framing, `[DONE]`, and `choices[0].delta.content`.
 */
export class SseParser {
  private buffer = '';
  private dataLines: string[] = [];
  private finished = false;

  get isDone(): boolean {
    return this.finished;
  }

  feed(chunk: string): string[] {
    const out: string[] = [];
    if (this.finished || typeof chunk !== 'string' || !chunk) return out;
    this.buffer += chunk;
    this.drainLines(false, out);
    return out;
  }

  flush(): string[] {
    const out: string[] = [];
    if (this.finished) {
      this.buffer = '';
      this.dataLines = [];
      return out;
    }
    if (this.buffer) {
      const tail = this.buffer.endsWith('\r') ? this.buffer.slice(0, -1) : this.buffer;
      this.buffer = '';
      this.processLine(tail, out);
    }
    this.dispatchEvent(out);
    return out;
  }

  private drainLines(isFinal: boolean, out: string[]): void {
    let cursor = 0;
    const buf = this.buffer;
    while (cursor < buf.length) {
      let terminatorIdx = -1;
      let terminatorLen = 1;
      for (let i = cursor; i < buf.length; i++) {
        const ch = buf.charCodeAt(i);
        if (ch === 10) {
          terminatorIdx = i;
          terminatorLen = 1;
          break;
        }
        if (ch === 13) {
          if (i + 1 < buf.length) {
            terminatorIdx = i;
            terminatorLen = buf.charCodeAt(i + 1) === 10 ? 2 : 1;
            break;
          }
          // Lone trailing '\r' may be the first half of '\r\n' split across chunks.
          if (!isFinal) break;
          terminatorIdx = i;
          terminatorLen = 1;
          break;
        }
      }
      if (terminatorIdx === -1) break;
      this.processLine(buf.slice(cursor, terminatorIdx), out);
      cursor = terminatorIdx + terminatorLen;
    }
    this.buffer = buf.slice(cursor);
  }

  private processLine(line: string, out: string[]): void {
    if (this.finished) return;
    if (line.startsWith(':')) return; // SSE comment / keep-alive
    if (line === '') {
      this.dispatchEvent(out);
      return;
    }
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      this.dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }

  private dispatchEvent(out: string[]): void {
    if (this.dataLines.length === 0) return;
    const payload = this.dataLines.join('\n');
    this.dataLines = [];
    if (this.finished) return;
    if (payload.trim() === '[DONE]') {
      this.finished = true;
      return;
    }
    try {
      const json = JSON.parse(payload) as Record<string, unknown> | null;
      const choices = json && Array.isArray(json.choices) ? json.choices : [];
      const first = choices[0] as Record<string, unknown> | undefined;
      const delta = first && first.delta && typeof first.delta === 'object'
        ? (first.delta as Record<string, unknown>)
        : null;
      if (delta && typeof delta.content === 'string' && delta.content) {
        out.push(delta.content);
      }
    } catch {
      // Ignore malformed / non-JSON SSE data frames (e.g. keep-alive markers).
    }
  }
}

function openAiHeaders(profile: TranslationProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey}`;
  return headers;
}

export function buildDirectionInstruction(sourceLang: string, targetLang: string): string {
  return `请将以下内容从 ${sourceLang.toUpperCase()} 翻译为 ${targetLang.toUpperCase()}。`;
}

export interface OpenAIStreamTaskInput {
  profile: TranslationProfile;
  text: string;
  sourceLang: string;
  targetLang: string;
  onPartial?: (fullText: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  requestFn?: GmRequestFn;
}

/**
 * Selection streaming translation over GM_xmlhttpRequest (`responseType: 'text'`,
 * `anonymous: true`, incremental `onprogress` slicing + `onload` tail read).
 * Falls back to non-streaming at most once when streaming is unsupported and no text was emitted.
 * Never retries on cancel, HTTP 429, or after partial output.
 */
export function createOpenAIStreamTask(input: OpenAIStreamTaskInput): TaskHandle<string> {
  let rejectOuter!: (err: unknown) => void;
  let resolveOuter!: (value: string) => void;
  const promise = new Promise<string>((resolve, reject) => {
    resolveOuter = resolve;
    rejectOuter = reject;
  });

  const endpointCheck = validateEndpointUrl(input.profile.endpoint, 'openai');
  if (!endpointCheck.ok || !endpointCheck.url) {
    queueMicrotask(() => rejectOuter(new Error(endpointCheck.error || 'Endpoint 无效')));
    return { promise, abort: () => undefined };
  }
  if (!input.profile.model.trim()) {
    queueMicrotask(() => rejectOuter(new Error('请填写 OpenAI 模型名称（model）')));
    return { promise, abort: () => undefined };
  }

  const requestFn = input.requestFn ?? defaultRequestFn;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let aborted = false;
  let settled = false;
  let activeHandle: GmXmlhttpRequestHandle | void;
  let attemptGen = 0;
  let accumulated = '';
  let fallbackUsed = false;

  const cleanupSignal = () => {
    input.signal?.removeEventListener('abort', onExternalAbort);
  };

  const abort = () => {
    if (settled || aborted) return;
    aborted = true;
    try {
      activeHandle?.abort?.();
    } catch {
      // Best-effort abort.
    }
    if (!settled) {
      settled = true;
      cleanupSignal();
      rejectOuter(createAbortError());
    }
  };

  const onExternalAbort = () => abort();

  const runNonStreamFallback = () => {
    fallbackUsed = true;
    const gen = ++attemptGen;
    const body = {
      model: input.profile.model.trim(),
      messages: [
        { role: 'system', content: `${input.profile.systemPrompt}\n${buildDirectionInstruction(input.sourceLang, input.targetLang)}` },
        { role: 'user', content: input.text },
      ],
      stream: false,
      temperature: 0.2,
    };
    try {
      activeHandle = requestFn({
        method: 'POST',
        url: endpointCheck.url!,
        headers: openAiHeaders(input.profile),
        data: JSON.stringify(body),
        responseType: 'text',
        anonymous: true,
        redirect: 'error',
        timeout: timeoutMs,
        onload: (resp) => {
          if (settled || aborted || gen !== attemptGen) return;
          if (resp.status < 200 || resp.status >= 300) {
            settled = true;
            cleanupSignal();
            rejectOuter(buildHttpError(resp.status, resp.responseText ?? '', resp.responseHeaders, input.profile.apiKey));
            return;
          }
          try {
            const text = parseOpenAiCompletionText(resp.responseText ?? '', input.profile.apiKey);
            settled = true;
            cleanupSignal();
            input.onPartial?.(text);
            resolveOuter(text);
          } catch (err) {
            settled = true;
            cleanupSignal();
            rejectOuter(err);
          }
        },
        onerror: () => { if (gen === attemptGen) finishWithError(new Error('网络请求失败，请确认服务地址可达')); },
        ontimeout: () => { if (gen === attemptGen) finishWithError(new Error('请求超时，已中止')); },
        onabort: () => {
          if (settled || aborted || gen !== attemptGen) return;
          abort();
        },
      });
    } catch (err) {
      finishWithError(err);
    }
  };

  const finishWithError = (err: unknown, expectedGen?: number) => {
    if (settled || aborted || (expectedGen !== undefined && expectedGen !== attemptGen)) return;
    settled = true;
    cleanupSignal();
    rejectOuter(err instanceof Error ? err : new Error(String(err)));
  };

  const maybeFallbackOrFail = (err: Error, status?: number) => {
    if (settled || aborted) return;
    const canFallback =
      !fallbackUsed &&
      !aborted &&
      !input.signal?.aborted &&
      accumulated.length === 0 &&
      status !== 429 &&
      (status === undefined || STREAM_FALLBACK_STATUSES.has(status));
    if (canFallback) {
      runNonStreamFallback();
    } else {
      finishWithError(err);
    }
  };

  const runStream = () => {
    const gen = ++attemptGen;
    const parser = new SseParser();
    let offset = 0;
    let lastNotified = '';
    const notifyPartial = (text: string) => {
      if (!text || text === lastNotified) return;
      lastNotified = text;
      input.onPartial?.(text);
    };
    const consumeChunk = (fullText: string) => {
      const nextSlice = fullText.slice(offset);
      offset = fullText.length;
      if (!nextSlice) return;
      const pieces = parser.feed(nextSlice);
      if (pieces.length) {
        accumulated += pieces.join('');
        notifyPartial(accumulated);
      }
    };

    const body = {
      model: input.profile.model.trim(),
      messages: [
        { role: 'system', content: `${input.profile.systemPrompt}\n${buildDirectionInstruction(input.sourceLang, input.targetLang)}` },
        { role: 'user', content: input.text },
      ],
      stream: true,
      temperature: 0.2,
    };

    try {
      activeHandle = requestFn({
        method: 'POST',
        url: endpointCheck.url!,
        headers: openAiHeaders(input.profile),
        data: JSON.stringify(body),
        responseType: 'text',
        anonymous: true,
        redirect: 'error',
        timeout: timeoutMs,
        onprogress: (resp) => {
          if (settled || aborted || gen !== attemptGen) return;
          consumeChunk(resp.responseText ?? '');
        },
        onload: (resp) => {
          if (settled || aborted || gen !== attemptGen) return;
          consumeChunk(resp.responseText ?? '');
          const tail = parser.flush();
          if (tail.length) {
            accumulated += tail.join('');
            notifyPartial(accumulated);
          }

          if (resp.status < 200 || resp.status >= 300) {
            maybeFallbackOrFail(
              buildHttpError(resp.status, resp.responseText ?? '', resp.responseHeaders, input.profile.apiKey),
              resp.status,
            );
            return;
          }

          if (accumulated.trim()) {
            settled = true;
            cleanupSignal();
            const finalText = accumulated.trim();
            notifyPartial(finalText);
            resolveOuter(finalText);
            return;
          }

          // Server returned non-SSE body (e.g. plain JSON completion despite stream: true).
          try {
            const jsonText = parseOpenAiCompletionText(resp.responseText ?? '', input.profile.apiKey);
            settled = true;
            cleanupSignal();
            input.onPartial?.(jsonText);
            resolveOuter(jsonText);
            return;
          } catch (err) {
            maybeFallbackOrFail(err instanceof Error ? err : new Error('流式响应为空'), resp.status);
          }
        },
        onerror: () => {
          if (gen === attemptGen) maybeFallbackOrFail(new Error('网络请求失败，请确认服务已启动且允许跨域'), undefined);
        },
        ontimeout: () => {
          if (gen !== attemptGen) return;
          // Timeout without partial output may be a hung non-streaming endpoint; fallback only if allowed.
          if (accumulated.length > 0) finishWithError(new Error('流式响应超时且已有部分内容，禁止重发'), gen);
          else maybeFallbackOrFail(new Error('请求超时，已中止'), undefined);
        },
        onabort: () => {
          if (gen === attemptGen && !settled && !aborted) abort();
        },
      });
    } catch (err) {
      maybeFallbackOrFail(err instanceof Error ? err : new Error(String(err)), undefined);
    }
  };

  if (input.signal) {
    if (input.signal.aborted) {
      aborted = true;
      queueMicrotask(() => {
        if (!settled) {
          settled = true;
          rejectOuter(createAbortError());
        }
      });
      return { promise, abort: () => undefined };
    }
    input.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  runStream();
  return { promise, abort };
}

export interface NonStreamSingleInput {
  profile: TranslationProfile;
  text: string;
  sourceLang: string;
  targetLang: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  requestFn?: GmRequestFn;
  /** DeepLX 429 retries (default 2 for DeepLX, ignored for OpenAI). */
  maxRetries?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

interface RawHttpResponse {
  status: number;
  responseText: string;
  responseHeaders?: string;
}

function postJsonOnce(input: {
  url: string;
  headers: Record<string, string>;
  data: string;
  timeoutMs: number;
  signal?: AbortSignal;
  requestFn: GmRequestFn;
}): Promise<RawHttpResponse> {
  if (input.signal?.aborted) return Promise.reject(createAbortError());
  return new Promise<RawHttpResponse>((resolve, reject) => {
    let settled = false;
    let handle: GmXmlhttpRequestHandle | void;
    const cleanup = () => input.signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        handle?.abort?.();
      } catch {
        // Ignore abort failure.
      }
      cleanup();
      reject(createAbortError());
    };
    try {
      handle = input.requestFn({
        method: 'POST',
        url: input.url,
        headers: input.headers,
        data: input.data,
        responseType: 'text',
        anonymous: true,
        redirect: 'error',
        timeout: input.timeoutMs,
        onload: (resp) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            status: resp.status,
            responseText: resp.responseText ?? '',
            responseHeaders: resp.responseHeaders,
          });
        },
        onerror: () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('网络请求失败，请确认接口地址可达且已在脚本管理器中放行'));
        },
        ontimeout: () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('请求超时，已中止'));
        },
        onabort: () => onAbort(),
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
      return;
    }
    if (input.signal?.aborted) onAbort();
  });
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function computeRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  attempt: number,
  maxMs: number = DEFAULT_RETRY_AFTER_CAP_MS,
): number {
  let delayMs = 1000 * Math.pow(2, Math.max(0, attempt));
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      delayMs = Math.ceil(Number(trimmed) * 1000);
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) delayMs = Math.max(0, dateMs - Date.now());
    }
  }
  return Math.min(maxMs, Math.max(200, delayMs));
}

export interface DeepLXRequestSpec {
  url: string;
  headers: Record<string, string>;
  body: { text: string; source_lang: string; target_lang: string };
}

export function buildDeepLXRequest(profile: TranslationProfile, text: string, sourceLang: string, targetLang: string): DeepLXRequestSpec {
  const { url, useBearer } = resolveDeeplxRequestUrl(profile.endpoint, profile.apiKey);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (useBearer) headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
  const normSource = sourceLang.toUpperCase();
  return {
    url,
    headers,
    body: {
      text,
      source_lang: normSource === 'AUTO' ? 'AUTO' : normSource,
      target_lang: targetLang.toUpperCase(),
    },
  };
}

export function parseDeepLXResponseText(responseText: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    throw new Error('DeepLX 返回的不是有效 JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('DeepLX 返回了非对象数据');
  const root = parsed as Record<string, unknown>;
  if (root.code !== undefined && Number(root.code) !== 200) {
    throw new Error(`DeepLX 返回业务错误码：${String(root.code).slice(0, 20)}`);
  }
  if (typeof root.data === 'string' && root.data.trim()) return root.data.trim();
  if (Array.isArray(root.data) && root.data.every((item) => typeof item === 'string')) {
    const joined = root.data.join('').trim();
    if (joined) return joined;
  }
  throw new Error('DeepLX 响应缺少有效的 data 译文');
}

async function translateDeepLXNonStream(input: NonStreamSingleInput): Promise<string> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const requestFn = input.requestFn ?? defaultRequestFn;
  const spec = buildDeepLXRequest(input.profile, input.text, input.sourceLang, input.targetLang);
  // Ensure final interpolated URL still passes protocol/credential rules.
  const check = validateEndpointUrl(spec.url, 'deeplx');
  if (!check.ok || !check.url) throw new Error(check.error || 'DeepLX 请求地址无效');
  const maxRetries = input.maxRetries ?? 2;
  const sleep = input.sleep ?? abortableSleep;

  for (let attempt = 0; ; attempt++) {
    if (input.signal?.aborted) throw createAbortError();
    const resp = await postJsonOnce({
      url: check.url,
      headers: spec.headers,
      data: JSON.stringify(spec.body),
      timeoutMs,
      signal: input.signal,
      requestFn,
    });
    if (resp.status === 429 && attempt < maxRetries) {
      const delay = computeRetryAfterMs(getResponseHeader(resp.responseHeaders, 'retry-after'), attempt);
      await sleep(delay, input.signal);
      continue;
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw buildHttpError(resp.status, resp.responseText, resp.responseHeaders, input.profile.apiKey);
    }
    return parseDeepLXResponseText(resp.responseText);
  }
}

/** Non-streaming single-text translation for OpenAI-compatible or DeepLX profiles. */
export async function translateSingleNonStream(input: NonStreamSingleInput): Promise<string> {
  if (input.profile.type === 'deeplx') return translateDeepLXNonStream(input);

  const check = validateEndpointUrl(input.profile.endpoint, 'openai');
  if (!check.ok || !check.url) throw new Error(check.error || 'Endpoint 无效');
  const resp = await postJsonOnce({
    url: check.url,
    headers: { ...openAiHeaders(input.profile), Accept: 'application/json' },
    data: JSON.stringify({
      model: input.profile.model.trim(),
      messages: [
        { role: 'system', content: `${input.profile.systemPrompt}\n${buildDirectionInstruction(input.sourceLang, input.targetLang)}` },
        { role: 'user', content: input.text },
      ],
      stream: false,
      temperature: 0.2,
    }),
    timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: input.signal,
    requestFn: input.requestFn ?? defaultRequestFn,
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw buildHttpError(resp.status, resp.responseText, resp.responseHeaders, input.profile.apiKey);
  }
  return parseOpenAiCompletionText(resp.responseText, input.profile.apiKey);
}

/** Select small translation for page / selection paths. */
export function translateSelectionTask(input: {
  profile: TranslationProfile;
  text: string;
  direction: 'en->zh' | 'zh->en';
  onPartial?: (fullText: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  requestFn?: GmRequestFn;
}): TaskHandle<string> {
  const { source, target } = directionLangs(input.direction);
  if (input.profile.type === 'openai' && input.profile.stream) {
    return createOpenAIStreamTask({
      profile: input.profile,
      text: input.text,
      sourceLang: source,
      targetLang: target,
      onPartial: input.onPartial,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
      requestFn: input.requestFn,
    });
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const promise = translateSingleNonStream({
    profile: input.profile,
    text: input.text,
    sourceLang: source,
    targetLang: target,
    signal: controller.signal,
    timeoutMs: input.timeoutMs,
    requestFn: input.requestFn,
  }).then((text) => {
    input.onPartial?.(text);
    return text;
  }).finally(() => {
    input.signal?.removeEventListener('abort', onAbort);
  });
  return {
    promise,
    abort: () => controller.abort(),
  };
}

export interface BatchItem {
  id: string;
  text: string;
}

export function buildOpenAIBatchUserContent(items: readonly BatchItem[]): string {
  const map: Record<string, string> = {};
  for (const item of items) map[item.id] = item.text;
  return JSON.stringify(map);
}

export function buildOpenAIBatchSystemPrompt(systemPrompt: string, sourceLang: string, targetLang: string): string {
  return [
    systemPrompt,
    `本次为批量翻译任务：将每段文本从 ${sourceLang.toUpperCase()} 翻译为 ${targetLang.toUpperCase()}。`,
    '用户消息为 JSON 对象（键为编号字符串），请严格只返回同键结构的 JSON 对象（键为编号字符串，值为译文），不要输出 Markdown 代码块、编号列表或任何解释。',
  ].join('\n');
}

function stripCodeFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

/** Detects duplicate keys in JSON object literals (which JSON.parse would silently overwrite). */
export function hasDuplicateJsonKeys(text: string): boolean {
  const stack: Array<{ type: '{' | '['; keys: Set<string> }> = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      let raw = '';
      while (j < text.length) {
        if (text[j] === '\\') {
          raw += text[j]! + (text[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (text[j] === '"') break;
        raw += text[j]!;
        j++;
      }
      if (j >= text.length) return false; // malformed string: JSON.parse handles rejection
      i = j;
      let k = j + 1;
      while (k < text.length && /\s/.test(text[k]!)) k++;
      if (text[k] === ':' && stack.length > 0 && stack[stack.length - 1]!.type === '{') {
        let key = '';
        try {
          key = JSON.parse(`"${raw}"`) as string;
        } catch {
          return false;
        }
        const keys = stack[stack.length - 1]!.keys;
        if (keys.has(key)) return true;
        keys.add(key);
      }
      continue;
    }
    if (ch === '{' || ch === '[') stack.push({ type: ch, keys: new Set<string>() });
    else if (ch === '}' || ch === ']') stack.pop();
  }
  return false;
}

function isExactExpectedSet(ids: Iterable<string>, expectedIds: readonly string[], expectedSet: Set<string>): boolean {
  const set = new Set(ids);
  if (set.size !== expectedIds.length || set.size !== expectedSet.size) return false;
  for (const id of expectedSet) if (!set.has(id)) return false;
  return true;
}

/**
 * Parses strict JSON map (or JSON array / `{id,text}` array) or numbered lines (`1. ...`),
 * requiring the returned ID set to equal `expectedIds` EXACTLY: no missing, extra, or duplicate IDs.
 */
export function parseBatchTranslations(rawContent: string, expectedIds: readonly string[]): Map<string, string> | null {
  if (!rawContent || !expectedIds.length) return null;
  if (expectedIds.some((id) => typeof id !== 'string' || !id)) return null;
  if (new Set(expectedIds).size !== expectedIds.length) return null;
  const expectedSet = new Set(expectedIds);
  const cleaned = stripCodeFences(rawContent);

  const fromJson = (value: unknown): Map<string, string> | null => {
    if (Array.isArray(value)) {
      if (value.length !== expectedIds.length) return null;
      const out = new Map<string, string>();
      if (value.every((v) => typeof v === 'string')) {
        for (let i = 0; i < expectedIds.length; i++) {
          const text = (value[i] as string).trim();
          if (!text) return null;
          out.set(expectedIds[i]!, text);
        }
        return out;
      }
      for (const entry of value) {
        if (!entry || typeof entry !== 'object') return null;
        const rec = entry as Record<string, unknown>;
        const rawKey = rec.id ?? rec.index;
        if (rawKey === undefined || rawKey === null) return null;
        const key = String(rawKey).trim();
        if (!key || out.has(key)) return null; // duplicate id in array
        const val = rec.translation ?? rec.text;
        if (typeof val !== 'string' || !val.trim()) return null;
        out.set(key, val.trim());
      }
      return isExactExpectedSet(out.keys(), expectedIds, expectedSet) ? out : null;
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const hasWrapper = Boolean(obj.translations && typeof obj.translations === 'object' && !Array.isArray(obj.translations));
      if (hasWrapper && Object.keys(obj).length !== 1) return null;
      const candidate = hasWrapper
        ? (obj.translations as Record<string, unknown>)
        : obj;
      // Strict key-set equality rejects extra keys like "999" as well as missing keys.
      if (!isExactExpectedSet(Object.keys(candidate), expectedIds, expectedSet)) return null;
      const out = new Map<string, string>();
      for (const id of expectedIds) {
        const val = candidate[id];
        if (typeof val !== 'string' || !val.trim()) return null;
        out.set(id, val.trim());
      }
      return out;
    }
    return null;
  };

  try {
    if (!hasDuplicateJsonKeys(cleaned)) {
      const direct = fromJson(JSON.parse(cleaned));
      if (direct) return direct;
    } else {
      return null; // duplicate JSON keys -> fallback immediately
    }
  } catch {
    // Try embedded JSON object then numbered format below.
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = cleaned.slice(firstBrace, lastBrace + 1);
    try {
      if (!hasDuplicateJsonKeys(slice)) {
        const embedded = fromJson(JSON.parse(slice));
        if (embedded) return embedded;
      }
    } catch {
      // Fall through to numbered format.
    }
  }

  return parseNumberedTranslations(cleaned, expectedIds);
}

export function parseNumberedTranslations(text: string, expectedIds: readonly string[]): Map<string, string> | null {
  if (!expectedIds.length || new Set(expectedIds).size !== expectedIds.length) return null;
  const expected = new Set(expectedIds);
  const buckets = new Map<string, string[]>();
  let currentId: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\d{1,4})\s*(?:[.、:：)）])\s*(.*)$/.exec(line);
    if (match) {
      const id = match[1]!;
      if (!expected.has(id)) return null; // unexpected / extra numbered ID
      if (buckets.has(id)) return null; // duplicate numbered ID
      currentId = id;
      buckets.set(id, [(match[2] ?? '').trim()]);
    } else if (currentId && buckets.has(currentId)) {
      buckets.get(currentId)!.push(line);
    }
  }
  if (buckets.size !== expectedIds.length) return null;
  const out = new Map<string, string>();
  for (const id of expectedIds) {
    const parts = buckets.get(id);
    if (!parts || !parts.length || !parts[0]!.trim()) return null;
    out.set(id, parts.join('\n').trim());
  }
  return out;
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const limit = Math.max(1, Math.min(items.length || 1, Math.floor(concurrency)));
  const runners = Array.from({ length: limit }, async () => {
    for (;;) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx]!, idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export interface BatchTranslateInput {
  profile: TranslationProfile;
  items: readonly BatchItem[];
  sourceLang: string;
  targetLang: string;
  signal?: AbortSignal;
  requestFn?: GmRequestFn;
  timeoutMs?: number;
  concurrency?: number;
}

/**
 * Batch translation for OpenAI-compatible profiles: single merged JSON request (ids mapped),
 * falling back to per-segment non-streaming translation ONLY when batch response parsing fails.
 * Aborted or 429 batches never retry/resend automatically.
 */
export async function translateBatchWithFallback(input: BatchTranslateInput): Promise<Map<string, string>> {
  const { items, profile } = input;
  if (!items.length) return new Map();

  const perSegmentFallback = async (): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    const translated = await mapWithConcurrency(items, input.concurrency ?? 2, (item) =>
      translateSingleNonStream({
        profile,
        text: item.text,
        sourceLang: input.sourceLang,
        targetLang: input.targetLang,
        signal: input.signal,
        timeoutMs: input.timeoutMs,
        requestFn: input.requestFn,
      }).then((result) => ({ id: item.id, result })),
    );
    for (const row of translated) out.set(row.id, row.result);
    return out;
  };

  if (profile.type !== 'openai') return perSegmentFallback();
  if (items.length === 1) {
    const only = items[0]!;
    const text = await translateSingleNonStream({
      profile,
      text: only.text,
      sourceLang: input.sourceLang,
      targetLang: input.targetLang,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
      requestFn: input.requestFn,
    });
    return new Map([[only.id, text]]);
  }

  const check = validateEndpointUrl(profile.endpoint, 'openai');
  if (!check.ok || !check.url) throw new Error(check.error || 'Endpoint 无效');

  const resp = await postJsonOnce({
    url: check.url,
    headers: { ...openAiHeaders(profile), Accept: 'application/json' },
    data: JSON.stringify({
      model: profile.model.trim(),
      messages: [
        { role: 'system', content: buildOpenAIBatchSystemPrompt(profile.systemPrompt, input.sourceLang, input.targetLang) },
        { role: 'user', content: buildOpenAIBatchUserContent(items) },
      ],
      stream: false,
      temperature: 0.2,
    }),
    timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: input.signal,
    requestFn: input.requestFn ?? defaultRequestFn,
  });

  if (input.signal?.aborted) throw createAbortError();
  if (resp.status < 200 || resp.status >= 300) {
    // Never auto-resend on 429 or cancelled requests; parse failures alone fall back per segment.
    throw buildHttpError(resp.status, resp.responseText, resp.responseHeaders, profile.apiKey);
  }

  let content = '';
  try {
    content = parseOpenAiCompletionText(resp.responseText, profile.apiKey);
  } catch {
    content = '';
  }
  const expectedIds = items.map((item) => item.id);
  const parsedMap = content ? parseBatchTranslations(content, expectedIds) : null;
  if (!parsedMap) return perSegmentFallback();
  return parsedMap;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

/** Lightweight connection check used by the settings panel (never leaks keys in result). */
export async function testProfileConnection(
  profile: TranslationProfile,
  options: { signal?: AbortSignal; requestFn?: GmRequestFn } = {},
): Promise<ConnectionTestResult> {
  try {
    const result = await translateSingleNonStream({
      profile: { ...profile, stream: false },
      text: 'Hello, world!',
      sourceLang: profile.type === 'deeplx' ? 'AUTO' : 'EN',
      targetLang: 'ZH',
      timeoutMs: 15_000,
      maxRetries: 0,
      signal: options.signal,
      requestFn: options.requestFn,
    });
    const scope = getEndpointScope(profile.endpoint);
    return {
      ok: true,
      message: `连接成功${scope ? `（${scope.origin}）` : ''}：测试译文「${result.slice(0, 40)}」`,
    };
  } catch (err) {
    if (isAbortError(err)) return { ok: false, message: '测试已取消' };
    return { ok: false, message: err instanceof Error ? err.message : '连接测试失败' };
  }
}
