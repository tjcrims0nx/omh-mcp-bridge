// Renders a standalone, offline directory and portable Agent Skills Markdown.
import { skills, skillMarkdown } from '../src/skill-catalog.mjs';
import { bridgeCapabilities } from './bridge-catalog.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const esc = s => String(s).replace(/[&<>"']/g, x => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[x]));
const previewScript = await readFile(new URL('./skill-directory-preview.js', import.meta.url), 'utf8');
const references = [
  ['anthropics/skills/doc-coauthoring', 'Document co-authoring', 'Writing', 'Plan and revise a document with its readers in mind.'],
  ['vercel-labs/agent-skills/web-design-guidelines', 'Web design guidelines', 'Design', 'Review interface design and accessibility.'],
];
const js = `const sections = Array.from(document.querySelectorAll('[data-directory-section]'));
for (const section of sections) {
  const q = section.querySelector('input'), c = section.querySelector('select');
  const cards = Array.from(section.querySelectorAll('article'));
  const status = section.querySelector('[role=status]'), empty = section.querySelector('[data-empty]');
  const singular = section.dataset.singular, plural = section.dataset.plural;
  function filter() {
    const terms = q.value.trim().toLowerCase().split(/\\s+/).filter(Boolean);
    let count = 0;
    for (const card of cards) {
      const visible = (!c || !c.value || c.value === card.dataset.category) && terms.every(t => card.dataset.search.includes(t));
      card.hidden = !visible;
      if (visible) count++; else card.querySelector('details').open = false;
    }
    status.textContent = count + ' ' + (count === 1 ? singular : plural);
    empty.hidden = count !== 0;
  }
  q.addEventListener('input', filter); c?.addEventListener('change', filter);
  section.querySelector('[data-reset]').addEventListener('click', () => { q.value = ''; if (c) c.value = ''; filter(); q.focus(); });
  section.querySelector('[data-controls]').hidden = false; filter();
}
${previewScript}`;
const css = `*{box-sizing:border-box}body{margin:0;color:#f6f2fc;background:#17131d;font:1rem/1.55 system-ui,sans-serif}main{max-width:70rem;margin:auto;padding:clamp(1rem,5vw,4rem)}header{border-bottom:1px solid #51435f;padding-bottom:1.6rem}a{color:#dcbeff}h1{font-size:clamp(2.4rem,6vw,4rem);margin:.2em 0;line-height:1.1}h2{font-size:1.65rem;margin:.25em 0}h3{font-size:1.35rem;margin:.25em 0;overflow-wrap:anywhere}nav{display:flex;gap:1rem;flex-wrap:wrap;margin-top:1.2rem}section[data-directory-section]{padding-top:2.1rem;scroll-margin-top:1rem}article code{overflow-wrap:anywhere}.kicker,.tag{color:#d7adff}.kicker{font-weight:bold;letter-spacing:.1em;text-transform:uppercase}.tag{font-size:.84rem}.intro{max-width:56ch}.controls{display:flex;gap:1rem;flex-wrap:wrap;align-items:end;margin:2rem 0 .5rem}label{display:grid;gap:.3rem}input,select,button{font:inherit;color:inherit;background:#30263a;border:1px solid #786588;border-radius:.5rem;padding:.5rem .8rem;max-width:100%}button,summary,select{cursor:pointer}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem;align-items:start}article{background:#261e2e;border:1px solid #584565;border-radius:1rem;padding:1.15rem}summary{color:#e3c6ff;font-weight:600}details{margin:1rem 0 0}.guide{white-space:pre-wrap;overflow-wrap:anywhere}.source{font-size:.9rem;overflow-wrap:anywhere}.muted{color:#c7bbcF}a:focus-visible,input:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid #dec3ff;outline-offset:3px}[hidden]{display:none!important}footer{margin-top:2rem}`;
const hash = s => "'sha256-" + createHash('sha256').update(s).digest('base64') + "'";
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${hash(css)}; script-src ${hash(js)}; base-uri 'none'; form-action 'none'">
<title>Directory · OpenMind MCP Bridge</title><style>${css}</style></head><body><main><header>
<div class="kicker">OpenMind · MCP Bridge</div><h1>MCP directory</h1>
<p class="intro">Browse documentation skills and the existing read-only tools that ship with the Bridge. This offline catalog does not connect accounts, check runtime availability or run tools.</p><nav aria-label="Directory sections"><a href="#skills">Documentation skills</a><a href="#discover">External skills</a><a href="#local-preview">Preview a file</a><a href="#bridge-capabilities">Bridge capabilities</a><a href="../connectors/index.html">Account connectors</a></nav></header>
<section id="skills" data-directory-section data-singular="skill" data-plural="skills" aria-labelledby="skills-heading">
<h2 id="skills-heading">Documentation skills</h2><p class="intro">Open a guide here or read the same Markdown in an MCP client with resource support. These guides do not register executable tools.</p>
<div id="controls" class="controls" data-controls hidden><label>Search skills<input id="query" type="search" placeholder="Try release notes" maxlength="160"></label>
<label>Category<select id="category"><option value="">All categories</option>${[...new Set(skills.map(x => x.category))].map(v => '<option>' + esc(v) + '</option>').join('')}</select></label>
<button type="button" id="reset" data-reset>Clear filters</button></div>
<p id="count" role="status" class="muted">${skills.length} skills</p><div class="cards">
${skills.map(s => `<article data-category="${esc(s.category)}" data-search="${esc([s.title,s.slug,s.category,s.publisher,s.description].join(' ').toLowerCase())}"><span class="tag">${esc(s.category)} · Built in</span><h3>${esc(s.title)}</h3><p>${esc(s.description)}</p>
<p class="source muted">${esc(s.publisher)} · v${esc(s.version)} · ${esc(s.license)}</p>
<details><summary>Read guide: ${esc(s.title)}</summary><div class="guide">${esc(s.body.slice(s.body.indexOf('\n')+1).trim())}</div>
<p class="source">MCP resource: <code>${esc(s.uri)}</code><br><a href="./${s.slug}/SKILL.md">View SKILL.md</a></p></details></article>`).join('\n')}</div>
<p id="empty" data-empty hidden>No matching skills. Change your search or clear the filters.</p></section>
<section id="discover" data-directory-section data-singular="reference" data-plural="references" aria-labelledby="discover-heading">
<h2 id="discover-heading">Discover external skills</h2><p>Two selected listings from their publishers. Search these references offline or <a href="https://www.skills.sh/" rel="noreferrer">browse the full skills.sh directory</a>. Opening a listing leaves this page. Nothing is installed.</p>
<div class="controls" data-controls hidden><label>Search external references<input type="search" id="reference-query" maxlength="160" placeholder="Try design or Anthropic"></label><button type="button" data-reset>Clear reference search</button></div><p role="status">${references.length} references</p><div class="cards">
${references.map(([id,title,category,description]) => `<article data-search="${esc([id,title,category,description].join(' ').toLowerCase())}"><span class="tag">${esc(category)} · External reference</span><h3>${esc(title)}</h3><p>${esc(description)}</p><details><summary>Listing and publisher</summary><p class="source">${esc(id)}</p><a href="https://www.skills.sh/${esc(id)}" rel="noreferrer">View listing on skills.sh</a></details></article>`).join('')}</div>
<p data-empty hidden>No matching external references.</p></section>
<section id="local-preview" aria-labelledby="preview-heading"><h2 id="preview-heading">Preview a local skill or catalog</h2><p>Choose a SKILL.md to preview its name and description, or a saved <a href="https://www.skills.sh/docs/api" rel="noreferrer">skills.sh API search</a> JSON to filter its GitHub listings. Live API search requires Vercel authentication; this page never requests a token. Preview stays in this tab, never goes to the Bridge or a model, and does not install or run anything.</p>
<p class="muted">SKILL.md supports single-line plain or quoted fields with frontmatter ending within the first 8 KiB. Multiline YAML descriptions are not supported. The body and other fields are ignored. Maximum file: 256 KiB.</p>
<noscript>Enable JavaScript for local file preview. The links above remain available.</noscript><div class="controls" id="local-preview-controls" hidden><label>Choose a local reference file<input id="preview-file" type="file" accept=".md,.json"></label><label>Filter imported references<input id="preview-search" type="search" maxlength="160"></label><button id="preview-clear" type="button">Clear preview</button></div><p id="preview-status" role="status">No file in preview.</p><ul class="guide" id="preview-list"></ul></section>
<section id="bridge-capabilities" data-directory-section data-singular="capability" data-plural="capabilities" aria-labelledby="capabilities-heading">
<h2 id="capabilities-heading">Bridge capabilities</h2>
<p class="intro">The existing built-in MCP tools inspect an operator-configured evidence database read-only. “Built in” means the capability is part of this source package, not that an endpoint or database is connected.</p>
<p class="muted">Data boundaries: tool results omit prompts, responses, notes, configuration, credentials and arbitrary database label strings. Existing argument validation, operator authorization and audit controls are unchanged.</p>
<div class="controls" data-controls hidden><label>Search Bridge capabilities<input id="capability-query" type="search" placeholder="Try evidence overview" maxlength="160"></label>
<button type="button" data-reset>Clear capability search</button></div>
<p id="capability-count" role="status" class="muted">${bridgeCapabilities.length} capabilities</p><div class="cards">
${bridgeCapabilities.map(c => `<article data-search="${esc([c.name,c.title,c.description,c.result,'built in read-only'].join(' ').toLowerCase())}"><span class="tag">MCP tool · Built in · Read-only</span><h3>${esc(c.title)}</h3><p>${esc(c.description)}</p>
<details><summary>View capability: ${esc(c.title)}</summary><p class="source">Tool: <code>${esc(c.name)}</code></p><p>${esc(c.result)}</p><p><a href="../README.md#exposed-tools">Bridge capability documentation</a></p></details></article>`).join('\n')}</div>
<p id="capability-empty" data-empty hidden>No matching capabilities. Change your search or clear the filter.</p></section><footer>
<p>These original guides and capability descriptions ship with OpenMind. This directory is not a live feed from skills.sh, a connector marketplace or a catalog of connected ChatGPT apps.</p>
<a href="../README.md#desktop-quick-start">Bridge connection documentation</a> · <a href="https://agentskills.io/specification" rel="noreferrer">Agent Skills format</a> · <a href="https://www.skills.sh/" rel="noreferrer">External Skills Directory</a></footer>
</main><script>${js}</script></body></html>\n`;
const mode = process.argv.slice(2);
if (mode.length > 1 || (mode.length && mode[0] !== '--check')) throw new Error('Usage: node scripts/build-skill-directory.mjs [--check]');
for (const [path, contents] of [['index.html', html], ...skills.map(s => [s.slug + '/SKILL.md', skillMarkdown(s)])]) {
  const dest = fileURLToPath(new URL('../skills/' + path, import.meta.url));
  if (mode.length) {
    if (await readFile(dest, 'utf8') !== contents) throw new Error('Out-of-date catalog: ' + path);
  } else { await mkdir(dirname(dest), {recursive:true}); await writeFile(dest, contents); }
}
