// Operator only. Not registered as an MCP tool or resource.
const LIST = 'https://api.openai.com/v1/models';
const MAX_BYTES = 262144;
const MAX_IDS = 100;
class PreviewError extends Error {}

async function readPage(response) {
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (response.redirected || (response.url && response.url !== LIST)) {
    throw new PreviewError('OpenAI redirected the request. No result was accepted.');
  }
  if (response.status !== 200) {
    const messages = {
      401: 'OpenAI did not accept this project key.',
      403: 'OpenAI denied model-list access to this project key.',
      429: 'OpenAI rate-limited this read. No retry was sent.'
    };
    throw new PreviewError(messages[response.status] || 'OpenAI did not return a model list.');
  }
  if (type !== 'application/json' || !response.body ||
      Number(response.headers.get('content-length')) > MAX_BYTES) {
    throw new PreviewError('OpenAI returned an unsupported or oversized model list.');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new PreviewError('OpenAI model list exceeded the preview limit.');
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  if (data?.object !== 'list' || !Array.isArray(data.data)) throw new PreviewError('Invalid OpenAI model list.');
  return data;
}

export function createOpenAIModelsPreview({ fetchImpl = globalThis.fetch } = {}) {
  let current = null;
  let preview = null;
  const disconnect = () => {
    current?.abort();
    current = null;
    preview = null;
  };
  const status = () => ({ connected: preview !== null });
  async function connect(key) {
    disconnect();
    if (typeof key !== 'string' || key.length > 1024 || !/^sk-proj-[a-zA-Z0-9_-]+$/.test(key) ||
        /[^a-zA-Z0-9_-]/.test(key)) {
      throw new PreviewError('Enter an OpenAI project key at the private prompt.');
    }
    const owner = new AbortController();
    current = owner;
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(15000)]);
    let response;
    try {
      response = await fetchImpl(LIST, {
        method: 'GET', headers: { Accept: 'application/json', Authorization: 'Bearer ' + key },
        signal, redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
      });
      const page = await readPage(response);
      const ids = new Set();
      let partial = page.has_more === true;
      for (const row of page.data) {
        const id = row?.id;
        // Render inert identifiers, never raw metadata, errors or credentials.
        if (row?.object !== 'model' || typeof id !== 'string' || !id.length || id.length > 256 ||
            /[^A-Za-z0-9._:/-]/.test(id) || /sk-(?:proj-|admin-|svcacct-)/i.test(id)) {
          partial = true; continue;
        }
        if (ids.has(id)) continue;
        if (ids.size === MAX_IDS) { partial = true; break; }
        ids.add(id);
      }
      if (current !== owner || signal.aborted) throw new PreviewError('Preview cancelled or timed out.');
      preview = Object.freeze({ ids: Object.freeze([...ids]), partial });
      return preview;
    } catch (error) {
      if (signal.aborted || current !== owner) throw new PreviewError('Preview cancelled or timed out.');
      if (error instanceof PreviewError) throw error;
      throw new PreviewError('Could not read the OpenAI model list. No retry was sent.');
    } finally {
      owner.abort();
      if (current === owner) current = null;
      void response?.body?.cancel().catch(() => {});
    }
  }
  return Object.freeze({ connect, disconnect, status });
}
