import {kalshiRequest} from './src/broker-policy.js';
import {sourceRequest,normalizeSource} from './src/market-sources.js';
import assets from 'parallel:assets';
import { normalizeRpc } from './src/rpc-policy.js';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export default {
  async fetch(request){
    const url=new URL(request.url);
    try{
      if(url.pathname==='/api/pm-rpc'){
        if(request.method!=='POST')return json({error:'POST required'},405);
        const origin=request.headers.get('Origin');if(origin&&origin!==url.origin)return json({error:'Origin mismatch'},403);
        if(Number(request.headers.get('Content-Length'))>12000)return json({error:'Request too large'},413);
        const text=await request.text();if(text.length>12000)return json({error:'Request too large'},413);
        let payload;try{payload=normalizeRpc(JSON.parse(text));}catch{return json({error:'Unsupported Devnet trading request'},400);}
        const response=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
        return new Response(await response.text(),{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
      }
      if(url.pathname==='/api/broker/kalshi'){
        if(request.method!=='POST')return json({error:'POST required'},405);
        if(request.headers.get('Origin')!==url.origin)return json({error:'Origin mismatch'},403);
        const raw=await request.text();if(raw.length>12000)return json({error:'Request too large'},413);
        let options;try{options=kalshiRequest(JSON.parse(raw));}catch(e){return json({error:e.message},400);}
        const {url:target,...init}=options,r=await fetch(target,{...init,signal:AbortSignal.timeout(20000)});
        return new Response(await r.text(),{status:r.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
      }
      if(url.pathname.startsWith('/api/markets/')){
        if(request.method!=='GET')return json({error:'GET required'},405);
        const match=url.pathname.match(/^\/api\/markets\/(kalshi|polymarket)(?:\/([A-Za-z0-9-]+))?$/);if(!match)return json({error:'Unsupported source'},400);
        let target;try{target=sourceRequest(match[1],match[2]||null);}catch{return json({error:'Unsupported event'},400);}
        const r=await fetch(target,{signal:AbortSignal.timeout(20000)});if(!r.ok)return json({error:'Market source unavailable'},502);
        return json(normalizeSource(match[1],await r.json(),match[2]||null));
      }
      if(url.pathname.startsWith('/api/kalshi/')){
        let target;if(url.pathname==='/api/kalshi/events')target='https://external-api.kalshi.com/trade-api/v2/events?series_ticker=KXFEDDECISION&status=open&with_nested_markets=true&limit=30';
        else{
          const match=url.pathname.match(/^\/api\/kalshi\/series\/(KXFEDDECISION)\/markets\/(KXFEDDECISION-[A-Z0-9-]{1,70})\/candlesticks$/);
          const start=Number(url.searchParams.get('start_ts')),end=Number(url.searchParams.get('end_ts')),interval=Number(url.searchParams.get('period_interval'));
          if(!match||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<=0||end<=start||end-start>604801||![1,60].includes(interval))return json({error:'Unsupported market request'},400);
          target=`https://external-api.kalshi.com/trade-api/v2/series/${match[1]}/markets/${match[2]}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=${interval}`;
        }
        const response=await fetch(target,{signal:AbortSignal.timeout(15000)});return new Response(await response.text(),{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
      }
      if(!['GET','HEAD'].includes(request.method))return json({error:'Method not allowed'},405);
      const asset=assets[decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname)];if(!asset)return new Response('Not found',{status:404});
      const body=asset.binary?Uint8Array.from(atob(asset.body),c=>c.charCodeAt(0)):asset.body;
      return new Response(request.method==='HEAD'?null:body,{headers:{'Content-Type':asset.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'}});
    }catch{return json({error:'Devnet upstream unavailable; no successful order is implied'},502);}
  }
};
