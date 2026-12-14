#!/usr/bin/env node
/**
 * Child process for https-integration.test.mjs.
 * Runs a real HTTPS server (SDK StreamableHTTPServerTransport + McpServer)
 * and client sub-cases against it. Expects NODE_EXTRA_CA_CERTS to be set
 * by the parent so global fetch trusts the test CA.
 *
 * Usage: node test/https-integration.child.mjs <tmpdir> <token>
 * Output: per-case lines + final JSON summary line.
 * Exit 0 if all pass, 1 otherwise.
 */
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createHttpsTransport, createPinnedFetch } from '../src/https-transport.mjs';

const [tmpdir, token] = process.argv.slice(2);
if (!tmpdir || !token) { console.error('usage: child.mjs <tmpdir> <token>'); process.exit(2); }

const key = readFileSync(`${tmpdir}/server.key`);
const cert = readFileSync(`${tmpdir}/server.crt`);

const results = [];
let allPass = true;
function report(name, pass, detail = '') {
  results.push({ name, pass, detail });
  if (!pass) allPass = false;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
}

// ── Session tracking ──
const sessions = new Map(); // sessionId -> { transport, server }
let lastSessionId = null;
let serverCancelledSeen = false;

function createMcpServer() {
  const server = new McpServer({ name: 'test-evidence', version: '0.1.0' });
  server.registerTool('echo', {
    description: 'Echo input back',
    inputSchema: {}
  }, async (args) => ({
    content: [{ type: 'text', text: JSON.stringify(args) }]
  }));
  server.registerTool('slow', {
    description: 'Slow tool (3s, abort-aware)',
    inputSchema: {}
  }, async (args, extra) => {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        resolve({ content: [{ type: 'text', text: JSON.stringify({ done: true }) }] });
      }, 3000);
      if (extra?.signal) {
        extra.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          serverCancelledSeen = true;
          reject(new Error('cancelled'));
        }, { once: true });
      }
    });
  });
  server.registerTool('boom', {
    description: 'Always throws',
    inputSchema: {}
  }, async () => { throw new Error('boom-error'); });
  return server;
}

// ── HTTPS server ──
const server = https.createServer({ key, cert }, async (req, res) => {
  const url = new URL(req.url, 'https://localhost');

  // Redirect route
  if (url.pathname === '/redirect') {
    res.writeHead(302, { Location: 'https://example.com/elsewhere' });
    res.end();
    return;
  }

  // Admin: drop last session
  if (url.pathname === '/admin/drop' && req.method === 'POST') {
    if (lastSessionId && sessions.has(lastSessionId)) {
      const s = sessions.get(lastSessionId);
      await s.transport.close().catch(() => {});
      sessions.delete(lastSessionId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ dropped: lastSessionId }));
      lastSessionId = null;
    } else {
      res.writeHead(404); res.end(JSON.stringify({ error: 'no session' }));
    }
    return;
  }

  // MCP route
  if (url.pathname === '/mcp') {
    // Auth check
    const auth = req.headers['authorization'];
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    const sessionId = req.headers['mcp-session-id'];
    let transport;

    if (sessionId && sessions.has(sessionId)) {
      transport = sessions.get(sessionId).transport;
    } else if (!sessionId) {
      // New session
      const t = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          sessions.set(sid, { transport: t, server: mcpSrv });
          lastSessionId = sid;
        }
      });
      const mcpSrv = createMcpServer();
      await mcpSrv.connect(t);
      transport = t;
    } else {
      // Unknown session
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Session not found' }));
      return;
    }

    await transport.handleRequest(req, res);
    return;
  }

  res.writeHead(404); res.end();
});

// Wait for server to listen
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `https://127.0.0.1:${port}`;
console.log(`Server listening on ${baseUrl}`);

// ── Test cases ──

