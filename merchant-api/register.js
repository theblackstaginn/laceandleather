'use strict';
const products=[];
let cart=[];let method=null;
const $=id=>document.getElementById(id),money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const sum=()=>products.reduce((total,p,i)=>total+p[1]*cart[i],0),units=()=>cart.reduce((a,b)=>a+b,0);
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x}
function btn(text,label,fn){const b=el('button','',text);b.type='button';b.setAttribute('aria-label',label);b.addEventListener('click',fn);return b}
function modify(i,delta){cart[i]=Math.min(99,Math.max(0,cart[i]+delta));method=null;render()}
function setup(){products.forEach((p,i)=>{const b=btn('','Add '+p[0],()=>modify(i,1));b.className='product';b.dataset.index=i;b.append(el('span','name',p[0]),el('span','price',money(p[1])));const count=el('span','count');count.hidden=true;b.append(count);$('products').append(b)})}
function render(){products.forEach((p,i)=>{const c=document.querySelector('[data-index="'+i+'"] .count');c.hidden=!cart[i];c.textContent=cart[i]?'×'+cart[i]:''});
const order=$('order');order.replaceChildren();if(!units())order.append(el('p','empty','Tap a product to start an order.'));
products.forEach((p,i)=>{if(!cart[i])return;const line=el('div','line'),info=el('div','info'),qty=el('div','qty');info.append(el('strong','',p[0]),el('small','',money(p[1])+' each'));qty.append(btn('−','Remove one '+p[0],()=>modify(i,-1)),el('span','',cart[i]),btn('+','Add one '+p[0],()=>modify(i,1)));line.append(info,qty,el('span','line-total',money(p[1]*cart[i])));order.append(line)});
$('order-count').textContent='('+units()+')';$('subtotal').textContent=money(sum());$('dock-count').textContent=units()+' '+(units()===1?'item':'items')+' · Subtotal';$('dock-total').textContent=money(sum());$('view-order').disabled=!units();$('clear').disabled=!units();document.querySelectorAll('[data-method]').forEach(b=>{b.disabled=!units();b.setAttribute('aria-pressed',String(method===b.dataset.method))});renderPayment()}
function renderPayment(){const box=$('detail');box.replaceChildren();box.hidden=!method;if(!method)return;
if(method==='cash'){const label=el('label','','Cash received (USD)'),input=el('input');input.type='number';input.min='0';input.step='.01';input.inputMode='decimal';input.placeholder='0.00';label.append(input);const row=el('div','summary-row'),change=el('strong','','—');row.append(el('span','','Change / shortfall'),change);input.addEventListener('input',()=>{const n=Number(input.value);if(!input.value||!Number.isFinite(n)||n<0||n>100000){change.textContent='—';return}const diff=Math.round(n*100)-sum();change.textContent=money(Math.abs(diff))+(diff<0?' short':' change')});box.append(label,row,el('p','status','Cash calculator only. No sale has been recorded.'))}
if(method==='qr')box.append(el('p','status','QR Checkout will generate a Stripe-hosted payment link when the backend is connected. No link or payment has been created.'));
if(method==='tap')box.append(el('p','status','Tap to Pay will use Stripe Terminal. Confirmed transaction matching is not connected; no payment has been initiated.'));
box.append(btn('Back to order','Return to order',()=>{method=null;render()}))}
$('view-order').addEventListener('click',()=>{$('order-panel').scrollIntoView({block:'start'});$('order-heading').focus({preventScroll:true})});
$('back-products').addEventListener('click',()=>{$('product-panel').scrollIntoView({block:'start'});$('products').querySelector('button')?.focus({preventScroll:true})});
$('clear').addEventListener('click',()=>{cart.fill(0);method=null;render()});document.querySelectorAll('[data-method]').forEach(b=>b.addEventListener('click',()=>{if(units()){method=b.dataset.method;render()}}));

let config=null, accessToken=null, expiresAt=0, expiryTimer=null;
function resetSession(message='Signed out.'){
  clearTimeout(expiryTimer);expiryTimer=null;accessToken=null;expiresAt=0;products.length=0;cart=[];method=null;
  $('password').value='';$('products').replaceChildren();$('order').replaceChildren();$('detail').replaceChildren();
  $('register').hidden=true;$('logout').hidden=true;$('login').hidden=false;$('login-status').textContent=message;
  $('sign-in').disabled=!config;
}
async function request(path,token){
  const r=await fetch(path,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
  if(!r.ok)throw new Error(r.status===403?'This account is not authorized for the Merchant’s Ledger.':r.status===401?'Session expired or invalid.':'The private register is unavailable. Try again.');
  return r.json();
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
    const result=await request('/catalog',session.access_token);
    for(const item of Object.values(result.catalog))products.push(item);
    cart=products.map(()=>0);accessToken=session.access_token;expiresAt=Date.now()+Math.min(session.expires_in,3600)*1000;
    $('products').replaceChildren();setup();render();$('login').hidden=true;$('logout').hidden=false;$('register').hidden=false;
    expiryTimer=setTimeout(()=>resetSession('Session expired. Please sign in again.'),Math.max(1,expiresAt-Date.now()));
  }catch(error){resetSession(error instanceof Error?error.message:'Unable to sign in.');}finally{password='';$('sign-in').disabled=!config;}
});
$('logout').addEventListener('click',()=>resetSession());
document.addEventListener('visibilitychange',()=>{if(accessToken&&Date.now()>=expiresAt)resetSession('Session expired. Please sign in again.');});
(async()=>{try{const response=await fetch('/auth/config',{cache:'no-store',redirect:'error'});if(!response.ok)throw new Error();config=await response.json();$('sign-in').disabled=false;$('login-status').textContent='';}catch{$('login-status').textContent='Private sign-in is not configured yet.';}})();
