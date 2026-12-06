import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/pm-devnet.json' with {type:'json'};
import { decodeAccount, validateGroupMarkets, quoteGroup, parseBudget, COLLATERAL } from '../src/pm-model.js';
const read=()=>{const g=decodeAccount(fixture.group,'GroupMarket');return {g,ms:g.legs.slice(0,g.legCount).map(k=>decodeAccount(fixture.markets.find(x=>x.pubkey===k),'Market'))};};
const now=Math.floor(Date.parse(fixture.fetchedAt)/1000);
test('decode actual Devnet group and all matching mUSDC market accounts',()=>{
  const {g,ms}=read();assert.equal(g.name,'Best performer in December 2026');assert.equal(g.legCount,3);
  assert.deepEqual(ms.map(m=>m.name),['BTC','ETH','SOL']);assert.ok(ms.every(m=>m.collateralMint===COLLATERAL));
  assert.equal(validateGroupMarkets(g,ms,now),ms);
});
test('reject wrong owner, discriminator, truncated and unknown extended layouts',()=>{
  const f=structuredClone(fixture.group);f.account.owner=COLLATERAL;assert.throws(()=>decodeAccount(f,'GroupMarket'),/不属于/);
  const m=structuredClone(fixture.markets[0]);const bytes=Buffer.from(m.account.data[0],'base64');bytes[0]^=1;m.account.data[0]=bytes.toString('base64');assert.throws(()=>decodeAccount(m,'Market'),/不匹配/);
  m.account.data[0]=bytes.subarray(0,420).toString('base64');assert.throws(()=>decodeAccount(m,'Market'),/不匹配/);
  const n=structuredClone(fixture.markets[0]);const tail=Buffer.from(n.account.data[0],'base64');tail[442]=1;n.account.data[0]=tail.toString('base64');assert.throws(()=>decodeAccount(n,'Market'),/不匹配/);
});
test('reject missing, foreign, different-mint, different-authority and expired legs',()=>{
  const {g,ms}=read();assert.throws(()=>validateGroupMarkets(g,ms.slice(1),now),/完整/);
  for(const patch of [{group:COLLATERAL},{collateralMint:g.address},{authority:COLLATERAL},{resolved:true}])assert.throws(()=>validateGroupMarkets(g,[{...ms[0],...patch},...ms.slice(1)],now),/不一致/);
  assert.throws(()=>validateGroupMarkets(g,ms,g.endTs.toNumber()),/结束/);
});
test('multi-leg quote includes the 2% fee and curve impact; unselected winner loses total cost',()=>{
  const {g,ms}=read(),q=quoteGroup(g,ms,['10','10',''],now);
  assert.equal(q.total,20);assert.equal(q.fee,.4);assert.equal(q.execution,false);assert.equal(q.cluster,'devnet');
  assert.ok(q.legs[0].output>0&&q.legs[0].output<10/q.legs[0].price);
  assert.ok(Math.abs(q.scenarios[0].pnl-(q.legs[0].output-20))<1e-10);
  assert.deepEqual(q.scenarios[2],{name:'SOL',payout:0,pnl:-20});assert.equal(q.scenarios.length,g.legCount);
});
test('accrual changes output with time without changing submitted budget',()=>{
  const {g,ms}=read(),a=quoteGroup(g,ms,['10','',''],now),b=quoteGroup(g,ms,['10','',''],now+86400);
  assert.equal(a.total,b.total);assert.ok(b.legs[0].output<a.legs[0].output);
});
test('reject invalid, too precise, excessive and dust amounts',()=>{
  for(const n of ['-1','NaN','Infinity','0.0000001','10001','1e3','invalid'])assert.throws(()=>parseBudget(n));
  assert.equal(parseBudget('0.000001'),1);assert.equal(parseBudget(''),0);
  const {g,ms}=read();assert.throws(()=>quoteGroup(g,ms,['1'],now),/不匹配/);
});
