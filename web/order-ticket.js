import { actions, explorerTx, friendlyError, isUserRejection, live, protectionProblem, quote, units, wallet } from "./market-data.js";
import { openWalletDialog } from "./wallet-ui.js";

const $ = selector => document.querySelector(selector);
const decimal = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
// Keep sub-cent ledger costs legible in reviews and receipts.
const ledgerDecimal = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:6});
const ledgerAmount = n => Number.isFinite(n) ? ledgerDecimal.format(n) : "—";
const ledgerUsdc = n => Number.isFinite(n) ? ledgerAmount(n)+" USDC" : "—";
const ledgerSigned = n => (n>0 ? "+" : "")+ledgerAmount(n);
const unitsFormat = new Intl.NumberFormat("en-US",{maximumFractionDigits:4});
const money = n => Number.isFinite(n) ? decimal.format(Math.abs(n)<.005 ? 0 : n) : "—";
const usdc = n => Number.isFinite(n) ? money(n)+" USDC" : "—";
const price = n => Number.isFinite(n) && n>0 ? quote(n) : "—";
const liquidates = n => n===0 || n===null ? "No positive trigger" : price(n);
const signed = n => (n>=.005 ? "+" : "")+money(n);
const qty = n => Number.isFinite(n) && n>0 ? unitsFormat.format(n)+" units" : "—";
const nameOf = side => side==="short" ? "Short" : "Long";
const DAY = 86_400_000;
const FEE_FALLBACK_BPS = 8;
function node(tag,text,cls){
  const e=document.createElement(tag);
  if(text!==undefined)e.textContent=text;
  if(cls)e.className=cls;
  return e;
}
function status(id,text){
  const el=$(id);el.textContent=text||"";el.hidden=!text;
}
function rows(items){
  return items.filter(Boolean).map(([label,value,emphasis])=>{
    const row=node("div",undefined,emphasis?"key-row":""),dd=node("dd");
    if(value instanceof Node)dd.append(value);else dd.textContent=value;
    row.append(node("dt",label),dd);
    return row;
  });
}
function txRow(hash){
  if(!hash)return null;
  const link=node("a",hash.slice(0,10)+"…"+hash.slice(-6));
  link.href=explorerTx(hash);link.target="_blank";link.rel="noopener noreferrer";
  return ["Transaction",link];
}
function protectionText(object){
  const parts=[];
  if(object.takeProfit)parts.push("TP "+price(object.takeProfit));
  if(object.stopLoss)parts.push("SL "+price(object.stopLoss));
  return parts.join(" · ") || "None";
}
function when(ms){
  return new Date(ms).toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
}
/** Liquidation estimate for an order that has not filled: the same maintenance maths the API uses, from the trigger price. */
function estimateLiquidation(entry,leverage,side,maintenanceBps){
  const mm=maintenanceBps/10_000;
  return side==="long" ? (entry*(1-1/leverage))/(1-mm) : (entry*(1+1/leverage))/(1+mm);
}
const HEADROOM=actions.ORDER_LEVERAGE_HEADROOM;

