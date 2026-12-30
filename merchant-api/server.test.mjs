import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
async function start(t,token=''){
 const child=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{env:{...process.env,PORT:'0',MERCHANT_DB_PATH:':memory:',MERCHANT_API_TOKEN:token,STRIPE_TEST_SECRET_KEY:'',STRIPE_TEST_WEBHOOK_SECRET:'',MERCHANT_RETURN_URL:''},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit')}});
 const port=await new Promise((resolve,reject)=>{let text='',err='';const timer=setTimeout(()=>reject(new Error('Server startup timeout: '+err)),5000);child.stderr.on('data',x=>err+=x);child.stdout.on('data',x=>{text+=x;const m=text.match(/listening on port (\d+)/);if(m){clearTimeout(timer);resolve(Number(m[1]))}});child.once('exit',()=>{clearTimeout(timer);reject(new Error('Server exited: '+err))})});
 return async(path,method='GET',payload,auth=token)=>{const res=await fetch('http://127.0.0.1:'+port+path,{method,headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});return {status:res.status,body:await res.json()}}
}
test('locked sandbox starts without credentials and refuses all merchant and payment requests',async t=>{const call=await start(t);assert.deepEqual(await call('/health'),{status:200,body:{ok:true,mode:'sandbox',merchant_access_configured:false,stripe_configured:false}});assert.equal((await call('/catalog')).status,503);assert.equal((await call('/events','POST',{})).status,503);assert.equal((await call('/stripe/webhook','POST',{})).status,503);});
test('authenticated sandbox records cash and refuses card reservations until Stripe is configured',async t=>{const call=await start(t,'local-test-token-not-a-real-secret-000');assert.equal((await call('/catalog','GET',null,'wrong')).status,401);assert.equal((await call('/events','POST',{id:'e1',name:'Sandbox',rate_bps:0,stock:{mushrooms:{qty:2,price:2000}}})).status,201);const order={event_id:'e1',request_id:'a',method:'qr',items:[{sku:'mushrooms',qty:1}]};assert.equal((await call('/sales','POST',order)).status,503);const stock=(await call('/events/e1/inventory')).body.items.find(i=>i.sku==='mushrooms');assert.equal(stock.reserved,0);const sale=(await call('/sales','POST',{...order,method:'cash'})).body;const paid=await call('/sales/'+sale.id+'/cash','POST',{tendered_cents:2500});assert.equal(paid.status,200);assert.equal(paid.body.sale.status,'paid');assert.equal(paid.body.change_cents,500);assert.equal((await call('/events/e1/report')).body[0].total,2000);});
test('authenticated atomic cash route updates isolated event stock and report idempotently',async t=>{
 const call=await start(t,'local-test-token-not-a-real-secret-000');
 assert.equal((await call('/events','GET',null,'')).status,401);
 assert.equal((await call('/cash-sales','POST',{},'')).status,401);
 assert.equal((await call('/qr-sales','POST',{})).status,503);
 const event={id:'e2',name:'Cash rehearsal',rate_bps:700,stock:{mushrooms:{qty:3,price:2000}}};
 assert.equal((await call('/events','POST',event)).status,201);
 assert.equal((await call('/events')).body.events[0].name,'Cash rehearsal');
 const order={event_id:'e2',request_id:'mock-receipt',items:[{sku:'mushrooms',qty:1}],expected_total_cents:2140,tendered_cents:3000};
 assert.equal((await call('/cash-sales','POST',{...order,tendered_cents:2000})).status,400);
 assert.equal((await call('/events/e2/inventory')).body.items.find(i=>i.sku==='mushrooms').reserved,0);
 const a=await call('/cash-sales','POST',order);assert.equal(a.status,201);assert.equal(a.body.change_cents,860);
 const b=await call('/cash-sales','POST',order);assert.equal(b.body.sale.id,a.body.sale.id);
 assert.equal((await call('/events/e2/inventory')).body.items.find(i=>i.sku==='mushrooms').on_hand,2);
 assert.equal((await call('/events/e2/report')).body[0].total,2140);
 assert.equal((await call('/events/e2/sales')).body.sales.length,1);
 const snapshot=(await call('/events/e2/snapshot')).body;assert.equal(snapshot.inventory.items.find(i=>i.sku==='mushrooms').on_hand,2);assert.equal(snapshot.report[0].total,2140);assert.equal(snapshot.sales.length,1);
});
