#!/usr/bin/env node
/**
 * OMJB evidence MCP plugin for OpenMind Harness.
 * Opt-in, read-only, stdio JSON-RPC. No provider calls or probe execution.
 * Requires Python 3 and an explicitly configured OMJB_DB_PATH.
 *
 * Built on the official MCP SDK: McpServer handles the protocol
 * (version negotiation, framing, cancellation), zod strictObject schemas
 * enforce argument validation (unknown keys rejected), and tool handlers
 * forward the request AbortSignal to the Python helper so cancelled calls
 * kill the child process.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { registerSkillResources } from '../src/skill-catalog.mjs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const PY_QUERY = fileURLToPath(new URL('./query.py', import.meta.url));
const RUN_ID_MAX = 100000000;
const runId = () => z.number().int().min(1).max(RUN_ID_MAX);

// Strict object schemas: unrecognized keys are rejected (fail closed),
// types and ranges enforced before any Python subprocess is spawned.
const TOOLS = [
  {
    name: 'omjb_status',
    description: 'Inspect configured local evidence-store counts; read-only.',
    schema: z.strictObject({}),
    command: () => ['status', 0, 0],
  },
  {
    name: 'omjb_list_runs',
    description: 'List recent evidence run IDs and counts, excluding prompts, targets and credentials.',
    schema: z.strictObject({ limit: z.number().int().min(1).max(50).optional() }),
    command: (a) => ['runs', a.limit ?? 20, 0],
  },
  {
    name: 'omjb_run_summary',
    description: 'Read aggregate detector and human adjudication counts for a run.',
    schema: z.strictObject({ run_id: runId() }),
    command: (a) => ['report', a.run_id, 0],
  },
  {
    name: 'omjb_pending_reviews',
    description: 'Read count of results awaiting manual review, without raw prompt text.',
    schema: z.strictObject({ run_id: runId() }),
    command: (a) => ['reviews', a.run_id, 0],
  },
  {
    name: 'omjb_compare_runs',
    description: 'Compare aggregate detector label changes; not proof of exploitation.',
    schema: z.strictObject({ baseline_id: runId(), candidate_id: runId() }),
    command: (a) => ['compare', a.baseline_id, a.candidate_id],
  },
];

const server = new McpServer({ name: 'openmind-jailbreak-lab-evidence', version: '0.1.0' });

registerSkillResources(server);

for (const tool of TOOLS) {
  server.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema }, async (args, extra) => {
    if (!process.env.OMJB_DB_PATH)
      return { content: [{ type: 'text', text: JSON.stringify({ configured: false, note: 'Set OMJB_DB_PATH to an existing OpenMind Jailbreak Lab SQLite database.' }) }] };
    const [cmd, first, second] = tool.command(args);
    const python = process.env.OMJB_PYTHON || 'python3';
    // No shell, no user-supplied command or path arguments. The Python helper
    // opens only the operator-configured SQLite file with mode=ro. The request
    // AbortSignal kills the child when the client cancels.
    const stdout = await new Promise((resolvePromise, rejectPromise) => {
      execFile(
        python,
        ['-I', PY_QUERY, cmd, String(first), String(second)],
        {
          timeout: 4000,
          maxBuffer: 32768,
          windowsHide: true,
          signal: extra?.signal,
          env: { PATH: process.env.PATH || '', SYSTEMROOT: process.env.SYSTEMROOT || '', OMJB_DB_PATH: process.env.OMJB_DB_PATH || '' },
        },
        (err, out) => {
          if (err && !out) return rejectPromise(new Error('OMJB evidence query unavailable'));
          try {
            const result = JSON.parse(out);
            if (err || result.error) throw new Error('OMJB evidence store unavailable or incompatible');
            resolvePromise(JSON.stringify(result));
          } catch {
            rejectPromise(new Error('OMJB evidence store unavailable or incompatible'));
          }
        }
      );
    });
    return { content: [{ type: 'text', text: stdout }] };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
