import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html=readFileSync(new URL('./register.html',import.meta.url),'utf8');
const script=readFileSync(new URL('./register.js',import.meta.url),'utf8');
function fixture({authorized=true}={}){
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
  const requests=[];
  const doc={getElementById:id=>ids[id],createElement:tag=>new Element(tag),querySelectorAll:s=>s==='[data-method]'?methods:[],querySelector:s=>{const m=s.match(/\[data-index="(\d+)"\] \.count/);return ids.products.children[Number(m[1])].querySelector('.count')},addEventListener(){}};
  const fetch=async(path,opt={})=>{
    requests.push({path,opt});
    const respond=(status,value)=>({ok:status<400,status,json:async()=>value});
    if(path==='/auth/config')return respond(200,{url:'https://example.supabase.co',publishableKey:'sb_publishable_mock'});
    if(path.endsWith('grant_type=password'))return respond(200,{access_token:'local.mock.token',expires_in:3600});
    if(path==='/auth/me')return respond(authorized?200:403,authorized?{ok:true,user_id:'mock-only'}:{error:'Forbidden'});
    if(path==='/catalog')return respond(200,{catalog:{mushrooms:['Leather mushrooms',2000],lighter:['Lighter armor',1000]}});
    throw Error('Unexpected request');
  };
  runInNewContext(script,{document:doc,fetch,Intl,Date,Error,setTimeout:()=>1,clearTimeout:()=>{}});
  const ready=async()=>{for(let i=0;i<10&&ids['sign-in'].disabled;i++)await new Promise(r=>setImmediate(r));assert.equal(ids['sign-in'].disabled,false)};
  const login=async()=>{await ready();ids.email.value='mock@example.invalid';ids.password.value='not-a-real-password';await ids['login-form'].fire('submit')};
  return {ids,methods,requests,login};
}
test('authenticated register updates the mobile dock, order, cash calculator, and logout',async()=>{
  const {ids,methods,login,requests}=fixture();
  await login();assert.equal(ids.register.hidden,false);assert.equal(ids.login.hidden,true);
  assert.equal(ids.password.value,'');assert.equal(ids.products.children.length,2);
  assert.equal(requests.find(r=>r.path==='/catalog').opt.headers.Authorization,'Bearer local.mock.token');
  await ids.products.children[0].fire('click');await ids.products.children[1].fire('click');
  assert.equal(ids['dock-count'].textContent,'2 items · Subtotal');assert.equal(ids['dock-total'].textContent,'$30.00');assert.equal(ids.subtotal.textContent,'$30.00');
  assert.equal(ids['view-order'].disabled,false);await ids['view-order'].fire('click');
  assert.equal(ids['order-panel'].scrolled,true);assert.equal(ids['order-heading'].focused,true);
  await methods[0].fire('click');
  const input=ids.detail.children[0].querySelector('input');input.value='40';await input.fire('input');
  assert.equal(ids.detail.children[1].children[1].textContent,'$10.00 change');
  await ids.order.children[0].children[1].children[0].fire('click');assert.equal(ids['dock-total'].textContent,'$10.00');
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
