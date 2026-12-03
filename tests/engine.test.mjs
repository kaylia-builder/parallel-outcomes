import test from 'node:test';
import assert from 'node:assert/strict';
import { freshAccount, buy, sell, quoteBuy, quoteSell, scenarios, validateAccount } from '../dist/engine.js';
import { EVENTS } from '../dist/data.js';
const event=EVENTS[0], outcome=event.outcomes[1];
test('buy consumes virtual cash and records cost including fee without mutating account',()=>{
  const initial=freshAccount(), next=buy(initial,event,outcome.id,100,'buy-1');
  assert.equal(initial.cash,1000);assert.equal(initial.positions.length,0);
  assert.equal(next.cash,900);assert.equal(next.positions[0].cost,100);
  assert.equal(next.orders[0].fee,.5);assert.equal(next.orders[0].side,'buy');
  assert.ok(next.positions[0].qty>0);assert.ok(validateAccount(next));
});
test('fills walk multiple depth levels and reject insufficient liquidity',()=>{
  const small=quoteBuy(outcome,50), large=quoteBuy(outcome,500);
  assert.ok(large.average>small.average);assert.ok(quoteBuy(outcome,100000).partial);
  assert.throws(()=>buy({...freshAccount(),cash:1e6},event,outcome.id,100000),/深度/);
});
test('scenario portfolio includes every outcome cost, and planned trade matches resulting holdings',()=>{
  let account=buy(freshAccount(),event,outcome.id,100,'a');
  account=buy(account,event,event.outcomes[2].id,50,'b');
  const quote=quoteBuy(outcome,25), planned=scenarios(account,event,{outcomeId:outcome.id,quote,side:'buy'});
  const next=buy(account,event,outcome.id,25,'c'), executed=scenarios(next,event);
  assert.equal(planned[0].pnl,-150);
  planned.forEach((r,i)=>assert.equal(r.projectedPnl,executed[i].pnl));
  assert.equal(planned[0].projectedPnl,-175);
});
test('sell realizes proportional cost and fees; closing all removes the position',()=>{
  let account=buy(freshAccount(),event,outcome.id,100,'a');
  const q=quoteSell(outcome,account.positions[0].qty);
  account=sell(account,event,outcome.id,1,'b');
  assert.equal(account.positions.length,0);assert.equal(account.cash,Math.round((900+q.total)*100)/100);
  assert.equal(account.realized,Math.round((q.total-100)*100)/100);
  assert.ok(account.realized<0);assert.equal(account.orders.length,2);
});
test('sell draft includes expected proceeds and lost winning shares',()=>{
  const account=buy(freshAccount(),event,outcome.id,100,'a');
  const q=quoteSell(outcome,account.positions[0].qty/2);
  const rows=scenarios(account,event,{outcomeId:outcome.id,quote:q,side:'sell'});
  assert.equal(rows[0].projectedPnl,Math.round((-100+q.total)*100)/100);
  assert.ok(rows[1].projectedPnl<rows[1].pnl);
});
test('reject invalid values, unavailable funds and unapproved live execution',()=>{
  for(const n of [-1,0,NaN,Infinity])assert.throws(()=>quoteBuy(outcome,n));
  assert.throws(()=>buy(freshAccount(),event,outcome.id,1001),/余额/);
  assert.throws(()=>buy(freshAccount(),{...event,mode:'live'},outcome.id,10),/实时/);
  assert.throws(()=>sell(freshAccount(),event,outcome.id),/仓位/);
  assert.equal(validateAccount({...freshAccount(),cash:-1}),false);
  assert.equal(validateAccount({...freshAccount(),positions:[{qty:NaN}]}),false);
});
test('repeated buy/sell maintains nonnegative quantities and cash',()=>{
  let account=freshAccount();
  for(let i=0;i<12;i++) {account=buy(account,event,outcome.id,5,`b-${i}`);account=sell(account,event,outcome.id,.5,`s-${i}`);}
  assert.ok(account.cash>=0);assert.ok(account.positions[0].qty>0);assert.ok(account.positions[0].cost>=0);
  account=sell(account,event,outcome.id,1,'final');assert.equal(account.positions.length,0);
  assert.ok(Math.abs(account.cash-(1000+account.realized))<.02);
});
