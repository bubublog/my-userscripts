import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG, DEFAULT_SYSTEM_PROMPT, deleteProfile, sanitizeConfig, setActiveProfile, upsertProfile } from '../config.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { getEndpointScope, isSafeExternalHttpUrl, resolveDeeplxRequestUrl, safeEndpointFingerprint, validateEndpointUrl } from '../url.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { buildCacheKey, detectDirection, reverseDirection } from '../lang.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { TranslationCache } from '../cache.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { SseParser, buildDeepLXRequest, computeRetryAfterMs, createOpenAIStreamTask, isAbortError, parseBatchTranslations, parseDeepLXResponseText, parseOpenAiCompletionText, translateBatchWithFallback, translateSingleNonStream } from '../provider.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { isBlockCandidateElement, isEditableTarget, isTranslatableBlockText, readOriginalText, shouldSkipElement } from '../dom-rules.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { packIntoBatches } from '../page-translator.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { isValidSelectionText } from '../selection.ts';

const meta = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../meta.json', import.meta.url)), 'utf8'),
) as Record<string, unknown>;

function baseOpenAIProfile(overrides: Record<string, unknown> = {}) {
  return {
    ...DEFAULT_CONFIG.profiles[0]!,
    apiKey: '',
    ...overrides,
  };
}

test('meta.json matches exact Phase 3 metadata, whitelist match, minimal grants and connect rules', () => {
  assert.equal(meta.name, '轻量双语对照 / 划词翻译');
  assert.equal(meta.version, '0.1.0');
  assert.equal(meta.description, '直连本机 Magpie / 自配 DeepLX 的划词翻译与整页双语对照脚本');
  const expectedMatch = [
    'https://x.com/*', 'https://twitter.com/*', 'https://www.reddit.com/*', 'https://old.reddit.com/*',
    'https://bsky.app/*', 'https://www.threads.net/*', 'https://news.ycombinator.com/*', 'https://www.bbc.com/*',
    'https://www.bbc.co.uk/*', 'https://www.reuters.com/*', 'https://www.theverge.com/*', 'https://techcrunch.com/*',
    'https://arstechnica.com/*', 'https://www.theguardian.com/*', 'https://apnews.com/*', 'https://www.bloomberg.com/*',
    'https://www.nytimes.com/*', 'https://medium.com/*', 'https://*.substack.com/*',
  ];
  assert.deepEqual(meta.match, expectedMatch);
  assert.deepEqual(meta.grant, ['GM_getValue', 'GM_setValue', 'GM_xmlhttpRequest', 'GM_registerMenuCommand']);
  assert.deepEqual(meta.connect, ['127.0.0.1', 'localhost']);
  assert.equal(meta.runAt, 'document-idle');
  assert.equal(meta.noframes, true);
  assert.equal(meta['inject-into'], 'content');
  assert.equal(CONFIG_STORAGE_KEY, 'bilingual-translate:config:v1');
});

test('validateEndpointUrl enforces http loopback / https remote and rejects userinfo and hash', () => {
  assert.equal(validateEndpointUrl('http://127.0.0.1:3425/v1/chat/completions', 'openai').ok, true);
  assert.equal(validateEndpointUrl('http://localhost:3425/v1/chat/completions', 'openai').ok, true);
  assert.equal(validateEndpointUrl('https://api.example.com/v1/chat/completions', 'openai').ok, true);
  assert.equal(validateEndpointUrl('https://host.example/translate', 'deeplx').ok, true);
  assert.equal(validateEndpointUrl('https://host.example/translate/{key}', 'deeplx').ok, true);

  for (const bad of [
    'http://api.example.com/v1/chat/completions',
    'http://192.168.1.10:8080/translate',
    'http://localhost.evil.com:3425/v1/chat/completions',
    'http://user:secretpass@127.0.0.1:3425/v1/chat/completions',
    'http://user@localhost:3425/v1/chat/completions',
    'https://user@example.com/v1/chat/completions',
    'http://127.0.0.1:3425/v1/chat/completions#frag',
    'https://host.example/translate#x',
    'javascript:alert(1)',
    'ftp://127.0.0.1/x',
    'data:text/plain,hi',
    '',
    'not-a-url',
  ]) {
    assert.equal(validateEndpointUrl(bad, 'openai').ok, false, `openai should reject: ${bad}`);
    assert.equal(validateEndpointUrl(bad, 'deeplx').ok, false, `deeplx should reject: ${bad}`);
  }
  assert.equal(validateEndpointUrl('https://host/{key}/v1', 'openai').ok, false, 'openai rejects {key} placeholder');

  const scope = getEndpointScope('https://Example.com:443/api/chat///');
  assert.ok(scope);
  assert.equal(scope!.origin, 'https://example.com');
  assert.equal(scope!.pathname, '/api/chat');

  assert.equal(isSafeExternalHttpUrl('https://example.com/a'), true);
  assert.equal(isSafeExternalHttpUrl('http://example.com/a'), true);
  assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalHttpUrl('data:text/html,x'), false);
});

