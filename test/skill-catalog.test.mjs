import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { skills, skillMarkdown } from '../src/skill-catalog.mjs';
import { bridgeCapabilities } from '../scripts/bridge-catalog.mjs';

test('generated offline directory and portable SKILL files are in sync', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build-skill-directory.mjs', import.meta.url)), '--check']);
});
test('stdio lists and reads exactly the bundled skills without a database, credentials, or new tools', async () => {
  const client = new Client({name:'omh-skills-test',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../evidence/server.mjs',import.meta.url))],env:{}});
  try {
    await client.connect(transport);
    const {resources} = await client.listResources();
    assert.deepEqual(resources.map(r=>r.uri).sort(),skills.map(s=>s.uri).sort());
    for (const s of skills) {
      const [{uri,mimeType,text}] = (await client.readResource({uri:s.uri})).contents;
      assert.equal(uri,s.uri); assert.equal(mimeType,'text/markdown');
      assert.equal(text,await readFile(new URL('../skills/'+s.slug+'/SKILL.md',import.meta.url),'utf8'));
      assert.equal(text,skillMarkdown(s));
    }
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(t=>t.name).sort(),['omjb_compare_runs','omjb_list_runs','omjb_pending_reviews','omjb_run_summary','omjb_status']);
    assert.deepEqual(tools.map(({name,description})=>({name,description})).sort((a,b)=>a.name.localeCompare(b.name)),
      bridgeCapabilities.map(({name,description})=>({name,description})).sort((a,b)=>a.name.localeCompare(b.name)));
    for (const uri of ['file:///etc/passwd','https://example.invalid/','omh-skill://catalog/other','omh-skill://catalog/bug-report?url=https://example.invalid','omh-skill://catalog/%2e%2e%2fsecret']) {
      await assert.rejects(client.readResource({uri}));
    }
  } finally { await client.close(); }
});
