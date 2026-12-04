import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { normalizeKalshiEvent, normalizeCandles } from './market-model.js';
export { normalizeKalshiEvent } from './market-model.js';
const BASE='https://external-api.kalshi.com/trade-api/v2';
async function request(path) {
  if(Capacitor.isNativePlatform()) {
    const r=await CapacitorHttp.get({url:BASE+path,connectTimeout:12000,readTimeout:15000,responseType:'json'});
    if(r.status<200||r.status>=300)throw new Error(`Kalshi HTTP ${r.status}`);
    return typeof r.data==='string'?JSON.parse(r.data):r.data;
  }
  const r=await fetch('/api/kalshi'+path,{signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error(`Kalshi HTTP ${r.status}`);
  return r.json();
}
export async function fetchRealEvents() {
  const raw=await request('/events?series_ticker=KXFEDDECISION&status=open&with_nested_markets=true&limit=30');
  if(!Array.isArray(raw.events))throw new Error('事件接口结构无效');
  const now=new Date().toISOString();
  const events=raw.events.map(e=>normalizeKalshiEvent(e,now)).filter(Boolean).filter(e=>Date.parse(e.outcomes[0].closeTime)>Date.now());
  if(!events.length)throw new Error('接口没有返回具有完整报价的开放多结果事件');
  return events.sort((a,b)=>Date.parse(a.outcomes[0].closeTime)-Date.parse(b.outcomes[0].closeTime)).slice(0,9);
}
export async function fetchRealHistory(event,range) {
  const end=Math.floor(Date.now()/1000),seconds=range==='1H'?3600:range==='7D'?604800:86400,interval=range==='1H'?1:60;
  return Promise.allSettled(event.outcomes.map(async o=>({id:o.id,points:normalizeCandles(await request(`/series/${encodeURIComponent(event.series)}/markets/${encodeURIComponent(o.id)}/candlesticks?start_ts=${end-seconds}&end_ts=${end}&period_interval=${interval}`))})));
}
