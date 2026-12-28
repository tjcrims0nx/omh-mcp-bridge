import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import http from 'node:http';
import {createGoogleDriveConnector,DRIVE_SCOPE} from '../src/connectors/google-drive/browser.mjs';
import {createGoogleDrivePageServer} from '../src/connectors/google-drive/serve.mjs';

const cfg={clientId:'123-demo.apps.googleusercontent.com',projectNumber:'123',pickerKey:'demonstration-only'};
const doc='application/vnd.google-apps.document';
function rig() {
  const f={clock:10000, calls:[], pickerSettings:{}, revocations:0, queue:[],closed:0, marker:randomBytes(24).toString('hex')};
  class Builder {
    setOAuthToken(t){assert.equal(t,f.marker);return this;} setDeveloperKey(k){assert.equal(k,cfg.pickerKey);return this;}
    setAppId(id){assert.equal(id,cfg.projectNumber);return this;} setSelectableMimeTypes(m){assert.equal(m,doc);return this;}
    setMaxItems(n){assert.equal(n,1);return this;} addView(){return this;} setCallback(cb){f.pick=cb;return this;}
    build(){return {setVisible(v){assert.equal(v,true);},dispose(){f.closed++;}};}
  }
  class View {
    constructor(id){assert.equal(id,'DOCUMENTS');} setMimeTypes(m){assert.equal(m,doc);return this;}
    setMode(m){assert.equal(m,'LIST');return this;} setSelectFolderEnabled(v){assert.equal(v,false);return this;}
  }
  f.expiries=[]; f.ended=0;
  const host={now:()=>f.clock, scheduleExpiry(fn,ms){const e={fn,ms,cancelled:false};f.expiries.push(e);return e;},
    cancelExpiry(e){e.cancelled=true;},onExpired(){f.ended++;},oauth:{
    initTokenClient(config){f.auth=config;return {requestAccessToken(){f.requested=true;}};},
    revoke(token,cb){assert.equal(token,f.marker);f.revocations++;cb({successful:true});}},
    picker:{PickerBuilder:Builder,DocsView:View,ViewId:{DOCUMENTS:'DOCUMENTS'},DocsViewMode:{LIST:'LIST'},
      Action:{PICKED:'picked',CANCEL:'cancel'}},
    fetch:async(url,init)=>{assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
      assert.equal(init.credentials,'omit');assert.equal(init.headers.Authorization,'Bearer '+f.marker);assert(!url.includes(f.marker));
      f.calls.push(url);const handler=f.queue.shift();assert(handler,'Unexpected request');return handler();}};
  f.c=createGoogleDriveConnector(cfg,host);
  f.good={access_token:f.marker,expires_in:3600,scope:DRIVE_SCOPE,token_type:'Bearer'};
  f.join=async()=>{const p=f.c.connect();f.auth.callback(f.good);await p;};
  f.select=async(id='demoDoc')=>{const p=f.c.choose();f.pick({action:'picked',docs:[{id,name:'Demo',mimeType:doc}]});return await p;};
  return f;
}
function meta(extra={}) {return Response.json({id:'demoDoc',name:'Demo',mimeType:doc,trashed:false,capabilities:{canDownload:true},...extra});}
const plain = text => new Response(text,{headers:{'Content-Type':'text/plain; charset=utf-8'}});
const rejects = (p,code)=>assert.rejects(p,e=>e.code===code);
test('consent selects just per-file scope, no inventory/network or durable token exposed', async()=>{
  const f=rig();assert.deepEqual(Object.keys(f.c).sort(),['choose','connect','disconnect','preview','state']);
  const p=f.c.connect();assert.equal(f.auth.scope,DRIVE_SCOPE);assert.equal(f.auth.include_granted_scopes,false);
  assert.equal(f.requested,true);f.auth.callback(f.good);await p;assert.deepEqual(f.c.state(),{connected:true,selected:false,busy:false});
  assert.equal(f.calls.length,0);assert(!JSON.stringify(f.c.state()).includes(f.marker));await rejects(f.c.preview(),'CHOOSE_DOCUMENT_FIRST');
});
for (const [name,mods] of [['extra scope',{scope:DRIVE_SCOPE+' email'}],['incorrect type',{token_type:'Basic'}],
  ['expired',{expires_in:1}],['ungranted',{error:'access_denied'}]]) test('rejects '+name, async()=>{
  const f=rig();const p=f.c.connect();f.auth.callback({...f.good,...mods});await rejects(p,'CONSENT_REJECTED');assert.equal(f.c.state().connected,false);
});
test('only selected Doc can be previewed, exact Drive fixed GETs, provider text kept inert',async()=>{
  const f=rig();await f.join();await f.select();assert.equal(f.calls.length,0);
  f.queue.push(()=>meta(),()=>plain('<b>sample</b>'));const v=await f.c.preview();assert.deepEqual(v,{provider:'google-drive',mimeType:'text/plain',title:'Demo',text:'<b>sample</b>'});
  assert.deepEqual(f.calls,['https://www.googleapis.com/drive/v3/files/demoDoc?fields=id%2Cname%2CmimeType%2Ctrashed%2Ccapabilities%28canDownload%29',
    'https://www.googleapis.com/drive/v3/files/demoDoc/export?mimeType=text%2Fplain']);
});
test('cancelling replacement selection invalidates old ID',async()=>{const f=rig();await f.join();await f.select();
  const p=f.c.choose();f.pick({action:'cancel'});assert.equal(await p,null);await rejects(f.c.preview(),'CHOOSE_DOCUMENT_FIRST');assert.equal(f.closed,2);});
