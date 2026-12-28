// Deliberate separate operator origin: never host this page in a privileged app renderer.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const assets = new Map([['/', ['index.html','text/html; charset=utf-8']],['/page.mjs',['page.mjs','text/javascript']],
  ['/attachment-ui.mjs',['attachment-ui.mjs','text/javascript']],['/selected-attachment.mjs',['../selected-attachment.mjs','text/javascript']],
  ['/page.css',['page.css','text/css']],['/browser.mjs',['browser.mjs','text/javascript']]]);
const policy = "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self' https://accounts.google.com/gsi/client https://apis.google.com; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/; frame-src https://docs.google.com https://accounts.google.com https://apis.google.com; connect-src https://www.googleapis.com/drive/v3/files/ https://accounts.google.com; img-src 'self' data: https://www.gstatic.com";
export function createGoogleDrivePageServer(port = 43719) {
  return http.createServer(async (req,res) => {
    const requested = assets.get(req.url);
    res.setHeader('Cache-Control','no-store'); res.setHeader('Content-Security-Policy',policy);
    res.setHeader('Cross-Origin-Opener-Policy','same-origin-allow-popups');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin'); res.setHeader('X-Frame-Options','DENY');
    const actualPort = port || req.socket.localPort;
    if(req.headers.host !== 'localhost:'+actualPort || (req.headers.origin && req.headers.origin !== 'http://localhost:'+actualPort) ||
      req.method !== 'GET' || !requested) { res.writeHead(404);res.end();return; }
    try {const data=await readFile(new URL(requested[0],import.meta.url));res.writeHead(200,{'Content-Type':requested[1]});res.end(data);}
    catch {res.writeHead(500);res.end('Page unavailable.');}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=createGoogleDrivePageServer();
  server.on('error',()=>{console.error('Cannot start the dedicated Google Drive operator page.');process.exitCode=1;});
  server.listen(43719,'127.0.0.1',()=>console.log('Open http://localhost:43719/ in your browser. Close this process to stop.'));
}
