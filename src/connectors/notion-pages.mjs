import { randomBytes } from 'node:crypto';

// Keep this adapter in the confidential host process, not the renderer or MCP tool registry.
const ORIGIN = 'https://api.notion.com';
const VERSION = '2026-12-01';
const ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const TEXT_BLOCKS = new Set(['paragraph', 'heading_1', 'heading_2', 'heading_3',
  'bulleted_list_item', 'numbered_list_item', 'quote', 'to_do', 'callout', 'toggle', 'code']);
const fail = (code) => { throw new Error('notion:' + code); };
const opaque = (s, max = 8192) => typeof s === 'string' && s.length > 0 &&
  s.length <= max && /^[\x21-\x7e]+$/.test(s);
function pageID(s) {
  if (typeof s !== 'string' || !ID.test(s)) fail('invalid-page-id');
  return s.replaceAll('-', '').toLowerCase().replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}

function callbackBase(value) {
  let u;
  try { u = new URL(value); } catch { fail('invalid-callback'); }
  if (u.username || u.password || u.search || u.hash ||
      !(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.port))) {
    fail('invalid-callback');
  }
  return u.href;
}

// Only this module's constant routes call this helper; no user URI/headers API.
async function request(fetchImpl, path, authorization, method, body, signal, cap) {
  let res;
  try {
    res = await fetchImpl(ORIGIN + path, { method, redirect: 'error', credentials: 'omit',
      cache: 'no-store', signal,
      headers: { Accept: 'application/json', 'Notion-Version': VERSION, Authorization: authorization,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch { fail(signal.aborted ? 'cancelled-or-timed-out' : 'connection-failed'); }
  const discard = () => { if (res.body) void res.body.cancel().catch(() => {}); };
  if (res.status !== 200 || res.redirected) {
    discard();
    const status = [400, 401, 403, 404, 429, 503].includes(res.status) ? res.status : 'unexpected';
    fail('http-' + status);
  }
  if (Number(res.headers.get('content-length') || 0) > cap || !res.body ||
      res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    discard(); fail('invalid-response');
  }
  const reader = res.body.getReader();
  let n = 0;
  const parts = [];
  try {
    while (true) {
      if (signal.aborted) fail('cancelled');
      const part = await reader.read();
      if (part.done) break;
      n += part.value.byteLength;
      if (n > cap) { void reader.cancel().catch(() => {}); fail('oversized'); }
      parts.push(Buffer.from(part.value));
    }
    if (signal.aborted) fail('cancelled');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, n)));
  } catch { fail('invalid-or-incomplete-response'); }
  finally { reader.releaseLock(); }
}

function plain(rich, limit) {
  if (!Array.isArray(rich)) return { text: '', partial: true };
  let text = '', partial = false;
  for (const run of rich) {
    if (run?.type !== 'text' || typeof run?.text?.content !== 'string') { partial = true; continue; }
    const s = run.text.content.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '');
    partial ||= s !== run.text.content;
    const room = limit - text.length;
    if (s.length > room) partial = true;
    text += s.slice(0, room);
  }
  // Clip a trailing UTF-16 high surrogate rather than returning a split Unicode character.
  return { text: text.replace(/[\uD800-\uDBFF]$/u, ''), partial };
}