// Case 1: Wrong token → reject
try {
  const badTransport = createHttpsTransport({ endpoint: `${baseUrl}/mcp`, token: 'wrong-token' });
  const badClient = new Client({ name: 'test', version: '0.0.1' });
  await badClient.connect(badTransport);
  report('wrong-token-rejected', false, 'should have thrown');
  await badClient.close().catch(() => {});
} catch (e) {
  report('wrong-token-rejected', true, e.message?.slice(0, 60));
}

// Case 2: Right token → initialize + listTools + callTool(echo)
try {
  const t = createHttpsTransport({ endpoint: `${baseUrl}/mcp`, token });
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(t);
  const tools = await client.listTools();
  const toolNames = tools.tools.map(x => x.name).sort();
  const echoResult = await client.callTool({ name: 'echo', arguments: {} });
  const echoOk = !echoResult.isError;
  report('correct-token-roundtrip', echoOk && toolNames.length >= 3,
    `tools=${toolNames.join(',')}, echo=${echoOk}`);
  await client.close().catch(() => {});
} catch (e) {
  report('correct-token-roundtrip', false, e.message?.slice(0, 80));
}

// Case 3: Abort slow tool → client rejects, server sees cancel
try {
  const t = createHttpsTransport({ endpoint: `${baseUrl}/mcp`, token });
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(t);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 150);
  const start = Date.now();
  try {
    await client.callTool({ name: 'slow', arguments: {} }, undefined, { signal: ac.signal });
    report('abort-slow', false, 'tool completed instead of aborting');
  } catch (e) {
    const elapsed = Date.now() - start;
    // Wait (bounded) for the server's abort notification to be observed. A fixed
    // sleep can race the notification; the case must prove both client timing
    // and that the server actually saw the cancellation.
    const waitStart = Date.now();
    while (!serverCancelledSeen && Date.now() - waitStart < 2000) {
      await new Promise(r => setTimeout(r, 25));
    }
    const serverObserved = serverCancelledSeen;
    report('abort-slow', elapsed < 2500 && serverObserved,
      `aborted in ${elapsed}ms, serverCancelledSeen=${serverObserved}`);
  }
  await client.close().catch(() => {});
} catch (e) {
  report('abort-slow', false, e.message?.slice(0, 80));
}

// Case 4: Redirect endpoint → throws
try {
  const t = createHttpsTransport({ endpoint: `${baseUrl}/redirect`, token });
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(t);
  report('redirect-rejected', false, 'should have thrown on 302');
  await client.close().catch(() => {});
} catch (e) {
  report('redirect-rejected', true, e.message?.slice(0, 60));
}

