import {loadGroups,loadMarkets,loadMarketBook,devnetRpc} from './pm-rpc.js';
import {PROGRAM,COLLATERAL,decodeAccount,isOpenGroup} from './pm-model.js';
import {marketState} from './vendor/pm-helpers.ts';
import {initializeNative,exportDocument,loadStoredAccount,storeAccount} from './native.js';
import {initializeWallet,getWalletState,observeWallet,connectPhantom,disconnectWallet,signDevnetTransaction,refreshWalletBalance} from './wallet.js';
import {createTrading,fetchWalletAssets} from './trading.js';
import {associatedToken} from './trade-model.js';
import {JOURNAL_KEY} from './trade-journal.js';
import {portfolioScenarios,claimable,actualTokenChanges} from './portfolio-model.js';
import {routeFromHash} from './navigation.js';
import {createAutoSync,singleFlight} from './auto-sync.js';
import {createBrowseUI} from './browse-ui.js';
import {SOURCES} from './market-sources.js';
import {createBrokerUI} from './broker-ui.js';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=(v,d=4)=>Number(v).toLocaleString('en-US',{maximumFractionDigits:d}),raw=v=>n(Number(v)/1e6,6),sol=v=>n(Number(v)/1e9,9),signed=v=>(Number(v)>0?'+':'')+n(v,6);
const date=t=>new Date(t).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const explorer=(kind,key)=>`https://explorer.solana.com/${kind}/${encodeURIComponent(key)}?cluster=devnet`;
const link=(kind,key,label)=>`<a href="${explorer(kind,key)}" target="_blank" rel="noopener">${esc(label)} ↗</a>`;
const empty=(title,text,wallet=false)=>`<div class="empty-state"><h2>${esc(title)}</h2><p>${esc(text)}</p>${wallet?'<a href="#/wallet">前往钱包</a>':''}</div>`;
const status=g=>g.resolved?'resolved':g.endTs.toNumber()*1000<=Date.now()?'awaiting':'open';
const statusText=s=>({open:'交易中',awaiting:'待裁定',resolved:'已裁定'}[s]);
const sideName=s=>({buy:'买入',sell:'卖出',claim:'领取',setup:'准备账户'}[s]||s);
let groups=[],group=null,loaded=null,assets=null,holdings=new Map(),book=null,routeVersion=0,assetVersion=0,side='buy',tokenSide='yes',preview=null,preparing=false,ready=false,polling=false,lastOwner=null,exportData=null,catalogFetchedAt=null,sync=null,lastCatalogStatus=null;
const drafts=new Map();
const draftKey=()=>`${group?.address}:${side}:${tokenSide}`;
const values=()=>all('[data-amount]').map(x=>x.validity.badInput?'invalid':x.value);
const setError=(id,message)=>$(id).textContent=message||'';
const notify=text=>{$('#app-notice').hidden=!text;$('#app-notice').textContent=text||'';};
const balanceBox=(title,value,unit='')=>`<div class="balance-box"><span>${esc(title)}</span><strong>${esc(value)}<small>${esc(unit)}</small></strong></div>`;
async function loadFresh(g,opts){const raw=await devnetRpc('getMultipleAccounts',[[g.address]]);if(!raw?.value?.[0])throw new Error('结果组账户不存在');const freshGroup=decodeAccount({pubkey:g.address,account:raw.value[0]},'GroupMarket');return {...await loadMarkets(freshGroup,opts),group:freshGroup};}
const service=createTrading({rpc:devnetRpc,getWallet:getWalletState,sign:signDevnetTransaction,loadFresh,storage:{get:()=>loadStoredAccount(JOURNAL_KEY),set:value=>storeAccount(JOURNAL_KEY,value)},onChange:()=>{renderActivity();updateTradeControls();}});
all('[data-page]').forEach(x=>x.hidden=x.dataset.page!==routeFromHash(location.hash).page);
await initializeNative();
const browse=createBrowseUI();
const brokerUI=createBrokerUI();
const selectedSource=()=>$('#market-source').value;
const refreshCatalog=()=>selectedSource()==='pm'?refreshGroups():browse.refreshCatalog();
function updateTradeControls(){
  const ok=ready&&navigator.onLine!==false&&!preparing&&!service.getState().busy&&group&&loaded&&isOpenGroup(group,Math.floor(Date.now()/1000));
  $('#trade-preview').disabled=!ok;$('#trade-preview').textContent=`预览${sideName(side)} ${tokenSide.toUpperCase()}`;
  $('#trade-export').disabled=!loaded||!isOpenGroup(group,Math.floor(Date.now()/1000));
}
function renderMarkets(){
  if(selectedSource()!=='pm'){browse.renderList();return;}
  const search=$('#market-search').value.toLowerCase().trim(),filter=$('#market-filter').value;
  const list=groups.filter(g=>(filter==='all'||status(g)===filter)&&g.name.toLowerCase().includes(search));
  $('#market-count').textContent=catalogFetchedAt?`${list.length} 个市场 · 更新 ${new Date(catalogFetchedAt).toLocaleTimeString('zh-CN',{hour12:false})}`:'正在同步市场…';
  if(!catalogFetchedAt){$('#market-list').innerHTML=empty('正在加载市场…','');return;}
  $('#market-list').innerHTML=list.length?list.map(g=>`<a class="market-card" href="#/trade/${g.address}"><div class="card-meta"><span class="tag ${status(g)}">pm-AMM · ${statusText(status(g))}</span><span>${g.legCount} 个结果</span></div><h2>${esc(g.name)}</h2><div class="card-bottom"><span>${g.resolved?'裁定已公布':'截止 '+date(g.endTs.toNumber()*1000)}</span><b>${g.resolved?'查看结果':'查看事件'} →</b></div></a>`).join(''):empty('没有匹配的市场','试试其他名称或市场状态。');
}
const refreshGroups=singleFlight(async()=>{
  $('#markets-refresh').disabled=true;setError('#market-error','');
  try{const data=await loadGroups({includeClosed:true});const verified=await loadMarketBook(data.groups);groups=verified.book.map(x=>x.group);book=verified;catalogFetchedAt=Date.now();renderMarkets();}
  catch(e){if(selectedSource()==='pm'){setError('#market-error','市场读取失败：'+e.message);if(!groups.length)$('#market-list').innerHTML=empty('暂时无法读取市场','请刷新重试。');}throw e;}
  finally{$('#markets-refresh').disabled=false;}
});
async function deriveHoldings(markets,nextAssets=assets){
  const map=new Map();if(!nextAssets)return map;
  await Promise.all(markets.map(async m=>{const yes=nextAssets.byAddress.get(await associatedToken(nextAssets.owner,m.yesMint))||0n,no=nextAssets.byAddress.get(await associatedToken(nextAssets.owner,m.noMint))||0n;
    if(yes>BigInt(Number.MAX_SAFE_INTEGER)||no>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('持仓数量超出显示精度');map.set(m.address,{yes:Number(yes),no:Number(no)});
  }));return map;
}
async function refreshAssets(){
  const owner=getWalletState().address,version=++assetVersion;
  if(!owner){assets=null;holdings=new Map();renderWallet();return;}
  try{const next=await fetchWalletAssets(devnetRpc,owner);if(owner!==getWalletState().address||version!==assetVersion)return;
    const markets=[...(loaded?.markets||[]),...(book?.book.flatMap(x=>x.markets)||[])];
    const nextHoldings=await deriveHoldings(markets,next);if(owner!==getWalletState().address||version!==assetVersion)return;
    next.availableCollateral=next.byAddress.get(await associatedToken(owner,COLLATERAL))||0n;
    if(owner!==getWalletState().address||version!==assetVersion)return;
    assets=next;holdings=nextHoldings;setError('#wallet-error','');renderWallet();if(loaded)renderTradeSummary(false);
  }catch(e){if(version!==assetVersion)return;assets=null;holdings=new Map();renderWallet();setError('#wallet-error','余额读取失败：'+e.message);throw e;}
}
function renderWallet(){
  const w=getWalletState();$('#header-wallet').textContent=w.address?w.address.slice(0,4)+'…'+w.address.slice(-4):'连接钱包';
  $('#wallet-mode').textContent=w.connected?'Phantom 已授权':w.address?'仅观察':'未连接';$('#wallet-address').textContent=w.address||'尚未连接钱包';
  $('#wallet-disconnect').disabled=!w.address;$('#wallet-refresh').disabled=!w.address;
  $('#wallet-balances').innerHTML=assets&&assets.owner===w.address?balanceBox('SOL 余额',sol(assets.sol),'SOL')+balanceBox('可用余额',raw(assets.availableCollateral||0n),'mUSDC'):balanceBox('SOL 余额','—','SOL')+balanceBox('可用余额','—','mUSDC');
  if(w.error)setError('#wallet-error',w.error);
}
async function openTrade(address,version){
  const chosen=groups.find(g=>g.address===address);group=chosen||null;loaded=null;preview=null;updateTradeControls();
  if(!chosen){$('#trade-title').textContent='未找到这个事件';$('#trade-message').hidden=false;$('#trade-message').textContent='请返回市场列表，选择一个有效事件。';$('.trade-layout').hidden=true;return;}
  $('#trade-title').textContent=chosen.name;$('#trade-meta').textContent='正在读取市场账户…';$('.trade-layout').hidden=true;setError('#trade-error','');
  try{const snapshot=await loadFresh(chosen,{allowClosed:true});if(version!==routeVersion)return;
    group=snapshot.group;loaded=snapshot;groups=groups.map(g=>g.address===group.address?group:g);
    if(book)book.book=book.book.map(x=>x.group.address===group.address?{group,markets:loaded.markets}:x);
    holdings=await deriveHoldings(snapshot.markets);if(version!==routeVersion)return;renderTrade();
  }catch(e){if(version!==routeVersion)return;$('#trade-message').hidden=false;$('#trade-message').textContent='市场读取失败：'+e.message;}
}
function renderTrade(){
  if(!group||!loaded)return;
  const state=status(group),open=state==='open';$('#trade-status').textContent=`${statusText(state)} · ${group.legCount} 个结果`;$('#trade-title').textContent=group.name;$('#trade-meta').textContent=`截止 ${date(group.endTs.toNumber()*1000)}`;
  $('#trade-message').hidden=open;$('#trade-message').innerHTML=group.resolved?`此事件已裁定。${group.winningLeg===255?'事件取消，所有结果按 NO 裁定。':'胜出：'+esc(loaded.markets[group.winningLeg]?.name||'未知结果')} <a href="#/portfolio">前往持仓领取</a>`:'已到期 · 等待裁定';$('.trade-layout').hidden=!open;
  $('#trade-sources').innerHTML=link('address',group.address,'结果组')+link('address',group.authority,'裁定 authority')+link('address',PROGRAM,'程序')+loaded.markets.map(m=>link('address',m.address,m.name)).join('');
  all('[data-side]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.side===side)));all('[data-token]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.token===tokenSide)));
  if(!open){updateTradeControls();return;}
  const saved=drafts.get(draftKey())||[];
  $('#trade-legs').innerHTML=loaded.markets.map((m,i)=>{const h=holdings.get(m.address),price=marketState(m,Math.floor(Date.now()/1000)).price;return `<div class="trade-leg"><div class="leg-top"><h3>${esc(m.name)}</h3><span class="leg-price" data-leg-price="${i}">${n((tokenSide==='yes'?price:1-price)*100,2)}%</span></div><label>${side==='buy'?'投入 · mUSDC':'卖出 · '+tokenSide.toUpperCase()}<input data-amount="${i}" type="number" min="0" max="10000" step="0.000001" inputmode="decimal" aria-label="${esc(m.name)} ${sideName(side)}金额" placeholder="0" value="${esc(saved[i]||'')}"></label><div class="leg-details"><span data-leg-output="${i}">预计收到 —</span><span data-leg-holding="${i}">${assets?`持有 ${raw(h?.[tokenSide]||0)} ${tokenSide.toUpperCase()}`:'未连接钱包'}</span></div></div>`;}).join('');
  $('#trade-snapshot').textContent=`更新 ${new Date(loaded.fetchedAt).toLocaleTimeString('zh-CN',{hour12:false})}`;renderTradeSummary();updateTradeControls();
}
// Update quote text only: never replace focused amount inputs during background sync.
const syncTrade=singleFlight(async()=>{
  const route=routeFromHash(location.hash),version=routeVersion,selected=group;
  if(route.page!=='trade'||!selected||preparing||service.getState().busy||$('#order-dialog').open)return;
  const next=await loadFresh(selected,{allowClosed:true}),nextHoldings=await deriveHoldings(next.markets);
  if(version!==routeVersion||group?.address!==selected.address||preparing||service.getState().busy||$('#order-dialog').open)return;
  group=next.group;loaded=next;holdings=nextHoldings;
  groups=groups.map(g=>g.address===group.address?group:g);
  if(book)book.book=book.book.map(x=>x.group.address===group.address?{group,markets:loaded.markets}:x);
  if(!isOpenGroup(group,Math.floor(Date.now()/1000))){drafts.set(draftKey(),values());renderTrade();return;}
  loaded.markets.forEach((m,i)=>{const price=marketState(m,Math.floor(Date.now()/1000)).price,h=holdings.get(m.address);
    const label=$(`[data-leg-price="${i}"]`),balance=$(`[data-leg-holding="${i}"]`);
    if(label)label.textContent=n((tokenSide==='yes'?price:1-price)*100,2)+'%';
    if(balance)balance.textContent=assets?`持有 ${raw(h?.[tokenSide]||0)} ${tokenSide.toUpperCase()}`:'未连接钱包';
  });
  $('#trade-snapshot').textContent=`更新 ${new Date(loaded.fetchedAt).toLocaleTimeString('zh-CN',{hour12:false})}`;if($('#trade-error').textContent.startsWith('更新失败'))setError('#trade-error','');renderTradeSummary(false);updateTradeControls();
});
function currentScenario(){
  if(!loaded||!group||!isOpenGroup(group,Math.floor(Date.now()/1000)))throw new Error('事件已到期，请刷新市场');
  if(Date.now()-loaded.fetchedAt>90000)throw new Error('报价已过期，请刷新');
  if(getWalletState().address&&!assets)throw new Error('请刷新钱包余额');
  return portfolioScenarios(group,loaded.markets,holdings,values(),{side,tokenSide});
}
function renderTradeSummary(clearError=true){
  if(!loaded||!isOpenGroup(group,Math.floor(Date.now()/1000)))return;
  const inputs=values();drafts.set(draftKey(),inputs);
  try{const quote=currentScenario();if(clearError&&!preparing)setError('#trade-error','');
    quote.legs.forEach((l,i)=>{$(`[data-leg-output="${i}"]`).textContent=`预计收到 ${l.amount?raw(l.out):'—'} ${side==='buy'?tokenSide.toUpperCase():'mUSDC'}`;});
    $('#trade-summary').innerHTML=`<div><span>${side==='buy'?'本次投入':'预计收回'}</span><strong>${n(Math.abs(quote.cashDelta),6)} <small>mUSDC</small></strong></div><div><span>已含协议费</span><strong>${n(quote.totalFee,6)} <small>mUSDC</small></strong></div>`;
    $('#trade-scenarios').innerHTML=quote.scenarios.map(r=>`<article class="scenario-row"><div><span>${esc(r.name)} 胜出</span><strong class="${r.change<0?'loss':'gain'}">${signed(r.change)}</strong></div><div class="scenario-numbers"><span>结算价值 ${n(r.before,6)} → ${n(r.after,6)}</span><span>预计变化 · mUSDC</span></div></article>`).join('');
    $('#scenario-note').textContent=assets?'含已有持仓 · 不含网络费':'零持仓试算 · 不含网络费';
  }catch(e){setError('#trade-error',e.message);$('#trade-summary').innerHTML='';$('#trade-scenarios').innerHTML='<p class="panel-note">请检查金额或刷新报价。</p>';}
}
async function renderPortfolio(){
  const owner=getWalletState().address,version=routeVersion;setError('#portfolio-error','');
  if(!owner){$('#portfolio-summary').innerHTML='';$('#portfolio-list').innerHTML=empty('还没有连接钱包','连接钱包查看持仓。',true);return;}
  $('#portfolio-list').innerHTML=empty('加载持仓…','');$('#portfolio-refresh').disabled=true;
  try{
    await refreshAssets();if(version!==routeVersion||owner!==getWalletState().address)return;
    if(!book)book=await loadMarketBook(groups);if(version!==routeVersion||owner!==getWalletState().address)return;
    holdings=await deriveHoldings(book.book.flatMap(x=>x.markets));
    const owned=book.book.filter(({markets})=>markets.some(m=>{const h=holdings.get(m.address);return h?.yes||h?.no;}));
    const total=owned.reduce((n,{group:g,markets})=>n+claimable(g,markets,holdings).reduce((v,l)=>v+l.amount,0),0);
    $('#portfolio-summary').innerHTML=balanceBox('可用余额',raw(assets.availableCollateral||0n),'mUSDC')+balanceBox('持仓事件',owned.length,'个')+balanceBox('已裁定可领取',raw(total),'mUSDC');
    $('#portfolio-list').innerHTML=owned.length?owned.map(({group:g,markets})=>{const claims=claimable(g,markets,holdings);return `<article class="panel position-group"><div class="panel-head"><div><span class="tag ${status(g)}">${statusText(status(g))}</span><h2>${esc(g.name)}</h2></div><a href="#/trade/${g.address}">${status(g)==='open'?'前往交易':'查看结果'} →</a></div>${markets.map((m,i)=>{const h=holdings.get(m.address);if(!h?.yes&&!h?.no)return '';const claim=claims.find(x=>x.index===i);return `<div class="position-row"><h3>${esc(m.name)}</h3><p>YES ${raw(h.yes)} · NO ${raw(h.no)}${claim?' · 可领取 '+raw(claim.amount)+' mUSDC':''}</p>${claim?`<button data-claim-group="${g.address}" data-claim-index="${i}">预览领取</button>`:''}</div>`;}).join('')}<p class="position-foot">${g.resolved?'已裁定 · 可领取获胜份额':status(g)==='awaiting'?'已到期 · 等待裁定':'交易中'}</p></article>`;}).join(''):empty('暂无持仓','选择市场，开始第一笔交易。');
    const knownMints=new Set(book.book.flatMap(x=>x.markets.flatMap(m=>[m.yesMint,m.noMint])));
    const unmatched=[...assets.tokens].filter(([mint,amount])=>mint!==COLLATERAL&&amount>0n&&!knownMints.has(mint));
    if(unmatched.length)setError('#portfolio-error',`另有 ${unmatched.length} 种 token 未匹配到此应用支持的结果市场，未计入上述持仓。`);
  }catch(e){if(version!==routeVersion)return;$('#portfolio-summary').innerHTML='';$('#portfolio-list').innerHTML=empty('持仓读取失败','请刷新重试。');setError('#portfolio-error',e.message);}
  finally{$('#portfolio-refresh').disabled=false;}
}
function renderActivity(){
  if(!$('#activity-list'))return;
  const owner=getWalletState().address,filter=$('#activity-filter').value;
  if(!owner){$('#activity-list').innerHTML=empty('连接钱包后查看记录','连接钱包查看记录。',true);return;}
  const items=service.getState().journal.filter(x=>x.owner===owner&&(filter==='all'||x.state===filter)).slice().reverse();
  $('#activity-list').innerHTML=items.length?items.map(x=>{const changes=actualTokenChanges(x),cash=changes?.get(COLLATERAL);return `<article class="activity-card"><div class="record-head"><div><h2>${esc(x.groupName)} · ${sideName(x.side)} ${x.side==='setup'?(x.setupAccounts?.length||0)+' 个账户':x.legs.length+' 个结果'}</h2><small>${esc(date(x.createdAt))}</small></div><span class="tag ${x.state==='pending'?'awaiting':''}">${esc({pending:'待确认',confirmed:'已确认',failed:'执行失败',expired:'已过期'}[x.state])}</span></div><p class="record-message">${esc(x.message||'正在核对链上状态')}</p>${changes?`<div class="fill-list">${cash!==undefined?`<span>实际 mUSDC 变化 ${signed(Number(cash)/1e6)}</span>`:''}${x.legs.map(l=>{const mint=l.tokenSide==='no'?l.noMint:l.yesMint,delta=changes.get(mint);return delta!==undefined?`<span>${esc(l.name)} · ${(l.tokenSide||'yes').toUpperCase()} ${signed(Number(delta)/1e6)}</span>`:'';}).join('')}<span>网络费 ${sol(x.chain.fee)} SOL · slot ${x.chain.slot}</span></div>`:''}<div class="source-links">${link('tx',x.signature,x.signature.slice(0,12)+'…')}${x.state==='pending'?`<button class="text-button" data-check="${esc(x.signature)}">检查确认状态</button>`:''}</div></article>`;}).join(''):empty('暂无交易记录','');
}
function showExport(value,name){exportData={text:JSON.stringify(value,null,2),name};$('#export-json').textContent=exportData.text;$('#export-state').textContent='';$('#export-dialog').showModal();}
async function prepareOrder(kind,claimGroup=null,index=null){
  if(preparing||service.getState().busy)return;preparing=true;preview=null;updateTradeControls();
  const g=claimGroup||group,owner=getWalletState().address,page=routeFromHash(location.hash).page,errorId=page==='portfolio'?'#portfolio-error':'#trade-error';
  setError(errorId,'正在核对资金并模拟交易…');
  try{
    if(!g)throw new Error('请选择市场');
    const vals=kind==='claim'?Array.from({length:g.legCount},(_,i)=>i===index):values();
    const order=await service.prepare({group:g,values:vals,side:kind,tokenSide,slippageBps:Number($('#trade-slippage').value)});
    if(owner!==getWalletState().address)throw new Error('钱包已切换，请重新预览');
    preview=order;setError(errorId,'');$('#order-title').textContent=`确认${sideName(order.side)}`;
    $('#order-confirm').textContent=order.side==='setup'?'确认准备账户':'确认并签名';
    if(order.side==='setup'){
      $('#order-body').innerHTML=`<p><strong>${esc(order.groupName)}</strong></p><p class="order-network">Solana Devnet · 账户准备</p><p>先创建 ${order.missingAccounts} 个交易账户。此步骤不买卖份额，不扣 mUSDC。</p>${order.setupAccounts.map(a=>`<div class="dialog-leg"><strong>${esc(a.name)}</strong></div>`).join('')}<p>网络费 ${sol(order.networkFee)} SOL · 账户租金 ${sol(order.accountRent)} SOL。</p><p>费用支付者 <code>${esc(order.owner)}</code></p><p>准备确认后，金额草稿会保留。请重新预览组合；实际订单仍在同一笔原子交易中执行。</p><details class="wallet-help"><summary>交易详情</summary><p>计算量 ${order.simulation.units.toLocaleString()} CU · ${order.byteLength}/1232 字节 · slot ${order.sourceSlot}</p></details>`;
    }else{
    $('#order-body').innerHTML=`<p><strong>${esc(order.groupName)}</strong></p><p class="order-network">Solana Devnet · mUSDC</p><p>${kind==='claim'?'按已公布裁定领取。获胜份额按 1:1 兑付，下面列出的 YES 和 NO 都会销毁；清空的结果账户可能关闭并退回租金。':`${order.legs.length} 个结果 · 原子组合`}</p>${order.legs.map(l=>`<div class="dialog-leg"><strong>${esc(l.name)}</strong>${kind==='claim'?`<span>销毁 YES ${raw(l.burnYes)} + NO ${raw(l.burnNo)}</span><span>预计领取 ${raw(l.out)} mUSDC</span>`:`<span>投入 ${raw(l.amount)} ${kind==='buy'?'mUSDC':l.tokenSide.toUpperCase()} → 预计 ${raw(l.out)} ${kind==='buy'?l.tokenSide.toUpperCase():'mUSDC'}</span><span>最少收到 ${raw(l.minOut)} · 已含协议费 ${raw(l.fee)} mUSDC</span>`}</div>`).join('')}<p>网络费 ${sol(order.networkFee)} SOL · 新建 ${order.missingAccounts} 个账户，租金 ${sol(order.accountRent)} SOL。</p><p>费用支付者 <code>${esc(order.owner)}</code></p><p>${kind==='claim'?'':'滑点 '+n(order.slippageBps/100)+'% · '}检查通过</p><details class="wallet-help"><summary>交易详情</summary><p>计算量 ${order.simulation.units.toLocaleString()} CU · ${order.byteLength}/1232 字节 · slot ${order.sourceSlot}</p><p>任一结果执行失败，整笔交易回滚；网络费可能扣除。</p></details>`;
    }
    $('#order-state').textContent=getWalletState().connected?'在 Phantom 中确认。':'只读模式，请连接同一钱包。';$('#order-expiry').textContent='预览有效 20 秒';$('#order-confirm').disabled=!getWalletState().connected;$('#order-dialog').showModal();
  }catch(e){setError(errorId,e.message);if(!getWalletState().address)notify('请先连接钱包。');}
  finally{preparing=false;updateTradeControls();}
}
async function afterConfirmation(entry){
  const prefix=entry.side==='setup'?'账户准备已确认，草稿已保留，请重新预览组合。':`${sideName(entry.side)}交易已在链上确认。`;
  notify(prefix+' 正在刷新余额与市场。');
  if(entry.side!=='setup'&&group?.address===entry.group){drafts.delete(`${group.address}:${entry.side}:${entry.tokenSide||'yes'}`);}
  try{await refreshAssets();await refreshGroups();await navigate(false);notify(prefix+' 余额已更新。');}catch(e){notify(prefix+' 部分数据刷新失败，请手动刷新：'+e.message);}
  void refreshWalletBalance().catch(()=>{});
}
async function checkPending(signature){
  if(polling||service.getState().busy)return;polling=true;
  try{const wasPending=service.getState().journal.find(x=>x.signature===signature)?.state==='pending';const entry=await service.check(signature);if(wasPending&&entry.state==='confirmed')await afterConfirmation(entry);renderActivity();}
  catch(e){setError('#activity-error','确认查询失败，仍保留防重复下单保护：'+e.message);}
  finally{polling=false;}
}
function updateSourceHeader(){
  const route=routeFromHash(location.hash),source=['markets','browse'].includes(route.page)?selectedSource():'pm',meta=SOURCES[source],tag=$('.network-label');
  $('#network-name').textContent=source==='pm'?'Solana · pm-AMM':meta.name;
  tag.textContent=source==='pm'?'Devnet':'只读';tag.title=meta.network+' · '+meta.asset;if(source==='pm')tag.href='#/wallet';else tag.removeAttribute('href');
  const offline=navigator.onLine===false;$('#connection-dot').classList.toggle('offline',offline);
  if(route.page==='broker'){$('#network-name').textContent=route.source==='kalshi'?'Kalshi':'Polymarket';tag.textContent=route.source==='kalshi'?'Demo':'实盘';tag.title=route.source==='kalshi'?'模拟 USD':'Polymarket · pUSD';tag.removeAttribute('href');}
  const key=route.page==='browse'?'source-detail':route.page==='trade'?'quote':source==='pm'?'catalog':'sources',delayed=sync?.getState(key)?.failures>0;
  $('#sync-state').textContent=offline?'离线 · 上次数据':route.page==='broker'?'独立平台账户':delayed?'更新延迟 · 重试中':'自动同步';
  for(const o of $('#market-filter').options)o.disabled=source!=='pm'&&!['open','all'].includes(o.value);
}
async function navigate(scroll=true){
  const route=routeFromHash(location.hash),version=++routeVersion;
  if(!service.getState().busy&&$('#order-dialog').open){$('#order-dialog').close();preview=null;}
  all('[data-page]').forEach(x=>x.hidden=x.dataset.page!==route.page);all('[data-nav]').forEach(x=>{if(x.dataset.nav===route.page||(['trade','browse'].includes(route.page)&&x.dataset.nav==='markets')||(route.page==='broker'&&x.dataset.nav==='wallet'))x.setAttribute('aria-current','page');else x.removeAttribute('aria-current');});
  if(route.page==='browse')$('#market-source').value=route.source;
  if(route.page==='trade')$('#market-source').value='pm';
  updateSourceHeader();
  document.title=`${{markets:'市场',trade:'交易',browse:'行情',broker:'平台交易',portfolio:'持仓',activity:'记录',wallet:'钱包'}[route.page]} · 平行`;
  if(scroll)window.scrollTo({top:0,behavior:'instant'});
  if(route.page==='trade')await openTrade(route.market,version);
  else if(route.page==='browse')await browse.open(route);
  else if(route.page==='broker')await brokerUI.open(route);
  else if(route.page==='portfolio')await renderPortfolio();
  else if(route.page==='wallet')renderWallet();
  else if(route.page==='activity'){await service.init();renderActivity();}
  else renderMarkets();
}
$('.skip').onclick=e=>{e.preventDefault();$('#main').focus();$('#main').scrollIntoView({block:'start'});};
$('#markets-refresh').onclick=()=>void refreshCatalog().catch(()=>{});$('#market-search').oninput=renderMarkets;$('#market-filter').onchange=renderMarkets;
$('#market-source').onchange=()=>{setError('#market-error','');$('#market-search').value='';$('#market-filter').value='open';updateSourceHeader();renderMarkets();void refreshCatalog().catch(()=>{});};
$('#trade-legs').oninput=renderTradeSummary;$('#trade-refresh').onclick=()=>void (async()=>{try{await refreshAssets();await refreshGroups();await navigate(false);}catch(e){setError('#trade-error',e.message);}})();
all('[data-side]').forEach(b=>b.onclick=()=>{drafts.set(draftKey(),values());side=b.dataset.side;preview=null;renderTrade();});all('[data-token]').forEach(b=>b.onclick=()=>{drafts.set(draftKey(),values());tokenSide=b.dataset.token;preview=null;renderTrade();});
$('#trade-clear').onclick=()=>{all('[data-amount]').forEach(x=>x.value='');renderTradeSummary();};$('#trade-preview').onclick=()=>void prepareOrder(side);
$('#trade-export').onclick=()=>{try{const plan=currentScenario();showExport({version:2,kind:'devnet-portfolio-plan',cluster:'devnet',group:group.address,groupName:group.name,side,tokenSide,sourceSlot:loaded.slot,fetchedAt:new Date(loaded.fetchedAt).toISOString(),wallet:getWalletState().address,...plan,execution:false,excludes:['historical cost basis','network fee','account rent']},'parallel-plan.json');}catch(e){setError('#trade-error',e.message);}};
$('#portfolio-refresh').onclick=()=>void (async()=>{book=null;try{await refreshGroups();}catch(e){setError('#portfolio-error',e.message);return;}await renderPortfolio();})();
$('#portfolio-list').onclick=e=>{const b=e.target.closest('[data-claim-group]');if(b)void prepareOrder('claim',groups.find(g=>g.address===b.dataset.claimGroup),Number(b.dataset.claimIndex));};
$('#activity-filter').onchange=renderActivity;$('#activity-list').onclick=e=>{const b=e.target.closest('[data-check]');if(b)void checkPending(b.dataset.check);};
$('#activity-refresh').onclick=()=>void (async()=>{try{await service.init();const list=service.getState().journal.filter(x=>x.owner===getWalletState().address&&(x.state==='pending'||(x.state==='confirmed'&&!x.chain)));if(!list.length)notify('本设备交易记录已更新，没有待确认交易。');for(const x of list)await checkPending(x.signature);}catch(e){setError('#activity-error',e.message);}})();
$('#activity-export').onclick=()=>showExport({cluster:'devnet',owner:getWalletState().address,transactions:service.getState().journal.filter(x=>x.owner===getWalletState().address)},'parallel-transactions.json');
$('#wallet-connect').onclick=()=>void (async()=>{setError('#wallet-error','');$('#wallet-connect').disabled=true;try{await connectPhantom();renderWallet();}catch(e){setError('#wallet-error',e.message);}finally{$('#wallet-connect').disabled=false;}})();
$('#wallet-disconnect').onclick=()=>void disconnectWallet().catch(e=>setError('#wallet-error',e.message));$('#wallet-observe').onclick=async()=>{setError('#wallet-error','');try{await observeWallet($('#watch-address').value);}catch(e){setError('#wallet-error',e.message);}};$('#wallet-refresh').onclick=()=>void refreshAssets().catch(()=>{});
$('#order-confirm').onclick=async()=>{
  if(!preview)return;$('#order-confirm').disabled=true;$('#order-state').textContent='请在 Phantom 中确认。';
  try{const entry=await service.execute(preview);preview=null;$('#order-state').textContent=entry.message||'签名已保存，等待确认。';if(entry.state==='confirmed')await afterConfirmation(entry);}
  catch(e){$('#order-state').textContent=e.message;}
  finally{updateTradeControls();renderActivity();}
};
$('#order-close').onclick=()=>{$('#order-dialog').close();if(!service.getState().busy)preview=null;};$('#order-dialog').addEventListener('cancel',()=>{if(!service.getState().busy)preview=null;});
$('#export-close').onclick=()=>$('#export-dialog').close();$('#export-save').onclick=async()=>{if(!exportData)return;try{const result=await exportDocument(exportData.text,exportData.name,'application/json');$('#export-state').textContent=result==='cancelled'?'已取消保存。':'已发起保存。';}catch(e){$('#export-state').textContent='保存失败：'+e.message;}};
window.addEventListener('hashchange',()=>void navigate().catch(e=>notify(e.message)));
window.addEventListener('parallel-watch-request',e=>{location.hash='/wallet';$('#watch-address').value=e.detail.address;});
window.addEventListener('parallel-wallet',()=>{
  const w=getWalletState();renderWallet();
  if(w.address!==lastOwner){lastOwner=w.address;assets=null;holdings=new Map();preview=null;$('#order-confirm').disabled=true;$('#order-state').textContent='钱包已变化，请重新预览。';void refreshAssets().then(async()=>{if(ready)await navigate(false);}).catch(()=>{});}
  renderActivity();
});
window.addEventListener('storage',e=>{if(e.key===JOURNAL_KEY)void service.init().catch(err=>notify(err.message));});
try{await service.init();ready=true;}catch(e){notify(e.message);}
await initializeWallet();renderWallet();
if(!['browse','broker'].includes(routeFromHash(location.hash).page)){try{await refreshGroups();}catch{/* Page shows the real RPC failure. */}}
await navigate(false);
setInterval(()=>{
  if(document.visibilityState!=='visible')return;
  const entry=service.getState().journal.find(x=>x.owner===getWalletState().address&&x.state==='pending');if(entry&&!service.getState().busy)void checkPending(entry.signature);
  if(preview&&!service.getState().busy){const left=Math.max(0,Math.ceil((20000-(Date.now()-preview.preparedAt))/1000));$('#order-expiry').textContent=`报价剩余 ${left} 秒`;if(!left)$('#order-confirm').disabled=true;}
  if(routeFromHash(location.hash).page==='trade'&&loaded){renderTradeSummary(false);updateTradeControls();}
},15000);

