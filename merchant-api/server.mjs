import http from 'node:http';
import {readFileSync} from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { openLedger, CATALOG } from './ledger.mjs';
import { createMerchantAuth } from './auth.mjs';
import {createQrService} from './qr.mjs';
const required=name=>{const value=process.env[name];if(!value)throw new Error(name+' required');return value};
const key=process.env.STRIPE_TEST_SECRET_KEY||'', secret=process.env.STRIPE_TEST_WEBHOOK_SECRET||'', token=process.env.MERCHANT_API_TOKEN||'', returnUrl=process.env.MERCHANT_RETURN_URL||'';
if(key&&!/^rk_test_/.test(key))throw new Error('Preview requires a restricted Stripe sandbox key');
if(secret&&!/^whsec_/.test(secret))throw new Error('Invalid Stripe webhook signing secret');
if(token&&token.length<32)throw new Error('Merchant API token must be at least 32 characters');
const authConfig={url:process.env.MERCHANT_SUPABASE_URL||'',publishableKey:process.env.MERCHANT_SUPABASE_PUBLISHABLE_KEY||'',allowedUserIds:process.env.MERCHANT_ALLOWED_USER_IDS||''};
const ownerAuth=createMerchantAuth(authConfig);
const registerHtml=readFileSync(new URL('./register.html',import.meta.url));
const registerScript=readFileSync(new URL('./register.js',import.meta.url));
if(ownerAuth&&token)throw new Error('Remove the legacy merchant token when Supabase authorization is configured');
const returnBase=returnUrl?new URL(returnUrl):null;if(returnBase&&returnBase.protocol!=='https:')throw new Error('HTTPS return URL required');
const stripeConfigured=Boolean(key&&secret&&returnBase);
const Stripe=stripeConfigured?(await import('stripe')).default:null;
const db=openLedger(required('MERCHANT_DB_PATH'));const stripe=stripeConfigured?new Stripe(key,{apiVersion:'2026-12-16.endive'}):null;
const qrEncoder=stripeConfigured?(await import('qrcode')).default:null;
const qrService=stripeConfigured?createQrService({db,stripe,returnUrl:returnBase.href,encodeQr:url=>qrEncoder.toDataURL(url,{width:320,margin:4,errorCorrectionLevel:'M'})}):null;
const matchToken=req=>{if(!token)return false;const got=Buffer.from(req.headers.authorization||''),want=Buffer.from('Bearer '+token);return got.length===want.length&&timingSafeEqual(got,want)};
const assert=(condition,msg)=>{if(!condition)throw new Error(msg)};
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))};
async function raw(req){const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>256*1024)throw new Error('Request too large');chunks.push(c)}return Buffer.concat(chunks)}
async function body(req){return JSON.parse((await raw(req)).toString('utf8'))}
async function verifyTap(sale,id){assert(sale.method==='tap','Not a Tap to Pay sale');assert(typeof id==='string'&&/^pi_[a-zA-Z0-9]+$/.test(id),'Valid PaymentIntent ID required');const p=await stripe.paymentIntents.retrieve(id,{expand:['latest_charge']});assert(p.livemode===false&&p.status==='succeeded'&&p.currency==='usd'&&p.amount_received===sale.total,'Payment not confirmed or amount mismatch');assert(p.created*1000>=sale.created-1000,'Payment predates sale');assert(p.latest_charge?.payment_method_details?.type==='card_present'&&p.latest_charge?.refunded===false&&p.latest_charge?.amount_refunded===0,'Not an unrefunded in-person card payment');return db.finalize(sale.id,{method:'tap',amount:p.amount_received,provider_ref:p.id})}
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');const path=url.pathname;
if(req.method==='GET'&&path==='/checkout-return'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"});return res.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to the merchant</title><body style="background:#171713;color:#f2e8d4;font:18px system-ui;padding:30px;max-width:500px;margin:auto"><h1 style="font:32px Georgia">Lace &amp; Leather Arcane</h1><p>Return to the merchant. They will confirm the status of your sandbox checkout in their register.</p><p>No real payment is collected in this test.</p></body></html>')}
if(req.method==='GET'&&(path==='/'||path==='/register.js')){const isHtml=path==='/';const authOrigin=ownerAuth?new URL(authConfig.url).origin:'';res.writeHead(200,{'Content-Type':isHtml?'text/html; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self' "+authOrigin+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});return res.end(isHtml?registerHtml:registerScript);}
if(req.method==='GET'&&path==='/auth/config'){if(!ownerAuth)return json(res,503,{error:'Merchant access is not configured'});return json(res,200,{url:new URL(authConfig.url).origin,publishableKey:authConfig.publishableKey});}
if(req.method==='GET'&&path==='/health')return json(res,200,{ok:true,mode:'sandbox',merchant_access_configured:Boolean(ownerAuth||token),stripe_configured:stripeConfigured});
if(req.method==='POST'&&path==='/stripe/webhook'){if(!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});let event;try{event=stripe.webhooks.constructEvent(await raw(req),req.headers['stripe-signature'],secret)}catch{return json(res,400,{error:'Invalid webhook signature'})}if(event.livemode!==false)return json(res,400,{error:'Live events not accepted'});try{await qrService.webhook(event)}catch(e){console.error('Merchant webhook reconciliation failed');return json(res,503,{error:'Reconciliation pending'})}return json(res,200,{ok:true})}
if(!ownerAuth&&!token)return json(res,503,{error:'Merchant access is not configured'});
let userId=null;
if(ownerAuth){const auth=await ownerAuth(req.headers.authorization);if(auth.status!==200)return json(res,auth.status,{error:auth.status===403?'Merchant access denied':auth.status===503?'Authentication service unavailable':'Unauthorized'});userId=auth.userId;}else if(!matchToken(req))return json(res,401,{error:'Unauthorized'});
if(req.method==='GET'&&path==='/auth/me')return json(res,200,{ok:true,mode:'sandbox',user_id:userId,stripe_configured:stripeConfigured});
if(req.method==='GET'&&path==='/catalog')return json(res,200,{catalog:CATALOG,prices:'draft defaults'});
if(req.method==='GET'&&path==='/events')return json(res,200,{events:db.listEvents()});
if(req.method==='POST'&&path==='/events')return json(res,201,db.createEvent(await body(req)));
if(req.method==='POST'&&path==='/qr-sales'){if(!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});const b=await body(req);const sale=db.prepareQr(b,userId);try{return json(res,201,await qrService.open(sale))}catch(e){console.error('Sandbox Checkout creation needs reconciliation');return json(res,503,{error:'Checkout not confirmed; retry the same request'})}}
if(req.method==='POST'&&path==='/cash-sales'){const b=await body(req);const sale=db.recordCash(b,userId);return json(res,201,{sale,change_cents:sale.change_cents});}
if(req.method==='POST'&&path==='/sales'){const b=await body(req);if(['qr','tap'].includes(b.method)&&!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});return json(res,201,db.createSale(b));}
let m=path.match(/^\/events\/([a-zA-Z0-9_-]+)\/(inventory|report|sales|snapshot)$/);if(req.method==='GET'&&m)return json(res,200,m[2]==='snapshot'?db.snapshot(m[1]):m[2]==='inventory'?db.inventory(m[1]):m[2]==='report'?db.report(m[1]):{sales:db.recentSales(m[1])});
m=path.match(/^\/sales\/([a-f0-9-]{36})(?:\/(cash|qr|qr-cancel|tap|cancel))?$/);if(m){const sale=db.get(m[1]);if(req.method==='GET'&&!m[2])return json(res,200,sale);if(req.method==='POST'&&m[2]==='cash'){const b=await body(req);const paid=db.payCash(sale.id,b.tendered_cents,userId);return json(res,200,{sale:paid,change_cents:paid.change_cents??b.tendered_cents-sale.total})}if(req.method==='POST'&&m[2]==='qr'){if(!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});return json(res,200,await qrService.open(sale))}if(req.method==='POST'&&m[2]==='qr-cancel'){if(!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});return json(res,200,await qrService.cancel(sale))}if(req.method==='POST'&&m[2]==='tap'){if(!stripeConfigured)return json(res,503,{error:'Stripe sandbox is not configured'});const b=await body(req);return json(res,200,await verifyTap(sale,b.payment_intent_id))}if(req.method==='POST'&&m[2]==='cancel')return json(res,200,db.cancel(sale.id))}
return json(res,404,{error:'Not found'})}catch(e){console.error('Merchant request failed:',e?.type==='StripeInvalidRequestError'?'Stripe request':e?.code||'validation');return json(res,400,{error:e?.type||e?.code?'Request could not be completed':String(e.message||'Request failed')})}});
server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('Merchant sandbox listening on port '+server.address().port));
