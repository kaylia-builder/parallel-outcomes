// Local-only execution of the actual devnet program through Surfpool simulation.
// No keypair, wallet signature, faucet request, or sendTransaction is used.
import assert from 'node:assert/strict';
import fixture from '../tests/fixtures/pm-devnet.json' with {type:'json'};
import { decodeAccount,COLLATERAL } from '../src/pm-model.js';
import { buildTradePlan,compileTrade } from '../src/trade-model.js';
import { createTrading } from '../src/trading.js';
const endpoint=process.env.PARALLEL_SURFPOOL_RPC||'http://127.0.0.1:8897';
const url=new URL(endpoint);if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw new Error('This test must target an isolated local Surfpool only');
const OWNER='8KehwpcMTgWBctwnbkTGBymQQNiFLHErinZ4HGBR9P9z'; // public prefunded address printed by local Surfpool; no key is accessed
async function rpc(method,params){if(method==='simulateTransaction'&&!params[1])params=[params[0],{encoding:'base64',sigVerify:false,commitment:'confirmed'}];const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(45000)});const b=await r.json();if(b.error)throw new Error(method+': '+JSON.stringify(b.error));return b.result;}
const keys=[fixture.group.pubkey,...fixture.markets.map(x=>x.pubkey)];
const result=await rpc('getMultipleAccounts',[keys,{encoding:'base64',commitment:'confirmed'}]);
const group=decodeAccount({pubkey:keys[0],account:result.value[0]},'GroupMarket');
const markets=group.legs.slice(0,group.legCount).map(p=>decodeAccount({pubkey:p,account:result.value[keys.indexOf(p)]},'Market'));
await rpc('surfnet_setAccount',[OWNER,{lamports:1000000000,owner:'11111111111111111111111111111111'}]);
await rpc('surfnet_setTokenAccount',[OWNER,COLLATERAL,{amount:1000000000,state:'initialized'}]);
let saved=null;
const app=createTrading({rpc,getWallet:()=>({address:OWNER,connected:false}),sign:()=>{throw new Error('This integration test must never sign');},loadFresh:async()=>({markets,slot:result.context.slot}),storage:{get:async()=>saved,set:async x=>saved=x}});
await app.init();
const buy=await app.prepare({group,values:['1','1','']});
assert.equal(buy.simulation.ok,true);assert.equal(buy.legs.length,2);
console.log(JSON.stringify({test:'two-leg atomic buy simulation',ok:true,units:buy.simulation.units,bytes:buy.byteLength,rentLamports:buy.accountRent.toString(),feeLamports:buy.networkFee.toString()}));
// Seed local YES balances only; this does not mint tokens on real devnet.
for(const m of markets.slice(0,2))await rpc('surfnet_setTokenAccount',[OWNER,m.yesMint,{amount:1000000,state:'initialized'}]);
const sell=await app.prepare({group,values:['0.1','0.1',''],side:'sell'});
assert.equal(sell.simulation.ok,true);console.log(JSON.stringify({test:'two-leg atomic sell simulation',ok:true,units:sell.simulation.units,bytes:sell.byteLength}));
const plan=await buildTradePlan({group,markets,owner:OWNER,values:['1','1','']});
const broken=Uint8Array.from(plan.legs[1].ix.data);new DataView(broken.buffer).setBigUint64(17,1000000000000000000n,true);plan.legs[1].ix={...plan.legs[1].ix,data:broken};
const {value:life}=await rpc('getLatestBlockhash',[{commitment:'confirmed'}]);
const tx=compileTrade(plan,plan.atas,{blockhash:life.blockhash,lastValidBlockHeight:BigInt(life.lastValidBlockHeight)});
const failed=await rpc('simulateTransaction',[tx.wireBase64,{encoding:'base64',sigVerify:false,commitment:'confirmed'}]);
assert.ok(failed.value.err,'An impossible minOutput must fail the whole transaction');
assert.deepEqual(failed.value.err,{InstructionError:[plan.atas.length+2,{Custom:6007}]});
console.log(JSON.stringify({test:'second-leg slippage failure rejects atomic transaction',ok:true,error:failed.value.err}));
await rpc('surfnet_setTokenAccount',[OWNER,markets[0].noMint,{amount:2000000,state:'initialized'}]);
for(const side of ['buy','sell']){const order=await app.prepare({group,values:[side==='buy'?'1':'0.1','',''],side,tokenSide:'no'});assert.equal(order.simulation.ok,true);console.log(JSON.stringify({test:'NO '+side+' simulation',ok:true,units:order.simulation.units,bytes:order.byteLength}));}
assert.equal(saved,null);console.log('No wallet signature, real-devnet broadcast, or user faucet request was made.');