test('DeepLX URL resolution covers Bearer, {key} placeholder and embedded-token URL modes', () => {
  const modeA = resolveDeeplxRequestUrl('https://host.example/translate', 'my-secret');
  assert.equal(modeA.useBearer, true);
  assert.equal(modeA.url, 'https://host.example/translate');

  const modeB = resolveDeeplxRequestUrl('https://host.example/translate/{key}', 'a b/c?d');
  assert.equal(modeB.useBearer, false);
  assert.ok(modeB.url.includes('a%20b%2Fc%3Fd'));
  assert.ok(!modeB.url.includes('a b/c?d'));

  const fullTokenUrl = 'https://host.example/free/translate/token123';
  const modeB2 = resolveDeeplxRequestUrl(fullTokenUrl, '');
  assert.equal(modeB2.useBearer, false);
  assert.equal(modeB2.url, fullTokenUrl);

  assert.throws(() => resolveDeeplxRequestUrl('https://host.example/{key}/translate', ''));
});

test('upsertProfile enforces endpoint-change key clearing and preserve/clear rules', () => {
  const base = sanitizeConfig({
    configVersion: 1,
    activeProfileId: 'magpie-default',
    profiles: [
      { id: 'magpie-default', type: 'openai', name: 'M', endpoint: 'http://127.0.0.1:3425/v1/chat/completions', model: 'm1', apiKey: 'old-secret-key', stream: true, systemPrompt: DEFAULT_SYSTEM_PROMPT },
      { id: 'p2', type: 'openai', name: 'N', endpoint: 'https://api.example.com/v1/chat/completions', model: 'm2', apiKey: 'second-key', stream: true, systemPrompt: DEFAULT_SYSTEM_PROMPT },
    ],
  });

  const draftFor = (id: string, overrides: Record<string, unknown> = {}) => {
    const p = base.profiles.find((x) => x.id === id)!;
    return { name: p.name, type: p.type, endpoint: p.endpoint, model: p.model, apiKey: '', stream: p.stream, systemPrompt: p.systemPrompt, ...overrides };
  };

  // Unchanged endpoint/type: blank keeps key.
  const kept = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default'), apiKey: '' });
  assert.equal(kept.profile.apiKey, 'old-secret-key');

  // Explicit clear button.
  const cleared = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default'), clearApiKey: true });
  assert.equal(cleared.profile.apiKey, '');

  // Path change -> clears old key when no new key given.
  const pathChanged = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default', { endpoint: 'http://127.0.0.1:3425/v1/responses' }) });
  assert.equal(pathChanged.profile.apiKey, '');

  // Origin/port change -> clears old key.
  const originChanged = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default', { endpoint: 'http://localhost:3425/v1/chat/completions' }) });
  assert.equal(originChanged.profile.apiKey, '');

  // Trailing slash difference is normalized away (same origin + normalized pathname) -> keeps key.
  const slashOnly = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default', { endpoint: 'http://127.0.0.1:3425/v1/chat/completions/' }) });
  assert.equal(slashOnly.profile.apiKey, 'old-secret-key');

  // Type change -> clears old key.
  const typeChanged = upsertProfile(base, { id: 'p2', ...draftFor('p2', { type: 'deeplx', endpoint: 'https://api.example.com/v1/chat/completions', stream: false }) });
  assert.equal(typeChanged.profile.apiKey, '');

  // Changed endpoint WITH new key in same draft -> uses new key.
  const withNewKey = upsertProfile(base, { id: 'magpie-default', ...draftFor('magpie-default', { endpoint: 'https://api.example.com/v1/chat/completions', apiKey: 'brand-new' }) });
  assert.equal(withNewKey.profile.apiKey, 'brand-new');

  // Deletion guard and active profile switch.
  assert.equal(deleteProfile(sanitizeConfig({ profiles: [base.profiles[0]] }), 'magpie-default').profiles.length, 1);
  const switched = setActiveProfile(base, 'p2');
  assert.equal(switched.activeProfileId, 'p2');
});

