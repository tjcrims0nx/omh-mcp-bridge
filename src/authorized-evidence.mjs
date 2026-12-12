import { randomUUID } from 'node:crypto';
import { connectEvidence } from './evidence-client.mjs';
import { validateArguments } from './schema.mjs';

// Trusted host callbacks only. Never expose these callbacks to model input.
// Optional third context field `digest` supplies a salted hash of the
// canonicalized arguments; the digest is recorded in audit events so an
// incident can be correlated to WHAT was attempted without ever logging
// argument contents.
export async function connectAuthorizedEvidence(options, {authorize, audit, digest} = {}) {
  if (typeof authorize !== 'function' || typeof audit !== 'function') throw new Error('Authorization and audit required');
  if (digest !== undefined && typeof digest !== 'function') throw new Error('Digest must be a function');
  const config = Object.freeze({...options});
  let bridge = await connectEvidence(config);
  let reconnecting;
  const pending = new Set();
  async function ready() {
    if (closed) throw new Error('Bridge closed');
    if (!bridge.disconnected) return bridge;
    if (!reconnecting) reconnecting = connectEvidence(config).then(async next => {
      if (closed) { await next.close(); throw new Error('Bridge closed'); }
      bridge = next;
      return next;
    }).finally(() => { reconnecting = undefined; });
    return reconnecting;
  }
  let closed = false;
  const record = (id, tool, phase, argsDigest) =>
    audit(Object.freeze(argsDigest === undefined
      ? {id, tool, phase, at: new Date().toISOString()}
      : {id, tool, phase, at: new Date().toISOString(), args_digest: argsDigest}));
  return Object.freeze({
    get tools() { return bridge.tools; },
    get pid() { return bridge.pid; },
    get disconnected() { return bridge.disconnected; },
    async call(name, args = {}, {signal} = {}) {
      if (closed) throw new Error('Bridge closed');
      const id = randomUUID();
      const schema = bridge.schemas[name];
      const tool = schema ? name : 'unknown';
      // Capture arguments synchronously before any host callback can yield.
      const snapshot = structuredClone(args);
      const argsDigest = digest ? digest(snapshot) : undefined;
      await record(id, tool, 'attempted', argsDigest);
      if (signal?.aborted) {
        await record(id, tool, 'cancelled', argsDigest);
        throw new Error('Evidence call cancelled');
      }
      // Validate against the tool's declared schema before authorization:
      // unknown keys, wrong types and out-of-range values fail closed with
      // the offending field named.
      const validation = schema
        ? validateArguments(schema, snapshot)
        : {ok: false, error: 'Unknown evidence tool'};
      if (!validation.ok) {
        await record(id, tool, 'denied', argsDigest);
        throw new Error('Invalid evidence arguments: ' + validation.error);
      }
      Object.freeze(snapshot);
      let permitted = false;
      try { permitted = (await authorize(Object.freeze({tool,arguments:snapshot}))) === true; }
      catch { permitted = false; }
      await record(id, tool, permitted ? 'permitted' : 'denied', argsDigest);
      if (!permitted) throw new Error('Evidence call denied');
      if (closed) throw new Error('Bridge closed');
      const work = (async () => {
        try {
          const active = await ready();
          if (closed) throw new Error('Bridge closed');
          return await active.call(name, snapshot, {signal});
        } catch (error) {
          if (signal?.aborted) {
            await record(id, tool, 'cancelled', argsDigest);
            throw new Error('Evidence call cancelled');
          }
          await record(id, tool, 'transport_error', argsDigest);
          throw error;
        }
      })();
      pending.add(work);
      try {
        const result = await work;
        await record(id, tool, result.isError ? 'tool_error' : 'completed', argsDigest);
        return result;
      } finally { pending.delete(work); }
    },
    async close() {
      if (!closed) {
        closed = true;
        // Drain in-flight calls before closing the underlying bridge so a
        // close during a call never abandons a live audit record mid-write.
        await Promise.allSettled([...pending]);
        await bridge.close();
        if (reconnecting) await reconnecting.catch(()=>{});
      }
    }
  });
}
