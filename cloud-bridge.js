/* Mimo Workflow Studio ↔ FastAPI v1 adapter. No credentials live here. */
(function (root) {
  "use strict";
  const asArray = value => Array.isArray(value) ? value : [];
  const backendType = node => {
    if (node.type === "input" || node.type === "output") return node.type;
    const execution = node.execution || (node.type === "condition" ? "condition" : ["tool", "tikz"].includes(node.type) ? "tool" : "ai");
    if (execution === "condition") return "condition";
    if (execution === "tool") return node.toolKind === "tikz" || node.type === "tikz" ? "compiler" :
      ["github-issue","api-request"].includes(node.toolKind) || node.type === "connector" ? "connector" : "tool";
    return "ai";
  };
  function resolveModel(node, models) {
    const match = asArray(models).find(m => m.enabled && (
      m.id === node.model || (m.remote_model_id === node.model &&
      (!node.provider || m.display_name.toLowerCase().includes(String(node.provider).toLowerCase()) ||
       m.provider.toLowerCase() === String(node.provider).toLowerCase()))
    ));
    return match ? match.id : String(node.model || "");
  }
  function mapPrompt(prompt) {
    // In v3.3 {{input}} refers to the current node's incoming text.
    return String(prompt || "{{input}}");
  }
  function guideFor(flow,node) {
    const lines = [
      "WORKFLOW: " + String(flow.name || "Untitled"),
      "OVERALL GOAL: " + String(flow.workflowGoal || "Not specified"),
      "BLOCKS:"
    ];
    for (const step of flow.nodes) {
      lines.push(String(step.id) + " — " + String(step.name || step.type) +
        " [" + String(backendType(step)) + "]: " + String(step.prompt || "").slice(0,3000));
    }
    lines.push("CONNECTIONS:");
    for (const edge of flow.edges) {
      lines.push(String(edge.from) + " -> " + String(edge.to));
    }
    return lines.join("\n").slice(0,32000) + "\n" +
      "Use this guide for context only; perform just your assigned block task.\n";
  }
  function toBackend(flow, workflowId, models) {
    if (!flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) throw Error("Invalid Mimo canvas");
    const id = String(workflowId || "draft").slice(0, 64);
    const edges = flow.edges.map(e => ({
      source: String(e.from), target: String(e.to),
      source_port: String(e.branchId || "out"), target_port: "in"
    }));
    const nodes = flow.nodes.map(n => {
      const type = backendType(n), original=n.nativeType===type&&n.nativeConfig&&typeof n.nativeConfig==="object"?n.nativeConfig:null, config = original?JSON.parse(JSON.stringify(original)):{};
      if(type !== "input" && type !== "output") {
        config.input_source = n.source || "connected";
        config.input_combine = n.combine || "all";
        config.manual_input = n.manualInput || "";
      }
      if (type === "ai") {
        config.model_id = resolveModel(n, models);
        // Explicitly configured fallback is considered only when the selected
        // primary model is unavailable before any billable provider request.
        config.fallback_model_ids = String(n.fallbackModels||"")
          .split(",").map(x=>x.trim()).filter(Boolean).slice(0,5);
        config.prompt = (n.includeWorkflowGuide ? guideFor(flow,n)+"\nASSIGNED TASK:\n" : "") + mapPrompt(n.prompt);
        // Each AI node controls its own completion budget; reasoning tokens count.
        // Existing workflows without the setting retain the 20,000-token default.
        const budget = Number(n.maxTokens ?? 20000);
        config.max_tokens = Number.isInteger(budget) && budget >= 64 && budget <= 20000 ? budget : 20000;
        config.response = {...(original?.response||{}),kind: ["image","json","code","chat"].includes(n.output)?n.output:"text", delivery:original?.response?.delivery||"complete"};
        if(n.agentEnabled===true){
          config.agent={...(original?.agent||{}),enabled:true,max_steps:Number(n.agentMaxSteps||4),
            tools:asArray(n.agentTools).filter(x=>typeof x==="string")};
        }
        if(n.agentEnabled!==true)delete config.agent;
        if (n.output==="image") {
          config.response.size = n.imageSize||"1024x1024";
          config.response.n = Number(n.imageCount||1);
        }
      } else if (type === "connector") {
        if(n.toolKind==="api-request") {
          const rest=root.MimoREST||(typeof require==="function"?require("./api-request.js"):null);
          if(!rest)throw Error("API Request editor is unavailable.");
          Object.assign(config,rest.config(n));config.adapter="http_rest";
        } else {
        config.installation_id = String(n.connectorInstallation || "");
        config.operation = n.connectorOperation === "read_issue" ? "read_issue" : "create_issue";
        config.args = config.operation === "read_issue"
          ? {issue_number:String(n.connectorNumber || "{{inputs.1}}")}
          : {title:String(n.connectorTitle || ""),body:String(n.connectorBody ?? "{{inputs.1}}")};
        }
      } else if (type === "tool") {
        config.tool = ({uppercase: "upper", lowercase: "lower", trim: "trim", replace: "replace", "json-field": "json_field"})[n.toolKind] || String(n.toolKind || "unsupported");
        config.input = original?.tool===config.tool?(original.input||"{{inputs.1}}"):"{{inputs.1}}";
        if (n.toolKind === "replace") {config.find = n.toolFind || ""; config.replacement = n.toolReplacement || "";}
        if (n.toolKind === "json-field") config.field = n.toolField || "";
      } else if (type === "compiler") {
        config.source = original?.source||"{{inputs.1}}";
        config.target = n.compilerTarget === "png" ? "png" : "pdf";
        if (config.target === "png") config.dpi = n.compilerDpi == null ? 160 : Number(n.compilerDpi);
      } else if (type === "condition") {
        const branches = asArray(n.branches);
        config.ports = branches.map(b => String(b.id));
        config.default_port = branches.length ? String(branches[branches.length - 1].id) : "";
        config.value = original?.value||"{{inputs.1}}";
        config.mode = "numeric";
        config.field = String(n.conditionField || "");
        config.rules = branches.filter(b => b.op !== "else").map(b => ({op: String(b.op), threshold: String(b.value), port: String(b.id)}));
      } else if (type === "output") {
        config.collect = [...new Set(edges.filter(e => e.target === n.id).map(e => e.source))];
      }
      return {id: String(n.id), type, config};
    });
    return {
      schema_version: 1, workflow_id: id, title: String(flow.name || "Untitled workflow"),
      inputs: {mimo_ui: flow},
      outputs: {exports: asArray(flow.apiExports).map(e=>({...e})),
                ...(flow.parallelExecution===true?{execution_mode:"parallel"}:{})}, nodes, edges
    };
  }
  function fromBackend(definition) {
    const id=definition?.workflow_id||"";
    const managed=id.startsWith("qnext_")||["c_mw4j0tz4_mpyp7v","c_mw5e6wmr_wma1bg"].includes(id);
    const embedded = definition?.inputs?.mimo_ui;
    if (embedded?.kind === "mimo/workflow" && Array.isArray(embedded.nodes) && Array.isArray(embedded.edges)) {
      const snapshot=JSON.parse(JSON.stringify(embedded));
      if(managed)for(const node of snapshot.nodes){
        if(backendType(node)==="ai"&&node.output!=="image")node.maxTokens=20000;
      }
      return snapshot;
    }
    const nodes = asArray(definition?.nodes).map((n, i) => ({
      nativeType:n.type,nativeConfig:JSON.parse(JSON.stringify(n.config||{})),
      source:n.config?.input_source||"connected",combine:n.config?.input_combine||"all",manualInput:n.config?.manual_input||"",
      id: String(n.id), type: n.type === "ai" ? "spark" : n.type === "compiler" ? "tikz" : n.type,
      name: String(n.config?.name || n.type), x: 60 + (i % 4) * 320, y: 130 + Math.floor(i / 4) * 240,
      execution: ["tool","compiler","connector"].includes(n.type) ? "tool" : n.type === "condition" ? "condition" : "ai",
      prompt: n.config?.prompt || "", model: n.config?.model_id || "",
      maxTokens: managed ? 20000 : n.config?.max_tokens || 20000,
      fallbackModels: asArray(n.config?.fallback_model_ids).join(", "),
      toolKind: n.type==="compiler" ? "tikz" : n.type==="connector" ? (n.config?.adapter==="http_rest"||!["read_issue","create_issue"].includes(n.config?.operation)?"api-request":"github-issue") : n.config?.tool === "upper" ? "uppercase" : n.config?.tool === "lower" ? "lowercase" : n.config?.tool === "json_field"?"json-field":n.config?.tool || "trim",
      apiInstallation:n.config?.installation_id||"",
      apiOperation:n.config?.operation||"",
      apiArgs:JSON.stringify(n.config?.args||{},null,2),
      compilerTarget:n.config?.target||"pdf",
      compilerDpi:n.config?.dpi??160,
      connectorInstallation:n.config?.installation_id||"",
      connectorOperation:n.config?.operation||"read_issue",
      connectorNumber:String(n.config?.args?.issue_number||"{{inputs.1}}"),
      connectorTitle:n.config?.args?.title||"",
      connectorBody:n.config?.args?.body||"{{inputs.1}}",
      conditionField:n.config?.field||"",
      branches: [...asArray(n.config?.ports).filter(p=>p!==n.config?.default_port),...asArray(n.config?.ports).filter(p=>p===n.config?.default_port)].map(port=>{const rule=asArray(n.config?.rules).find(r=>r.port===port);return {id:port,label:port,op:port===n.config?.default_port?"else":rule?.op||"==",value:String(rule?.threshold??"")};}),
      toolField:n.config?.field||"",toolFind:n.config?.find||"",toolReplacement:n.config?.replacement||"",
      imageSize:n.config?.response?.size||"1024x1024",imageCount:n.config?.response?.n||1,
      accept: ["text","document","image","chat"],
      output: n.type==="ai" && ["text","json","code","chat","image"].includes(n.config?.response?.kind)
        ? n.config.response.kind : "text",
      agentEnabled: n.config?.agent?.enabled===true,
      agentMaxSteps: n.config?.agent?.max_steps||4,
      agentTools: asArray(n.config?.agent?.tools)
    }));
    return {
      kind:"mimo/workflow", version:4, name:definition?.title || "Imported cloud workflow",
      nodes, edges:asArray(definition?.edges).map(e=>({from:e.source,to:e.target,...(e.source_port && e.source_port !== "out" ? {branchId:e.source_port} : {})})),
      initialInput:{format:"text",text:"",fileName:""}, workflowGoal:"", customBlocks:{},
      apiExports:asArray(definition?.outputs?.exports),
      parallelExecution:definition?.outputs?.execution_mode==="parallel"
    };
  }
  function runIssues(flow, models, capabilities = {}) {
    const errors = [];
    const nodes = asArray(flow?.nodes), edges = asArray(flow?.edges);
    // Studio's browser-created parallel runs require the Studio *itself* to
    // enqueue Cloud Tasks. An enabled Execution/Worker service alone does not
    // make the Studio draft-run endpoint background-capable.
    if (flow?.parallelExecution === true &&
        capabilities?.run_api?.background_configured !== true)
      errors.push("Parallel runs require Studio background dispatch. Ask the administrator to enable Cloud Tasks on the Studio service; Execution/Worker settings alone are insufficient.");
    if (!nodes.some(n=>n.type==="input") || !nodes.some(n=>n.type==="output")) errors.push("A cloud run needs an Input and Output block.");
    const byId=new Map(nodes.map(n=>[n.id,n]));
    const reachable=new Set(nodes.filter(n=>n.type==="input").map(n=>n.id));
    let changed=true;
    while(changed) {
      changed=false;
      for(const edge of edges) {
        if(reachable.has(edge.from)&&!reachable.has(edge.to)) {
          reachable.add(edge.to);changed=true;
        }
      }
    }
    for(const edge of edges){
      if(!byId.has(edge.from)||!byId.has(edge.to)){
        errors.push("A connection references a block that no longer exists.");
      }
    }
    const names=new Set();
    for(const item of asArray(flow?.apiExports)){
      if(!item||typeof item.name!=="string"||!/^[a-z][a-z0-9_]{0,63}$/.test(item.name)||names.has(item.name))
        errors.push("API exports need unique lowercase names.");
      else names.add(item.name);
      if(typeof item?.source!=="string"||!reachable.has(item.source))
        errors.push("API export source must be connected to an Input block.");
      if(item?.schema!==undefined && (typeof item.schema!=="object"||item.schema===null||Array.isArray(item.schema)))
        errors.push("API export schema must be a JSON Schema object.");
    }
    if(asArray(flow?.apiExports).length>16)errors.push("Only 16 named API exports are supported.");
    for (const n of nodes) {
      const type = backendType(n);
      if(type!=="input" && !edges.some(e=>e.to===n.id)){
        errors.push("Connect an upstream block to ‘"+n.name+"’.");
      }
      if(type==="output" && !reachable.has(n.id)){
        errors.push("Output ‘"+n.name+"’ cannot be reached from an Input block.");
      }
      if (type !== "input" && type !== "output") {
        if (n.source && !["connected","workflow","manual"].includes(n.source))
          errors.push("Unknown input source for " + n.name + ".");
        if (n.combine && !["all","first","latest"].includes(n.combine))
          errors.push("Unknown input combination for " + n.name + ".");
        if (n.source === "manual" && !String(n.manualInput||"").trim())
          errors.push("Manual input is empty for " + n.name + ".");
      }
      if (type === "connector") {
        if(n.toolKind==="api-request") {
          if(capabilities?.connectors?.http_rest!==true)errors.push("API Request execution is not enabled on this service.");
          try{(root.MimoREST||(typeof require==="function"?require("./api-request.js"):null)).config(n)}catch(error){errors.push(error.message)}
        } else {
        if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(String(n.connectorInstallation||"")))
          errors.push("Connector ‘"+n.name+"’ needs a valid installed adapter ID.");
        if(!["create_issue","read_issue"].includes(n.connectorOperation))
          errors.push("Connector ‘"+n.name+"’ must choose an allowed operation.");
        if(n.connectorOperation==="create_issue" && !String(n.connectorTitle||"").trim())
          errors.push("Connector ‘"+n.name+"’ requires an issue title.");
        if(n.connectorOperation==="read_issue" && !String(n.connectorNumber||"").trim())
          errors.push("Connector ‘"+n.name+"’ requires an issue number.");
        }
      }
      if (type === "ai" && !asArray(models).some(m=>m.id === resolveModel(n, models) && m.enabled)) {
        errors.push("Configure an enabled backend model for ‘" + n.name + "’ before cloud execution.");
      }
      if(type==="ai" && n.agentEnabled===true){
        const steps=Number(n.agentMaxSteps||4),tools=asArray(n.agentTools);
        if(!Number.isInteger(steps)||steps<1||steps>8)
          errors.push("Agent "+n.name+" must use 1–8 model steps.");
        if(n.output==="image")errors.push("Autonomous agents cannot directly generate images.");
        if(tools.some(t=>!["upper","lower","trim","replace","json_field"].includes(t))||new Set(tools).size!==tools.length)
          errors.push("Agent "+n.name+" uses an unsupported or duplicated tool.");
      }
      if(type === "ai" && n.maxTokens !== undefined &&
         (!Number.isInteger(Number(n.maxTokens)) || Number(n.maxTokens)<64 || Number(n.maxTokens)>20000)) {
        errors.push("Output-token budget for ‘" + n.name + "’ must be a whole number from 64 to 20000.");
      }
      if (type === "ai") {
        for (const match of String(n.prompt||"").matchAll(/\{\{\s*([^}]+)\s*\}\}/g)) {
          const token=match[1].trim();
          if(!/^(input|workflow\.input(?:\.[A-Za-z0-9_-]+)*|inputs\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)$/.test(token))
            errors.push("Unsupported prompt variable in "+n.name+": "+token);
        }
      }
      if (type === "tool" && !["uppercase","lowercase","trim","replace","json-field","quiz_figure_plan"].includes(n.toolKind)) {
        errors.push("Tool ‘" + n.name + "’ (" + (n.toolKind || "unknown") + ") is preview-only.");
      }
      if (type === "tool" && n.toolKind === "replace" && !n.toolFind) errors.push("Replace tool needs a search string.");
      if (type === "tool" && n.toolKind === "json-field" && !n.toolField) errors.push("JSON field tool needs a property path.");
      if (type === "compiler") {
        if (!capabilities?.compiler?.enabled)
          errors.push("TikZ compiler service is not enabled. Deploy the private compiler and configure COMPILER_URL.");
        if (n.toolEngine && n.toolEngine !== "pdflatex")
          errors.push("TikZ cloud compilation currently supports pdflatex only.");
        if (n.compilerTarget && !["pdf", "png"].includes(n.compilerTarget))
          errors.push("TikZ cloud compilation currently returns PDF or PNG only.");
        if (n.compilerTarget === "png" && n.compilerDpi != null &&
            (!Number.isInteger(Number(n.compilerDpi)) || Number(n.compilerDpi) < 72 || Number(n.compilerDpi) > 600))
          errors.push("TikZ PNG DPI must be an integer from 72 to 600.");
      }
      if (type === "condition") {
        if (n.conditionMode === "ai") errors.push("AI-based routing is not supported in cloud yet.");
        for (const branch of asArray(n.branches)) {
          if (branch.op !== "else" && (!["<","<=",">",">=","==","!="].includes(branch.op) || !Number.isFinite(Number(branch.value)) || String(branch.value).trim() === "")) errors.push("Invalid numeric condition in " + n.name + ": " + branch.label);
        }
        for (const branch of asArray(n.branches)) {
          if (!edges.some(e=>e.from === n.id && e.branchId === branch.id)) {
            errors.push("‘" + n.name + "’ needs a connection for branch " + branch.label + ".");
          }
        }
      }
      if (type === "output" && !edges.some(e=>e.to===n.id)) errors.push("Output ‘" + n.name + "’ has no incoming connection.");
    }
    return [...new Set(errors)];
  }
  const API = {toBackend, fromBackend, runIssues, backendType, resolveModel};
  root.MimoBridge = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
