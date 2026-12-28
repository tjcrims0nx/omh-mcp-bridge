// Human-operated terminal only, not exposed to the directory page or MCP.
import { pathToFileURL } from 'node:url';
import { createOpenAIModelsPreview } from '../src/connectors/openai-models.mjs';

export async function runOpenAIOperator(connector, { ask, say }) {
  try {
    say('OpenAI API · project-key model preview, not ChatGPT sign-in.');
    say('One GET to https://api.openai.com/v1/models. No inference, files, or chat history. Key input is hidden.');
    if (await ask('Type CONNECT to allow this read, or Enter to exit: ') !== 'CONNECT') return;
    let key = await ask('OpenAI project API key (hidden; empty cancels): ');
    if (!key) return;
    const pending = connector.connect(key);
    key = ''; // The preview owns only the in-flight request; do not retain the input here.
    const { ids, partial } = await pending;
    say(ids.length ? 'Model IDs reported by OpenAI:' : 'OpenAI returned no displayable model IDs.');
    for (const id of ids) say('  ' + id);
    if (partial) say('Partial list: only the first page and up to 100 displayable IDs are shown.');
    await ask('Press Enter to disconnect. ');
  } finally {
    connector.disconnect();
    say('Disconnected locally. No project key was revoked at OpenAI.');
  }
}

// Hidden raw TTY input, no readline history or shell arguments. Reject control/oversize
// pastes rather than editing them into a different credential. Restore on every exit.
export function readHiddenLine(input, output, prompt) {
  return new Promise((resolve, reject) => {
    const wasRaw = Boolean(input.isRaw);
    const line = Buffer.alloc(1024);
    let len = 0;
    function finish(error) {
      input.off('data', data); input.off('end', stop); input.off('error', stop);
      input.off('close', stop);
      process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('SIGHUP', stop);
      input.pause();
      try { input.setRawMode(wasRaw); } catch { error = true; }
      const answer = error ? '' : line.toString('ascii', 0, len);
      line.fill(0);
      output.write('\n');
      if (error) reject(new Error('Input cancelled.')); else resolve(answer);
    }
    const stop = () => finish(true);
    function data(chunk) {
      for (let i = 0; i < chunk.length; i++) {
        const n = chunk[i];
        if (n === 10 || n === 13) {
          const tail = chunk.subarray(i + 1);
          finish(tail.length !== 0 && !(n === 13 && tail.length === 1 && tail[0] === 10)); return;
        }
        if (n === 8 || n === 127) { if (len) line[--len] = 0; continue; }
        if (n < 32 || n > 126 || len >= line.length) { stop(); return; }
        line[len++] = n;
      }
    }
    input.setRawMode(true);
    input.on('data', data); input.once('end', stop); input.once('error', stop);
    input.once('close', stop);
    process.once('SIGINT', stop); process.once('SIGTERM', stop); process.once('SIGHUP', stop);
    output.write(prompt);
    input.resume();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Use a private interactive terminal with no command-line arguments.'); process.exitCode = 1;
  } else {
    try {
      await runOpenAIOperator(createOpenAIModelsPreview(), {
        ask: prompt => readHiddenLine(process.stdin, process.stdout, prompt),
        say: line => process.stdout.write(line + '\n')
      });
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
