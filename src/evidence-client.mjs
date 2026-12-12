import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { isAbsolute } from 'node:path';

const allowed = Object.freeze(['omjb_status','omjb_list_runs','omjb_run_summary','omjb_pending_reviews','omjb_compare_runs']);

// Internal candidate only. No HTTP endpoint or production activation.
// Caller must supply operator-approved absolute paths, never model input.
export async function connectEvidence({ executable, python, database, server }) {
  for (const path of [executable, python, database, server]) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Absolute operator-configured paths required');
  }
  const client = new Client({name:'omh-evidence-sdk',version:'0.1.0'});
  const transport = new StdioClientTransport({
    command: executable, args: [server],
    env: {PATH:process.env.PATH || '', SYSTEMROOT:process.env.SYSTEMROOT || '', OMJB_PYTHON:python, OMJB_DB_PATH:database},
    stderr:'pipe'
  });
  transport.stderr?.resume();
  let disconnected = false;
  client.onclose = () => { disconnected = true; };
  try {
    await client.connect(transport);
    if (client.getServerVersion()?.name !== 'openmind-jailbreak-lab-evidence') throw new Error('Unexpected server identity');
    // Keep the full tool definitions (name + inputSchema) so the host can
    // validate arguments against each tool's declared schema before dispatch.
    const seen = new Map();
    let cursor;
    do {
      const page = await client.listTools(cursor ? {cursor} : undefined);
      for (const tool of page.tools) {
        if (!allowed.includes(tool.name) || seen.has(tool.name)) throw new Error('Unexpected evidence tool');
        seen.set(tool.name, Object.freeze(tool.inputSchema));
      }
      cursor = page.nextCursor;
      if (cursor && (!page.tools.length || seen.size >= allowed.length)) throw new Error('Invalid tool pagination');
    } while (cursor);
    if (seen.size !== allowed.length) throw new Error('Incomplete evidence tools');
    return Object.freeze({
      tools: Object.freeze([...seen.keys()]),
      schemas: Object.freeze(Object.fromEntries(seen)),
      get disconnected() { return disconnected; },
      get pid() { return transport.pid; },
      async call(name, args = {}, options) {
        if (!allowed.includes(name)) throw new Error('Forbidden evidence tool');
        return client.callTool({name, arguments:args}, undefined, options);
      },
      close: () => client.close()
    });
  } catch (error) {
    await client.close().catch(()=>{});
    throw error;
  }
}