test('rejects unsupported or ambiguous Picker result before network',async()=>{
  const f=rig();await f.join();
  for(const docs of [[{id:'../x',mimeType:doc}],[{id:'a',mimeType:'text/html'}],[{id:'a',mimeType:doc},{id:'b',mimeType:doc}]]){
    const p=f.c.choose();f.pick({action:'picked',docs});await assert.rejects(p);assert.equal(f.c.state().selected,false);}
  assert.equal(f.calls.length,0);
});
test('selections enforce metadata id/type/download permission/trash',async()=>{const f=rig();await f.join();await f.select();
  for(const x of [{id:'other'},{mimeType:'text/plain'},{capabilities:{canDownload:false}},{trashed:true}]){
    f.queue.push(()=>meta(x));await rejects(f.c.preview(),'FILE_UNAVAILABLE');}assert.equal(f.calls.length,4);});
test('rejects large content regardless of Content-Length header',async()=>{const f=rig();await f.join();await f.select();
  f.queue.push(()=>meta(),()=>plain('a'.repeat(256*1024+1)));await rejects(f.c.preview(),'LIMIT_EXCEEDED');});
test('does not echo provider errors and does not automatically retry',async()=>{const f=rig();await f.join();await f.select();
  f.queue.push(()=>new Response(f.marker,{status:503}));await rejects(f.c.preview(),'FILE_UNAVAILABLE');assert.equal(f.calls.length,1);});
test('session expires before further reads or selections',async()=>{const f=rig();await f.join();await f.select();f.clock+=3600e3;
  await rejects(f.c.preview(),'CHOOSE_DOCUMENT_FIRST');assert.deepEqual(f.c.state(),{connected:false,selected:false,busy:false});assert.equal(f.calls.length,0);});
test('disconnect invalidates outstanding callback and local selection',async()=>{const f=rig();const p=f.c.connect();
  await f.c.disconnect();f.auth.callback(f.good);await rejects(p,'CANCELLED');assert.equal(f.c.state().connected,false);
  await f.join();await f.select();assert.deepEqual(await f.c.disconnect({revoke:true}),{disconnected:true,revoked:true});
  assert.equal(f.revocations,1);await rejects(f.c.preview(),'CHOOSE_DOCUMENT_FIRST');});
