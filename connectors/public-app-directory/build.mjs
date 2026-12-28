// Build the portable, network-silent OpenMind developer plugin directory.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const here = name => new URL(name, import.meta.url);
const esc = s => String(s).replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const official = 'https://openai.com/business/plugins/';
const guideById = new Map([
  ['google-drive','../../docs/connectors/google-drive.md'],
  ['github','../github/README.md'],
  ['notion','../../docs/connectors/notion-pages.md'],
]);
// Product scope is deliberately closed. Entries outside this roster are not
// merely hidden with CSS; they cannot enter the generated artifact.
const roster = new Map(Object.entries({
  'Code & CI':['github','circleci','vercel'],
  'Planning & design':['linear','atlassian','figma'],
  'Docs & data':['google-drive','notion','snowflake'],
  'Team workflow':['slack','microsoft-teams','gmail','microsoft-outlook-email','google-calendar','microsoft-outlook-calendar'],
}).flatMap(([section,ids]) => ids.map(id => [id,section])));
const srcFor = id => id==='circleci' ? 'https://circleci.com/docs/api/v2/' : official + id + '/';
const fields = ['id','name','category','publisher','topics','listing','bridgeStatus','guide','section','mark','description'];
export function validate(c) {
  if (!c || c.schema!==2 || c.directory!=='https://chatgpt.com/plugins' || c.catalogSource!==official ||
      c.accessGuide!=='https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(c.checkedOn) || !Array.isArray(c.entries) || c.entries.length!==roster.size) throw Error('Invalid developer catalog');
  const ids=new Set(), names=new Set();
  for (const r of c.entries) {
    if (!r || Object.keys(r).some(k=>!fields.includes(k)) || !roster.has(r.id) || ids.has(r.id) ||
        r.section!==roster.get(r.id) || r.listing!==srcFor(r.id) || r.guide!==guideById.get(r.id) ||
        r.bridgeStatus!==(guideById.has(r.id)?'operator-preview':'reference-only') || !/^[A-Z0-9]{1,3}$/.test(r.mark) ||
        !['name','publisher','topics','description'].every(k=>typeof r[k]==='string' && r[k].trim() && r[k].length<=160) ||
        names.has(r.name.toLowerCase())) throw Error('Invalid or unapproved developer plugin');
    ids.add(r.id); names.add(r.name.toLowerCase());
  }
}

const client = () => {
  const el = id => document.getElementById(id);
  const [q, group, kind] = ['q','group','kind'].map(el);
  const rows = Array.from(document.querySelectorAll('#entries article'));
  const sections = Array.from(document.querySelectorAll('#entries section'));
  const update = () => {
    const words=q.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let count=0;
    for (const row of rows) {
      row.hidden=Boolean(group.value && group.value!==row.dataset.group || kind.value && kind.value!==row.dataset.kind || !words.every(w=>row.dataset.key.includes(w)));
      if (!row.hidden) count++;
    }
    for (const section of sections) section.hidden=!section.querySelector('article:not([hidden])');
    el('count').textContent=count + (count===1?' plugin':' plugins') + ' shown';
    el('empty').hidden=count!==0;
  };
  q.addEventListener('input',update); group.addEventListener('change',update); kind.addEventListener('change',update);
  const reset = () => {q.value=''; group.value=''; kind.value=''; update();};
  el('reset').addEventListener('click',()=>{reset(); el('controls').open=false; q.focus();});
  document.querySelectorAll('[data-jump]').forEach(a=>a.addEventListener('click',()=>{reset();}));
  el('no-js-help').hidden=true; el('searchbar').hidden=false; el('controls').hidden=false; update();
};
const js = '(' + client.toString() + ')();';
const css=`*{box-sizing:border-box}html{color-scheme:dark;background:#110e18;scroll-padding:1rem 0 5.5rem}body{margin:0;color:#f5f1fa;font:1rem/1.45 system-ui,-apple-system,sans-serif}a{color:#e8c9ff;text-underline-offset:.22em}a:focus-visible,input:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid #f1cfff;outline-offset:3px}main{max-width:51rem;margin:auto;padding:0 clamp(.9rem,3.5vw,2rem) 1rem}.bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.65rem;padding:1.2rem 0 .9rem}.brand,.eyebrow{font:.72rem/1.4 ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:#d3b4e5}.bar a,.filters-toggle{border:1px solid #574667;border-radius:99px;padding:.55rem .8rem;text-decoration:none}.bar a{display:inline-flex;min-height:44px;align-items:center}.header{padding:1.1rem 0 .85rem}.header h1{margin:.12rem 0;font-size:clamp(2rem,7vw,3.3rem);letter-spacing:-.045em;line-height:1.06}p,h2,h3{margin:0}.header>p,.muted,.filter-label{color:#c9bccf}.header>p{margin:.65rem 0;max-width:55ch}.strip{padding:.9rem 0 1.35rem}.strip h2,.directory h2,.aside h2{font-size:1.12rem}.chips{display:flex;gap:.65rem;flex-wrap:wrap;margin:.5rem 0}.chip{display:inline-flex;align-items:center;gap:.48rem;padding:.35rem .7rem .35rem .35rem;min-height:44px;background:#231c31;border-radius:.85rem;color:#f6f0fb;text-decoration:none}.mark{width:2.8rem;height:2.8rem;flex:none;display:grid;place-items:center;color:#f6eaff;background:linear-gradient(155deg,#534061,#302238);border:1px solid #6d567a;border-radius:.84rem;font:bold .9rem/1 ui-monospace,monospace;letter-spacing:-.04em}.chip .mark{width:1.8rem;height:1.8rem;border-radius:.48rem;font-size:.73rem}.local{background:linear-gradient(145deg,#693f89,#3d2854);border-color:#805a9e}.directory{border-top:1px solid #493955;padding-top:1rem}.toolbar{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem}.group{margin-top:1.15rem}.group h2{color:#cfade8;letter-spacing:.08em;font:.76rem/1.4 ui-monospace,monospace;text-transform:uppercase}.row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:.75rem;align-items:center;padding:.95rem 0;border-bottom:1px solid #382b43;overflow-wrap:anywhere;scroll-margin-top:1rem}.row h3{font-size:1.06rem;line-height:1.3}.summary{color:#d6cadb;margin:.12rem 0 .16rem}.state{color:#bea4d0;font-size:.77rem}.action{font-size:.88rem;font-weight:600;min-height:44px;display:inline-flex;align-items:center;justify-content:center;padding:.35rem .65rem;border:1px solid #5e4b68;border-radius:.7rem;text-decoration:none}.group .primary{background:#34223f}.aside{padding:1.4rem 0}.aside a,footer a{display:inline-flex;align-items:center;min-height:44px;margin-right:1rem}.searchbar{position:sticky;bottom:max(.45rem,env(safe-area-inset-bottom));z-index:1;display:flex;gap:.5rem;align-items:center;background:#292132;box-shadow:0 .25rem 1rem #0b081360;border:1px solid #71607a;border-radius:1rem;margin:.65rem 0 0;padding:.4rem .75rem}.searchbar input{flex:1;min-width:0;font:inherit;border:0;background:transparent;color:inherit;min-height:44px}.searchbar label{color:#dfc8ed;font-weight:650}summary{cursor:pointer;min-height:44px;display:inline-flex;align-items:center}.filters{margin:.8rem 0}.fields{display:flex;align-items:end;flex-wrap:wrap;gap:.7rem;margin:.65rem 0}.fields label{display:grid;gap:.15rem}.fields select,button{min-height:44px;max-width:100%;font:inherit;color:#fff;background:#282032;border:1px solid #685775;border-radius:.6rem;padding:.35rem .7rem}button{cursor:pointer}#empty{padding:1.5rem .2rem}footer{border-top:1px solid #493955;padding-top:1rem}.tiny,footer{font-size:.85rem;color:#c4b4cd}[hidden]{display:none!important}@media(max-width:32rem){.row{grid-template-columns:auto minmax(0,1fr);column-gap:.65rem;row-gap:.35rem}.action{grid-column:2;justify-self:start}.bar{padding:.7rem 0}.header{padding:.6rem 0}.strip{padding:.65rem 0}.row .mark{align-self:start}.chip{font-size:.85rem}}@media (max-height:30rem){.searchbar{position:static}}@media (forced-colors:active){.mark,.chip,.searchbar{border:1px solid CanvasText}}`;
const digest = x => "'sha256-"+createHash('sha256').update(x).digest('base64')+"'";
function mark(r){return '<span class="mark'+(r.guide?' local':'')+'" aria-hidden="true">'+esc(r.mark)+'</span>';}
export function render(c) {
  validate(c);
  const rows=[...roster.keys()].map(id=>c.entries.find(r=>r.id===id));
  const sections=[...new Set(rows.map(r=>r.section))];
  const cards=r=>{
    const action=r.guide?'Setup guide':'Reference', preview=Boolean(r.guide);
    return `<article id="plugin-${r.id}" class="row" data-id="${r.id}" data-group="${esc(r.section)}" data-kind="${r.bridgeStatus}" data-key="${esc([r.name,r.section,r.description,r.topics,r.publisher].join(' ').toLowerCase())}">${mark(r)}<div><h3>${esc(r.name)}</h3><p class="summary">${esc(r.description)}</p><span class="state">${preview?'Local preview · setup required':'Reference only · no OpenMind connector'}</span></div><a class="action${preview?' primary':''}" href="${esc(r.guide??r.listing)}" rel="noreferrer noopener" aria-label="${esc(action+' for '+r.name+(preview?'':' (external)'))}">${action}<span aria-hidden="true">&nbsp;${preview?'›':'↗'}</span></a></article>`;
  };
  const chips=rows.filter(r=>r.guide).map(r=>`<a class="chip" data-jump href="#plugin-${r.id}">${mark(r)}${esc(r.name)}</a>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${digest(js)}; style-src ${digest(css)}; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>Developer Plugins · OpenMind</title><style>${css}</style></head>
<body><main><nav class="bar" aria-label="Directory navigation"><a href="../index.html">‹ Connections</a><span class="brand">OpenMind</span><a href="../../skills/index.html">Skills ›</a></nav>
<header class="header"><span class="eyebrow">Developer workspace</span><h1>Plugins</h1><p>Find tools for code reviews, builds, specs and release handoffs.</p></header>
<section class="strip" aria-labelledby="local-title"><h2 id="local-title">Available locally</h2><div class="chips">${chips}</div><p class="tiny">These previews ship with Bridge. Open their guides to set them up. Account status is shown only inside each connector.</p></section>
<section class="directory" aria-labelledby="browse"><div class="toolbar"><h2 id="browse">Explore developer tools</h2><span id="count" role="status" aria-live="polite" class="tiny">${rows.length} plugins shown</span></div>
<details class="filters" id="controls" hidden><summary class="filters-toggle">Filter plugins</summary><div class="fields"><label>Category<select id="group"><option value="">All categories</option>${sections.map(s=>'<option>'+esc(s)+'</option>').join('')}</select></label><label>OpenMind support<select id="kind"><option value="">All entries</option><option value="operator-preview">Local preview</option><option value="reference-only">Reference only</option></select></label><button id="reset" type="button">Clear filters</button></div></details>
<p id="no-js-help" class="tiny">Use your browser’s Find command to search without JavaScript.</p><p id="empty" hidden>No matches. Try another search or clear the filters.</p><div id="entries">${sections.map((s,i)=>`<section class="group" aria-labelledby="g${i}"><h2 id="g${i}">${esc(s)}</h2>${rows.filter(r=>r.section===s).map(cards).join('')}</section>`).join('')}</div></section>
<section class="aside" aria-label="AI connection guides"><h2>AI connection guides</h2><p class="muted">Separate from the plugin catalog: model access and account sign-in are different permissions.</p><a href="../../docs/connectors/openai-models.md">OpenAI API model preview</a><a href="../chatgpt/index.html">ChatGPT setup options</a></section>
<footer>Reference links open an external source, not an account connection. Nothing here installs software or shares access with a model. <a href="README.md">Catalog notes</a></footer>
<div class="searchbar" id="searchbar" role="search" hidden><label for="q">Search</label><input type="search" id="q" maxlength="160" placeholder="Plugins, tools or tasks" autocomplete="off" spellcheck="false" aria-label="Search plugins"></div></main><script>${js}</script></body></html>\n`;
}
export const built=()=>render(JSON.parse(readFileSync(here('catalog.json'),'utf8')));
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {if(readFileSync(here('index.html'),'utf8')!==built()) throw Error('Regenerate developer plugin directory');}
  else writeFileSync(here('index.html'),built());
}
