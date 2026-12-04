// Read-only planning. This module never touches a wallet, account or order endpoint.
// Quantities and USD quote prices use 4-decimal integer units; retain precision
// until the UI formats it, rather than rounding each leg to cents.
const SCALE=10000;
export function parsePlanQuantity(raw) {
  if(raw===''||raw===undefined||raw===null)return 0;
  const text=String(raw).trim();
  if(!/^\d+(?:\.\d{0,4})?$/.test(text))throw new Error('份额须为非负数，最多 4 位小数');
  const value=Number(text);
  if(!Number.isFinite(value)||value>1000000)throw new Error('单个结果最多试算 1,000,000 份');
  return Math.round(value*SCALE)/SCALE;
}
export function calculatePlan(event, quantities={}, feeInput='') {
  if(!event||!Array.isArray(event.outcomes))throw new Error('事件不存在');
  if(!event.exclusive||!event.exhaustive)throw new Error('结果关系未核实，不能计算组合结算情景');
  const knownIds=new Set(event.outcomes.map(o=>o.id));
  if(Object.keys(quantities).some(id=>!knownIds.has(id)))throw new Error('计划包含不属于当前事件的结果');
  const feeKnown=String(feeInput??'').trim()!=='';
  const reserve=feeKnown?Number(feeInput):null;
  if(feeKnown&&(!Number.isFinite(reserve)||reserve<0||reserve>1e8||!/^\d+(?:\.\d{0,2})?$/.test(String(feeInput).trim())))throw new Error('手动预留费用须为非负美元金额，最多 2 位小数');
  let scaledCost=0,activeCount=0,totalQty=0;
  const legs=event.outcomes.map(o=>{
    const qty=parsePlanQuantity(quantities[o.id]);
    const ask=o.ask;
    const valid=typeof ask==='number'&&Number.isFinite(ask)&&ask>0&&ask<=1;
    if(qty>0&&!valid)throw new Error(`${o.title} 缺少有效卖价，不能补造成本`);
    const cost=qty>0?Math.round(qty*SCALE)*Math.round(ask*SCALE)/(SCALE*SCALE):0;
    if(qty>0){scaledCost+=Math.round(qty*SCALE)*Math.round(ask*SCALE);activeCount++;}
    totalQty+=qty;
    return {id:o.id,title:o.title,color:o.color,qty,ask:valid?ask:null,cost};
  });
  // Keep integer products below Number.MAX_SAFE_INTEGER for exact fixed-point sums.
  if(!Number.isSafeInteger(scaledCost))throw new Error('计划规模过大，无法精确试算');
  const baseCost=scaledCost/(SCALE*SCALE),totalCost=baseCost+(reserve??0);
  const rows=legs.map(l=>({...l,payout:l.qty,pnlBeforeFees:l.qty-baseCost,pnl:l.qty-totalCost}));
  return {legs,rows,baseCost,totalCost,reserve,feeKnown,activeCount,totalQty,worst:Math.min(...rows.map(r=>r.pnl)),best:Math.max(...rows.map(r=>r.pnl)),execution:false,priceBasis:'best_ask',depthKnown:false};
}
