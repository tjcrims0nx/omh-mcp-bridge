// Browser-only preview. This file is embedded by the generator under its CSP hash.
(() => {
  const byId = id => document.getElementById(id);
  const picker = byId('preview-file'), list = byId('preview-list'), search = byId('preview-search');
  const notice = byId('preview-status');
  let entries = [], revision = 0;
  const invalid = () => { throw new Error('invalid'); };
  const text = (v, max) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(v)) invalid();
    return v.trim();
  };
  function parseMarkdown(input) {
    const rows = input.replace(/\r\n/g, '\n').split('\n');
    const end = rows.indexOf('---', 1);
    if (rows[0] !== '---' || end < 2 || end > 80) invalid();
    const fields = new Map();
    for (const row of rows.slice(1, end)) {
      const m = /^(name|description): +(.+)$/.exec(row);
      if (!m) continue; // Never interpret other metadata, nested mappings, or the body.
      if (fields.has(m[1])) invalid();
      let value = m[2].trim();
      if (value.startsWith('"')) value = JSON.parse(value);
      else if (/^'.*'$/.test(value)) value = value.slice(1, -1).replace(/''/g, "'");
      else if (/^[!&*|>\[\]{}`%@'#]/.test(value)) invalid();
      fields.set(m[1], text(value, m[1] === 'name' ? 64 : 1024));
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.get('name') ?? '') || !fields.has('description')) invalid();
    return [{name: fields.get('name'), detail: fields.get('description')}];
  }
  function parseCatalog(input) {
    const data = JSON.parse(input)?.data;
    if (!Array.isArray(data) || data.length > 200) invalid();
    const seen = new Set();
    return data.map(row => {
      const id = text(row?.id, 196), name = text(row?.name, 128);
      const parts = id.split('/');
      if (row.sourceType !== 'github' || parts.length !== 3 || parts.some(s => !/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/.test(s)) || row.slug !== parts[2] || row.source !== parts.slice(0,2).join('/') || seen.has(id.toLowerCase())) invalid();
      seen.add(id.toLowerCase());
      // Link only to an independently constructed public listing, never imported URLs or instructions.
      return {name, detail:id, link:'https://www.skills.sh/' + id};
    });
  }
  function paint() {
    list.replaceChildren(); const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = entries.filter(x => terms.every(t => (x.name+' '+x.detail).toLowerCase().includes(t)));
    for (const x of matches) {
      const item = document.createElement('li'), title = document.createElement('strong'), detail = document.createElement('p');
      title.textContent = x.name; detail.textContent = x.detail; item.append(title, detail);
      if (x.link) { const a = document.createElement('a'); a.href=x.link; a.textContent='View listing on skills.sh'; a.rel='noreferrer'; item.append(a); }
      list.append(item);
    }
    notice.textContent = `${matches.length} of ${entries.length} imported entries shown. These are untrusted references, not installed skills.`;
  }
  function clear() { revision++; entries=[]; list.replaceChildren(); search.value=''; picker.value=''; notice.textContent='No file in preview.'; }
  byId('preview-clear').addEventListener('click', clear); search.addEventListener('input', paint);
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0]; clear(); if (!file) return;
    const turn = revision;
    try {
      const md = file.name.toLowerCase() === 'skill.md';
      if ((!md && !/\.json$/i.test(file.name)) || file.size === 0 || file.size > 256*1024) invalid();
      // Read only a bounded prefix for frontmatter, not the entire guide or related files.
      const body = await file.slice(0, md ? 8192 : file.size).arrayBuffer();
      if (turn !== revision) return;
      const value = new TextDecoder('utf-8', {fatal:true}).decode(body);
      entries = md ? parseMarkdown(value) : parseCatalog(value); paint();
    } catch { if (turn === revision) notice.textContent='Cannot preview this file. Use supported SKILL.md frontmatter or a skills.sh search result JSON (up to 200 GitHub listings, 256 KiB per file).'; }
  });
  byId('local-preview-controls').hidden = false;
})();
