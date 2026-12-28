import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const file = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('ChatGPT host guide is separate from operator account connectors and preserves Notion', async () => {
  const index = await file('../connectors/index.html');
  const accountSection = index.match(/<section\b[^>]*aria-label="Available account connectors"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(accountSection);
  assert.match(accountSection, /node scripts\/notion-operator\.mjs/);
  assert.doesNotMatch(accountSection, /chatgpt\/index\.html/i);
  assert.match(index, /href="chatgpt\/index\.html"/);
});

test('ChatGPT guide is offline, labelled not configured, and only links to approved destinations', async () => {
  const html = await file('../connectors/chatgpt/index.html');
  assert.match(html, /Not configured\./);
  assert.match(html, /ChatGPT is the client/);
  assert.match(html, /Identity and optional plan-backed model access are separate permissions/);
  assert.match(html, /Neither permission gives it access to prior chats/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:script|iframe|img|form|input|button|embed|object|link)\b|\son\w+\s*=|http-equiv="refresh"/i);
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, [
    '../index.html',
    'https://developers.openai.com/plugins/deploy/connect-chatgpt',
    'https://developers.openai.com/plugins/build/auth',
    'https://developers.openai.com/siwc/token-sharing-open-source',
    'https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data',
    'https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform',
  ]);
});
