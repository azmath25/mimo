/* Mimo operational readiness: pure, read-only summarizer. No provider requests. */
(function(root){
"use strict";
const count=v=>Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):null;
const metric=(name,value,warning=false)=>({name,value,warning});
function summarize(report){
  const results=[];
  const {capabilities,dispatch,rpm,parallel,connectors,budgets,installations,projects}=report||{};
  const none="Unavailable — not confirmed";
  const ready=(obj)=>obj&&typeof obj==="object";
  if(ready(dispatch)){
    const urgent=count(dispatch.counts?.exhausted)||0;
    const pending=count(dispatch.ready_to_dispatch);
    results.push(metric("Dispatch outbox",dispatch.status+" · "+(pending??"?")+" ready · "+urgent+" exhausted",dispatch.status!=="ok"||urgent>0));
    results.push(metric("Recovery", "Database view only; scheduled recovery not verified"));
  }else results.push(metric("Dispatch outbox",none,true));
  if(ready(rpm)){
    const num=count(rpm.policy_count);
    results.push(metric("Model RPM limits", num===0?"No configured policies — provider calls uncapped by RPM":num===null?none:num+" enforced policies",num===0||num===null));
    results.push(metric("Provider 429s (last hour)",String(count(rpm.totals?.provider_429_last_hour)??"?"),
      rpm.status!=="ok"));
    results.push(metric("RPM alert delivery",rpm.alert_delivery_configured===true?"Reported configured":"Not configured by Mimo",rpm.alert_delivery_configured!==true));
  }else results.push(metric("Model RPM limits",none,true));
  if(ready(parallel)){
    results.push(metric("Parallel orchestration",String(parallel.status||"unknown")+" · "+
      String(count(parallel.expired_running_leases)??"?")+" expired leases",parallel.status!=="ok"));
    if(ready(parallel.worker_policy)){
      const p=parallel.worker_policy;
      const caps=Object.entries(p.kind_limits||{}).map(([k,v])=>k+": "+v).join(", ");
      results.push(metric("Administrator capacity",String(p.per_run_limit)+" tasks/run"+(caps?" · "+caps:"")));
      results.push(metric("Worker queues",p.separate_queue_kinds?.length?p.separate_queue_kinds.join(", "):"Shared queue · typed routing available"));
      const admin=parallel.administrator;
      if(ready(admin)){
        results.push(metric("Global worker admission",String(admin.active_total??"?")+" / "+String(admin.global_limit??"?")+" active leases"));
        const kinds=new Set([...Object.keys(admin.global_kind_limits||{}),...Object.keys(admin.active||{}),...Object.keys(admin.queued||{})]);
        for(const k of [...kinds].sort()){
          results.push(metric("Worker · "+k,String(count(admin.active?.[k]??0)??"?")+" active / "+String(admin.global_kind_limits?.[k]??admin.global_limit??"?")+" capacity · "+String(count(admin.queued?.[k]??0)??"?")+" queued"));
        }
        const queues=Object.entries(admin.queue_mapping||{}).map(([k,v])=>k+": "+v).join(" · ");
        results.push(metric("Configured queue routing",queues||none));
        const states=Object.entries(admin.document_states||{}).map(([k,v])=>k+": "+v).join(" · ");
        results.push(metric("Document jobs",states||"No recorded documents"));
        const cost=Number(admin.spend_last_24h_usd),held=Number(admin.reserved_usd);
        results.push(metric("Recorded AI spend (24 h)",Number.isFinite(cost)?"$"+cost.toFixed(4):none));
        results.push(metric("Pending / uncertain spend",Number.isFinite(held)?"$"+held.toFixed(4):none,Number.isFinite(held)&&held>0));
        results.push(metric("Monitoring scope","Neon worker leases and queued nodes; not physical Cloud Tasks queue depth"));
      }else results.push(metric("Global worker admission",none,true));
    }
  }else results.push(metric("Parallel orchestration",none,true));
  if(ready(connectors)){
    results.push(metric("Connector outcomes",String(connectors.status||"unknown")+" · "+
      String(count(connectors.uncertain_outcomes)??"?")+" uncertain",connectors.status!=="ok"));
  }else results.push(metric("Connector outcomes",none,true));
  results.push(ready(installations)&&Array.isArray(installations.installations)
    ?metric("Connector installations",String(installations.installations.length),installations.installations.length===0)
    :metric("Connector installations",none,true));
  results.push(ready(budgets)&&Array.isArray(budgets.policies)
    ?metric("Spending policies",String(budgets.policies.length)+" configured",budgets.policies.length===0)
    :metric("Spending policies",none,true));
  results.push(ready(projects)&&Array.isArray(projects.projects)
    ?metric("API projects",String(projects.projects.length)+" registered")
    :metric("API projects",none,true));
  results.push(metric("TikZ compiler",capabilities?.compiler?.enabled===true
    ?"Configured; real compilation has not been verified":"Unavailable or not configured",
    capabilities?.compiler?.enabled!==true));
  results.push(metric("Background dispatch on this API",capabilities?.run_api?.background_configured===true
    ?"Advertised configured; live queue and worker still require verification":"Not advertised as configured on this API",
    capabilities?.run_api?.background_configured!==true));
  results.push(metric("Live provider call","Not tested — this dashboard never makes billable AI requests"));
  return results;
}
const API={summarize};
root.MimoOps=API;
if(typeof module!=="undefined"&&module.exports)module.exports=API;
})(typeof window!=="undefined"?window:globalThis);
