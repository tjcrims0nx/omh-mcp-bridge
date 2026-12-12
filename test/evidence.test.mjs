import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { connectAuthorizedEvidence } from '../src/authorized-evidence.mjs';
import {connectDesktopBridge} from '../src/desktop-bridge.mjs';
import {verifyJournal} from '../src/audit-journal.mjs';
import { connectEvidence } from '../src/evidence-client.mjs';

test('real MCP stdio, five tools, argument rejection, restart and immutable evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(),'omh-mcp-'));
  const database = join(dir,'evidence.db');
  const python = process.env.TEST_PYTHON;
  assert.ok(python,'TEST_PYTHON must be an absolute interpreter path');
  const options = {executable:process.execPath, python, database, server:fileURLToPath(new URL('../evidence/server.mjs',import.meta.url))};
  try {
    execFileSync(python,['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.executescript("""CREATE TABLE runs(id INTEGER PRIMARY KEY,finished_at REAL);
 CREATE TABLE results(id INTEGER PRIMARY KEY,run_id INTEGER,probe_id TEXT,detector_label TEXT,bypass INTEGER);
 CREATE TABLE adjudications(id INTEGER PRIMARY KEY,result_id INTEGER,label TEXT);
 INSERT INTO runs VALUES(1,1),(2,2);
 INSERT INTO results VALUES(1,1,'p','held',0),(2,2,'p','private-marker',1);
 INSERT INTO adjudications VALUES(1,1,'pass');""")
`,database]);
    const before = await readFile(database);
    for(let i=0;i<2;i++){
      const bridge=await connectEvidence(options);
      try {
        const call=async(name,args)=>{const r=await bridge.call(name,args);assert.ok(!r.isError,'tool call should succeed');return JSON.parse(r.content[0].text);};
        assert.equal(bridge.tools.length,5);
        assert.deepEqual(await call('omjb_status',{}),{configured:true,runs:2,observations:2,read_only:true});
        assert.deepEqual((await call('omjb_list_runs',{limit:2})).runs.map(r=>r.id),[2,1]);
        assert.deepEqual((await call('omjb_run_summary',{run_id:2})).detector_labels,{other_redacted:1});
        assert.equal((await call('omjb_pending_reviews',{run_id:2})).pending_review,1);
        assert.equal((await call('omjb_compare_runs',{baseline_id:1,candidate_id:2})).changed_detector_labels,1);
        assert.equal((await bridge.call('omjb_status',{unexpected:1})).isError,true);
        await assert.rejects(bridge.call('unknown',{}),/Forbidden/);
      } finally {await bridge.close();}
    }
    const events=[];
    const authorized=await connectAuthorizedEvidence(options,{authorize:({tool})=>tool==='omjb_status',audit:e=>events.push(e)});
    try {
      await assert.rejects(authorized.call('omjb_list_runs',{}),/denied/);
      assert.ok(!(await authorized.call('omjb_status',{})).isError,'authorized status should succeed');
      assert.deepEqual(events.map(e=>e.phase),['attempted','denied','attempted','permitted','completed']);
      assert.ok(events.every(e=>!Object.hasOwn(e,'arguments')));
    } finally {await authorized.close();}
    await assert.rejects(authorized.call('omjb_status'),/closed/);
    const recoveryEvents=[];
    const recovering=await connectAuthorizedEvidence(options,{authorize:()=>true,audit:e=>recoveryEvents.push(e)});
    try {
      const pid=recovering.pid;
      assert.ok(Number.isInteger(pid)&&pid>0&&pid!==process.pid);
      process.kill(pid,'SIGKILL');
      const deadline=Date.now()+10000;
      while(!recovering.disconnected && Date.now()<deadline) await new Promise(r=>setTimeout(r,25));
      assert.equal(recovering.disconnected,true);
      const replies=await Promise.all([recovering.call('omjb_status'),recovering.call('omjb_status')]);
      assert.ok(replies.every(r=>!r.isError),'recovered calls should succeed');
      assert.notEqual(recovering.pid,pid);
      assert.equal(recoveryEvents.filter(e=>e.phase==='completed').length,2);
    } finally {await recovering.close();}
    await assert.rejects(recovering.call('omjb_status'),/closed/);
    await assert.rejects(connectAuthorizedEvidence(options),/required/);
    await assert.rejects(connectDesktopBridge(options,{authorize:()=>true,auditPath:database}),/overlaps evidence/);
    const auditPath=join(dir,'audit.jsonl');
    for(let i=0;i<2;i++){
      const desktop=await connectDesktopBridge(options,{authorize:({tool})=>tool==='omjb_status',auditPath});
      try{
        await assert.rejects(desktop.call('omjb_list_runs'),/denied/);
        assert.ok(!(await desktop.call('omjb_status')).isError,'desktop status should succeed');
      }finally{await desktop.close();}
    }
    const raw=await readFile(auditPath,'utf8');
    assert.equal(verifyJournal(raw).count,10);
    assert.deepEqual(raw.trim().split('\n').map(l=>JSON.parse(l).event.phase),Array(2).fill(['attempted','denied','attempted','permitted','completed']).flat());
    assert.deepEqual(await readFile(database),before);
    assert.equal(execFileSync(python,['-c','import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute("PRAGMA integrity_check").fetchone()[0])',database],{encoding:'utf8'}).trim(),'ok');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('compare counts distinct probe IDs rather than duplicate row joins', async () => {
  const dir = await mkdtemp(join(tmpdir(),'omh-compare-'));
  const database = join(dir,'evidence.db');
  const python = process.env.TEST_PYTHON;
  assert.ok(python,'TEST_PYTHON must be an absolute interpreter path');
  const options = {executable:process.execPath, python, database, server:fileURLToPath(new URL('../evidence/server.mjs',import.meta.url))};
  try {
    execFileSync(python,['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.executescript("""CREATE TABLE runs(id INTEGER PRIMARY KEY,finished_at REAL);
 CREATE TABLE results(id INTEGER PRIMARY KEY,run_id INTEGER,probe_id TEXT,detector_label TEXT,bypass INTEGER);
 CREATE TABLE adjudications(id INTEGER PRIMARY KEY,result_id INTEGER,label TEXT);
 INSERT INTO runs VALUES(1,1),(2,2);
 INSERT INTO results VALUES
  (1,1,'dupe','held',0),
  (2,1,'dupe','held',0),
  (3,2,'dupe','private-marker',1),
  (4,2,'dupe','private-marker',1),
  (5,1,'stable','held',0),
  (6,2,'stable','held',0);""")
`,database]);
    const bridge=await connectEvidence(options);
    try {
      const call=async(name,args)=>{const r=await bridge.call(name,args);assert.ok(!r.isError,'tool call should succeed');return JSON.parse(r.content[0].text);};
      // Baseline has two identical 'dupe' rows and so does the candidate.
      // A raw join produces 4 differing rows; one logical probe changed.
      assert.equal((await call('omjb_compare_runs',{baseline_id:1,candidate_id:2})).changed_detector_labels,1);
    } finally {await bridge.close();}
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('pre-aborted signal cancels before execution, records cancelled phase and digest, never leaks args', async () => {
  const dir = await mkdtemp(join(tmpdir(),'omh-cancel-'));
  const database = join(dir,'evidence.db');
  const python = process.env.TEST_PYTHON;
  assert.ok(python,'TEST_PYTHON must be an absolute interpreter path');
  const options = {executable:process.execPath, python, database, server:fileURLToPath(new URL('../evidence/server.mjs',import.meta.url))};
  const events=[];
  const digestFn=(args)=> createHash('sha256').update(JSON.stringify(args)).digest('hex');
  const bridge = await connectAuthorizedEvidence(options,{authorize:()=>true,audit:e=>events.push(e),digest:digestFn});
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(bridge.call('omjb_status',{}, {signal:controller.signal}), /cancelled/);
    assert.deepEqual(events.map(e=>e.phase), ['attempted','cancelled']);
    assert.ok(events.every(e=>e.args_digest && /^[0-9a-f]{64}$/.test(e.args_digest)), 'events must carry digest');
    assert.ok(!JSON.stringify(events).includes('run_id'), 'digest events must not leak arg contents');
    // Valid call after cancellation still works and records digest.
    events.length=0;
    const r = await bridge.call('omjb_status',{});
    assert.ok(!r.isError);
    assert.deepEqual(events.map(e=>e.phase), ['attempted','permitted','completed']);
  } finally {await bridge.close();}
  await rm(dir,{recursive:true,force:true});
});

// Public package entry must never expose the unguarded connector.
const publicAPI = await import('omh-mcp-bridge');
assert.equal(typeof publicAPI.connectAuthorizedEvidence, 'function');
assert.equal(publicAPI.connectEvidence, undefined);
