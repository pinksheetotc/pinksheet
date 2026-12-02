(() => {
  const main=document.querySelector("#main");
  if(!main)return;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const players=new Set();
  const visible=new Set();
  const userPaused=new WeakSet();
  function playback(video) {
    const auto=visible.has(video) && !document.hidden && !reduced.matches && !userPaused.has(video);
    if(auto)video.play().catch(()=>{});else video.pause();
  }
  const inView=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(entry.isIntersecting && entry.intersectionRatio>=.35)visible.add(entry.target);else visible.delete(entry.target);
      playback(entry.target);
    }
  },{threshold:.35});
  function embed(frame) {
    if(frame.querySelector(".market-film"))return;
    const figure=document.createElement("figure");figure.className="market-film";
    const video=document.createElement("video");video.controls=true;video.muted=true;video.defaultMuted=true;video.loop=true;video.playsInline=true;video.preload="none";
    video.poster="/assets/dashboard-tour-poster.webp";video.src="/assets/dashboard-tour.mp4";
    video.setAttribute("aria-label","Walkthrough of the PinkSheetsOTC paper dashboard");
    const caption=document.createElement("figcaption");caption.append("Market Watch · Paper trading");
    const link=document.createElement("a");link.href="/dashboard";link.textContent="Open dashboard ↗";caption.append(link);
    figure.append(video,caption);frame.append(figure);players.add(video);inView.observe(video);
    video.addEventListener("pause",()=>{if(visible.has(video)&&!document.hidden&&!reduced.matches)userPaused.add(video);});
    video.addEventListener("play",()=>userPaused.delete(video));
    const old=frame.querySelector(":scope > :not(.market-film) video");if(old){old.pause();old.removeAttribute("src");old.removeAttribute("controls");old.load();}
  }
  const scope={
    "On-chain reference price":["Token price","Price router","History check"],"Tokenized micro-cap markets":["At launch","—","—"],
    "Treasury funding from fees":["Fees accrue","USDC capital","—"],"Position exposure tracking":["Long / short","Net exposure","—"],
    "Treasury-owned USDC pool":["—","Planned","—"],"Capital assigned per market":["—","Capped","—"],
    "Eligibility checked daily":["—","—","Six checks"],"Reduce-only controls":["—","Loss stop","Failed check"],
    "Per-market loss budget":["—","Allocation","—"],"Capped net exposure":["—","Pool limit","—"],
    "Off-session risk rules":["—","Tighter caps","—"],"Corporate-action handling":["—","Rescale","Review flags"]
  };
  const observations=["20 sessions","Market-specific","See listing rules","2"], labels=["Eligibility grace period","Market-data rule","Price history review","Product phases"];
  const text=(el,value)=>{if(el && el.textContent!==value)el.textContent=value};
  function statusCopy() {
    const replacements=new Map([
      ["Counter liquidity live","Counter opening status"],
      ["Counter liquidity · Live","Counter liquidity · Awaiting first deposit"],
      ["V1 live on Elysium. Counter liquidity and current markets are available now.","V1 contracts are deployed on Elysium. Counter NAV is $0; trading opens after the first deposit and operational checks."],
      ["Counter liquidity supports trading, with capacity based on available NAV and market limits.","Counter NAV is currently $0. New positions cannot open until the Counter is funded."],
      ["The risk desk will calibrate the proposed limits against historical prices before launch. Figures here are illustrative.","Risk parameters follow deployed contract settings. V1 trading remains closed until the Counter is funded."],
      ["The risk desk will calibrate the proposed limits against historical prices","Risk parameters follow deployed contract settings."],
      ["before launch. Figures here are illustrative.","V1 trading remains closed until the Counter is funded."],
      ["OTCQX or OTCQB tier","V2 OTCQX / OTCQB pools · Planned"],
      ["Minimum clean sessions","Price-history requirement"],
      ["Consecutive failures to wind-down","Wind-down response"],
      ["Failures to wind-down","Wind-down response"],
      ["Eligible OTC tiers","V2 OTC pool scope · Planned"],
      ["OTC tiers in scope","V2 OTC pool scope · Planned"]
    ]);
    for(const el of main.querySelectorAll("p,h1,h2,h3,h4,h5,h6,span")){
      const value=el.textContent.trim(), replacement=replacements.get(value);
      if(replacement)text(el,replacement);
    }
    const metricValues=new Map([
      ["Counter opening status","Counter opening status","Pending funding"],
      ["V2 OTC pool scope · Planned","V2 OTC pool scope · Planned","Planned"],
      ["Price-history requirement","Price-history requirement","See listing rules"],
      ["Wind-down response","Wind-down response","Reduce-only on failed check"]
    ]);
    for(const el of main.querySelectorAll("p")){
      const match=metricValues.get(el.textContent.trim());
      const card=el.closest('[data-framer-name="Sub Container"]');
      if(!match || !card)continue;
      text(el,match[1]);
      for(const value of card.querySelectorAll("p"))if(/^\d+(?:\.\d+)?$/.test(value.textContent.trim()))text(value,match[2]);
    }
  }
  function refresh() {
    statusCopy();
    main.querySelectorAll('[data-framer-name="Video Container"] .framer-4MJ3O').forEach(embed);
    for(const vid of players)if(!vid.isConnected){inView.unobserve(vid);players.delete(vid);visible.delete(vid);}
    main.querySelectorAll(".framer-199grsw > div").forEach(row=>{
      const cells=row.querySelectorAll("p"), values=scope[cells[0]?.textContent.trim()];
      if(values && cells.length===4)values.forEach((value,i)=>{text(cells[i+1],value);const icon=cells[i+1].parentElement.previousElementSibling;if(icon)icon.style.display="none";});
    });
    main.querySelectorAll('[data-framer-name="Section-Stats"] .framer-hLwWl').forEach((card,i)=>{
      const number=card.querySelector('.framer-16mya5d > :first-child');if(!number)return;
      number.classList.add("ps-counter");number.dataset.stat=observations[i%4];number.setAttribute("aria-label",observations[i%4]);
      text(card.querySelector(".framer-rskrys p"),labels[i%4]);
    });
    const riskTabs=["Exposure","Listing rules","House book","Market hours","Pool limits"];
    main.querySelectorAll('#growth-metrics [data-framer-name^="Tab "]').forEach(tab=>{
      const name=riskTabs[Number(tab.dataset.framerName.slice(4))-1];
      if(name){tab.setAttribute("role","button");tab.setAttribute("aria-label",name);}
    });
    // Each column shows a product responsibility or an area still being developed.
    const columns=[
      {name:"PinkSheetsOTC",checks:[1,1,1,1,1,1,1,1]},
      {name:"Listing registry",checks:[1,1,1,1,1,1,0,0]},
      {name:"House pool",checks:[0,0,0,0,0,0,1,1]},
      {name:"Session clock",checks:[0,0,0,0,0,0,1,0]}
    ];
    for(const matrix of main.querySelectorAll(".framer-P6r5E")){
      const rows=[...matrix.firstElementChild.children].slice(1);
      const panel=matrix.querySelector(".framer-1tgl0ga");if(!panel)continue;
      for(const [index,column] of [...panel.children].entries()){
        const spec=columns[index];if(!spec)continue;
        const logo=column.querySelector("img");if(logo)logo.alt=spec.name;
        [...column.children].slice(1).forEach((cell,j)=>{
          if(!cell.firstElementChild || j>=spec.checks.length)return;
          const yes=spec.checks[j]===1;
          cell.dataset.psCheck=yes ? "yes" : "no";
          if(index===0)cell.dataset.psPrimary="";
          cell.setAttribute("role","img");
          cell.setAttribute("aria-label",spec.name+": "+rows[j].textContent.trim()+", "+(yes?"applies":"does not apply"));
        });
      }
    }
    main.querySelectorAll('[data-framer-name="Section-Blogs"] a[href*="#note-"]').forEach(a=>{
      const fields=[...a.querySelectorAll("p,h3,h4,h5,h6")];
      for(const el of fields){
        const value=el.textContent.trim(), map=window.pinkSheetsCopy || {};
        if(/^(sep |aug |\d+ min)|chatbot|chat performance|support team|customer repl|automation helps/i.test(value)){
          const result=map[value] || map[Object.keys(map).find(k=>k.trim().toLowerCase()===value.toLowerCase())];if(result)text(el,result);
        }
      }
    });
    main.querySelectorAll('img').forEach(im=>{if(im.alt && /Botwise|Framer|AI chatbot/i.test(im.alt))im.alt="";});
    if(location.hash==="#desk-notes"&&!main.querySelector("#desk-notes"))main.querySelector('[data-framer-name="Section-Blogs"]')?.setAttribute("id","desk-notes");
  }
  // Variant swaps can replace a complete card. Batch a pass after structural changes only.
  let pending=false;
  const observer=new MutationObserver(entries=>{
    if(pending || !entries.some(e=>[...e.addedNodes].some(n=>n.nodeType===1 && (n.childElementCount>0 || n.tagName==="VIDEO"))))return;
    pending=true;requestAnimationFrame(()=>{pending=false;refresh();});
  });
  observer.observe(main,{childList:true,subtree:true});refresh();
  reduced.addEventListener("change",()=>players.forEach(playback));document.addEventListener("visibilitychange",()=>players.forEach(playback));
  // Keep the development label intact across the native page engine's late metadata update.
  const isDev=[...document.scripts].some(s=>s.textContent.includes('new EventSource("/__updates")'));
  const title=isDev?"LIVE preview":"PinkSheetsOTC · Micro-cap perpetual markets";
  const setTitle=()=>{if(document.title!==title)document.title=title};setTitle();
  new MutationObserver(setTitle).observe(document.head.querySelector("title"),{childList:true,characterData:true,subtree:true});
})();

