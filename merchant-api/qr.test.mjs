import test from 'node:test';import assert from 'node:assert/strict';import {openLedger} from './ledger.mjs';import {createQrService} from './qr.mjs';
function fixture(){
 const db=openLedger();db.createEvent({id:'e',name:'Practice',rate_bps:700,stock:{mushrooms:{qty:4,price:2000}}});
 const sessions=new Map(),byKey=new Map();let intentStatus='requires_payment_method',broken=false;
 const stripe={checkout:{sessions:{
   create:async(params,options)=>{if(byKey.has(options.idempotencyKey))return sessions.get(byKey.get(options.idempotencyKey));const id='cs_test_mock'+sessions.size;const amount=params.line_items.reduce((n,l)=>n+l.quantity*l.price_data.unit_amount,0);const s={id,livemode:false,metadata:params.metadata,client_reference_id:params.client_reference_id,currency:'usd',amount_total:amount,status:'open',payment_status:'unpaid',payment_intent:'pi_mock'+sessions.size,url:'https://checkout.stripe.com/c/pay/'+id};sessions.set(id,s);byKey.set(options.idempotencyKey,id);if(broken)throw Error('Lost response after create');return s},
   retrieve:async id=>sessions.get(id),
   expire:async id=>{const s=sessions.get(id);if(s.status!=='open')throw Error('not open');s.status='expired';return s}
 }},paymentIntents:{retrieve:async id=>({id,livemode:false,status:intentStatus})}};
 const service=createQrService({db,stripe,returnUrl:'https://merchant.example/checkout-return',encodeQr:async url=>'data:image/png;base64,mock'});
 const input=(request_id='a',qty=1)=>({event_id:'e',request_id,items:[{sku:'mushrooms',qty}],expected_total_cents:2140*qty});
 const stock=()=>db.inventory('e').items.find(x=>x.sku==='mushrooms');
 const event=(type,session,live=false)=>({type,livemode:live,data:{object:{...session}}});
 return {db,service,input,stock,event,sessions,byKey,setIntent:x=>intentStatus=x,breakCreate:()=>broken=true};
}
test('QR reserves stock, builds hosted test checkout, and only signed event finalizes once',async()=>{const f=fixture();try{
 const opened=await f.service.start(f.input(),'farmer');assert.equal(opened.sale.status,'pending');assert.equal(opened.sale.total,2140);assert.equal(opened.sale.recorded_by,'farmer');assert.ok(opened.url.startsWith('https://checkout.stripe.com/'));assert.ok(opened.qr_data.startsWith('data:image/png'));assert.equal(f.stock().reserved,1);assert.equal(f.stock().on_hand,4);
 const same=await f.service.start(f.input(),'jess');assert.equal(same.sale.id,opened.sale.id);assert.equal(f.sessions.size,1);
 const session=f.sessions.get(opened.session_id);session.status='complete';assert.equal((await f.service.open(f.db.get(opened.sale.id))).sale.status,'pending');
 await f.service.webhook(f.event('checkout.session.completed',session));assert.equal(f.stock().on_hand,4);
 session.payment_status='paid';await f.service.webhook(f.event('checkout.session.async_payment_succeeded',session));await f.service.webhook(f.event('checkout.session.completed',session));assert.equal(f.stock().reserved,0);assert.equal(f.stock().on_hand,3);assert.equal(f.db.report('e')[0].total,2140);
 assert.equal((await f.service.start(f.input())).sale.status,'paid');
}finally{f.db.close()}});
test('lost checkout response uses same idempotency key and never creates a second session',async()=>{const f=fixture();try{
 f.breakCreate();await assert.rejects(f.service.start(f.input()),/Lost response/);assert.equal(f.stock().reserved,1);const opened=await f.service.start(f.input());assert.equal(f.sessions.size,1);assert.equal(opened.sale.session_ref,opened.session_id);assert.equal(f.stock().reserved,1);assert.equal(f.stock().on_hand,4)
}finally{f.db.close()}});
test('operator cancellation expires the Stripe session before releasing stock',async()=>{const f=fixture();try{
 const r=await f.service.start(f.input());const cancelled=await f.service.cancel(r.sale);assert.equal(cancelled.status,'cancelled');assert.equal(f.sessions.get(r.session_id).status,'expired');assert.equal(f.stock().reserved,0);assert.equal(f.stock().on_hand,4);assert.deepEqual(f.db.report('e'),[]);
}finally{f.db.close()}});
test('expired and verified async failure release stock; processing remains reserved',async()=>{const f=fixture();try{
 const a=await f.service.start(f.input('a')),sa=f.sessions.get(a.session_id);sa.status='expired';await f.service.webhook(f.event('checkout.session.expired',sa));assert.equal(f.db.get(a.sale.id).status,'cancelled');assert.equal(f.stock().reserved,0);
 const b=await f.service.start(f.input('b')),sb=f.sessions.get(b.session_id);sb.status='complete';f.setIntent('processing');await f.service.webhook(f.event('checkout.session.async_payment_failed',sb));assert.equal(f.db.get(b.sale.id).status,'pending');assert.equal((await f.service.cancel(b.sale)).status,'pending');assert.equal(f.stock().reserved,1);f.setIntent('requires_payment_method');await f.service.webhook(f.event('checkout.session.async_payment_failed',sb));assert.equal(f.db.get(b.sale.id).status,'cancelled');assert.equal(f.stock().reserved,0)
}finally{f.db.close()}});
test('mismatched amount and live events cannot finalize; late expiry cannot undo payment',async()=>{const f=fixture();try{
 const r=await f.service.start(f.input()),s=f.sessions.get(r.session_id);s.status='complete';s.payment_status='paid';
 await assert.rejects(f.service.webhook(f.event('checkout.session.completed',{...s,amount_total:1})),/does not match/);
 await assert.rejects(f.service.webhook(f.event('checkout.session.completed',s,true)),/Live events/);assert.equal(f.db.get(r.sale.id).status,'pending');
 await f.service.webhook(f.event('checkout.session.completed',s));await f.service.webhook(f.event('checkout.session.expired',{...s,status:'expired',payment_status:'unpaid'}));assert.equal(f.db.get(r.sale.id).status,'paid');assert.equal(f.stock().on_hand,3);
}finally{f.db.close()}});
