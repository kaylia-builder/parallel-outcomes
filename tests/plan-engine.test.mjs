import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatePlan,parsePlanQuantity} from '../dist/plan-engine.js';
const event={id:'test-event',exclusive:true,exhaustive:true,outcomes:[{id:'a',title:'A',ask:.1},{id:'b',title:'B',ask:.2},{id:'c',title:'C',ask:.7}]};
test('multiple legs share one total cost; only winning result pays',()=>{
  const p=calculatePlan(event,{a:50,b:100,c:20});
  assert.equal(p.baseCost,39);assert.deepEqual(p.rows.map(r=>r.pnl),[11,61,-19]);
  assert.equal(p.worst,-19);assert.equal(p.best,61);assert.equal(p.execution,false);
});
test('unknown fee stays unknown; manual reserve reduces every scenario equally',()=>{
  const unknown=calculatePlan(event,{a:50,b:100,c:20});
  assert.equal(unknown.reserve,null);assert.equal(unknown.feeKnown,false);assert.equal(unknown.depthKnown,false);
  const reserved=calculatePlan(event,{a:50,b:100,c:20},'3.00');
  assert.equal(reserved.totalCost,42);assert.deepEqual(reserved.rows.map(r=>r.pnl),[8,58,-22]);assert.equal(reserved.feeKnown,true);
});
test('an unselected result is included in loss scenarios, never omitted',()=>{
  const p=calculatePlan(event,{a:100,b:100});
  assert.equal(p.rows.length,3);assert.equal(p.rows[2].payout,0);assert.equal(p.rows[2].pnl,-30);
});
test('missing ask is rejected only when that result is selected',()=>{
  const missing={...event,outcomes:event.outcomes.map(o=>o.id==='a'?{...o,ask:null}:o)};
  assert.equal(calculatePlan(missing,{b:10}).baseCost,2);
  assert.throws(()=>calculatePlan(missing,{a:10}),/缺少有效卖价/);
});
test('reject negative, nonfinite, excessive precision, foreign legs and unverified outcomes',()=>{
  for(const q of ['-1','Infinity','NaN','1.00001','1000001'])assert.throws(()=>parsePlanQuantity(q));
  assert.throws(()=>calculatePlan(event,{foreign:1}),/不属于/);
  assert.throws(()=>calculatePlan({...event,exhaustive:false},{a:1}),/未核实/);
  for(const f of ['-1','abc','1.001','Infinity'])assert.throws(()=>calculatePlan(event,{},f));
});
test('tiny quotes retain precision and quoted refresh reprices without changing quantities',()=>{
  const before=calculatePlan({...event,outcomes:[{id:'a',ask:.0001}]},{a:1});
  assert.equal(before.baseCost,.0001);assert.equal(before.rows[0].qty,1);
  const after=calculatePlan({...event,outcomes:[{id:'a',ask:.0002}]},{a:1});
  assert.equal(after.baseCost,.0002);assert.equal(after.rows[0].qty,1);
});
