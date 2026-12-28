import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat,rm} from 'node:fs/promises';
import {dirname,basename} from 'node:path';
import {selectedAttachment,maxBytes} from '../src/connectors/selected-attachment.mjs';
import {offerAttachment,savePrivatePreview} from '../scripts/selected-attachment.mjs';

test('bounded UTF-8, correct provenance, no hidden controls or filename derived from untrusted metadata',()=>{
 for(const [provider,source] of [['google-drive','Google Docs'],['github','GitHub repository summary'],['notion','Notion page']]){
  const f=selectedAttachment(provider,'../../x\u202e\nSource: bogus','α\u001b\n'+'😀'.repeat(20000),true);
  assert.equal(f.name,'openmind-'+provider+'-preview.txt');assert.ok(f.text.startsWith('OpenMind | Selected connector preview\nSource: '+source+'\nItem: '));
  assert.match(f.text,/Scope: partial provider preview/);assert.match(f.text,/Excerpt ends here/);
  assert.doesNotMatch(f.text,/[\u001b\u202e\uFFFD]|\nSource: bogus/u);assert.ok(Buffer.byteLength(f.text)<=maxBytes);
 }
 for(const bad of ['unknown','__proto__','https://example.invalid'])assert.throws(()=>selectedAttachment(bad,'a','b'));
});
test('room calculation does not cut valid near-limit content unnecessarily',()=>{
 const head=selectedAttachment('github','title','').text;
 const text='a'.repeat(maxBytes-Buffer.byteLength(head));assert.equal(selectedAttachment('github','title',text).text,head+text);
});
test('no writes without two explicit actions or after session expires',async()=>{
 for(const answers of [[],[''],['SAVE'],['REVIEW',''],['REVIEW','Save'],['REVIEW','SAVE']]){
  const logs=[];let n=0;
  await offerAttachment('github','title','body',false,{ask:async()=>answers[n++]??'',say:v=>logs.push(v),
   current:()=>!(answers[1]==='SAVE'&&n===2),save:()=>assert.fail('No export authorized')});
  if(answers[0]==='REVIEW')assert.match(logs[0],/Exact file preview/);
 }
});
test('selected text only: confirm creates distinct private file with the exact bytes previewed',async(t)=>{
 const files=[];
 t.after(async()=>{for(const f of files)await rm(dirname(f),{force:true,recursive:true});});
 for(let i=0;i<2;i++){
  const expected=selectedAttachment('notion','Chosen','é first line\n二 last line',true), logs=[];
  const answers=['REVIEW','SAVE'];
  await offerAttachment('notion','Chosen','é first line\n二 last line',true,{ask:()=>answers.shift(),say:v=>logs.push(v),current:()=>true,
   save:async file=>{assert.match(logs[0],/Exact file preview/);assert.ok(logs[0].endsWith('\n---\n'+file.text+'\n---'));const f=await savePrivatePreview(file);files.push(f);return f;}});
  assert.equal(await readFile(files[i],'utf8'),expected.text);assert.equal(basename(files[i]),expected.name);
  if(process.platform!=='win32'){assert.equal((await stat(files[i])).mode&0o777,0o600);assert.equal((await stat(dirname(files[i]))).mode&0o777,0o700);}
 }
 assert.notEqual(files[0],files[1]);
});
test('TTY saver rejects non-application filenames',async()=>{for(const name of ['../tmp.txt','openmind-github-preview.txt/other','notion.txt'])await assert.rejects(savePrivatePreview({name,text:'x'}));});
