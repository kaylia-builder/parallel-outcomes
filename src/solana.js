import { loadGroups, loadMarkets } from './pm-rpc.js';
import { PROGRAM, COLLATERAL, quoteGroup } from './pm-model.js';
import { initializeNative, exportDocument } from './native.js';
import { initializeWallet, getWalletState, observeWallet, connectPhantom, disconnectWallet } from './wallet.js';
import { initializeTradingUI } from './trade-ui.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=(n,d=4)=>Number(n).toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:2});
const signed=n=>(n<0?'−':n>0?'+':'')+num(Math.abs(n));
const explorer=p=>`https://explorer.solana.com/address/${encodeURIComponent(p)}?cluster=devnet`;
const drafts=new Map();let groups=[],group=null,loaded=null,quote=null,generation=0,busy=false;
let lastGood=0,exportText='',tradingUI=null;
await initializeNative();
function error(text){$('#pm-error').textContent=text;}
function invalidate(){quote=null;$('#pm-export').disabled=true;$('#pm-summary').textContent='报价不可用';$('#pm-scenarios').innerHTML='';document.querySelectorAll('[data-output],[data-average]').forEach(x=>x.textContent='—');}
function render(){
  if(!group||!loaded)return;
  const age=(Date.now()-loaded.fetchedAt)/1000;
  if(age>90){invalidate();error('账户快照已超过 90 秒，请刷新后重新试算。');return;}
  const values=[...document.querySelectorAll('[data-budget]')].map(x=>x.validity.badInput?'invalid':x.value);
  drafts.set(group.address,values);
  try{
    quote=quoteGroup(group,loaded.markets,values,Math.floor(Date.now()/1000));
    loaded.markets.forEach((m,i)=>{
      const l=quote.legs[i];$(`[data-price="${i}"]`).textContent=num(l.price*100,2)+'%';
      $(`[data-output="${i}"]`).textContent=l.input?num(l.output,6):'—';
      $(`[data-average="${i}"]`).textContent=l.input?num(l.average,6):'—';
    });
    $('#pm-summary').innerHTML=`<div><span>测试投入合计</span><strong>${num(quote.total)} <small>mUSDC</small></strong></div><div><span>已含协议费</span><strong>${num(quote.fee)} <small>mUSDC</small></strong></div><div><span>各腿价格总和</span><strong>${num(quote.priceSum*100,2)}<small>%</small></strong></div>`;
    $('#pm-drift').textContent=Math.abs(quote.priceSum-1)>.01?'结果价格已偏离总和 100%。各腿独立交易会产生偏移，不代表无风险套利。':'各腿价格独立变化，不强制归一化为 100%。';
    $('#pm-scenarios').innerHTML=quote.total?quote.scenarios.map(r=>`<article class="pm-scenario"><div>${esc(r.name)} 胜出</div><strong class="${r.pnl<0?'loss':'gain'}">${signed(r.pnl)}</strong><span>预计盈亏 · mUSDC</span><p>兑付 ${num(r.payout,6)} − 总投入 ${num(quote.total)}</p></article>`).join(''):'<p class="pm-empty">在左侧填入测试金额。即使没有买入某个结果，它胜出时的损失也会显示在这里。</p>';
    $('#pm-export').disabled=!quote.total;error('');
  }catch(e){invalidate();error(e.message);}
}
async function choose(key){
  const version=++generation;group=groups.find(g=>g.address===key);loaded=null;invalidate();
  tradingUI?.marketChanged();
  $('#pm-editor').innerHTML='';$('#pm-asof').textContent='正在读取结果账户…';
  $('#pm-name').textContent=group.name;$('#pm-end').textContent='截止 '+new Date(group.endTs.toNumber()*1000).toLocaleString('zh-CN',{hour12:false});
  $('#pm-group-link').href=explorer(group.address);
  $('#pm-authority').textContent=group.authority;$('#pm-authority').href=explorer(group.authority);
  try{
    const data=await loadMarkets(group);if(version!==generation)return;
    loaded=data;lastGood=Date.now();const draft=drafts.get(group.address)||[];
    $('#pm-editor').innerHTML=data.markets.map((m,i)=>`<div class="pm-leg"><div class="pm-leg-name"><strong>${esc(m.name)}</strong><span data-price="${i}">—</span></div><label>计划投入 · mUSDC<input type="number" min="0" max="10000" step="0.000001" inputmode="decimal" data-budget="${i}" aria-label="${esc(m.name)} 测试投入" placeholder="0" value="${esc(draft[i]??'')}"></label><div class="pm-leg-details"><span>预计 YES 份额 <b data-output="${i}">—</b></span><span>含费均价 <b data-average="${i}">—</b></span></div><div class="pm-links"><a href="${explorer(m.address)}" target="_blank" rel="noopener">市场账户 ↗</a><a href="${explorer(m.yesMint)}" target="_blank" rel="noopener">YES mint ↗</a><a href="https://pm-amm-devnet.vercel.app/market/${encodeURIComponent(m.marketId.toString())}" target="_blank" rel="noopener">官方测试交易页 ↗</a></div></div>`).join('');
    $('#pm-asof').textContent=`已确认账户 · slot ${data.slot} · 抓取 ${new Date(data.fetchedAt).toLocaleTimeString('zh-CN',{hour12:false})}`;
    render();tradingUI?.marketChanged();
  }catch(e){if(version!==generation)return;loaded=null;invalidate();$('#pm-asof').textContent='账户读取失败';error(e.message+'。未替换成演示市场，请刷新或选择其他组。');}
}
async function refresh(){
  if(busy)return;busy=true;$('#pm-refresh').disabled=true;
  try{
    const data=await loadGroups();groups=data.groups;
    if(!groups.length)throw new Error('Devnet 暂无完整开放结果组');
    $('#pm-group').innerHTML=groups.map(g=>`<option value="${esc(g.address)}">${esc(g.name)} · ${g.legCount} 个结果</option>`).join('');
    const selected=groups.find(g=>g.address===group?.address)||groups.find(g=>g.endTs.toNumber()>Date.now()/1000+86400&&g.legCount<=5)||groups[0];
    $('#pm-group').value=selected.address;$('#pm-count').textContent=`${groups.length} 个开放结果组 · 链上发现`;
    await choose(selected.address);
  }catch(e){invalidate();error(e.message);}
  finally{busy=false;$('#pm-refresh').disabled=false;}
}
$('#pm-group').addEventListener('change',()=>void choose($('#pm-group').value));
$('#pm-editor').addEventListener('input',render);
$('#pm-refresh').onclick=()=>void refresh();
$('#pm-clear').onclick=()=>{document.querySelectorAll('[data-budget]').forEach(x=>x.value='');render();};
$('#pm-export').onclick=()=>{
  render();if(!quote?.total||!loaded)return;
  const snapshot={version:1,type:'pm-amm-devnet-plan',...quote,sourceSlot:loaded.slot,fetchedAt:new Date(loaded.fetchedAt).toISOString(),quoteMethod:'Official pm-AMM helper model, accrued reserves, 2% swap fee included',notIncluded:['network fees','ATA rent','program simulation','execution guarantee'],resolution:'group authority, manual, no oracle',walletRequired:false};
  exportText=JSON.stringify(snapshot,null,2);$('#pm-plan-json').textContent=exportText;$('#pm-save-state').textContent='';$('#pm-plan-dialog').showModal();
};
$('#pm-plan-close').onclick=()=>$('#pm-plan-dialog').close();
$('#pm-plan-save').onclick=async()=>{try{const result=await exportDocument(exportText,'parallel-solana-plan.json','application/json');$('#pm-save-state').textContent=result==='cancelled'?'已取消保存。':'已请求保存或分享；也可以直接复制上方 JSON。';}catch(e){$('#pm-save-state').textContent='保存失败：'+e.message+'。可直接复制上方 JSON。';}};
function walletUI(){const w=getWalletState();$('#pm-wallet-state').textContent=w.address?`${w.connected?'Phantom 已授权':'仅观察，未授权'} · ${w.address} · ${w.balance===null?'余额待查询':num(Number(w.balance)/1e9,6)+' SOL'}`:'未连接钱包；报价与计划无需钱包。';if(w.error)$('#pm-wallet-error').textContent=w.error;}
$('#pm-observe').onclick=async()=>{try{$('#pm-wallet-error').textContent='';await observeWallet($('#pm-address').value);walletUI();}catch(e){$('#pm-wallet-error').textContent=e.message;}};
$('#pm-connect').onclick=async()=>{try{$('#pm-wallet-error').textContent='';await connectPhantom();walletUI();}catch(e){$('#pm-wallet-error').textContent=e.message;}};
$('#pm-disconnect').onclick=()=>void disconnectWallet();
window.addEventListener('parallel-wallet',walletUI);
window.addEventListener('parallel-watch-request',e=>{$('#pm-wallet-details').open=true;$('#pm-address').value=e.detail.address;});
await initializeWallet();walletUI();
tradingUI=await initializeTradingUI({getGroup:()=>group,getLoaded:()=>loaded,getBuyValues:()=>[...document.querySelectorAll('[data-budget]')].map(x=>x.validity.badInput?'invalid':x.value),onConfirmed:async entry=>{if(entry.side==='buy'&&group?.address===entry.group){drafts.set(group.address,[]);document.querySelectorAll('[data-budget]').forEach(x=>x.value='');render();}await refresh();}});
$('#pm-wallet-open').onclick=()=>{$('#pm-wallet-details').open=true;$('#pm-wallet-details').scrollIntoView({behavior:'smooth',block:'center'});};
void refresh();
// Requote against elapsed time, but never refresh the editor underneath typing.
setInterval(()=>{if(document.visibilityState==='visible'&&loaded)render();},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&lastGood&&Date.now()-lastGood>90000){invalidate();error('返回页面后请刷新账户快照再试算。');}});
