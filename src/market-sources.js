import {normalizeKalshiEvent} from './market-model.js';
export const SOURCES={pm:{name:'pm-AMM',network:'Solana Devnet',asset:'mUSDC',capability:'可交易'},kalshi:{name:'Kalshi',network:'Kalshi',asset:'USD',capability:'只读'},polymarket:{name:'Polymarket',network:'Polymarket',asset:'USD 报价',capability:'钱包交易'}};
const probability=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=1?Number(v):null;
const arr=s=>{try{return Array.isArray(s)?s:JSON.parse(s);}catch{return null;}};
const text=s=>typeof s==='string'?s.slice(0,20000):'';
export function normalizePolymarketEvent(raw,fetchedAt=new Date().toISOString()){
  if(!raw||!/^\d{1,20}$/.test(String(raw.id))||typeof raw.title!=='string'||!Array.isArray(raw.markets)||raw.markets.length<2||raw.markets.length>32||!/^[a-zA-Z0-9-]{1,250}$/.test(raw.slug||''))return null;
  const outcomes=raw.markets.map(m=>{
    const names=arr(m.outcomes),prices=arr(m.outcomePrices);if(!/^\d{1,20}$/.test(String(m.id))||!Array.isArray(names)||names.length!==2||!Array.isArray(prices)||prices.length!==2)return null;
    const yes=names.findIndex(x=>String(x).toLowerCase()==='yes');if(yes!==0||String(names[1]).toLowerCase()!=='no')return null;
    const price=probability(prices[0]);if(price===null)return null;
    const bid=probability(m.bestBid),ask=probability(m.bestAsk);
    return {id:String(m.id),title:text(m.groupItemTitle||m.question),price,bid,ask:ask!==null&&ask>0&&(bid===null||bid<=ask)?ask:null,rules:text(m.description),closeTime:m.endDate||raw.endDate||null,open:m.active===true&&m.closed===false&&m.acceptingOrders===true,sourceUpdatedAt:m.updatedAt||null};
  });
  // Keep the entire settlement space. Never silently discard missing/closed outcomes.
  if(outcomes.some(x=>!x)||new Set(outcomes.map(x=>x.id)).size!==outcomes.length)return null;
  return {id:String(raw.id),title:text(raw.title),source:'polymarket',sourceUrl:`https://polymarket.com/event/${raw.slug}`,exclusive:raw.negRisk===true&&raw.negRiskAugmented!==true,exhaustive:false,fetchedAt,outcomes,open:raw.active===true&&raw.closed===false&&outcomes.every(x=>x.open)};
}
export function sourceRequest(source,id=null){
  if(source==='kalshi'){
    if(id!==null&&!/^KXFEDDECISION-[A-Z0-9-]{1,70}$/.test(id))throw new Error('无效事件 ID');
    return id?`https://external-api.kalshi.com/trade-api/v2/events/${id}?with_nested_markets=true`:'https://external-api.kalshi.com/trade-api/v2/events?series_ticker=KXFEDDECISION&status=open&with_nested_markets=true&limit=30';
  }
  if(source==='polymarket'){
    if(id!==null&&!/^\d{1,20}$/.test(id))throw new Error('无效事件 ID');
    return id?`https://gamma-api.polymarket.com/events/${id}`:'https://gamma-api.polymarket.com/events?active=true&closed=false&limit=30&order=volume24hr&ascending=false';
  }throw new Error('不支持的市场来源');
}
export function normalizeSource(source,raw,id=null,now=Date.now()){
  const fetchedAt=new Date(now).toISOString();let events;
  if(source==='polymarket'){
    if(!id&&!Array.isArray(raw))throw new Error('Polymarket 数据格式无效');
    events=(id?[raw]:raw).map(e=>normalizePolymarketEvent(e,fetchedAt)).filter(Boolean);
  }else if(source==='kalshi'){
    if(!id&&!Array.isArray(raw?.events))throw new Error('Kalshi 数据格式无效');
    events=(id?[{...raw.event,markets:raw.event?.markets?.length?raw.event.markets:raw.markets}]:raw.events).map(e=>normalizeKalshiEvent(e,fetchedAt)).filter(Boolean).map(e=>({...e,id:e.ticker,source:'kalshi',open:true,outcomes:e.outcomes.map(o=>({...o,open:true}))}));
  }else throw new Error('不支持的来源');
  if(id){if(events.length!==1||events[0].id!==id)throw new Error('该事件已结束或暂不支持完整分析');return {events,fetchedAt};}
  return {events:events.filter(e=>e.open&&e.outcomes.every(o=>Number.isFinite(Date.parse(o.closeTime))&&Date.parse(o.closeTime)>now)),fetchedAt};
}
export function referenceScenario(event,values){
  if(!event.exclusive)throw new Error('各结果未确认互斥，不能合并为单一结局');
  if(values.length!==event.outcomes.length)throw new Error('结果数量已变化，请重新填写');
  const legs=event.outcomes.map((o,i)=>{
    const v=String(values[i]||'0');if(!/^\d+(?:\.\d{0,6})?$/.test(v)||Number(v)>10000)throw new Error('金额须为 0–10,000，最多 6 位小数');
    const amount=Number(v);if(amount&&(!o.open||!event.open||!o.ask||Date.parse(o.closeTime)<=Date.now()))throw new Error('部分结果已结束或没有有效卖价');
    return {id:o.id,name:o.title,amount,shares:amount?amount/o.ask:0};
  });const total=legs.reduce((s,x)=>s+x.amount,0);
  const scenarios=legs.map(l=>({name:l.name,payout:l.shares,change:l.shares-total}));if(!event.exhaustive)scenarios.push({name:'以上结果均未胜出',payout:0,change:-total});
  return {total,legs,scenarios};
}
