import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Trusted host configuration only. Never accept endpoint or token from model output.

// Extracted so integration tests can assert origin-pinning in isolation.
export function createPinnedFetch(endpoint) {
  const url = new URL(endpoint);
  return (input, init) => {
    const target = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (target.origin !== url.origin || target.pathname !== url.pathname || target.search || target.hash)
      throw new Error('MCP request outside configured endpoint');
    return fetch(input, { ...init, redirect: 'error' });
  };
}

export function createHttpsTransport({ endpoint, token }) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search)
    throw new Error('An HTTPS MCP endpoint without embedded credentials is required');
  if (typeof token !== 'string' || !token || /[\s\x00-\x1f\x7f]/.test(token))
    throw new Error('A valid host-provided bearer credential is required');
  return new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' },
    fetch: createPinnedFetch(endpoint)
  });
}