export function createNotionPageConnector({ clientId, clientSecret, redirectUri,
  fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  if (!opaque(clientId, 256) || clientId.includes(':') || !opaque(clientSecret) ||
      typeof fetchImpl !== 'function' || typeof now !== 'function') fail('invalid-config');
  const base = callbackBase(redirectUri);
  const basic = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  let pending, grant, selected, active, epoch = 0;
  const status = () => Object.freeze({ provider: 'notion', connected: !!grant,
    awaitingConsent: !!pending && pending.expires > now(), hasSelectedPage: !!selected });
  function reset() {
    epoch++;
    pending = grant = selected = undefined;
    active?.abort();
    active = undefined;
  }
  async function operation(fn) {
    if (active) fail('busy');
    const e = epoch, ctr = active = new AbortController();
    const signal = AbortSignal.any([ctr.signal, AbortSignal.timeout(15000)]);
    const check = () => { if (e !== epoch || signal.aborted) fail('cancelled-or-timed-out'); };
    try { const out = await fn(signal, check); check(); return out; }
    finally { if (active === ctr) active = undefined; }
  }
  function parseGrant(reply) {
    if (!opaque(reply?.access_token) || (reply.refresh_token !== null && !opaque(reply.refresh_token)) ||
        reply.token_type !== 'bearer') fail('invalid-grant');
    return { access: reply.access_token, refresh: reply.refresh_token };
  }
  function beginAuthorization() {
    if (grant || active) fail('already-connected-or-busy');
    pending = { state: randomBytes(32).toString('base64url'), expires: now() + 5*60_000 };
    const u = new URL(ORIGIN + '/v1/oauth/authorize');
    u.search = new URLSearchParams({ client_id: clientId, owner: 'user', response_type: 'code',
      redirect_uri: base, state: pending.state }).toString();
    return u.href;
  }
  async function finishAuthorization(value) {
    let u;
    try { u = new URL(value); } catch { fail('invalid-callback'); }
    const p = u.searchParams, received = p.get('state');
    if (u.username || u.password || u.hash || !pending || pending.expires <= now() ||
        u.origin + u.pathname !== base || p.getAll('state').length !== 1 || received !== pending.state)
      fail('invalid-callback');
    pending = undefined; // A matching state is consumed even on denial, timeout, or failed exchange.
    if (p.has('error')) fail('consent-denied');
    const code = p.get('code');
    if (p.getAll('code').length !== 1 || !opaque(code, 2048)) fail('invalid-code');
    return operation(async (sig, check) => {
      const response = await request(fetchImpl, '/v1/oauth/token', basic, 'POST',
        { grant_type: 'authorization_code', code, redirect_uri: base }, sig, 32_768);
      check();
      grant = parseGrant(response);
      return status();
    });
  }
  async function refreshAuthorization() {
    if (!grant) fail('disconnected');
    if (!grant.refresh) fail('reconnect-required');
    return operation(async (sig, check) => {
      const response = await request(fetchImpl, '/v1/oauth/token', basic, 'POST',
        { grant_type: 'refresh_token', refresh_token: grant.refresh }, sig, 32_768);
      check(); grant = parseGrant(response); return status();
    });
  }
  function selectPage(id) {
    if (!grant || active) fail('disconnected-or-busy');
    selected = pageID(id);
    return status(); // No I/O. Only trusted user interface should call this on explicit selection.
  }
  async function readSelectedPage() {
    if (!grant || !selected) fail('select-a-shared-page');
    const id = selected, bearer = 'Bearer ' + grant.access;
    return operation(async (sig, check) => {
      const page = await request(fetchImpl, '/v1/pages/' + id, bearer, 'GET', undefined, sig, 262144);
      check();
      if (page?.object !== 'page' || pageID(page.id) !== id || page.archived || page.in_trash ||
          !page.properties || typeof page.properties !== 'object') fail('invalid-page');
      const title = plain(Object.values(page.properties).find(p => p?.type === 'title')?.title, 1024);
      const blocks = await request(fetchImpl, '/v1/blocks/' + id + '/children?page_size=25',
        bearer, 'GET', undefined, sig, 262144);
      check();
      if (blocks?.object !== 'list' || !Array.isArray(blocks.results) || blocks.results.length > 25 ||
          typeof blocks.has_more !== 'boolean') fail('invalid-block-list');
      const lines = []; let remaining = 16384, partial = title.partial || blocks.has_more;
      for (const b of blocks.results) {
        if (b?.object !== 'block') fail('invalid-block');
        if (!['page_id','block_id'].includes(b.parent?.type) || pageID(b.parent[b.parent.type]) !== id)
          fail('invalid-block-parent');
        if (b.has_children) partial = true; // Never follow child blocks or pages.
        if (!TEXT_BLOCKS.has(b.type) || b.archived || b.in_trash || remaining <= 0) { partial = true; continue; }
        const sep = lines.length ? 1 : 0;
        const line = plain(b[b.type]?.rich_text, Math.max(0, remaining - sep));
        partial ||= line.partial;
        if (line.text) { lines.push(line.text); remaining -= sep + line.text.length; }
      }
      return Object.freeze({ provider: 'notion', pageId: id, title: title.text, text: lines.join('\n'), partial });
    });
  }
  async function disconnect() {
    const token = grant?.access;
    const interrupted = !!active;
    reset();
    if (!token) return { disconnected: true, revocation: interrupted ? 'unconfirmed' : 'not-applicable' };
    try {
      await request(fetchImpl, '/v1/oauth/revoke', basic, 'POST', { token }, AbortSignal.timeout(10000), 32768);
      return { disconnected: true, revocation: interrupted ? 'unconfirmed' : 'confirmed' };
    } catch { return { disconnected: true, revocation: 'unconfirmed' }; }
  }
  return Object.freeze({ status, beginAuthorization, finishAuthorization, refreshAuthorization,
    selectPage, readSelectedPage, disconnect });
}