test('late unauthorized response cannot clear a reconnected session',async()=>{const f=rig();await f.join();await f.select();
  let finish;f.queue.push(()=>new Promise(resolve=>{finish=resolve;}));const p=f.c.preview();await f.c.disconnect();await f.join();
  finish(new Response(null,{status:401}));await rejects(p,'SESSION_ENDED');assert.equal(f.c.state().connected,true);});
test('only fixed operator assets served, no data routes or cross-origin requests',async()=>{
  const server=createGoogleDrivePageServer(0);server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;
  const get=(path,extras={})=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,path,method:extras.method??'GET',
    headers:{host:'localhost:'+port,...extras.headers}},r=>{let body='';r.on('data',c=>body+=c);r.on('end',()=>resolve({status:r.statusCode,body,headers:r.headers}));});
    req.on('error',reject);req.end();});
  try {const page=await get('/');assert.equal(page.status,200);assert.match(page.body,/Choose a Google Doc/);assert(!page.body.includes('src="https:'));
    assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/);
    for(const path of ['/browser.mjs','/page.mjs','/page.css'])assert.equal((await get(path)).status,200);
    for(const path of ['/credentials','/package.json','/../README.md','/?access_token=x'])assert.equal((await get(path)).status,404);
    assert.equal((await get('/',{method:'POST'})).status,404);assert.equal((await get('/',{headers:{host:'bad.invalid'}})).status,404);
    assert.equal((await get('/',{headers:{origin:'https://other.invalid'}})).status,404);
  } finally {server.closeAllConnections();server.close();await once(server,'close');}
});

test('idle expiry invalidates the selected Doc without a host poll, fetch, or revocation',async()=>{
  const f=rig(); await f.join(); await f.select(); const timer=f.expiries[0];
  assert.equal(timer.ms,3585000); assert.equal(f.ended,0); timer.fn();
  assert.equal(f.ended,1); assert.equal(timer.cancelled,true); timer.fn(); assert.equal(f.ended,1);
  assert.deepEqual(f.c.state(),{connected:false,selected:false,busy:false});
  assert.equal(f.calls.length,0); assert.equal(f.revocations,0);
});
test('stale expiry callbacks cannot clear a newer session',async()=>{
  const f=rig(); await f.join(); const first=f.expiries[0]; await f.c.disconnect(); await f.join();
  first.fn(); assert.equal(first.cancelled,true); assert.equal(f.c.state().connected,true); assert.equal(f.ended,0);
  f.expiries[1].fn(); assert.equal(f.ended,1); assert.equal(f.c.state().connected,false);
});
test('expiry closes active picker; its late selection cannot restore a document',async()=>{
  const f=rig(); await f.join(); const result=f.c.choose(); f.expiries[0].fn();
  f.pick({action:'picked',docs:[{id:'demoDoc',name:'Demo',mimeType:doc}]});
  await rejects(result,'CANCELLED'); assert.equal(f.closed,1); assert.equal(f.c.state().selected,false);
});
test('expiry during export aborts read and cannot deliver stale text',async()=>{
  const f=rig(); await f.join(); await f.select(); let finish, started;
  const pending=new Promise(r=>{started=r}); f.queue.push(()=>meta(),()=>new Promise(r=>{finish=r;started();}));
  const p=f.c.preview(); await pending; f.expiries[0].fn(); finish(plain('stale'));
  await rejects(p,'SESSION_ENDED'); assert.equal(f.ended,1); assert.equal(f.calls.length,2);
});
test('current 401 clears the same session and cancels its scheduled expiry',async()=>{
  const f=rig(); await f.join(); await f.select(); f.queue.push(()=>new Response(null,{status:401}));
  await rejects(f.c.preview(),'RECONNECT_REQUIRED'); assert.equal(f.ended,1);
  assert(f.expiries[0].cancelled); f.expiries[0].fn(); assert.equal(f.ended,1);
});
