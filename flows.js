const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const notice=(s,error=false)=>{ $("notice").textContent=s;$("notice").classList.toggle("error",error); };
const safe=fn=>async e=>{try{await fn(e);}catch(err){notice(err.message,true);}};
const button=(title,fn)=>{const b=el("button",title);b.type="button";b.onclick=safe(fn);return b;};
const pair=(...nodes)=>{const row=el("div",null,"pair");row.append(...nodes);return row;};
function field(label,value,fn,options){
  const wrap=el("label",label),control=el(options?"select":"input");
  if(options)for(const x of options)control.add(new Option(x||"Select…",x));
  control.value=value??"";
  control.onchange=safe(()=>{fn(control.value);paint();});
  wrap.append(control);return wrap;
}
const path="/v1/studio/v2/jobs";
let generation=0;
async function api(url,body,key){
  const epoch=generation;
  if(!MimoSite.requireCloud())throw Error("Sign in to use the execution service.");
  const result=await MimoSite.api(url,body?{method:"POST",body,headers:key?{"Idempotency-Key":key}:{}}:{});
  if(epoch!==generation)throw Error("Account changed.");
  return result;
}
let data,graph,selected,locations={},workflows=[],job,timer,serial=0,requestKey,submitted,details=0;
const types=["text","latex","json","number","boolean","string","document","image"];
const input=()=>graph.blocks.find(b=>b.block_type==="input");
const outputs=b=>b.ports.filter(p=>p.direction==="output");
const port=(b,direction,port_id)=>({schema:"mimo.port.v1",block_id:b.block_id,port_id,direction,types:["text"],cardinality:"one",required:true});
const inputs=b=>b.ports.filter(p=>p.direction==="input");
const source=e=>e.source_block_id+"."+e.source_port_id;
const edge=(b,p)=>graph.connections.find(e=>e.target_block_id===b.block_id&&e.target_port_id===p.port_id);
const exp=(b,p)=>graph.exports.find(e=>e.source_block_id===b.block_id&&e.source_port_id===p.port_id);
function load(value){
  const d=value?.definition;
  if(d?.schema!=="mimo.workflow.v2"||!Array.isArray(d.blocks)||!d.blocks.length||d.blocks.length>24||
    !Array.isArray(d.connections)||!Array.isArray(d.exports)||!Array.isArray(value.items)||!value.items.length||
    value.items.length>100||!value.items.every(x=>x?.values&&typeof x.values==="object")||
    !d.connections.every(e=>typeof e?.source_port_id==="string"&&typeof e.target_port_id==="string")||
    !d.exports.every(e=>typeof e?.source_port_id==="string")||
    new Set(d.blocks.map(b=>b?.block_id)).size!==d.blocks.length||
    !d.blocks.every(b=>typeof b?.block_id==="string"&&b.config&&Array.isArray(b.ports)&&b.ports.every(p=>p?.types?.length===1))||
    d.blocks.filter(b=>b.block_type==="input").length!==1)throw Error("Choose a grouped Mimo v2 request.");
  data=value;graph=d;selected=input();arrange();paint();
}
function arrange(){
  locations=new Map();
  graph.blocks.forEach((b,i)=>locations.set(b.block_id,{x:24+i*264,y:42+(i%2)*80}));
}
function connect(b,p,endpoint){
  const old=edge(b,p);
  graph.connections=graph.connections.filter(e=>e!==old);
  p.cardinality="one";
  if(!endpoint)return;
  const from=graph.blocks.find(x=>outputs(x).some(o=>x.block_id+"."+o.port_id===endpoint));
  const out=outputs(from).find(o=>from.block_id+"."+o.port_id===endpoint);
  p.types=[...out.types];
  if(out.content_schema_id)p.content_schema_id=out.content_schema_id;else delete p.content_schema_id;
  graph.connections.push({schema:"mimo.connection.v1",edge_id:crypto.randomUUID(),source_block_id:from.block_id,
    source_port_id:out.port_id,target_block_id:b.block_id,target_port_id:p.port_id,delivery:"each",streaming:"item",
    on_error:"stop_dependents",max_active:3});
}
function rename(b,p,id){
  if(!/^[a-z][a-z0-9_]{0,63}$/.test(id)||b.ports.some(x=>x!==p&&x.direction===p.direction&&x.port_id===id))throw Error("Use a unique lowercase port ID.");
  if(p.direction==="input"){const e=edge(b,p);if(e)e.target_port_id=id;}
  else{
    for(const e of [...graph.connections,...graph.exports])if(e.source_block_id===b.block_id&&e.source_port_id===p.port_id)e.source_port_id=id;
    if(b===input()&&id!==p.port_id)for(const x of data.items){x.values[id]=x.values[p.port_id]??"";delete x.values[p.port_id];}
  }
  p.port_id=id;
}
function drop(b,p){
  if(p.direction==="input")graph.connections=graph.connections.filter(e=>e!==edge(b,p));
  else{
    graph.connections=graph.connections.filter(e=>e.source_block_id!==b.block_id||e.source_port_id!==p.port_id);
    graph.exports=graph.exports.filter(e=>e!==exp(b,p));
    if(b===input())for(const x of data.items)delete x.values[p.port_id];
  }
  b.ports=b.ports.filter(o=>o!==p);paint();
}
function inspector(){
  const panel=$("inspector"),b=selected,c=b.config;
  panel.replaceChildren(field("Block name",b.display_name,x=>b.display_name=x));
  $("remove").disabled=b===input();
  if(b!==input()){
    const ids=[...new Set(["",c.workflow_id,...workflows.map(w=>w.id)])];
    panel.append(field("Published workflow",c.workflow_id,x=>{c.workflow_id=x;c.version=1;},ids),
      pair(field("Workflow ID",c.workflow_id,x=>c.workflow_id=x),field("Version",c.version,x=>c.version=Number(x))),
      field("Quality gate · boolean export",c.quality_export,x=>{if(x)c.quality_export=x;else delete c.quality_export;}),
      button("Inspect published exports",async()=>{
        const url="/v1/workflows/"+encodeURIComponent(c.workflow_id);
        const {versions}=await api(url+"/versions");
        const published=await api(url+"/export?version="+Number(c.version));
        notice("Available versions: "+versions.map(x=>x.version).join(", ")+" · Exports: "+(published.outputs?.exports||[]).map(o=>o.name).join(", "));
      }));
  }
  for(const dir of b===input()?["output"]:["input","output"]){
    panel.append(el("h3",dir==="input"?"Inputs":"Outputs"));
    for(const p of b.ports.filter(p=>p.direction===dir)){
      const box=el("div",null,"port");
      box.append(pair(field("Port ID",p.port_id,x=>rename(b,p,x)),button("Remove",()=>drop(b,p))));
      if(dir==="input"){
        const e=edge(b,p);
        const names=graph.blocks.filter(x=>x!==b).flatMap(x=>outputs(x).map(o=>x.block_id+"."+o.port_id));
        box.append(field("Connect from",e?source(e):"",v=>connect(b,p,v),["",...names]));
        if(e)box.append(field("Delivery · "+p.types[0],e.delivery,v=>{
          e.delivery=v;p.cardinality=v==="whole_collection"?"many":"one";
          if(v==="whole_collection")e.streaming="none";
          if(v==="join_by_group")e.join_key="group_id";else delete e.join_key;
        },["each","join_by_group","whole_collection"]),
        pair(field("Stream",e.streaming,v=>e.streaming=v,e.delivery==="whole_collection"?["none"]:["item","none"]),
          field("Max active",e.max_active,v=>e.max_active=Number(v))));
      }else{
        const exported=exp(b,p);
        box.append(field("Type",p.types[0],v=>{
          p.types=[v];delete p.content_schema_id;
          for(const other of graph.blocks)for(const i of inputs(other)){
            const e=edge(other,i);
            if(e&&source(e)===b.block_id+"."+p.port_id){i.types=[v];delete i.content_schema_id;}
          }
        },types),field("Final export name · optional",exported?.name,x=>{
          graph.exports=graph.exports.filter(entry=>entry!==exported);
          if(x)graph.exports.push({name:x,source_block_id:b.block_id,source_port_id:p.port_id,delivery:exported?.delivery||"collection"});
        }));
        if(exported)box.append(field("Return as",exported.delivery,x=>exported.delivery=x,["collection","stream_manifest","single_item"]));
      }
      panel.append(box);
    }
    panel.append(button("＋ Add "+dir,()=>{
      let i=1;while(b.ports.some(p=>p.port_id===dir+i))i++;
      b.ports.push(port(b,dir,dir+i));paint();
    }));
  }
}
function drawLinks(){
  $("links").replaceChildren();
  for(const e of graph.connections){
    const a=locations.get(e.source_block_id),b=locations.get(e.target_block_id);if(!a||!b)continue;
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");
    path.setAttribute("d","M"+(a.x+208)+" "+(a.y+48)+" C"+(a.x+260)+" "+(a.y+48)+" "+(b.x-52)+" "+(b.y+48)+" "+b.x+" "+(b.y+48));
    path.setAttribute("stroke",e.streaming==="item"?"#387acd":"#178777");path.setAttribute("stroke-width","2");
    path.setAttribute("fill","none");$("links").append(path);
  }
}
function canvas(){
  const host=$("cards");host.replaceChildren();$("plane").style.width=Math.max(1100,graph.blocks.length*265+200)+"px";
  graph.blocks.forEach((b,i)=>{
    const card=button("",()=>{selected=b;canvas();inspector();}),pt=locations.get(b.block_id);
    card.className="block"+(b===selected?" selected":"");
    const handle=el("strong",(i+1)+" · "+b.display_name);
    card.append(handle);
    for(const p of inputs(b))card.append(el("span","● "+p.port_id+" · "+p.types[0]));
    for(const p of outputs(b))card.append(el("span",p.port_id+" · "+p.types[0]+" ●","out"));
    if(b.config.quality_export)card.append(el("span","✓ "+b.config.quality_export));
    const move=()=>{card.style.left=pt.x+"px";card.style.top=pt.y+"px";};
    handle.onpointerdown=e=>{
      handle.setPointerCapture(e.pointerId);const x=e.clientX-pt.x,y=e.clientY-pt.y;
      handle.onpointermove=ev=>{pt.x=Math.max(0,Math.min($("plane").clientWidth-210,ev.clientX-x));pt.y=Math.max(0,Math.min(800,ev.clientY-y));move();drawLinks();};
      handle.onlostpointercapture=()=>handle.onpointermove=null;
    };
    move();host.append(card);
  });
  drawLinks();
}
function paint(){
  canvas();inspector();
  for(const [id,obj,k,n] of [["title",graph,"title"],["flowid",graph,"workflow_id"],["mode",graph,"execution_mode"],
      ["parallel",graph,"default_max_active",1],["slots",data,"max_runs",1]]){
    $(id).value=obj[k];$(id).onchange=()=>{obj[k]=n?Number($(id).value):$(id).value;estimate();};
  }
  $("usd").value=data.per_run_microusd/1e6;
  $("usd").onchange=()=>{data.per_run_microusd=Math.round(Number($("usd").value)*1e6);estimate();};
  $("groups").replaceChildren();
  for(const item of data.items){
    const row=pair(field("Group",item.group_id,v=>item.group_id=v),field("Page",item.page_number,v=>item.page_number=v?Number(v):null));
    for(const p of outputs(input())){
      const type=p.types[0],k=p.port_id,v=item.values[k];
      row.append(field(k+" · "+(["image","document"].includes(type)?"artifact ID":type),typeof v==="string"?v:JSON.stringify(v),x=>{
        item.values[k]=["json","number","boolean"].includes(type)?JSON.parse(x):x;
      }));
    }
    row.append(button("Remove",()=>{if(data.items.length>1)data.items=data.items.filter(i=>i!==item);paint();}));$("groups").append(row);
  }
  estimate();
}
function estimate(){
  const n=graph.blocks.filter(x=>x!==input()).reduce((s,b)=>s+(inputs(b).some(p=>edge(b,p)?.delivery==="whole_collection")?1:data.items.length),0);
  $("count").textContent=n+" planned runs · "+data.items.length+" groups";
  $("estimate").textContent="Policy ceiling $"+(data.max_runs*data.per_run_microusd/1e6).toFixed(6);
}

