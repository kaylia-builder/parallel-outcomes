import test from 'node:test';
import assert from 'node:assert/strict';
import bs58 from 'bs58';
import fixture from './fixtures/pm-devnet.json' with {type:'json'};
import {decodeAccount,COLLATERAL} from '../src/pm-model.js';
import {buildTradePlan,buildClaimPlan,compileTrade,validateTradeWire} from '../src/trade-model.js';
import {createTrading,classifyStatus} from '../src/trading.js';
import {readJournal} from '../src/trade-journal.js';
import {portfolioScenarios,claimable,actualTokenChanges} from '../src/portfolio-model.js';
import {routeFromHash} from '../src/navigation.js';
const now=Math.floor(Date.parse(fixture.fetchedAt)/1000);
function data(){const group=decodeAccount(fixture.group,'GroupMarket');return {group,markets:group.legs.slice(0,group.legCount).map(p=>decodeAccount(fixture.markets.find(m=>m.pubkey===p),'Market'))};}
function resolved(winningLeg=0){const d=data();d.group={...d.group,resolved:true,winningLeg,endTs:{toNumber:()=>now-1}};d.markets=d.markets.map(m=>({...m,endTs:d.group.endTs}));return d;}
const life={blockhash:'11111111111111111111111111111111',lastValidBlockHeight:100n};
const sig=n=>bs58.encode(new Uint8Array(64).fill(n));
const row=n=>({signature:sig(n),cluster:'devnet',owner:data().group.authority,state:'pending',lastValidBlockHeight:'100',legs:[],groupName:'test'});
test('processed errors remain pending; only confirmed or finalized errors unblock retry',()=>{
  const err={InstructionError:[1,{Custom:6007}]};
  for(const height of [90,110])assert.equal(classifyStatus({value:[{err,confirmationStatus:'processed'}]},height,100).state,'pending');
  for(const confirmationStatus of ['confirmed','finalized'])assert.equal(classifyStatus({value:[{err,confirmationStatus}]},90,100).state,'failed');
});
test('a stale tab checks against latest stored journal without deleting another pending signature',async()=>{
  let stored=JSON.stringify([row(1)]),calls=[];
  const app=createTrading({getWallet:()=>({}),storage:{get:async()=>stored,set:async value=>{stored=value;}},rpc:async method=>{calls.push(method);return method==='getBlockHeight'?90:method==='getSignatureStatuses'?{value:[{err:null,confirmationStatus:'confirmed'}]}:null;}});
  await app.init();stored=JSON.stringify([row(1),row(2)]);await app.check(sig(1));
  assert.deepEqual(JSON.parse(stored).map(x=>x.signature),[sig(1),sig(2)]);assert.equal(JSON.parse(stored)[1].state,'pending');assert.ok(calls.indexOf('getBlockHeight')<calls.indexOf('getSignatureStatuses'));
});
test('history limit retains all pending signatures and 30 terminal records',()=>{
  const rows=Array.from({length:80},(_,i)=>({...row(i+1),state:i%5===0?'pending':'confirmed'}));
  const items=readJournal(JSON.stringify(rows));assert.equal(items.filter(x=>x.state==='pending').length,16);assert.equal(items.filter(x=>x.state!=='pending').length,30);assert.ok(items.some(x=>x.signature===sig(1)));
});
test('all four YES and NO buy/sell directions preserve nonzero slippage and valid wire',async()=>{
  const {group,markets}=data();
  for(const [side,tokenSide,direction] of [['buy','yes',0],['buy','no',1],['sell','yes',2],['sell','no',3]]){
    const p=await buildTradePlan({group,markets,owner:group.authority,values:['1','',''],side,tokenSide,now});assert.equal(p.legs[0].ix.data[8],direction);assert.ok(p.legs[0].minOut>0);validateTradeWire(compileTrade(p,p.atas,life).wireBase64);
  }
});
test('resolved group claim cascades the official winner and burns both sides; unresolved groups cannot claim',async()=>{
  const {group,markets}=resolved();
  const p=await buildClaimPlan({group,markets,owner:group.authority,values:[true,false,false],now});
  assert.equal(p.side,'claim');assert.equal(p.legs[0].tokenSide,'yes');assert.equal(p.legs[0].instructions.length,2);assert.equal(p.legs[0].instructions[0].data[8],0);assert.equal(p.legs[0].instructions[1].accounts.length,10);validateTradeWire(compileTrade(p,p.atas,life).wireBase64);
  await assert.rejects(buildClaimPlan({...data(),owner:group.authority,values:[true,false,false],now}),/尚未/);
  await assert.rejects(buildClaimPlan({group,markets:[{...markets[0],resolved:true,winningSide:2},...markets.slice(1)],owner:group.authority,values:[true,false,false],now}),/不一致/);
  await assert.rejects(buildClaimPlan({group:{...group,address:COLLATERAL},markets:markets.map(m=>({...m,group:COLLATERAL})),owner:group.authority,values:[true,false,false],now}),/PDA/);
});
test('cancelled group treats every leg as NO; claimability never fabricates a payout',async()=>{
  const {group,markets}=resolved(255),h=new Map(markets.map(m=>[m.address,{yes:1000000,no:2000000}]));
  const p=await buildClaimPlan({group,markets,owner:group.authority,values:[true,false,false],now});assert.equal(p.legs[0].tokenSide,'no');
  assert.equal(claimable(group,markets,h).reduce((n,x)=>n+x.amount,0),6000000);assert.deepEqual(claimable({...group,resolved:false},markets,h),[]);
});
test('portfolio scenarios combine existing YES/NO with new cashflow and reject overselling',()=>{
  const {group,markets}=data(),h=new Map(markets.map((m,i)=>[m.address,{yes:(i+1)*1000000,no:2000000}]));
  const base=portfolioScenarios(group,markets,h,['','',''],{now});assert.equal(base.scenarios[0].before,5);assert.equal(base.scenarios[2].before,7);assert.equal(base.scenarios[0].change,0);
  const buy=portfolioScenarios(group,markets,h,['1','',''],{now,tokenSide:'no'});assert.equal(buy.scenarios[0].change,-1);assert.ok(buy.scenarios[1].after>base.scenarios[1].after);
  const sell=portfolioScenarios(group,markets,h,['0.1','',''],{now,side:'sell',tokenSide:'no'});assert.equal(sell.scenarios[0].before,sell.scenarios[0].after);assert.ok(sell.cashDelta>0);
  assert.throws(()=>portfolioScenarios(group,markets,h,['100','',''],{now,side:'sell',tokenSide:'no'}),/不足/);
});
test('actual fills use owner token deltas, including newly created accounts, without estimating historical profit',()=>{
  const make=(amount,owner='alice')=>({owner,mint:COLLATERAL,uiTokenAmount:{decimals:6,amount}});
  const changes=actualTokenChanges({owner:'alice',chain:{preTokenBalances:[make('1000000')],postTokenBalances:[make('700000'),make('999999','someone-else')]}});assert.equal(changes.get(COLLATERAL),-300000n);assert.equal(actualTokenChanges({}),null);
});
test('each page has a stable route and malformed routes return to markets',()=>{
  for(const page of ['markets','portfolio','activity','wallet'])assert.equal(routeFromHash('#/'+page).page,page);
  const key=data().group.address;assert.equal(routeFromHash('#/trade/'+key).market,key);assert.equal(routeFromHash('#/unknown').page,'markets');assert.equal(routeFromHash('#/trade/<script>').market,null);
});
test('confirmed record can recover actual fills after RPC indexing lag without requesting another signature',async()=>{
  let stored=JSON.stringify([{...row(1),state:'confirmed'}]),calls=[];
  const app=createTrading({getWallet:()=>({}),storage:{get:async()=>stored,set:async value=>{stored=value;}},rpc:async method=>{calls.push(method);return {slot:123,meta:{err:null,fee:5000,preTokenBalances:[],postTokenBalances:[]}};}});
  await app.init();const result=await app.check(sig(1));assert.equal(result.state,'confirmed');assert.equal(result.chain.fee,5000);assert.deepEqual(calls,['getTransaction']);
});