sync=createAutoSync({visible:()=>document.visibilityState==='visible',online:()=>navigator.onLine!==false,
  blocked:()=>preparing||service.getState().busy||brokerUI.isBusy()||$('#order-dialog').open||$('#broker-dialog').open,
  jobs:[
    {key:'catalog',interval:60000,enabled:()=>routeFromHash(location.hash).page==='portfolio'||(selectedSource()==='pm'&&['markets','trade'].includes(routeFromHash(location.hash).page)),run:refreshGroups},
    {key:'quote',interval:15000,enabled:()=>routeFromHash(location.hash).page==='trade',run:syncTrade},
    {key:'sources',interval:60000,enabled:()=>selectedSource()!=='pm'&&routeFromHash(location.hash).page==='markets',run:()=>browse.refreshCatalog()},
    {key:'source-detail',interval:30000,enabled:()=>routeFromHash(location.hash).page==='browse',run:()=>browse.refreshDetail()},
    {key:'wallet',interval:30000,enabled:()=>Boolean(getWalletState().address),run:refreshAssets}
  ],onError:(key,e)=>{if(key==='quote')setError('#trade-error','更新失败，保留上次报价：'+e.message);if(key==='source-detail')setError('#browse-error','更新失败，保留上次行情：'+e.message);}
});
const resume=()=>{if(navigator.onLine!==false&&$('#app-notice').textContent.startsWith('连接已断开'))notify('');updateTradeControls();void sync.run(true);updateSourceHeader();};
window.addEventListener('online',resume);
window.addEventListener('offline',()=>{updateSourceHeader();updateTradeControls();notify('连接已断开，正在显示上次数据。');});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resume();});
window.addEventListener('parallel-resume',resume);
setInterval(()=>{void sync.run();const page=routeFromHash(location.hash).page;if(page==='markets'&&selectedSource()==='pm'){const states=groups.map(g=>status(g)).join(',');if(states!==lastCatalogStatus){lastCatalogStatus=states;renderMarkets();}}if(page==='browse')browse.renderSummary();updateSourceHeader();},5000);
