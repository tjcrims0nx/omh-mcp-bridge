import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {built,render,validate} from '../connectors/public-app-directory/build.mjs';
const dir=new URL('../connectors/public-app-directory/',import.meta.url), file=n=>fs.readFileSync(new URL(n,dir),'utf8');
const cat=JSON.parse(file('catalog.json')), ids='github circleci vercel linear atlassian figma google-drive notion snowflake slack microsoft-teams gmail microsoft-outlook-email google-calendar microsoft-outlook-calendar'.split(' ');
test('exact developer roster, statuses, unique sources and deterministic artifact',()=>{
  validate(cat); assert.equal(file('index.html'),built()); assert.deepEqual(cat.entries.map(r=>r.id).sort(),[...ids].sort());
  assert.deepEqual(cat.entries.filter(r=>r.guide).map(r=>r.id).sort(),['github','google-drive','notion']);
  assert.equal(cat.entries.filter(r=>r.bridgeStatus==='reference-only').length,12); assert.equal(new Set(cat.entries.map(r=>r.listing)).size,15);
  for(const x of cat.entries.filter(r=>r.guide))assert.ok(fs.existsSync(new URL(x.guide,dir)));
  assert.equal(cat.entries.find(x=>x.id==='circleci').listing,'https://circleci.com/docs/api/v2/');
});
test('unreviewed services, status promotion, custom routes and scripts cannot enter roster',()=>{
  for(const diff of [{id:'booking-com',listing:cat.catalogSource+'booking-com/'},{id:'../who'},{listing:'https://example.org/login'},{bridgeStatus:'connected'},{guide:'javascript:alert(1)'},{command:'connect'},{section:'Travel'},{mark:'<>'}]){
    const c=structuredClone(cat); Object.assign(c.entries[0],diff); assert.throws(()=>validate(c));
  }
  for(const mutate of [c=>c.entries.splice(0,1),c=>c.entries[0]=c.entries[1],c=>c.entries[1].name=c.entries[0].name,c=>c.entries[1].listing='https://circleci.com/docs/api/v2/?token=bad',c=>c.accessGuide='https://wrong.invalid/']){
    const c=structuredClone(cat);mutate(c);assert.throws(()=>validate(c));
  }
});
test('HTML escapes metadata; exact CSP permits no external runtime request, asset or form',()=>{
  const c=structuredClone(cat); c.entries[0].description='<img src=x onerror="run()">'; const html=render(c);
  assert.ok(html.includes('&lt;img src=x onerror=&quot;run()&quot;&gt;'));assert.doesNotMatch(html,/<(?:iframe|link|form|img)\b|<script[^>]+src=/i);assert.match(html,/connect-src 'none'/);
  for (const k of ['style','script']){const body=html.split('<'+k+'>')[1].split('</'+k+'>')[0];assert.ok(html.includes(k+"-src 'sha256-"+createHash('sha256').update(body).digest('base64')+"'"));}
});
test('directory distinguishes previews, documentation, skills and general AI setup',()=>{
  const html=built(); assert.equal((html.match(/Local preview · setup required/g)||[]).length,3);
  assert.equal((html.match(/Reference only · no OpenMind connector/g)||[]).length,12);
  assert.ok(html.includes('AI connection guides')); assert.ok(html.includes('../../skills/index.html')); assert.ok(html.includes('../chatgpt/index.html'));
  assert.doesNotMatch(html,/Booking\.com|Tripadvisor|Instacart|DoorDash|Zillow|AllTrails|Spotify|Expedia|Shop now|type="password"|>Connect<|>Installed</i);
});
test('snapshot links for operators remain local; references stay tied to one explicit destination',()=>{
  for (const r of cat.entries) { const c=structuredClone(cat); c.entries.find(x=>x.id===r.id).listing=r.listing+'?foreign=1'; assert.throws(()=>validate(c)); }
  for(const r of cat.entries.filter(r=>!r.guide)) {const c=structuredClone(cat); const row=c.entries.find(x=>x.id===r.id); row.guide='../github/README.md';row.bridgeStatus='operator-preview'; assert.throws(()=>validate(c));}
});
