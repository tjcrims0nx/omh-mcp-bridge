import { open, realpath, unlink, readFile, lstat, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { constants } from 'node:fs';
import { createHash, randomBytes, sign, verify, KeyObject, createPublicKey } from 'node:crypto';
import { isAbsolute, dirname, basename, join } from 'node:path';
const phases=new Set(['attempted','permitted','denied','transport_error','tool_error','completed','cancelled']);
const tools=new Set(['unknown','omjb_status','omjb_list_runs','omjb_run_summary','omjb_pending_reviews','omjb_compare_runs']);
const digest=s=>createHash('sha256').update(s).digest('hex');
const genesis='0'.repeat(64);
function clean(e){
  if(!e || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e.id)||!tools.has(e.tool)||!phases.has(e.phase)||typeof e.at!=='string'||!Number.isFinite(Date.parse(e.at))||new Date(e.at).toISOString()!==e.at) throw new Error('Invalid audit event');
  const event={id:e.id,tool:e.tool,phase:e.phase,at:e.at};
  if(e.args_digest!==undefined){
    if(!/^[0-9a-f]{64}$/.test(e.args_digest)) throw new Error('Invalid audit event');
    event.args_digest=e.args_digest;
  }
  return event;
}
// Canonical JSON with recursively sorted keys so identical argument sets
// always produce the same digest regardless of property insertion order.
function canonical(value){
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value!==null&&typeof value==='object')
    return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function verifyJournal(raw, expected){
  let previous=genesis, count=0;
  if(expected && (!Number.isSafeInteger(expected.count)||expected.count<0||typeof expected.previous!=='string'||!/^[0-9a-f]{64}$/.test(expected.previous))) throw new Error('Invalid audit checkpoint');
  if(expected?.count===0 && expected.previous!==genesis) throw new Error('Audit checkpoint mismatch');
  if(raw && !raw.endsWith('\n')) throw new Error('Incomplete audit journal');
  for(const line of raw.split('\n').slice(0,-1)){
    const r=JSON.parse(line);
    const body={sequence:++count,previous,event:clean(r.event)};
    const hash=digest(JSON.stringify(body));
    if(line!==JSON.stringify({...body,hash})) throw new Error('Audit integrity failure');
    previous=hash;
    if(expected?.count===count && expected.previous!==previous) throw new Error('Audit checkpoint mismatch');
  }
  if(expected && count<expected.count) throw new Error('Audit checkpoint rollback');
  return {count,previous};
}

