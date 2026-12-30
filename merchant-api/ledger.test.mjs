import test from 'node:test';import assert from 'node:assert/strict';import { openLedger } from './ledger.mjs';
function fixture(){const l=openLedger();l.createEvent({id:'test',name:'Test event',rate_bps:700,stock:{mushrooms:{qty:3,price:2000},lighter:{qty:2,price:1000}}});return l}
const params=(request_id,method='qr',qty=1)=>({event_id:'test',request_id,method,items:[{sku:'mushrooms',qty}]});
const mushroom=l=>l.inventory('test').items.find(s=>s.sku==='mushrooms');
test('server computes prices and tax; pending order reserves but does not sell',()=>{const l=fixture();try{const s=l.createSale(params('a','qr',2));assert.equal(s.subtotal,4000);assert.equal(s.tax,280);assert.equal(s.total,4280);assert.equal(mushroom(l).on_hand,3);assert.equal(mushroom(l).reserved,2);assert.throws(()=>l.createSale(params('b','cash',2)),/Not enough stock/);assert.deepEqual(l.report('test'),[])}finally{l.close()}});
test('retry same request is idempotent; conflicting cart is rejected',()=>{const l=fixture();try{const s=l.createSale(params('a'));assert.equal(l.createSale(params('a')).id,s.id);assert.equal(mushroom(l).reserved,1);assert.throws(()=>l.createSale(params('a','cash')),/different sale/)}finally{l.close()}});
test('verified paid retries deduct stock once and reject reused Stripe reference',()=>{const l=fixture();try{const a=l.createSale(params('a')),b=l.createSale(params('b'));l.attachSession(a.id,'cs_test_abc');const payment={method:'qr',provider_ref:'pi_test123',amount:a.total};assert.equal(l.finalize(a.id,payment).status,'paid');l.finalize(a.id,payment);assert.equal(mushroom(l).on_hand,2);assert.throws(()=>l.finalize(b.id,payment));assert.equal(l.get(b.id).status,'pending');assert.equal(mushroom(l).reserved,1);assert.equal(l.report('test')[0].total,2140)}finally{l.close()}});
test('wrong amount cannot finalize; cancel cash releases reservation; card cannot be unverified-cancelled',()=>{const l=fixture();try{const a=l.createSale(params('a','cash'));assert.throws(()=>l.finalize(a.id,{method:'cash',amount:100}),/does not match/);l.cancel(a.id);assert.equal(mushroom(l).reserved,0);const b=l.createSale(params('b','tap'));assert.throws(()=>l.cancel(b.id),/verified cancellation/);assert.equal(l.get(b.id).status,'pending')}finally{l.close()}});
test('multi-line failed reservation rolls back the entire sale',()=>{const l=fixture();try{assert.throws(()=>l.createSale({event_id:'test',request_id:'a',method:'cash',items:[{sku:'lighter',qty:1},{sku:'mushrooms',qty:4}]}));assert.equal(l.inventory('test').items.find(s=>s.sku==='lighter').reserved,0)}finally{l.close()}});
test('atomic cash sale records receipt, tax, tender, operator and stock once',()=>{const l=fixture();try{
 const args={event_id:'test',request_id:'cash-1',items:[{sku:'mushrooms',qty:2}],expected_total_cents:4280,tendered_cents:5000};
 const paid=l.recordCash(args,'farmer');assert.equal(paid.status,'paid');assert.equal(paid.tendered_cents,5000);assert.equal(paid.change_cents,720);assert.equal(paid.recorded_by,'farmer');assert.equal(mushroom(l).on_hand,1);assert.equal(mushroom(l).reserved,0);
 assert.equal(l.recordCash(args,'jess').id,paid.id);assert.equal(l.recordCash(args,'jess').recorded_by,'farmer');assert.equal(mushroom(l).on_hand,1);
 assert.throws(()=>l.recordCash({...args,tendered_cents:6000}),/different tendered/);assert.equal(l.recentSales('test').length,1);assert.equal(l.report('test')[0].tax,280);assert.equal(l.listEvents()[0].id,'test')
}finally{l.close()}});
test('atomic cash rejects short tender, stale total and insufficient stock without stranding reservations',()=>{const l=fixture();try{
 const base={event_id:'test',request_id:'cash-2',items:[{sku:'mushrooms',qty:2}],expected_total_cents:4280,tendered_cents:5000};
 assert.throws(()=>l.recordCash({...base,tendered_cents:4000}),/cover total/);
 assert.throws(()=>l.recordCash({...base,expected_total_cents:4000}),/Total changed/);
 assert.throws(()=>l.recordCash({...base,items:[{sku:'mushrooms',qty:4}]}),/Not enough stock/);
 assert.equal(mushroom(l).reserved,0);assert.equal(mushroom(l).on_hand,3);assert.deepEqual(l.recentSales('test'),[]);assert.deepEqual(l.report('test'),[]);
 l.recordCash(base);assert.throws(()=>l.recordCash({...base,request_id:'cash-3'}),/Not enough stock/);assert.equal(mushroom(l).on_hand,1);assert.equal(mushroom(l).reserved,0);
}finally{l.close()}});
