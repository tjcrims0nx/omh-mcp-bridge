import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,chmod,stat,open} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {openAuditJournal,verifyJournal,createAuditCheckpoint,verifyAuditCheckpoint,publishAuditCheckpoint,loadAuditCheckpoint} from '../src/audit-journal.mjs';
function windowsAcl(path,script){
 const root=process.env.SystemRoot||process.env.SYSTEMROOT;
 return execFileSync(join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),
  ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("$ErrorActionPreference='Stop'; "+script,'utf16le').toString('base64')],
  {env:{...process.env,OMH_TEST_ACL_PATH:path},encoding:'utf8',windowsHide:true,timeout:15000,stdio:['ignore','pipe','pipe']}).trim();
}
async function assertPrivate(path){
 if(process.platform==='win32'){
  const result=windowsAcl(path,[
   "$a=[System.IO.File]::GetAccessControl($env:OMH_TEST_ACL_PATH)",
   "$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
   "$rules=@($a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))",
   "[Console]::WriteLine($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value)",
   "[Console]::WriteLine($sid)",
   "[Console]::WriteLine($a.AreAccessRulesProtected)",
   "foreach ($r in $rules) { [Console]::WriteLine(($r.IdentityReference.Value + '|' + $r.AccessControlType.ToString() + '|' + $r.IsInherited.ToString() + '|' + [int]$r.FileSystemRights)) }"
  ].join('\n'));
  const [owner,current,protectedValue,...ruleLines]=result.split(/\r?\n/);
  const acl={owner,current,protected:protectedValue==='True',rules:ruleLines.map(line=>{
   const [sid,type,inherited,rights]=line.split('|');
   return {sid,type,inherited:inherited==='True',rights:Number(rights)};
  })};
  assert.equal(acl.owner,acl.current);
  assert.equal(acl.protected,true);
  assert.equal(acl.rules.length,1);
  assert.equal(acl.rules[0].sid,acl.current);
  assert.equal(acl.rules[0].type,'Allow');
  assert.equal(acl.rules[0].inherited,false);
  assert.equal(acl.rules[0].rights & 2032127,2032127,'owner must have full control');
 }else{
  const s=await stat(path);
  assert.equal(s.mode&0o777,0o600,'file must be owner-only');
 }
}
async function grantOtherRead(path){
 if(process.platform==='win32'){
  windowsAcl(path,[
   "$p=$env:OMH_TEST_ACL_PATH",
   "$a=[System.IO.File]::GetAccessControl($p)",
   "$everyone=[System.Security.Principal.SecurityIdentifier]::new('S-1-1-0')",
   "$rule=[System.Security.AccessControl.FileSystemAccessRule]::new($everyone,[System.Security.AccessControl.FileSystemRights]::Read,[System.Security.AccessControl.AccessControlType]::Allow)",
   "$a.AddAccessRule($rule)",
   "[System.IO.File]::SetAccessControl($p,$a)",
   "$after=[System.IO.File]::GetAccessControl($p)",
   "$found=$false",
   "foreach ($r in $after.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])) { if ($r.IdentityReference.Value -eq 'S-1-1-0' -and $r.AccessControlType -eq 'Allow' -and ($r.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::Read) -eq [System.Security.AccessControl.FileSystemRights]::Read) { $found=$true } }",
   "if (!$found) { throw 'Test setup failed to grant read access' }"
  ].join('\n'));
 }else await chmod(path,0o644);
}

