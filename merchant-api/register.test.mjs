import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html=readFileSync(new URL('./register.html',import.meta.url),'utf8');
const script=readFileSync(new URL('./register.js',import.meta.url),'utf8');
function fixture({authorized=true,loseFirstCashResponse=false,stripeReady=false}={}){
  class Element{
    constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.listeners={};this.attributes={};this.className='';this.textContent='';this.value='';this.hidden=false;this.disabled=false;this.focused=false;this.scrolled=false}
    append(...nodes){this.children.push(...nodes)}
    replaceChildren(...nodes){this.children=[...nodes]}
    addEventListener(name,fn){(this.listeners[name]??=[]).push(fn)}
    setAttribute(name,value){this.attributes[name]=value}
    async fire(name){for(const fn of this.listeners[name]??[])await fn({preventDefault(){}})}
    scrollIntoView(){this.scrolled=true}
    focus(){this.focused=true}
    querySelector(sel){return this.children.find(c=>sel==='button'?c.tagName==='button':sel==='input'?c.tagName==='input':c.className===sel.slice(1))}
  }
  const ids=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  ids.register.hidden=true;ids.logout.hidden=true;ids['sign-in'].disabled=true;
  const methods=['cash','qr','tap'].map(method=>{const e=new Element('button');e.dataset.method=method;return e});
  const requests=[],storage=new Map();
  let event={id:'test',name:'Practice market',rate_bps:700},stock=[{sku:'mushrooms',price:2000,on_hand:3,available:3},{sku:'lighter',price:1000,on_hand:2,available:2}],sales=[],lost=false,qrSale=null;
  const sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const doc={getElementById:id=>ids[id],createElement:tag=>new Element(tag),querySelectorAll:s=>s==='[data-method]'?methods:[],querySelector:s=>{const m=s.match(/\[data-index="(\d+)"\] \.count/);return ids.products.children[Number(m[1])].querySelector('.count')},addEventListener(){}};
  const fetch=async(path,opt={})=>{
    requests.push({path,opt});
    const respond=(status,value)=>({ok:status<400,status,json:async()=>value});
    if(path==='/auth/config')return respond(200,{url:'https://example.supabase.co',publishableKey:'sb_publishable_mock'});
    if(path.endsWith('grant_type=password'))return respond(200,{access_token:'local.mock.token',expires_in:3600});
    if(path==='/auth/me')return respond(authorized?200:403,authorized?{ok:true,user_id:'mock-only',stripe_configured:stripeReady}:{error:'Forbidden'});
    if(path==='/catalog')return respond(200,{catalog:{mushrooms:['Leather mushrooms',2000],lighter:['Lighter armor',1000]}});
    if(path==='/events'&&opt.method==='POST'){const data=JSON.parse(opt.body);event={id:data.id,name:data.name,rate_bps:data.rate_bps};stock=Object.entries(data.stock).map(([sku,v])=>({sku,price:v.price,on_hand:v.qty,available:v.qty}));sales=[];return respond(201,{event,items:stock})}
    if(path==='/events')return respond(200,{events:[event]});
    if(path.endsWith('/snapshot'))return respond(200,{inventory:{event,items:stock},report:sales.length?[{sales:sales.length,subtotal:sales.reduce((n,x)=>n+x.subtotal,0),tax:sales.reduce((n,x)=>n+x.tax,0),total:sales.reduce((n,x)=>n+x.total,0)}]:[],sales});
    if(path.endsWith('/inventory'))return respond(200,{event,items:stock});
    if(path.endsWith('/report'))return respond(200,sales.length?[{sales:sales.length,subtotal:sales.reduce((n,x)=>n+x.subtotal,0),tax:sales.reduce((n,x)=>n+x.tax,0),total:sales.reduce((n,x)=>n+x.total,0)}]:[]);
    if(path.endsWith('/sales'))return respond(200,{sales});
    if(path==='/qr-sales'){const data=JSON.parse(opt.body);if(!qrSale)qrSale={id:'mock-qr-sale',request_id:data.request_id,status:'pending',method:'qr',event_id:data.event_id,total:data.expected_total_cents,lines:data.items.map(i=>({sku:i.sku,name:i.sku,qty:i.qty,price:stock.find(x=>x.sku===i.sku).price}))};return respond(201,{sale:qrSale,checkout_status:'open',url:'https://checkout.stripe.com/c/pay/cs_test_mock',qr_data:'data:image/png;base64,bW9jaw=='})}
    if(path==='/sales/mock-qr-sale')return respond(200,qrSale);
    if(path==='/sales/mock-qr-sale/qr-cancel'){qrSale.status='cancelled';return respond(200,qrSale)}
    if(path==='/cash-sales'){const data=JSON.parse(opt.body);let sale=sales.find(x=>x.request_id===data.request_id);if(!sale){const lines=data.items.map(i=>{const item=stock.find(x=>x.sku===i.sku);item.on_hand-=i.qty;item.available-=i.qty;return {sku:i.sku,name:i.sku,qty:i.qty,price:item.price}});const subtotal=lines.reduce((n,l)=>n+l.qty*l.price,0);sale={id:'mock-sale',request_id:data.request_id,status:'paid',method:'cash',subtotal,tax:data.expected_total_cents-subtotal,total:data.expected_total_cents,lines,paid_at:Date.now(),tendered_cents:data.tendered_cents,change_cents:data.tendered_cents-data.expected_total_cents,recorded_by:'mock-only'};sales.push(sale)}
      if(loseFirstCashResponse&&!lost){lost=true;throw Error('network interrupted')}
      return respond(201,{sale,change_cents:sale.change_cents});
    }
    throw Error('Unexpected request '+path);
  };
  runInNewContext(script,{document:doc,fetch,Intl,Date,Error,URL,sessionStorage,crypto:{randomUUID:()=> 'mock-request-'+requests.length},setTimeout:()=>1,clearTimeout:()=>{}});
  const ready=async()=>{for(let i=0;i<10&&ids['sign-in'].disabled;i++)await new Promise(r=>setImmediate(r));assert.equal(ids['sign-in'].disabled,false)};
  const login=async()=>{await ready();ids.email.value='mock@example.invalid';ids.password.value='not-a-real-password';await ids['login-form'].fire('submit')};
  const completeQr=()=>{qrSale.status='paid';qrSale.paid_at=Date.now();qrSale.subtotal=qrSale.lines.reduce((n,l)=>n+l.qty*l.price,0);qrSale.tax=qrSale.total-qrSale.subtotal;for(const line of qrSale.lines){const item=stock.find(x=>x.sku===line.sku);item.on_hand-=line.qty;item.available-=line.qty}sales.push(qrSale)};
  return {ids,methods,requests,login,storage,completeQr};
}
test('authenticated register updates the mobile dock, order, cash calculator, and logout',async()=>{
  const {ids,methods,login,requests}=fixture();
  await login();assert.equal(ids.register.hidden,false);assert.equal(ids.login.hidden,true);
  assert.equal(ids.password.value,'');assert.equal(ids.products.children.length,0);ids['event-select'].value='test';await ids['event-select'].fire('change');assert.equal(ids.products.children.length,2);
  assert.equal(requests.find(r=>r.path==='/catalog').opt.headers.Authorization,'Bearer local.mock.token');
  await ids.products.children[0].fire('click');await ids.products.children[1].fire('click');
  assert.equal(ids['dock-count'].textContent,'2 items · Total');assert.equal(ids['dock-total'].textContent,'$32.10');assert.equal(ids.subtotal.textContent,'$30.00');
  assert.equal(ids['view-order'].disabled,false);await ids['view-order'].fire('click');
  assert.equal(ids['order-panel'].scrolled,true);assert.equal(ids['order-heading'].focused,true);
  await methods[0].fire('click');
  const input=ids.detail.children[0].querySelector('input');input.value='40';await input.fire('input');
  assert.equal(ids.detail.children[1].children[1].textContent,'$7.90 change');
  await ids.order.children[0].children[1].children[0].fire('click');assert.equal(ids['dock-total'].textContent,'$10.70');
  await ids['back-products'].fire('click');assert.equal(ids['product-panel'].scrolled,true);
  await ids.clear.fire('click');assert.equal(ids['dock-total'].textContent,'$0.00');assert.equal(ids['view-order'].disabled,true);
  await ids.logout.fire('click');assert.equal(ids.register.hidden,true);assert.equal(ids.login.hidden,false);assert.equal(ids.products.children.length,0);
});
test('denied account never loads the catalog or shows the private register',async()=>{
  const {ids,requests,login}=fixture({authorized:false});await login();
  assert.equal(ids.register.hidden,true);assert.equal(ids.login.hidden,false);
  assert.equal(requests.some(r=>r.path==='/catalog'),false);
  assert.match(ids['login-status'].textContent,/not authorized/);
});

