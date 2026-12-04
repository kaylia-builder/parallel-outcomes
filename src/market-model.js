const COLORS=['#137c73','#648cca','#d7a24b','#a680a8','#d66f59','#718953'];
const validTicker=value=>typeof value==='string'&&/^[A-Z0-9-]{1,100}$/.test(value);
const num=value=>value===null||value===undefined||value===''?null:Number(value);
export function normalizeKalshiEvent(raw, fetchedAt=new Date().toISOString()) {
  if(!raw||!validTicker(raw.event_ticker)||typeof raw.title!=='string'||!Array.isArray(raw.markets)||raw.markets.length<2||raw.markets.length>30)return null;
  const outcomes=raw.markets.map((m,i)=>{
    const bid=num(m.yes_bid_dollars),ask=num(m.yes_ask_dollars),last=num(m.last_price_dollars);
    if(!validTicker(m.ticker)||!['active','open'].includes(m.status)||bid===null||ask===null||!Number.isFinite(bid)||!Number.isFinite(ask)||bid<0||ask<=0||ask>1||bid>ask)return null;
    return {id:m.ticker,title:String(m.yes_sub_title||m.title),subtitle:m.ticker,price:(bid+ask)/2,bid,ask,last:Number.isFinite(last)?last:null,change:null,color:COLORS[i%COLORS.length],rules:String(m.rules_primary||''),rulesSecondary:String(m.rules_secondary||''),sourceUpdatedAt:m.updated_time||null,closeTime:m.close_time||null};
  });
  // Never silently drop a result: that would change the event's settlement space.
  if(outcomes.some(o=>!o))return null;
  const suffixes=outcomes.map(o=>o.id.split('-').at(-1));
  const exhaustive=raw.series_ticker==='KXFEDDECISION'&&outcomes.length===5&&['C26','C25','H0','H25','H26'].every(s=>suffixes.includes(s));
  return {id:`kalshi-${raw.event_ticker}`,ticker:raw.event_ticker,series:raw.series_ticker,mode:'live',category:raw.category==='Economics'?'宏观':'实时',icon:'◈',title:raw.title,shortTitle:raw.title,description:raw.sub_title||'Kalshi 公开市场数据，仅供读取。',closes:outcomes[0].closeTime?new Date(outcomes[0].closeTime).toLocaleString('zh-CN',{hour12:false}):'以原始规则为准',exclusive:raw.mutually_exclusive===true,exhaustive,source:'Kalshi',sourceUrl:`https://kalshi.com/markets/${String(raw.series_ticker||'').toLowerCase()}/${raw.event_ticker.toLowerCase()}`,apiUrl:`https://external-api.kalshi.com/trade-api/v2/events/${raw.event_ticker}`,sourceUpdatedAt:raw.last_updated_ts||null,fetchedAt,outcomes};
}
export function normalizeCandles(raw) {
  if(!Array.isArray(raw?.candlesticks))throw new Error('历史数据格式无效');
  return raw.candlesticks.map(c=>{
    const p=num(c.price?.close_dollars),t=num(c.end_period_ts);
    return Number.isFinite(p)&&p>=0&&p<=1&&Number.isFinite(t)&&t>0?{time:t,price:p}:null;
  }).filter(Boolean).sort((a,b)=>a.time-b.time);
}
