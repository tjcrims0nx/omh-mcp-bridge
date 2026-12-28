import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createOpenAIModelsPreview } from '../src/connectors/openai-models.mjs';
import { runOpenAIOperator, readHiddenLine } from '../scripts/openai-operator.mjs';

const KEY = 'sk-proj-example-test-fixture';
const list = (...ids) => ({object:'list',data:ids.map(id=>({object:'model',id}))});
const json = (body,options={}) => new Response(JSON.stringify(body), {
  headers:{'Content-Type':'application/json'}, ...options
});
const good = () => json(list('fixture-model'));
async function adapter(fetchImpl, ...answers) {
  const lines = []; const c = createOpenAIModelsPreview({fetchImpl});
  try {
    await runOpenAIOperator(c,{ask:async()=>answers.shift(),say:s=>lines.push(s)});
    return lines.join('\n');
  } finally { assert.equal(c.status().connected,false); }
}

test('Connect uses a project key on exactly one fixed-origin GET; list metadata only; local disconnect',async()=>{
  const calls=[];
  const c=createOpenAIModelsPreview({fetchImpl:async(...args)=>{calls.push(args);return good();}});
  assert.deepEqual(c.status(),{connected:false}); assert.equal(calls.length,0);
  const payload=await c.connect(KEY);
  assert.deepEqual(payload,{ids:['fixture-model'],partial:false});
  assert.equal(calls.length,1); const [url,opts]=calls[0];
  assert.equal(url,'https://api.openai.com/v1/models'); assert.equal(opts.method,'GET');
  assert.deepEqual(opts.headers,{Accept:'application/json',Authorization:'Bearer '+KEY});
  assert.equal(opts.redirect,'error'); assert.equal(opts.credentials,'omit'); assert.equal(opts.cache,'no-store');
  assert.equal(opts.body,undefined); assert.equal(c.status().connected,true);
  c.disconnect(); c.disconnect(); assert.equal(c.status().connected,false); assert.equal(calls.length,1);
});
test('unrecognized keys, control characters, and oversize keys fail closed before transport',async()=>{
  let n=0; const c=createOpenAIModelsPreview({fetchImpl:async()=>{n++;return good();}});
  for(const invalid of [undefined,'','random-token','sk-admin-example','sk-proj-a\n','sk-proj-a b','sk-proj-'+'a'.repeat(1100)])
    await assert.rejects(()=>c.connect(invalid),/project key/);
  assert.equal(n,0); assert.equal(c.status().connected,false);
});
test('provider listing is a bounded single page of inert IDs; skips nested data, controls, credential-like text',async()=>{
  const entries=['same','same','hi\nTRICK',KEY,'\x1b[2J'];
  for(let n=0;n<102;n++)entries.push('model-'+n);
  const page=list(...entries);page.has_more=true;page.last_id='ignored';page.data[0].description='IGNORED';
  const c=createOpenAIModelsPreview({fetchImpl:async()=>json(page)});
  const p=await c.connect(KEY);assert.equal(p.ids.length,100);assert.equal(p.partial,true);
  assert.equal(p.ids[0],'same');assert.equal(p.ids.at(-1),'model-98');
  assert.doesNotMatch(JSON.stringify(p),/TRICK|IGNORED|sk-proj/);
});
test('has_more marks partial with zero displayable results and never follows a cursor',async()=>{
  let n=0;const c=createOpenAIModelsPreview({fetchImpl:async()=>{n++;return json({...list(),has_more:true,last_id:'other'});}});
  assert.deepEqual(await c.connect(KEY),{ids:[],partial:true});assert.equal(n,1);
});
test('error bodies and transport exceptions are not echoed and no retry is sent',async()=>{
  for(const [status,expected] of [[401,/did not accept/],[403,/denied/],[429,/rate-limited/],[503,/did not return/],[302,/did not return/]]) {
    let n=0;const c=createOpenAIModelsPreview({fetchImpl:async()=>{n++;return json({error:KEY},{status});}});
    await assert.rejects(()=>c.connect(KEY),e=>expected.test(e.message)&&!e.message.includes(KEY));
    assert.equal(n,1);assert.equal(c.status().connected,false);
  }
  const c=createOpenAIModelsPreview({fetchImpl:async()=>{throw Error(KEY);}});
  await assert.rejects(()=>c.connect(KEY),e=>!e.message.includes(KEY));
});
test('rejects unexpected final origin, redirects, non-JSON, oversized and malformed replies',async()=>{
  const badOrigin=good();Object.defineProperty(badOrigin,'url',{value:'https://elsewhere.invalid/v1/models'});
  const redir=good();Object.defineProperty(redir,'redirected',{value:true});
  const badJson=new Response('{",{',{headers:{'content-type':'application/json'}});
  for(const r of [badOrigin,redir,new Response('not JSON'),json({data:[]}),json({object:'list',data:'no'}),
      badJson,json(list('x'),{headers:{'content-type':'application/json','content-length':'999999'}}),
      new Response(new Uint8Array(262145),{headers:{'content-type':'application/json'}})]) {
    const c=createOpenAIModelsPreview({fetchImpl:async()=>r});
    await assert.rejects(()=>c.connect(KEY));assert.equal(c.status().connected,false);
  }
});
test('disconnect and replacement fence late data from the prior request',async()=>{
  for(const replace of [true,false]) {
    let resolve;let signal;let calls=0;
    const c=createOpenAIModelsPreview({fetchImpl:async(_,{signal:s})=>{
      if(++calls===1){signal=s;return new Promise(ok=>{resolve=ok;});}
      return json(list('new-model'));
    }});
    const old=c.connect(KEY);const oldRejected=assert.rejects(old,/cancelled/);
    if(replace) assert.deepEqual((await c.connect(KEY)).ids,['new-model']); else c.disconnect();
    assert.equal(signal.aborted,true);resolve(json(list('old-model')));await oldRejected;
    assert.equal(c.status().connected,replace);c.disconnect();
  }
});
test('operator prompts require explicit consent and non-empty key; fully confirmed preview prints no key',async()=>{
  let reads=0;const f=async()=>{reads++;return good();};
  await adapter(f,'');await adapter(f,'connect');await adapter(f,'CONNECT','');assert.equal(reads,0);
  const s=await adapter(f,'CONNECT',KEY,'');assert.equal(reads,1);
  assert.match(s,/fixture-model/);assert.doesNotMatch(s,/sk-proj|Bearer/);assert.match(s,/Disconnected locally/);
});
test('wire entry point refuses pipes and arguments (including when an environment key exists)',()=>{
  const script=fileURLToPath(new URL('../scripts/openai-operator.mjs',import.meta.url));
  for(const args of [[],['--key',KEY]]) {
    const r=spawnSync(process.execPath,[script,...args],{encoding:'utf8',input:'CONNECT\n'+KEY+'\n',env:{...process.env,OPENAI_API_KEY:KEY}});
    assert.equal(r.status,1);assert.match(r.stderr,/private interactive terminal/);assert.doesNotMatch(r.stderr+r.stdout,/sk-proj/);
  }
});
class Tty extends EventEmitter {
  isRaw=false; setRawMode(v){this.isRaw=v;} pause(){} resume(){}
}
test('key entry never writes characters; restores TTY and removes handlers on submit, multiline paste, cancellation and EOF',async()=>{
  for(const [event,payload,expected] of [
    ['data',Buffer.from(KEY+'\r'),KEY],['data',Buffer.from('aa\x7fb\n'),'ab'],
    ['data',Buffer.from('x\ny'),null],['data',Buffer.from('\x03'),null],
    ['end',undefined,null],['data',Buffer.alloc(1025,65),null]
  ]) {
    const io=new Tty();let log='';
    const pending=readHiddenLine(io,{write:s=>{log+=s;}},'Hidden: ');
    assert.equal(io.isRaw,true);io.emit(event,payload);
    if(expected===null)await assert.rejects(pending,/cancelled/);else assert.equal(await pending,expected);
    assert.equal(io.isRaw,false);assert.equal(io.listenerCount('data'),0);assert.equal(log,'Hidden: \n');
  }
});
