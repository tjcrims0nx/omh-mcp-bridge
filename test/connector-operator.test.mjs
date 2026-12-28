import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runGithubOperator } from '../scripts/github-operator.mjs';
import { runNotionOperator, validateRedirect } from '../scripts/notion-operator.mjs';
import { displayText } from '../scripts/connector-display.mjs';
const operator=(answers,events=[])=>({ask:async()=>{assert.ok(answers.length);return answers.shift();},say:s=>events.push(s),wait:async()=>{}});
function github(calls){ return {isSelected:()=>true,async begin(){calls.push('begin');return {verificationURI:'https://github.com/login/device',userCode:'ABCD-1234',waitMs:1000};},async poll(){calls.push('poll');return {state:'choose',repositories:[{id:197,name:'one/selected'}]};},selectRepository(id){calls.push('select:'+id);},async summary(){calls.push('read');return {repository:'one/selected',issues:[{number:1,title:'First'}],pullRequests:[]};},disconnect(){calls.push('end');}}; }
function notion(calls) { const c={beginAuthorization(){calls.push('begin');return 'https://api.notion.com/v1/oauth/authorize?state=synthetic';},async finishAuthorization(){calls.push('finish');return {connected:true};},status(){return {connected:true,hasSelectedPage:true};},selectPage(){calls.push('select');},async readSelectedPage(){calls.push('read');return {title:'Chosen',text:'Preview\nOnly',partial:true};},async disconnect(){calls.push('end');return {revocation:'confirmed'};}};return c;}
const localFlow=async(_,finish)=>({result:finish('fixture-callback'),close(){}});
test('GitHub stops before authorization without consent',async()=>{ const ev=[];await runGithubOperator(github(ev),operator(['']));assert.deepEqual(ev,['end']);});
test('GitHub stops before selection/read if access not explicitly checked',async()=>{ const ev=[];await runGithubOperator(github(ev),operator(['CONNECT','']));assert.deepEqual(ev,['begin','end']);});
test('GitHub selecting is not consent to read',async()=>{const ev=[];await runGithubOperator(github(ev),operator(['CONNECT','CHECK','1','']));assert.deepEqual(ev,['begin','poll','select:197','end']);});
test('GitHub successful path shows only selected summary after read and then disconnects',async()=>{const ev=[],out=[];await runGithubOperator(github(ev),operator(['CONNECT','CHECK','1','READ',''],out));assert.deepEqual(ev,['begin','poll','select:197','read','end']);assert.ok(out.includes('  #1 First'));});
test('GitHub invalid selection performs no read and closes',async()=>{const ev=[];await assert.rejects(runGithubOperator(github(ev),operator(['CONNECT','CHECK','2'])));assert.deepEqual(ev,['begin','poll','end']);});
test('GitHub operator does not display a device challenge from another origin',async()=>{const ev=[],out=[];const c=github(ev);c.begin=async()=>({verificationURI:'https://other.invalid',userCode:'ABCD-1111'});await assert.rejects(runGithubOperator(c,operator(['CONNECT'],out)));assert.ok(!out.join(' ').includes('ABCD-1111'));assert.deepEqual(ev,['end']);});
test('Notion cancel before consent requests neither callback listener nor data',async()=>{const ev=[];await runNotionOperator(notion(ev),{...operator(['']),callback:async()=>assert.fail()});assert.deepEqual(ev,['end']);});
test('Notion selecting alone performs no read',async()=>{const ev=[];await runNotionOperator(notion(ev),{...operator(['CONNECT','one','']),callback:localFlow});assert.deepEqual(ev,['begin','finish','select','end']);});
test('Notion selected preview is explicit and marked partial',async()=>{const ev=[],out=[];await runNotionOperator(notion(ev),{...operator(['CONNECT','one','READ',''],out),callback:localFlow});assert.deepEqual(ev,['begin','finish','select','read','end']);assert.ok(out.includes('  Preview'));assert.ok(out.some(s=>s.includes('Partial preview')));});
test('terminal callback strict address: HTTPS localhost or explicitly registered 127.0.0.1; no external hosts',()=>{for(const x of ['http://localhost:43720/notion/callback','https://example.com/notion/callback','http://127.0.0.1:43721/notion/callback','http://127.0.0.1:43720/notion/callback?code=x'])assert.throws(()=>validateRedirect(x));for(const x of ['https://localhost:43720/notion/callback','http://127.0.0.1:43720/notion/callback'])assert.equal(validateRedirect(x).href,x);});
test('terminal control characters are never emitted as active controls',()=>{const out=displayText('Hello\u001b[31m\u009b\u202e\nX');assert.ok(!/[\u001b\u009b\u202e\n]/.test(out));});
test('static directory contains all three operator entry points and separate skill discovery',async()=>{const s=await readFile(new URL('../connectors/index.html',import.meta.url),'utf8');for (const x of ['Google Drive &amp; Docs','GitHub','Notion','node src/connectors/google-drive/serve.mjs','node scripts/github-operator.mjs','node scripts/notion-operator.mjs','https://www.skills.sh/'])assert.ok(s.includes(x),x);assert.ok(!/<script|<iframe|<form|https?:[^ >]+\.js\b/i.test(s));for(const [_,href] of s.matchAll(/href="([^"]+)"/g)){if(!href.includes(':'))await readFile(new URL('../connectors/'+href.split('#')[0],import.meta.url));}});

test('Notion real loopback callback and actual adapter, fixture provider: wrong state rejected, manual read only, revocation confirmed',async(t)=>{
  const { createNotionPageConnector }=await import('../src/connectors/notion-pages.mjs');
  const { startCallback }=await import('../scripts/notion-operator.mjs');
  const uri='http://127.0.0.1:43720/notion/callback', id='abcdef01-1234-1234-1234-123456789abc';
  const paths=[], output=[], answers=['CONNECT',id,'READ','']; let browser;
  const c=createNotionPageConnector({clientId:'fixture',clientSecret:'not-a-secret',redirectUri:uri,
    fetchImpl:async(url,opts)=>{
      const path=new URL(url).pathname;paths.push(opts.method+' '+path);
      if(path==='/v1/oauth/token') return Response.json({access_token:'fixture-only',refresh_token:null,token_type:'bearer'});
      if(path==='/v1/pages/'+id)return Response.json({object:'page',id,properties:{Name:{type:'title',title:[{type:'text',text:{content:'Operator test'}}]}}});
      if(path==='/v1/blocks/'+id+'/children')return Response.json({object:'list',results:[],has_more:false});
      if(path==='/v1/oauth/revoke')return Response.json({});
      assert.fail('Unexpected provider request');
    }});
  await runNotionOperator(c,{...operator(answers,output),callback:async(authUrl,finish)=>{
    const pending=await startCallback({uri,authUrl,finish}); t.after(()=>pending.close());
    browser=(async()=>{
      const wrong=await fetch(uri+'?code=synthetic&state=wrong');assert.equal(wrong.status,400);await wrong.text();
      assert.equal(paths.length,0);
      const state=new URL(authUrl).searchParams.get('state');
      const approved=await fetch(uri+'?code=synthetic&state='+state);assert.equal(approved.status,200);
      const html=await approved.text();assert.ok(!html.includes(state)&&!html.includes('fixture-only'));
    })();
    browser.catch(()=>{});return pending;
  }});
  await browser;assert.deepEqual(paths,['POST /v1/oauth/token','GET /v1/pages/'+id,'GET /v1/blocks/'+id+'/children','POST /v1/oauth/revoke']);
  assert.ok(output.includes('Selected page: Operator test'));assert.ok(!output.join(' ').includes('fixture-only'));assert.equal(c.status().connected,false);
});
test('terminal operator entry points refuse noninteractive input before using any credential',async()=>{
 const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 for (const entry of ['github-operator','notion-operator']){const r=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/'+entry+'.mjs',import.meta.url))],{input:'CONNECT\n',encoding:'utf8',env:{}});assert.equal(r.status,1);assert.match(r.stderr,/interactive terminal/);assert.equal(r.stdout,'');}
});

test('GitHub and Notion operators export only reviewed selection after SAVE, without any extra account call',async()=>{
 for(const [provider,entry,fixture,answers,expected] of [
  ['github',runGithubOperator,github,['CONNECT','CHECK','1','READ','REVIEW','SAVE'],['begin','poll','select:197','read','end']],
  ['notion',runNotionOperator,notion,['CONNECT','one','READ','REVIEW','SAVE'],['begin','finish','select','read','end']]]){
  const ev=[],out=[],saved=[];const c=fixture(ev);
  await entry(c,{...operator(answers,out),callback:localFlow,save:async f=>{assert.equal(answers.length,0);assert.ok(out.at(-1).includes(f.text));saved.push(f);return '/local/'+f.name;}});
  assert.deepEqual(ev,expected);assert.equal(saved.length,1);assert.equal(saved[0].name,'openmind-'+provider+'-preview.txt');
  assert.doesNotMatch(saved[0].text,/ABCD-1234|state=|https?:\/\//);assert.match(out.join('\n'),/Nothing was sent automatically/);
 }
});
