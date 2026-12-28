import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const hub = new URL('connectors/index.html', root);
const text = (url) => readFile(url, 'utf8');

test('operator actions and public references are distinct, reachable local routes', async () => {
  const page = await text(hub);
  const accounts = page.match(/<section[^>]+aria-label="Available account connectors"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  const references = page.match(/<section[^>]+aria-label="Setup and directory references"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(accounts && references);
  for (const command of ['github-operator', 'notion-operator', 'google-drive/serve']) assert.ok(accounts.includes(command));
  for (const dest of ['chatgpt/index.html', 'public-app-directory/index.html']) {
    assert.ok(references.includes('href="'+dest+'"'));
    assert.ok(!accounts.includes(dest));
    await access(new URL(dest, hub));
  }
  assert.doesNotMatch(references, /node scripts\/|<form|<button|<input/i);
  assert.match(page, /node scripts\/openai-operator\.mjs/);
  assert.match(page, /No prompts, inference, or billing requests/);
  assert.match(page, /href="\.\.\/skills\/index\.html"/);
});

test('operator docs and readme link to all local entry points without substituting accounts', async () => {
  for (const [file,prefix] of [['README.md',''],['docs/connected-accounts.md','../']]) {
    const doc = new URL(file,root);
    const source = await text(doc);
    for (const route of ['connectors/public-app-directory/index.html','connectors/chatgpt/index.html','docs/connectors/openai-models.md']) {
      const link = route.startsWith('docs/') && prefix ? route.slice(5) : prefix+route;
      assert.ok(source.includes(']('+link+')'), link);
      await access(new URL(link,doc));
    }
  }
});
