import {connectAuthorizedEvidence} from './authorized-evidence.mjs';
import {realpath,stat} from 'node:fs/promises';
import {dirname,basename,join,isAbsolute} from 'node:path';
import {openAuditJournal} from './audit-journal.mjs';

// Trusted desktop host only; auditPath must be distinct from evidence storage.
export async function connectDesktopBridge(options,{authorize,auditPath,auditCheckpoint,auditCheckpointStore}={}){
  if(typeof authorize!=='function') throw new Error('Authorization required');
  if(typeof auditPath!=='string'||!isAbsolute(auditPath)) throw new Error('Absolute audit path required');
  const config=Object.freeze({...options});
  const db=await realpath(config.database);
  const parent=await realpath(dirname(auditPath));
  const target=join(parent,basename(auditPath));
  const normalize=p=>process.platform==='win32'?p.toLowerCase():p;
  if(normalize(db)===normalize(target)) throw new Error('Audit path overlaps evidence');
  const dbStat=await stat(db,{bigint:true});
  try {
    const existing=await realpath(target);
    const s=await stat(existing,{bigint:true});
    if(normalize(existing)===normalize(db)||(s.ino===dbStat.ino&&s.dev===dbStat.dev))
      throw new Error('Audit path overlaps evidence');
  } catch(e){if(e.code!=='ENOENT') throw e;}
  const journal=await openAuditJournal(target,{checkpoint:auditCheckpoint,checkpointStore:auditCheckpointStore});
  let bridge;
  try{bridge=await connectAuthorizedEvidence(config,{authorize,audit:e=>journal.append(e),digest:a=>journal.digestArgs(a)});}
  catch(e){await journal.close();throw e;}
  let closing, closed=false;
  const pending=new Set();
  return Object.freeze({
    get tools(){return bridge.tools;},
    get pid(){return bridge.pid;},
    get disconnected(){return bridge.disconnected;},
    async call(name,args={},options){
      if(closed) throw new Error('Bridge closed');
      const work=bridge.call(name,args,options);
      pending.add(work);
      try{return await work;}finally{pending.delete(work);}
    },
    close(){
      if(!closing){
        closed=true;
        closing=(async()=>{try{await bridge.close();}finally{await Promise.allSettled([...pending]);await journal.close();}})();
      }
      return closing;
    }
  });
}
