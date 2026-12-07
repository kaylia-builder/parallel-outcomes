import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import fixture from './fixtures/pm-devnet.json' with {type:'json'};
import {decodeAccount,COLLATERAL} from '../src/pm-model.js';
import {buildTradePlan,compileTrade,validateSignedTransaction,validateTradeWire,TOKEN,associatedToken} from '../src/trade-model.js';
import {createTrading,classifyStatus,inspectAta} from '../src/trading.js';
import {normalizeRpc} from '../src/rpc-policy.js';
const at=Date.parse(fixture.fetchedAt),now=Math.floor(at/1000);
const key=nacl.sign.keyPair(),owner=bs58.encode(key.publicKey);
function data(){const group=decodeAccount(fixture.group,'GroupMarket');return {group,markets:group.legs.slice(0,group.legCount).map(p=>decodeAccount(fixture.markets.find(m=>m.pubkey===p),'Market'))};}
function token(a,amount=1000000000n){const b=new Uint8Array(165);b.set(bs58.decode(a.mint));b.set(bs58.decode(a.owner),32);new DataView(b.buffer).setBigUint64(64,amount,true);b[108]=1;return {owner:TOKEN,executable:false,data:[Buffer.from(b).toString('base64'),'base64']};}
function sign(tx){return {...tx,signatures:{[owner]:nacl.sign.detached(tx.messageBytes,key.secretKey)}};}
const lifetime={blockhash:'11111111111111111111111111111111',lastValidBlockHeight:100n};
async function harness(options={}){
  const {group,markets}=data();let clock=at,journal=null,signCount=0,sendCount=0,simCount=0,connected=true,stage='pending';
  const plan=await buildTradePlan({group,markets,owner,values:['1','1',''],now});
  const accountMap=new Map(plan.atas.map(a=>[a.address,token(a,a.owner===owner&&a.mint===COLLATERAL?BigInt(options.funds??1000000000):1000000000n)]));
  const rpc=async(method,p)=>{
    switch(method){
      case 'getMultipleAccounts':return {value:p[0].map(a=>accountMap.get(a)||null)};
      case 'getBalance':return {value:options.sol??1000000000};
      case 'getLatestBlockhash':return {value:{blockhash:lifetime.blockhash,lastValidBlockHeight:100}};
      case 'getMinimumBalanceForRentExemption':return 2039280;
      case 'getFeeForMessage':return {value:5000};
      case 'simulateTransaction':simCount++;return {value:{err:options.simError||null,unitsConsumed:500000}};
      case 'sendTransaction':sendCount++;if(options.sendError)throw new Error('network timeout');return bs58.encode(sign(validateTradeWire(p[0])).signatures[owner]);
      case 'getSignatureStatuses':return {value:[stage==='confirmed'?{err:null,confirmationStatus:'confirmed'}:null]};
      case 'getBlockHeight':return 90;
      case 'getTransaction':return {slot:123,meta:{err:null,fee:5000,preTokenBalances:[],postTokenBalances:[]}};
      default:throw new Error(method);
    }
  };
  const app=createTrading({rpc,now:()=>clock,getWallet:()=>({address:owner,connected}),loadFresh:async()=>({markets,slot:123}),storage:{get:async()=>journal,set:async v=>{if(options.storageError)throw new Error('disk full');journal=v;}},sign:async tx=>{signCount++;if(options.reject)throw new Error('User rejected');return sign(tx);}});
  await app.init();return {app,group,plan,accountMap,rpc,counts:()=>({signCount,sendCount,simCount}),time:ms=>clock+=ms,connect:v=>connected=v,confirm:()=>stage='confirmed'};
}
test('construct two-leg atomic buy and sell instructions from official IDL; optional creator account is safe',async()=>{
  const {group,markets}=data();
  for(const side of ['buy','sell']){
    const p=await buildTradePlan({group,markets,owner:group.authority,values:['1','1',''],side,now});
    assert.equal(p.legs.length,2);assert.equal(p.legs[0].ix.data[8],side==='buy'?0:2);
    assert.equal(p.legs[0].ix.accounts[10].role,0);assert.equal(p.legs[0].ix.accounts[10].address,p.legs[0].ix.programAddress);
    assert.ok(p.legs.every(l=>l.minOut>0&&l.minOut<l.out));
    const tx=compileTrade(p,p.atas,lifetime);assert.ok(tx.byteLength<=1232);validateTradeWire(tx.wireBase64);
    assert.equal(normalizeRpc({method:'simulateTransaction',params:[tx.wireBase64,{sigVerify:true}]}).params[1].sigVerify,false);
  }
});
test('reject account PDA substitution, unsupported slippage and oversized combinations',async()=>{
  const {group,markets}=data();await assert.rejects(buildTradePlan({group,markets:[{...markets[0],yesMint:COLLATERAL},...markets.slice(1)],owner,values:['1','',''],now}),/PDA/);
  await assert.rejects(buildTradePlan({group,markets,owner,values:['1','',''],slippageBps:501,now}),/滑点/);
  const p=await buildTradePlan({group,markets,owner,values:['1','1','1'],now});
  assert.throws(()=>compileTrade(p,[...p.atas,...p.atas,...p.atas,...p.atas,...p.atas],lifetime),/1232/);
});
test('signed bytes must preserve the simulated message and contain a valid signature',async()=>{
  const h=await harness(),tx=compileTrade(h.plan,[],lifetime).transaction;
  const signature=validateSignedTransaction(tx,sign(tx),owner);assert.equal(bs58.decode(signature).length,64);
  assert.throws(()=>validateSignedTransaction(tx,{...sign(tx),messageBytes:Uint8Array.from(tx.messageBytes,x=>x^1)},owner),/内容/);
  assert.throws(()=>validateSignedTransaction(tx,{...tx,signatures:{[owner]:new Uint8Array(64)}},owner),/签名无效/);
});
test('missing mUSDC or SOL prevents simulation, signature and broadcast',async()=>{
  for(const options of [{funds:0},{sol:0}]){const h=await harness(options);await assert.rejects(h.app.prepare({group:h.group,values:['1','1','']}),/不足/);assert.deepEqual(h.counts(),{simCount:0,signCount:0,sendCount:0});}
});
test('simulation failure, expired preview and watch-only wallet never request signature',async()=>{
  const failed=await harness({simError:{InstructionError:[1,'Custom']}});await assert.rejects(failed.app.prepare({group:failed.group,values:['1','1','']}),/模拟失败/);assert.equal(failed.counts().signCount,0);
  const stale=await harness(),order=await stale.app.prepare({group:stale.group,values:['1','1','']});stale.time(21000);await assert.rejects(stale.app.execute(order),/20 秒/);assert.equal(stale.counts().signCount,0);
  const watch=await harness(),p=await watch.app.prepare({group:watch.group,values:['1','1','']});watch.connect(false);await assert.rejects(watch.app.execute(p),/观察地址/);assert.equal(watch.counts().signCount,0);
});
test('wallet rejection and journal storage failure do not broadcast',async()=>{
  for(const options of [{reject:true},{storageError:true}]){const h=await harness(options),p=await h.app.prepare({group:h.group,values:['1','1','']});await assert.rejects(h.app.execute(p));assert.equal(h.counts().sendCount,0);}
});
test('ambiguous broadcast stays pending and blocks duplicate orders, then confirms from chain',async()=>{
  const h=await harness({sendError:true}),p=await h.app.prepare({group:h.group,values:['1','1','']});const entry=await h.app.execute(p);
  assert.equal(entry.state,'pending');assert.equal(h.counts().sendCount,1);assert.equal(h.counts().simCount,2);
  await assert.rejects(h.app.prepare({group:h.group,values:['1','1','']}),/待确认/);
  h.confirm();const confirmed=await h.app.check(entry.signature);assert.equal(confirmed.state,'confirmed');assert.equal(confirmed.chain.fee,5000);assert.equal(h.counts().sendCount,1);
});
test('processed transactions and null statuses remain pending until finalized height passes expiry',()=>{
  assert.equal(classifyStatus({value:[{err:null,confirmationStatus:'processed'}]},110,100).state,'pending');
  assert.equal(classifyStatus({value:[null]},100,100).state,'pending');assert.equal(classifyStatus({value:[null]},101,100).state,'expired');
  assert.equal(classifyStatus({value:[{err:{InstructionError:[2,'Custom']},confirmationStatus:'confirmed'}]},99,100).state,'failed');
});
test('RPC policy denies arbitrary methods and unsigned broadcasting; token accounts validate owner and mint',async()=>{
  assert.throws(()=>normalizeRpc({method:'requestAirdrop',params:[owner,1000]}));assert.throws(()=>normalizeRpc({method:'getProgramAccounts',params:[TOKEN]}));
  const h=await harness(),tx=compileTrade(h.plan,[],lifetime);assert.throws(()=>normalizeRpc({method:'sendTransaction',params:[tx.wireBase64]}),/签名无效/);
  const a=h.plan.atas[0];assert.equal(inspectAta(token(a,3n),a),3n);assert.throws(()=>inspectAta(token({...a,mint:TOKEN}),a),/mint/);
  assert.equal(await associatedToken(owner,COLLATERAL),h.plan.userCollateral);
});
