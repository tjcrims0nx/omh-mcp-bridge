// Pure formatter for content already visible to the operator. Never accepts URLs, paths or credentials.
const sources = new Map([['google-drive','Google Docs'],['github','GitHub repository summary'],['notion','Notion page']]);
const utf8 = new TextEncoder(), decode = new TextDecoder('utf-8',{fatal:true});
export const maxBytes = 16 * 1024;
function clip(text, limit) {
  const out = new Uint8Array(limit);
  const {read,written} = utf8.encodeInto(text,out);
  return {text:decode.decode(out.subarray(0,written)), cut:read<text.length};
}
const strip = s => s.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/gu,' ');
export function selectedAttachment(provider,title,body,partial=false) {
  if(!sources.has(provider) || typeof title!=='string' || typeof body!=='string' ||
    title.length>16384 || body.length>262144 || typeof partial!=='boolean') throw new TypeError('Invalid selected preview');
  const label = clip(strip(title).replace(/[\n\t]/g,' '),256);
  const header='OpenMind | Selected connector preview\nSource: '+sources.get(provider)+'\nItem: '+(label.text.trim()||'(untitled)')+'\n'+
    (partial?'Scope: partial provider preview\n':'')+'\n';
  const text = strip(body), limit=maxBytes-utf8.encode(header).length;
  const excerpt=clip(text,limit);
  const suffix='\n[Excerpt ends here: 16 KiB attachment limit.]\n';
  return Object.freeze({name:'openmind-'+provider+'-preview.txt',type:'text/plain;charset=utf-8',
    text: header+(excerpt.cut ? clip(text,limit-utf8.encode(suffix).length).text+suffix : excerpt.text)});
}
