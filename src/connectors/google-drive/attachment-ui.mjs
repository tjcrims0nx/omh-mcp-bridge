import {selectedAttachment} from '../selected-attachment.mjs';
// Keeps only a bounded snapshot of the current selected preview; never reads the clipboard or account.
export function attachExportControls(el,current) {
  const review=el('review-export'), panel=el('export-panel'), output=el('export-text'), save=el('save-export'), cancel=el('cancel-export');
  let snapshot,reviewed;
  function clearReview(){reviewed=undefined;output.textContent='';panel.hidden=true;save.disabled=true;cancel.disabled=true;}
  function clear(){snapshot=undefined;review.disabled=true;clearReview();}
  function active(){if(!snapshot||!current()){clear();return false;}return true;}
  review.onclick=()=>{if(!active())return;reviewed=snapshot;output.textContent=reviewed.text;panel.hidden=false;save.disabled=false;cancel.disabled=false;cancel.focus();};
  cancel.onclick=()=>{clearReview();review.focus();};
  save.onclick=()=>{
    if(!active()||snapshot!==reviewed)return;
    const a=document.createElement('a'),file=reviewed;
    const url=URL.createObjectURL(new Blob([file.text],{type:file.type}));
    a.href=url;a.download=file.name;
    try{document.body.append(a);a.click();}
    finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);clearReview();review.focus();}
  };
  clear();
  return {clear,offer(d){clear();if(!current())return;snapshot=selectedAttachment('google-drive',d.title,d.text);review.disabled=false;}};
}
