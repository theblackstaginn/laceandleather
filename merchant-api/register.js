'use strict';
const products=[], catalog=[];
let cart=[], method=null, eventId='', rate=0, events=[], busy=false, pending=null, inventoryReady=false, userId=null, epoch=0;
let config=null, accessToken=null, expiresAt=0, expiryTimer=null, qrReady=false, qrView=null, qrTimer=null, qrPolling=false;
const $=id=>document.getElementById(id),money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const sum=()=>products.reduce((total,p,i)=>total+p.price*(cart[i]||0),0),units=()=>cart.reduce((n,q)=>n+q,0);
const tax=()=>Math.round(sum()*rate/10000),total=()=>sum()+tax();
const locked=()=>busy||Boolean(pending)||!inventoryReady;
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x}
function btn(text,label,fn){const b=el('button','',text);b.type='button';b.setAttribute('aria-label',label);b.addEventListener('click',fn);return b}
function cents(value){if(!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim()))return null;const [whole,decimal='']=String(value).trim().split('.');const n=Number(whole)*100+Number(decimal.padEnd(2,'0'));return Number.isSafeInteger(n)&&n>=0&&n<=100000000?n:null}
function id(){return crypto.randomUUID()}
function setStatus(s){$('payment-status').textContent=s}
function modify(i,delta){if(locked())return;cart[i]=Math.min(99,products[i].available,Math.max(0,cart[i]+delta));method=null;setStatus('');render()}
function setup(){
  $('products').replaceChildren();
  products.forEach((p,i)=>{const b=btn('','Add '+p.name,()=>modify(i,1));b.className='product';b.dataset.index=i;b.append(el('span','name',p.name),el('span','available',p.available+' available'),el('span','price',money(p.price)));const count=el('span','count');count.hidden=true;b.append(count);$('products').append(b)});
}
function render(){
  products.forEach((p,i)=>{const b=$('products').children[i];if(!b)return;const c=b.querySelector('.count');c.hidden=!cart[i];c.textContent=cart[i]?'×'+cart[i]:'';b.disabled=locked()||p.available===0||cart[i]>=p.available||cart[i]>=99});
  $('products-empty').hidden=!!products.length;
  const order=$('order');order.replaceChildren();
  if(!units())order.append(el('p','empty',eventId?'Tap a product to start an order.':'Choose an event first.'));
  products.forEach((p,i)=>{if(!cart[i])return;const line=el('div','line'),info=el('div','info'),qty=el('div','qty');info.append(el('strong','',p.name),el('small','',money(p.price)+' each'));
    const minus=btn('−','Remove one '+p.name,()=>modify(i,-1)),plus=btn('+','Add one '+p.name,()=>modify(i,1));minus.disabled=locked();plus.disabled=locked()||cart[i]>=p.available||cart[i]>=99;
    qty.append(minus,el('span','',cart[i]),plus);line.append(info,qty,el('span','line-total',money(p.price*cart[i])));order.append(line)});
  $('order-count').textContent='('+units()+')';$('subtotal').textContent=money(sum());$('tax-total').textContent=money(tax());$('sale-total').textContent=money(total());$('dock-count').textContent=units()+' '+(units()===1?'item':'items')+' · Total';$('dock-total').textContent=money(total());$('view-order').disabled=!units()&&!pending;
  $('clear').disabled=!units()||locked();$('event-select').disabled=busy||!!pending||units()>0;$('new-event').disabled=busy||!!pending||units()>0;$('refresh-event').disabled=busy||!!pending||!eventId||units()>0;
  document.querySelectorAll('[data-method]').forEach(b=>{b.disabled=!(b.dataset.method==='cash'||(b.dataset.method==='qr'&&qrReady))||!units()||locked();b.setAttribute('aria-pressed',String(method===b.dataset.method))});
  renderPayment();
}
function renderPayment(){
  const box=$('detail');box.replaceChildren();box.hidden=!pending&&!['cash','qr'].includes(method);if(box.hidden)return;
  if(pending?.method==='qr'){renderQrPending(box);return}
  if(method==='qr'&&!pending){const start=btn('Create test QR checkout','Create test QR checkout',()=>{if(locked()||!units()||!qrReady)return;pending={method:'qr',event_id:eventId,request_id:id(),items:products.flatMap((p,i)=>cart[i]?[{sku:p.sku,qty:cart[i]}]:[]),expected_total_cents:total()};qrView=null;savePending();return submitQr()});start.className='primary';box.append(el('p','status','A Stripe-hosted test checkout will reserve these items. Wait for a confirmed payment before handing over products.'),start,btn('Back to order','Return to order',()=>{method=null;render()}));return}
  if(pending){
    box.append(el('p','status',busy?'Recording test cash sale…':'Sale result needs confirmation. Retry the same request; do not start another sale.'));
    if(!busy){const retry=btn('Retry / confirm sale','Retry same cash sale',()=>submitCash());retry.className='primary';box.append(retry)}
    return;
  }
  if(!units())return;
  const label=el('label','','Cash received (USD)'),input=el('input');input.type='number';input.min='0';input.step='.01';input.inputMode='decimal';input.placeholder='0.00';label.append(input);
  const row=el('div','summary-row'),change=el('strong','','—');row.append(el('span','','Change / shortfall'),change);
  const confirm=btn('Record test cash sale','Record test cash sale',()=>{const tendered=cents(input.value);if(tendered===null||tendered<total()||locked())return;pending={method:'cash',event_id:eventId,request_id:id(),items:products.flatMap((p,i)=>cart[i]?[{sku:p.sku,qty:cart[i]}]:[]),expected_total_cents:total(),tendered_cents:tendered};savePending();return submitCash()});confirm.className='primary';confirm.disabled=true;
  input.addEventListener('input',()=>{const n=cents(input.value);if(n===null){change.textContent='—';confirm.disabled=true;return}const diff=n-total();change.textContent=money(Math.abs(diff))+(diff<0?' short':' change');confirm.disabled=diff<0||locked()});
  box.append(label,row,confirm,el('p','status','Confirm only after counting the test cash.'),btn('Back to order','Return to order',()=>{method=null;render()}));
}
function pendingKey(){return 'merchant-sandbox-pending-cash:'+userId}
function savePending(){if(!userId)return;try{if(pending)sessionStorage.setItem(pendingKey(),JSON.stringify(pending));else sessionStorage.removeItem(pendingKey())}catch{}}
function restorePending(){try{const p=JSON.parse(sessionStorage.getItem(pendingKey())||'null');if(p&&typeof p.request_id==='string'&&events.some(e=>e.id===p.event_id)&&Array.isArray(p.items)&&(p.method==='qr'||Number.isSafeInteger(p.tendered_cents))&&Number.isSafeInteger(p.expected_total_cents))return p}catch{}return null}
async function request(path,token=accessToken,method='GET',payload){
  const r=await fetch(path,{method,headers:{Authorization:'Bearer '+token,...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{}),cache:'no-store',redirect:'error'});
  if(!r.ok){const b=await r.json().catch(()=>({}));const e=new Error(r.status===403?'This account is not authorized for the Merchant’s Ledger.':r.status===401?'Session expired or invalid.':r.status===400&&typeof b.error==='string'?b.error:'The private register is unavailable. Try again.');e.status=r.status;throw e}
  return r.json();
}
function renderEventOptions(){
  const select=$('event-select');select.replaceChildren();const empty=el('option','','Choose an event');empty.value='';select.append(empty);
  for(const e of events){const o=el('option','',e.name);o.value=e.id;select.append(o)}select.value=eventId;
}
function formStock(){
  $('event-stock').replaceChildren();
  for(const p of catalog){const row=el('div','stock-row'),name=el('span','',p.name),qty=el('input'),price=el('input');qty.type='number';qty.min='0';qty.max='10000';qty.step='1';qty.inputMode='numeric';qty.value='0';qty.required=true;qty.setAttribute('aria-label',p.name+' quantity');price.type='number';price.min='.01';price.max='10000';price.step='.01';price.inputMode='decimal';price.value=(p.price/100).toFixed(2);price.required=true;price.setAttribute('aria-label',p.name+' price');row.append(name,qty,price);row.dataset.sku=p.sku;$('event-stock').append(row)}
}
function renderReport(report,sales){
  const totals=report.reduce((a,x)=>({sales:a.sales+x.sales,subtotal:a.subtotal+x.subtotal,tax:a.tax+x.tax,total:a.total+x.total}),{sales:0,subtotal:0,tax:0,total:0});
  $('report-count').textContent=String(totals.sales);$('report-subtotal').textContent=money(totals.subtotal);$('report-tax').textContent=money(totals.tax);$('report-total').textContent=money(totals.total);
  const history=$('recent-sales');history.replaceChildren();
  if(!sales.length)history.append(el('p','empty','No recorded sales yet.'));
  else{history.append(el('p','hint','Recent paid sales (up to 100)'));for(const sale of sales){const row=el('div','sale-row'),left=el('div'),right=el('strong','',money(sale.total));left.append(el('strong','',sale.lines.map(l=>l.qty+' × '+l.name).join(', ')),el('small','',new Date(sale.paid_at).toLocaleString()+' · '+sale.method.toUpperCase()+(sale.recorded_by?' · '+(sale.recorded_by===userId?'You':'Other merchant'):'')+(sale.tendered_cents!==null&&sale.tendered_cents!==undefined?' · Tendered '+money(sale.tendered_cents)+' · Change '+money(sale.change_cents):'')));row.append(left,right);history.append(row)}}
  $('report-panel').hidden=false;
}
async function loadEvent(next,{restore=null,keepStatus=false}={}){
  const generation=epoch;eventId=next;rate=0;products.length=0;cart=[];method=null;inventoryReady=false;busy=true;renderEventOptions();$('report-panel').hidden=true;setup();render();
  if(!keepStatus)setStatus('');
  try{
    if(!next){$('event-meta').textContent='Choose or create an event to ring up a test sale.';return}
    const root='/events/'+encodeURIComponent(next);
    const {inventory:inv,report,sales}=await request(root+'/snapshot');
    if(generation!==epoch)return;
    rate=inv.event.rate_bps;
    for(const p of catalog){const s=inv.items.find(x=>x.sku===p.sku);if(s)products.push({...p,price:s.price,available:s.available,on_hand:s.on_hand})}
    cart=products.map(p=>restore?.items.find(i=>i.sku===p.sku)?.qty||0);
    inventoryReady=true;$('event-meta').textContent=inv.items.reduce((n,s)=>n+s.available,0)+' available · Test tax '+(rate/100).toFixed(2)+'%';
    setup();renderReport(report,sales);
  }catch(e){if(generation!==epoch)return;$('event-meta').textContent=e.message;inventoryReady=false}
  finally{if(generation===epoch){busy=false;render()}}
}
function renderQrPending(box){
  box.append(el('p','status',busy?'Contacting Stripe sandbox…':qrView?.checkout_status==='complete'?'Checkout submitted; waiting for Stripe confirmation.':'Test checkout pending · '+money(pending.expected_total_cents)));
  if(!busy&&qrView?.url&&qrView?.qr_data){
    const img=el('img','qr-code');img.src=qrView.qr_data;img.alt='Scan to open Stripe sandbox checkout';img.width=320;img.height=320;
    const link=el('a','checkout-link','Open test checkout');link.href=qrView.url;link.target='_blank';link.rel='noopener noreferrer';box.append(img,link);
  }
  if(!busy){
    const actions=el('div','qr-actions');
    if(!pending.sale_id||!qrView)actions.append(btn('Recover checkout','Recover same QR checkout',()=>submitQr()));
    if(pending.sale_id){actions.append(btn('Check payment status','Check payment status',()=>pollQr()),btn('Cancel checkout','Cancel Stripe sandbox checkout',()=>cancelQr()))}
    box.append(actions);box.append(el('p','hint','Stock stays reserved until Stripe confirms payment, expiration, or cancellation.'));
  }
}
function stopQrPoll(){clearTimeout(qrTimer);qrTimer=null}
function scheduleQrPoll(){stopQrPoll();if(pending?.method==='qr'&&pending.sale_id&&accessToken&&!busy)qrTimer=setTimeout(()=>pollQr(),3000)}
async function finishQr(sale){
  stopQrPoll();pending=null;qrView=null;savePending();cart.fill(0);method=null;
  setStatus(sale.status==='paid'?'Test QR payment confirmed · '+money(sale.total):'Checkout cancelled or expired. Stock released.');
  await loadEvent(sale.event_id,{keepStatus:true});
}
async function acceptQr(result){
  const sale=result.sale;
  if(!sale||sale.request_id!==pending?.request_id||sale.method!=='qr')throw Error('Unexpected checkout response');
  if(sale.status==='paid'||sale.status==='cancelled'){await finishQr(sale);return}
  pending.sale_id=sale.id;savePending();qrView={checkout_status:result.checkout_status};
  if(result.url&&result.qr_data){const url=new URL(result.url);if(url.protocol==='https:'&&url.hostname==='checkout.stripe.com'&&result.qr_data.startsWith('data:image/png;base64,')&&!url.username&&!url.password){qrView.url=url.href;qrView.qr_data=result.qr_data}}
  setStatus('Waiting for Stripe sandbox confirmation.');
}
async function submitQr(){
  if(pending?.method!=='qr'||busy)return;const generation=epoch,payload=pending;
  busy=true;stopQrPoll();render();
  try{const result=await request('/qr-sales',accessToken,'POST',payload);if(generation!==epoch)return;await acceptQr(result)}
  catch(e){if(generation!==epoch)return;if(e.status===400&&!payload.sale_id){pending=null;qrView=null;savePending();setStatus('Checkout was not created: '+e.message);await loadEvent(payload.event_id,{keepStatus:true})}else setStatus('Checkout could not be confirmed. Recover the same checkout before starting another sale.')}
  finally{if(generation===epoch){busy=false;render();scheduleQrPoll()}}
}
async function pollQr(){
  if(pending?.method!=='qr'||!pending.sale_id||busy||qrPolling)return;
  stopQrPoll();const generation=epoch,saleId=pending.sale_id;qrPolling=true;
  try{const sale=await request('/sales/'+encodeURIComponent(saleId));if(generation!==epoch||pending?.sale_id!==saleId)return;if(sale.status==='paid'||sale.status==='cancelled')await finishQr(sale);else setStatus('Waiting for Stripe sandbox confirmation.')}
  catch(e){if(generation===epoch)setStatus('Payment status unavailable. Check again; do not start another sale.')}
  finally{if(generation===epoch){qrPolling=false;scheduleQrPoll()}}
}
async function cancelQr(){
  if(pending?.method!=='qr'||!pending.sale_id||busy||qrPolling)return;
  const generation=epoch,saleId=pending.sale_id;busy=true;stopQrPoll();render();
  try{const sale=await request('/sales/'+encodeURIComponent(saleId)+'/qr-cancel',accessToken,'POST',{});if(generation!==epoch)return;if(sale.status==='paid'||sale.status==='cancelled')await finishQr(sale);else setStatus('Stripe has not confirmed cancellation. Stock remains reserved.')}
  catch(e){if(generation===epoch)setStatus('Cancellation not confirmed. Stock remains reserved. Check status again.')}
  finally{if(generation===epoch){busy=false;render();scheduleQrPoll()}}
}
async function submitCash(){
  if(!pending||pending.method==='qr'||busy)return;
  const generation=epoch,payload=pending;busy=true;render();
  try{
    const result=await request('/cash-sales',accessToken,'POST',payload);
    if(generation!==epoch)return;
    if(result.sale?.status!=='paid'||result.sale.request_id!==payload.request_id)throw Error('Unexpected sale result');
    pending=null;savePending();cart.fill(0);method=null;
    setStatus('Test cash sale recorded · '+money(result.sale.total)+' · Change '+money(result.change_cents));
    await loadEvent(payload.event_id,{keepStatus:true});
  }catch(e){
    if(generation!==epoch)return;
    if(e.status===400){pending=null;savePending();setStatus('Sale not recorded: '+e.message+'. Refresh stock and try again.');await loadEvent(payload.event_id,{keepStatus:true})}
    else{setStatus('Could not confirm the sale. Retry the same request before starting a new sale.');}
  }finally{if(generation===epoch){busy=false;render()}}
}
$('event-select').addEventListener('change',()=>{if(!busy&&!pending&&!units())return loadEvent($('event-select').value)});
$('refresh-event').addEventListener('click',()=>{if(!busy&&!pending&&!units()&&eventId)return loadEvent(eventId)});
$('new-event').addEventListener('click',()=>{if(busy||pending||units())return;formStock();$('event-name').value='';$('event-tax').value='';$('event-form').hidden=false});
$('cancel-event').addEventListener('click',()=>{$('event-form').hidden=true});
$('event-form').addEventListener('submit',async e=>{
  e.preventDefault();if(busy||pending||units())return;
  const name=$('event-name').value.trim(),basis=cents($('event-tax').value),stock={};
  if(!name||basis===null||basis>2000)return;
  for(const row of $('event-stock').children){const q=Number(row.children[1].value),p=cents(row.children[2].value);if(!Number.isInteger(q)||q<0||q>10000||p===null||p<1||p>1000000)return;stock[row.dataset.sku]={qty:q,price:p}}
  const generation=epoch;busy=true;$('create-event').disabled=true;render();
  try{const created=await request('/events',accessToken,'POST',{id:id(),name,rate_bps:basis,stock});if(generation!==epoch)return;events.unshift(created.event);$('event-form').hidden=true;await loadEvent(created.event.id)}
  catch(error){if(generation===epoch)$('event-meta').textContent=error.message}
  finally{if(generation===epoch){busy=false;$('create-event').disabled=false;render()}}
});
$('view-order').addEventListener('click',()=>{$('order-panel').scrollIntoView({block:'start'});$('order-heading').focus({preventScroll:true})});
$('back-products').addEventListener('click',()=>{$('product-panel').scrollIntoView({block:'start'});$('products').querySelector('button')?.focus({preventScroll:true})});
$('clear').addEventListener('click',()=>{if(locked())return;cart.fill(0);method=null;setStatus('');render()});
document.querySelectorAll('[data-method]').forEach(b=>b.addEventListener('click',()=>{if(units()&&!locked()&&(b.dataset.method==='cash'||(b.dataset.method==='qr'&&qrReady))){method=b.dataset.method;render()}}));
function resetSession(message='Signed out.'){
  epoch++;stopQrPoll();qrView=null;qrPolling=false;qrReady=false;clearTimeout(expiryTimer);expiryTimer=null;accessToken=null;expiresAt=0;userId=null;products.length=0;catalog.length=0;cart=[];events=[];eventId='';rate=0;method=null;pending=null;busy=false;inventoryReady=false;
  $('password').value='';$('products').replaceChildren();$('order').replaceChildren();$('detail').replaceChildren();$('event-stock').replaceChildren();$('recent-sales').replaceChildren();
  $('event-form').hidden=true;$('report-panel').hidden=true;$('register').hidden=true;$('logout').hidden=true;$('login').hidden=false;$('login-status').textContent=message;$('create-event').disabled=false;setStatus('');
  $('sign-in').disabled=!config;
}
$('login-form').addEventListener('submit',async e=>{
  e.preventDefault();if(!config||$('sign-in').disabled)return;
  $('sign-in').disabled=true;$('login-status').textContent='Verifying your account…';
  let password=$('password').value;$('password').value='';
  try{
    const res=await fetch(config.url+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:config.publishableKey,'Content-Type':'application/json'},body:JSON.stringify({email:$('email').value.trim(),password}),cache:'no-store',redirect:'error'});
    password='';
    if(!res.ok)throw new Error('Sign-in failed. Check your existing account email and password.');
    const session=await res.json();
    if(typeof session.access_token!=='string'||!Number.isFinite(session.expires_in)||session.expires_in<=0)throw new Error('Unable to establish session.');
    const verified=await request('/auth/me',session.access_token);if(!verified.ok||!verified.user_id)throw new Error('Merchant access denied.');
    const [result,list]=await Promise.all([request('/catalog',session.access_token),request('/events',session.access_token)]);
    for(const [sku,item] of Object.entries(result.catalog))catalog.push({sku,name:item[0],price:item[1]});
    events=list.events;qrReady=verified.stripe_configured===true;$('qr-method-label').textContent=qrReady?'Stripe-hosted test checkout':'Not connected yet';userId=verified.user_id;accessToken=session.access_token;expiresAt=Date.now()+Math.min(session.expires_in,3600)*1000;
    $('login').hidden=true;$('logout').hidden=false;$('register').hidden=false;
    expiryTimer=setTimeout(()=>resetSession('Session expired. Please sign in again.'),Math.max(1,expiresAt-Date.now()));
    pending=restorePending();await loadEvent(pending?.event_id||'',{restore:pending});
    if(pending){setStatus(pending.method==='qr'?'A previously submitted QR checkout needs confirmation. Recover it or check payment status.':'A previously submitted test cash sale needs confirmation. Retry it to recover the receipt.');scheduleQrPoll()}
  }catch(error){resetSession(error instanceof Error?error.message:'Unable to sign in.');}finally{password='';$('sign-in').disabled=!config;}
});
$('logout').addEventListener('click',()=>resetSession());
document.addEventListener('visibilitychange',()=>{if(accessToken&&Date.now()>=expiresAt)resetSession('Session expired. Please sign in again.');});
(async()=>{try{const response=await fetch('/auth/config',{cache:'no-store',redirect:'error'});if(!response.ok)throw new Error();config=await response.json();$('sign-in').disabled=false;$('login-status').textContent='';}catch{$('login-status').textContent='Private sign-in is not configured yet.';}})();