$("load").onclick=()=>$("file").click();
$("file").onchange=safe(async()=>{
  const f=$("file").files[0];$("file").value="";if(!f)return;
  if(f.size>4000000)throw Error("Request exceeds 4 MB.");
  load(JSON.parse(await f.text()));
});
$("download").onclick=safe(()=>{
  const a=el("a");a.download="workflow.job.json";
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});
$("layout").onclick=()=>{arrange();canvas();};
$("json").onclick=()=>{$("raw").value=JSON.stringify(data,null,2);$("error").textContent="";$("editor").showModal();};
$("close").onclick=()=>$("editor").close();
$("apply").onclick=()=>{
  try{load(JSON.parse($("raw").value));$("editor").close();}
  catch(e){$("error").textContent=e.message;}
};
$("add").onclick=safe(()=>{
  if(graph.blocks.length>=24)throw Error("At most 24 blocks.");
  let n=1;while(graph.blocks.some(b=>b.block_id==="worker"+n))n++;
  const b={block_id:"worker"+n,display_name:"Worker "+n,block_type:"worker",config:{workflow_id:workflows[0]?.id||"",version:1}};
  b.ports=[port(b,"input","prompt"),port(b,"output","result")];
  const out=outputs(selected)[0];
  if(out)connect(b,b.ports[0],selected.block_id+"."+out.port_id);
  locations.set(b.block_id,{x:24+graph.blocks.length*264,y:60});
  graph.blocks.push(b);selected=b;paint();$("viewport").scrollLeft=$("plane").offsetWidth;
});
$("remove").onclick=()=>{
  if(selected===input())return;
  for(const p of [...selected.ports])drop(selected,p);
  graph.blocks=graph.blocks.filter(b=>b!==selected);selected=input();arrange();paint();
};
$("group").onclick=safe(()=>{
  if(data.items.length>=100)throw Error("At most 100 groups.");
  let i=1;while(data.items.some(x=>x.group_id==="group"+i))i++;
  data.items.push({group_id:"group"+i,values:{}});paint();
});
async function validate(request){
  const plan=await api(path+"/validate",request);
  const summary=plan.initial_runs+" initial runs · maximum $"+(plan.max_microusd/1e6).toFixed(6);
  notice(summary+" · "+plan.order.join(" → "));return summary;
}
$("check").onclick=safe(()=>validate(structuredClone(data)));
$("launch").onclick=safe(async()=>{
  $("launch").disabled=true;
  try{
    const request=structuredClone(data),signature=JSON.stringify(request);
    const summary=await validate(request);
    if(signature!==JSON.stringify(data))throw Error("Request changed. Validate again.");
    if(!confirm(summary+"\nStart this job?"))return;
    if(submitted!==signature){submitted=signature;requestKey=crypto.randomUUID();}
    const result=await api(path,request,requestKey);
    submitted=null;notice("Job created · "+result.job_id);await openJob(result.job_id);await listJobs();
  }finally{$("launch").disabled=false;}
});
async function inspect(id,revision){
  const seq=++details;
  const r=await api(path+"/"+id+"/revisions/"+revision);
  if(id!==job||seq!==details)return;
  $("output").textContent=JSON.stringify(r,null,2);
  $("tools").replaceChildren();
  if(r.previous)$("tools").append(button("Previous revision",()=>inspect(id,r.previous)));
}
async function revise(id,t){
  const instruction=prompt("Correction for "+t.block_id+" · "+t.group_id+"? Leave empty to retry.");
  if(instruction===null||!confirm("Rerun this task and dependent tasks within the remaining job budget?"))return;
  await api(path+"/"+id+"/revise",{block_id:t.block_id,group_id:t.group_id,expected_revision_id:t.revision_id,instruction});
  await openJob(id);
}
let after=0;
async function openJob(id){
  clearTimeout(timer);serial++;details++;job=id;after=0;
  for(const key of ["tasks","output","tools","events"])$(key).replaceChildren();
  $("stop").disabled=true;await poll(id,serial);
}
async function poll(id,ticket){
  const url=path+"/"+id,r=await api(url);
  if(ticket!==serial)return;
  const active=["running","queued","review"].includes(r.status);
  $("stop").disabled=!active;
  $("tasks").replaceChildren(el("b",r.workflow_id+" · "+r.status+" "+(r.reason||"")),
    button("Final exports",()=>{details++;$("tools").replaceChildren();$("output").textContent=JSON.stringify(r.exports,null,2);}));
  for(const t of r.tasks){
    const row=pair(button(t.block_id+" / "+t.group_id+" · v"+t.revision+" · "+t.state,()=>inspect(id,t.revision_id)));
    if(t.error)row.append(el("small",String(t.error)));
    if(["attention","completed"].includes(r.status)&&["ready","attention"].includes(t.state)&&t.revision<5&&t.block_id!==r.tasks[0].block_id)
      row.append(button("Revise",()=>revise(id,t)));
    $("tasks").append(row);
  }
  while(after<r.sequence){
    const events=await api(url+"/events?after="+after+"&limit=200");
    if(ticket!==serial)return;
    if(!events.length||events.at(-1).sequence<=after)break;
    for(const event of events)$("events").append(el("div",JSON.stringify(event)));
    after=events.at(-1).sequence;
  }
  if(active)timer=setTimeout(safe(()=>poll(id,ticket)),4000);
}
async function listJobs(){
  const rows=await api(path);
  $("jobs").replaceChildren(...rows.map(r=>button(r.workflow_id+" · "+r.status+" · "+r.job_id.slice(0,8),()=>openJob(r.job_id))));
  if(!rows.length)$("jobs").textContent="No jobs yet.";
}
$("stop").onclick=safe(async()=>{
  const id=job;if(!id||!confirm("Cancel this job?"))return;
  await api(path+"/"+id+"/cancel",{});await openJob(id);await listJobs();
});
$("refresh").onclick=safe(async()=>{await listJobs();if(job)await openJob(job);});
const example=async()=>load(await (await fetch("./example-flow.json")).json());
$("example").onclick=safe(()=>{if(confirm("Replace the current request with the example?"))return example();});
window.addEventListener("mimo:auth-changed",()=>{
  generation++;serial++;details++;clearTimeout(timer);job=null;submitted=null;workflows=[];
  for(const key of ["tasks","output","tools","events","jobs","raw","notice"])$(key).replaceChildren();
  $("raw").value="";$("editor").close();$("stop").disabled=true;
  if(!MimoSite.requireCloud()){
    data=graph=selected=null;
    for(const k of ["groups","cards","inspector","links"])$(k).replaceChildren();
    for(const k of ["title","flowid"])$(k).value="";
    safe(example)();
  }
});
await safe(example)();
MimoSite.whenReady(safe(async()=>{
  const result=await api("/v1/workflows");workflows=result.workflows||[];if(data)inspector();
  await listJobs();
}));
