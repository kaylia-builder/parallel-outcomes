import { getTransactionEncoder } from '@solana/kit';
import bs58 from 'bs58';
import { COLLATERAL } from './pm-model.js';
import {readJournal,pruneJournal,withJournalLock} from './trade-journal.js';
import { TOKEN, buildTradePlan, buildClaimPlan, compileTrade, parseTokenAccounts, associatedToken, validateSignedTransaction } from './trade-model.js';

function safeAmount(value,label){if(!Number.isSafeInteger(value)||value<0)throw new Error(`${label} 返回无效`);return BigInt(value);}
export function inspectAta(account,expected){
  if(!account)return null;
  if(account.owner!==TOKEN||account.executable!==false||account.data?.[1]!=='base64')throw new Error('关联 token 账户 owner 或编码不匹配');
  const bytes=Uint8Array.from(atob(account.data[0]),c=>c.charCodeAt(0));
  if(bytes.length!==165||bs58.encode(bytes.slice(0,32))!==expected.mint||bs58.encode(bytes.slice(32,64))!==expected.owner||bytes[108]!==1)throw new Error('关联 token 账户的 mint、owner 或状态无效');
  let amount=0n;for(let i=71;i>=64;i--)amount=(amount<<8n)|BigInt(bytes[i]);return amount;
}
export async function fetchWalletAssets(rpc,owner){
  const [sol,tokens]=await Promise.all([rpc('getBalance',[owner]),rpc('getTokenAccountsByOwner',[owner])]);
  const parsed=parseTokenAccounts(tokens,owner),byAddress=new Map();
  for(const t of tokens.value){const i=t.account.data.parsed.info;if(i.owner===owner&&i.state==='initialized'&&i.tokenAmount.decimals===6)byAddress.set(t.pubkey,BigInt(i.tokenAmount.amount));}
  return {owner,sol:safeAmount(sol?.value,'SOL 余额'),tokens:parsed,byAddress,checkedAt:Date.now()};
}
export function classifyStatus(result,finalizedHeight,lastValidBlockHeight){
  if(!Array.isArray(result?.value)||result.value.length!==1)throw new Error('交易状态响应不完整');
  const s=result?.value?.[0];
  if(s&&(!Object.hasOwn(s,'err')||!['processed','confirmed','finalized'].includes(s.confirmationStatus)))throw new Error('交易状态字段无效');
  if(s&&['confirmed','finalized'].includes(s.confirmationStatus))return s.err?{state:'failed',error:JSON.stringify(s.err)}:{state:'confirmed'};
  if(!s&&BigInt(finalizedHeight)>BigInt(lastValidBlockHeight))return {state:'expired'};
  return {state:'pending'};
}
export function createTrading({rpc,getWallet,sign,loadFresh,storage,now=()=>Date.now(),onChange=()=>{}}){
  let busy=false,journal=[],initialized=false;const prepared=new WeakSet();
  const emit=()=>onChange({busy,journal:journal.map(x=>({...x}))});
  const persist=async()=>{await storage.set(JSON.stringify(journal));emit();};
  async function read(){journal=readJournal(await storage.get());initialized=true;emit();return journal;}
  const init=()=>withJournalLock(read);
  async function prepare({group,values,side='buy',tokenSide='yes',slippageBps=100}){
    if(!initialized)throw new Error('交易记录尚未读取');if(busy)throw new Error('已有交易流程进行中');
    await init();
    const wallet=getWallet();if(!wallet.address)throw new Error('请先连接 Phantom 或填写观察地址，以检查交易所需资金');
    if(journal.some(x=>x.owner===wallet.address&&x.state==='pending'))throw new Error('存在待确认交易，请先检查链上状态，不能重复下单');
    const snapshot=await loadFresh(group,{allowClosed:side==='claim'});
    const {markets,slot}=snapshot;group=snapshot.group||group;
    const plan=await (side==='claim'?buildClaimPlan:buildTradePlan)({group,markets,owner:wallet.address,values,side,tokenSide,slippageBps,now:Math.floor(now()/1000)});
    const [accounts,sol,latest,rent]=await Promise.all([
      rpc('getMultipleAccounts',[plan.atas.map(a=>a.address)]),rpc('getBalance',[plan.owner]),rpc('getLatestBlockhash',[]),rpc('getMinimumBalanceForRentExemption',[165])
    ]);
    if(!Array.isArray(accounts?.value)||accounts.value.length!==plan.atas.length)throw new Error('关联账户读取不完整');
    const amounts=new Map(),missing=[];plan.atas.forEach((a,i)=>{const amount=inspectAta(accounts.value[i],a);if(amount===null)missing.push(a);else amounts.set(a.address,amount);});
    if(side==='buy'&&(amounts.get(plan.userCollateral)||0n)<BigInt(plan.totalInput))throw new Error('测试 mUSDC 余额不足。请先准备测试币；本次未请求签名或下单。');
    if(side==='sell')for(const l of plan.legs){const ata=await associatedToken(plan.owner,l.tokenSide==='no'?l.noMint:l.yesMint);if((amounts.get(ata)||0n)<BigInt(l.amount))throw new Error(`${l.name} 可卖出的结果份额不足`);}
    if(side==='claim'){
      for(const l of plan.legs){
        const yes=amounts.get(await associatedToken(plan.owner,l.yesMint))||0n,no=amounts.get(await associatedToken(plan.owner,l.noMint))||0n;
        const payout=l.tokenSide==='yes'?yes:no;if(!payout)throw new Error(`${l.name} 没有可领取的获胜份额`);
        if(payout>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('领取金额超出显示精度');
        l.burnYes=yes.toString();l.burnNo=no.toString();l.amount=Number(payout);l.out=Number(payout);l.minOut=Number(payout);
      }
      plan.totalOutput=plan.legs.reduce((n,l)=>n+l.out,0);plan.totalMinOutput=plan.totalOutput;
    }
    const life=latest?.value;if(!life||typeof life.blockhash!=='string'||!Number.isSafeInteger(life.lastValidBlockHeight))throw new Error('交易 blockhash 无效');
    const compiled=compileTrade(plan,missing,{blockhash:life.blockhash,lastValidBlockHeight:BigInt(life.lastValidBlockHeight)});
    const feeResult=await rpc('getFeeForMessage',[compiled.messageBase64]);
    if(feeResult?.value===null)throw new Error('blockhash 已失效，请重新预览');
    const networkFee=safeAmount(feeResult?.value,'网络费用'),accountRent=safeAmount(rent,'账户租金')*BigInt(missing.length);
    if(safeAmount(sol?.value,'SOL 余额')<networkFee+accountRent)throw new Error('Devnet SOL 不足以支付网络费和新 token 账户租金，不能下单。');
    const simulation=await rpc('simulateTransaction',[compiled.wireBase64]);
    if(!simulation?.value||simulation.value.err)throw new Error('交易模拟失败：'+JSON.stringify(simulation?.value?.err||'无有效模拟结果'));
    if(!Number.isSafeInteger(simulation.value.unitsConsumed)||simulation.value.unitsConsumed>1400000)throw new Error('组合计算量超过单笔上限');
    if(getWallet().address!==plan.owner)throw new Error('预览时钱包已变化，请重试');
    const order={...plan,...compiled,sourceSlot:slot,networkFee,accountRent,missingAccounts:missing.length,simulation:{ok:true,units:simulation.value.unitsConsumed},lastValidBlockHeight:life.lastValidBlockHeight,preparedAt:now()};
    prepared.add(order);return order;
  }
  async function executeInternal(order){
    if(!initialized||!prepared.has(order))throw new Error('必须先预览并通过交易模拟');
    if(busy)throw new Error('交易正在处理中，请勿重复提交');
    if(now()-order.preparedAt>20000)throw new Error('预览已超过 20 秒，请重新获取报价并模拟');
    const wallet=getWallet();if(!wallet.connected||wallet.address!==order.owner)throw new Error('请用同一个 Phantom 钱包授权；观察地址不能签名');
    if(journal.some(x=>x.state==='pending'&&x.owner===order.owner))throw new Error('已有待确认交易，请先检查结果');
    busy=true;emit();let entry;
    try{
      await read(); // Refresh the persisted retry guard before requesting a signature.
      if(journal.some(x=>x.state==='pending'&&x.owner===order.owner))throw new Error('已有待确认交易，请先检查结果');
      const fresh=await rpc('simulateTransaction',[order.wireBase64]);
      if(!fresh?.value||fresh.value.err)throw new Error('签名前复核模拟失败，请重新预览：'+JSON.stringify(fresh?.value?.err||'RPC 无响应'));
      if(now()-order.preparedAt>20000)throw new Error('报价已过期，请重新预览');
      const signed=await sign(order.transaction);
      if(getWallet().address!==order.owner||!getWallet().connected)throw new Error('钱包已断开或切换，本次不广播');
      const signature=validateSignedTransaction(order.transaction,signed,order.owner);
      if(now()-order.preparedAt>180000)throw new Error('钱包确认耗时过长，请重新预览，尚未广播');
      entry={signature,owner:order.owner,cluster:'devnet',group:order.group,groupName:order.groupName,side:order.side,tokenSide:order.tokenSide,legs:order.legs.map(({market,name,amount,minOut,yesMint,noMint,tokenSide})=>({market,name,amount,minOut,yesMint,noMint,tokenSide})),state:'pending',createdAt:new Date(now()).toISOString(),lastValidBlockHeight:String(order.lastValidBlockHeight)};
      journal.push(entry);journal=pruneJournal(journal);await persist(); // Never broadcast if the retry guard cannot be saved.
      prepared.delete(order);
      const bytes=getTransactionEncoder().encode(signed),wire=btoa(String.fromCharCode(...bytes));
      try{const reported=await rpc('sendTransaction',[wire]);if(reported!==signature)throw new Error('RPC 返回签名不匹配');}
      catch(e){entry.message='广播结果待核实：'+e.message;await persist();return entry;}
      return await checkInternal(entry.signature);
    }finally{busy=false;emit();}
  }
  const execute=order=>withJournalLock(()=>executeInternal(order),{tryOnly:true});
  const check=signature=>withJournalLock(async()=>{await read();return checkInternal(signature);});
  async function checkInternal(signature){
    const entry=journal.find(x=>x.signature===signature);if(!entry)throw new Error('没有对应的本地交易记录');
    if(entry.state!=='pending'){
      if(entry.state==='confirmed'&&!entry.chain){await hydrateChain(entry);await persist();}
      return entry;
    }
    // Read expiry first, then status so a last-block landing is not missed by an earlier status read.
    const height=await rpc('getBlockHeight',[]);
    const statuses=await rpc('getSignatureStatuses',[[signature]]);
    if(!Array.isArray(statuses?.value)||!Number.isSafeInteger(height)||height<0)throw new Error('交易确认响应无效');
    if(entry.state!=='pending')return entry;
    const result=classifyStatus(statuses,height,entry.lastValidBlockHeight);Object.assign(entry,result);
    entry.message=result.state==='pending'?'等待链上确认；未确认前不能重新下单':result.state==='confirmed'?'链上已确认':result.state==='expired'?'交易已过期且链上未找到，可重新预览':'链上执行失败，组合已回滚（网络费仍可能扣除）';
    if(result.state==='confirmed')await hydrateChain(entry);
    await persist();return entry;
  }
  async function hydrateChain(entry){
    try{const tx=await rpc('getTransaction',[entry.signature]);if(tx?.meta?.err===null&&Number.isSafeInteger(tx.slot)&&Number.isSafeInteger(tx.meta.fee))entry.chain={slot:tx.slot,fee:tx.meta.fee,preTokenBalances:tx.meta.preTokenBalances,postTokenBalances:tx.meta.postTokenBalances};}catch{/* A confirmed transaction stays confirmed while indexing catches up. */}
  }
  return {init,prepare,execute,check,getState:()=>({busy,journal:journal.map(x=>({...x}))})};
}