test('sanitizeConfig normalizes storage shape, configVersion and active profile', () => {
  const clean = sanitizeConfig({ configVersion: 99, activeProfileId: 'missing', profiles: [{ id: 'x', type: 'openai', endpoint: 'http://127.0.0.1:1/', model: 'abc' }] });
  assert.equal(clean.configVersion, 1);
  assert.equal(clean.profiles.length, 1);
  assert.equal(clean.activeProfileId, 'x');
  assert.equal(clean.profiles[0]!.systemPrompt, DEFAULT_SYSTEM_PROMPT);
  assert.equal(sanitizeConfig('corrupt').profiles.length, 2);
  assert.equal(DEFAULT_CONFIG.profiles[0]!.model, 'group/eq-kimi-flash');
  assert.equal(DEFAULT_CONFIG.profiles[1]!.id, 'deeplx-custom');
  assert.equal(DEFAULT_CONFIG.profiles[1]!.stream, false);
});

test('detectDirection handles English, Chinese and mixed text; reverseDirection flips', () => {
  assert.equal(detectDirection('Hello world, this is a news article.'), 'en->zh');
  assert.equal(detectDirection('这是一篇关于人工智能的中文文章'), 'zh->en');
  assert.equal(detectDirection('这个 API 的使用方法是什么？'), 'zh->en');
  assert.equal(detectDirection(''), 'en->zh');
  assert.equal(detectDirection('12345 !@#'), 'en->zh');
  assert.equal(reverseDirection('en->zh'), 'zh->en');
  assert.equal(reverseDirection('zh->en'), 'en->zh');
  assert.equal(isValidSelectionText('a'), false);
  assert.equal(isValidSelectionText('hello'), true);
});

test('cache keys never contain apiKey or endpoint query secrets', () => {
  const key = buildCacheKey({
    profileId: 'p1', type: 'openai', endpoint: 'https://host.example/v1?token=topsecretquery', model: 'm',
    systemPrompt: 'prompt', sourceLang: 'EN', targetLang: 'ZH', text: '  hello   world ',
  });
  assert.ok(!key.includes('topsecretquery'));
  assert.ok(!key.includes('topsecret'));
  assert.ok(key.endsWith('hello world'));
  assert.ok(safeEndpointFingerprint('https://host.example/v1?token=topsecretquery').includes('https://host.example'));
  assert.ok(!safeEndpointFingerprint('https://host.example/v1?token=topsecretquery').includes('topsecretquery'));
});

test('TranslationCache LRU eviction (default 500) and in-flight request deduplication', async () => {
  const lru = new TranslationCache(3);
  lru.set('a', 'A');
  lru.set('b', 'B');
  lru.set('c', 'C');
  assert.equal(lru.get('a'), 'A'); // refresh 'a'
  lru.set('d', 'D'); // evicts 'b'
  assert.equal(lru.has('b'), false);
  assert.equal(lru.get('a'), 'A');
  assert.equal(lru.get('c'), 'C');
  assert.equal(lru.get('d'), 'D');
  assert.equal(lru.size, 3);

  const defaultCache = new TranslationCache();
  for (let i = 0; i < 510; i++) defaultCache.set(`k${i}`, `v${i}`);
  assert.equal(defaultCache.size, 500);
  assert.equal(defaultCache.has('k9'), false);
  assert.equal(defaultCache.get('k509'), 'v509');

  const dedup = new TranslationCache(10);
  let calls = 0;
  let release!: (v: string) => void;
  const gate = new Promise<string>((r) => { release = r; });
  const loader = () => {
    calls++;
    return gate;
  };
  const p1 = dedup.getOrFetch('same', loader);
  const p2 = dedup.getOrFetch('same', loader);
  assert.equal(dedup.inflightSize, 1);
  assert.equal(calls, 1);
  release('translated');
  assert.equal(await p1, 'translated');
  assert.equal(await p2, 'translated');
  assert.equal(dedup.inflightSize, 0);
  assert.equal(await dedup.getOrFetch('same', loader), 'translated');
  assert.equal(calls, 1);

  let failCalls = 0;
  await assert.rejects(dedup.getOrFetch('fail', () => { failCalls++; return Promise.reject(new Error('net')); }));
  await assert.rejects(dedup.getOrFetch('fail', () => { failCalls++; return Promise.reject(new Error('net')); }));
  assert.equal(failCalls, 2, 'failed in-flight promise must not stick in dedup map');
});

