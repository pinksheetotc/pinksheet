import { quote, compact, change, live, explorerAddress } from "./market-data.js";

const dollars = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const amount = number => Number.isFinite(number) ? dollars.format(Math.abs(number)<.005?0:number) : "—";
function node(tag,text,className) {
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(className)el.className=className;
  return el;
}
function metric(container,label,id,help) {
  const cell=node("div"),title=node("dt",label),value=node("dd","—");
  if(help)cell.title=help;
  value.id=id;cell.append(title,value);container.append(cell);return value;
}
const bpsPerHour = bps => Number.isFinite(bps) ? (bps/100).toFixed(4)+"%" : "—";
const two = n => String(n).padStart(2,"0");
export function setupMarketContext(market) {
  const instrument=document.querySelector(".instrument"), metrics=instrument.querySelector(".instrument-metrics");
  const mark=document.querySelector("#instrument-mark"),daily=document.querySelector("#instrument-day"),volume=document.querySelector("#instrument-vol");
  daily.previousElementSibling.textContent="Session change";
  volume.previousElementSibling.textContent="Session volume";
  const tier=document.querySelector("#tier-source").closest("div");
  tier.querySelector("dt").textContent="Market class";
  const sourceCell=document.createElement("div");
  const reference=node("dd","—");
  sourceCell.append(node("dt","Reference close"),reference);
  sourceCell.title="The price this market's session change is measured from.";
  metrics.insertBefore(sourceCell,mark.closest("div").nextSibling);
  const interest=metric(metrics,"Open interest","market-oi","Notional of all open long and short positions in this market.");
  const borrow=metric(metrics,"Borrow / hr","market-borrow","Hourly borrow rate, charged to the side with more open interest. Long / short.");
  metrics.append(tier);
  const information=node("button","Contract info","contract-info");information.type="button";information.id="contract-info";information.setAttribute("aria-haspopup","dialog");
  const activity=document.querySelector(".activity");
  const summary=node("dl",undefined,"balance-strip");
  summary.setAttribute("aria-label","Account balances");
  const available=metric(summary,"Available funds","account-available","USDC you can trade with: deposited collateral plus your wallet balance.");
  const isolated=metric(summary,"Position margin","account-margin","Isolated collateral held in open positions.");
  const reserved=metric(summary,"Reserved for orders","account-reserved","Margin reserved for resting limit orders.");
  const unrealized=metric(summary,"Unrealized P&L","account-unrealized","Mark-to-market P&L across open positions, before closing fees.");
  const funds=node("div",undefined,"funds-actions");
  for(const [id,label] of [["fund-deposit","Deposit"],["fund-withdraw","Withdraw"]]){
    const b=node("button",label,"minor-button");b.type="button";b.id=id;funds.append(b);
  }
  // Deferred payouts (the PayoutDesk pays profits above the hourly limit late): a button when one can be claimed, a note while it waits.
  const claim=node("button","","minor-button");claim.type="button";claim.id="claim-payout";claim.hidden=true;
  const claimNote=node("span","","claim-note");claimNote.hidden=true;
  funds.append(claim,claimNote);
  activity.append(summary,funds);
  const specs=document.createElement("dialog");specs.className="contract-dialog";specs.setAttribute("aria-labelledby","contract-title");
  const head=node("header"),heading=node("h2","Contract details"),close=node("button","×","icon-control");
  close.type="button";close.setAttribute("aria-label","Close contract details");heading.id="contract-title";head.append(heading,close);
  const badge=node("p",market.id+" / USDC · Perpetual","contract-symbol"), list=node("dl"),fields={};
  for(const label of ["Market class","Stock Token","Collateral","Execution","Price status","Maintenance margin","Maximum leverage","Fee per fill","Spread","Borrow rate","Position cap"]){
    const term=node("dt",label),description=node("dd");
    list.append(term,description);fields[label]=description;
  }
  const tokenLink=node("a","—");tokenLink.target="_blank";tokenLink.rel="noopener noreferrer";fields["Stock Token"].append(tokenLink);
  fields.Collateral.textContent="Isolated USDC. Deposited collateral stays withdrawable.";
  fields.Execution.textContent="Market orders fill at a signed quote bounded by the on-chain mark. Limits are signed orders a keeper carries out. Exits are never blocked.";
  specs.append(head,badge,list);document.body.append(specs);
  instrument.append(information);
  information.addEventListener("click",()=>specs.showModal());close.addEventListener("click",()=>specs.close());
  specs.addEventListener("click",event=>{
    if(event.target!==specs)return;
    const rect=specs.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)specs.close();
  });
  const tape=document.querySelector("#tape-list");
  function refreshTape() {
    const marks=live.recentMarks(market.id,16);
    if(!marks.length){tape.replaceChildren(node("li","No marks seen yet","tape-row"));return;}
    const rows=marks.slice(0,15).map((m,i)=>{
      const older=marks[i+1]?.close, move=older>0?(m.close/older-1)*100:0;
      const item=node("li",undefined,"tape-row");
      item.style.setProperty("--bar",Math.min(93,Math.round(Math.abs(move)*40))+"%");
      item.style.setProperty("--tape-ink",move>=0?"var(--up)":"var(--down)");
      const d=new Date(m.t);
      item.append(node("span",two(d.getUTCHours())+":"+two(d.getUTCMinutes())+":"+two(d.getUTCSeconds())),node("span",quote(m.close).slice(1)),node("span",older>0?change(move):"—"));
      return item;
    });
    tape.replaceChildren(...rows);
  }
  return function updateContext(book) {
    const v=market.view, lim=v.limits;
    mark.textContent=market.last>0?quote(market.last):"—";
    mark.title=v.markUpdatedAt?"Mark published "+new Date(v.markUpdatedAt*1000).toLocaleString():"No mark has been published for this market yet. Marks go on-chain when the price service publishes them.";
    daily.textContent=market.hasChange?change(market.daily):"—";
    daily.className=market.daily>=0?"positive":"negative";
    volume.textContent=market.volume?compact(market.volume):"—";
    reference.textContent=v.refClose?quote(v.refClose):"—";
    interest.textContent=lim?compact(lim.longOi+lim.shortOi)+" USD":"—";
    interest.title=lim?amount(lim.longOi)+" USDC long · "+amount(lim.shortOi)+" USDC short":"";
    borrow.textContent=lim?bpsPerHour(lim.borrowLongBpsPerHour)+" / "+bpsPerHour(lim.borrowShortBpsPerHour):"—";
    const tierLink=document.querySelector("#tier-source");
    tierLink.textContent=market.tier+" ↗";tierLink.href=market.source;tierLink.title="The market's Stock Token on the explorer";
    tokenLink.textContent=market.stockToken;tokenLink.href=explorerAddress(market.stockToken);
    fields["Market class"].textContent=market.tier;
    fields["Price status"].textContent=v.statusLabel+(v.confidenceBps!==null?" · confidence "+v.confidenceBps+" bps":"");
    fields["Maintenance margin"].textContent=lim?(lim.maintenanceMarginBps/100).toFixed(2)+"% of position notional.":"—";
    fields["Maximum leverage"].textContent=lim?lim.maxLeverage+"× in the current market state.":"—";
    fields["Fee per fill"].textContent=lim?(lim.feeBps/100).toFixed(2)+"% of filled notional.":"—";
    fields.Spread.textContent=lim?(lim.openSpreadBps/100).toFixed(2)+"% when open · "+(lim.frozenSpreadBps/100).toFixed(2)+"% when frozen.":"—";
    fields["Borrow rate"].textContent=lim?bpsPerHour(lim.borrowLongBpsPerHour)+" per hour long · "+bpsPerHour(lim.borrowShortBpsPerHour)+" short.":"—";
    fields["Position cap"].textContent=lim?amount(lim.positionCap)+" USDC notional per wallet.":"—";
    document.querySelector("#fee-rate").textContent=lim?(lim.feeBps/100).toFixed(2)+"%":"—";
    const on=book.connected&&book.loaded;
    available.textContent=on?amount(book.available):"—";isolated.textContent=on?amount(book.usedMargin):"—";
    reserved.textContent=on?amount(book.reserved):"—";unrealized.textContent=on?(book.unrealized>0?"+":"")+amount(book.unrealized):"—";
    unrealized.className=book.unrealized<0?"negative":book.unrealized>0?"positive":"";
    claim.hidden=!(on&&book.claimable.length);claim.textContent="Claim "+amount(book.claimableTotal)+" USDC";
    claimNote.hidden=!(on&&!book.claimable.length&&book.pendingTotal>0);
    claimNote.textContent=claimNote.hidden?"":amount(book.pendingTotal)+" USDC payout unlocks "+new Date(book.nextClaimAt*1000).toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
    available.title=on?amount(book.collateral)+" deposited · "+amount(book.wallet)+" in your wallet":"Connect a wallet to see your funds.";
    refreshTape();
  };
}
