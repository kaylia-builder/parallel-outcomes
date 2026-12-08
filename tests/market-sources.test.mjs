import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePolymarketEvent,normalizeSource,sourceRequest,referenceScenario} from '../src/market-sources.js';
import {routeFromHash} from '../src/navigation.js';
const end=new Date(Date.now()+86400000).toISOString();
const market=(id,extra={})=>({id:String(id),groupItemTitle:'Outcome '+id,outcomes:'["Yes","No"]',outcomePrices:'["0.4","0.6"]',bestAsk:0.41,bestBid:0.39,active:true,closed:false,acceptingOrders:true,endDate:end,description:'Source resolution rules',...extra});
const event=(extra={})=>({id:'100',slug:'test-event',title:'Which result?',active:true,closed:false,negRisk:true,negRiskAugmented:false,markets:[market(1),market(2)],...extra});
test('normalize complete source events, retain original rules and distinguish exclusive and independent events',()=>{
  const e=normalizePolymarketEvent(event());assert.equal(e.outcomes.length,2);assert.equal(e.exclusive,true);assert.equal(e.exhaustive,false);assert.equal(e.outcomes[0].rules,'Source resolution rules');
  assert.equal(normalizePolymarketEvent(event({negRisk:false})).exclusive,false);assert.equal(normalizePolymarketEvent(event({negRiskAugmented:true})).exclusive,false);
  assert.equal(normalizePolymarketEvent(event({markets:[market(1),market(2,{outcomePrices:'invalid'})]})),null);
  assert.equal(normalizeSource('polymarket',[event({markets:[market(1),market(2,{closed:true})]})]).events.length,0);
  assert.equal(normalizeSource('polymarket',event({markets:[market(1),market(2,{closed:true})]}),'100').events[0].outcomes.length,2);
});
test('no invented quote for missing/zero/invalid ask; incomplete or expired events are not tradable references',()=>{
  const e=normalizePolymarketEvent(event({markets:[market(1,{bestAsk:0}),market(2)]}));assert.equal(e.outcomes[0].ask,null);
  assert.throws(()=>referenceScenario(e,['1','0']),/卖价/);
  assert.equal(normalizeSource('polymarket',[event({markets:[market(1,{endDate:'2020-01-01'}),market(2)]})]).events.length,0);
  assert.throws(()=>referenceScenario(normalizePolymarketEvent(event({negRisk:false})),['1','1']),/互斥/);
  assert.throws(()=>referenceScenario(normalizePolymarketEvent(event()),['-1','1']),/金额/);
});
test('reference scenarios use ask, preserve omitted-outcome risk and never normalize probabilities to 100%',()=>{
  const e=normalizePolymarketEvent(event()),q=referenceScenario(e,['4.1','8.2']);
  assert.ok(Math.abs(q.total-12.3)<1e-10);assert.equal(q.legs[0].shares,10);assert.equal(q.scenarios.length,3);assert.equal(q.scenarios[2].payout,0);assert.equal(q.scenarios[2].change,-q.total);
  assert.equal(e.outcomes.reduce((s,x)=>s+x.price,0),0.8);
});
test('source gateways and routes constrain host, source and IDs; detail identity cannot be substituted',()=>{
  assert.match(sourceRequest('polymarket','100'),/^https:\/\/gamma-api.polymarket.com\/events\/100$/);
  for(const [s,id] of [['other','100'],['polymarket','http://evil'],['kalshi','OTHER-26']])assert.throws(()=>sourceRequest(s,id));
  assert.throws(()=>normalizeSource('polymarket',event(),'101'),/事件/);
  assert.equal(routeFromHash('#/browse/polymarket/100').source,'polymarket');assert.equal(routeFromHash('#/browse/evil/100').page,'markets');
});
test('Kalshi single-event API may put markets inside event while returning an empty root markets array',()=>{
  const ticker='KXFEDDECISION-27JAN',raw={event:{event_ticker:ticker,series_ticker:'KXFEDDECISION',title:'Fed decision?',mutually_exclusive:true,markets:['C26','C25','H0','H25','H26'].map(s=>({ticker:ticker+'-'+s,title:s,status:'active',yes_bid_dollars:'0.1',yes_ask_dollars:'0.2',close_time:end}))},markets:[]};
  const e=normalizeSource('kalshi',raw,ticker).events[0];assert.equal(e.outcomes.length,5);assert.equal(e.exclusive,true);assert.equal(e.exhaustive,true);
});
