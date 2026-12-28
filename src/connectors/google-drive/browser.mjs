// Browser operator adapter. Do not import into privileged Electron/Node renderers.
// Deliberately no automatic startup, storage, arbitrary URLs, or dynamic tool registration.
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DOC = 'application/vnd.google-apps.document';
const MAX_TEXT = 256 * 1024;
const ROOT = 'https://www.googleapis.com/drive/v3/files/';

const failure = code => Object.assign(new Error(code), { code });
function rejectUnless(condition, code) { if (!condition) throw failure(code); }

// Separate from connect(): credentials / OAuth prompts are requested only from a user gesture.
let loader;
export function prepareGoogleDriveSDKs() {
  if (loader) return loader;
  const load = url => new Promise((resolve, reject) => {
    const node = document.createElement('script');
    node.src = url; node.async = true;
    const timer = setTimeout(() => { cleanup(); node.remove(); reject(failure('SDK_TIMEOUT')); }, 30000);
    function cleanup() { clearTimeout(timer); node.onload = node.onerror = null; }
    node.onload = () => { cleanup(); resolve(); };
    node.onerror = () => { cleanup(); node.remove(); reject(failure('SDK_UNAVAILABLE')); };
    document.head.append(node);
  });
  loader = Promise.all([
    globalThis.google?.accounts?.oauth2 ? undefined : load('https://accounts.google.com/gsi/client'),
    globalThis.gapi?.load ? undefined : load('https://apis.google.com/js/api.js'),
  ]).then(() => new Promise((resolve, reject) => {
    globalThis.gapi.load('picker', { callback: resolve, onerror: () => reject(failure('SDK_UNAVAILABLE')),
      timeout: 30000, ontimeout: () => reject(failure('SDK_TIMEOUT')) });
  })).then(() => undefined).catch(() => { loader = undefined; throw failure('SDK_UNAVAILABLE'); });
  return loader;
}