test('cash confirmation updates reporting and stock, and failed response retries the identical request',async()=>{
  const {ids,methods,requests,login,storage}=fixture({loseFirstCashResponse:true});await login();ids['event-select'].value='test';await ids['event-select'].fire('change');
  await ids.products.children[0].fire('click');await methods[0].fire('click');const input=ids.detail.children[0].querySelector('input');input.value='10';await input.fire('input');assert.equal(ids.detail.children[2].disabled,true);
  input.value='30';await input.fire('input');await ids.detail.children[2].fire('click');assert.match(ids['payment-status'].textContent,/Could not confirm/);assert.equal(ids['event-select'].disabled,true);assert.equal(storage.size,1);
  await ids.detail.children[1].fire('click');assert.match(ids['payment-status'].textContent,/Test cash sale recorded/);assert.equal(ids['report-count'].textContent,'1');assert.equal(ids['report-total'].textContent,'$21.40');assert.equal(ids.products.children[0].children[1].textContent,'2 available');assert.equal(storage.size,0);
  const attempts=requests.filter(r=>r.path==='/cash-sales');assert.equal(attempts.length,2);assert.equal(attempts[0].opt.body,attempts[1].opt.body);assert.equal(ids['dock-total'].textContent,'$0.00');
});
test('new test event uses explicit tax rate, stock and prices',async()=>{
 const {ids,requests,login}=fixture();await login();await ids['new-event'].fire('click');
 ids['event-name'].value='Spring practice';ids['event-tax'].value='7.25';const row=ids['event-stock'].children[0];row.children[1].value='4';row.children[2].value='22.50';await ids['event-form'].fire('submit');
 const payload=JSON.parse(requests.find(r=>r.path==='/events'&&r.opt.method==='POST').opt.body);assert.equal(payload.rate_bps,725);assert.equal(payload.stock.mushrooms.qty,4);assert.equal(payload.stock.mushrooms.price,2250);assert.equal(ids['event-form'].hidden,true);assert.equal(ids.products.children[0].children[1].textContent,'4 available');
});

test('QR stays pending until server confirms paid, then refreshes report and stock',async()=>{
 const {ids,methods,login,storage,completeQr}=fixture({stripeReady:true});await login();ids['event-select'].value='test';await ids['event-select'].fire('change');
 await ids.products.children[0].fire('click');assert.equal(methods[1].disabled,false);assert.equal(methods[2].disabled,true);
 await methods[1].fire('click');await ids.detail.children[1].fire('click');assert.match(ids['payment-status'].textContent,/Waiting for Stripe/);assert.equal(ids['event-select'].disabled,true);assert.equal(storage.size,1);assert.equal(ids.detail.children[1].tagName,'img');assert.equal(ids.detail.children[2].href,'https://checkout.stripe.com/c/pay/cs_test_mock');assert.equal(ids['report-count'].textContent,'0');
 const actions=ids.detail.children[3];await actions.children[0].fire('click');assert.equal(ids['report-count'].textContent,'0');
 completeQr();await actions.children[0].fire('click');assert.match(ids['payment-status'].textContent,/Test QR payment confirmed/);assert.equal(ids['report-total'].textContent,'$21.40');assert.equal(ids.products.children[0].children[1].textContent,'2 available');assert.equal(storage.size,0);
});
