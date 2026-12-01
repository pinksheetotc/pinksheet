// Resolve the original design's controls to the local product and notes.
(() => {
  const desk = "/dashboard";
  const links = {
    "Home":"/","Markets":desk,"Protocol":"/#features","Desk Notes":"/#desk-notes","Desk notes":"/#desk-notes",
    "Market Watch":desk,"Dashboard":desk,"Explore markets":desk,"View market sheet":desk,"Open dashboard":desk,
    "Market Sheet":desk,"Watchlist":desk+"?view=saved","Research desk":desk,"Explore all notes":"/#desk-notes",
    "View launch plan":"/#features","Explore the pool":"/#platform","See listing rules":"/#integration",
    "Data sources":"/#context-engine","Market risks":"/#benefits","Eligible tier":"/#how-it-works",
    "Price feed":"/#context-engine","Warning flags":"/#benefits","Price floor":"/#integration","Liquidity":"/#how-it-works",
    "Spread":"/#integration","PinkSheetsOTC market research preview.":desk
  };
  const shortcuts = {"All Markets":desk,"Five-day Movers":desk+"?view=movers","Watchlist":desk+"?view=saved","Price Sources":"/#context-engine","Listing Rules":"/#integration","House Pool":"/#platform"};
  const topics = {
    "stock-perps":["Launch markets","How a stock perp works","V1 perpetuals track micro-cap stocks that already trade as tokens. A long position gains when the tracked price rises. A short position gains when it falls.","A trader holds a contract. Shares, dividends and voting rights stay with the shareholder. Each trade pays a fee that adds to the treasury."],
    "house-pool":["V2 · Building next","Inside the house book","V1 trading fees will fund one treasury-owned USDC pool. Each admitted OTC market receives a capped allocation. The pool takes the other side of each trade and carries the loss if it moves against the book.","Open-interest caps depend on dollar volume and available capital. The proposed loss stop switches the market to reduce-only at 70% of its allocation. That threshold is illustrative."],
    "registry":["V2 · Building next","Reading the registry","Every day, the proposed registry will check tier, warning flags, price floor, liquidity, price history and spread. A name must pass all six.","One failed check blocks new positions. Three consecutive failures, a tier downgrade, a halt or Caveat Emptor trigger wind-down. Positions settle at the last valid index."]
  };
  const slug = {"automating-customer-replies":"stock-perps","scaling-support-teams":"house-pool","tracking-chat-performance":"registry"};
  const identify = link => {
    const value = link.getAttribute("href") || "";
    const title = link.textContent.trim().replace(/\s+/g," ");
    const note = Object.entries(slug).find(([part]) => value.includes(part));
    if (note) return "/#note-"+note[1];
    if (title in links) return links[title];
    if (value.includes("/waitlist") || value.includes("/contact-us") || value.startsWith("https://cal.com")) return desk;
    if (value.endsWith("/blogs")) return "/#desk-notes";
    if (value.endsWith("/about")) return "/#features";
    if (value.endsWith("/pricing")) return desk;
    return null;
  };
  function equip(node) {
    if (!(node instanceof Element)) return;
    const within = selector => [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)];
    for (const link of within("a[href]")) {
      const url = identify(link);
      if (url && link.getAttribute("href") !== url) {link.setAttribute("href",url);link.removeAttribute("target");}
    }
    for (const chip of within("header .framer-17dlj3h,header [data-framer-name='Tag Container']")) {
      const url=shortcuts[chip.textContent.trim()];
      if (url) {chip.dataset.shortcut=url;chip.tabIndex=0;chip.setAttribute("role","link");}
    }
    for (const input of within("[data-framer-name='Message Container'] textarea")) {
      input.setAttribute("aria-label","Search the market sheet");input.setAttribute("placeholder"," ");
      const form=input.closest("form");form.querySelector("button")?.setAttribute("aria-label","Search markets");
      const plus=form.querySelector("[data-framer-name='Image']");
      if(plus){plus.dataset.shortcut=desk;plus.tabIndex=0;plus.setAttribute("role","link");plus.setAttribute("aria-label","Browse all issuers");}
    }
    for(const section of within('[data-framer-name="Section-Blogs"]')) section.id="desk-notes";
  }
  function marketSearch(form) {
    const value=form.querySelector("textarea")?.value.trim() || "";
    location.assign(desk+(value?"?q="+encodeURIComponent(value):""));
  }
  function showNote() {
    const topic=topics[location.hash.slice(6)];
    let modal=document.querySelector("#desk-note-dialog");
    if(!topic){if(modal?.open)modal.close();return;}
    if(!modal){
      modal=document.createElement("dialog");modal.className="ps-note";modal.id="desk-note-dialog";modal.setAttribute("aria-labelledby","desk-note-title");
      modal.innerHTML='<button type="button" aria-label="Close desk note">×</button><small></small><h2 id="desk-note-title"></h2><p></p><p></p>';
      document.body.append(modal);
      modal.querySelector("button").onclick=()=>modal.close();
      modal.addEventListener("close",()=>{if(location.hash.startsWith("#note-"))history.replaceState(null,"","/#desk-notes");});
    }
    [...modal.querySelectorAll("small,h2,p")].forEach((el,i)=>el.textContent=topic[i]);if(!modal.open)modal.showModal();
  }
  document.addEventListener("submit",event=>{event.preventDefault();event.stopImmediatePropagation();marketSearch(event.target);},true);
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape"){
      const modal=document.getElementById("desk-note-dialog");
      if(modal?.open){event.preventDefault();event.stopImmediatePropagation();modal.close();return;}
    }
    if(event.key==="Enter"&&!event.shiftKey&&event.target.matches("textarea")&&!event.isComposing){event.preventDefault();marketSearch(event.target.form);return;}
    const chip=event.target.closest("[data-shortcut]");if(chip && ["Enter"," "].includes(event.key)){event.preventDefault();chip.click();}
  },true);
  document.addEventListener("click",event=>{
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const link=event.target.closest("a[href],[data-shortcut]");
    if(!link)return;
    const route=link.dataset.shortcut || identify(link) || link.getAttribute("href");
    if(!route || (!route.startsWith("/") && !route.startsWith("./#") && !route.startsWith("#")))return;
    event.preventDefault();event.stopImmediatePropagation();
    const url=new URL(route,location.href);
    if(url.hash && url.pathname===location.pathname){
      if(location.hash!==url.hash)location.hash=url.hash;
      if(url.hash.startsWith("#note-"))showNote();
      else document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
    }else location.assign(url.href);
  },true);
  document.addEventListener("DOMContentLoaded",()=>{
    equip(document.body);showNote();
    const root=document.querySelector("#main");
    if(root)new MutationObserver(records=>{for(const record of records) for(const node of record.addedNodes)equip(node);}).observe(root,{childList:true,subtree:true});
  });
  addEventListener("hashchange",showNote);
})();


