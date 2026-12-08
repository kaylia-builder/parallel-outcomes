import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutoSync,singleFlight} from '../src/auto-sync.js';
test('concurrent refreshes share a request and recover after rejection',async()=>{
  let finish,calls=0;const f=singleFlight(()=>{calls++;return new Promise((resolve,reject)=>{finish={resolve,reject};});});
  const a=f(),b=f();await Promise.resolve();assert.equal(calls,1);finish.reject(new Error('offline'));await assert.rejects(a);await assert.rejects(b);
  const c=f();await Promise.resolve();assert.equal(calls,2);finish.resolve('new snapshot');assert.equal(await c,'new snapshot');
});
test('automatic refresh pauses in background, offline and while signing; resume forces stale channels',async()=>{
  let time=10000,visible=true,online=true,blocked=false,calls=0;
  const s=createAutoSync({now:()=>time,visible:()=>visible,online:()=>online,blocked:()=>blocked,jobs:[{key:'quotes',enabled:()=>true,interval:15000,run:async()=>{calls++;}}]});
  await s.run();assert.equal(calls,1);time+=6000;await s.run();assert.equal(calls,1);
  visible=false;await s.run(true);visible=true;online=false;await s.run(true);online=true;blocked=true;await s.run(true);assert.equal(calls,1);
  blocked=false;await s.run(true);assert.equal(calls,2);assert.equal(s.getState('quotes').last,time);
});
test('slow channels never overlap, failed channels back off, and independent channels still refresh',async()=>{
  let time=10000,release,slowCalls=0,goodCalls=0,errors=0;
  const s=createAutoSync({now:()=>time,jobs:[{key:'slow',enabled:()=>true,interval:1000,run:()=>{slowCalls++;return new Promise((_,reject)=>{release=()=>reject(new Error('failed'));});}},{key:'good',enabled:()=>true,interval:1000,run:async()=>{goodCalls++;}}],onError:()=>errors++});
  const a=s.run(),b=s.run(true);assert.equal(slowCalls,1);release();await Promise.all([a,b]);assert.equal(errors,1);assert.equal(goodCalls,1);
  time+=6000;await s.run();assert.equal(slowCalls,1);assert.equal(goodCalls,2);assert.equal(s.getState('slow').last,0);
});