test('persistent journal serializes writes, redacts and rejects tampering',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-audit-'));
 const path=join(dir,'audit.jsonl');
 const event={id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString(),secret:'never-store-this'};
 try{
  let journal=await openAuditJournal(path);
  try{await Promise.all([journal.append(event),journal.append({...event,phase:'permitted'})]);}finally{await journal.close();}
  journal=await openAuditJournal(path);
  try{await journal.append({...event,phase:'completed'});}finally{await journal.close();}
  const raw=await readFile(path,'utf8');
  assert.equal(verifyJournal(raw).count,3);
  assert.ok(!raw.includes('never-store-this'));
  assert.throws(()=>verifyJournal(raw.slice(0,-1)));
  await writeFile(path,raw.replace('attempted','completed'));
  await assert.rejects(openAuditJournal(path),/integrity/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('digestArgs is canonical-order deterministic and salt persists across reopen',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-digest-'));
 const path=join(dir,'audit.jsonl');
 let journal=await openAuditJournal(path);
 let d1,d2;
 try{
  d1=journal.digestArgs({run_id:2,limit:10});
  d2=journal.digestArgs({limit:10,run_id:2});
  assert.equal(d1,d2,'key order must not change the digest');
  assert.match(d1,/^[0-9a-f]{64}$/);
  assert.notEqual(d1,journal.digestArgs({run_id:3}),'different args must differ');
 }finally{await journal.close();}
 // Salt must survive reopen so digests stay comparable across sessions.
 journal=await openAuditJournal(path);
 try{assert.equal(journal.digestArgs({run_id:2,limit:10}),d1,'salt must persist');}
 finally{await journal.close();}
 // Salt file exists, owner-only, 64 hex chars.
 const salt=await readFile(path+'.salt','utf8');
 assert.match(salt.trim(),/^[0-9a-f]{64}$/);
 await assertPrivate(path+'.salt');
 await assertPrivate(path);
 await rm(dir,{recursive:true,force:true});
});

test('cancelled phase is accepted by the journal and verifier',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-cancelphase-'));
 const path=join(dir,'audit.jsonl');
 const journal=await openAuditJournal(path);
 try{
  await journal.append({id:randomUUID(),tool:'omjb_status',phase:'cancelled',at:new Date().toISOString()});
 }finally{await journal.close();}
 const raw=await readFile(path,'utf8');
 assert.equal(verifyJournal(raw).count,1);
 assert.ok(raw.includes('"cancelled"'));
 await rm(dir,{recursive:true,force:true});
});

test('stale lock with dead PID and intact journal auto-clears; corrupted journal stays fail-closed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-stale-'));
 const path=join(dir,'audit.jsonl');
 const lockPath=path+'.writer.lock';
 // Build a real journal first.
 let journal=await openAuditJournal(path);
 try{await journal.append({id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString()});}
 finally{await journal.close();}
 // Plant a lock claiming a dead PID (999999 is beyond any real process here).
 const {writeFile}=await import('node:fs/promises');
 await writeFile(lockPath,'999999\n');
 // Dead holder + intact journal => auto-clear and succeed.
 journal=await openAuditJournal(path);
 try{await journal.append({id:randomUUID(),tool:'omjb_status',phase:'completed',at:new Date().toISOString()});}
 finally{await journal.close();}
 assert.equal(verifyJournal(await readFile(path,'utf8')).count,2);
 // Now corrupt the journal AND plant the dead lock => must stay fail-closed.
 const raw=await readFile(path,'utf8');
 await writeFile(path,raw.replace('"attempted"','"attempted-tampered"'));
 await writeFile(lockPath,'999999\n');
 await assert.rejects(openAuditJournal(path),{code:'EEXIST'});
 await rm(dir,{recursive:true,force:true});
});

