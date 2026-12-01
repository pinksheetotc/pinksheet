// The native template also contains component-local colors outside its token palette.
// Classify those hard-coded neutral inks and surfaces when a dark variant mounts.
(() => {
  const root=document.querySelector("#main");
  if(!root)return;
  const pending=new Set();let scheduled=false;
  const rgb=value=>{
    const parts=value.match(/[\d.]+/g);
    return parts && parts.length>=3 ? parts.map(Number) : null;
  };
  const neutral=color=>Math.max(...color.slice(0,3))-Math.min(...color.slice(0,3))<32;
  function classify(container) {
    if(!container.isConnected || !(container instanceof Element))return;
    const panels=[],inks=[];
    for(const el of [container,...container.querySelectorAll("div,a,button,label,form,section,p,h1,h2,h3,h4,h5,h6")]){
      if(el.closest(".market-film"))continue;
      const style=getComputedStyle(el), fill=rgb(style.backgroundColor);
      if(fill && fill[3]!==0 && neutral(fill) && Math.min(...fill.slice(0,3))>215 && style.display!=="contents")panels.push(el);
      if(!el.matches("p,h1,h2,h3,h4,h5,h6") || el.closest(".framer-onvJf,.framer-EMLad"))continue;
      const ink=rgb(style.color);
      if(ink && neutral(ink) && Math.max(...ink.slice(0,3))<150)inks.push(el);
    }
    for(const el of panels)el.classList.add("ps-dark-surface");
    for(const el of inks)el.classList.add("ps-dark-text");
  }
  function schedule(node) {
    if(document.documentElement.dataset.theme!=="dark")return;
    pending.add(node);
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(()=>{scheduled=false;
      const nodes=[...pending];pending.clear();
      for(const el of nodes)if(!nodes.some(parent=>parent!==el&&parent.contains(el)))classify(el);
    });
  }
  new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1 && (n.childElementCount||n.matches('p,h1,h2,h3,h4,h5,h6')))schedule(n);}).observe(root,{childList:true,subtree:true});
  new MutationObserver(()=>schedule(root)).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  schedule(root);
})();