// Only public OAuth web client ID, numeric Cloud project ID and restricted Picker browser key.
export function createGoogleDriveConnector({clientId, projectNumber, pickerKey}, host = {}) {
  rejectUnless(typeof clientId === 'string' && /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId) &&
    typeof projectNumber === 'string' && /^[0-9]{1,25}$/.test(projectNumber) && clientId.startsWith(projectNumber+'-') &&
    typeof pickerKey === 'string' && /^[a-zA-Z0-9_-]{12,150}$/.test(pickerKey), 'INVALID_CLIENT_CONFIG');
  // host injection is for trusted host/test dependencies ONLY; never accept from model/remote config.
  const oauth = host.oauth ?? globalThis.google?.accounts?.oauth2;
  const picker = host.picker ?? globalThis.google?.picker;
  const fetcher = host.fetch ?? globalThis.fetch?.bind(globalThis);
  const now = host.now ?? Date.now;
  rejectUnless(oauth?.initTokenClient && picker?.PickerBuilder && fetcher, 'SDK_UNAVAILABLE');
  const scheduleExpiry = host.scheduleExpiry ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelExpiry = host.cancelExpiry ?? (id => clearTimeout(id));
  let token, deadline = 0, chosen, active, epoch = 0, expiryTimer;


  function clear() {
    ++epoch; token = undefined; chosen = undefined; deadline = 0;
    if (expiryTimer !== undefined) { cancelExpiry(expiryTimer); expiryTimer = undefined; }
    const prev = active; active = undefined; prev?.abort();
  }
  function expire() {
    clear(); // invalidate in-flight reads and picker results before the host redraws
    host.onExpired?.();
  }
  function current() {
    if (token && now() >= deadline) expire();
    return Boolean(token);
  }
  function state() {
    return Object.freeze({connected: current(), selected: Boolean(chosen), busy: Boolean(active)});
  }
  function begin() {
    rejectUnless(!active, 'BUSY');
    const controller = new AbortController(); active = controller;
    return { controller, number: epoch };
  }
  function finish(job) { if (active === job.controller) active = undefined; }
  function verify(job) {
    rejectUnless(job.number === epoch && !job.controller.signal.aborted && current(), 'SESSION_ENDED');
  }
  // Set up SDK popup/picker synchronously within the initiating click.
  function interaction(job, start, timeout = 180000) {
    return new Promise((resolve, reject) => {
      const signal = job.controller.signal;
      const settle = (fn, value) => {
        if (settled) return; settled = true; clearTimeout(timer);
        signal.removeEventListener('abort', stop); fn(value);
      };
      let settled = false;
      const stop = () => settle(reject, failure('CANCELLED'));
      const timer = setTimeout(() => settle(reject, failure('INTERACTION_TIMEOUT')), timeout);
      signal.addEventListener('abort', stop, { once:true });
      try { start(value => settle(resolve, value), () => settle(reject, failure('CONSENT_OR_SELECTION_FAILED'))); }
      catch { settle(reject, failure('PROVIDER_UNAVAILABLE')); }
    });
  }
  async function connect() {
    rejectUnless(!current(), 'ALREADY_CONNECTED');
    const job = begin();
    try {
      const response = await interaction(job, (ok, no) => {
        const client = oauth.initTokenClient({client_id:clientId, scope:DRIVE_SCOPE,
          include_granted_scopes:false, prompt:'select_account consent', callback: ok, error_callback:no});
        client.requestAccessToken();
      });
      rejectUnless(epoch === job.number && !job.controller.signal.aborted, 'SESSION_ENDED');
      const seconds = Number(response?.expires_in);
      rejectUnless(!response?.error && response?.token_type?.toLowerCase() === 'bearer' &&
        response?.scope === DRIVE_SCOPE && Number.isFinite(seconds) && seconds > 30 &&
        typeof response.access_token === 'string' && /^[\x21-\x7e]{1,8192}$/.test(response.access_token), 'CONSENT_REJECTED');
      const lifetime = (Math.min(seconds,3600)-15)*1000;
      token = response.access_token; deadline = now() + lifetime;
      const generation = epoch;
      expiryTimer = scheduleExpiry(() => {
        if (token && generation === epoch) expire();
      }, lifetime);
    } finally { finish(job); }
    return state();
  }
  async function choose() {
    rejectUnless(current(), 'NOT_CONNECTED'); const job = begin(); chosen = undefined;
    let dialog;
    try {
      const selection = await interaction(job,(ok,no) => {
        const view = new picker.DocsView(picker.ViewId.DOCUMENTS).setMimeTypes(DOC)
          .setMode(picker.DocsViewMode.LIST).setSelectFolderEnabled(false);
        dialog = new picker.PickerBuilder().setOAuthToken(token).setDeveloperKey(pickerKey)
          .setAppId(projectNumber).setSelectableMimeTypes(DOC).setMaxItems(1).addView(view)
          .setCallback(data => {
            if (data?.action === picker.Action.CANCEL) return ok(null);
            if (data?.action !== picker.Action.PICKED) return; // includes "loaded" notification
            if (!Array.isArray(data.docs) || data.docs.length !== 1) return no();
            ok(data.docs[0]);
          }).build();
        dialog.setVisible(true);
      });
      verify(job);
      if (selection === null) return null;
      rejectUnless(typeof selection?.id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(selection.id)
        && selection.mimeType === DOC, 'INVALID_SELECTION');
      chosen = selection.id;
      // File title is untrusted display text; never include it in markup or instructions.
      return Object.freeze({title:typeof selection.name === 'string' ? selection.name.slice(0,256) : 'Google Doc'});
    } finally { try { dialog?.dispose(); } finally { finish(job); } }
  }
  async function request(url, type, limit, job) {
    verify(job);
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(20000)]);
    let response;
    try { response = await fetcher(url, {method:'GET', headers:{Authorization:'Bearer '+token, Accept:type},
      credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', signal}); }
    catch { throw failure('DRIVE_UNAVAILABLE'); }
    const bad = async code => { try { await response.body?.cancel(); } catch {} throw failure(code); };
    if (job.number !== epoch || job.controller.signal.aborted || !current()) return bad('SESSION_ENDED');
    if (response.status === 401) { expire(); return bad('RECONNECT_REQUIRED'); }
    if (response.status !== 200 || response.redirected) return bad('FILE_UNAVAILABLE');
    if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== type ||
        Number(response.headers.get('Content-Length')) > limit || !response.body) return bad('UNSUPPORTED_RESPONSE');
    const reader = response.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true});
    let bytes = 0, out = '';
    try {
      while (true) {
        const { done, value } = await reader.read(); verify(job); if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) throw failure('LIMIT_EXCEEDED');
        out += decoder.decode(value,{stream:true});
      }
      return out + decoder.decode();
    } catch (e) {
      try { await reader.cancel(); } catch {}
      if (e.code === 'LIMIT_EXCEEDED' || e.code === 'SESSION_ENDED') throw e;
      throw failure('INVALID_RESPONSE');
    } finally { reader.releaseLock(); }
  }
  // No file ID argument: only a selection from the current official Picker dialog is usable.
  async function preview() {
    rejectUnless(current() && chosen,'CHOOSE_DOCUMENT_FIRST');
    const job = begin(), id = chosen, base = ROOT + id;
    try {
      const raw = await request(base+'?fields=id%2Cname%2CmimeType%2Ctrashed%2Ccapabilities%28canDownload%29',
        'application/json', 16384, job);
      let file; try { file = JSON.parse(raw); } catch { throw failure('INVALID_RESPONSE'); }
      rejectUnless(file?.id === id && file.mimeType === DOC && file.trashed === false &&
        file.capabilities?.canDownload === true && typeof file.name === 'string', 'FILE_UNAVAILABLE');
      const text = await request(base+'/export?mimeType=text%2Fplain','text/plain',MAX_TEXT,job);
      verify(job);
      return Object.freeze({provider:'google-drive',mimeType:'text/plain',title:file.name.slice(0,256),text});
    } finally { finish(job); }
  }
  async function disconnect({revoke = false} = {}) {
    const prev = token; clear();
    if (!revoke || !prev) return Object.freeze({disconnected:true,revoked:false});
    const revoked = await new Promise(resolve => {
      const timer = setTimeout(()=>resolve(false),10000);
      try { oauth.revoke(prev, r => { clearTimeout(timer); resolve(r?.successful === true); }); }
      catch { clearTimeout(timer); resolve(false); }
    });
    return Object.freeze({disconnected:true,revoked});
  }
  return Object.freeze({state,connect,choose,preview,disconnect});
}
