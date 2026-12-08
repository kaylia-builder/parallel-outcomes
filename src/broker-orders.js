import {withJournalLock} from './trade-journal.js';
export const BROKER_KEY='parallel-broker-orders-v1';
export function createBrokerOrders({storage,now=()=>Date.now()}){
  let records=[];const previews=new WeakSet();
  const read=async()=>{const s=await storage.get(BROKER_KEY);if(!s){records=[];return;}let r;try{r=JSON.parse(s);}catch{throw new Error('平台订单记录损坏，暂停提交');}if(!Array.isArray(r)||r.some(x=>!['kalshi','polymarket'].includes(x.source)||!['pending','accepted','rejected','reviewed'].includes(x.state)||typeof x.owner!=='string'||typeof x.id!=='string'))throw new Error('平台订单记录无效');records=r;};
  const save=()=>storage.set(BROKER_KEY,JSON.stringify(records));
  async function prepare(source,adapter,target,values){await read();if(records.some(x=>x.source===source&&x.owner===adapter.identity()&&x.state==='pending'))throw new Error('有提交结果待核对，请先检查平台订单');const order=await adapter.prepare(target,values);const p=Object.freeze({source,adapter,order,owner:order.owner,id:crypto.randomUUID(),preparedAt:now()});previews.add(p);return p;}
  async function submit(p){return withJournalLock(async()=>{if(!previews.has(p)||now()-p.preparedAt>20000||p.adapter.identity()!==p.owner)throw new Error('预览失效或账户变化，请重新预览');await read();if(records.some(x=>x.source===p.source&&x.owner===p.owner&&x.state==='pending'))throw new Error('有提交结果待核对，不能重复提交');
    const o=p.order,r={id:p.id,source:p.source,owner:p.owner,environment:o.environment,target:o.ticker||o.assetId,clientOrderId:o.body?.client_order_id||null,marketName:o.marketName,side:o.side,outcome:o.outcome,price:o.price,size:o.size,state:'pending',createdAt:new Date(now()).toISOString()};records.push(r);await save();previews.delete(p);
    try{const result=await p.adapter.submit(o);r.remoteId=result.order_id||result.orderId;r.state='accepted';r.resultStatus=result.status||'accepted';r.fillCount=result.fill_count??null;r.remainingCount=result.remaining_count??null;await save();return r;}
    catch(e){r.state=e.mayHaveSubmitted===false?'rejected':'pending';r.message=e.message;await save();throw e;}
  },{tryOnly:true});}
  async function reviewed(id){return withJournalLock(async()=>{await read();const r=records.find(x=>x.id===id);if(r?.state==='pending'){r.state='reviewed';await save();}});}
  return {init:read,prepare,submit,reviewed,records:()=>structuredClone(records)};
}
