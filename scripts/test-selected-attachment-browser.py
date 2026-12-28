"""Offline Chromium check. Requires Playwright Python + Chromium, not any provider credential.
Optional --harness points to a local checkout of the public Harness at f896fa80;
its actual prepareFile() is executed against the file saved by Chromium.
"""
import argparse, base64, json, os, subprocess, tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
p = argparse.ArgumentParser(); p.add_argument('--harness',type=Path); args = p.parse_args()
root=Path(__file__).resolve().parents[1]
server=subprocess.Popen(['node','--input-type=module','-e',
 "import {createGoogleDrivePageServer as make} from './src/connectors/google-drive/serve.mjs';const s=make(0);s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"],
 cwd=root,stdout=subprocess.PIPE,text=True)
fixture="""export async function prepareGoogleDriveSDKs(){}
export function createGoogleDriveConnector(){let connected=false,selected=false;
return {state:()=>({connected,selected}),connect:async()=>{connected=true},
choose:async()=>{selected=true;return {title:'Selected doc'}},
preview:async()=>({title:'Selected doc',text:'One local fixture: café, 猫.'}),
disconnect:async()=>{connected=false;selected=false;return {revoked:false}}}}"""
try:
 origin='http://localhost:'+server.stdout.readline().strip()
 with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
  browser=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM_EXECUTABLE'))
  page=browser.new_page(accept_downloads=True); requests=[]; downloads=[]; errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)));page.on('download',lambda d:downloads.append(d))
  def route(r):
   requests.append(r.request.url)
   if not r.request.url.startswith(origin+'/'): return r.abort()
   if urlsplit(r.request.url).path=='/browser.mjs': return r.fulfill(content_type='text/javascript',body=fixture)
   return r.continue_()
  page.route('**/*',route);page.goto(origin)
  assert page.locator('#review-export').is_disabled()
  for id in ['prepare','connect','choose','preview','review-export']: page.locator('#'+id).click()
  assert page.locator('#export-panel').is_visible()
  exact=page.locator('#export-text').inner_text()
  assert 'Source: Google Docs' in exact and 'café, 猫.' in exact
  page.locator('#cancel-export').click();assert page.locator('#export-panel').is_hidden() and not downloads
  page.locator('#review-export').click()
  with page.expect_download() as info: page.locator('#save-export').click()
  dl=info.value;assert dl.suggested_filename=='openmind-google-drive-preview.txt'
  path=Path(tmp,dl.suggested_filename);dl.save_as(path)
  assert path.read_bytes()==exact.encode() and len(downloads)==1
  page.locator('#review-export').click();page.locator('#leave').click()
  assert page.locator('#review-export').is_disabled() and page.locator('#export-panel').is_hidden()
  assert not page.locator('#export-text').text_content() and not page.locator('#output').text_content()
  assert not errors and all(u.startswith(origin+'/') for u in requests)
  print('PASS Chromium local operator: select, preview, cancel, review, confirm, exact byte download, disconnect and clear. No external page requests.')
  if args.harness:
   # Strip types, inline the checkout's limits import. The reader logic is not reimplemented.
   ts=(args.harness/'frontend-next/src/chatFiles.ts').read_text()
   limits=json.dumps(json.loads((args.harness/'lib/chat-file-limits.json').read_text()))
   ts=ts.replace("import limits from '../../lib/chat-file-limits.json';",'const limits='+limits+';')
   js=subprocess.run(['node','--input-type=module','-e',
    "import {stripTypeScriptTypes} from 'node:module';import {readFileSync} from 'node:fs';process.stdout.write(stripTypeScriptTypes(readFileSync(0,'utf8')))"],
    input=ts,capture_output=True,text=True,check=True).stdout
   tab=browser.new_page();tab.set_content('<input type=file aria-label="Choose files">')
   tab.add_script_tag(type='module',content=js+';window.omhPrepare=prepareFile;')
   tab.wait_for_function('typeof window.omhPrepare === "function"')
   tab.get_by_label('Choose files').set_input_files(str(path))
   got=tab.evaluate("async()=>{const f=await omhPrepare(document.querySelector('input').files[0]);return [f.name,f.type,f.data,f.size]}")
   assert got==[path.name,'text/plain',base64.b64encode(path.read_bytes()).decode(),len(path.read_bytes())]
   print('PASS actual Harness prepareFile() accepted exported browser File and preserved its exact bytes. This is not an installed app or a model request.')
  browser.close()
finally:
 server.terminate();server.wait(timeout=5)
