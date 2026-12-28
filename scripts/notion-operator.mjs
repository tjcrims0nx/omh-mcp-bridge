// Human-operated, private terminal. No hosted callback or agent-accessible data path.
import http from 'node:http';
import https from 'node:https';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { createNotionPageConnector } from '../src/connectors/notion-pages.mjs';
import { offerAttachment } from './selected-attachment.mjs';
import { displayText } from './connector-display.mjs';

const SECURE = 'https://localhost:43720/notion/callback';
const LOOPBACK = 'http://127.0.0.1:43720/notion/callback';
export function validateRedirect(uri) {
  if (uri !== SECURE && uri !== LOOPBACK) throw new Error('Use a registered local callback.');
  return new URL(uri);
}
export async function startCallback({ uri, authUrl, finish, ssl, signal }) {
  const u=validateRedirect(uri), a=new URL(authUrl), state=a.searchParams.get('state');
  if (!state || a.origin!=='https://api.notion.com' || a.pathname!=='/v1/oauth/authorize' ||
    a.searchParams.get('redirect_uri')!==u.href || (u.protocol==='https:' && (!ssl?.key || !ssl?.cert))) throw new Error('Invalid authorization settings');
  let resolve, reject, handled=false;
  const result = new Promise((yes,no)=>{resolve=yes;reject=no;});
  result.catch(()=>{}); // main awaits it after rendering the consent link
  const handler=async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method!=='GET' || req.headers.host!==u.host || !req.url?.startsWith(u.pathname+'?') ||
        req.url.length>8192 || /[\\#\r\n]/.test(req.url)) {res.writeHead(404);res.end();return;}
    let c; try { c=new URL(req.url,u.origin); } catch {res.writeHead(400);res.end();return;}
    if (c.origin!==u.origin || c.pathname!==u.pathname || handled || c.searchParams.getAll('state').length!==1 ||
       c.searchParams.get('state')!==state) {res.writeHead(400);res.end('Invalid or stale request.');return;}
    handled=true;
    try {
      const s=await finish(c.href);
      if (!s?.connected) throw new Error('Provider did not authorize');
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});
      res.end('Notion authorized. Close this tab and return to the OpenMind terminal to select a page.');
      resolve(s);
    } catch {res.writeHead(400);res.end('Authorization failed. Close this tab and retry from the terminal.');reject(new Error('Notion authorization failed'));}
  };
  const srv=u.protocol==='https:'?https.createServer(ssl,handler):http.createServer(handler);
  srv.requestTimeout=15_000;srv.headersTimeout=10_000;srv.keepAliveTimeout=1000;
  let timer;
  const close=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);srv.close();srv.closeAllConnections();};
  const abort=()=>{reject(new Error('Authorization cancelled'));close();};
  await new Promise((yes,no)=>{srv.once('error',no);srv.listen(Number(u.port),'127.0.0.1',()=>{srv.removeListener('error',no);yes();});});
  srv.on('error',abort);timer=setTimeout(abort,300_000);timer.unref();
  if (signal?.aborted) {abort();throw new Error('Authorization cancelled');}
  signal?.addEventListener('abort',abort,{once:true});
  return {result,close};
}

export async function runNotionOperator(connector,{ask,say,callback,save}) {
  let listener;
  try {
    say('Notion • session only. Preview one chosen page and its supported first-level text. No workspace search, child traversal, files or writes.');
    if ((await ask('Start authorization with your own read-only Notion connection? Type CONNECT or Enter to cancel: ')).trim()!=='CONNECT') return;
    const authUrl=connector.beginAuthorization();
    listener=await callback(authUrl,url=>connector.finishAuthorization(url));
    say('Open this link in your own browser on this computer. Confirm the integration name, read-only capabilities, and the pages you want to share. Do not forward this link.');
    say(authUrl);
    await listener.result;
    if (!connector.status().connected) throw new Error('Missing authorized session');
    say('Account authorized. Only an explicitly selected page will be read.');
    const id=(await ask('One shared page ID (32 hexadecimal characters or UUID; Enter to disconnect): ')).trim();
    if (!id) return;
    connector.selectPage(id);
    if ((await ask('Preview that page in this terminal? Type READ or Enter to disconnect: ')).trim()!=='READ') return;
    const p=await connector.readSelectedPage();
    say('Selected page: '+displayText(p.title,1024));
    const lines=p.text.slice(0,16384).split('\n').map(line=>displayText(line,16384));
    for (const line of lines) say('  '+line);
    if (p.partial) say('[Partial preview: unsupported blocks or remaining content were not fetched.]');
    await offerAttachment('notion',displayText(p.title,1024),lines.join('\n'),Boolean(p.partial),{ask,say,save,current:()=>{const s=connector.status();return s.connected&&s.hasSelectedPage;}});
  } finally {
    listener?.close();
    const d=await connector.disconnect();
    say(d.revocation==='confirmed'?'Disconnected; Notion confirmed revocation.':d.revocation==='unconfirmed'?'Local session closed. Remote revocation was not confirmed; remove access in Notion settings.':'Local session closed.');
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.length!==2 || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Run this in your own interactive terminal without arguments.');process.exitCode=1;
  } else {
    const rl=createInterface({input:process.stdin,output:process.stdout,historySize:0});
    const abort=new AbortController();rl.on('SIGINT',()=>{abort.abort();rl.close();});
    try {
      const uri=process.env.OMH_NOTION_REDIRECT_URI, u=validateRedirect(uri);
      const c=createNotionPageConnector({clientId:process.env.OMH_NOTION_CLIENT_ID,clientSecret:process.env.OMH_NOTION_CLIENT_SECRET,redirectUri:uri});
      await runNotionOperator(c,{ask:q=>rl.question(q,{signal:abort.signal}),say:s=>process.stdout.write(s+'\n'),callback:async(authUrl,finish)=>{
        const ssl=u.protocol==='https:'?{cert:await readFile(process.env.OMH_NOTION_TLS_CERT_FILE),key:await readFile(process.env.OMH_NOTION_TLS_KEY_FILE),minVersion:'TLSv1.2'}:undefined;
        return startCallback({uri,authUrl,finish,ssl,signal:abort.signal});
      }});
    } catch {console.error('Notion connection did not complete. Check the registration, page permission and local callback.');process.exitCode=1;}
    finally {rl.close();}
  }
}
