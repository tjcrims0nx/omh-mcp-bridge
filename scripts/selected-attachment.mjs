import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectedAttachment } from '../src/connectors/selected-attachment.mjs';

export async function savePrivatePreview(file) {
  // Unique 0700 temporary directory, fixed application filename, never overwrite a user file.
  if(!/^openmind-(github|notion)-preview\.txt$/.test(file.name)) throw Error('Invalid filename');
  const dir=await mkdtemp(join(tmpdir(),'omh-selected-preview-'));
  const filename=join(dir,file.name);
  try {await writeFile(filename,file.text,{flag:'wx',mode:0o600,encoding:'utf8'});}
  catch(e){await rm(dir,{recursive:true,force:true});throw e;}
  return filename;
}
export async function offerAttachment(provider,title,text,partial,{ask,say,current,save=savePrivatePreview}) {
  if (!current()) return;
  if ((await ask('Review a plain-text attachment of this selection? Type REVIEW or Enter to finish: '))!=='REVIEW' || !current()) return;
  const file=selectedAttachment(provider,title,text,partial);
  say('Exact file preview: '+file.name+'\n---\n'+file.text+'\n---');
  if ((await ask('Save ONLY this preview as a private local temporary file? It remains after disconnect. Type SAVE or Enter to discard: '))!=='SAVE' || !current()) return;
  const filename=await save(file);
  say('Saved: '+filename+'\nIn Harness choose + → Files and select this .txt. Review it before pressing Send. Nothing was sent automatically. Delete the local copy when finished.');
}