// The signer and latest receipt must be independently controlled and retained.
// Neither the private key nor the receipt is written beside the journal here.
function checkpointBody(journalId, state){
  if(typeof journalId!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(journalId)||!Number.isSafeInteger(state?.count)||state.count<0||typeof state.previous!=='string'||!/^[0-9a-f]{64}$/.test(state.previous)) throw new Error('Invalid audit checkpoint');
  return {version:1,journalId,count:state.count,previous:state.previous};
}
function checkpointKey(key,type){
  if(!(key instanceof KeyObject)||key.type!==type||key.asymmetricKeyType!=='ed25519') throw new Error('Ed25519 audit checkpoint key required');
  return key;
}
export function createAuditCheckpoint(raw,{journalId,privateKey}){
  const body=checkpointBody(journalId,verifyJournal(raw));
  const signature=sign(null,Buffer.from(JSON.stringify(body)),checkpointKey(privateKey,'private')).toString('hex');
  return Object.freeze({...body,signature});
}
export function verifyAuditCheckpoint(raw,{journalId,publicKey,receipt}={}){
  if(!receipt||receipt.version!==1||receipt.journalId!==journalId||typeof receipt.signature!=='string'||!/^[0-9a-f]{128}$/.test(receipt.signature)) throw new Error('Invalid audit checkpoint');
  const body=checkpointBody(journalId,receipt);
  if(!verify(null,Buffer.from(JSON.stringify(body)),checkpointKey(publicKey,'public'),Buffer.from(receipt.signature,'hex'))) throw new Error('Invalid audit checkpoint signature');
  return verifyJournal(raw,body);
}
// Operator-controlled receipt storage. The directory must be independently
// administered; a path on the writer's own disk is not independent by itself.
async function receiptTarget(path){
  if(typeof path!=='string'||!isAbsolute(path)) throw new Error('Absolute audit receipt path required');
  return join(await realpath(dirname(path)),basename(path));
}
async function readReceipt(path){
  const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{
    const info=await file.stat(), named=await lstat(path);
    if(!info.isFile()||!named.isFile()||info.nlink!==1||info.dev!==named.dev||info.ino!==named.ino||info.size>4096)
      throw new Error('Invalid audit receipt file');
    const bytes=Buffer.alloc(4097);
    let offset=0;
    while(offset<bytes.length){
      const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
      if(bytesRead===0)break;
      offset+=bytesRead;
    }
    if(offset>4096)throw new Error('Invalid audit receipt file');
    return JSON.parse(bytes.subarray(0,offset).toString('utf8'));
  }finally{await file.close();}
}
export async function loadAuditCheckpoint(path,{journalId,publicKey}){
  const receipt=await readReceipt(await receiptTarget(path));
  return {journalId,publicKey,receipt};
}
// Windows requires independent storage durability/backup policy.
async function syncReceiptDirectory(path){
  if(process.platform==='win32')return;
  const dir=await open(dirname(path),'r');
  try{await dir.sync();}finally{await dir.close();}
}
// Called by the independent signing operator, not the bridge or renderer.
// Initialization is explicit. All later publications must extend the retained
// signed prefix. A leftover publication lock requires operator recovery.
export async function publishAuditCheckpoint(path,raw,{journalId,privateKey,initialize=false}={}){
  path=await receiptTarget(path);
  checkpointKey(privateKey,'private');
  const publicKey=createPublicKey(privateKey);
  const lockPath=path+'.publish.lock';
  const lock=await open(lockPath,'wx',0o600);
  let temp, output;
  try{
    let previous;
    try{previous=await readReceipt(path);}
    catch(e){if(e.code!=='ENOENT'||!initialize)throw e;}
    if(previous!==undefined){
      if(initialize)throw new Error('Audit receipt already initialized');
      verifyAuditCheckpoint(raw,{journalId,publicKey,receipt:previous});
    }
    const receipt=createAuditCheckpoint(raw,{journalId,privateKey});
    if(previous?.count===receipt.count){
      // A previous rename may be visible even though its directory sync failed.
      await syncReceiptDirectory(path);
      return Object.freeze(previous);
    }
    temp=path+'.'+randomBytes(16).toString('hex')+'.tmp';
    output=await open(temp,'wx',0o600);
    await output.writeFile(JSON.stringify(receipt)+'\n','utf8');
    await output.sync();
    await output.close();
    output=undefined;
    await rename(temp,path);
    temp=undefined;
    await syncReceiptDirectory(path);
    return receipt;
  }finally{
    try{if(output)await output.close();if(temp)await unlink(temp);}
    finally{try{await lock.close();}finally{await unlink(lockPath);}}
  }
}
// Windows Node mode bits do not represent NTFS ACLs. Create an empty file
// exclusively, restrict its ACL before writing any contents, and verify
// existing files rather than silently repairing or trusting their ACLs.
// The containing directory must remain trusted and operator-owned.
const execFileAsync=promisify(execFile);
const windowsAclScript=[
  "$ErrorActionPreference='Stop'",
  "$ProgressPreference='SilentlyContinue'",
  "$stage='identity'",
  "try {",
  "  $p=$env:OMH_AUDIT_ACL_PATH",
  "  $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User",
  "  if ($env:OMH_AUDIT_ACL_CREATE -eq '1') {",
  "    $stage='construct'",
  "    $acl=[System.Security.AccessControl.FileSecurity]::new()",
  "    $acl.SetAccessRuleProtection($true,$false)",
  "    $acl.SetOwner($sid)",
  "    $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::FullControl,[System.Security.AccessControl.AccessControlType]::Allow)",
  "    $acl.AddAccessRule($rule)",
  "    $stage='apply'",
  "    [System.IO.File]::SetAccessControl($p,$acl)",
  "  }",
  "  $stage='read'",
  "  $acl=[System.IO.File]::GetAccessControl($p)",
  "  $stage='verify'",
  "  $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))",
  "  if (!$acl.AreAccessRulesProtected -or $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or $rules.Count -ne 1) { throw 'ACL mismatch' }",
  "  $r=$rules[0]",
  "  if ($r.IdentityReference.Value -ne $sid.Value -or $r.IsInherited -or $r.AccessControlType -ne 'Allow' -or ($r.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl) { throw 'ACL mismatch' }",
  "  [Console]::Out.WriteLine('ACL_OK')",
  "} catch {",
  "  [Console]::Out.WriteLine('ACL_STAGE:'+ $stage)",
  "  exit 1",
  "}"
].join('\n');
const encodedAclScript=Buffer.from(windowsAclScript,'utf16le').toString('base64');
async function verifyWindowsAcl(path,created){
  const root=process.env.SystemRoot||process.env.SYSTEMROOT;
  if(!root||!isAbsolute(root))throw new Error('Private audit ACL required (system-root)');
  // PowerShell needs the OS/profile startup environment, but must never
  // inherit provider keys or other arbitrary application variables.
  const env={SystemRoot:root,WINDIR:root,PATH:join(root,'System32')+';'+root,
    OMH_AUDIT_ACL_PATH:path,OMH_AUDIT_ACL_CREATE:created?'1':'0'};
  for(const key of ['TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','PSModulePath']){
    if(process.env[key])env[key]=process.env[key];
  }
  try{
    const operation=execFileAsync(join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',encodedAclScript],
      {env,windowsHide:true,timeout:15000,maxBuffer:16384});
    // A redirected but open stdin can make Windows PowerShell wait for input.
    operation.child.stdin.end();
    const {stdout}=await operation;
    if(stdout.trim()!=='ACL_OK')throw new Error('unexpected output');
  }catch(e){
    // Only fixed, non-sensitive stage identifiers leave the helper.
    const stage=String(e.stdout||'').match(/ACL_STAGE:(identity|construct|apply|read|verify)(?:\r?\n|$)/)?.[1];
    throw new Error('Private audit ACL required ('+(stage||(e.killed?'timeout':'helper-failed'))+')');
  }
}
async function openPrivateFile(path,flags){
  const nofollow=constants.O_NOFOLLOW||0;
  let file,created=false;
  try{
    try{file=await open(path,flags|nofollow);}
    catch(e){
      if(e.code!=='ENOENT')throw e;
      file=await open(path,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|flags|nofollow,0o600);
      created=true;
    }
    const info=await file.stat();
    const named=await lstat(path);
    if(!info.isFile()||!named.isFile()||info.nlink!==1||named.dev!==info.dev||named.ino!==info.ino)
      throw new Error('Private audit file required');
    if(process.platform==='win32'){
      // Release the data handle before changing its Windows security descriptor.
      // The operator-owned directory and exclusive journal lock are required;
      // recheck the identity after reopening rather than trusting the pathname.
      await file.close();
      file=undefined;
      await verifyWindowsAcl(path,created);
      file=await open(path,(created?constants.O_RDWR:flags)|nofollow);
      const reopened=await file.stat();
      const current=await lstat(path);
      if(!reopened.isFile()||!current.isFile()||reopened.nlink!==1||current.dev!==info.dev||current.ino!==info.ino||reopened.dev!==info.dev||reopened.ino!==info.ino)
        throw new Error('Private audit file required');
    }else if((info.mode&0o077)!==0||info.uid!==process.getuid())throw new Error('Private audit file required');
    return {file,created};
  }catch(e){if(file)await file.close();throw e;}
}