test('exclusive writer lock blocks other processes and permits clean reopen',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-lock-'));
 const path=join(dir,'audit.jsonl');
 try{
  const journal=await openAuditJournal(path);
  try{
   await assert.rejects(openAuditJournal(path),{code:'EEXIST'});
   const {execFileSync}=await import('node:child_process');
   const moduleURL=new URL('../src/audit-journal.mjs',import.meta.url).href;
   const result=execFileSync(process.execPath,['--input-type=module','-e',
    'import {openAuditJournal} from '+JSON.stringify(moduleURL)+'; try {const j=await openAuditJournal(process.argv[1]);await j.close();process.exit(2)} catch(e){if(e.code!=="EEXIST")throw e;console.log("locked")}',path],{encoding:'utf8'});
   assert.equal(result.trim(),'locked');
  }finally{await journal.close();}
  const next=await openAuditJournal(path);
  await next.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('audit reopens fail closed if salt or journal grants another principal read access',async()=>{
 for(const suffix of ['.salt','']){
  const dir=await mkdtemp(join(tmpdir(),'omh-acl-'));
  const path=join(dir,'audit.jsonl');
  try{
   const journal=await openAuditJournal(path);
   await journal.close();
   await assertPrivate(path+suffix);
   await grantOtherRead(path+suffix);
   await assert.rejects(openAuditJournal(path),/Private audit (file|ACL) required/);
  }finally{await rm(dir,{recursive:true,force:true});}
 }
});

test('external signed audit checkpoint binds journal identity and verifies durable prefixes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-receipt-'));
 const path=join(dir,'audit.jsonl');
 const journalId='evidence-profile-1';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const event={id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString()};
 try{
  let journal=await openAuditJournal(path);
  try{await journal.append(event);await journal.append({...event,phase:'completed'});}finally{await journal.close();}
  const raw=await readFile(path,'utf8');
  const receipt=createAuditCheckpoint(raw,{journalId,privateKey});
  const checkpoint={journalId,publicKey,receipt};
  assert.deepEqual(verifyAuditCheckpoint(raw,checkpoint),verifyJournal(raw));
  assert.throws(()=>verifyAuditCheckpoint(raw,{...checkpoint,journalId:'different-profile'}),/Invalid audit checkpoint/);
  const other=generateKeyPairSync('ed25519');
  assert.throws(()=>verifyAuditCheckpoint(raw,{...checkpoint,publicKey:other.publicKey}),/signature/);
  assert.throws(()=>verifyAuditCheckpoint(raw,{...checkpoint,receipt:{...receipt,count:1}}),/signature/);
  journal=await openAuditJournal(path,{checkpoint});
  try{await journal.append({...event,id:randomUUID()});}finally{await journal.close();}
  assert.equal(verifyAuditCheckpoint(await readFile(path,'utf8'),checkpoint).count,3);
  await writeFile(path,raw.split('\n')[0]+'\n');
  assert.equal(verifyJournal(await readFile(path,'utf8')).count,1);
  await assert.rejects(openAuditJournal(path,{checkpoint}),/checkpoint rollback/);
  await writeFile(path,raw);
  journal=await openAuditJournal(path,{checkpoint});
  await journal.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('checkpoint rejects a different valid journal and missing or malformed receipt',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-receipt-binding-'));
 const path=join(dir,'audit.jsonl'), otherPath=join(dir,'other.jsonl');
 const journalId='profile-2';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 try{
  for(const p of [path,otherPath]){
   const j=await openAuditJournal(p);
   try{await j.append({id:randomUUID(),tool:'omjb_status',phase:'completed',at:new Date().toISOString()});}finally{await j.close();}
  }
  const raw=await readFile(path,'utf8');
  const receipt=createAuditCheckpoint(raw,{journalId,privateKey});
  const checkpoint={journalId,publicKey,receipt};
  assert.equal(verifyJournal(await readFile(otherPath,'utf8')).count,1);
  await assert.rejects(openAuditJournal(otherPath,{checkpoint}),/checkpoint mismatch/);
  await assert.rejects(openAuditJournal(path,{checkpoint:{journalId,publicKey}}),/Invalid audit checkpoint/);
  assert.throws(()=>verifyAuditCheckpoint(raw,{...checkpoint,receipt:{...receipt,signature:'invalid'}}),/Invalid audit checkpoint/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('operator receipt store advances monotonically and bridge journal reads current receipt',async()=>{
 const root=await mkdtemp(join(tmpdir(),'omh-receipt-store-'));
 const writerDir=join(root,'writer'), storeDir=join(root,'operator');
 const {mkdir}=await import('node:fs/promises');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const journalId='profile-store', signing={journalId,privateKey};
 try{
  await mkdir(writerDir);await mkdir(storeDir);
  const path=join(writerDir,'audit.jsonl'), receiptPath=join(storeDir,'latest.json');
  const checkpointStore={path:receiptPath,journalId,publicKey};
  const event={id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString()};
  let j=await openAuditJournal(path);
  try{await j.append(event);}finally{await j.close();}
  const oldRaw=await readFile(path,'utf8');
  await assert.rejects(openAuditJournal(path,{checkpointStore}),{code:'ENOENT'});
  await assert.rejects(publishAuditCheckpoint(receiptPath,oldRaw,signing),{code:'ENOENT'});
  const first=await publishAuditCheckpoint(receiptPath,oldRaw,{...signing,initialize:true});
  assert.equal(first.count,1);
  await assert.rejects(publishAuditCheckpoint(receiptPath,oldRaw,{...signing,initialize:true}),/already initialized/);
  j=await openAuditJournal(path,{checkpointStore});
  try{await j.append({...event,phase:'completed'});}finally{await j.close();}
  const newRaw=await readFile(path,'utf8');
  const second=await publishAuditCheckpoint(receiptPath,newRaw,signing);
  assert.equal(second.count,2);
  assert.deepEqual(await publishAuditCheckpoint(receiptPath,newRaw,signing),second);
  await assert.rejects(publishAuditCheckpoint(receiptPath,oldRaw,signing),/rollback/);
  assert.deepEqual((await loadAuditCheckpoint(receiptPath,checkpointStore)).receipt,second);
  await writeFile(path,oldRaw);
  await assert.rejects(openAuditJournal(path,{checkpointStore}),/rollback/);
  await writeFile(path,newRaw);
  await writeFile(receiptPath+'.publish.lock','held');
  await assert.rejects(publishAuditCheckpoint(receiptPath,newRaw,signing),{code:'EEXIST'});
  await rm(receiptPath+'.publish.lock');
  await assert.rejects(openAuditJournal(path,{checkpointStore,checkpoint:{journalId,publicKey,receipt:first}}),/Choose one/);
  await writeFile(receiptPath,JSON.stringify({...second,signature:'0'.repeat(128)}));
  await assert.rejects(openAuditJournal(path,{checkpointStore}),/signature/);
  await assert.rejects(publishAuditCheckpoint(receiptPath,newRaw,signing),/signature/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('same checkpoint publication completes the receipt directory durability step',async(t)=>{
 const root=await mkdtemp(join(tmpdir(),'omh-receipt-sync-'));
 const path=join(root,'audit.jsonl'), receiptPath=join(root,'latest.json');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const signing={journalId:'profile-sync',privateKey};
 try{
  const journal=await openAuditJournal(path);
  try{
   await journal.append({id:randomUUID(),tool:'omjb_status',phase:'completed',at:new Date().toISOString()});
  }finally{await journal.close();}
  const raw=await readFile(path,'utf8');
  if(process.platform==='win32'){
   // Windows intentionally does not use POSIX directory sync.
   const first=await publishAuditCheckpoint(receiptPath,raw,{...signing,initialize:true});
   assert.deepEqual(await publishAuditCheckpoint(receiptPath,raw,signing),first);
   return;
  }
  const directory=await open(root,'r');
  const prototype=Object.getPrototypeOf(directory);
  const expected=await directory.stat();
  await directory.close();
  const sync=prototype.sync;
  let attempts=0;
  t.mock.method(prototype,'sync',async function(){
   const actual=await this.stat();
   if(actual.isDirectory()&&actual.dev===expected.dev&&actual.ino===expected.ino){
    attempts++;
    if(attempts<=2)throw Object.assign(new Error('Injected directory sync failure'),{code:'EIO'});
   }
   return sync.apply(this,arguments);
  });
  try{
   await assert.rejects(publishAuditCheckpoint(receiptPath,raw,{...signing,initialize:true}),{code:'EIO'});
   const prior=await readFile(receiptPath,'utf8');
   await assert.rejects(publishAuditCheckpoint(receiptPath,raw,signing),{code:'EIO'});
   const receipt=await publishAuditCheckpoint(receiptPath,raw,signing);
   assert.equal(attempts,3);
   assert.equal(await readFile(receiptPath,'utf8'),prior);
   assert.equal(verifyAuditCheckpoint(raw,{...signing,publicKey,receipt}).count,1);
  }finally{t.mock.restoreAll();}
 }finally{await rm(root,{recursive:true,force:true});}
});