test('SseParser handles chunk splits, CRLF splits, multi-line data, [DONE] and flush tail', () => {
  const parser = new SseParser();
  const out: string[] = [];
  const chunks = [
    ': keep-alive\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"你"}}]}\r',
    '\n\r\n',
    'data: {"choices":[{"delta":\n',
    'data: {"content":"好"}}]}\n\n',
    'data: [DO',
    'NE]\n\n',
    'data: {"choices":[{"delta":{"content":"不应输出"}}]}\n\n',
  ];
  for (const c of chunks) out.push(...parser.feed(c));
  out.push(...parser.flush());
  assert.deepEqual(out, ['你', '好']);
  assert.equal(parser.isDone, true);

  // No trailing blank line: flush() dispatches buffered event & data line.
  const p2 = new SseParser();
  assert.deepEqual(p2.feed('data: {"choices":[{"delta":{"content":"尾部"}}]}'), []);
  assert.deepEqual(p2.flush(), ['尾部']);
  assert.deepEqual(p2.feed('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'), ['x']);
});

test('OpenAI streaming task consumes onprogress increments and onload tail safely', async () => {
  const captured: any[] = [];
  const partials: string[] = [];
  const task = createOpenAIStreamTask({
    profile: baseOpenAIProfile({ apiKey: 'sk-local' }) as any,
    text: 'hello', sourceLang: 'EN', targetLang: 'ZH',
    onPartial: (t) => partials.push(t),
    requestFn: (details) => {
      captured.push(details);
      let aborted = false;
      const chunk1 = 'data: {"choices":[{"delta":{"content":"你"}}]}\n\n';
      const chunk2 = chunk1 + 'data: {"choices":[{"delta":{"content":"好"}}]}\n\n';
      setTimeout(() => {
        if (aborted) return;
        details.onprogress?.({ status: 200, responseText: chunk1 });
        details.onprogress?.({ status: 200, responseText: chunk2 });
      }, 0);
      setTimeout(() => {
        if (aborted) return;
        details.onload?.({
          status: 200,
          responseText: chunk2 + 'data: {"choices":[{"delta":{"content":"！"}}]}\n\ndata: [DONE]\n\n',
        });
      }, 5);
      return { abort: () => { aborted = true; } };
    },
  });
  const result = await task.promise;
  assert.equal(result, '你好！');
  assert.deepEqual(partials, ['你', '你好', '你好！']);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].responseType, 'text');
  assert.equal(captured[0].anonymous, true);
  assert.equal(captured[0].headers.Authorization, 'Bearer sk-local');
  assert.equal(JSON.parse(captured[0].data).stream, true);
});

