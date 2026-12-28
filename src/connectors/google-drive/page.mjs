import {prepareGoogleDriveSDKs, createGoogleDriveConnector} from './browser.mjs';
import {attachExportControls} from './attachment-ui.mjs';
const el = id => document.getElementById(id);
let connection, working = false, operation = 0;
function controls() {
  const s = connection?.state();
  el('config').disabled = working || Boolean(s?.connected);
  el('prepare').disabled = working || Boolean(s?.connected);
  el('connect').disabled = working || !connection || s.connected;
  el('choose').disabled = working || !s?.connected;
  el('preview').disabled = working || !s?.selected;
  el('leave').disabled = !connection;
  el('revoke').disabled = !s?.connected;
}
const handoff = attachExportControls(el,()=>{const s=connection?.state();return Boolean(s?.connected && s.selected);});
const clear = () => { handoff.clear(); el('output').textContent = ''; el('title').textContent = 'Document preview'; };
for (const id of ['client','project','key']) el(id).oninput = () => {
  ++operation; connection?.disconnect(); connection = undefined; working = false; clear(); controls();
  el('status').textContent = 'Configuration changed. Load Google services to continue.';
};
const messages = Object.freeze({INVALID_CLIENT_CONFIG:'Check the public client ID, matching project number, and restricted Picker key.',
  SDK_UNAVAILABLE:'Google services could not load.', CONSENT_REJECTED:'Google did not grant exactly the required permission.',
  CONSENT_OR_SELECTION_FAILED:'Account connection or document selection was not completed.', FILE_UNAVAILABLE:'This Google Doc cannot be exported.',
  LIMIT_EXCEEDED:'Preview exceeds 256 KiB.', RECONNECT_REQUIRED:'Google session expired. Reconnect to continue.',
  NOT_CONNECTED:'Reconnect to Google before choosing a document.', CHOOSE_DOCUMENT_FIRST:'Connect and choose a Google Doc first.',
  DRIVE_UNAVAILABLE:'Drive could not return the selected document.'});
function click(id, action) { el(id).onclick = async () => {
  if (working) return; const serial = ++operation; working = true; controls();
  if (serial !== operation) return; // checking controls may have expired the session
  try { await action(serial); } catch (e) {
    if (serial === operation) { clear(); el('status').textContent = messages[e?.code] ?? 'Action did not complete. Please try again.'; }
  } finally { if (serial === operation) { working = false; controls(); } }
};}
click('prepare',async n => {
  const cfg = {clientId:el('client').value.trim(),projectNumber:el('project').value.trim(),pickerKey:el('key').value.trim()};
  await prepareGoogleDriveSDKs(); if (n !== operation) return;
  const next = createGoogleDriveConnector(cfg, {onExpired() {
    if (connection !== next) return; // never change a newer session's display
    ++operation; connection = undefined; working = false; clear();
    el('key').value = '';
    el('status').textContent = 'Google session ended. Enter the Picker key and load Google services to reconnect.';
    controls();
  }});
  connection = next; el('status').textContent = 'Google services loaded. Connect to authorize.';
});
click('connect',async n => { clear(); await connection.connect(); if(n === operation) el('status').textContent = 'Connected. Choose a Google Doc.'; });
click('choose',async n => {
  clear(); const s = await connection.choose(); if (n !== operation) return;
  el('status').textContent = s ? 'Selected: '+s.title+'. Preview to read its text.' : 'Selection cancelled.';
});
click('preview',async n => { clear(); const d = await connection.preview(); if(n !== operation) return;
  handoff.offer(d); if(n !== operation) return; // offering can detect an expired session and clear the page
  el('title').textContent = d.title; el('output').textContent = d.text; el('status').textContent = 'Read-only local preview. Nothing was shared with a model.';
});
for (const id of ['leave','revoke']) el(id).onclick = async () => {
  const n = ++operation; const old = connection; connection = undefined; working = true; clear();
  el('key').value = ''; el('status').textContent = 'Disconnected locally.'; controls();
  const r = await old?.disconnect({revoke:id==='revoke'}); if(n !== operation) return;
  if(id==='revoke') el('status').textContent = r?.revoked ? 'Disconnected. Google grant revoked.' : 'Disconnected locally. Google revocation was not confirmed.';
  working = false; controls();
};
window.addEventListener('pagehide',()=>{ ++operation; connection?.disconnect(); connection=undefined; el('key').value=''; clear(); });
window.addEventListener('pageshow', e=>{ if(e.persisted) { working=false; controls(); el('status').textContent='Disconnected.'; } });

// Hidden tabs may suspend timers. On return, reconcile locally without refreshing a token or fetching.
window.addEventListener('focus',controls);
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) controls(); });
