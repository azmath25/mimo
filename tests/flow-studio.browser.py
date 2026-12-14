"""Offline UI contract tests. Set CHROMIUM_EXECUTABLE for a custom browser."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
import os

mock = """
document.getElementById('cloudGate').remove();
window.requests=[];
const job={workflow_id:"pages",job_id:"example-job",status:"completed",sequence:1};
window.MimoCloud={authorized:true, request:async (url,options={})=>{
  requests.push({url,options});
  if(url==="/v1/workflows")return {workflows:[{id:"normalize"}]};
  if(url.endsWith("/validate"))return {initial_runs:5,max_microusd:60000,order:["input","worker"]};
  if(url.endsWith("/jobs"))return options.body?job:[job];
  if(url.includes("/events?"))return [{sequence:1}];
  if(url.endsWith("/revise"))return job;
  if(url.endsWith("/revisions/new"))return {outputs:"new output",previous:"old"};
  if(url.endsWith("/revisions/old"))return {outputs:"prior output"};
  if(url.endsWith("/example-job"))return {...job,exports:{answers:[]},tasks:[
    {block_id:"input",group_id:"p1",revision:1,state:"ready",revision_id:"initial"},
    {block_id:"worker",group_id:"p1",revision:2,state:"ready",revision_id:"new"}]};
  throw Error(url);
}};
"""
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(Path(__file__).resolve().parents[1])))
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE"), args=["--no-sandbox"])
    page=browser.new_page()
    page.set_default_timeout(4000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("dialog",lambda d:d.accept("check formula") if d.type=="prompt" else d.accept())
    page.route("**/cloud-auth.js",lambda r:r.fulfill(body=mock,content_type="text/javascript"))
    for width in [1280,390,320]:
        page.set_viewport_size({"width":width,"height":850})
        page.goto("http://127.0.0.1:%d/flows.html"%server.server_port)
        page.wait_for_selector("#cards .block")
        assert page.locator("#cards .block").count()==4
        assert page.evaluate("document.documentElement.scrollWidth")<=width
        page.click("#add")
        assert page.locator("#cards .block").count()==5
        page.click("#remove")
        page.click("#json")
        page.fill("#raw","{}")
        page.click("#apply")
        assert page.inner_text("#error")
        page.click("#close")
        page.click("#launch")
        page.get_by_text("worker / p1",exact=False).click()
        page.get_by_text("Previous revision").click()
        page.wait_for_function("document.querySelector('#output').innerText.includes('prior output')")
        page.get_by_text("Revise",exact=True).click()
        assert page.evaluate("""requests.some(r=>r.options.headers?.['Idempotency-Key']) &&
          requests.some(r=>r.options.body?.expected_revision_id==='new')""")
        assert not errors,errors
        print("PASS",width)
    browser.close()
server.shutdown()
