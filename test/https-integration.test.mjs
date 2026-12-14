import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import forge from 'node-forge';

const { pki } = forge;
const childPath = fileURLToPath(new URL('./https-integration.child.mjs', import.meta.url));
const TEST_TOKEN = 'integration-test-token-abc123';

// Self-signed CA. Node 26 requires an explicit issuer on the CA and
// SHA-256 signatures; forge defaults to an empty issuer and SHA-1.
function createCA(commonName) {
  const keys = pki.rsa.generateKeyPair({ bits: 2048 });
  const ca = pki.createCertificate();
  ca.publicKey = keys.publicKey;
  ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 86400000);
  ca.validity.notAfter = new Date(Date.now() + 86400000 * 365);
  ca.setSubject([{ name: 'commonName', value: commonName }]);
  ca.setIssuer(ca.subject.attributes);
  ca.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', digitalSignature: true, keyCertSign: true, cRLSign: true }
  ]);
  ca.sign(keys.privateKey, forge.md.sha256.create());
  return { ca, keys };
}

// Server certificate signed by the given CA, valid for 127.0.0.1 and localhost.
function issueLeaf(ca, caKeys, serial, { hostname = 'localhost', ip = '127.0.0.1', expired = false } = {}) {
  const keys = pki.rsa.generateKeyPair({ bits: 2048 });
  const leaf = pki.createCertificate();
  leaf.publicKey = keys.publicKey;
  leaf.serialNumber = serial;
  leaf.validity.notBefore = new Date(Date.now() - 86400000 * 3);
  leaf.validity.notAfter = new Date(Date.now() + (expired ? -86400000 : 86400000));
  leaf.setSubject([{ name: 'commonName', value: hostname }]);
  leaf.setIssuer(ca.subject.attributes);
  leaf.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [
      { type: 2, value: hostname },
      { type: 7, ip }
    ] }
  ]);
  leaf.sign(caKeys.privateKey, forge.md.sha256.create());
  return {
    keyPem: pki.privateKeyToPem(keys.privateKey),
    certPem: pki.certificateToPem(leaf)
  };
}

function generateCerts() {
  const trusted = createCA('OMH Test CA');
  const leaf = issueLeaf(trusted.ca, trusted.keys, '02');

  // Second, independent CA used by the negative TLS case. Its certificate is
  // well formed (issuer set, SHA-256, correct SANs); it must fail only because
  // the child does not trust this CA.
  const rogue = createCA('OMH Rogue Test CA');
  const rogueLeaf = issueLeaf(rogue.ca, rogue.keys, '03');

  const mismatch = issueLeaf(trusted.ca, trusted.keys, '04', { hostname: 'fixture.invalid', ip: '192.0.2.1' });
  const expired = issueLeaf(trusted.ca, trusted.keys, '05', { expired: true });
  const renewed = issueLeaf(trusted.ca, trusted.keys, '06');
  return {
    mismatch, expired, renewed,
    caPem: pki.certificateToPem(trusted.ca),
    keyPem: leaf.keyPem,
    certPem: leaf.certPem,
    rogueKeyPem: rogueLeaf.keyPem,
    rogueCertPem: rogueLeaf.certPem
  };
}

test('real-TLS HTTPS integration with SDK server, auth, cancel, redirect, session expiry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omh-https-'));
  try {
    const { caPem, keyPem, certPem, rogueKeyPem, rogueCertPem, mismatch, expired, renewed } = generateCerts();
    await writeFile(join(dir, 'ca.pem'), caPem);
    await writeFile(join(dir, 'server.key'), keyPem);
    await writeFile(join(dir, 'server.crt'), certPem);
    await writeFile(join(dir, 'rogue.key'), rogueKeyPem);
    await writeFile(join(dir, 'rogue.crt'), rogueCertPem);

    for (const [name, fixture] of Object.entries({ mismatch, expired, renewed })) {
      await writeFile(join(dir, `${name}.key`), fixture.keyPem);
      await writeFile(join(dir, `${name}.crt`), fixture.certPem);
    }

    // Trust the generated CA through NODE_EXTRA_CA_CERTS and leave certificate
    // verification enabled. Explicitly drop any ambient NODE_TLS_REJECT_UNAUTHORIZED
    // so the negative case actually proves trust is being enforced.
    const childEnv = { ...process.env, NODE_EXTRA_CA_CERTS: join(dir, 'ca.pem') };
    delete childEnv.NODE_TLS_REJECT_UNAUTHORIZED;

    const result = await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [childPath, dir, TEST_TOKEN], {
        env: childEnv,
        timeout: 45000,
        maxBuffer: 1024 * 1024
      }, (err, stdout, stderr) => {
        if (stderr) console.error('[child stderr]', stderr.slice(0, 500));
        resolve({ err, stdout, code: err?.code ?? 0 });
      });
    });

    console.log('[child stdout]', result.stdout);

    // Parse SUMMARY line — child exits 1 on internal test failures (expected),
    // so don't treat exit code as a hard error. Only fail if SUMMARY is missing (crash).
    const summaryLine = (result.stdout || '').split('\n').find(l => l.startsWith('SUMMARY '));
    assert.ok(summaryLine, `no SUMMARY line — child may have crashed: ${result.err?.message?.slice(0, 200) || 'unknown'}`);
    const summary = JSON.parse(summaryLine.slice('SUMMARY '.length));
    console.log('[summary]', JSON.stringify(summary, null, 2));

    assert.ok(summary.allPass, `some cases failed: ${summary.results.filter(r => !r.pass).map(r => r.name).join(', ')}`);
    assert.ok(summary.total >= 10, `expected >=10 cases, got ${summary.total}`);
    for (const [name, code] of [['hostname-mismatch-rejected', 'ERR_TLS_CERT_ALTNAME_INVALID'], ['expired-cert-rejected', 'CERT_HAS_EXPIRED']]) {
      const result = summary.results.find(r => r.name === name);
      assert.ok(result?.pass, `${name} must pass`);
      assert.ok(result.detail.includes(code), `${name} must report ${code}`);
    }
    assert.ok(summary.results.find(r => r.name === 'renewed-cert-accepted')?.pass);

    const abortCase = summary.results.find(r => r.name === 'abort-slow');
    assert.ok(abortCase?.pass, 'abort-slow must verify client timing and server cancellation');
    assert.match(abortCase.detail, /serverCancelledSeen=true/);

    const rogueCase = summary.results.find(r => r.name === 'untrusted-cert-rejected');
    assert.ok(rogueCase?.pass, 'untrusted-cert-rejected must reject the rogue CA');
    assert.match(rogueCase.detail, /UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_UNTRUSTED|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
