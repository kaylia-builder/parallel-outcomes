import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/pm-devnet.json' with {type:'json'};
import {decodeAccount} from '../src/pm-model.js';
import {loadMarketBook} from '../src/pm-rpc.js';
const group=decodeAccount(fixture.group,'GroupMarket'),accountMap=new Map(fixture.markets.map(x=>[x.pubkey,x.account]));
test('catalog verifies all linked market accounts before publishing an event, including resolved groups',async()=>{
  let calls=0;
  const rpc=async(method,[keys])=>{calls++;assert.equal(method,'getMultipleAccounts');return {value:keys.map(k=>accountMap.get(k)||null)};};
  const legacy={...group,address:fixture.markets[0].pubkey,name:'unsupported legacy group'};
  const resolved={...group,resolved:true,winningLeg:0};
  const result=await loadMarketBook([resolved,legacy],{rpc});assert.equal(calls,1);assert.equal(result.book.length,1);assert.equal(result.book[0].group.resolved,true);assert.deepEqual(result.rejected,[legacy.address]);
});
test('missing or malformed linked accounts are excluded, while an incomplete RPC batch fails rather than becoming empty markets',async()=>{
  const missing=await loadMarketBook([group],{rpc:async()=>({value:group.legs.slice(0,group.legCount).map(()=>null)})});assert.equal(missing.book.length,0);assert.deepEqual(missing.rejected,[group.address]);
  await assert.rejects(loadMarketBook([group],{rpc:async()=>({value:[]})}),/快照不完整/);
});