// Case 5: Drop session → old client fails, new client works
try {
  const t = createHttpsTransport({ endpoint: `${baseUrl}/mcp`, token });
  const client = new Client({ name: 'test', version: '0.0.1' });
  await client.connect(t);
  // Drop the session via admin
  const dropRes = await fetch(`${baseUrl}/admin/drop`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const dropOk = dropRes.ok;
  // Old client should fail on next call
  let oldFailed = false;
  try {
    await client.callTool({ name: 'echo', arguments: { x: 1 } });
  } catch { oldFailed = true; }
  await client.close().catch(() => {});
  // New client should work
  const t2 = createHttpsTransport({ endpoint: `${baseUrl}/mcp`, token });
  const client2 = new Client({ name: 'test2', version: '0.0.1' });
  await client2.connect(t2);
  const tools2 = await client2.listTools();
  const newOk = tools2.tools.length >= 3;
  await client2.close().catch(() => {});
  report('drop-session', dropOk && oldFailed && newOk,
    `drop=${dropOk}, oldFailed=${oldFailed}, newOk=${newOk}`);
} catch (e) {
  report('drop-session', false, e.message?.slice(0, 80));
}

// Case 6: createPinnedFetch rejects foreign URLs (pure unit, no server)
try {
  const pinned = createPinnedFetch(`${baseUrl}/mcp`);
  let threw = false;
  try { pinned('https://evil.com/mcp', {}); } catch { threw = true; }
  const pathThrew = false;
  try { pinned('https://evil.com/other', {}); } catch { /* expected */ }
  let pathThrew2 = false;
  try { pinned(`${baseUrl}/other`, {}); } catch { pathThrew2 = true; }
  report('pinned-fetch-rejects-foreign', threw && pathThrew2,
    `offOrigin=${threw}, wrongPath=${pathThrew2}`);
} catch (e) {
  report('pinned-fetch-rejects-foreign', false, e.message?.slice(0, 60));
}

// Case 7: A certificate from a CA not in NODE_EXTRA_CA_CERTS must be rejected.
// The rogue cert is otherwise well formed (valid issuer, SHA-256, correct SANs),
// so failure here proves TLS chain validation is active, not that the cert is bad.
let rogueServer;
try {
  const rogueKey = readFileSync(`${tmpdir}/rogue.key`);
  const rogueCert = readFileSync(`${tmpdir}/rogue.crt`);
  rogueServer = https.createServer({ key: rogueKey, cert: rogueCert }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise((resolve, reject) => {
    rogueServer.once('error', reject);
    rogueServer.listen(0, '127.0.0.1', resolve);
  });
  const rogueUrl = `https://127.0.0.1:${rogueServer.address().port}/`;
  let connected = false;
  let rejectionCode = null;
  try {
    const res = await fetch(rogueUrl, { signal: AbortSignal.timeout(5000) });
    await res.text();
    connected = true;
  } catch (e) {
    rejectionCode = e.cause?.code || e.code || null;
  }
  const trustFailureCodes = new Set([
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'CERT_UNTRUSTED',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT'
  ]);
  const rejectedForTrust = !connected && trustFailureCodes.has(rejectionCode);
  report('untrusted-cert-rejected', rejectedForTrust,
    rejectedForTrust
      ? `rejected untrusted CA as expected (${rejectionCode})`
      : `unexpected result: connected=${connected}, code=${rejectionCode ?? 'none'}`);
} catch (e) {
  report('untrusted-cert-rejected', false, e.message?.slice(0, 80));
} finally {
  if (rogueServer?.listening) {
    await new Promise(resolve => rogueServer.close(resolve));
  }
}

// Certificate lifecycle fixtures use the same trusted CA and loopback
// destination. Require the exact TLS rejection reason, not any failure.
for (const [fixture, name, expected] of [
  ['mismatch', 'hostname-mismatch-rejected', 'ERR_TLS_CERT_ALTNAME_INVALID'],
  ['expired', 'expired-cert-rejected', 'CERT_HAS_EXPIRED'],
  ['renewed', 'renewed-cert-accepted', null]
]) {
  let local;
  let requests = 0;
  try {
    local = https.createServer({
      key: readFileSync(`${tmpdir}/${fixture}.key`),
      cert: readFileSync(`${tmpdir}/${fixture}.crt`)
    }, (req, res) => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{"ok":true}');
    });
    await new Promise((resolve, reject) => {
      local.once('error', reject);
      local.listen(0, '127.0.0.1', resolve);
    });
    const endpoint = `https://127.0.0.1:${local.address().port}/mcp`;
    let accepted = false;
    let code = null;
    try {
      const response = await createPinnedFetch(endpoint)(endpoint, {
        method: 'POST', signal: AbortSignal.timeout(5000)
      });
      accepted = response.status === 200 && (await response.json()).ok === true;
    } catch (e) {
      code = e.cause?.code || e.code || null;
    }
    const pass = expected === null
      ? accepted && requests === 1
      : !accepted && code === expected && requests === 0;
    report(name, pass, `accepted=${accepted}, code=${code}, requests=${requests}`);
  } catch (e) {
    report(name, false, e.message?.slice(0, 80));
  } finally {
    if (local?.listening) {
      local.closeAllConnections();
      await new Promise(resolve => local.close(resolve));
    }
  }
}

// ── Cleanup + summary ──
for (const [, s] of sessions) {
  await s.transport.close().catch(() => {});
}
server.close();

console.log('SUMMARY ' + JSON.stringify({ allPass, total: results.length, passed: results.filter(r => r.pass).length, results }));
process.exit(allPass ? 0 : 1);
