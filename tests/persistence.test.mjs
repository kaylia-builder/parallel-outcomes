import test from 'node:test';
import assert from 'node:assert/strict';
import { createPersistence } from '../src/persistence.js';
test('serialized persistence never replaces newer account with slower old write',async()=>{
  let value=null;const calls=[];
  const store=createPersistence({get:async()=>value,set:async(key,v)=>{calls.push(v);await new Promise(r=>setTimeout(r,v==='old'?15:0));value=v;}});
  await Promise.all([store.set('account','old'),store.set('account','new')]);
  assert.deepEqual(calls,['old','new']);assert.equal(await store.get('account'),'new');
});
test('failed native write does not block subsequent saves',async()=>{
  let count=0,value=null;
  const store=createPersistence({get:async()=>value,set:async(k,v)=>{if(++count===1)throw new Error('disk failure');value=v;}});
  await assert.rejects(store.set('account','first'),/disk failure/);
  await store.set('account','second');assert.equal(await store.get('account'),'second');
});
