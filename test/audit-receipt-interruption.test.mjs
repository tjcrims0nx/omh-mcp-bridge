import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAuditJournal, publishAuditCheckpoint } from '../src/audit-journal.mjs';

const moduleUrl = new URL('../src/audit-journal.mjs', import.meta.url).href;
const child = `
  import assert from 'node:assert/strict';
  import fs from 'node:fs/promises';
  import { syncBuiltinESMExports } from 'node:module';
  import { createPrivateKey, createPublicKey } from 'node:crypto';
  const { mode, receiptPath, journalId, before, after, privatePem, publicPem, expectedCount } = JSON.parse(await new Promise(resolve => {
    let data = '';
    process.stdin.setEncoding('utf8').on('data', chunk => { data += chunk; }).on('end', () => resolve(data));
  }));
  if (mode === 'interrupt') {
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (to !== receiptPath) return rename(from, to);
      const staged = JSON.parse(await fs.readFile(from, 'utf8'));
      assert.equal(staged.count, 2);
      assert.equal(typeof staged.signature, 'string');
      process.exit(73); // Exit without executing the publisher's finally blocks.
    };
    syncBuiltinESMExports();
  }
  const { publishAuditCheckpoint, loadAuditCheckpoint, verifyAuditCheckpoint } = await import(${JSON.stringify(moduleUrl)});
  if (mode === 'verify') {
    const publicKey = createPublicKey(publicPem);
    const checkpoint = await loadAuditCheckpoint(receiptPath, { journalId, publicKey });
    assert.equal(checkpoint.receipt.count, expectedCount);
    assert.equal(verifyAuditCheckpoint(after, checkpoint).count, 2);
    if (expectedCount === 2) assert.throws(() => verifyAuditCheckpoint(before, checkpoint), /rollback/);
  } else {
    const privateKey = createPrivateKey(privatePem);
    if (mode === 'locked') {
      await assert.rejects(publishAuditCheckpoint(receiptPath, after, { journalId, privateKey }), { code: 'EEXIST' });
    } else {
      const receipt = await publishAuditCheckpoint(receiptPath, after, { journalId, privateKey });
      assert.equal(receipt.count, 2);
    }
  }
`;

test('interrupted signed receipt replacement preserves the prior receipt across process restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omh-receipt-interrupt-'));
  try {
    const path = join(root, 'audit.jsonl');
    const receiptPath = join(await realpath(root), 'latest.json');
    const journalId = 'interrupt-test';
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const append = async () => {
      const journal = await openAuditJournal(path);
      try { await journal.append({ id: randomUUID(), tool: 'omjb_status', phase: 'completed', at: new Date().toISOString() }); }
      finally { await journal.close(); }
      return readFile(path, 'utf8');
    };
    const before = await append();
    assert.equal((await publishAuditCheckpoint(receiptPath, before, { journalId, privateKey, initialize: true })).count, 1);
    const retained = await readFile(receiptPath, 'utf8');
    const after = await append();
    const run = (mode, status, expectedCount) => {
      const writer = mode !== 'verify';
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], {
        input: JSON.stringify({ mode, receiptPath, journalId, before, after, expectedCount,
          ...(writer ? { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
            : { publicPem: publicKey.export({ type: 'spki', format: 'pem' }) }) }),
        encoding: 'utf8',
        timeout: 15_000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stderr);
    };
    run('interrupt', 73);
    assert.equal(await readFile(receiptPath, 'utf8'), retained);
    run('verify', 0, 1);
    run('locked', 0);
    assert.equal(await readFile(receiptPath, 'utf8'), retained);
    const staged = (await readdir(root)).filter(name => /^latest\.json\.[a-f0-9]{32}\.tmp$/.test(name));
    assert.equal(staged.length, 1);
    // The test owns the disposable store and has proved the interrupted child exited.
    await rm(join(root, staged[0]));
    await rm(receiptPath + '.publish.lock');
    run('recover', 0);
    run('verify', 0, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