test('OpenAI stream fallback rules: unsupported -> non-stream once; 429, partial output and cancel never resend', async () => {
  // Case 1: HTTP 400 on stream -> exactly one non-stream fallback succeeds.
  let count = 0;
  const task1 = createOpenAIStreamTask({
    profile: baseOpenAIProfile() as any, text: 'hi', sourceLang: 'EN', targetLang: 'ZH',
    requestFn: (details) => {
      count++;
      const isStream = JSON.parse(String(details.data)).stream === true;
      queueMicrotask(() => {
        if (isStream) details.onerror?.({ status: 400 });
        else details.onload?.({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: '非流式译文' } }] }) });
      });
      return { abort: () => undefined };
    },
  });
  assert.equal(await task1.promise, '非流式译文');
  assert.equal(count, 2);

  // Also 400 onload path works.
  let count400 = 0;
  const task1b = createOpenAIStreamTask({
    profile: baseOpenAIProfile() as any, text: 'hi', sourceLang: 'EN', targetLang: 'ZH',
    requestFn: (details) => {
      count400++;
      const isStream = JSON.parse(String(details.data)).stream === true;
      queueMicrotask(() => {
        if (isStream) details.onload?.({ status: 406, responseText: '{}' });
        else details.onload?.({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: '降级成功' } }] }) });
      });
      return { abort: () => undefined };
    },
  });
  assert.equal(await task1b.promise, '降级成功');
  assert.equal(count400, 2);

  // Case 2: HTTP 429 must never fallback.
  let count429 = 0;
  const task429 = createOpenAIStreamTask({
    profile: baseOpenAIProfile() as any, text: 'hi', sourceLang: 'EN', targetLang: 'ZH',
    requestFn: (details) => {
      count429++;
      queueMicrotask(() => details.onload?.({ status: 429, responseText: '{"error":{"message":"rate limit"}}' }));
      return { abort: () => undefined };
    },
  });
  await assert.rejects(task429.promise, /429/);
  assert.equal(count429, 1);

  // Case 3: partial output then error must never fallback.
  let countPartial = 0;
  const taskPartial = createOpenAIStreamTask({
    profile: baseOpenAIProfile() as any, text: 'hi', sourceLang: 'EN', targetLang: 'ZH',
    requestFn: (details) => {
      countPartial++;
      queueMicrotask(() => {
        details.onprogress?.({ status: 200, responseText: 'data: {"choices":[{"delta":{"content":"半句"}}]}\n\n' });
        setTimeout(() => details.onerror?.({ status: 0 }), 1);
      });
      return { abort: () => undefined };
    },
  });
  await assert.rejects(taskPartial.promise, /网络请求失败/);
  assert.equal(countPartial, 1);

  // Case 4: cancel aborts underlying handle and rejects with AbortError without resending.
  let abortCalled = false;
  let countCancel = 0;
  const taskCancel = createOpenAIStreamTask({
    profile: baseOpenAIProfile() as any, text: 'hi', sourceLang: 'EN', targetLang: 'ZH',
    requestFn: () => {
      countCancel++;
      return { abort: () => { abortCalled = true; } };
    },
  });
  taskCancel.abort();
  await assert.rejects(taskCancel.promise, (err) => isAbortError(err));
  assert.equal(abortCalled, true);
  assert.equal(countCancel, 1);
});

test('OpenAI non-stream parser and batch JSON / numbered parsing with completeness checks', () => {
  assert.equal(parseOpenAiCompletionText(JSON.stringify({ choices: [{ message: { content: ' 译文 ' } }] })), '译文');
  assert.throws(() => parseOpenAiCompletionText('not json'));

  const ids = ['1', '2'];
  assert.deepEqual([...parseBatchTranslations('{"1":"你好","2":"世界"}', ids)!], [['1', '你好'], ['2', '世界']]);
  assert.deepEqual([...parseBatchTranslations('```json\n{"1":"你好","2":"世界"}\n```', ids)!].map((e) => e[1]), ['你好', '世界']);
  assert.deepEqual([...parseBatchTranslations('1. 你好\n2、世界', ids)!].map((e) => e[1]), ['你好', '世界']);
  assert.equal(parseBatchTranslations('{"1":"你好"}', ids), null);
  assert.equal(parseBatchTranslations('{"1":"你好","2":""}', ids), null);
  assert.equal(parseBatchTranslations('garbage', ids), null);
});

test('translateBatchWithFallback falls back per segment on batch parse failure, but never on 429 or abort', async () => {
  const items = [{ id: '1', text: 'one' }, { id: '2', text: 'two' }];
  let batchCalls = 0;
  const singleTexts: string[] = [];
  const okMap = await translateBatchWithFallback({
    profile: baseOpenAIProfile() as any,
    items,
    sourceLang: 'EN',
    targetLang: 'ZH',
    requestFn: (details) => {
      const body = JSON.parse(String(details.data));
      if (Array.isArray(body.messages) && /批量翻译任务/.test(body.messages[0].content)) {
        batchCalls++;
        queueMicrotask(() => details.onload?.({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: 'invalid incomplete' } }] }) }));
      } else {
        const userText = body.messages[1].content as string;
        singleTexts.push(userText);
        queueMicrotask(() => details.onload?.({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: `译:${userText}` } }] }) }));
      }
      return { abort: () => undefined };
    },
  });
  assert.equal(batchCalls, 1);
  assert.equal(singleTexts.length, 2);
  assert.equal(okMap.get('1'), '译:one');
  assert.equal(okMap.get('2'), '译:two');

  let calls429 = 0;
  await assert.rejects(
    translateBatchWithFallback({
      profile: baseOpenAIProfile() as any,
      items,
      sourceLang: 'EN',
      targetLang: 'ZH',
      requestFn: (details) => {
        calls429++;
        queueMicrotask(() => details.onload?.({ status: 429, responseText: '{}' }));
        return { abort: () => undefined };
      },
    }),
    /429/,
  );
  assert.equal(calls429, 1, '429 batch must not trigger per-segment storm');
});

