import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, writeFile, rm, unlink, rename, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicKey } from 'node:crypto';
import { openAuditJournal, publishAuditCheckpoint, verifyAuditCheckpoint } from '../src/audit-journal.mjs';

const journalId = 'linux-two-principal-fixture';
const [mode, root] = process.argv.slice(2);
const receipt = dir => join(dir, 'retained', 'latest.json');
const audit = dir => join(dir, 'writer', 'calls.jsonl');
const publicPath = dir => join(dir, 'public.pem');
const append = async (dir, checkpointStore) => {
  const writer = await openAuditJournal(audit(dir), { checkpointStore });
  try {
    await writer.append({ id: randomUUID(), tool: 'omjb_status', phase: 'completed', at: new Date().toISOString() });
  } finally { await writer.close(); }
};
const denied = { code: 'EACCES' };

async function writerPhase(dir, action) {
  assert.equal(process.getuid(), Number(process.env.OMH_FIXTURE_WRITER_UID));
  assert.notEqual(process.getuid(), Number(process.env.OMH_FIXTURE_SIGNER_UID));
  const store = { path: receipt(dir), journalId, publicKey: createPublicKey(await readFile(publicPath(dir))) };
  if (action === 'seed') return append(dir);
  if (action === 'missing') return assert.rejects(append(dir, store), { code: 'ENOENT' });
  assert.equal(action, 'guard');
  // Check the real permissions without relying on an application policy.
  await assert.rejects(open(store.path, 'r+'), denied);
  await assert.rejects(unlink(store.path), denied);
  const substitute = join(dir, 'writer', 'substitute');
  await writeFile(substitute, '{}');
  await assert.rejects(rename(substitute, store.path), denied);
  await assert.rejects(open(join(dir, 'retained', 'other.json'), 'wx'), denied);
  await append(dir, store);
}

async function operator() {
  assert.equal(process.platform, 'linux');
  const signerUid = process.getuid();
  const writerUid = Number(execFileSync('id', ['-u', 'nobody'], {encoding:'utf8'}).trim());
  assert.ok(Number.isInteger(writerUid) && writerUid > 0 && signerUid > 0 && writerUid !== signerUid);
  const dir = await mkdtemp(join(tmpdir(), 'omh-receipt-acl-'));
  const sudo = args => execFileSync('sudo', ['-n', ...args], {stdio:['ignore','pipe','pipe']});
  let stage = 'setup';
  try {
    await chmod(dir, 0o755);
    for (const name of ['retained','src','scripts']) await mkdir(join(dir,name), {mode:0o755});
    await copyFile(fileURLToPath(new URL('../src/audit-journal.mjs',import.meta.url)), join(dir,'src','audit-journal.mjs'));
    await copyFile(fileURLToPath(import.meta.url), join(dir,'scripts','verify-independent-receipt.mjs'));
    sudo(['install','-d','-m','0700','-o','nobody',join(dir,'writer')]);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    await writeFile(publicPath(dir), publicKey.export({type:'spki',format:'pem'}), {mode:0o644});
    const receiptBytes = () => readFile(receipt(dir));
    const preflight = (status, trust = publicPath(dir)) => {
      const result = spawnSync('sudo', ['-n','-u','nobody','--',process.execPath,
        join(dir,'scripts','audit-operator-preflight.mjs'), audit(dir), receipt(dir), trust, journalId, String(signerUid)],
        {encoding:'utf8', timeout:20000});
      assert.equal(result.status,status);
      assert.match(result.stdout+result.stderr,status===0 ? /^PASS: Linux writer read-only receipt and trusted public key; nonempty signed checkpoint verified\n$/ : /^Audit deployment preflight failed at (paths|ownership-and-access|verify)\n$/);
    };
    await copyFile(fileURLToPath(new URL('./audit-operator-preflight.mjs',import.meta.url)), join(dir,'scripts','audit-operator-preflight.mjs'));
    const phase = action => {
      const result = spawnSync('sudo', ['-n','-u','nobody','--','env',
        'OMH_FIXTURE_WRITER_UID='+writerUid,'OMH_FIXTURE_SIGNER_UID='+signerUid,
        process.execPath,join(dir,'scripts','verify-independent-receipt.mjs'),'writer',dir,action],
        {stdio:['ignore','pipe','pipe'],timeout:20000});
      assert.equal(result.status, 0);
      assert.equal(result.stdout.length + result.stderr.length, 0, 'Writer must not print receipt information');
    };
    // Fixture administrator transfers a closed snapshot to the signer. Only
    // this test orchestrator has sudo; the writer process never uses it.
    const snapshot = () => sudo(['-u','nobody','--','cat',audit(dir)]).toString('utf8');
    const publish = async (raw, initialize=false) => {
      const value = await publishAuditCheckpoint(receipt(dir), raw, { journalId, privateKey, initialize });
      // The publisher stages files 0600. The operator grants this public fixture
      // receipt read-only access; the private key stays in signer memory.
      await chmod(receipt(dir), 0o644);
      return value;
    };
    stage = 'seed-and-deny-missing';
    phase('seed');
    const first = snapshot();
    phase('missing');
    preflight(1);
    assert.equal(snapshot(), first);
    stage = 'publish-and-enforce';
    const one = await publish(first, true);
    const oneBytes = await receiptBytes();
    preflight(0);
    const wrong = join(dir,'wrong.pem');
    await writeFile(wrong, generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}), {mode:0o644});
    preflight(1, wrong);
    await chmod(receipt(dir),0o666);
    preflight(1);
    await chmod(receipt(dir),0o644);
    phase('guard');
    assert.deepEqual(await receiptBytes(), oneBytes);
    const second = snapshot();
    assert.equal(verifyAuditCheckpoint(second, { journalId, publicKey, receipt:one }).count, 2);
    stage = 'rotate-and-reject-rollback';
    const two = await publish(second);
    assert.equal(two.count, 2);
    await assert.rejects(publish(first), /rollback/);
    preflight(0);
    const twoBytes = await receiptBytes();
    phase('guard');
    assert.deepEqual(await receiptBytes(), twoBytes);
    assert.equal(verifyAuditCheckpoint(snapshot(), { journalId, publicKey, receipt:two }).count, 3);
    console.log('PASS: operator preflight accepted valid and rotated receipts and rejected missing, wrong-key and writable receipts');
    console.log('PASS: separate Linux signer and writer, receipt read only, valid rotation and rollback refusal; writer output empty');
  } catch {
    console.error('Independent receipt fixture failed at '+stage);
    process.exitCode=1;
  } finally {
    sudo(['rm','-rf','--',dir]);
  }
}

if (mode === 'writer') {
  try { await writerPhase(root, process.argv[4]); }
  catch { process.exitCode = 1; }
} else {
  try { await operator(); }
  catch { console.error('Independent receipt fixture setup or cleanup failed'); process.exitCode=1; }
}
