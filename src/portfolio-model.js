import {parseBudget,validateGroupMarkets} from './pm-model.js';
import {quoteSwap} from './vendor/pm-helpers.ts';
// Holdings are raw 6dp token quantities; historical purchase cost is deliberately not inferred.
export function portfolioScenarios(group,markets,holdings,values,{side='buy',tokenSide='yes',now=Math.floor(Date.now()/1000)}={}){
  validateGroupMarkets(group,markets,now);
  if(values.length!==markets.length)throw new Error('结果数量不匹配');
  let cashDelta=0;const legs=markets.map((m,i)=>{
    const h=holdings?.get(m.address)||{yes:0,no:0},amount=parseBudget(values[i]),kind=side==='buy'?(tokenSide==='yes'?'usdcToYes':'usdcToNo'):(tokenSide==='yes'?'yesToUsdc':'noToUsdc');
    const q=amount?quoteSwap(m,kind,amount,now):{out:0,fee:0};
    if(amount&&(!Number.isSafeInteger(q.out)||q.out<=0))throw new Error('交易金额太小，无法获得有效份额');
    if(side==='sell'&&amount>h[tokenSide])throw new Error(`${m.name} 的 ${tokenSide.toUpperCase()} 可卖出份额不足`);
    const next={yes:h.yes,no:h.no};next[tokenSide]+=side==='buy'?q.out:-amount;
    cashDelta+=side==='buy'?-amount:q.out;
    return {market:m.address,name:m.name,amount,out:q.out,fee:q.fee,price:null,before:h,after:next};
  });
  const scenarios=markets.map((m,winner)=>{
    const before=legs.reduce((n,l,i)=>n+(i===winner?l.before.yes:l.before.no),0),after=legs.reduce((n,l,i)=>n+(i===winner?l.after.yes:l.after.no),0);
    return {name:m.name,before:before/1e6,after:after/1e6,change:(after-before+cashDelta)/1e6};
  });
  return {legs,cashDelta:cashDelta/1e6,totalFee:legs.reduce((n,l)=>n+l.fee,0)/1e6,scenarios};
}
export function claimable(group,markets,holdings){
  if(!group.resolved)return [];
  return markets.flatMap((m,index)=>{const h=holdings.get(m.address)||{yes:0,no:0},tokenSide=group.winningLeg===index?'yes':'no';return h[tokenSide]>0?[{market:m.address,index,tokenSide,amount:h[tokenSide],burnYes:h.yes,burnNo:h.no}]:[];});
}
export function actualTokenChanges(entry){
  if(!entry.chain)return null;
  const totals=rows=>{const m=new Map();for(const r of rows||[]){if(r.owner!==entry.owner||r.uiTokenAmount?.decimals!==6||!/^\d+$/.test(r.uiTokenAmount?.amount||''))continue;m.set(r.mint,(m.get(r.mint)||0n)+BigInt(r.uiTokenAmount.amount));}return m;};
  const before=totals(entry.chain.preTokenBalances),after=totals(entry.chain.postTokenBalances);
  return new Map([...new Set([...before.keys(),...after.keys()])].map(k=>[k,(after.get(k)||0n)-(before.get(k)||0n)]));
}
