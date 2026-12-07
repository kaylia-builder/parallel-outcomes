import { createTrading, fetchWalletAssets } from './trading.js';
import { associatedToken } from './trade-model.js';
import { COLLATERAL } from './pm-model.js';
import { devnetRpc, loadMarkets } from './pm-rpc.js';
import { getWalletState, signDevnetTransaction, refreshWalletBalance } from './wallet.js';
import { loadStoredAccount, storeAccount } from './native.js';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=(v,d=6)=>Number(v).toLocaleString('en-US',{maximumFractionDigits:d});
const raw=x=>n(Number(x)/1e6),sol=x=>n(Number(x)/1e9,9);
const KEY='parallel-devnet-trades-v1';
export async function initializeTradingUI({getGroup,getLoaded,getBuyValues,onConfirmed}){
  let assets=null,assetVersion=0,lastOwner=null,preview=null,preparing=false,polling=false,ready=false;
  const service=createTrading({rpc:devnetRpc,getWallet:getWalletState,sign:signDevnetTransaction,loadFresh:loadMarkets,storage:{get:()=>loadStoredAccount(KEY),set:value=>storeAccount(KEY,value)},onChange:()=>renderJournal()});
  const message=s=>$('#pm-trade-error').textContent=s;
  function controls(){const unavailable=!ready||preparing||service.getState().busy||!getLoaded();$('#pm-buy-preview').disabled=unavailable;$('#pm-sell-preview').disabled=unavailable||!assets;}
  async function renderAssets(){
    const loaded=getLoaded(),owner=getWalletState().address,version=assetVersion;
    if(!owner||!assets||assets.owner!==owner){$('#pm-assets').textContent='连接或观察钱包后，显示真实测试币和结果份额。';$('#pm-holdings').innerHTML='';return;}
    const collateralAta=await associatedToken(owner,COLLATERAL);
    $('#pm-assets').textContent=`Devnet SOL ${sol(assets.sol)} · 可用 mUSDC ${raw(assets.byAddress.get(collateralAta)||0n)} · 查询 ${new Date(assets.checkedAt).toLocaleTimeString('zh-CN',{hour12:false})}`;
    if(!loaded)return;
    const group=getGroup(),rows=await Promise.all(loaded.markets.map(async m=>({m,yes:assets.byAddress.get(await associatedToken(owner,m.yesMint))||0n,no:assets.byAddress.get(await associatedToken(owner,m.noMint))||0n})));
    if(version!==assetVersion||getGroup()?.address!==group.address||getWalletState().address!==owner)return;
    $('#pm-holdings').innerHTML=rows.map(({m,yes,no},i)=>`<div class="pm-holding"><div><strong>${esc(m.name)}</strong><span>YES ${raw(yes)} · NO ${raw(no)}</span></div><label>卖出 YES 份额<input data-sell="${i}" type="number" min="0" max="${Number(yes)/1e6}" step="0.000001" placeholder="0" inputmode="decimal" aria-label="卖出 ${esc(m.name)} YES 份额"></label></div>`).join('');
    controls();
  }
  async function refreshAssets(){
    const owner=getWalletState().address,version=++assetVersion;
    if(!owner){assets=null;await renderAssets();controls();return;}
    $('#pm-assets').textContent='正在读取真实钱包余额…';
    try{const next=await fetchWalletAssets(devnetRpc,owner);if(version!==assetVersion||owner!==getWalletState().address)return;assets=next;await renderAssets();}
    catch(e){if(version!==assetVersion)return;assets=null;$('#pm-assets').textContent='余额查询失败，不能假定为 0：'+e.message;$('#pm-holdings').innerHTML='';}controls();
  }
  function renderJournal(){
    if(!$('#pm-trades'))return;
    const {journal,busy}=service.getState(),owner=getWalletState().address;
    const list=journal.filter(x=>x.owner===owner).slice().reverse();
    $('#pm-trades').innerHTML=list.length?list.map(x=>`<article class="pm-trade-record"><div><strong>${esc(x.groupName)} · ${x.side==='buy'?'买入':'卖出'} ${x.legs.length} 个结果</strong><span>${esc({pending:'待确认',confirmed:'已确认',failed:'执行失败',expired:'已过期'}[x.state])}</span></div><p>${esc(x.message||'正在广播 / 查询链上状态')}</p><a href="https://explorer.solana.com/tx/${encodeURIComponent(x.signature)}?cluster=devnet" target="_blank" rel="noopener">${esc(x.signature.slice(0,12))}… · Explorer</a>${x.state==='pending'?`<button data-check="${esc(x.signature)}" ${busy?'disabled':''}>检查确认状态</button>`:''}${x.chain?`<small>slot ${esc(x.chain.slot)} · 实际网络费 ${sol(x.chain.fee)} SOL</small>`:''}</article>`).join(''):'<p class="pm-muted">此设备尚无该钱包的交易记录。状态以链上确认为准。</p>';
    document.querySelectorAll('[data-check]').forEach(b=>b.onclick=()=>void checkPending(b.dataset.check));controls();
  }
  async function checkPending(signature){
    if(polling)return;polling=true;
    try{const entry=await service.check(signature);if(entry.state==='confirmed'){await refreshAssets();void refreshWalletBalance().catch(()=>{});await onConfirmed(entry);}}
    catch(e){message('确认状态查询失败，仍不能重复下单：'+e.message);}
    finally{polling=false;renderJournal();}
  }
  async function prepare(side){
    if(preparing)return;preparing=true;controls();message('正在刷新市场、核对资金并模拟交易…');preview=null;
    const chosen=getGroup();
    try{
      if(!chosen)throw new Error('请先加载市场');
      const values=side==='buy'?getBuyValues():[...document.querySelectorAll('[data-sell]')].map(x=>x.validity.badInput?'invalid':x.value);
      const order=await service.prepare({group:chosen,values,side,slippageBps:Number($('#pm-slippage').value)});
      if(getGroup()?.address!==chosen.address)throw new Error('市场已切换，请重新预览');
      preview=order;message('');
      $('#pm-order-body').innerHTML=`<p><strong>${esc(order.groupName)}</strong></p><p>Solana Devnet · ${side==='buy'?'用测试 mUSDC 买入 YES':'卖出 YES 换回测试 mUSDC'} · ${order.legs.length} 个结果在同一笔交易中完成，任何一腿失败整笔回滚。</p><div class="pm-order-legs">${order.legs.map(l=>`<div><strong>${esc(l.name)}</strong><span>投入 ${raw(l.amount)} ${side==='buy'?'mUSDC':'YES'} → 预计 ${raw(l.out)} ${side==='buy'?'YES':'mUSDC'}</span><span>最少收到 ${raw(l.minOut)} ${side==='buy'?'YES':'mUSDC'} · 协议费 ${raw(l.fee)} mUSDC</span><small>市场 vault：${esc(l.vault)}</small></div>`).join('')}</div><p>网络费 ${sol(order.networkFee)} SOL；新建 ${order.missingAccounts} 个关联 token 账户，租金合计 ${sol(order.accountRent)} SOL。费用支付者：<code>${esc(order.owner)}</code></p><p>滑点 ${n(order.slippageBps/100)}%；已模拟通过，消耗 ${order.simulation.units.toLocaleString()} CU；交易 ${order.byteLength} / 1232 字节。slot ${order.sourceSlot}。</p><p>报价只在当前状态有效。每个结果的市场裁定仍由其组 authority 控制。</p>`;
      $('#pm-order-state').textContent='模拟通过，尚未请求签名。';$('#pm-order-confirm').disabled=!getWalletState().connected;
      $('#pm-order-dialog').showModal();
      if(!getWalletState().connected)$('#pm-order-state').textContent='观察地址不能签名，请先用同一个 Phantom 钱包授权连接。';
    }catch(e){message(e.message);if(!getWalletState().address)$('#pm-wallet-details').open=true;}
    finally{preparing=false;controls();}
  }
  $('#pm-order-confirm').onclick=async()=>{
    if(!preview)return;$('#pm-order-confirm').disabled=true;$('#pm-order-state').textContent='请在 Phantom 审核并确认这笔 Devnet 交易；拒绝不会广播。';
    try{const entry=await service.execute(preview);preview=null;$('#pm-order-state').textContent=entry.message||'签名已保存，等待链上确认';if(entry.state==='confirmed'){await refreshAssets();void refreshWalletBalance().catch(()=>{});await onConfirmed(entry);}}
    catch(e){$('#pm-order-state').textContent=e.message;}
    finally{renderJournal();}
  };
  $('#pm-order-close').onclick=()=>{$('#pm-order-dialog').close();if(!service.getState().busy)preview=null;};
  $('#pm-buy-preview').onclick=()=>void prepare('buy');$('#pm-sell-preview').onclick=()=>void prepare('sell');
  $('#pm-assets-refresh').onclick=()=>void refreshAssets();
  window.addEventListener('parallel-wallet',()=>{const owner=getWalletState().address;if(owner!==lastOwner){lastOwner=owner;preview=null;assets=null;$('#pm-order-confirm').disabled=true;$('#pm-order-state').textContent='钱包已变化，请重新预览。';void refreshAssets();}renderJournal();});
  try{await service.init();ready=true;}catch(e){message(e.message);}
  lastOwner=getWalletState().address;await refreshAssets();renderJournal();
  setInterval(()=>{
    if(document.visibilityState!=='visible')return;
    const entry=service.getState().journal.find(x=>x.owner===getWalletState().address&&x.state==='pending');if(entry&&!service.getState().busy)void checkPending(entry.signature);
    if(preview&&!service.getState().busy){const left=Math.max(0,Math.ceil((20000-(Date.now()-preview.preparedAt))/1000));$('#pm-order-expiry').textContent=`预览剩余 ${left} 秒，过期需关闭后重新预览`;if(!left)$('#pm-order-confirm').disabled=true;}
  },5000);
  return {marketChanged:()=>{preview=null;$('#pm-holdings').innerHTML='';void renderAssets();controls();},refreshAssets};
}