export function setupOrderTicket(market){
  const dialog=$("#order-review"), form=$("#order-form"), margin=$("#paper-margin"), leverage=$("#leverage");
  const submit=$("#paper-submit"), confirm=$("#confirm-paper"), fraction=$("#close-fraction");
  const limit=$("#limit-price"), take=$("#take-profit"), stop=$("#stop-loss"), amountField=$("#amount-field"), amountInput=$("#amount-input");
  let book=live.book(), side="long", type="market", tab="positions", protecting=false;
  let intent=null, busy=false, opener=null, receiptTab="positions", returnSelector="", receiptFocus=false;
  // The API's estimate for the ticket as typed (market orders only; a resting limit is estimated locally).
  let est={key:"",state:"idle",value:null}, estTimer=null;

  function inputs(){
    return {symbol:market.id,side,type,margin:margin.value,leverage:Number(leverage.value),
      limitPrice:type==="limit"?limit.value:undefined,
      takeProfit:protecting && take.value!=="" ? take.value : undefined,
      stopLoss:protecting && stop.value!=="" ? stop.value : undefined};
  }
  const feeRate=()=>(market.view.limits?.feeBps ?? FEE_FALLBACK_BPS)/10_000;
  const positionOf=()=>book.positions.find(p=>p.symbol===market.id);

  /** Why the form cannot be submitted, most important first, or "" when it can. */
  function problem(i){
    const v=market.view,lim=v.limits;
    if(live.status.chainMismatch)return live.status.chainMismatch;
    if(live.status.error)return "The markets could not be loaded. Reload the page to try again.";
    if(!v.canOpen)return v.blockers[0] ?? "New positions are not available in this market right now.";
    const existing=positionOf();
    if(existing && existing.side!==i.side)return "Close or trim your "+existing.side+" position before opening a "+i.side+".";
    const marginBig=units.parseUsdc(i.margin);
    if(marginBig===null || marginBig<=0n)return "Enter a margin above 0 USDC.";
    if(book.connected && book.loaded && Number(i.margin)*(1+i.leverage*feeRate())>book.available+.005)
      return "Not enough USDC: you have "+money(book.available)+" between your wallet and the exchange.";
    if(i.type==="limit"){
      const trigger=Number(i.limitPrice);
      if(!(trigger>0))return "Enter a limit price above 0.";
      if(i.side==="long" ? trigger>=market.last : trigger<=market.last)
        return "A "+(i.side==="long"?"buy":"sell")+" limit must be "+(i.side==="long"?"below":"above")+" the current price. Use Market to trade now.";
      if(i.takeProfit!==undefined || i.stopLoss!==undefined)return "Take profit and stop loss can be added once a limit order has filled.";
    }else{
      const ref=est.state==="ready" && est.value?.ok ? est.value.execPrice : market.last;
      if(i.takeProfit===undefined && i.stopLoss===undefined && protecting)return "Set a take-profit, a stop-loss, or turn the option off.";
      const issue=protectionProblem(i.side,ref,i.takeProfit,i.stopLoss);
      if(issue)return issue;
    }
    return "";
  }
  function previewParams(i){
    const marginBig=units.parseUsdc(i.margin);
    return {market:market.id,trader:wallet.state.address,side:i.side,marginUsdc:marginBig.toString(),leverage:String(i.leverage)};
  }
  /** Asks the API what the market ticket would cost, once typing has paused. */
  function schedulePreview(){
    const i=inputs();
    const marginBig=units.parseUsdc(i.margin);
    const wanted=type==="market" && market.view.canOpen && marginBig!==null && marginBig>0n;
    if(!wanted){est={key:"",state:"idle",value:null};return;}
    const params=previewParams(i),key=JSON.stringify(params);
    if(key===est.key)return;
    est={key,state:"loading",value:est.value};
    clearTimeout(estTimer);
    estTimer=setTimeout(async()=>{
      try{
        const value=await live.preview(params);
        if(est.key===key)est={key,state:"ready",value};
      }catch(error){
        if(est.key===key)est={key,state:"error",value:{ok:false,message:friendlyError(error)}};
      }
      ticket(false);
    },350);
  }
  /** The figures the ticket shows, or null while there is nothing to show. */
  function shownFigures(i){
    const lim=market.view.limits;
    if(type==="market"){
      const e=est.value;
      if(!e?.ok || est.state==="idle")return null;
      return {entry:e.execPrice,quantity:Math.abs(Number(e.sizeDeltaE18)/1e18),notional:e.notional,fee:e.fee,liquidation:e.liquidation};
    }
    const trigger=Number(i.limitPrice),m=Number(i.margin);
    if(!(trigger>0) || !(m>0))return null;
    const notional=m*i.leverage*HEADROOM;
    return {entry:trigger,quantity:notional/trigger,notional,fee:notional*feeRate(),liquidation:estimateLiquidation(trigger,i.leverage*HEADROOM,i.side,lim?.maintenanceMarginBps ?? 500)};
  }
  function ticket(reschedule=true){
    const lim=market.view.limits;
    const maxLev=Math.max(1,Math.floor(lim?.maxLeverage ?? 1));
    if(leverage.options.length!==maxLev){
      const chosen=Math.min(maxLev,Number(leverage.value)||1);
      leverage.replaceChildren(...Array.from({length:maxLev},(_,i)=>new Option((i+1)+"×",String(i+1))));
      leverage.value=String(chosen);
    }
    if(reschedule)schedulePreview();
    const i=inputs(),shown=shownFigures(i);
    let error=problem(i);
    if(!error && type==="market" && est.state==="error")error=est.value.message;
    if(!error && type==="market" && est.state==="ready" && est.value && !est.value.ok)error=friendlyError({name:"ApiError",status:422,message:est.value.code,body:{code:est.value.code,message:est.value.message}});
    const pricing=type==="market" && !error && (est.state==="loading" || est.state==="idle");
    $("#ticket-available").textContent=book.connected && book.loaded ? usdc(book.available) : "—";
    $("#preview-entry-label").textContent=type==="limit"?"Limit price":"Est. entry";
    $("#preview-mark").textContent=shown?price(shown.entry):"—";
    $("#preview-size").textContent=shown?qty(shown.quantity):"—";
    $("#preview-notional").textContent=shown?usdc(shown.notional):"—";
    $("#preview-fee").textContent=shown?ledgerUsdc(shown.fee):"—";
    $("#preview-liquidation").textContent=shown?liquidates(shown.liquidation):"—";
    status("#ticket-error",error);
    const connected=wallet.state.isConnected, wrong=wallet.state.wrongNetwork;
    submit.disabled=busy || (connected && !wrong && (Boolean(error) || pricing));
    submit.dataset.side=side;
    submit.textContent=!connected ? (wallet.usesPrivy ? "Sign in to trade" : "Connect wallet") : wrong ? "Switch network" : pricing ? "Pricing…" : "Review "+side;
    form.querySelectorAll(".direction button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.side===side)));
    form.querySelectorAll("[data-order-type]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.orderType===type)));
    $("#limit-row").hidden=type!=="limit";
    $("#protection-fields").hidden=!protecting;
    const toggle=$("#protection-toggle");toggle.setAttribute("aria-expanded",String(protecting));toggle.lastElementChild.textContent=protecting?"−":"+";
  }
  function tableButton(text,attribute,value,description){
    const button=node("button",text);
    button.type="button";button.dataset[attribute]=value;button.disabled=busy;
    if(description)button.setAttribute("aria-label",description);
    return button;
  }
  function emptyText(){
    if(!book.connected)return "Connect a wallet to see your "+({positions:"positions",orders:"open orders",history:"fills"}[tab])+".";
    if(!book.loaded)return book.error || "Loading your account…";
    if(tab!=="positions" && book.historyError)return book.historyError;
    return {positions:"No open positions.",orders:"No pending limit orders.",history:"No fills yet."}[tab];
  }
  function draw(){
    $("#position-count").textContent=book.positions.length;
    $("#history-count").textContent=book.history.length;
    $("#order-count").textContent=book.orders.length;
    $("#equity-value").textContent=book.connected && book.loaded ? usdc(book.equity) : "—";
    document.querySelectorAll("[data-activity]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.activity===tab)));
    let list,headers;
    if(tab==="positions"){
      list=[...book.positions];headers=["Market","Side","Margin","Entry","Mark","Open P&L","Est. liquidation","Protection","Action"];
    }else if(tab==="orders"){
      list=[...book.orders];headers=["Market","Side","Order","Limit price","Notional","Funds reserved","Expires","Action"];
    }else{
      list=book.history;headers=["Market","Side","Time","Price","Size","Fee","Realized P&L","Route"];
    }
    const wrap=$("#position-list");
    if(!list.length){wrap.replaceChildren(node("p",emptyText(),"empty-positions"));return;}
    const table=node("table"),head=node("thead"),tr=node("tr"),body=node("tbody");
    for(const caption of headers){const th=node("th",caption);th.scope="col";tr.append(th);}
    head.append(tr);
    for(const item of list){
      const row=node("tr"),instrument=node("td"),a=node("a",item.symbol);
      a.href="/perp.html?symbol="+encodeURIComponent(item.symbol);instrument.append(a);
      if(tab==="history"){
        row.append(instrument,node("td",item.side==="buy"?"Buy":"Sell",item.side==="buy"?"positive":"negative"));
        row.append(node("td",when(item.at)),node("td",price(item.price)),node("td",qty(item.quantity)),node("td",ledgerAmount(item.fee)),
          node("td",ledgerSigned(item.pnl),item.pnl<-.005?"negative":item.pnl>=.005?"positive":""),node("td",item.path));
        body.append(row);continue;
      }
      row.append(instrument,node("td",nameOf(item.side)+" "+item.leverage+"×",item.side==="long"?"positive":"negative"));
      if(tab==="orders"){
        row.append(node("td",item.type),node("td",price(item.limitPrice)),node("td",money(item.notional)),
          node("td",money(item.reserved)),node("td",when(item.expiresAt)));
        const cell=node("td");cell.append(tableButton("Cancel","cancelOrder",item.id,"Cancel limit order on "+item.symbol));row.append(cell);
      }else{
        row.append(node("td",money(item.margin)),node("td",price(item.entry)),node("td",price(item.mark)),
          node("td",signed(item.unrealized),item.unrealized<-.005?"negative":item.unrealized>=.005?"positive":""),
          node("td",liquidates(item.liquidationPrice)));
        const protections=node("td"),controls=node("div",undefined,"protection-cell");
        for(const kind of ["takeProfit","stopLoss"]){
          if(!item[kind])continue;
          const label=kind==="takeProfit"?"TP":"SL",b=tableButton(label+" "+price(item[kind])+" ×","exitId",item.id,
            "Remove "+(kind==="takeProfit"?"take profit":"stop loss")+" on "+item.symbol);
          b.dataset.exitKind=kind;controls.append(b);
        }
        const edit=tableButton(controls.children.length?"Edit":"Add exits","editExits",item.id,"Edit protective exits on "+item.symbol);
        controls.append(edit);
        protections.append(controls);row.append(protections);
        const action=node("td");action.append(tableButton("Close","close",item.id,"Review close of "+item.symbol+" "+item.side));row.append(action);
      }
      body.append(row);
    }
    table.append(head,body);wrap.replaceChildren(table);
  }
  const hideFields=()=>{
    $("#close-fraction-field").hidden=true;$("#edit-protection-fields").hidden=true;amountField.hidden=true;
  };
  function openSheet(next,source,selector){
    intent=next;opener=source;returnSelector=selector;receiptFocus=false;
    $("#review-logo").src=market.logo;
    $("#review-symbol").textContent=market.id+" / USDC";$("#review-company").textContent=market.name;
    dialog.dataset.side=next.side ?? "";
    $("#receipt-activity").hidden=true;$("#review-back").hidden=false;confirm.hidden=false;
    $("#review-back").textContent=next.kind==="open"?"Back to edit":"Back";
    hideFields();
    $("#close-fraction-field").hidden=next.kind!=="close";fraction.value="1";
    $("#edit-protection-fields").hidden=next.kind!=="protect";
    amountField.hidden=!["deposit","withdraw"].includes(next.kind);
    if(next.kind==="protect"){
      const p=book.positions.find(x=>x.id===next.id);
      $("#edit-take-profit").value=p?.takeProfit ?? "";
      $("#edit-stop-loss").value=p?.stopLoss ?? "";
    }
    if(next.kind==="deposit"||next.kind==="withdraw")amountInput.value="";
    displayReview();
    if(next.kind==="open")loadOpenPreview(next);
    if(next.kind==="close")loadClosePreview(next);
    if(!dialog.open)dialog.showModal();
    $("#review-title").focus({preventScroll:true});dialog.scrollTop=0;
  }
  /** A fresh price for the sheet: the figure on the ticket may be a few seconds old. */
  async function loadOpenPreview(current){
    if(current.input.type!=="market"){current.q={ok:true};displayReview();return;}
    current.q=null;displayReview();
    try{current.q=await live.preview(previewParams(current.input));}
    catch(error){current.q={ok:false,message:friendlyError(error)};}
    if(intent===current)displayReview();
  }
  async function loadClosePreview(current){
    current.q=null;displayReview();
    const params={market:market.id,trader:wallet.state.address,sizeBps:Math.round(Number(fraction.value)*10_000)};
    try{current.q=await live.preview(params);}
    catch(error){current.q={ok:false,message:friendlyError(error)};}
    if(intent===current)displayReview();
  }
  function exitInputs(){
    return {takeProfit:$("#edit-take-profit").value || null,stopLoss:$("#edit-stop-loss").value || null};
  }
  function amountBig(){
    const v=units.parseUsdc(amountInput.value);return v!==null && v>0n ? v : null;
  }
  function displayReview(notice=""){
    if(!intent)return;
    const mode=intent.kind;
    $("#review-kicker").textContent=mode==="open"?"Order review":mode==="close"?"Position review":"Account";
    confirm.disabled=busy;
    let items=[];
    if(mode==="open"){
      const i=intent.input,limitOrder=i.type==="limit",q=intent.q;
      $("#review-title").textContent="Review "+intent.side;
      confirm.textContent=!wallet.state.isConnected?"Connect wallet":wallet.state.wrongNetwork?"Switch network":"Confirm "+intent.side;
      const f=limitOrder?shownFigures(i):q?.ok?{entry:q.execPrice,quantity:Math.abs(Number(q.sizeDeltaE18)/1e18),notional:q.notional,fee:q.fee,liquidation:q.liquidation}:null;
      const gasless=!limitOrder && q?.ok && actionsGasless(i,q);
      items=[
        ["Side / execution",nameOf(intent.side)+" · "+(limitOrder?"Limit":"Market"),true],
        ["Mark price",price(market.last)],
        limitOrder&&["Limit price",price(Number(i.limitPrice))],
        ["Est. entry",f?price(f.entry):"—"],
        ["Position size",f?qty(f.quantity):"—"],["Notional",f?usdc(f.notional):"—"],
        ["Isolated margin",ledgerUsdc(Number(i.margin))],["Leverage",i.leverage+"×"],
        [limitOrder?"Estimated opening fee":"Opening fee",f?ledgerUsdc(f.fee):"—"],
        ["Funds after",f?ledgerUsdc(book.available-Number(i.margin)-f.fee):"—",true],["Est. liquidation",f?liquidates(f.liquidation):"—"],
        ["Protection",protectionText({takeProfit:Number(i.takeProfit)||null,stopLoss:Number(i.stopLoss)||null})],
        !limitOrder&&q?.ok&&["Settlement",gasless?"Gasless · a keeper fills it from your deposited USDC":"Wallet transactions · you pay gas in HYPE; a USDC approval and deposit first if collateral is short"]];
      if(!notice && limitOrder)notice="This limit reserves margin from your deposited USDC until the price is reached or you cancel. Any shortfall is deposited first.";
      if(!limitOrder && !q)confirm.disabled=true;
      if(!limitOrder && q && !q.ok){notice=q.message || friendlyError({name:"ApiError",status:422,message:q.code,body:{code:q.code,message:q.message}});confirm.disabled=true;}
    }else if(mode==="close"){
      const p=book.positions.find(x=>x.id===intent.id),q=intent.q,frac=Number(fraction.value);
      $("#review-title").textContent="Review "+intent.side+" close";
      confirm.textContent=intent.fallback==="mark"?"Close at on-chain mark":intent.fallback==="quote"?"Close with a wallet transaction":!wallet.state.isConnected?"Connect wallet":wallet.state.wrongNetwork?"Switch network":"Confirm close";
      if(!p){notice="This position is already closed.";confirm.disabled=true;}
      else if(!q && !intent.fallback){confirm.disabled=true;}
      else{
        const fee=q?.ok?q.fee:NaN,gross=p.unrealized*frac;
        items=[["Execution",(intent.fallback==="mark"?"On-chain mark exit":intent.fallback==="quote"?"Market close, wallet transaction":"Market close")+" · "+Math.round(frac*100)+"%",true],["Exit mark",price(market.last)],
          ["Quantity to close",qty(p.quantity*frac)],["Isolated margin released",ledgerUsdc(p.margin*frac)],
          ["Est. gross P&L",ledgerSigned(gross)+" USDC"],["Closing fee",intent.fallback==="mark"?"Set by the contract at the on-chain mark":q?.ok?ledgerUsdc(fee):"—"],
          q?.ok&&intent.fallback!=="mark"&&["Est. net P&L",ledgerSigned(gross-fee)+" USDC",true]];
        if(q && !q.ok && intent.fallback!=="mark")notice=q.message || "This close cannot be priced right now.";
      }
    }else if(mode==="protect"){
      const values=exitInputs(),p=book.positions.find(x=>x.id===intent.id);
      $("#review-title").textContent="Edit protective exits";confirm.textContent=!wallet.state.isConnected?"Connect wallet":"Save exits";
      items=[["Position",nameOf(intent.side)+" · "+intent.symbol,true],["Mark price",price(market.last)],
        ["Take profit",values.takeProfit?price(Number(values.takeProfit)):"None"],["Stop loss",values.stopLoss?price(Number(values.stopLoss)):"None"]];
      const changed=p && (Number(values.takeProfit)!==Number(p.takeProfit) || Number(values.stopLoss)!==Number(p.stopLoss));
      const issue=p ? protectionProblem(p.side,market.last,values.takeProfit,values.stopLoss) : "This position is already closed.";
      if(!changed)confirm.disabled=true;
      if(issue){notice=issue;confirm.disabled=true;}
      else if(changed && !notice)notice="Each change is a signed order. You sign once per exit you add or remove.";
    }else if(mode==="cancel"){
      $("#review-title").textContent="Cancel limit order";confirm.textContent=!wallet.state.isConnected?"Connect wallet":"Cancel order";
      const order=book.orders.find(item=>item.id===intent.id);
      if(!order){notice="This limit order is no longer open.";confirm.disabled=true;}
      else items=[["Side",nameOf(order.side)],["Limit price",price(order.limitPrice)],["Funds to release",usdc(order.reserved),true]];
      if(order&&!notice)notice="You sign a message to cancel, no gas. If a keeper may already hold the order, a wallet transaction then cancels it on-chain (HYPE gas).";
    }else if(mode==="claim"){
      $("#review-title").textContent="Claim payout";
      confirm.textContent=!wallet.state.isConnected?"Connect wallet":wallet.state.wrongNetwork?"Switch network":"Claim "+usdc(book.claimableTotal);
      items=[["Claimable now",usdc(book.claimableTotal),true],["Payouts",String(book.claimable.length)]];
      if(book.pendingTotal>0)items.push(["Unlocks later",usdc(book.pendingTotal)]);
      if(!book.claimable.length){notice="Nothing is claimable yet.";confirm.disabled=true;}
      else if(!notice)notice="Profits above the hourly payout limit are paid late. Each payout is one wallet transaction (HYPE gas).";
    }else if(mode==="unprotect"){
      const pos=book.positions.find(item=>item.id===intent.id);
      const label=intent.exitKind==="takeProfit"?"take profit":"stop loss";
      $("#review-title").textContent="Remove "+label;confirm.textContent=!wallet.state.isConnected?"Connect wallet":"Remove "+label;
      if(!pos?.[intent.exitKind]){notice="This exit is no longer active.";confirm.disabled=true;}
      else items=[["Position",nameOf(pos.side)+" "+pos.leverage+"×"],["Exit to remove",price(pos[intent.exitKind]),true],["Remaining size",qty(pos.quantity)]];
    }else{
      const deposit=mode==="deposit",v=amountBig(),n=Number(amountInput.value);
      $("#review-title").textContent=deposit?"Deposit USDC":"Withdraw USDC";
      $("#review-symbol").textContent="USDC";$("#review-company").textContent="Exchange account";
      confirm.textContent=!wallet.state.isConnected?"Connect wallet":wallet.state.wrongNetwork?"Switch network":deposit?"Confirm deposit":"Confirm withdrawal";
      const max=deposit?book.wallet:book.collateral;
      items=[[deposit?"Wallet USDC":"Deposited collateral",ledgerUsdc(max),true],["Amount",v?ledgerUsdc(n):"—"],
        [deposit?"Deposited after":"Wallet after",v?ledgerUsdc(deposit?book.collateral+n:book.wallet+n):"—"]];
      if(!v){confirm.disabled=true;}
      else if(n>max+1e-9){notice="That is more than "+(deposit?"your wallet holds.":"your deposited collateral.");confirm.disabled=true;}
      else if(!deposit && n>book.collateral-book.reserved+1e-9)notice="Part of this is reserved by open limit orders. Withdrawing it can make those orders fail.";
      else if(deposit && !notice)notice="Two wallet confirmations the first time: approve USDC, then deposit. You pay gas in HYPE.";
    }
    $("#review-lines").replaceChildren(...rows(items));
    status("#review-notice",notice);
  }
  const actionsGasless=(i,q)=>book.collateral>=Number(i.margin)+q.fee+.01;
  function showReceipt(title,items,destination,notice=""){
    intent=null;receiptTab=destination;dialog.scrollTop=0;
    $("#review-kicker").textContent="Receipt";$("#review-title").textContent=title;
    $("#review-lines").replaceChildren(...rows(items));
    hideFields();confirm.hidden=true;$("#review-back").hidden=true;
    const view=$("#receipt-activity");view.hidden=false;view.textContent=destination==="positions"?"View positions →":destination==="orders"?"View open orders →":"View fills →";
    status("#review-notice",notice);$("#activity-status").classList.add("sr-only");$("#activity-status").textContent=title+".";
    $("#review-title").focus({preventScroll:true});
  }
  function finish(result,current){
    const hash=result.hash ?? null;
    if(current.kind==="open"){
      const i=current.input;
      if(i.type==="limit"){
        const f=shownFigures(i);
        showReceipt("Limit order placed",[["Order",nameOf(current.side)+" · Limit",true],["Limit price",price(Number(i.limitPrice))],
          ["Notional",usdc(f?.notional)],["Funds reserved",usdc(Number(i.margin))],["Expires","In 7 days"]],"orders");
      }else{
        const q=current.q;
        showReceipt(nameOf(current.side)+" filled",[["Execution",nameOf(current.side)+" · Market",true],
          ["Est. fill price",price(q.execPrice)],["Size",qty(Math.abs(Number(q.sizeDeltaE18)/1e18))],["Opening fee",ledgerUsdc(q.fee)],
          ["Protection",protectionText({takeProfit:Number(i.takeProfit)||null,stopLoss:Number(i.stopLoss)||null})],txRow(hash)],"positions");
      }
    }else if(current.kind==="close"){
      const frac=Number(fraction.value),p=current.position,q=current.q;
      showReceipt(frac<1?"Position partially closed":"Position closed",[["Exit mark",price(market.last)],["Quantity closed",qty(p.quantity*frac)],
        q?.ok&&current.fallback!=="mark"&&["Closing fee",ledgerUsdc(q.fee)],["Est. gross P&L",ledgerSigned(p.unrealized*frac)+" USDC",true],txRow(hash)],"history");
    }else if(current.kind==="protect"){
      const v=exitInputs();
      showReceipt("Protective exits updated",[["Position",nameOf(current.side)+" · "+current.symbol,true],
        ["Take profit",v.takeProfit?price(Number(v.takeProfit)):"None"],["Stop loss",v.stopLoss?price(Number(v.stopLoss)):"None"]],"positions");
    }else if(current.kind==="cancel"){
      showReceipt("Limit order cancelled",[["Market",current.symbol],["Funds released",usdc(current.reserved)]],"orders");
    }else if(current.kind==="claim"){
      showReceipt("Payout claimed",[["Amount",usdc(current.amount),true],txRow(hash)],"positions");
    }else if(current.kind==="deposit"||current.kind==="withdraw"){
      const n=Number(amountInput.value),dep=current.kind==="deposit";
      showReceipt(dep?"USDC deposited":"USDC withdrawn",[["Amount",ledgerUsdc(n),true],txRow(hash)],"positions");
    }else{
      showReceipt(current.exitKind==="takeProfit"?"Take profit removed":"Stop loss removed",[["Market",current.symbol],["Position",nameOf(current.side)+" · Open",true]],"positions");
    }
  }
  function progress(){
    if(!busy)return;
    const text=wallet.STEP_TEXT[wallet.state.step];
    if(text)status("#review-notice",text);
  }
  async function execute(current){
    const i=current.input;
    if(current.kind==="open"){
      const marginUsdc=units.parseUsdc(i.margin);
      return i.type==="limit"
        ? actions.openLimit({symbol:market.id,side:current.side,marginUsdc,leverage:i.leverage,trigger:i.limitPrice})
        : actions.openMarket({symbol:market.id,side:current.side,marginUsdc,preview:current.q,takeProfit:i.takeProfit,stopLoss:i.stopLoss});
    }
    if(current.kind==="close"){
      const sizeBps=Math.round(Number(fraction.value)*10_000);
      return current.fallback==="mark" ? actions.closeAtMark({position:current.position,sizeBps}) : current.fallback==="quote" ? actions.closeWithQuote({position:current.position,sizeBps}) : actions.closePosition({position:current.position,sizeBps});
    }
    if(current.kind==="protect"){
      const v=exitInputs(),p=current.position;
      const pick=(value,existing)=>value?Number(value):existing?null:undefined;
      return actions.setExits({position:p,takeProfit:pick(v.takeProfit,p.takeProfit),stopLoss:pick(v.stopLoss,p.stopLoss)});
    }
    if(current.kind==="cancel")return actions.cancelOrder(current.nonce);
    if(current.kind==="claim"){
      let last={ok:false,message:"Nothing is claimable yet."};
      for(const c of book.claimable){last=await actions.claim(c.id);if(!last.ok)break;}
      return last;
    }
    if(current.kind==="deposit")return actions.deposit(amountBig());
    if(current.kind==="withdraw")return actions.withdraw(amountBig());
    const p=current.position;
    return actions.setExits({position:p,[current.exitKind]:null});
  }
  async function commit(){
    if(!intent||busy)return;
    if(!wallet.state.isConnected){dialog.close();openWalletDialog();return;}
    if(wallet.state.wrongNetwork){
      try{await wallet.switchNetwork();}catch(error){displayReview(friendlyError(error));}
      displayReview();return;
    }
    const current=intent;busy=true;confirm.disabled=true;$("#review-back").disabled=true;$("#review-dismiss").disabled=true;
    try{
      const result=await execute(current);
      if(result.ok)finish(result,current);
      else{
        busy=false;
        // The close ladder: the gasless order, then a signed quote sent from the wallet, then the exit at the on-chain mark. A refused
        // quote that carries the closeAtMark call (HTTP 503) goes straight to the last step.
        if(current.kind==="close" && !isUserRejection(result.error)){
          current.fallback=current.fallback==="quote"||result.error?.body?.closeAtMark?"mark":current.fallback==="mark"?"mark":"quote";
        }
        displayReview(result.message+(current.kind==="close"&&current.fallback==="quote"?" You can close with a wallet transaction instead: it uses a signed quote and your gas (HYPE).":current.kind==="close"&&current.fallback==="mark"?" You can still exit at the on-chain mark: no quote service or keeper is needed.":""));
      }
    }catch(error){busy=false;displayReview(friendlyError(error));}
    finally{busy=false;$("#review-back").disabled=false;$("#review-dismiss").disabled=false;await live.refreshAccount();}
  }
  function update(nextBook){
    book=nextBook;ticket();draw();
    if(intent && !busy){
      const keep=$("#review-notice").hidden?"":$("#review-notice").textContent;
      if(["deposit","withdraw","protect"].includes(intent.kind))return;
      displayReview(intent.kind==="open"&&intent.input.type==="limit"?"":keep);
    }
  }
  for(const b of form.querySelectorAll("button[data-side]"))b.addEventListener("click",()=>{side=b.dataset.side;ticket();});
  for(const b of form.querySelectorAll("[data-order-type]"))b.addEventListener("click",()=>{
    type=b.dataset.orderType;
    if(type==="limit" && !limit.value)limit.value=String(market.last);
    ticket();
  });
  $("#protection-toggle").addEventListener("click",()=>{protecting=!protecting;ticket();});
  [margin,leverage,limit,take,stop].forEach(el=>el.addEventListener("input",()=>ticket()));
  form.querySelectorAll("[data-pct]").forEach(b=>b.addEventListener("click",()=>{
    const lim=market.view.limits,room=lim?Math.max(0,lim.positionCap-(positionOf()?.notional ?? 0))/Number(leverage.value):Infinity;
    const byFunds=book.available/(1+Number(leverage.value)*feeRate());
    const max=Math.min(room,byFunds);
    margin.value=(Math.floor(max*Number(b.dataset.pct)*100)/100).toFixed(2);ticket();
  }));
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(busy)return;
    if(!wallet.state.isConnected){openWalletDialog();return;}
    if(wallet.state.wrongNetwork){wallet.switchNetwork().catch(error=>status("#ticket-error",friendlyError(error)));return;}
    ticket();
    if(submit.disabled)return;
    openSheet({kind:"open",input:inputs(),side,symbol:market.id},submit,"#paper-submit");
  });
  $("#position-list").addEventListener("click",event=>{
    const b=event.target.closest("button");
    if(!b||busy)return;
    if(b.dataset.close){
      const p=book.positions.find(x=>x.id===b.dataset.close);if(!p)return;
      openSheet({kind:"close",id:p.id,side:p.side,symbol:p.symbol,position:p},b,'[data-close="'+CSS.escape(p.id)+'"]');
    }else if(b.dataset.cancelOrder){
      const o=book.orders.find(x=>x.id===b.dataset.cancelOrder);if(!o)return;
      openSheet({kind:"cancel",id:o.id,nonce:o.nonce,side:o.side,symbol:o.symbol,reserved:o.reserved},b,'[data-cancel-order="'+CSS.escape(o.id)+'"]');
    }else if(b.dataset.editExits){
      const p=book.positions.find(x=>x.id===b.dataset.editExits);if(!p)return;
      openSheet({kind:"protect",id:p.id,symbol:p.symbol,side:p.side,position:p},b,'[data-edit-exits="'+CSS.escape(p.id)+'"]');
    }else if(b.dataset.exitId){
      const p=book.positions.find(x=>x.id===b.dataset.exitId);if(!p)return;
      openSheet({kind:"unprotect",id:p.id,symbol:p.symbol,side:p.side,exitKind:b.dataset.exitKind,position:p},b,
        '[data-exit-id="'+CSS.escape(p.id)+'"][data-exit-kind="'+b.dataset.exitKind+'"]');
    }
  });
  $("#claim-payout").addEventListener("click",event=>{
    if(busy)return;
    if(!wallet.state.isConnected){openWalletDialog();return;}
    openSheet({kind:"claim",symbol:market.id,amount:book.claimableTotal},event.currentTarget,"#claim-payout");
  });
  for(const id of ["fund-deposit","fund-withdraw"])$("#"+id).addEventListener("click",event=>{
    if(busy)return;
    if(!wallet.state.isConnected){openWalletDialog();return;}
    openSheet({kind:id==="fund-deposit"?"deposit":"withdraw",symbol:market.id},event.currentTarget,"#"+id);
  });
  for(const editor of [$("#edit-take-profit"),$("#edit-stop-loss"),amountInput])editor.addEventListener("input",()=>displayReview());
  fraction.addEventListener("change",()=>{if(intent?.kind==="close"){intent.fallback=false;loadClosePreview(intent);}});
  confirm.addEventListener("click",commit);
  for(const key of ["#review-dismiss","#review-back"])$(key).addEventListener("click",()=>{if(!busy)dialog.close();});
  dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  dialog.addEventListener("close",()=>{
    intent=null;
    const target=receiptFocus?document.querySelector('[data-activity="'+receiptTab+'"]'):opener?.isConnected?opener:document.querySelector(returnSelector)||submit;
    target?.focus({preventScroll:true});opener=null;
  });
  $("#receipt-activity").addEventListener("click",e=>{
    e.preventDefault();tab=receiptTab;receiptFocus=true;draw();dialog.close();
    $("#paper-activity").scrollIntoView({block:"center"});
  });
  document.querySelectorAll("[data-activity]").forEach(b=>b.addEventListener("click",()=>{tab=b.dataset.activity;draw();}));
  wallet.subscribe(()=>{progress();});
  return {update};
}
