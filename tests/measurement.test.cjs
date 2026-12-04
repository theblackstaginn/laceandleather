const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const code = fs.readFileSync(require('node:path').join(__dirname, '../measurement.js'), 'utf8');

function run(url, {initial={}, brokenStorage=false, twice=false}={}) {
  const location = new URL(url), saved = new Map(Object.entries(initial)), scripts=[], calls=[];
  const window = {beTracker:{t:value=>calls.push(value)}};
  const history = {state:null,replaceState:(_state,_title,path)=>{location.href=new URL(path,location).href;}};
  const context = vm.createContext({location,URL,URLSearchParams,history,Set,window,
    localStorage:{getItem:k=>{if(brokenStorage)throw Error('blocked');return saved.get(k)||null;},
      setItem:(k,v)=>{if(brokenStorage)throw Error('blocked');saved.set(k,v);},
      removeItem:k=>saved.delete(k)},
    document:{createElement:()=>({}),head:{appendChild:el=>scripts.push(el)}}});
  vm.runInContext(code,context);
  if(twice)vm.runInContext(code,context);
  scripts.forEach(s=>s.onload());
  return {saved,scripts,calls,location};
}

test('normal product landing loads one tracker, even if included twice',()=>{
  const r=run('https://laceleatherarcane.com/mapmaker-sheets.html?utm_source=pinterest',{twice:true});
  assert.equal(r.scripts.length,1);assert.equal(r.calls.length,1);
});
test('internal browsing remains excluded across pages and can be restored',()=>{
  const first=run('https://laceleatherarcane.com/?ll_internal=1');
  assert.equal(first.scripts.length,0);
  const initial=Object.fromEntries(first.saved);
  assert.equal(run('https://laceleatherarcane.com/buttons.html',{initial}).scripts.length,0);
  assert.equal(run('https://laceleatherarcane.com/?ll_internal=0',{initial}).scripts.length,1);
});
test('checkout, sandbox and confirmation never send payment URLs',()=>{
  for(const path of ['pay.html','pay-sandbox.html','payment-success.html']) {
    assert.equal(run('https://laceleatherarcane.com/'+path).scripts.length,0);
  }
  assert.equal(run('https://laceleatherarcane.com/?session_id=private').scripts.length,0);
  assert.equal(run('https://laceleatherarcane.com/?email=private').scripts.length,0);
});
test('analytics fails open when storage is unavailable',()=>{
  assert.equal(run('https://laceleatherarcane.com/',{brokenStorage:true}).scripts.length,1);
  assert.equal(run('https://laceleatherarcane.com/?ll_internal=1',{brokenStorage:true}).scripts.length,0);
});
test('local development and unrelated hosts never inflate production totals',()=>{
  assert.equal(run('http://localhost:8000/').scripts.length,0);
  assert.equal(run('https://laceleatherarcane.com.evil.example/').scripts.length,0);
});

test('the shop landing pages include campaign measurement',()=>{
  for (const page of ['handcrafted.html','digital-archive.html']) {
    const html=fs.readFileSync(require('node:path').join(__dirname,'..',page),'utf8');
    assert.match(html,/<script\b[^>]*src="\.\/measurement\.js\?[^"]+"[^>]*defer/);
  }
});
test('social clicks keep the campaign and product anchor without forwarding click IDs',()=>{
  for (const [source,content,clickId] of [['facebook','reel','fbclid'],['pinterest','pin','epik']]) {
    const url=new URL('https://laceleatherarcane.com/handcrafted.html#mushroom-keychains');
    url.search=new URLSearchParams({utm_source:source,utm_medium:'organic_social',utm_campaign:'leather_mushrooms',utm_content:content,[clickId]:'test-id'});
    const r=run(url.href);
    assert.equal(r.calls.length,1);
    assert.equal(r.location.hash,'#mushroom-keychains');
    assert.equal(r.location.searchParams.has(clickId),false);
    const saved=JSON.parse(r.saved.get('ll_attribution_v1'));
    assert.deepEqual([saved.last.source,saved.last.campaign,saved.last.content],[source,'leather_mushrooms',content]);
    const next=run('https://laceleatherarcane.com/digital-archive.html',{initial:Object.fromEntries(r.saved)});
    assert.deepEqual(JSON.parse(next.saved.get('ll_attribution_v1')).last,saved.last);
    url.searchParams.set('private_param','example');
    assert.equal(run(url.href).calls.length,0);
  }
});