test('packIntoBatches enforces ≤8 segments and ≤3000 chars per batch', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ id: String(i), text: `x`.repeat(i % 5 === 0 ? 600 : 400) }));
  const batches = packIntoBatches(items, 8, 3000);
  assert.ok(batches.length > 1);
  let flatCount = 0;
  for (const b of batches) {
    assert.ok(b.length >= 1 && b.length <= 8);
    assert.ok(b.reduce((s, x) => s + x.text.length, 0) <= 3000 || b.length === 1);
    flatCount += b.length;
  }
  assert.equal(flatCount, items.length);
});

test('DeepLX request builder and response parser handle both auth modes and Retry-After cap', async () => {
  const bearerProf = baseOpenAIProfile({ type: 'deeplx', endpoint: 'https://dlx.example/translate', apiKey: 'k123', model: '' });
  const reqA = buildDeepLXRequest(bearerProf, 'Hello', 'en', 'zh');
  assert.equal(reqA.headers.Authorization, 'Bearer k123');
  assert.equal(reqA.url, 'https://dlx.example/translate');
  assert.deepEqual(reqA.body, { text: 'Hello', source_lang: 'EN', target_lang: 'ZH' });

  const placeholderProf = baseOpenAIProfile({ type: 'deeplx', endpoint: 'https://dlx.example/{key}/translate', apiKey: 'k123' });
  const reqB = buildDeepLXRequest(placeholderProf, 'Hello', 'auto', 'zh');
  assert.equal(reqB.headers.Authorization, undefined);
  assert.equal(reqB.url, 'https://dlx.example/k123/translate');
  assert.equal(reqB.body.source_lang, 'AUTO');

  assert.equal(parseDeepLXResponseText('{"code":200,"data":"你好"}'), '你好');
  assert.throws(() => parseDeepLXResponseText('{"code":500,"data":"err"}'));
  assert.throws(() => parseDeepLXResponseText('{"data":123}'));
  assert.equal(computeRetryAfterMs('60', 0, 15000), 15000);
  assert.equal(computeRetryAfterMs('2', 0, 15000), 2000);

  // 429 then success with injected sleep & captured headers.
  const delays: number[] = [];
  let attempts = 0;
  const seenHeaders: Array<Record<string, string>> = [];
  const translated = await translateSingleNonStream({
    profile: bearerProf,
    text: 'Hello',
    sourceLang: 'AUTO',
    targetLang: 'ZH',
    sleep: async (ms) => { delays.push(ms); },
    requestFn: (details) => {
      attempts++;
      seenHeaders.push(details.headers ?? {});
      if (attempts === 1) {
        queueMicrotask(() => details.onload?.({ status: 429, responseText: '{}', responseHeaders: 'Content-Type: application/json\r\nRetry-After: 3\r\n' }));
      } else {
        queueMicrotask(() => details.onload?.({ status: 200, responseText: '{"code":200,"data":"你好世界"}' }));
      }
      return { abort: () => undefined };
    },
  });
  assert.equal(translated, '你好世界');
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [3000]);
  assert.equal(seenHeaders[1]!.Authorization, 'Bearer k123');
});

interface MockEl {
  tagName: string;
  parentElement: MockEl | null;
  children: MockEl[];
  textContent?: string;
  hidden?: boolean;
  isContentEditable?: boolean;
  attrs: Record<string, string>;
  nodeType?: number;
  childNodes?: any[];
  getAttribute: (name: string) => string | null;
  classList: { contains: (token: string) => boolean };
}

