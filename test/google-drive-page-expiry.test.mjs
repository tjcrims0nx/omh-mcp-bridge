import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {DRIVE_SCOPE} from '../src/connectors/google-drive/browser.mjs';

const html=await readFile(new URL('../src/connectors/google-drive/index.html',import.meta.url),'utf8');
async function mount(){
  // Optional real DOM pass: OMH_TEST_JSDOM points at a separately installed jsdom module.
  // The default is an offline, dependency-free binding fixture for the exact HTML and page entrypoint.
  if(process.env.OMH_TEST_JSDOM) {
    const {JSDOM}=createRequire(import.meta.url)(process.env.OMH_TEST_JSDOM);
    const {window}=new JSDOM(html,{url:'http://localhost:43719',pretendToBeVisual:true});
    return {document:window.document,window,dispose:()=>window.close()};
  }
  const byId=new Map(Array.from(html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g),m=>
    [m[1],{value:'',textContent:'',disabled:/\bdisabled\b/.test(m[0]),hidden:/\bhidden\b/.test(m[0]),focus(){}}]));
  const document=Object.assign(new EventTarget(),{hidden:false,getElementById:id=>byId.get(id)});
  return {document,window:Object.assign(new EventTarget(),{Event}),dispose(){}};
}

for(const route of ['timer','tab-visible','window-focus','http401','offer-deadline','review-deadline','save-deadline']) test('Drive page clears rendered preview on '+route+' without operator input', async t=>{
  const {window,document,dispose}=await mount(); t.after(dispose);
  const node=id=>document.getElementById(id);
  const replace=(name,value)=>{const prev=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>{if(prev)Object.defineProperty(globalThis,name,prev);else delete globalThis[name];});};
  let consent, choice, expiry, reads=0, authCalls=0, revokeCalls=0, sdkLoads=0, clock=1000, afterExportChecks=0;
  const timers={set:setTimeout,clear:clearTimeout}; const id={};
  // Drive's safety margin turns this fixture's 31s grant into a 16s local session.
  replace('setTimeout',(fn,n,...args)=>n===16000?(expiry=fn,id):timers.set(fn,n,...args));
  replace('clearTimeout',v=>v===id?undefined:timers.clear(v));
  t.mock.method(Date,'now',()=>{
    // After the export fetch there are four checks: response, chunk, EOF and preview return.
    // Expire exactly on the following state check in handoff.offer().
    if(route==='offer-deadline' && reads===2 && ++afterExportChecks===5) clock+=16000;
    return clock;
  });
  t.mock.method(URL,'createObjectURL',()=>assert.fail('No download may occur in expiry tests'));
  const MIME='application/vnd.google-apps.document';
  const fluent=class {
    setMimeTypes(){return this}setMode(){return this}setSelectFolderEnabled(){return this}setOAuthToken(){return this}
    setDeveloperKey(){return this}setAppId(){return this}setSelectableMimeTypes(){return this}setMaxItems(){return this}
    addView(){return this}setCallback(cb){choice=cb;return this}build(){return {setVisible(){},dispose(){}}}
  };
  replace('document',document);replace('window',window);
  replace('gapi',{load:(_mode,opt)=>{sdkLoads++;opt.callback()}});
  replace('google',{accounts:{oauth2:{initTokenClient(opt){consent=opt.callback;return {requestAccessToken(){authCalls++}}},
    revoke(){revokeCalls++}}},picker:{PickerBuilder:fluent,DocsView:fluent,ViewId:{DOCUMENTS:1},
    DocsViewMode:{LIST:1},Action:{PICKED:'picked',CANCEL:'cancel'}}});
  replace('fetch',async url=>{reads++;if(reads===3 && route==='http401')return new Response(null,{status:401});
    return url.includes('/export?') ? new Response('private preview fixture',{headers:{'Content-Type':'text/plain'}}):
      Response.json({id:'chosenDoc',name:'private title',mimeType:MIME,trashed:false,capabilities:{canDownload:true}});});
  await import('../src/connectors/google-drive/page.mjs?expiry-test='+route);
  node('client').value='123-demo.apps.googleusercontent.com'; node('project').value='123'; node('key').value='fixture-picker-key';
  await node('prepare').onclick();
  const connected=node('connect').onclick();consent({token_type:'Bearer',scope:DRIVE_SCOPE,expires_in:31,access_token:'token-fixture'});await connected;
  const chosen=node('choose').onclick();choice({action:'picked',docs:[{id:'chosenDoc',name:'private title',mimeType:MIME}]});await chosen;
  await node('preview').onclick();
  const oldTimer=expiry, loadsBefore=sdkLoads;
  if(route!=='offer-deadline') {
    assert.equal(node('output').textContent,'private preview fixture');assert.equal(node('title').textContent,'private title');
    assert.equal(node('preview').disabled,false);assert.equal(node('review-export').disabled,false);
    if(route!=='review-deadline') {
      node('review-export').onclick();
      assert.equal(node('export-panel').hidden,false);assert.match(node('export-text').textContent,/private preview fixture/);
      assert.equal(node('save-export').disabled,false);assert.equal(node('cancel-export').disabled,false);
    }
    if(route==='timer') expiry();
    else if(route==='http401')await node('preview').onclick();
    else if(route==='review-deadline'||route==='save-deadline') {
      clock+=16000;
      node(route==='review-deadline'?'review-export':'save-export').onclick();
    } else {clock+=16000;const target=route==='tab-visible'?document:window;
      target.dispatchEvent(new window.Event(route==='tab-visible'?'visibilitychange':'focus'));}
  } else assert.equal(afterExportChecks,5);
  assert.equal(node('export-panel').hidden,true);assert.equal(node('export-text').textContent,'');
  // Neither a stale review nor a stale Save callback may recreate the cleared snapshot.
  node('review-export').onclick();node('save-export').onclick();
  assert.equal(node('export-panel').hidden,true);assert.equal(node('export-text').textContent,'');
  assert.equal(node('key').value,'');assert.equal(node('title').textContent,'Document preview');assert.equal(node('output').textContent,'');
  assert.match(node('status').textContent,/session ended/i);
  for(const btn of ['connect','choose','preview','leave','revoke','review-export','save-export','cancel-export'])assert.equal(node(btn).disabled,true,btn);
  assert.equal(node('config').disabled,false);assert.equal(node('prepare').disabled,false);
  const prior=node('status').textContent;oldTimer();assert.equal(node('status').textContent,prior);
  assert.equal(sdkLoads,loadsBefore);assert.equal(authCalls,1);assert.equal(revokeCalls,0);assert.equal(reads,route==='http401'?3:2);
});
