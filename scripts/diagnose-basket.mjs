// Read-only Devnet diagnostics: never signs, sends, funds, or modifies an account.
import {writeFile,mkdir} from 'node:fs/promises';
import {decodeAccount,PROGRAM,GROUP_FILTER} from '../src/pm-model.js';
import {buildTradePlan,compileTrade} from '../src/trade-model.js';
import {normalizeRpc} from '../src/rpc-policy.js';
const OWNER='6hTtcAESiCfEJnqHFXfv7Tc5pMb8WpUKrVCfpihsriSd';
const allowed=new Set(['getProgramAccounts','getMultipleAccounts','getLatestBlockhash','simulateTransaction']);
async function rpc(method,params){
 if(!allowed.has(method))throw Error('Read/simulation only');
 const payload=normalizeRpc({method,params});
 const r=await fetch('https://api.devnet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('RPC HTTP '+r.status);const b=await r.json();if(b.error)throw Error(JSON.stringify(b.error));return b.result;
}
const catalog=await rpc('getProgramAccounts',[PROGRAM,{filters:[GROUP_FILTER]}]);
const groups=catalog.value.flatMap(a=>{try{return [decodeAccount(a,'GroupMarket')]}catch{return []}});
const group=groups.find(g=>g.name==='Best performer in Q4 2026');if(!group)throw Error('Target group unavailable');
const keys=group.legs.slice(0,group.legCount);const accounts=await rpc('getMultipleAccounts',[keys]);
const markets=keys.map((pubkey,i)=>decodeAccount({pubkey,account:accounts.value[i]},'Market'));
const results=[];
for(const [name,values,reverse] of [['BTC only',['1','','']],['ETH only',['','2','']],['BTC + ETH',['1','2','']],['ETH + BTC reversed',['1','2',''],true],['BTC + ETH small',['0.1','0.1','']]]){
 const plan=await buildTradePlan({group,markets,owner:OWNER,values});
 if(reverse)plan.legs.reverse();
 const atas=await rpc('getMultipleAccounts',[plan.atas.map(a=>a.address)]);const missing=plan.atas.filter((a,i)=>!atas.value[i]);
 const {value:life}=await rpc('getLatestBlockhash',[]);
 const tx=compileTrade(plan,missing,{blockhash:life.blockhash,lastValidBlockHeight:BigInt(life.lastValidBlockHeight)});
 const simulation=await rpc('simulateTransaction',[tx.wireBase64]);
 const result={name,values,slot:simulation.context.slot,bytes:tx.byteLength,missingAtas:missing.length,legs:plan.legs.map(l=>({name:l.name,amount:l.amount,minOut:l.minOut})),...simulation.value};results.push(result);
 console.log(JSON.stringify({...result,logs:result.logs?.slice(-14)}));
}
await mkdir('verification',{recursive:true});await writeFile('verification/basket-devnet-diagnostic.json',JSON.stringify({at:new Date().toISOString(),group:group.address,owner:OWNER,results},null,2));
