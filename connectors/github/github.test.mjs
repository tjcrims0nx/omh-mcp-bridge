import test from 'node:test';
import assert from 'node:assert/strict';
import {createGitHubConnector} from './github.mjs';
const origin='https://api.github.com', verify='https://github.com/login/device';
const oauth='https://github.com/login/oauth/access_token';
const pathI=origin+'/user/installations?per_page=100',pathR=origin+'/user/installations/8/repositories?per_page=100';
const fixture=()=>{
  let ms=0;const calls=[], scripts=new Map();
  const who={id:11,login:'octo'}, installation={id:8,app_id:42,account:{...who,type:'User'},repository_selection:'selected',suspended_at:null,permissions:{issues:'read',metadata:'read',pull_requests:'read'}};
  const repo={id:123,node_id:'R_fixtureId',owner:who,name:'example'};
  const challenge={verification_uri:verify,user_code:'TEST-1234',device_code:'a'.repeat(40),interval:5,expires_in:900};
  const grant={token_type:'bearer',scope:'',expires_in:28800,access_token:'ghu_fixtureOnly',refresh_token:'never-return-this-fixture'};
  const data={node:{id:repo.node_id,databaseId:123,nameWithOwner:'octo/example',owner:who,issues:{nodes:[{number:9,title:'a\nb'}]},pullRequests:{nodes:[{number:13,title:'fix'}]}}};
  const set=(u,r)=>scripts.set(u,r);
  set('https://github.com/login/device/code',challenge);set(oauth,grant);set(origin+'/user',who);set(pathI,{total_count:1,installations:[installation]});set(pathR,{total_count:1,repositories:[repo]});set(origin+'/graphql',{data});
  const c=createGitHubConnector({clientId:'Iv1.fakePublic12345',appId:42,now:()=>ms,fetchImpl:async (u,o)=>{
    calls.push({u,o}); assert.ok(scripts.has(u));assert.equal(o.redirect,'error'); assert.equal(o.credentials,'omit');
    const val=scripts.get(u);if(typeof val==='function')return await val(o);
    return Response.json(val);
  }});
  const inc=n=>ms+=n, start=async()=>{await c.begin();inc(5000);return c.poll()};
  return {c,set,calls,inc,start,who,installation,repo,challenge,grant,data};
};
test('device login discloses only user code and verifies grants before offering choices',async()=>{
  const f=fixture(),d=await f.c.begin();assert.deepEqual(d,{verificationURI:verify,userCode:'TEST-1234',waitMs:5000,expiresAt:900000});
  const early=await f.c.poll();assert.equal(early.state,'pending');assert.equal(f.calls.length,1);
  f.inc(5000);assert.deepEqual(await f.c.poll(),{state:'choose',repositories:[{id:123,name:'octo/example'}]});
  assert.equal(f.calls[0].o.headers.Authorization,undefined);assert.equal(f.calls[1].o.headers.Authorization,undefined);
  assert.equal(f.calls[1].o.body.get('grant_type'),'urn:ietf:params:oauth:grant-type:device_code');assert.equal(f.calls[1].o.body.get('device_code'),'a'.repeat(40));
  assert.equal(f.calls[0].o.body.get('scope'),null);assert.equal(f.calls.length,5);
});
test('one immutable selected repo, bounded fields, no write actions',async()=>{
  const f=fixture();await f.start();assert.throws(()=>f.c.selectRepository(456));await assert.rejects(f.c.summary(),/Select/);
  assert.deepEqual(f.c.selectRepository(123),{state:'selected',repository:'octo/example'});
  assert.deepEqual(await f.c.summary(),{repository:'octo/example',issues:[{number:9,title:'a b'}],pullRequests:[{number:13,title:'fix'}]});
  const g=f.calls.at(-1);assert.equal(g.u,origin+'/graphql');assert.equal(g.o.method,'POST');
  const {query,variables}=JSON.parse(g.o.body);assert.deepEqual(variables,{id:'R_fixtureId'});assert.doesNotMatch(query,/\b(mutation|body|files|contents|patch|comments|secrets)\b/i);
  assert.ok(f.calls.filter(c=>c.u.startsWith(origin)&&c.u!==g.u).every(c=>c.o.method==='GET'&&c.o.headers.Authorization==='Bearer ghu_fixtureOnly'));
});
for(const [key,change] of Object.entries({
  all:i=>({...i,repository_selection:'all'}),suspended:i=>({...i,suspended_at:'today'}),write:i=>({...i,permissions:{...i.permissions,issues:'write'}}),extra:i=>({...i,permissions:{...i.permissions,contents:'read'}}),
  wrongApp:i=>({...i,app_id:41}),wrongOwner:i=>({...i,account:{...i.account,id:99}}),organization:i=>({...i,account:{...i.account,type:'Organization'}})
})) test('rejects unsuitable installation '+key,async()=>{const f=fixture();f.set(pathI,{total_count:1,installations:[change(f.installation)]});await assert.rejects(f.start());assert.ok(!f.calls.some(c=>c.u===pathR));await assert.rejects(f.c.summary())});
test('selected installation is revalidated before every summary',async()=>{const f=fixture();await f.start();f.c.selectRepository(123);f.set(pathR,{total_count:0,repositories:[]});await assert.rejects(f.c.summary(),/selection changed/);assert.ok(!f.calls.some(x=>x.u===origin+'/graphql'))});
for(const [label,grant] of [['expired',{expires_in:0}],['scope',{scope:'repo'}],['token type',{token_type:'mac'}],['denied',{error:'access_denied'}],['unbounded',{expires_in:undefined}],['wrong credential',{access_token:'other_token'}]])test('rejects '+label,async()=>{const f=fixture();f.set(oauth,{...f.grant,...grant});await assert.rejects(f.start(),/refused/);assert.ok(!f.calls.some(c=>c.u.startsWith(origin)))});
test('rejects changed identity in provider summary',async()=>{const f=fixture();await f.start();f.c.selectRepository(123);f.set(origin+'/graphql',{data:{node:{...f.data.node,id:'R_other'}}});await assert.rejects(f.c.summary(),/unavailable/)});
test('refuses partial pages, unsafe repo names and other owners',async()=>{for(const bad of [{total_count:101,repositories:[]},{total_count:1,repositories:[{id:123,node_id:'R_123',name:'../../secrets',owner:{id:11,login:'octo'}}]},{total_count:1,repositories:[{id:123,node_id:'R_123',name:'dev',owner:{id:999,login:'else'}}]}]){const f=fixture();f.set(pathR,bad);await assert.rejects(f.start())}});
test('device expiry, server slow-down, and denial do not authorize a read',async()=>{const f=fixture();f.set(oauth,{error:'slow_down',interval:15});let v=await f.start();assert.equal(v.waitMs,15000);const count=f.calls.length;f.inc(14999);v=await f.c.poll();assert.equal(v.waitMs,1);assert.equal(f.calls.length,count);f.inc(900001);await assert.rejects(f.c.poll(),/expired/)});
test('rejects redirects, large or non-JSON responses and arbitrary sign-in locations',async()=>{for(const val of [()=>new Response(null,{status:302,headers:{location:'https://invalid.invalid/'}}),()=>new Response('x', {headers:{'Content-Type':'text/html'}}),()=>new Response(' '.repeat(18000),{headers:{'Content-Type':'application/json'}}),{verification_uri:'https://invalid.invalid'}]){const f=fixture();f.set('https://github.com/login/device/code',val);await assert.rejects(f.c.begin());assert.equal(f.calls.length,1)}});
test('transport details and token never reach errors',async()=>{const f=fixture();f.set(origin+'/user',()=>{throw Error('private-token')});await assert.rejects(f.start(),e=>e.message==='GitHub request failed or was cancelled')});
test('disconnect invalidates in-flight and future reads, even if fetch ignores abort',async()=>{const f=fixture();await f.start();f.c.selectRepository(123);let unblock,entered;const latch=new Promise(r=>entered=r);f.set(origin+'/graphql',()=>{entered();return new Promise(r=>unblock=r)});const p=f.c.summary();await latch;await assert.rejects(f.c.summary(),/in progress/);f.c.disconnect();unblock(Response.json({data:f.data}));await assert.rejects(p);await assert.rejects(f.c.summary());assert.throws(()=>f.c.selectRepository(123))});
test('expired account requires sign-in',async()=>{const f=fixture();await f.start();f.c.selectRepository(123);f.inc(28800000);await assert.rejects(f.c.summary(),/Sign in again/)});
