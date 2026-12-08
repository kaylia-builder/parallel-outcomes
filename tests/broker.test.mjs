import test from 'node:test';
import assert from 'node:assert/strict';
import {orderInput,kalshiOrder,kalshiRequest} from '../src/broker-policy.js';
import {importApiKey,kalshiAuth} from '../src/kalshi-broker.js';
import {createBrokerOrders} from '../src/broker-orders.js';
import {createPolyBroker} from '../src/poly-broker.js';
import {generateKeyPairSync,verify,constants} from 'node:crypto';
test('Kalshi V2 maps YES and NO buy/sell into a single YES-price book and constrains demo order body',()=>{
  for(const [side,outcome,book,price] of [['buy','yes','bid','0.3000'],['buy','no','ask','0.7000'],['sell','yes','ask','0.3000'],['sell','no','bid','0.7000']]){
    const b=kalshiOrder('TEST-26',{side,outcome,price:'0.3',size:'2'},'order-id-123');assert.equal(b.side,book);assert.equal(b.price,price);
    const auth={key:'12345678-test',timestamp:String(Date.now()),signature:'A'.repeat(88)},r=kalshiRequest({environment:'demo',method:'POST',path:'/portfolio/events/orders',body:b,auth});assert.match(r.url,/external-api.demo.kalshi.co/);
    assert.throws(()=>kalshiRequest({environment:'production',method:'POST',path:'/portfolio/events/orders',body:b,auth}),/Demo/);
    assert.throws(()=>kalshiRequest({environment:'demo',method:'POST',path:'/portfolio/events/orders',body:{...b,count:'-1'},auth}),/模拟订单/);
  }
  for(const v of [{price:'1',size:'1'},{price:'0.2',size:'0'},{price:'0.2',size:'1e3'},{price:'0.00001',size:'1'}])assert.throws(()=>orderInput(v));
  assert.throws(()=>kalshiRequest({environment:'demo',method:'GET',path:'/withdrawals'}),/不支持/);
});
test('Kalshi Ed25519 API authentication signs timestamp + method + full path without query',async()=>{
  const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);const raw=await crypto.subtle.exportKey('pkcs8',keys.privateKey),pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(raw).toString('base64')+'\n-----END PRIVATE KEY-----';
  const imported=await importApiKey(pem),stamp=Date.now(),auth=await kalshiAuth('12345678',imported,'DELETE','/portfolio/events/orders/abc?market_ticker=TEST',stamp);
  assert.equal(imported.extractable,false);assert.ok(await crypto.subtle.verify('Ed25519',keys.publicKey,Buffer.from(auth.signature,'base64'),new TextEncoder().encode(stamp+'DELETE/trade-api/v2/portfolio/events/orders/abc')));
  assert.throws(()=>kalshiRequest({environment:'demo',method:'GET',path:'/portfolio/balance',auth},stamp+61000),/授权/);
});
test('existing Kalshi RSA PKCS#1 API files remain compatible with non-extractable WebCrypto signing',async()=>{
  const pair=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}}),key=await importApiKey(pair.privateKey),stamp=Date.now(),a=await kalshiAuth('12345678',key,'GET','/portfolio/balance',stamp);
  assert.equal(key.extractable,false);assert.ok(verify('sha256',Buffer.from(stamp+'GET/trade-api/v2/portfolio/balance'),{key:pair.publicKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},Buffer.from(a.signature,'base64')));
});
test('persistent pending guard survives reload and storage failure prevents broker submission',async()=>{
  let saved=null,calls=0;const storage={get:async()=>saved,set:async(_,v)=>{saved=v;}},a={identity:()=> 'owner',prepare:async()=>({owner:'owner',side:'buy',outcome:'yes',price:'0.2',size:'1',environment:'demo'}),submit:async()=>{calls++;throw new Error('network timeout');}};
  const s=createBrokerOrders({storage}),p=await s.prepare('kalshi',a,'TEST',{});await assert.rejects(s.submit(p));assert.equal(calls,1);
  const restored=createBrokerOrders({storage});await assert.rejects(restored.prepare('kalshi',a,'TEST',{}),/待核对/);await restored.reviewed(p.id);const next=await restored.prepare('kalshi',a,'TEST',{});assert.ok(next);
  const broken=createBrokerOrders({storage:{get:async()=>null,set:async()=>{throw new Error('disk full');}}}),b=await broken.prepare('kalshi',a,'TEST',{});await assert.rejects(broken.submit(b));assert.equal(calls,1);
});
async function poly(options={}){
  let time=Date.now(),owner='0x'+'1'.repeat(40),chain='0x89',signs=0,posts=0;
  const provider={request:async({method})=>method==='eth_chainId'?chain:[owner]},client={account:{wallet:owner},listOpenOrders:()=>({firstPage:async()=>({items:[]})}),listPositions:()=>({firstPage:async()=>({items:[{assetId:'asset',size:'10'}]})}),fetchTradingApprovalsState:async()=>({isFullyApproved:options.approved!==false}),createLimitOrder:async()=>{signs++;if(options.reject)throw new Error('User rejected');return {};},postOrder:async()=>{posts++;if(options.timeout)throw new Error('network timeout');return {ok:true,orderId:'id'};}};
  const api=createPolyBroker({getProvider:()=>provider,secure:async()=>client,readBalance:async()=>({balance:options.balance??'100000000'}),now:()=>time,publicClient:{fetchMarket:async()=>({question:'Example',version:'v2',state:{acceptingOrders:true,closed:false,endDate:new Date(time+86400000).toISOString()},outcomes:{yes:{positionId:'asset'}}}),fetchOrderBook:async()=>({tickSize:0.01,minOrderSize:'5'})}});
  await api.connect(owner);return {api,counts:()=>({signs,posts}),time:n=>time+=n,switch:()=>owner='0x'+'2'.repeat(40),chain:v=>chain=v};
}
test('Polymarket preflight rejects wrong tick, minimum, funds and missing approval before any signing',async()=>{
  for(const [options,input] of [[{}, {price:'0.201',size:'5'}],[{}, {price:'0.2',size:'1'}],[{balance:'0'},{price:'0.2',size:'5'}],[{approved:false},{price:'0.2',size:'5'}]]){
    const h=await poly(options);await assert.rejects(h.api.prepare('123',input));assert.deepEqual(h.counts(),{signs:0,posts:0});
  }
});
test('Polymarket rejects expired previews, changed account and wallet cancellation; network errors stay ambiguous',async()=>{
  const expired=await poly(),p=await expired.api.prepare('123',{price:'0.2',size:'5'});expired.time(21000);await assert.rejects(expired.api.submit(p),/失效/);assert.equal(expired.counts().posts,0);
  const switched=await poly(),q=await switched.api.prepare('123',{price:'0.2',size:'5'});switched.switch();await assert.rejects(switched.api.submit(q),/切换/);assert.equal(switched.counts().posts,0);
  for(const opts of [{reject:true},{timeout:true}]){const h=await poly(opts),r=await h.api.prepare('123',{price:'0.2',size:'5'});await assert.rejects(h.api.submit(r),e=>e.mayHaveSubmitted===Boolean(opts.timeout));assert.equal(h.counts().posts,opts.timeout?1:0);}
});
