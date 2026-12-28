import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { built, render, validate } from '../connectors/public-app-directory/build.mjs';
const dir = new URL('../connectors/public-app-directory/',import.meta.url);
const file = name => fs.readFileSync(new URL(name,dir),'utf8');
const cat = JSON.parse(file('catalog.json'));
test('snapshot equals committed HTML, with strict public-only input and metadata',()=>{
  validate(cat); assert.equal(file('index.html'),built()); assert.equal(cat.entries.length,38);
  assert.deepEqual(cat.entries.filter(x=>x.bridgeStatus==='operator-preview').map(x=>x.id).sort(),['github','google-drive','notion']);
  for(const x of cat.entries.filter(x=>x.guide)) assert.ok(fs.existsSync(new URL(x.guide,dir)));
  assert.equal(cat.entries.find(x=>x.id==='notion').publisher,'Notion');
  assert.equal(cat.entries.find(x=>x.id==='google-drive').publisher,'OpenAI');
});
test('invalid records or URLs cannot promote a listing to an account or inject a command',()=>{
  for(const diff of [{id:'../who'}, {listing:'https://example.org/login'}, {bridgeStatus:'connected'}, {guide:'javascript:alert(1)'}, {command:'connect'}]){
    const c=structuredClone(cat); Object.assign(c.entries[0],diff); assert.throws(()=>validate(c));
  }
  const c=structuredClone(cat); c.entries.push(c.entries[0]);assert.throws(()=>validate(c));
});
test('HTML context escapes metadata and contains no source, form, or runtime network permission',()=>{
  const c=structuredClone(cat); c.entries[0].topics='<img src=x onerror="run()">'; const html=render(c);
  assert.ok(html.includes('&lt;img src=x onerror=&quot;run()&quot;&gt;'));assert.ok(!html.includes('<img'));
  assert.doesNotMatch(html,/<(?:iframe|link|form)\b|<script[^>]+src=/i);assert.match(html,/connect-src 'none'/);
  for(const [tag,kind] of [['script','script'],['style','style']]){
    const source=html.match(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>'))[1];
    const hash=createHash('sha256').update(source).digest('base64');assert.ok(html.includes(kind+"-src 'sha256-"+hash+"'"));
  }
});

test('expanded inventory is deduplicated and new references never acquire guides',()=>{
  const newIds = 'dropbox monday-com atlassian linear airtable google-contacts adobe-express adobe-acrobat adobe spotify vercel stripe salesforce highlevel fireflies booking-com expedia tripadvisor doordash instacart target zillow alltrails'.split(' ');
  const byId = new Map(cat.entries.map(row=>[row.id,row]));
  assert.equal(new Set(cat.entries.map(x=>x.listing)).size,38);
  assert.equal(new Set(cat.entries.map(x=>x.name.toLowerCase())).size,38);
  assert.equal(cat.entries.filter(x=>x.bridgeStatus==='reference-only').length,35);
  for(const id of newIds) {
    assert.equal(byId.get(id)?.bridgeStatus,'reference-only',id);
    assert.equal(byId.get(id)?.guide,undefined,id);
  }
  assert.match(byId.get('adobe').topics,/photoshop/i);
  assert.match(byId.get('highlevel').topics,/leadconnector/i);
  assert.match(byId.get('atlassian').topics,/rovo/i);
  assert.equal(byId.get('tripadvisor').publisher,'App developer');
  assert.equal(byId.get('target').publisher,'App developer');
});
test('alternate ChatGPT listings are bound to their own exact source, not just a domain',()=>{
  const ids = cat.entries.filter(r=>r.listing.startsWith('https://chatgpt.com/plugins/')).map(r=>r.id);
  assert.deepEqual(ids.sort(), ['alltrails','booking-com','doordash','expedia','instacart','spotify','target','tripadvisor']);
  for(const url of [cat.entries.find(r=>r.id==='booking-com').listing,'https://chatgpt.com/plugins/unrelated','https://chatgpt.com/plugins/expedia?track=1','https://chatgpt.com/plugins/expedia#fragment','https://chatgpt.com.evil.invalid/plugins/expedia','https://openai.com/business/plugins/expedia/']) {
    const c=structuredClone(cat);
    c.entries.find(r=>r.id==='expedia').listing=url;
    assert.throws(()=>validate(c));
  }
});
