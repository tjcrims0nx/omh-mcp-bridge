// POSIX local storage preflight. Run as the actual unprivileged Bridge writer.
import { access, lstat, open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { createPublicKey } from 'node:crypto';
import { loadAuditCheckpoint, verifyAuditCheckpoint } from '../src/audit-journal.mjs';

function fail(code) { throw new Error(code); }
async function writable(path) {
  try { await access(path, constants.W_OK); return true; }
  catch (error) {
    if (['EROFS','EPERM','EACCES'].includes(error.code)) return false;
    fail('access-check');
  }
}
async function exactPath(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || path !== await realpath(path))
    fail('canonical-path-required');
  return path;
}
async function bounded(path, limit) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > limit) fail('file-size-or-type');
    const bytes = Buffer.allocUnsafe(stat.size+1);
    let next=0;
    while(next<bytes.length) {
      const {bytesRead}=await fd.read(bytes,next,bytes.length-next,next);
      if(!bytesRead)break;
      next+=bytesRead;
    }
    if(next!==stat.size)fail('file-changed');
    return bytes.subarray(0,next);
  } finally { await fd.close(); }
}

let stage='inputs';
try {
  const [journal, receipt, pem, journalId, signerText, ...extra] = process.argv.slice(2);
  const signer = Number(signerText), writer = process.getuid?.();
  if (process.platform !== 'linux' || !Number.isSafeInteger(signer) || signer<1 ||
    !writer || writer!==process.geteuid?.() || signer===writer ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(journalId || '') || extra.length) fail('inputs');
  stage='paths';
  for (const p of [journal,receipt,pem]) await exactPath(p);
  if(new Set([journal,receipt,pem]).size!==3)fail('overlap');
  const store=dirname(receipt);
  if(journal.startsWith(store+'/') || store===dirname(journal))fail('store-overlap');
  stage='ownership-and-access';
  const stat=await lstat(receipt), directory=await lstat(store), publicFile=await lstat(pem);
  if(!stat.isFile() || stat.nlink!==1 || !directory.isDirectory() ||
    stat.uid!==signer || directory.uid!==signer || !publicFile.isFile() || publicFile.nlink!==1 ||
    ![0,signer].includes(publicFile.uid) || await writable(receipt) || await writable(store) || await writable(pem))fail('not-read-only');
  // The writer must not be able to replace the trusted paths via any ancestor.
  // A root-owned sticky parent (e.g. /tmp for fixtures) protects a child owned
  // by its independent signer or root even when the parent itself is writable.
  for (const start of [store,pem]) {
    for (let child=start, parent=dirname(child); child!==parent; child=parent,parent=dirname(child)) {
      const [owner,base]=await Promise.all([lstat(child),lstat(parent)]);
      if(await writable(parent) && !(base.uid===0 && (base.mode&0o1000) && [0,signer].includes(owner.uid)))
        fail('replaceable-parent');
    }
  }
  stage='verify';
  const publicKey=createPublicKey(await bounded(pem,4096));
  if(publicKey.asymmetricKeyType!=='ed25519')fail('key-type');
  const checkpoint=await loadAuditCheckpoint(receipt,{journalId,publicKey});
  const raw=await bounded(journal,64*1024*1024);
  if(checkpoint.receipt?.count<1)fail('empty-receipt');
  verifyAuditCheckpoint(raw.toString('utf8'),checkpoint);
  console.log('PASS: Linux writer read-only receipt and trusted public key; nonempty signed checkpoint verified');
} catch {
  console.error('Audit deployment preflight failed at '+stage);
  process.exitCode=1;
}
