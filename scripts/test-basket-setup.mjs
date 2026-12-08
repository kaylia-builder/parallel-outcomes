// Public Devnet: read/simulate only. Local fork: account overrides only on loopback.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {decodeAccount,PROGRAM,GROUP_FILTER,COLLATERAL} from '../src/pm-model.js';
import {createTrading} from '../src/trading.js';
import {normalizeRpc} from '../src/rpc-policy.js';
const endpoint=process.env.PARALLEL_SETUP_RPC||'https://api.devnet.solana.com',local=['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname);
if(!local&&endpoint!=='https://api.devnet.solana.com')throw Error('Only Devnet or isolated loopback fork is allowed');
const owner='6hTtcAESiCfEJnqHFXfv7Tc5pMb8WpUKrVCfpihsriSd';
async function rpc(method,params){
 if(['sendTransaction','requestAirdrop'].includes(method))throw Error('This test never broadcasts or funds');
 const payload=normalizeRpc({method,params}),r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(45000)});
 if(!r.ok)throw Error('RPC HTTP '+r.status);const b=await r.json();if(b.error)throw Error(JSON.stringify(b.error));return b.result;
}
const {value:items}=await rpc('getProgramAccounts',[PROGRAM,{filters:[GROUP_FILTER]}]);
const group=items.flatMap(i=>{try{return [decodeAccount(i,'GroupMarket')]}catch{return[]}}).find(g=>g.name==='Best performer in Q4 2026');
assert.ok(group,'Live group must exist');
const loadFresh=async g=>{const keys=g.legs.slice(0,g.legCount),a=await rpc('getMultipleAccounts',[keys]);return {group:g,markets:keys.map((pubkey,i)=>decodeAccount({pubkey,account:a.value[i]},'Market')),slot:a.context.slot}};
let storage=null;
const app=createTrading({rpc,getWallet:()=>({address:owner,connected:false}),sign:()=>{throw Error('Never sign')},loadFresh,storage:{get:async()=>storage,set:async v=>{storage=v}}});
await app.init();
const order=await app.prepare({group,values:['1','2','']});
assert.ok(['buy','setup'].includes(order.side));if(local)assert.equal(order.side,'buy');assert.equal(order.simulation.ok,true);
if(order.side==='buy'){assert.equal(order.legs.length,2);assert.equal(order.missingAccounts,0);}
else{assert.equal(order.totalInput,0);assert.equal(order.legs.length,0);assert.equal(order.setupAccounts.length,4);}
assert.equal(storage,null);
const report={environment:local?'isolated-devnet-fork-after-account-setup':order.side==='buy'?'public-devnet-prepared-basket':'public-devnet-account-setup',group:group.address,slot:order.sourceSlot,side:order.side,legs:order.legs.length,accountCount:order.missingAccounts,bytes:order.byteLength,CU:order.simulation.units,rentLamports:order.accountRent.toString(),feeLamports:order.networkFee.toString(),broadcast:false};
await writeFile(`verification/basket-${local?'prepared-fork':order.side==='buy'?'prepared-live':'setup-live'}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
