// Isolated local fork only. No signing, sending, external faucet, or user wallet.
import assert from 'node:assert/strict';
import fixture from '../tests/fixtures/pm-devnet.json' with {type:'json'};
import {decodeAccount} from '../src/pm-model.js';
import {createTrading} from '../src/trading.js';
import {associatedToken} from '../src/trade-model.js';
const endpoint=process.env.PARALLEL_SURFPOOL_RPC||'http://127.0.0.1:8897';
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname))throw Error('Local isolated Surfpool only');
const owner='8KehwpcMTgWBctwnbkTGBymQQNiFLHErinZ4HGBR9P9z';
async function rpc(method,params){if(method==='simulateTransaction'&&!params[1])params=[params[0],{encoding:'base64',sigVerify:false,commitment:'confirmed'}];const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});const b=await r.json();if(b.error)throw Error(method+': '+JSON.stringify(b.error));return b.result;}
const keys=[fixture.group.pubkey,...fixture.markets.map(x=>x.pubkey)],original=await rpc('getMultipleAccounts',[keys,{encoding:'base64'}]);
const clock=await rpc('getAccountInfo',['SysvarC1ock11111111111111111111111111111111',{encoding:'base64'}]),originalTime=Number(Buffer.from(clock.value.data[0],'base64').readBigInt64LE(32));
const groupData=Buffer.from(original.value[0].data[0],'base64'),modified=Buffer.from(groupData);
// SDK 0.2.0 GroupMarket: resolved at byte 1089, winning_leg at 1090.
modified[1089]=1;modified[1090]=0;modified.writeBigInt64LE(BigInt(originalTime-1),56);
try{
  await rpc('surfnet_setAccount',[keys[0],{data:modified.toString('hex')}]);
  const group=decodeAccount({pubkey:keys[0],account:{...original.value[0],data:[modified.toString('base64'),'base64']}},'GroupMarket');
  const markets=[];
  for(const p of group.legs.slice(0,group.legCount)){const account=original.value[keys.indexOf(p)],bytes=Buffer.from(account.data[0],'base64');bytes.writeBigInt64LE(BigInt(originalTime-1),184);await rpc('surfnet_setAccount',[p,{data:bytes.toString('hex')}]);markets.push(decodeAccount({pubkey:p,account:{...account,data:[bytes.toString('base64'),'base64']}},'Market'));}
  await rpc('surfnet_setAccount',[owner,{lamports:1000000000,owner:'11111111111111111111111111111111'}]);
  await rpc('surfnet_setTokenAccount',[owner,markets[0].yesMint,{amount:1000000,state:'initialized'}]);
  await rpc('surfnet_setTokenAccount',[owner,markets[0].noMint,{amount:2000000,state:'initialized'}]);
  let persisted=null;
  const app=createTrading({rpc,getWallet:()=>({address:owner,connected:false}),sign:()=>{throw Error('Signing forbidden');},now:()=>(group.endTs.toNumber()+2)*1000,loadFresh:async()=>({group,markets,slot:original.context.slot}),storage:{get:async()=>persisted,set:async x=>{persisted=x;}}});
  await app.init();const order=await app.prepare({group,side:'claim',values:[true,false,false]});
  assert.equal(order.legs[0].out,1000000);assert.equal(order.legs[0].burnYes,'1000000');assert.equal(order.legs[0].burnNo,'2000000');
  const addresses=[await associatedToken(owner,markets[0].yesMint),await associatedToken(owner,markets[0].noMint),order.userCollateral];
  const before=await rpc('getMultipleAccounts',[addresses,{encoding:'base64'}]);const collateralBefore=Buffer.from(before.value[2].data[0],'base64').readBigUInt64LE(64);
  const simulated=await rpc('simulateTransaction',[order.wireBase64,{encoding:'base64',sigVerify:false,accounts:{encoding:'base64',addresses}}]);
  assert.equal(simulated.value.err,null);
  for(const account of simulated.value.accounts.slice(0,2)){assert.equal(account.owner,'11111111111111111111111111111111');assert.equal(account.data[0],'');assert.equal(account.lamports,0);}
  assert.equal(Buffer.from(simulated.value.accounts[2].data[0],'base64').readBigUInt64LE(64)-collateralBefore,1000000n);
  assert.equal(persisted,null);
  console.log(JSON.stringify({test:'official resolve_group_leg + claim_winnings simulation',ok:true,units:order.simulation.units,bytes:order.byteLength,payoutMicro:order.legs[0].out,bothTokenBalancesAfterSimulation:0,noSignatureOrBroadcast:true}));
}finally{await rpc('surfnet_setAccount',[keys[0],{data:groupData.toString('hex')}]);for(let i=1;i<keys.length;i++)await rpc('surfnet_setAccount',[keys[i],{data:Buffer.from(original.value[i].data[0],'base64').toString('hex')}]);}
