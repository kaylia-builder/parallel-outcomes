import {kalshiRequest} from './src/broker-policy.js';
import {sourceRequest,normalizeSource} from './src/market-sources.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { normalizeRpc } from './src/rpc-policy.js';
const root = resolve(import.meta.dirname, 'dist');
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml' };
const port = Number(process.env.PORT || 5173);
createServer(async (req, res) => {
  try {
    const incoming = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(incoming.pathname);
    if(pathname==='/api/pm-rpc') {
      if(req.method!=='POST'){res.writeHead(405).end();return;}
      let body='';for await(const chunk of req){body+=chunk;if(body.length>12000){res.writeHead(413).end();return;}}
      let input;try{input=JSON.parse(body);}catch{res.writeHead(400).end();return;}
      let payload;try{payload=normalizeRpc(input);}catch{res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:'Unsupported Devnet trading request'}));return;}
      const upstream=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
      res.writeHead(upstream.status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(await upstream.text());return;
    }
    if(pathname==='/api/broker/kalshi'){
      if(req.method!=='POST'){res.writeHead(405).end();return;}
      if(req.headers.origin!=='http://'+req.headers.host){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>12000){res.writeHead(413).end();return;}}
      let options;try{options=kalshiRequest(JSON.parse(raw));}catch(e){res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:e.message}));return;}
      const {url:target,...init}=options,r=await fetch(target,{...init,signal:AbortSignal.timeout(20000)}),body=await r.text();
      res.writeHead(r.status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(body);return;
    }
    if(pathname.startsWith('/api/markets/')) {
      if(req.method!=='GET'){res.writeHead(405).end();return;}
      const match=pathname.match(/^\/api\/markets\/(kalshi|polymarket)(?:\/([A-Za-z0-9-]+))?$/);let target;
      try{if(!match)throw new Error('source');target=sourceRequest(match[1],match[2]||null);}catch{res.writeHead(400).end();return;}
      const r=await fetch(target,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error('Market source unavailable');
      const result=JSON.stringify(normalizeSource(match[1],await r.json(),match[2]||null));
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(result);return;
    }
    if(pathname.startsWith('/api/kalshi/')) {
      let target;
      if(pathname==='/api/kalshi/events') {
        target='https://external-api.kalshi.com/trade-api/v2/events?series_ticker=KXFEDDECISION&status=open&with_nested_markets=true&limit=30';
      } else {
        const match=pathname.match(/^\/api\/kalshi\/series\/(KXFEDDECISION)\/markets\/(KXFEDDECISION-[A-Z0-9-]{1,70})\/candlesticks$/);
        const start=Number(incoming.searchParams.get('start_ts')),end=Number(incoming.searchParams.get('end_ts')),interval=Number(incoming.searchParams.get('period_interval'));
        if(!match||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<=0||end<=start||end-start>604801||![1,60].includes(interval)) {res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:'Unsupported market request'}));return;}
        target=`https://external-api.kalshi.com/trade-api/v2/series/${match[1]}/markets/${match[2]}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=${interval}`;
      }
      const upstream=await fetch(target,{signal:AbortSignal.timeout(15000)});
      res.writeHead(upstream.status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(await upstream.text());return;
    }
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(await readFile(file));
  } catch(error) {if(res.headersSent){res.end();return;}if(req.url.startsWith('/api/'))res.writeHead(502,{'Content-Type':'application/json'}).end(JSON.stringify({error:'Upstream market data unavailable'}));else res.writeHead(404).end('Not found');}
}).listen(port, '127.0.0.1', () => console.log(`Local: http://localhost:${port}`));
