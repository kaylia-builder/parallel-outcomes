import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeKalshiEvent,normalizeCandles} from '../src/market-model.js';
const fixture=()=>({event_ticker:'KXFEDDECISION-26DEC',series_ticker:'KXFEDDECISION',title:'Fed decision in Dec 2026?',category:'Economics',mutually_exclusive:true,markets:['C26','C25','H0','H25','H26'].map((id,i)=>({ticker:`KXFEDDECISION-26DEC-${id}`,yes_sub_title:id,status:'active',yes_bid_dollars:i===0?'0.0000':'0.1000',yes_ask_dollars:'0.2000',last_price_dollars:'0.1500',close_time:'2099-12-09T18:59:00Z',rules_primary:'Source rule'}))});
test('Kalshi dollar quotes preserve zero bid and use actual bid/ask midpoint',()=>{
  const e=normalizeKalshiEvent(fixture(),'2026-12-04T00:00:00Z');
  assert.equal(e.outcomes[0].bid,0);assert.equal(e.outcomes[0].price,.1);assert.equal(e.outcomes[1].ask,.2);assert.equal(e.exhaustive,true);assert.equal(e.source,'Kalshi');assert.equal(e.mode,'live');assert.equal(e.outcomes[0].rules,'Source rule');
});
test('missing or crossed price does not become zero or silently drop an outcome',()=>{
  for(const value of [null,undefined,'',NaN]){const d=fixture();d.markets[1].yes_ask_dollars=value;assert.equal(normalizeKalshiEvent(d),null);}
  const d=fixture();d.markets[1].yes_bid_dollars='.9';assert.equal(normalizeKalshiEvent(d),null);
});
test('mutual exclusion does not imply exhaustive, and no result may be invented',()=>{
  const d=fixture();d.markets.pop();const e=normalizeKalshiEvent(d);assert.equal(e.outcomes.length,4);assert.equal(e.exclusive,true);assert.equal(e.exhaustive,false);
});
test('candlestick parser uses real closes only and never fills missing history',()=>{
  const rows=normalizeCandles({candlesticks:[{end_period_ts:30,price:{close_dollars:'.4'}},{end_period_ts:20,price:{close_dollars:null}},{end_period_ts:10,price:{close_dollars:'0.0000'}}]});
  assert.deepEqual(rows,[{time:10,price:0},{time:30,price:.4}]);
});
