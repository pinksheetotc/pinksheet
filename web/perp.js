import { CHAIN_NAME, markets, quote, live, wallet } from "./market-data.js";
import { setupChart } from "./perp-chart.js";
import { setupOrderTicket } from "./order-ticket.js";
import { setupMarketContext } from "./perp-context.js";
import { setupWallet } from "./wallet-ui.js";

const $ = s=>document.querySelector(s);
const watchKey="pinksheets.watchlist.v1";
const requested=new URLSearchParams(location.search).get("symbol")?.trim().toUpperCase();
const market=live.market(requested);
function tag(type,text,cls) {
  const el=document.createElement(type);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
const marketUrl=id=>"/perp.html?symbol="+encodeURIComponent(id);
function safeDashboardReturn() {
  const fallback=new URL("/dashboard",location.origin);
  try {
    const ref=new URL(document.referrer||fallback);
    let saved=new URL(sessionStorage.getItem("pinksheets.market-return")||fallback);
    if(ref.origin===location.origin && /^\/dashboard(?:\/|\.html)?$/.test(ref.pathname)) saved=ref;
    if(saved.origin!==location.origin || !/^\/dashboard(?:\/|\.html)?$/.test(saved.pathname))return fallback;
    saved.searchParams.delete("symbol");saved.hash="";
    sessionStorage.setItem("pinksheets.market-return",saved.href);
    return saved;
  } catch { return fallback; }
}
const returnUrl=safeDashboardReturn();
$("#back-markets").href=returnUrl.href;
document.querySelector("#loading-note")?.remove();
setupWallet($("#wallet-button"));
const banner=tag("p","","data-banner");banner.setAttribute("role","status");banner.hidden=true;
$(".term-nav").after(banner);
function showStatus() {
  const text=live.status.chainMismatch||(live.status.error?"The markets could not be loaded: "+live.status.error:"");
  banner.textContent=text;banner.hidden=!text;
}
const picker=$("#market-picker"), pickerSearch=$("#picker-search");
function renderMarkets() {
  const term=pickerSearch.value.trim().toLowerCase(), options=[];
  for(const m of markets) {
    if(!(m.name+" "+m.id).toLowerCase().includes(term))continue;
    const link=tag("a"),img=tag("img");
    img.src=m.logo;img.alt="";link.href=marketUrl(m.id);
    link.append(img,tag("span",m.name),tag("strong",m.id));options.push(link);
  }
  $("#market-options").replaceChildren(...(options.length?options:[tag("p",markets.length?"No matching markets.":"No markets are available right now.","empty-positions")]));
}
function showPicker(){pickerSearch.value="";renderMarkets();if(!picker.open)picker.showModal();pickerSearch.focus();}
$("#instrument-picker").addEventListener("click",showPicker);
$("#picker-close").addEventListener("click",()=>picker.close());
pickerSearch.addEventListener("input",renderMarkets);
picker.addEventListener("close",()=>{if(!market)location.assign(returnUrl.href);});
picker.addEventListener("click",event=>{
  if(event.target!==picker)return;
  const r=picker.getBoundingClientRect();
  if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)picker.close();
});
showStatus();
if(!market) {
  $("#terminal").hidden=true;
  $("#picker-error").hidden=!requested;
  showPicker();
} else {
  startTerminal();
}
function startTerminal(){
  const research=new URL(returnUrl);research.searchParams.set("symbol",market.id);
  $("#issuer-research").href=research.href;
  $("#terminal-title").textContent=market.id+" / USDC perps terminal";
  $("#ticker-name").textContent=market.id;$("#issuer-name").textContent=market.name;
  $("#symbol-logo").src=market.logo;
  document.querySelector(".term-footer span").lastChild.textContent=" USDC settlement on "+CHAIN_NAME;
  document.querySelector(".local-note").textContent="Orders settle in USDC on "+CHAIN_NAME+". You approve each one in your wallet.";
  if(document.title!=="LIVE preview")document.title=market.id+" / USDC · PinkSheetsOTC Perps";
  let book=live.book();
  const chartMark=setupChart(market,market.last);
  const updateContext=setupMarketContext(market);
  const orderTicket=setupOrderTicket(market);
  function savedList(){
    try {const prior=JSON.parse(localStorage.getItem(watchKey)||"[]");return new Set(Array.isArray(prior)?prior.filter(id=>live.market(id)):[]);}catch{return new Set();}
  }
  function watchButton(){
    const yes=savedList().has(market.id), b=$("#terminal-save");
    b.setAttribute("aria-pressed",String(yes));b.setAttribute("aria-label",yes?"Remove market from watchlist":"Save market to watchlist");b.title=b.getAttribute("aria-label");
  }
  $("#terminal-save").addEventListener("click",()=>{
    const saved=savedList();
    if(saved.has(market.id))saved.delete(market.id);else saved.add(market.id);
    try{localStorage.setItem(watchKey,JSON.stringify([...saved]));}catch{$("#activity-status").textContent="Browser storage is unavailable.";}
    watchButton();
  });
  function refresh(){
    book=live.book();
    showStatus();
    $("#instrument-mark").textContent=market.last>0?quote(market.last):"—";
    chartMark(market.last,book);
    updateContext(book);
    orderTicket.update(book);
    watchButton();
  }
  live.subscribe(refresh);
  wallet.subscribe(()=>refresh());
  window.addEventListener("storage",e=>{if(e.key===null||e.key===watchKey)watchButton();});
  window.addEventListener("pageshow",refresh);refresh();
}
