import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { address } from '@solana/kit';
import { PROGRAM, GROUP_FILTER, decodeAccount, isOpenGroup, validateGroupMarkets } from './pm-model.js';
import { normalizeRpc } from './rpc-policy.js';
const RPC='https://api.devnet.solana.com';
export async function devnetRpc(method,params){
  const payload=normalizeRpc({method,params});let body;
  if(Capacitor.isNativePlatform()){
    const r=await CapacitorHttp.post({url:RPC,headers:{'Content-Type':'application/json'},data:payload,connectTimeout:12000,readTimeout:20000,responseType:'json'});
    if(r.status!==200)throw new Error(`Devnet RPC HTTP ${r.status}`);body=typeof r.data==='string'?JSON.parse(r.data):r.data;
  }else{
    // Public Solana RPC supports browser CORS; cloud datacenter egress may be blocked.
    // Keep the same validated Devnet-only request on both web and native clients.
    const r=await fetch(RPC,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(22000)});
    if(!r.ok)throw new Error(`Devnet RPC HTTP ${r.status}`);body=await r.json();
  }
  if(body.error)throw new Error(body.error.message||'Devnet RPC 查询失败');
  if(!Object.hasOwn(body,'result'))throw new Error('Devnet RPC 缺少结果');return body.result;
}
export async function pmRpc(method,params){
  const result=await devnetRpc(method,params);
  if(!Number.isSafeInteger(result?.context?.slot)||result.context.slot<0||!Array.isArray(result.value))throw new Error('Devnet RPC 返回结构无效');return result;
}
export async function loadGroups({includeClosed=false}={}){
  const raw=await pmRpc('getProgramAccounts',[PROGRAM,{encoding:'base64',withContext:true,commitment:'confirmed',filters:[GROUP_FILTER]}]);
  const now=Math.floor(Date.now()/1000);let rejected=0;
  const groups=raw.value.flatMap(item=>{try{const g=decodeAccount(item,'GroupMarket');return (includeClosed||isOpenGroup(g,now))?[g]:[];}catch{rejected++;return [];}});
  return {groups:groups.sort((a,b)=>a.endTs.toNumber()-b.endTs.toNumber()),slot:raw.context.slot,rejected};
}
export async function loadMarkets(g,{allowClosed=false}={}){
  const keys=g.legs.slice(0,g.legCount).map(x=>address(x));
  const raw=await pmRpc('getMultipleAccounts',[keys,{encoding:'base64',commitment:'confirmed'}]);
  if(raw.value.length!==keys.length||raw.value.some(x=>!x))throw new Error('部分结果账户不存在');
  const markets=raw.value.map((account,i)=>decodeAccount({pubkey:keys[i],account},'Market'));
  validateGroupMarkets(g,markets,Math.floor(Date.now()/1000),{allowClosed});return {markets,slot:raw.context.slot,fetchedAt:Date.now()};
}

// Bounded RPC batches, including expired/resolved markets so positions never disappear at expiry.
export async function loadMarketBook(groups,{rpc=pmRpc}={}){
  const keys=[...new Set(groups.flatMap(g=>g.legs.slice(0,g.legCount)).filter(k=>k!=='11111111111111111111111111111111'))],accounts=new Map();
  for(let i=0;i<keys.length;i+=100){const chunk=keys.slice(i,i+100),raw=await rpc('getMultipleAccounts',[chunk]);if(raw.value.length!==chunk.length)throw new Error('持仓市场快照不完整');chunk.forEach((k,j)=>accounts.set(k,raw.value[j]));}
  const book=[],rejected=[];
  for(const group of groups){try{const markets=group.legs.slice(0,group.legCount).map(k=>decodeAccount({pubkey:k,account:accounts.get(k)},'Market'));validateGroupMarkets(group,markets,Math.floor(Date.now()/1000),{allowClosed:true});book.push({group,markets});}catch{rejected.push(group.address);}}
  return {book,rejected};
}
