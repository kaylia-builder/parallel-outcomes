import {Capacitor,CapacitorHttp} from '@capacitor/core';
import {kalshiRequest,kalshiOrder,orderInput} from './broker-policy.js';
const bytes=s=>Uint8Array.from(atob(s.replace(/-----[^-]+-----/g,'').replace(/\s/g,'')),c=>c.charCodeAt(0));
const base64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
// PKCS#1 RSA keys are wrapped as PKCS#8 before WebCrypto import. Nothing is persisted.
const der=(tag,b)=>{const n=b.length,len=n<128?[n]:n<256?[129,n]:[130,n>>8,n&255];return Uint8Array.of(tag,...len,...b);};
export async function importApiKey(pem,subtle=crypto.subtle){
  if(typeof pem!=='string'||pem.length>15000)throw new Error('无效 API 签名文件');let b=bytes(pem);
  if(pem.includes('BEGIN RSA PRIVATE KEY'))b=der(48,Uint8Array.of(2,1,0,...[48,13,6,9,42,134,72,134,247,13,1,1,1,5,0],...der(4,b)));
  try{return await subtle.importKey('pkcs8',b,{name:'Ed25519'},false,['sign']);}catch{}
  try{return await subtle.importKey('pkcs8',b,{name:'RSA-PSS',hash:'SHA-256'},false,['sign']);}catch{throw new Error('仅支持 Kalshi Ed25519 或 RSA API 签名文件');}
}
export async function kalshiAuth(key,signer,method,path,now=Date.now(),subtle=crypto.subtle){
  const timestamp=String(now),payload=new TextEncoder().encode(timestamp+method+'/trade-api/v2'+path.split('?')[0]);
  const signature=base64(await subtle.sign(signer.algorithm.name==='RSA-PSS'?{name:'RSA-PSS',saltLength:32}:{name:'Ed25519'},signer,payload));return {key,timestamp,signature};
}
export function createKalshiBroker({request:transport,now=()=>Date.now()}={}){
  let session=null,generation=0;const prepared=new WeakSet();
  async function request(method,path,body){
    const auth=session?await kalshiAuth(session.id,session.signer,method,path,now()):undefined;
    const input={environment:'demo',method,path,...(body?{body}:{}),...(auth?{auth}:{})};
    const allowed=kalshiRequest(input,now());if(transport)return transport(input);
    let status,data;
    if(Capacitor.isNativePlatform()){const r=await CapacitorHttp.request({url:allowed.url,method,headers:allowed.headers,...(body?{data:body}:{}),connectTimeout:12000,readTimeout:20000,responseType:'json'});status=r.status;data=typeof r.data==='string'?JSON.parse(r.data):r.data;}
    else{const r=await fetch('/api/broker/kalshi',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(22000)});status=r.status;data=await r.json();}
    if(status<200||status>=300){const e=new Error(`Kalshi ${status}：${data?.error?.message||data?.message||data?.error||'请求失败'}`);if([400,401,403,422].includes(status))e.mayHaveSubmitted=false;throw e;}return data;
  }
  const requireSession=()=>{if(!session)throw new Error('请连接 Kalshi Demo 账户');};
  async function connect(id,pem){if(!/^[a-zA-Z0-9-]{8,100}$/.test(id))throw new Error('请输入 Demo API Key ID');const signer=await importApiKey(pem);generation++;session={id,signer};try{await account();}catch(e){session=null;throw e;}return id;}
  async function account(){requireSession();const [balance,orders,positions]=await Promise.all([request('GET','/portfolio/balance'),request('GET','/portfolio/orders?limit=100'),request('GET','/portfolio/positions?limit=100')]);return {balance:balance.balance/100,orders:orders.orders||[],positions:positions.market_positions||[]};}
  async function markets(){const d=await request('GET','/events?status=open&with_nested_markets=true&limit=100');return (d.events||[]).flatMap(e=>(e.markets||[]).filter(m=>['active','open'].includes(m.status)).map(m=>({...m,eventTitle:e.title})));}
  async function prepare(ticker,values){requireSession();const v=orderInput(values),[raw,a]=await Promise.all([request('GET','/markets/'+ticker),account()]);const m=raw.market;
    if(!m||m.ticker!==ticker||!['active','open'].includes(m.status)||Date.parse(m.close_time)<=now())throw new Error('模拟市场不可交易');
    if(!m.fractional_trading_enabled&&!Number.isInteger(Number(v.size)))throw new Error('此市场仅支持整数份额');
    if(v.side==='buy'&&a.balance<v.cost+Math.ceil(0.07*Number(v.size)*Number(v.price)*(1-Number(v.price))*100)/100)throw new Error('模拟 USD 余额不足以支付限价与预估费用');
    if(v.side==='sell'){const p=a.positions.find(x=>x.ticker===ticker),net=Number(p?.position_fp??p?.position??0);if((v.outcome==='yes'?net:-net)<Number(v.size))throw new Error('可卖出模拟份额不足');}
    const id=crypto.randomUUID(),body=kalshiOrder(ticker,v,id),order=Object.freeze({...v,ticker,marketName:m.title,body:Object.freeze(body),owner:session.id,generation,preparedAt:now(),environment:'demo'});prepared.add(order);return order;
  }
  async function submit(o){requireSession();if(!prepared.has(o)||o.generation!==generation||o.owner!==session.id||now()-o.preparedAt>20000)throw new Error('订单预览已失效，请重新预览');prepared.delete(o);const result=await request('POST','/portfolio/events/orders',o.body);if(typeof result.order_id!=='string')throw new Error('提交结果不完整，请查询订单后再操作');return result;}
  async function cancel(id,ticker){requireSession();return request('DELETE',`/portfolio/events/orders/${id}?market_ticker=${ticker}`);}
  return {connect,disconnect:()=>{generation++;session=null;},connected:()=>Boolean(session),identity:()=>session?.id,account,markets,prepare,submit,cancel};
}
