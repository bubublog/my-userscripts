import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error -- node --test requires explicit .ts extensions (allowImportingTsExtensions not enabled)
import { toSafeHttpUrl } from './index.ts';

test('accepts valid http and https URLs and trims surrounding whitespace', () => {
  assert.equal(toSafeHttpUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(toSafeHttpUrl('http://example.com/path'), 'http://example.com/path');
  assert.equal(toSafeHttpUrl('  https://example.com/pad  '), 'https://example.com/pad');
});

test('resolves relative URLs only when a valid base is provided', () => {
  assert.equal(toSafeHttpUrl('/watch?v=1', 'https://example.com/'), 'https://example.com/watch?v=1');
  assert.equal(toSafeHttpUrl('../img.png', 'https://cdn.example.com/a/b/'), 'https://cdn.example.com/a/img.png');
  assert.equal(toSafeHttpUrl('/relative/path'), null);
  assert.equal(toSafeHttpUrl('https://example.com/x', 'not-a-url'), null);
});

test('rejects non-http(s) protocols and unsafe schemes', () => {
  assert.equal(toSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(toSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(toSafeHttpUrl('file:///C:/Windows/win.ini'), null);
  assert.equal(toSafeHttpUrl('javascript:alert(1)', 'https://example.com/'), null);
  assert.equal(toSafeHttpUrl('mailto:user@example.com'), null);
});

test('rejects empty strings and whitespace-only input', () => {
  assert.equal(toSafeHttpUrl(''), null);
  assert.equal(toSafeHttpUrl('   \r\n\t  '), null);
});

test('rejects ASCII control characters inside the URL', () => {
  assert.equal(toSafeHttpUrl('ht\rtps://example.com'), null);
  assert.equal(toSafeHttpUrl('https://example.com/a\nb'), null);
  assert.equal(toSafeHttpUrl('https://example.com/a\tb'), null);
  assert.equal(toSafeHttpUrl('java\0script:alert(1)'), null);
  assert.equal(toSafeHttpUrl('https://example.com/\u007f'), null);
  assert.equal(toSafeHttpUrl('https://\u0001example.com'), null);
});
