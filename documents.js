/* Durable PDF job UI. Uses the existing authenticated Mimo API. */
(function(){
"use strict";
const $=id=>document.getElementById(id),safe=v=>MimoSite.safe(v),api=(p,o)=>MimoSite.api(p,o);
const notice=(s,e=false)=>MimoSite.notice("docFeedback",s,e);
const base="/v1/document-jobs";
const active=new Set(["queued","running","attention"]);
let selected=null,selection=0,versionEpoch=0,job=null,output=null,timer=null,flight=false,creating=false,enabled=false;
let intent=null,mutating=false;
async function withFeedback(button,label,fn){
 if(mutating)return;
 mutating=true;const original=button.textContent;button.textContent=label;button.disabled=true;button.setAttribute("aria-busy","true");
 clearTimeout(timer);
 try{return await fn();}finally{mutating=false;button.textContent=original;button.removeAttribute("aria-busy");button.disabled=false;schedule();}
}
const fmt=v=>JSON.stringify(v,null,2);
function parsePages(text){
 const s=text.trim().replace(/[–—]/g,"-");if(!s)return null;
 const result=new Set();
 for(const term of s.split(",")){
   const m=/^(\d+)\s*(?:-\s*(\d+))?$/.exec(term.trim());if(!m)throw Error("Use page numbers or ranges separated by commas.");
   const a=Number(m[1]),b=Number(m[2]||m[1]);if(a<1||b<a||b>100)throw Error("Page ranges must be within 1–100.");
   for(let n=a;n<=b;n++)result.add(n);
 }
 return [...result].sort((a,b)=>a-b);
}
async function loadVersions(){
 const id=$("docWorkflow").value,stamp=++versionEpoch;
 $("docVersion").innerHTML='<option value="">Choose version</option>';
 if(!id)return;
 try{const r=await api("/v1/workflows/"+encodeURIComponent(id)+"/versions");if(stamp!==versionEpoch)return;
 $("docVersion").innerHTML=(r.versions||[]).sort((a,b)=>b.version-a.version).map(v=>'<option value="'+safe(v.version)+'">v'+safe(v.version)+'</option>').join("")||'<option value="">Publish a version first</option>';
 }catch(e){if(stamp===versionEpoch)notice(e.message,true);}
}
async function init(){
 try{
 const cap=await api("/v1/capabilities");
 enabled=cap.run_api?.document_jobs_enabled===true;
 if(!enabled){$("docCreate").disabled=true;notice("Document jobs are not enabled on this backend yet. Existing single-page runs remain available.");return;}
 const [a,w]=await Promise.all([api("/v1/artifacts?limit=100"),api("/v1/workflows")]);
 $("docArtifact").innerHTML='<option value="">Choose PDF</option>'+ (a.artifacts||[]).filter(f=>f.media_type==="application/pdf").map(f=>'<option value="'+safe(f.id)+'">'+safe(f.original_filename)+'</option>').join("");
 $("docWorkflow").innerHTML='<option value="">Choose workflow</option>'+ (w.workflows||[]).map(x=>'<option value="'+safe(x.id)+'">'+safe(x.name||x.id)+'</option>').join("");
 const params=new URLSearchParams(location.search);if(params.has("artifact"))$("docArtifact").value=params.get("artifact");
 await list();
 if(params.has("job"))await choose(params.get("job"));
 }catch(e){notice(e.message,true);}
}
async function list(){
 if(!enabled)return;
 const r=await api(base+"?limit=30");
 $("docList").innerHTML=(r.jobs||[]).map(j=>'<article class="mg-row"><div class="mg-row-body"><strong>'+safe(j.workflow_id)+' · v'+safe(j.version)+'</strong><small>'+safe(j.status)+' · '+safe(j.counts?.completed||0)+'/'+safe(j.page_count)+' pages</small><small>'+safe(MimoSite.date(j.created_at))+'</small></div><button class="mg-btn small" data-job="'+safe(j.id)+'">Inspect</button></article>').join("")||'<div class="mg-empty">No document jobs yet.</div>';
}
function render(j){
 job=j;const done=j.counts?.completed||0;
 $("docMeta").textContent=j.status+" · "+done+"/"+j.page_count+" complete"+(j.reason?" · "+j.reason.replaceAll("_"," "):"")+" · "+j.id;
 $("docProgress").max=Math.max(1,j.page_count);$("docProgress").value=done;
 $("docCancel").disabled=["completed","cancelled"].includes(j.status);
 $("docPageList").innerHTML=j.pages.map(p=>{
   const inspect=p.run_id?'<button class="mg-btn small" data-output="'+safe(p.page_number)+'">Output</button><a class="mg-btn small" href="./runs.html?run='+encodeURIComponent(p.run_id)+'">Run</a>':"";
   const retry=p.run_id&&["completed","failed","cancelled","quality_failed"].includes(p.status)&&p.revision<5&&j.status!=="cancelled"?'<button class="mg-btn small" data-retry="'+safe(p.page_number)+'" data-revision="'+safe(p.revision)+'">Retry page</button>':"";
   return '<article class="mg-row"><div class="mg-row-body"><strong>Page '+safe(p.page_number)+' · '+safe(p.status)+'</strong><small>Revision '+safe(p.revision)+(p.next_attempt_at?' · retry after '+safe(MimoSite.date(p.next_attempt_at)):"")+'</small></div><div class="mg-row-actions">'+inspect+retry+'</div></article>';
 }).join("");
}
function schedule(){
 clearTimeout(timer);
 if(selected&&job&&active.has(job.status)&&!document.hidden)timer=setTimeout(()=>void refresh(),8000);
}
async function choose(id){
 selected=id;job=null;output=null;selection++;
 $("docOutput").textContent="Select a page result.";$("docDownload").disabled=true;
 $("docCancel").disabled=true;
 history.replaceState(null,"","?job="+encodeURIComponent(id));
 await refresh();
}
async function refresh(){
 if(!selected||flight||mutating){schedule();return;}
 const id=selected,stamp=selection;flight=true;
 try{const j=await api(base+"/"+encodeURIComponent(id));if(stamp===selection)render(j);}
 catch(e){if(stamp===selection)notice(e.message,true);}
 finally{flight=false;if(stamp!==selection)void refresh();else schedule();}
}
$("docWorkflow").onchange=loadVersions;
$("docForm").onsubmit=async e=>{
 e.preventDefault();if(creating||!enabled)return;
 let body;
 try{body={artifact_id:$("docArtifact").value,workflow_id:$("docWorkflow").value,version:Number($("docVersion").value),pages:parsePages($("docPages").value),concurrency:Number($("docConcurrency").value),per_page_usd:Number($("docBudget").value),instructions:$("docInstructions").value,required_exports:$("docExports").value.split(",").map(x=>x.trim()).filter(Boolean),quality_retries:Number($("docRetries").value)};
 if(!Number.isInteger(body.version)||body.version<1)throw Error("Choose a published version.");
 const sig=JSON.stringify(body);
 if(!intent||intent.sig!==sig)intent={sig,key:crypto.randomUUID()};
 if(!confirm("Create document job? Each page attempt can spend up to $"+body.per_page_usd+". Automatic retries per page: "+body.quality_retries+"."))return;
 creating=true;$("docCreate").disabled=true;const createLabel=$("docCreate").textContent;$("docCreate").dataset.originalLabel=createLabel;$("docCreate").textContent="Creating…";
 const j=await api(base,{method:"POST",body,headers:{"Idempotency-Key":intent.key}});
 intent=null;notice("Document job accepted. You can leave this page; Mimo will process the pages in the background.");
 await choose(j.id);await list();
 }catch(err){notice("Job not confirmed: "+err.message+" — retry the same request to recover its ID.",true);}
 finally{creating=false;$("docCreate").disabled=!enabled;if($("docCreate").dataset.originalLabel){$("docCreate").textContent=$("docCreate").dataset.originalLabel;delete $("docCreate").dataset.originalLabel;}}
};
$("docList").onclick=e=>{const b=e.target.closest("[data-job]");if(b)void choose(b.dataset.job);};
$("docRefresh").onclick=async()=>{try{await list();await refresh();}catch(e){notice(e.message,true);}};
$("docPageList").onclick=async e=>{
 const b=e.target.closest("button");if(!b||!selected||mutating)return;
 const id=selected,stamp=selection;b.disabled=true;
 try{
 if(b.dataset.output){const r=await api(base+"/"+encodeURIComponent(id)+"/pages/"+b.dataset.output);if(stamp!==selection)return;output=r;$("docOutput").textContent=fmt(r);$("docDownload").disabled=false;}
 if(b.dataset.retry&&confirm("Start another paid attempt for page "+b.dataset.retry+"? Existing results are retained.")){await withFeedback(b,"Retrying…",()=>api(base+"/"+encodeURIComponent(id)+"/pages/"+b.dataset.retry+"/retry",{method:"POST",body:{expected_revision:Number(b.dataset.revision)}}));if(stamp===selection){await refresh();notice("Page queued for retry.");}}
 }catch(err){notice(err.message,true);}finally{b.disabled=false;}
};
$("docCancel").onclick=async()=>{
 if(!selected||mutating||!confirm("Cancel unfinished pages? Already incurred provider charges cannot be undone."))return;
 const id=selected,stamp=selection;
 try{await withFeedback($("docCancel"),"Cancelling…",()=>api(base+"/"+encodeURIComponent(id)+"/cancel",{method:"POST"}));if(stamp===selection)await refresh();await list();notice("Cancellation submitted.");}
 catch(e){notice(e.message,true);}
};
$("docDownload").onclick=()=>{if(!output)return;const url=URL.createObjectURL(new Blob([fmt(output)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="page-"+output.page_number+"-r"+output.revision+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
document.addEventListener("visibilitychange",()=>{if(document.hidden)clearTimeout(timer);else void refresh();});
MimoSite.whenReady(init);
})();