// Single trusted writer, private operator-owned directory. A supplied external
// checkpoint is mandatory to verify before opening for append; omitted means
// legacy prefix-only verification, not rollback protection.
export async function openAuditJournal(path,{checkpoint,checkpointStore}={}){
  if(checkpoint!==undefined&&checkpointStore!==undefined)throw new Error('Choose one audit checkpoint source');
  if(!isAbsolute(path)) throw new Error('Absolute audit path required');
  path=join(await realpath(dirname(path)),basename(path));
  const lockPath=path+'.writer.lock';
  const saltPath=path+'.salt';
  // Fail closed after a crash: only an operator may remove a verified stale lock.
  // Exception: when the recorded holder is provably dead (ESRCH) AND the journal
  // still verifies intact, the stale lock is cleared automatically. A live holder,
  // an unreadable PID, or a corrupted journal all keep the lock (fail closed).
  const lock=await acquireLock(path,lockPath);
  let file, state, salt;
  async function release(){
    await lock.close();
    await unlink(lockPath);
  }
  try {
    await lock.writeFile(String(process.pid)+'\n');
    await lock.sync();
    // Per-journal random salt for argument digests. Stored beside the journal
    // with owner-only permissions. This is a correlation hash, not a MAC:
    // an attacker with filesystem access can recompute digests, but the journal
    // still never contains argument CONTENTS.
    const {file:sf,created:createdSalt}=await openPrivateFile(saltPath,constants.O_RDONLY);
    try{
      if(createdSalt){
        salt=randomBytes(32).toString('hex');
        await sf.writeFile(salt+'\n'); await sf.sync();
      }else salt=(await sf.readFile('utf8')).trim();
    }finally{await sf.close();}
    if(!/^[0-9a-f]{64}$/.test(salt)) throw new Error('Invalid audit salt');
    ({file}=await openPrivateFile(path,constants.O_RDWR|constants.O_APPEND));
    const raw=await file.readFile('utf8');
    const current=checkpointStore===undefined?checkpoint:await loadAuditCheckpoint(checkpointStore.path,checkpointStore);
    state=current===undefined?verifyJournal(raw):verifyAuditCheckpoint(raw,current);
  } catch(e){try{if(file) await file.close();}finally{await release();}throw e;}
  let queue=Promise.resolve(), closed=false, failed=false;
  return Object.freeze({
    append(event){
      if(closed) return Promise.reject(new Error('Audit closed'));
      const safe=clean(event);
      const work=queue.then(async()=>{
        if(failed) throw new Error('Audit writer failed');
        const body={sequence:state.count+1,previous:state.previous,event:safe};
        const hash=digest(JSON.stringify(body));
        try{await file.appendFile(JSON.stringify({...body,hash})+'\n','utf8');await file.sync();}
        catch(e){failed=true;throw e;}
        state={count:body.sequence,previous:hash};
      });
      queue=work.catch(()=>{});
      return work;
    },
    digestArgs(args){ return digest(salt+canonical(args)); },
    async close(){if(!closed){closed=true;await queue;try{await file.close();}finally{await release();}}}
  });
}
async function acquireLock(path,lockPath){
  for(let attempt=0;;attempt++){
    try{ return await open(lockPath,'wx',0o600); }
    catch(e){
      if(e.code!=='EEXIST' || attempt>0) throw e;
      let pid=NaN;
      try{ pid=parseInt((await readFile(lockPath,'utf8')).trim(),10); }catch{}
      if(!Number.isInteger(pid)||pid<=0) throw e;
      let alive=true;
      try{ process.kill(pid,0); }
      catch(err){
        if(err.code==='ESRCH') alive=false;
        else if(err.code!=='EPERM') throw e;
      }
      if(!alive){
        let intact=false;
        try{ verifyJournal(await readFile(path,'utf8')); intact=true; }catch{}
        if(intact){ await unlink(lockPath); continue; }
      }
      throw e;
    }
  }
}
