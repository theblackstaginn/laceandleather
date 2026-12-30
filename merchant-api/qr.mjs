// Checkout stays entirely in Stripe's sandbox; card data never reaches the Ledger.
const check=(ok,msg)=>{if(!ok)throw new Error(msg)};
const supported=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']);
export function createQrService({db,stripe,returnUrl,encodeQr}){
  function verify(session,sale){
    check(session.livemode===false&&session.metadata?.channel==='merchant_sandbox'&&session.metadata?.merchant_sale_id===sale.id&&session.client_reference_id===sale.id&&session.currency==='usd'&&session.amount_total===sale.total,'Checkout does not match sandbox sale');
    check(typeof session.id==='string'&&session.id.startsWith('cs_test_'),'Not a sandbox checkout session');
    check(!sale.session_ref||sale.session_ref===session.id,'Checkout session mismatch');
  }
  function bind(session,sale){
    verify(session,sale);
    const current=db.get(sale.id);
    verify(session,current);
    if(current.status==='pending'&&!current.session_ref)return db.attachSession(current.id,session.id);
    return current;
  }
  async function ensureSession(sale){
    check(sale.method==='qr'&&sale.status==='pending','Not a pending QR sale');
    if(sale.session_ref){const session=await stripe.checkout.sessions.retrieve(sale.session_ref);verify(session,sale);return session}
    check(Date.now()-sale.created<20*60*60*1000,'Old unbound checkout requires manual reconciliation');
    const line_items=sale.lines.map(l=>({quantity:l.qty,price_data:{currency:'usd',unit_amount:l.price,product_data:{name:l.name}}}));
    if(sale.tax)line_items.push({quantity:1,price_data:{currency:'usd',unit_amount:sale.tax,product_data:{name:'Sandbox test tax'}}});
    const session=await stripe.checkout.sessions.create({mode:'payment',line_items,success_url:returnUrl,cancel_url:returnUrl,client_reference_id:sale.id,metadata:{merchant_sale_id:sale.id,channel:'merchant_sandbox'},payment_intent_data:{metadata:{merchant_sale_id:sale.id,channel:'merchant_sandbox'}},integration_identifier:'merchant-ledger-kmtzpqnd'},{idempotencyKey:'merchant-qr-'+sale.id});
    bind(session,sale);return session;
  }
  async function open(sale){
    check(sale.method==='qr','Not a QR sale');
    if(sale.status!=='pending')return {sale};
    const session=await ensureSession(sale);
    const current=db.get(sale.id);
    if(current.status!=='pending')return {sale:current};
    // Only signed webhooks finalize payment; a completed Checkout page is not proof.
    if(session.status!=='open')return {sale:current,checkout_status:session.status};
    const url=new URL(session.url);
    check(url.protocol==='https:'&&url.hostname==='checkout.stripe.com'&&!url.username&&!url.password,'Unexpected sandbox Checkout URL');
    return {sale:current,url:url.href,session_id:session.id,qr_data:await encodeQr(url.href),checkout_status:session.status};
  }
  async function start(input,actor){return open(db.prepareQr(input,actor))}
  async function cancel(sale){
    check(sale.method==='qr','Not a QR sale');
    if(sale.status!=='pending')return sale;
    let session=await ensureSession(sale);let current=bind(session,sale);
    if(current.status!=='pending')return current;
    if(session.status==='open'){
      try{session=await stripe.checkout.sessions.expire(session.id)}catch(error){
        // An overlapping payment or expiration may have changed the session; retrieve again.
        session=await stripe.checkout.sessions.retrieve(session.id);
        if(session.status==='open')throw error;
      }
      current=bind(session,current);
    }
    if(session.status==='expired'&&session.payment_status==='unpaid')return db.releaseQr(current.id,session.id);
    // Completed/delayed payments cannot be released merely because the operator cancels.
    return db.get(current.id);
  }
  function paid(session,sale){
    check(session.payment_status==='paid'&&typeof session.payment_intent==='string','PaymentIntent unavailable');
    return db.finalize(sale.id,{method:'qr',amount:session.amount_total,provider_ref:session.payment_intent});
  }
  async function webhook(event){
    if(!supported.has(event.type))return;
    const session=event.data.object;
    if(session.metadata?.channel!=='merchant_sandbox')return;
    check(event.livemode===false,'Live events are not accepted');
    let sale=bind(session,db.get(session.metadata.merchant_sale_id));
    if(sale.status==='paid')return sale; // Duplicates or out-of-order failure events cannot undo a paid sale.
    if(sale.status==='cancelled'){
      check(session.payment_status!=='paid','A cancelled sale received payment; manual reconciliation required');
      return sale;
    }
    if(event.type==='checkout.session.completed'||event.type==='checkout.session.async_payment_succeeded'){
      if(session.payment_status==='paid')return paid(session,sale);
      return sale;
    }
    if(event.type==='checkout.session.expired'&&session.status==='expired'&&session.payment_status==='unpaid')return db.releaseQr(sale.id,session.id);
    if(event.type==='checkout.session.async_payment_failed'){
      const latest=await stripe.checkout.sessions.retrieve(session.id);sale=bind(latest,sale);
      if(sale.status!=='pending')return sale;
      if(latest.payment_status==='paid')return paid(latest,sale);
      if(latest.status==='expired'&&latest.payment_status==='unpaid')return db.releaseQr(sale.id,latest.id);
      if(latest.status==='complete'&&latest.payment_status==='unpaid'&&typeof latest.payment_intent==='string'){
        const intent=await stripe.paymentIntents.retrieve(latest.payment_intent);
        if(intent.livemode===false&&intent.id===latest.payment_intent&&['requires_payment_method','canceled'].includes(intent.status))return db.releaseQr(sale.id,latest.id);
      }
    }
    return db.get(sale.id);
  }
  return {start,open,cancel,webhook};
}
