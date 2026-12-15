/* Page shell and Firebase login form. Native links; each page is independent. */
(function(){
  "use strict";
  const pages=[
    ["index.html","Overview","overview"],
    ["workflows.html","Workflows","workflows"],
    ["studio.html","Studio","studio"],
    ["tikz.html","TikZ Lab","tikz"],
    ["runs.html","Runs & reviews","runs"],
    ["files.html","Files","files"],
    ["diagnostics.html","Administrator","diagnostics"],
    ["models.html","AI models","models"],
    ["access.html","API access","access"],
    ["connectors.html","Connectors","connectors"],
    ["budgets.html","Budgets & usage","budgets"]
  ];
  const page=document.body.dataset.page||"overview";
  const current=page==="documents"?"files":page;
  const nav=document.createElement("nav");nav.className="mimo-global-nav";
  nav.setAttribute("aria-label","Main navigation");
  const brand=document.createElement("a");brand.className="mimo-brand";brand.href="./index.html";
  brand.setAttribute("aria-label","Mimo overview");
  const brandMarkup='<span class="mimo-brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M8 23V10l8 8 8-8v13" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><g fill="currentColor"><circle cx="8" cy="10" r="2"/><circle cx="16" cy="18" r="2"/><circle cx="24" cy="10" r="2"/></g></svg></span><span class="mimo-wordmark">Mimo</span>';
  brand.innerHTML=brandMarkup;
  if(!document.querySelector('link[rel="icon"]')){const favicon=document.createElement("link");favicon.rel="icon";favicon.href="./favicon.svg";document.head.append(favicon);}
  const links=document.createElement("div");links.className="mimo-links";
  pages.forEach(([file,title,key])=>{
    const a=document.createElement("a");a.href="./"+file;a.textContent=title;
    if(key===current)a.setAttribute("aria-current","page");links.append(a);
  });
  const user=document.createElement("div");user.className="mimo-account";
  const status=document.createElement("span");status.id="cloudStatus";status.textContent="Connecting…";
  const signout=document.createElement("button");signout.id="cloudAccountBtn";signout.type="button";signout.hidden=true;signout.textContent="Sign out";
  user.append(status,signout);nav.append(brand,links,user);
  document.body.prepend(nav);
  // Every page, including the canvas, has a main landmark. Give keyboard
  // and screen-reader users a consistent escape from the wide page menu.
  const main=document.querySelector("main");
  if(main){
    if(!main.id) main.id="mimo-main";
    main.setAttribute("tabindex","-1");
    const skip=document.createElement("a");
    skip.href="#"+main.id;
    skip.className="mimo-skip-link";
    skip.textContent="Skip to main content";
    document.body.prepend(skip);
  }
  if(!document.getElementById("cloudGate")){
    const gate=document.createElement("div");gate.className="cloud-gate";gate.id="cloudGate";
    // Firebase restores its persisted user asynchronously. Keep the login hidden
    // until authentication actually determines that sign-in is required.
    gate.hidden=true;
    gate.setAttribute("role","dialog");gate.setAttribute("aria-modal","true");gate.setAttribute("aria-label","Mimo administrator sign in");
    gate.innerHTML=`<div class="cloud-card">
      <div class="cloud-logo">${brandMarkup}</div>
      <h1>Welcome back.</h1>
      <p>Your private workflow dashboard. Sign in using the administrator account registered with the Mimo backend.</p>
      <form id="cloudLoginForm">
      <label for="cloudEmail">Email</label><input id="cloudEmail" type="email" autocomplete="username" required placeholder="you@example.com">
      <label for="cloudPassword">Password</label><input id="cloudPassword" type="password" autocomplete="current-password" required placeholder="Password">
      <button id="cloudLoginButton" type="submit">Sign in</button></form>
      <button id="cloudGoogleButton" type="button">Continue with Google</button>
      <button id="cloudSwitchAccount" type="button" hidden>Use another account</button>
      <p id="cloudAuthMessage" role="status" aria-live="polite">Connecting…</p>
    </div>`;
    document.body.append(gate);
  }
  // A blocked Firebase module must never leave an inert Connecting screen.
  setTimeout(()=>{
    const status=document.getElementById("cloudStatus");
    if(status?.textContent!=="Connecting…")return;
    const gate=document.getElementById("cloudGate"),message=document.getElementById("cloudAuthMessage");
    if(!gate||!message)return;
    gate.hidden=false;status.textContent="Connection unavailable";
    message.textContent="Authentication did not initialize. Check your connection and reload.";
    const reload=document.createElement("button");reload.type="button";reload.textContent="Reload";
    reload.onclick=()=>location.reload();message.after(reload);
  },15000);
  // Keep authentication selectors identical for the separate SPA-free pages.
  // Add a small execution-mode surface without modifying the frozen editor.
  // The enhancement reuses Studio's existing draft/save and readiness checks.
  if(current==="studio"){
    const controls=document.createElement("script");
    controls.src="./studio-run-options.js";
    controls.async=true;
    document.body.append(controls);
  }
  window.MimoSite={
    pages,
    safe(value){return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;") },
    notice(id,message,isError=false){
      const el=document.getElementById(id);if(!el)return;
      el.textContent=String(message||"");el.classList.toggle("error",isError);
    },
    // Shared async button feedback for admin pages. A rejected request restores the controls.
    async withFeedback(button,label,work,{controls=[button]}={}){
      if(button.getAttribute("aria-busy")==="true")return;
      const old=button.textContent,states=controls.map(c=>[c,c.disabled]);
      button.setAttribute("aria-busy","true");button.textContent=label;
      controls.forEach(c=>c.disabled=true);
      try{return await work();}finally{button.textContent=old;button.removeAttribute("aria-busy");states.forEach(([c,disabled])=>{c.disabled=disabled;});}
    },
    async api(path,opts){return window.MimoCloud.request(path,opts)},
    requireCloud(){return window.MimoCloud?.authorized===true},
    whenReady(callback){
      const fn=()=>{if(window.MimoCloud?.authorized)Promise.resolve(callback()).catch(err=>console.error(err))};
      window.addEventListener("mimo:auth-changed",fn);
      if(window.MimoCloud?.authorized)fn();
    },
    currency(amount){const n=Number(amount||0);return Number.isFinite(n)?"$"+n.toFixed(4):"—"},
    date(text){try{return text?new Date(text).toLocaleString():"—"}catch{return "—"}},
  };
})();
