import { quote, compact, live, history as priceHistory } from "./market-data.js";
const svgNS = "http://www.w3.org/2000/svg";
function svgNode(tag, attributes, label) {
  const node = document.createElementNS(svgNS,tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  if (label !== undefined) node.textContent = label;
  return node;
}
function aggregate(series,maxBars) {
  const group = Math.ceil(series.length / maxBars);
  if (group<=1) return series;
  const reduced=[];
  for(let i=0;i<series.length;i+=group) {
    const chunk=series.slice(i,i+group);
    reduced.push({t:chunk[0].t,open:chunk[0].open,high:Math.max(...chunk.map(c=>c.high)),
      low:Math.min(...chunk.map(c=>c.low)),close:chunk.at(-1).close,volume:chunk.reduce((total,c)=>total+(c.volume||0),0)});
  }
  return reduced;
}
const ET = {timeZone:"America/New_York"};
const clock = t => new Date(t).toLocaleTimeString("en-US",{...ET,hour:"2-digit",minute:"2-digit",hour12:false});
const dayLabel = t => new Date(t).toLocaleDateString("en-US",{...ET,month:"short",day:"numeric"});
const axisLabel = (t,range) => range==="1D" ? clock(t) : dayLabel(t);
const fullLabel = (t,range) => (range==="1D"||range==="5D"||range==="1M") ? dayLabel(t)+", "+clock(t)+" ET" : dayLabel(t)+", "+new Date(t).toLocaleDateString("en-US",{...ET,year:"numeric"}).slice(-4);
// The candles are the underlying stock's (Robinhood public quotes, through the site's own server: the exchange keeps no price
// history). On top of them: the live mark, and the trader's own levels (entry, take profit, stop loss, estimated liquidation, limits).
// If the history cannot be fetched, the candles fall back to the marks this browser has recorded.
export function setupChart(market, initialMark) {
  const plot=document.querySelector("#price-chart"), readout=document.querySelector("#candle-readout");
  const timing=document.querySelector("#chart-timing"), chip=document.querySelector(".plot-heading .sim-chip");
  let book=null,candles=[],source="loading";
  let range="1D", chartType="candles", mark=initialMark, bars=[], drawState, pinned=false, index=-1, requested=0;
  function display(i, showGuide) {
    if (!bars.length || !drawState) return;
    index=Math.max(0,Math.min(i,bars.length-1));
    const candle=bars[index], {x,y,guide,point}=drawState;
    guide.setAttribute("x1",x(index));guide.setAttribute("x2",x(index));
    guide.setAttribute("visibility",showGuide?"visible":"hidden");
    point.setAttribute("cx",x(index));point.setAttribute("cy",y(candle.close));point.setAttribute("visibility",showGuide?"visible":"hidden");
    readout.replaceChildren();
    for(const [name,val] of [["O",quote(candle.open)],["H",quote(candle.high)],["L",quote(candle.low)],["C",quote(candle.close)],...(candle.volume?[["V",compact(candle.volume)]]:[])]) {
      const pair=document.createElement("span"), value=document.createElement("b");
      value.textContent=val;
      pair.append(name+" ",value);readout.append(pair);
    }
    timing.textContent=fullLabel(candle.t,range)+(source==="stock"?" · stock price, fills use the mark":" · live marks");
  }
  function message(text) {
    const {width,height}=plot.getBoundingClientRect();
    readout.replaceChildren();timing.textContent=text;
    plot.replaceChildren(svgNode("text",{x:width/2,y:height/2,"text-anchor":"middle",class:"chart-empty"},text));
    drawState=null;bars=[];
  }
  function render() {
    const {width,height}=plot.getBoundingClientRect();
    if(width<2 || height<2) return;
    plot.setAttribute("viewBox","0 0 "+width+" "+height);
    chip.textContent=source==="stock"?"Stock data":"Live marks";
    document.querySelector("#chart-contract").textContent=market.id+" · "+(source==="stock"?"Stock chart · "+range:(range==="1D"?"Last 24 hours":range+" chart"));
    const left=14, right=width-(width<430 ? 57 : 67), top=12, bottom=height-23;
    const priceBottom=source==="stock"?top+(bottom-top)*.73:bottom, volumeTop=priceBottom+12, plotWidth=right-left;
    if(source==="loading") return message("Loading price history…");
    bars=aggregate(candles,Math.max(10,Math.floor(plotWidth/4.6)));
    if(!bars.length) return message(source==="stock"?"No trades in this range":"No price history yet");
    const markValue=mark>0?mark:bars.at(-1).close;
    const maxValue=Math.max(markValue,...bars.map(b=>b.high)), minValue=Math.min(markValue,...bars.map(b=>b.low));
    const pad=Math.max(.00001,(maxValue-minValue)*.12);
    const hi=maxValue+pad,lo=minValue-pad;
    const y=v=>top+(hi-v)/(hi-lo)*(priceBottom-top);
    const each=plotWidth/bars.length, x=i=>left+(i+.5)*each, widthOfBar=Math.min(22,Math.max(1.1,each*.66));
    const nodes=[];
    for(let i=0;i<5;i++){
      const yy=top+i*(priceBottom-top)/4;
      const value=hi-i*(hi-lo)/4;
      nodes.push(svgNode("line",{x1:left,x2:right,y1:yy,y2:yy,class:"plot-grid"}));
      if(!(mark>0)||Math.abs(yy-y(mark))>13) nodes.push(svgNode("text",{x:right+5,y:yy+3},quote(value).slice(1)));
    }
    // With little history, fewer labels: they would sit on top of each other.
    const ticks=Math.min(4,bars.length);
    for(let i=0;i<ticks;i++) {
      const pos=ticks===1?0:Math.round((bars.length-1)*i/(ticks-1)),xx=x(pos);
      nodes.push(svgNode("line",{x1:xx,x2:xx,y1:top,y2:bottom,class:"plot-grid"}));
      nodes.push(svgNode("text",{x:xx,y:bottom+15,"text-anchor":i===0?"start":i===ticks-1&&ticks>1?"end":"middle"},axisLabel(bars[pos].t,range)));
    }
    const maxVolume=Math.max(1,...bars.map(b=>b.volume||0));
    for(const [i,b] of bars.entries()){
      const xx=x(i), cls=b.close>=b.open?"up":"down";
      if(source==="stock"&&b.volume){
        const volHeight=b.volume/maxVolume*(bottom-volumeTop);
        nodes.push(svgNode("rect",{x:xx-widthOfBar/2,y:bottom-volHeight,width:widthOfBar,height:volHeight,class:cls,opacity:".36","stroke-width":0}));
      }
      if(chartType==="candles"){
        nodes.push(svgNode("line",{x1:xx,x2:xx,y1:y(b.high),y2:y(b.low),class:cls,"stroke-width":1}));
        nodes.push(svgNode("rect",{x:xx-widthOfBar/2,y:Math.min(y(b.open),y(b.close)),width:widthOfBar,height:Math.max(1,Math.abs(y(b.open)-y(b.close))),class:cls,"stroke-width":0}));
      }
    }
    if(chartType==="line") nodes.push(svgNode("polyline",{points:bars.map((b,i)=>x(i)+","+y(b.close)).join(" "),fill:"none",stroke:"var(--accent)","stroke-width":2.2,"stroke-linejoin":"round"}));
    if(book) {
      // Keep the price scale stable when a stop or limit is far away: levels outside it are not drawn.
      const levels=[];
      for(const p of book.positions.filter(p=>p.symbol===market.id)) {
        levels.push([p.entry,"Entry","var(--muted)"],[p.takeProfit,"TP","var(--up)"],[p.stopLoss,"SL","var(--down)"],[p.liquidationPrice,"Liq","var(--down)"]);
      }
      for(const order of (book.orders||[]).filter(o=>o.symbol===market.id))levels.push([order.limitPrice,"Limit","var(--accent)"]);
      const labels=[];
      for(const [price,title,color] of levels) {
        if(!Number.isFinite(price)||price<=0||price<lo||price>hi)continue;
        const pixel=y(price);
        if(labels.some(other=>Math.abs(other-pixel)<14))continue;
        labels.push(pixel);
        nodes.push(svgNode("line",{x1:left,x2:right,y1:pixel,y2:pixel,stroke:color,"stroke-dasharray":"5 4",opacity:".64"}));
        nodes.push(svgNode("text",{x:left+3,y:Math.max(top+9,pixel-3),class:"position-marker",
          style:"fill:"+color+";stroke:var(--plate);stroke-width:3px;paint-order:stroke;"},title+" "+quote(price)));
      }
    }
    if(mark>0) {
      const markY=y(mark);
      nodes.push(svgNode("line",{x1:left,x2:right,y1:markY,y2:markY,stroke:"var(--accent)","stroke-dasharray":"2 4",opacity:".65"}));
      nodes.push(svgNode("rect",{x:right+1,y:markY-8,width:width-right-5,height:16,rx:2,fill:"var(--accent)"}));
      nodes.push(svgNode("text",{x:right+5,y:markY+3,class:"mark-text"},quote(mark).slice(1)));
    }
    if(source==="stock")nodes.push(svgNode("line",{x1:left,x2:right,y1:volumeTop-3,y2:volumeTop-3,class:"plot-grid"}));
    const guide=svgNode("line",{y1:top,y2:bottom,class:"hover-guide"}),point=svgNode("circle",{r:3,fill:"var(--plate)",stroke:"var(--accent)","stroke-width":2});
    nodes.push(guide,point);plot.replaceChildren(...nodes);drawState={x,y,left,each,guide,point};display(pinned&&index>=0?index:bars.length-1,pinned);
  }
  /** Fetches the candles for the current range. A failure falls back to the live marks recorded in this browser. */
  async function load() {
    const ticket=++requested, wanted=range;
    try {
      const data=await priceHistory(market.id,wanted);
      if(ticket!==requested)return;
      candles=data;source="stock";
    } catch {
      if(ticket!==requested)return;
      candles=live.series(market.id,wanted);source="marks";
    }
    render();
  }
  function select(selector,attribute,value) {
    document.querySelectorAll(selector).forEach(button=>button.setAttribute("aria-pressed",String(button.dataset[attribute]===value)));
  }
  document.querySelectorAll("[data-range]").forEach(button=>button.addEventListener("click",()=>{
    range=button.dataset.range;select("[data-range]","range",range);pinned=false;candles=[];source="loading";render();load();
  }));
  document.querySelectorAll("[data-chart-type]").forEach(button=>button.addEventListener("click",()=>{
    chartType=button.dataset.chartType;select("[data-chart-type]","chartType",chartType);render();
  }));
  plot.addEventListener("pointermove",event=>{
    if(!drawState)return;
    const offset=event.clientX-plot.getBoundingClientRect().left;
    display(Math.floor((offset-drawState.left)/drawState.each),true);
  });
  plot.addEventListener("pointerleave",()=>{if(!pinned)display(bars.length-1,false);});
  plot.addEventListener("keydown",event=>{
    if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
    event.preventDefault();pinned=true;
    display(event.key==="Home"?0:event.key==="End"?bars.length-1:index+(event.key==="ArrowLeft"?-1:1),true);
  });
  const expand=document.querySelector("#expand-chart"), panel=document.querySelector("#chart-panel");
  function setExpanded(on){
    panel.classList.toggle("expanded",on);
    expand.setAttribute("aria-pressed",String(on));expand.setAttribute("aria-label",on?"Restore chart size":"Expand chart");expand.title=expand.getAttribute("aria-label");
  }
  expand.addEventListener("click",()=>setExpanded(!panel.classList.contains("expanded")));
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&panel.classList.contains("expanded"))setExpanded(false);});
  new ResizeObserver(render).observe(plot);
  render();load();
  setInterval(()=>{if(!document.hidden)load();},60_000);
  return (value,currentBook=null)=>{mark=value;book=currentBook;if(source!=="loading")render();};
}
