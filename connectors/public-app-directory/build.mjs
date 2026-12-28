// Generate the offline single-file page from the reviewed public metadata.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const here = (file) => new URL(file, import.meta.url);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const guideById = new Map([
  ['google-drive','../../docs/connectors/google-drive.md'],['github','../github/README.md'],['notion','../../docs/connectors/notion-pages.md'],
]);
// These sources were verified on ChatGPT; some listings use opaque IDs.
// These are source references only. Do not accept arbitrary links, plugins or endpoints.
const chatgptListingById = new Map([
  ["spotify","https://chatgpt.com/plugins/plugin_asdk_app_68de829bf7648191acd70a907364c67c"],
  ["booking-com","https://chatgpt.com/plugins/booking-com"],
  ["expedia","https://chatgpt.com/plugins/expedia"],
  ["tripadvisor","https://chatgpt.com/plugins/tripadvisor"],
  ["doordash","https://chatgpt.com/plugins/doordash"],
  ["instacart","https://chatgpt.com/plugins/instacart"],
  ["target","https://chatgpt.com/plugins/target"],
  ["alltrails","https://chatgpt.com/plugins/alltrails"],
]);
const categories = new Set(['Productivity','Engineering & IT','Operations','Design & Creative','Data','Finance','Entertainment','Travel','Other']);
export function validate(c) {
  if (c.schema !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(c.checkedOn) ||
      c.directory !== 'https://chatgpt.com/plugins' || c.catalogSource !== 'https://openai.com/business/plugins/' ||
      c.accessGuide !== 'https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt' || !Array.isArray(c.entries) || !c.entries.length) throw Error('Invalid catalog header');
  const ids = new Set();
  for (const x of c.entries) {
    if (Object.keys(x).some(k => !['id','name','category','publisher','topics','listing','bridgeStatus','guide'].includes(k)) ||
        !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(x.id) || ids.has(x.id) ||
        !['name','category','publisher','topics'].every(k => typeof x[k] === 'string' && x[k].trim() && x[k].length <= 160) ||
        !categories.has(x.category) || x.listing !== (chatgptListingById.get(x.id) ?? (c.catalogSource + x.id + '/')) ||
        x.bridgeStatus !== (guideById.has(x.id) ? 'operator-preview' : 'reference-only') || x.guide !== guideById.get(x.id)) throw Error('Invalid catalog entry');
    ids.add(x.id);
  }
}
const filter = `() => {
  const byId = id => document.getElementById(id);
  const q = byId('q'), kind = byId('kind'), group = byId('group'), count = byId('count');
  const cards = Array.from(document.querySelectorAll('#entries article'));
  function update() {
    const terms = q.value.trim().toLowerCase().split(/\\s+/).filter(Boolean);
    let n = 0;
    for (const c of cards) {
      c.hidden = (group.value !== '' && c.dataset.group !== group.value) ||
                 (kind.value !== '' && c.dataset.kind !== kind.value) ||
                 !terms.every(t => c.dataset.key.toLowerCase().includes(t));
      if (!c.hidden) n++;
    }
    count.textContent = n + (n === 1 ? ' listing' : ' listings') + ' shown';
    byId('empty').hidden = n !== 0;
  }
  q.addEventListener('input',update); kind.addEventListener('change',update); group.addEventListener('change',update);
  byId('reset').addEventListener('click',() => { q.value = ''; kind.value = ''; group.value = ''; update(); q.focus(); });
  byId('no-js-help').hidden = true;
  byId('filters').hidden = false;
  update();
}`;
const js = '(' + filter + ')();';
const css = `*{box-sizing:border-box}html{color-scheme:dark}body{background:#120e1b;color:#faf6ff;margin:0;font:1rem/1.55 system-ui,sans-serif}main{max-width:76rem;margin:auto;padding:clamp(1rem,4vw,3.5rem)}a{color:#e2b9ff;text-underline-offset:.18em}a:focus-visible,input:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid #fff;outline-offset:3px}header{padding:1.5rem 0 1rem}h1{font-size:clamp(2rem,6vw,4rem);letter-spacing:-.04em;line-height:1.03;margin:.35em 0}h2{margin:.25rem 0}header p{max-width:64ch}small,.muted{color:#cdbece}.field{display:grid;gap:.3rem;min-width:0}label{font-weight:600}#filters{display:flex;align-items:end;flex-wrap:wrap;gap:.75rem;margin:1.5rem 0}input,select,button{border:1px solid #796989;border-radius:.5rem;background:#251c33;color:inherit;padding:.6em .8em;min-height:2.8rem;max-width:100%;font:inherit}button{cursor:pointer}#entries{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18.5rem),1fr));gap:1rem}article{padding:1.12rem;background:#231b2f;border:1px solid #51415f;border-radius:.85rem;overflow-wrap:anywhere}article p{margin:.35rem 0 .8rem}article a{display:inline-block;margin:.25rem .6rem .25rem 0}article .status{font-size:.88rem;color:#e3c9f4}footer{border-top:1px solid #51415f;margin-top:2rem;padding-top:.7rem}#empty{font-size:1.1rem}[hidden]{display:none!important}`;
const digest = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const link = (url, text) => '<a href="'+esc(url)+'" rel="noreferrer noopener">'+esc(text)+'</a>';
export function render(c) {
  validate(c);
  const rows = [...c.entries].sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const options = [...new Set(rows.map(r=>r.category))].sort().map(v=>'<option>'+esc(v)+'</option>').join('');
  const cards = rows.map(r => {
    const preview = r.bridgeStatus === 'operator-preview';
    return '<article data-id="'+esc(r.id)+'" data-kind="'+r.bridgeStatus+'" data-group="'+esc(r.category)+'" data-key="'+esc([r.name,r.category,r.publisher,r.topics].join(' '))+'"><small>'+esc(r.category)+'</small><h2>'+esc(r.name)+'</h2><p>'+esc(r.topics)+'</p><small>Listing developer: '+(r.publisher === 'App developer' ? 'Not named in listing' : esc(r.publisher))+'</small><p class="status">'+(preview?'Local operator preview available · not connected here':'Reference only · not connected here')+'</p>'+link(r.listing,'OpenAI listing for '+r.name)+(preview?link(r.guide,'OpenMind preview guide'):'')+'</article>';
  }).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${digest(js)}; style-src ${digest(css)}; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>ChatGPT plugin references · OpenMind Bridge</title><style>${css}</style></head>
<body><main><nav aria-label="Breadcrumb"><a href="../index.html">Connections</a> / Public directory</nav><header><small>OPENMIND / MCP BRIDGE</small><h1>ChatGPT plugin references</h1>
<p>Find a service by name, developer or topic. These ${rows.length} public listings were selected from OpenAI’s catalog and checked on <time datetime="${esc(c.checkedOn)}">${esc(c.checkedOn)}</time>. They are not the full directory or a list of your accounts.</p>
<p class="muted">A listing is not a connection. Nothing is installed, authorized, or made available to a model here. A local preview guide, where shown, describes separate OpenMind software and its own setup. Availability in ChatGPT depends on your account and workspace.</p>
${link(c.directory,'Browse the full ChatGPT Plugin Directory')}</header>
<div id="filters" hidden><div class="field"><label for="q">Search listings</label><input id="q" type="search" maxlength="160" placeholder="e.g. documents"></div><div class="field"><label for="group">Category</label><select id="group"><option value="">All categories</option>${options}</select></div><div class="field"><label for="kind">OpenMind support</label><select id="kind"><option value="">All listings</option><option value="operator-preview">Local operator preview</option><option value="reference-only">Reference only</option></select></div><button id="reset" type="button">Clear filters</button></div>
<p id="no-js-help">All listings are shown. Use your browser’s Find command to search without JavaScript.</p><p id="count" role="status" aria-live="polite">${rows.length} listings shown</p><p id="empty" hidden>No matches. Try a shorter search or clear the filters.</p><section id="entries" aria-label="Listings">${cards}</section>
<footer>${link(c.catalogSource,'OpenAI business plugin catalog')} · ${link(c.accessGuide,'How ChatGPT app permissions work')} · <a href="../../skills/index.html">OpenMind skills</a></footer></main><script>${js}</script></body></html>\n`;
}
export function built() { return render(JSON.parse(readFileSync(here('catalog.json'),'utf8'))); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    if (readFileSync(here('index.html'),'utf8') !== built()) throw Error('Regenerate public app directory');
  } else writeFileSync(here('index.html'),built());
}
