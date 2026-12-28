// One local human per ephemeral GitHub device flow. Never load with the MCP server.
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { createGitHubConnector } from '../connectors/github/github.mjs';

import { offerAttachment } from './selected-attachment.mjs';
import { displayText } from './connector-display.mjs';

export async function runGithubOperator(connector, { ask, say, wait = sleep, save }) {
  try {
    say('GitHub • session only. Reads names, and issue/PR numbers and titles for one selected repository. No code, comments, files or writes.');
    const consent = (await ask('Type CONNECT for your personal account. Only if you own OpenMind-Sec and approve its selected-repository installation, type OWNER CONNECT OpenMind-Sec. Enter cancels: ')).trim();
    if (consent !== 'CONNECT' && consent !== 'OWNER CONNECT OpenMind-Sec') return;
    const d = await connector.begin(consent === 'CONNECT' ? 'personal' : consent);
    if (d.verificationURI !== 'https://github.com/login/device' || typeof d.userCode !== 'string' || !/^[A-Za-z0-9-]{4,20}$/.test(d.userCode)) throw new Error('Device details unavailable');
    say('Open https://github.com/login/device on your own device. Check the app identity, installation selection, and requested permissions. Never share this one-time code: ' + d.userCode);
    if ((await ask('After approving on GitHub, type CHECK to check authorization or press Enter to stop: ')).trim() !== 'CHECK') return;
    let ms = d.waitMs, result;
    for (let i=0; i<240; i++) {
      if (!Number.isSafeInteger(ms) || ms < 0 || ms > 120000) throw new Error('Invalid device interval');
      await wait(ms);
      result = await connector.poll();
      if (result.state === 'choose') break;
      if (result.state !== 'pending') throw new Error('Device authorization did not complete');
      ms = result.waitMs;
    }
    if (result?.state !== 'choose' || !Array.isArray(result.repositories)) throw new Error('Device selection unavailable');
    if (!result.repositories.length) { say('No eligible repositories returned. Check the GitHub App installation and its selected repositories.'); return; }
    say('GitHub authorized. Choose one repository from this installation:');
    result.repositories.forEach((r, i) => say((i+1)+'. '+displayText(r.name)));
    const choice = (await ask('Repository number (or Enter to disconnect): ')).trim();
    if (!choice) return;
    if (!/^[1-9][0-9]{0,4}$/.test(choice) || Number(choice) > result.repositories.length) throw new Error('Invalid selection');
    const r = result.repositories[Number(choice)-1];
    connector.selectRepository(r.id);
    if ((await ask('Read the selected repository summary into this private terminal? Type READ or press Enter to disconnect: ')).trim() !== 'READ') return;
    const summary = await connector.summary();
    say('Repository: '+displayText(r.name));
    const lines=[];
    for (const [k,title] of [['issues','Open issues'],['pullRequests','Open pull requests']]) {
      if (!Array.isArray(summary[k])) throw new Error('Invalid summary');
      say(title+':');lines.push(title+':');
      for (const row of summary[k].slice(0,10)) {const line='  #'+displayText(row.number,12)+' '+displayText(row.title);say(line);lines.push(line);}
    }
    await offerAttachment('github',displayText(r.name),lines.join('\n'),false,{ask,say,save,current:()=>connector.isSelected(r.id)});
  } finally {
    await connector.disconnect();
    say('Local session closed. To remove the authorization itself, revoke the GitHub App in GitHub settings.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Run this in your own interactive terminal without arguments.'); process.exitCode=1;
  } else {
    const rl = createInterface({input:process.stdin,output:process.stdout,historySize:0});
    const abort = new AbortController();
    rl.on('SIGINT',()=>{ abort.abort(); rl.close(); });
    try {
      const ids=[process.env.OMH_GITHUB_ORG_OWNER_USER_ID,process.env.OMH_GITHUB_ORG_ID,process.env.OMH_GITHUB_ORG_INSTALLATION_ID];
      const organizationPolicy=ids.every(x=>x===undefined) ? null : {ownerUserId:Number(ids[0]),organizationId:Number(ids[1]),installationId:Number(ids[2])};
      const c = createGitHubConnector({organizationPolicy,clientId:process.env.OMH_GITHUB_APP_CLIENT_ID,appId:Number(process.env.OMH_GITHUB_APP_ID)});
      await runGithubOperator(c,{ask:q=>rl.question(q,{signal:abort.signal}),say:s=>process.stdout.write(s+'\n'),wait:ms=>sleep(ms,null,{signal:abort.signal})});
    } catch { console.error('Could not complete GitHub connection. Check app configuration, permissions and authorization, then try again.');process.exitCode=1; }
    finally { rl.close(); }
  }
}
