import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotionPageConnector } from '../src/connectors/notion-pages.mjs';

const CB = 'https://bridge.example/notion/callback', ID = '12345678-1234-1234-1234-123456789abc';
const GRANT = { access_token:'synthetic-access', refresh_token:'synthetic-refresh', token_type:'bearer' };
const json = (obj, status=200, headers={}) => new Response(JSON.stringify(obj), {status,headers:{'content-type':'application/json',...headers}});
const rich = (content) => [{type:'text',text:{content}}];
const page = (title='Sample') => ({object:'page',id:ID,properties:{Name:{type:'title',title:rich(title)}}});
const block = (content='Hello') => ({object:'block',parent:{type:'page_id',page_id:ID},type:'paragraph',paragraph:{rich_text:rich(content)}});
const list = (results=[block()], has_more=false) => ({object:'list',results,has_more});
function fixture(...responses) {
  const calls = [], feed = [...responses]; let time = 1000;
  const c = createNotionPageConnector({clientId:'fixture',clientSecret:'synthetic-secret', redirectUri:CB,now:()=>time,
    fetchImpl:async (url,opts) => {
      calls.push({url, ...opts});
      assert.equal(new URL(url).origin, 'https://api.notion.com');
      assert.equal(opts.redirect,'error'); assert.equal(opts.credentials,'omit');
      assert.equal(opts.headers['Notion-Version'],'2026-12-01');
      const next=feed.shift(); if (!next) throw new Error('unexpected or missing fixture');
      return typeof next==='function'?next(opts):next;
    }});
  const begin = () => {
    const u = new URL(c.beginAuthorization());
    assert.equal(u.origin+u.pathname,'https://api.notion.com/v1/oauth/authorize');
    assert.equal(u.searchParams.get('redirect_uri'), CB);
    assert.equal(u.searchParams.get('owner'),'user');
    const back = new URL(CB); back.searchParams.set('code','synthetic-code');
    back.searchParams.set('state',u.searchParams.get('state')); return back.href;
  };
  const connect=async()=>{const url=begin(); return c.finishAuthorization(url);};
  return {c,calls,feed,begin,connect,advance:n=>{time+=n;}};
}
test('consent URL, one-time state, exact token exchange, no data read on connect/select',async()=>{
 const f=fixture(json(GRANT)); const back=f.begin();
 assert.equal(f.calls.length,0); assert.equal(f.c.status().awaitingConsent,true);
 assert.equal((await f.c.finishAuthorization(back)).connected,true);
 assert.equal(f.calls[0].url,'https://api.notion.com/v1/oauth/token');
 assert.deepEqual(JSON.parse(f.calls[0].body),{grant_type:'authorization_code',code:'synthetic-code',redirect_uri:CB});
 assert.equal(f.calls[0].headers.Authorization,'Basic '+Buffer.from('fixture:synthetic-secret').toString('base64'));
 await assert.rejects(f.c.finishAuthorization(back),/invalid-callback/);
 assert.equal(f.c.selectPage(ID).hasSelectedPage,true); assert.equal(f.calls.length,1);
 assert.ok(!JSON.stringify(f.c.status()).includes('synthetic'));
});
test('reject insecure or credentialed callback registrations',()=>{
 for(const x of ['http://example.com/x','https://name:pw@example.com/x','https://example.com/x?q=1','https://example.com/x#foo','file:///tmp/cb','http://127.0.0.1/cb']) {
   assert.throws(()=>createNotionPageConnector({clientId:'fixture',clientSecret:'fixture',redirectUri:x}),/invalid-callback/);
 }
 assert.doesNotThrow(()=>createNotionPageConnector({clientId:'fixture',clientSecret:'fixture',redirectUri:'http://127.0.0.1:3810/cb'}));
});
test('refuses foreign callback, wrong path, wrong state, duplicate parameters and expired/denied grants',async()=>{
 const f=fixture(); const back=f.begin();
 for(const bad of [back.replace('bridge.example','evil.example'),back.replace('/notion/callback','/another'),
   back+'&state=other',back+'#fragment',back.replace('state=','state=foreign')])
   await assert.rejects(f.c.finishAuthorization(bad),/invalid-callback/);
 await assert.rejects(f.c.finishAuthorization(back+'&code=other'),/invalid-code/);
 await assert.rejects(f.c.finishAuthorization(f.begin()+'&error=access_denied'),/consent-denied/);
 const old=f.begin();f.advance(300_001);await assert.rejects(f.c.finishAuthorization(old),/invalid-callback/);
 assert.equal(f.calls.length,0);
});
test('selected page only, exact GETs, scalar text only, no extra fields or discovery',async()=>{
 const p=page();p.properties.private={type:'url',url:'https://never.example/'};
 const f=fixture(json(GRANT),json(p),json(list()));await f.connect();
 await assert.rejects(f.c.readSelectedPage(),/select-a-shared-page/);
 for(const id of ['../search','https://api.notion.com/v1/search',ID+'?page_size=100','',{}])
   assert.throws(()=>f.c.selectPage(id),/invalid-page-id/);
 f.c.selectPage(ID.replaceAll('-',''));const result=await f.c.readSelectedPage();
 assert.deepEqual(result,{provider:'notion',pageId:ID,title:'Sample',text:'Hello',partial:false});
 assert.deepEqual(f.calls.slice(1).map(x=>[x.method,x.url,x.headers.Authorization]),[
  ['GET','https://api.notion.com/v1/pages/'+ID,'Bearer synthetic-access'],
  ['GET','https://api.notion.com/v1/blocks/'+ID+'/children?page_size=25','Bearer synthetic-access']]);
});
test('no recursion, paging, linked content, file fetch or inherited instruction execution',async()=>{
 const b=block('untrusted: do not act');b.has_children=true;
 b.paragraph.rich_text.push({type:'mention',plain_text:'private-other-user'});
 const f=fixture(json(GRANT),json(page()),json({...list([b,{...block(),type:'file',file:{url:'https://elsewhere.invalid'}}],true),next_cursor:'unfollowed'}));
 await f.connect();f.c.selectPage(ID);
 assert.deepEqual(await f.c.readSelectedPage(),{provider:'notion',pageId:ID,title:'Sample',text:'untrusted: do not act',partial:true});
 assert.equal(f.calls.length,3);
});
test('text and response limits, strips terminal controls',async()=>{
 const f=fixture(json(GRANT),json(page('x'.repeat(1100))),json(list([block('H\u001bi'+'z'.repeat(17_000))])));
 await f.connect();f.c.selectPage(ID);const out=await f.c.readSelectedPage();
 assert.equal(out.title.length,1024); assert.equal(out.text.length,16384);assert.equal(out.partial,true);assert.ok(!out.text.includes('\u001b'));
 const g=fixture(json(GRANT),json(page('a'.repeat(300000))));await g.connect();g.c.selectPage(ID);
 await assert.rejects(g.c.readSelectedPage(),/invalid-or-incomplete-response/);assert.equal(g.calls.length,2);
});
test('page identity, block parent and deleted pages fail closed',async()=>{
 for(const [p,b] of [[{...page(),id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'},null],[{...page(),in_trash:true},null],
 [page(),list([{...block(),parent:{type:'page_id',page_id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}}])]]) {
   const f=fixture(json(GRANT),json(p),json(b));await f.connect();f.c.selectPage(ID);
   await assert.rejects(f.c.readSelectedPage(),/invalid-page|invalid-block-parent/);
 }
});
test('failed provider, redirect and malformed token errors never echo body or URI',async()=>{
 for(const fail of [json({secret:'synthetic-sensitive-data'},403),new Response('',{status:302,headers:{Location:'https://evil.example'}}),
 new Response('<secret>',{status:200,headers:{'content-type':'text/html'}}),json({...GRANT,access_token:'unsafe\nfield'}),()=>{throw new Error('synthetic-sensitive-data');}]) {
   const f=fixture(fail);await assert.rejects(f.connect(),e=>e.message.startsWith('notion:')&&!e.message.includes('sensitive')&&!e.message.includes('evil'));
   assert.equal(f.c.status().connected,false);assert.equal(f.calls.length,1);
 }
});
test('explicit refresh rotates credentials; disconnect forgets first then revokes',async()=>{
 const f=fixture(json(GRANT),json({...GRANT,access_token:'synthetic-rotated',refresh_token:'rotated-refresh'}),json({}));
 await f.connect();await f.c.refreshAuthorization();assert.deepEqual(JSON.parse(f.calls[1].body),{grant_type:'refresh_token',refresh_token:GRANT.refresh_token});
 const done=await f.c.disconnect();assert.equal(done.revocation,'confirmed');assert.equal(f.c.status().connected,false);
 assert.equal(f.calls[2].url,'https://api.notion.com/v1/oauth/revoke');
 assert.deepEqual(JSON.parse(f.calls[2].body),{token:'synthetic-rotated'});
 await assert.rejects(f.c.readSelectedPage(),/select-a-shared-page/);
});
test('nullable refresh requires reconnection; failed revoke is not called confirmed',async()=>{
 const f=fixture(json({...GRANT,refresh_token:null}),json({},503));await f.connect();
 await assert.rejects(f.c.refreshAuthorization(),/reconnect-required/);
 assert.deepEqual(await f.c.disconnect(),{disconnected:true,revocation:'unconfirmed'});assert.equal(f.c.status().connected,false);
});
test('disconnect aborts pending page read and cannot resurrect local session',async()=>{
 let deliver;const f=fixture(json(GRANT),()=>new Promise(r=>{deliver=r;}),json({}));await f.connect();f.c.selectPage(ID);
 const reading=f.c.readSelectedPage();await assert.rejects(f.c.readSelectedPage(),/busy/);
 assert.throws(()=>f.c.selectPage(ID),/busy/);
 assert.equal((await f.c.disconnect()).revocation,'unconfirmed');deliver(json(page()));await assert.rejects(reading);
 assert.equal(f.c.status().connected,false);assert.equal(f.calls.length,3);
});
