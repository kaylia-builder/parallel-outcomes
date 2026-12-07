import { address } from '@solana/kit';
import bs58 from 'bs58';
import layouts from './vendor/pm-layouts.json' with { type: 'json' };
import { marketState, quoteSwap } from './vendor/pm-helpers.ts';

export const PROGRAM='GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
export const COLLATERAL='3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
export const EMPTY='11111111111111111111111111111111';
export const GROUP_FILTER={memcmp:{offset:0,bytes:'QHhp8ly2A3E=',encoding:'base64'}};
const camel=s=>s.replace(/_([a-z])/g,(_,c)=>c.toUpperCase());
const size=t=>typeof t==='object'?size(t.array[0])*t.array[1]:({pubkey:32,u8:1,bool:1,u16:2,u32:4,u64:8,i64:8,u128:16})[t];
export function decodeAccount(item,type){
  address(item?.pubkey);
  if(item.account?.owner!==PROGRAM||item.account.executable!==false)throw new Error('账户不属于 pm-AMM 数据程序');
  const layout=layouts.find(x=>x.name===type);if(!layout)throw new Error('未知账户类型');
  const data=item.account.data;
  if(!Array.isArray(data)||data[1]!=='base64'||typeof data[0]!=='string'||data[0].length>5000)throw new Error('账户编码无效');
  const bytes=Uint8Array.from(atob(data[0]),c=>c.charCodeAt(0));
  const encodedSize=8+layout.fields.reduce((n,f)=>n+size(f.type),0);
  // The deployed Market allocation is 443 bytes; SDK 0.2.0 fields occupy 429.
  // Accept its zero-filled allocation tail, never an unknown extended layout.
  const allocatedSize=type==='Market'?443:encodedSize;
  if(bytes.length!==allocatedSize||bytes.slice(encodedSize).some(v=>v!==0)||!layout.discriminator.every((v,i)=>bytes[i]===v))throw new Error('账户长度或 discriminator 不匹配');
  let offset=8;
  function read(t){
    if(typeof t==='object')return Array.from({length:t.array[1]},()=>read(t.array[0]));
    const n=size(t),b=bytes.slice(offset,offset+n);offset+=n;
    if(t==='pubkey')return address(bs58.encode(b));
    if(t==='bool'){if(b[0]>1)throw new Error('账户布尔值无效');return b[0]===1;}
    let v=0n;for(let i=n-1;i>=0;i--)v=(v<<8n)|BigInt(b[i]);
    if(t==='i64'&&(v&(1n<<63n)))v-=1n<<64n;
    return n<=4?Number(v):v;
  }
  const out={address:item.pubkey};for(const f of layout.fields)out[camel(f.name)]=read(f.type);
  out.name=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(out.name)).replace(/\0+$/,'');
  if(!out.name||/[\u0000-\u001f]/.test(out.name))throw new Error('市场名称无效');
  for(const key of ['startTs','endTs','lastAccrualTs'])if(key in out){const v=out[key];if(v<0n||v>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('账户时间无效');out[key]={toNumber:()=>Number(v),toString:()=>v.toString()};}
  return out;
}
export function isOpenGroup(g,now){
  return !g.resolved&&g.endTs.toNumber()>now&&g.legCount>=2&&g.legCount<=32&&g.legs.slice(0,g.legCount).every(x=>x!==EMPTY)&&new Set(g.legs.slice(0,g.legCount)).size===g.legCount;
}
export function validateGroupMarkets(g,markets,now,{allowClosed=false}={}){
  const complete=g.legCount>=2&&g.legCount<=32&&new Set(g.legs.slice(0,g.legCount)).size===g.legCount&&g.legs.slice(0,g.legCount).every(x=>x!==EMPTY);
  if(!(allowClosed?complete:isOpenGroup(g,now))||markets.length!==g.legCount)throw new Error('结果组已结束或尚未完整建立');
  markets.forEach((m,i)=>{
    if(!m||m.address!==g.legs[i]||m.group!==g.address||m.authority!==g.authority||m.collateralMint!==COLLATERAL||m.endTs.toNumber()!==g.endTs.toNumber()||(!allowClosed&&(m.resolved||m.winningSide!==0)))throw new Error('结果账户的分组、抵押币或状态不一致，停止试算');
    if(allowClosed)return;
    const s=marketState(m,now);
    if(!Number.isFinite(s.price)||s.price<0||s.price>1||!Number.isFinite(s.lEff)||s.lEff<=0||s.x<0||s.y<0)throw new Error('结果池没有有效流动性');
  });
  return markets;
}
export function parseBudget(text){
  if(text===''||text===undefined)return 0;
  if(!/^\d+(?:\.\d{0,6})?$/.test(String(text)))throw new Error('金额须为非负数，最多 6 位小数');
  const raw=Math.round(Number(text)*1e6);if(!Number.isSafeInteger(raw)||raw>1e10)throw new Error('每个结果最多试算 10,000 mUSDC');return raw;
}
export function quoteGroup(g,markets,budgets,now){
  validateGroupMarkets(g,markets,now);
  if(budgets.length!==markets.length)throw new Error('输入结果数量不匹配');
  const legs=markets.map((m,i)=>{
    const input=parseBudget(budgets[i]),s=marketState(m,now);
    const q=input?quoteSwap(m,'usdcToYes',input,now):{out:0,fee:0};
    if(input&&(!Number.isSafeInteger(q.out)||q.out<=0||q.out>Number.MAX_SAFE_INTEGER))throw new Error(`${m.name} 的金额过小或模型输出无效`);
    return {market:m.address,marketId:m.marketId.toString(),name:m.name,mint:m.yesMint,price:s.price,input:input/1e6,output:q.out/1e6,fee:q.fee/1e6,average:q.out?input/q.out:null};
  });
  const total=legs.reduce((n,l)=>n+l.input,0),fee=legs.reduce((n,l)=>n+l.fee,0);
  return {legs,total,fee,priceSum:legs.reduce((n,l)=>n+l.price,0),scenarios:legs.map(l=>({name:l.name,payout:l.output,pnl:l.output-total})),cluster:'devnet',collateral:COLLATERAL,program:PROGRAM,group:g.address,asOf:now,execution:false};
}
