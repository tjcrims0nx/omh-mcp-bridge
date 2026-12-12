import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHttpsTransport } from '../src/https-transport.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vectors = JSON.parse(readFileSync(join(root, 'test-vectors', 'tokens.json'), 'utf8'));

const GOOD_URL = 'https://example.com/mcp';
const GOOD_TOKEN = 'valid-token-123';

test('all valid tokens are accepted by createHttpsTransport', () => {
  for (const token of vectors.tokens.valid) {
    assert.doesNotThrow(
      () => createHttpsTransport({ endpoint: GOOD_URL, token }),
      `token should be valid: ${JSON.stringify(token)}`
    );
  }
});

test('all invalid tokens are rejected by createHttpsTransport', () => {
  for (const token of vectors.tokens.invalid) {
    assert.throws(
      () => createHttpsTransport({ endpoint: GOOD_URL, token }),
      `token should be invalid: ${JSON.stringify(token)}`
    );
  }
});

test('all valid URLs are accepted', () => {
  for (const url of vectors.urls.valid) {
    assert.doesNotThrow(
      () => createHttpsTransport({ endpoint: url, token: GOOD_TOKEN }),
      `url should be valid: ${url}`
    );
  }
});

test('all invalid URLs are rejected', () => {
  for (const url of vectors.urls.invalid) {
    assert.throws(
      () => createHttpsTransport({ endpoint: url, token: GOOD_TOKEN }),
      `url should be invalid: ${url}`
    );
  }
});
