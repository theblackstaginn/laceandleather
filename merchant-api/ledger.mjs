import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
export const CATALOG=Object.freeze({mushrooms:['Leather mushrooms',2000],lighter:['Lighter armor',1000],salve:['Salve keepers',1000],pouches:['Small pouches',2500],coin:['Coin purses',6500],book:['Book harnesses',8500],journal:['Journal covers',6500],potion:['Potion holders',4500],bags:['Signature bags',19900],hats:['Wizard hats',15000]});
const methodSet=new Set(['cash','qr','tap']);
const idPattern=/^[a-zA-Z0-9_-]{1,80}$/;
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
export function openLedger(path=':memory:'){
 const db=new DatabaseSync(path);db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,name TEXT NOT NULL,rate_bps INTEGER NOT NULL CHECK(rate_bps BETWEEN 0 AND 2000));
 CREATE TABLE IF NOT EXISTS stock(event_id TEXT NOT NULL REFERENCES events(id),sku TEXT NOT NULL,price INTEGER NOT NULL CHECK(price>0),on_hand INTEGER NOT NULL CHECK(on_hand>=0),reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=on_hand),PRIMARY KEY(event_id,sku));
 CREATE TABLE IF NOT EXISTS sales(id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES events(id),request_id TEXT NOT NULL,method TEXT NOT NULL CHECK(method IN ('cash','qr','tap')),status TEXT NOT NULL CHECK(status IN ('pending','paid','cancelled')),lines TEXT NOT NULL,subtotal INTEGER NOT NULL,tax INTEGER NOT NULL,total INTEGER NOT NULL,created INTEGER NOT NULL,provider_ref TEXT UNIQUE,session_ref TEXT UNIQUE,paid_at INTEGER,UNIQUE(event_id,request_id));`);
 // Additive migration keeps existing sandbox records intact.
 for(const [name,type] of [['tendered_cents','INTEGER'],['change_cents','INTEGER'],['recorded_by','TEXT']]){
   if(!db.prepare('PRAGMA table_info(sales)').all().some(c=>c.name===name))db.exec('ALTER TABLE sales ADD COLUMN '+name+' '+type);
 }
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const x=fn();db.exec('COMMIT');return x}catch(e){db.exec('ROLLBACK');throw e}};
 const get=id=>{const r=db.prepare('SELECT * FROM sales WHERE id=?').get(id);check(r,'Sale not found');return {...r,lines:JSON.parse(r.lines)}};
 function event(eventId){const r=db.prepare('SELECT * FROM events WHERE id=?').get(eventId);check(r,'Event not found');return r}
 function listEvents(){return db.prepare('SELECT id,name,rate_bps FROM events ORDER BY rowid DESC').all()}
 function createEvent({id,name,rate_bps,stock}){check(typeof id==='string'&&idPattern.test(id),'Invalid event ID');check(typeof name==='string'&&name.trim()&&name.length<=120,'Invalid name');check(Number.isInteger(rate_bps)&&rate_bps>=0&&rate_bps<=2000,'Explicit test tax rate required');check(stock&&typeof stock==='object'&&!Array.isArray(stock),'Enter actual stock quantities');return tx(()=>{db.prepare('INSERT INTO events VALUES(?,?,?)').run(id,name.trim(),rate_bps);for(const [sku,p] of Object.entries(CATALOG)){const item=stock[sku]??{qty:0,price:p[1]};check(Number.isInteger(item.qty)&&item.qty>=0&&item.qty<=10000,'Invalid stock');check(Number.isInteger(item.price)&&item.price>=1&&item.price<=1000000,'Invalid price');db.prepare('INSERT INTO stock(event_id,sku,price,on_hand) VALUES(?,?,?,?)').run(id,sku,item.price,item.qty)}return inventory(id)})}
 function inventory(id){const e=event(id);return {event:e,items:db.prepare('SELECT sku,price,on_hand,reserved,on_hand-reserved AS available FROM stock WHERE event_id=? ORDER BY sku').all(id)}}
 function prepareSale({event_id,request_id,method,items}){check(typeof request_id==='string'&&idPattern.test(request_id),'Invalid request ID');check(methodSet.has(method),'Invalid payment method');check(Array.isArray(items)&&items.length>0&&items.length<=10,'Invalid cart');const requested=new Map();for(const item of items){check(item&&Object.hasOwn(CATALOG,item.sku)&&Number.isInteger(item.qty)&&item.qty>=1&&item.qty<=99,'Invalid item');const q=(requested.get(item.sku)||0)+item.qty;check(q<=99,'Quantity too large');requested.set(item.sku,q)}const canonical=[...requested].sort(([a],[b])=>a.localeCompare(b));const e=event(event_id);const existing=db.prepare('SELECT id,method,lines FROM sales WHERE event_id=? AND request_id=?').get(event_id,request_id);if(existing){check(existing.method===method&&JSON.stringify(JSON.parse(existing.lines).map(x=>[x.sku,x.qty]))===JSON.stringify(canonical),'Request ID already used for a different sale');return get(existing.id)}const lines=[];for(const [sku,qty] of canonical){const s=db.prepare('SELECT * FROM stock WHERE event_id=? AND sku=?').get(event_id,sku);check(s&&s.on_hand-s.reserved>=qty,'Not enough stock: '+sku);lines.push({sku,name:CATALOG[sku][0],qty,price:s.price});db.prepare('UPDATE stock SET reserved=reserved+? WHERE event_id=? AND sku=?').run(qty,event_id,sku)}const subtotal=lines.reduce((n,l)=>n+l.qty*l.price,0),tax=Math.round(subtotal*e.rate_bps/10000),id=randomUUID();db.prepare("INSERT INTO sales(id,event_id,request_id,method,status,lines,subtotal,tax,total,created) VALUES(?,?,?,?, 'pending',?,?,?,?,?)").run(id,event_id,request_id,method,JSON.stringify(lines),subtotal,tax,subtotal+tax,Date.now());return get(id)}
 function createSale(input){return tx(()=>prepareSale(input))}
 function attachSession(id,ref){return tx(()=>{const s=get(id);check(s.method==='qr'&&s.status==='pending','Not a pending QR sale');check(typeof ref==='string'&&ref.startsWith('cs_test_'),'Only test Checkout sessions allowed');check(!s.session_ref||s.session_ref===ref,'Conflicting Checkout session');db.prepare('UPDATE sales SET session_ref=? WHERE id=?').run(ref,id);return get(id)})}
 function completeSale(id,{method,provider_ref=null,amount}){const s=get(id);check(s.method===method&&s.total===amount,'Payment does not match sale');if(method==='cash'){check(provider_ref===null,'Cash has no provider reference')}else{check(typeof provider_ref==='string'&&provider_ref.startsWith('pi_'),'Missing Stripe PaymentIntent');}if(s.status==='paid'){check(s.provider_ref===provider_ref,'Sale already paid with another reference');return s}check(s.status==='pending','Sale is not pending');for(const l of s.lines){const result=db.prepare('UPDATE stock SET reserved=reserved-?,on_hand=on_hand-? WHERE event_id=? AND sku=? AND reserved>=? AND on_hand>=?').run(l.qty,l.qty,s.event_id,l.sku,l.qty,l.qty);check(result.changes===1,'Inconsistent stock reservation')}db.prepare("UPDATE sales SET status='paid',provider_ref=?,paid_at=? WHERE id=?").run(provider_ref,Date.now(),id);return get(id)}
 function finalize(id,payment){return tx(()=>completeSale(id,payment))}
 function settleCash(id,tendered,actor=null){
   const sale=get(id);
   check(sale.method==='cash','Not a cash sale');
   check(Number.isSafeInteger(tendered)&&tendered>=sale.total&&tendered<=100000000,'Cash tendered must cover total');
   if(sale.status==='paid'){
     check(sale.tendered_cents===null||sale.tendered_cents===tendered,'Cash retry has different tendered amount');
     return sale;
   }
   completeSale(id,{method:'cash',amount:sale.total});
   db.prepare('UPDATE sales SET tendered_cents=?,change_cents=?,recorded_by=? WHERE id=?').run(tendered,tendered-sale.total,actor,id);
   return get(id);
 }
 function prepareQr({event_id,request_id,items,expected_total_cents},actor=null){
   return tx(()=>{
     const sale=prepareSale({event_id,request_id,items,method:'qr'});
     check(Number.isSafeInteger(expected_total_cents)&&sale.total===expected_total_cents,'Total changed; refresh inventory before trying again');
     if(sale.status==='pending'&&!sale.recorded_by&&actor)db.prepare('UPDATE sales SET recorded_by=? WHERE id=?').run(actor,sale.id);
     return get(sale.id);
   });
 }
 function releaseQr(id,sessionRef){
   return tx(()=>{
     const sale=get(id);check(sale.method==='qr'&&sale.session_ref===sessionRef,'QR session mismatch');
     if(sale.status!=='pending')return sale;
     for(const l of sale.lines){const result=db.prepare('UPDATE stock SET reserved=reserved-? WHERE event_id=? AND sku=? AND reserved>=?').run(l.qty,sale.event_id,l.sku,l.qty);check(result.changes===1,'Inconsistent stock reservation')}
     db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(id);return get(id);
   });
 }
 function payCash(id,tendered,actor=null){return tx(()=>settleCash(id,tendered,actor))}
 function recordCash({event_id,request_id,items,tendered_cents,expected_total_cents},actor=null){
   return tx(()=>{
     const sale=prepareSale({event_id,request_id,items,method:'cash'});
     check(Number.isSafeInteger(expected_total_cents)&&sale.total===expected_total_cents,'Total changed; refresh inventory before trying again');
     return settleCash(sale.id,tendered_cents,actor);
   });
 }
 function recentSales(id){event(id);return db.prepare("SELECT * FROM sales WHERE event_id=? AND status='paid' ORDER BY paid_at DESC,id DESC LIMIT 100").all(id).map(x=>({...x,lines:JSON.parse(x.lines)}))}
 function cancel(id){return tx(()=>{const s=get(id);check(s.status==='pending','Only pending sales can be cancelled');check(s.method==='cash','Card reservations require verified cancellation or expiration');for(const l of s.lines)db.prepare('UPDATE stock SET reserved=reserved-? WHERE event_id=? AND sku=?').run(l.qty,s.event_id,l.sku);db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(id);return get(id)})}
 function report(id){event(id);return db.prepare("SELECT method,count(*) AS sales,COALESCE(sum(subtotal),0) AS subtotal,COALESCE(sum(tax),0) AS tax,COALESCE(sum(total),0) AS total FROM sales WHERE event_id=? AND status='paid' GROUP BY method ORDER BY method").all(id)}
 function snapshot(id){return tx(()=>({inventory:inventory(id),report:report(id),sales:recentSales(id)}))}
 return {get,snapshot,listEvents,createEvent,inventory,createSale,prepareQr,releaseQr,attachSession,finalize,payCash,recordCash,recentSales,cancel,report,close:()=>db.close()};
}