function makeEl(tagName: string, opts: Partial<MockEl> = {}): MockEl {
  const attrs = opts.attrs ?? {};
  const cls = new Set((attrs.class ?? '').split(/\s+/).filter(Boolean));
  return {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    children: [],
    attrs,
    nodeType: 1,
    getAttribute: (name) => (name in attrs ? attrs[name]! : null),
    classList: { contains: (token) => cls.has(token) },
    ...opts,
  };
}

function append(parent: MockEl, child: MockEl): MockEl {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

test('DOM filtering skips forbidden subtrees, translate=no, notranslate, editable and hidden nodes', () => {
  const main = makeEl('main');
  const p = append(main, makeEl('p'));
  assert.equal(shouldSkipElement(p as any), false);
  assert.equal(isBlockCandidateElement(p as any), true);

  for (const badTag of ['script', 'style', 'noscript', 'pre', 'code', 'kbd', 'samp', 'svg', 'math', 'canvas', 'iframe', 'form', 'input', 'textarea', 'select', 'button', 'nav', 'header', 'footer']) {
    const wrap = makeEl(badTag);
    const innerP = append(wrap, makeEl('p'));
    assert.equal(shouldSkipElement(innerP as any), true, `tag ${badTag} must be skipped`);
  }

  for (const el of [
    makeEl('p', { attrs: { translate: 'no' } }),
    makeEl('p', { attrs: { class: 'foo notranslate bar' } }),
    makeEl('p', { attrs: { contenteditable: 'true' } }),
    makeEl('p', { hidden: true }),
    makeEl('p', { attrs: { 'aria-hidden': 'true' } }),
    makeEl('p', { attrs: { style: 'color:red; display: none;' } }),
  ]) {
    assert.equal(shouldSkipElement(el as any), true, `must skip ${JSON.stringify(el.attrs)}`);
  }

  const uiHost = makeEl('div', { attrs: { 'data-bt-ui': 'ball' } });
  assert.equal(shouldSkipElement(append(uiHost, makeEl('p')) as any), true);
  const trBlock = makeEl('div', { attrs: { 'data-bt-translation': '1' } });
  assert.equal(shouldSkipElement(trBlock as any), true);

  assert.equal(isEditableTarget(makeEl('input') as any), true);
  assert.equal(isEditableTarget(append(makeEl('div', { isContentEditable: true }), makeEl('span')) as any), true);
  assert.equal(isEditableTarget(p as any), false);

  const tweet = makeEl('div', { attrs: { 'data-testid': 'tweetText' } });
  assert.equal(isBlockCandidateElement(tweet as any), true);
  assert.equal(isTranslatableBlockText('123'), false);
  assert.equal(isTranslatableBlockText('Hello world'), true);
});

test('readOriginalText excludes injected translation child nodes (e.g. inside li)', () => {
  const li = makeEl('li');
  li.childNodes = [
    { nodeType: 3, textContent: 'Hello ' },
    (() => {
      const span = makeEl('span');
      span.childNodes = [{ nodeType: 3, textContent: 'world' }];
      return span;
    })(),
    (() => {
      const tr = makeEl('div', { attrs: { 'data-bt-translation': '1' } });
      tr.childNodes = [{ nodeType: 3, textContent: '你好世界' }];
      return tr;
    })(),
  ];
  assert.equal(readOriginalText(li), 'Hello world');
});

test('all production source files use closed shadow DOM, textContent-only and zero HTML/eval/storage/console leaks', () => {
  const srcDir = fileURLToPath(new URL('..', import.meta.url));
  const files = readdirSync(srcDir).filter((f) => f.endsWith('.ts') || f.endsWith('.d.ts'));
  assert.ok(files.includes('ui.ts') && files.includes('index.ts'));
  const forbidden = [
    'inner' + 'HTML',
    'outer' + 'HTML',
    'insertAdjacent' + 'HTML',
    'document.' + 'write',
    'eval' + '(',
    'local' + 'Storage',
    'session' + 'Storage',
    'console' + '.',
  ];
  for (const file of files) {
    const content = readFileSync(path.join(srcDir, file), 'utf8');
    for (const token of forbidden) {
      assert.equal(content.includes(token), false, `${file} must not contain ${token}`);
    }
  }
  const uiSource = readFileSync(path.join(srcDir, 'ui.ts'), 'utf8');
  assert.ok(uiSource.includes("attachShadow({ mode: 'closed' })"), 'UI must mount under closed shadow root');
});
