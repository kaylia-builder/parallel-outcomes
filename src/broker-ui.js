import {createKalshiBroker} from './kalshi-broker.js';
import {createBrokerOrders} from './broker-orders.js';
import {fetchSource} from './source-client.js';
import {loadStoredAccount,storeAccount,isNative} from './native.js';
import {AppLauncher} from '@capacitor/app-launcher';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function createBrokerUI(){
  const adapters={kalshi:createKalshiBroker()},journal=createBrokerOrders({storage:{get:loadStoredAccount,set:storeAccount}});
  let source='kalshi',markets=[],snapshot=null,preview=null,busy=false,version=0;
  const adapter=()=>adapters[source],label=()=>source==='kalshi'?'Kalshi Demo':'Polymarket',asset=()=>source==='kalshi'?'模拟 USD':'pUSD',error=e=>$('#broker-error').textContent=e?.message||'';
  async function run(fn){if(busy)return;const v=version;busy=true;renderButtons();error();try{await fn();}catch(e){if(v===version)error(e);}finally{busy=false;renderButtons();}}
  function renderButtons(){const connected=Boolean(adapter()?.connected());for(const b of document.querySelectorAll('[data-broker-action]'))b.disabled=busy;$('#broker-connect').disabled=busy;$('#broker-kalshi-connect').disabled=busy;$('#broker-connect').hidden=source==='kalshi';$('#broker-preview').disabled=busy||!connected||!markets.length;$('#broker-refresh').disabled=busy||!connected;$('#broker-disconnect').disabled=busy||!connected;$('#broker-confirm').disabled=busy||!preview||Date.now()-preview.preparedAt>20000;$('#broker-mode').textContent=connected?'已连接':'未连接';}
  function renderAccount(){
    $('#broker-identity').textContent=adapter()?.identity()||'尚未连接平台账户';$('#broker-balance').textContent=snapshot?Number(snapshot.balance).toLocaleString('en-US',{maximumFractionDigits:6})+' '+asset():'—';
    const orders=snapshot?.orders||[];$('#broker-orders').innerHTML=orders.length?orders.map(o=>{const id=o.order_id||o.id,remaining=o.remaining_count_fp??o.remaining_count??(Number(o.originalSize)-Number(o.sizeMatched)),status=o.status||'open';return `<article class="activity-card"><div class="record-head"><h3>${esc(o.ticker||o.outcome||o.assetId||id)}</h3><span class="tag">${esc(status)}</span></div><p class="subtle">${esc(id)} · 剩余 ${esc(remaining)} 份</p>${['resting','open','LIVE','live','partially_filled'].includes(status)&&Number(remaining)>0?`<button data-cancel-order="${esc(id)}" data-cancel-market="${esc(o.ticker||'')}">撤销此订单</button>`:''}</article>`;}).join(''):'<p class="panel-note">暂无可显示订单</p>';
    const positions=snapshot?.positions||[];$('#broker-positions').innerHTML=positions.length?positions.map(p=>`<div class="position-row"><h3>${esc(p.title||p.ticker||p.assetId||'持仓')}</h3><p>${esc(p.outcome||'净持仓')} · ${esc(p.size??p.position_fp??p.position??'—')} 份</p></div>`).join(''):'<p class="panel-note">暂无可显示持仓</p>';
    const pending=journal.records().filter(r=>r.source===source&&r.owner===adapter()?.identity()&&r.state==='pending');$('#broker-pending').innerHTML=pending.map(r=>`<div class="notice"><strong>上次提交结果待核对</strong><p>${esc(r.marketName)} · ${esc(r.side)} ${esc(r.size)} 份</p><button data-reviewed="${esc(r.id)}">我已在原平台核对</button></div>`).join('');renderButtons();
  }
  async function refresh(){if(!adapter()?.connected())return;const v=version,next=await adapter().account();if(v!==version)return;if(!Number.isFinite(next.balance))throw new Error('平台余额返回无效');snapshot=next;await journal.init();renderAccount();}
  async function loadMarkets(target){const v=version;let list;
    if(source==='kalshi')list=(await adapters.kalshi.markets()).map(m=>({id:m.ticker,title:m.eventTitle+' · '+(m.yes_sub_title||m.title)}));
    else {const d=await fetchSource('polymarket');list=d.events.flatMap(e=>e.outcomes.map(o=>({id:o.id,title:e.title+' · '+o.title})));if(target&&!list.some(m=>m.id===target))list.unshift({id:target,title:'所选市场 '+target});}
    if(v!==version)return;markets=list;$('#broker-market').innerHTML=markets.map(m=>`<option value="${esc(m.id)}">${esc(m.title)}</option>`).join('');if(target&&markets.some(m=>m.id===target))$('#broker-market').value=target;renderButtons();
  }
  async function open(route){version++;source=route.source;snapshot=null;markets=[];preview=null;$('#broker-dialog').close();$('#broker-title').textContent=label();$('#broker-environment').textContent=source==='kalshi'?'模拟盘 · USD':'实盘 · pUSD';$('#broker-kalshi-fields').hidden=source!=='kalshi';$('#broker-poly-fields').hidden=source!=='polymarket';$('#broker-market').innerHTML='';$('#broker-state').textContent='';$('#broker-live-check').hidden=source!=='polymarket';$('#broker-live-consent').checked=false;$('#broker-mobile').hidden=source!=='polymarket'||!isNative;error();await journal.init();renderAccount();
    await run(async()=>{if(source==='polymarket'&&!adapters.polymarket){const {createPolyBroker}=await import('./poly-broker.js');adapters.polymarket=createPolyBroker();}await loadMarkets(route.target);if(adapter()?.connected())await refresh();});
  }
  $('#broker-connect').onclick=()=>void run(async()=>{
    if(source==='kalshi'){const file=$('#broker-key-file').files?.[0];if(!file)throw new Error('请选择 Kalshi Demo API 签名文件');if(file.size>15000)throw new Error('签名文件过大');const pem=await file.text();$('#broker-key-file').value='';await adapter().connect($('#broker-key-id').value.trim(),pem);}
    else await adapter().connect($('#broker-poly-wallet').value.trim());
    await refresh();
  });
  $('#broker-kalshi-connect').onclick=()=>$('#broker-connect').onclick();
  $('#broker-disconnect').onclick=()=>{if(busy)return;adapter()?.disconnect();snapshot=null;preview=null;renderAccount();};$('#broker-refresh').onclick=()=>void run(refresh);
  $('#broker-preview').onclick=()=>void run(async()=>{
    if(source==='polymarket'&&!$('#broker-live-consent').checked)throw new Error('请确认本次使用 Polymarket 实盘账户与 pUSD');
    const v=version;const next=await journal.prepare(source,adapter(),$('#broker-market').value,{price:$('#broker-price').value,size:$('#broker-size').value,side:$('#broker-side').value,outcome:$('#broker-outcome').value});if(v!==version)return;preview=next;
    const o=preview.order;$('#broker-preview-title').textContent=label()+' · '+(o.side==='buy'?'买入':'卖出')+' '+o.outcome.toUpperCase();$('#broker-preview-body').innerHTML=`<p><strong>${esc(o.marketName)}</strong></p><dl class="wallet-facts"><div><dt>账户</dt><dd class="event-owner">${esc(o.owner)}</dd></div><div><dt>环境</dt><dd>${esc($('#broker-environment').textContent)}</dd></div><div><dt>限价 / 份额</dt><dd>${esc(o.price)} / ${esc(o.size)}</dd></div><div><dt>${o.side==='buy'?'限价金额':'限价毛收入'}</dt><dd>${o.cost.toFixed(4)} ${asset()}</dd></div><div><dt>有效期</dt><dd>${source==='kalshi'?'撤单前有效':'约 6 分钟'}</dd></div></dl><p class="panel-note">费用按平台实际成交计算。限价单可能部分成交或未成交；各结果逐笔提交。</p>`;$('#broker-preview-state').textContent='预览有效 20 秒';$('#broker-dialog').showModal();
  });
  $('#broker-confirm').onclick=()=>void run(async()=>{if(!preview)return;const p=preview;preview=null;$('#broker-preview-state').textContent='正在等待授权并提交…';try{const r=await journal.submit(p);$('#broker-dialog').close();$('#broker-state').textContent='订单已提交，正在查询平台状态；提交不等于成交。';await refresh();}catch(e){$('#broker-dialog').close();await journal.init();renderAccount();throw e;}});
  $('#broker-close').onclick=()=>{if(!busy){preview=null;$('#broker-dialog').close();}};$('#broker-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();else preview=null;});
  $('#broker-orders').onclick=e=>{const b=e.target.closest('[data-cancel-order]');if(b)void run(async()=>{if(!window.confirm(`确认撤销 ${label()} 订单 ${b.dataset.cancelOrder}？`))return;await adapter().cancel(b.dataset.cancelOrder,b.dataset.cancelMarket);await refresh();$('#broker-state').textContent='撤单请求已处理，请核对剩余份额。';});};
  $('#broker-pending').onclick=e=>{const b=e.target.closest('[data-reviewed]');if(b)void run(async()=>{if(!window.confirm('请先在原平台核对是否成交或挂单。结束本地防重复保护不会撤销真实订单。确认已核对？'))return;await journal.reviewed(b.dataset.reviewed);renderAccount();});};
  $('#broker-mobile').onclick=()=>void run(async()=>{const base='https://parallel-outcomes.jwu326720.workers.dev',url=base+'/#/broker/polymarket';await AppLauncher.openUrl({url:'https://phantom.com/ul/browse/'+encodeURIComponent(url)+'?ref='+encodeURIComponent(base)});});
  setInterval(()=>{renderButtons();if(preview)$('#broker-preview-state').textContent=`预览剩余 ${Math.max(0,Math.ceil((20000-(Date.now()-preview.preparedAt))/1000))} 秒`;},1000);
  return {open,isBusy:()=>busy};
}
