import { EVENTS, historyFor, COLORS } from './data.js';
import { fetchRealEvents, fetchRealHistory } from './live.js';
import { initializeWallet, connectPhantom, observeWallet, refreshWalletBalance, getWalletState, disconnectWallet } from './wallet.js';
import { FEE_RATE, freshAccount, quoteBuy, quoteSell, buy, sell, scenarios, validateAccount, money } from './engine.js';
import { isNative, initializeNative, loadStoredAccount, storeAccount, exportDocument } from './native.js';
import { calculatePlan } from './plan-engine.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v,d=2) => Number(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const usd = v => `${v < -.005 ? '−' : v > .005 ? '+' : ''}$${fmt(Math.abs(v))}`;
const tone = v => v < -.005 ? 'negative' : v > .005 ? 'positive' : 'muted';
const pct = v => v===null||v===undefined?'—':`${fmt(v*100,1).replace('.0','')}%`;
const KEY = 'parallel-account-v1';
let storageIssue = '';
let account = freshAccount();
await initializeNative();
try { const saved = await loadStoredAccount(KEY); if(saved) { const data=JSON.parse(saved); if(validateAccount(data)) account=data; else storageIssue='已保存的账户数据无效，已启用新的模拟账户。'; } } catch { storageIssue='设备存储不可用。本次操作只能在当前页面保留，请导出账户数据。'; }
let events = [];
let liveMode = true, feedError = '', lastFetched = null, refreshing = false;
let chartRequest = 0;
const historyCache = new Map();
const plans=new Map();
let planEditorEvent=null,planResult=null;
let event = EVENTS[0];
let outcomeId = event.outcomes[1].id;
let category = '全部', query = '', page = 'workspace', range = '24H', side = 'buy';
let currentQuote = null, quoteError = '', toastTimer, fetchController;

async function save(next) {
  account = next;
  try { await storeAccount(KEY, JSON.stringify(next)); } catch { storageIssue='存储失败，请导出账户数据，避免退出后丢失。'; toast(storageIssue); }
}
function toast(message) {
  clearTimeout(toastTimer); $('#toast').textContent=message; $('#toast').classList.add('visible');
  toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),4200);
}
function showModal(title, body, actions='') {
  $('#modal-content').innerHTML=`<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button class="modal-close" data-close aria-label="关闭对话框">×</button></div><div class="modal-body">${body}</div>${actions?`<div class="modal-actions">${actions}</div>`:''}`;
  if(!$('#modal').open) $('#modal').showModal();
  $('[data-close]').onclick=()=>$('#modal').close();
}
$('#modal').addEventListener('click', e=>{ if(e.target===$('#modal')) {const r=$('#modal').getBoundingClientRect(); if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#modal').close();} });
$('#modal').addEventListener('close',()=>fetchController?.abort());

function navigate(next) {
  page=next; location.hash=next;
  $$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  ['workspace','positions','history'].forEach(p=>$(`#${p}-page`).classList.toggle('hidden',p!==page));
  $('#page-label').textContent={workspace:'多结果市场',positions:'我的仓位',history:'交易记录'}[page];
  if(page==='positions') renderPositions();
  if(page==='history') renderHistory();
  window.scrollTo({top:0,behavior:'instant'});
}
$$('[data-page]').forEach(b=>b.onclick=()=>navigate(b.dataset.page));
window.addEventListener('hashchange',()=>{const p=location.hash.slice(1);if(['workspace','positions','history'].includes(p)&&p!==page)navigate(p);});

function selectEvent(id) {
  event=events.find(e=>e.id===id)||events[0];
  outcomeId=event.outcomes[Math.min(1,event.outcomes.length-1)].id;
  side='buy'; $('#amount-input').value='100';
  renderEventList(); renderEvent();
}
function renderEventList() {
  const filtered=events.filter(e=>(category==='全部'||e.category===category)&&`${e.title} ${e.shortTitle}`.toLowerCase().includes(query.toLowerCase()));
  $('#event-list').innerHTML=filtered.map(e=>`<button class="event-card ${e.id===event.id?'active':''}" data-event="${esc(e.id)}" aria-pressed="${e.id===event.id}"><span class="event-icon">${esc(e.icon||'◈')}</span><span><strong>${esc(e.shortTitle||e.title)}</strong><small>${esc(e.category)} · ${e.outcomes.length} 个结果 · ${e.mode==='demo'?'演示事件':'实时只读'}</small></span>${e.id===event.id?'<span class="card-check">✓</span>':''}</button>`).join('');
  $('#no-events').classList.toggle('hidden',filtered.length>0);
  // Keep the selected workspace visible while filtering; results are never silently changed.
  $$('#event-list [data-event]').forEach(b=>b.onclick=()=>selectEvent(b.dataset.event));
  $('.nav-item[data-page="workspace"] .nav-count').textContent=events.length;
}
$$('[data-category]').forEach(b=>b.onclick=()=>{category=b.dataset.category;$$('[data-category]').forEach(t=>t.classList.toggle('active',t===b));renderEventList();});
$('#search-input').addEventListener('input',e=>{query=e.target.value;renderEventList();});

function renderHeader() {
  $('#cash-label').textContent=fmt(account.cash);
  $('#position-count').textContent=account.positions.length;
  $('#footer-state').textContent=liveMode?(feedError?'行情刷新失败 · 保留上次抓取数据':`Kalshi 公开行情 · ${lastFetched?'抓取于 '+new Date(lastFetched).toLocaleTimeString('zh-CN',{hour12:false}):'正在连接'}`):(storageIssue?'设备存储异常 · 请导出数据':`演示模式 · ${isNative?'iPhone 本地保存':'数据保存在本机'}`);
  $('.account-chip').classList.toggle('hidden',liveMode);
  $('.mode-badge').textContent=liveMode?'真实行情 · 只读':'模拟交易';
  $('#example-button').classList.toggle('hidden',liveMode);
}
function renderEvent() {
  renderHeader();
  $('#event-title').textContent=event.title;
  $('#event-category').textContent=event.category;
  $('#event-source').textContent=event.mode==='demo'?'演示事件 · 非真实市场':`${event.source} · 公开报价 · 30 秒轮询`;
  $('#workspace-content').classList.remove('hidden');
  $('.order-panel').classList.toggle('live-mode',event.mode==='live');
  $('.order-panel h3').textContent=event.mode==='live'?'实时公开报价':'配置一笔交易';
  $('.order-panel .small-badge').textContent=event.mode==='live'?'Kalshi':'模拟';
  $('.chart-foot>span:last-child').textContent=event.mode==='live'?'报价单位 USD':'单份兑付 1 USDC';
  $('.outcomes-table th:nth-child(3)').textContent=event.mode==='live'?'买价 / 卖价':'演示变化';
  $('#event-close').textContent=event.closes;
  $('#event-description').textContent=event.description;
  $('#outcomes-count').textContent=event.outcomes.length;
  $('#relationship-label').textContent=event.exclusive&&event.exhaustive?'互斥 · 覆盖完整':'结果关系待核实';
  $('#example-button').disabled=event.mode!=='demo';
  $('#live-plan-panel').classList.toggle('hidden',event.mode!=='live');
  if(event.mode==='live'){
    $('#live-plan-panel').after($('#scenario-section'));
    renderPlanEditor();
  }else{
    $('.workspace-grid').after($('#scenario-section'));
    $('#scenario-section .scenario-note p').textContent='按持有至结算计算：该结局兑付 − 该事件全部持仓成本（含买入模拟费用）。拟卖出时计入本笔预计净回款；不含其他事件与历史已实现盈亏。';
    $('#scenario-section .scenario-toggle').classList.remove('hidden');
  }
  renderChart(); renderOutcomes(); renderOrder();
}
function renderOutcomes() {
  $('#outcomes-body').innerHTML=event.outcomes.map(o=>{
    const pos=account.positions.find(p=>p.eventId===event.id&&p.outcomeId===o.id);
    return `<tr class="${o.id===outcomeId?'selected':''}"><td><div class="outcome-name"><span class="color-dot" style="background:${o.color}"></span><span><strong>${esc(o.title)}</strong><small>${esc(o.subtitle||'YES 合约')}</small></span></div></td><td><div class="price-cell">${pct(o.price)}</div><div class="price-bar"><span style="width:${Math.round(o.price*100)}%;background:${o.color}"></span></div></td><td class="mono ${event.mode==='demo'?(o.change<0?'negative':'positive'):''}">${event.mode==='demo'?`${o.change>0?'+':''}${fmt(o.change,1)} pp`:`${fmt(o.bid,4)} / ${fmt(o.ask,4)}`}</td><td class="mono ${pos?'':'muted'}">${pos?fmt(pos.qty,2):'—'}</td><td><button class="select-outcome" data-outcome="${esc(o.id)}" aria-label="选择 ${esc(o.title)}">${o.id===outcomeId?'已选':'选择'}</button></td></tr>`;
  }).join('');
  $$('#outcomes-body [data-outcome]').forEach(b=>b.onclick=()=>{
    outcomeId=b.dataset.outcome;
    if(side==='sell') setSide('sell');
    renderOutcomes(); renderOrder();
  });
}
function renderChart() {
  $('#chart-legend').innerHTML=event.outcomes.map(o=>`<span class="legend-item"><span class="color-dot" style="background:${o.color}"></span>${esc(o.title)} <strong>${pct(o.price)}</strong></span>`).join('');
  if(event.mode!=='demo') { renderLiveChart(); return; }
  const n=range==='1H'?20:range==='7D'?65:40;
  const history=historyFor(event,n), W=700,H=208,L=36,R=38,T=12,B=24;
  const x=i=>L+i/(n-1)*(W-L-R), y=v=>T+(1-v)*(H-T-B);
  const grid=[0,.25,.5,.75,1].map(v=>`<line class="chart-grid" x1="${L}" y1="${y(v)}" x2="${W-R}" y2="${y(v)}"/><text class="chart-label" x="${W-R+8}" y="${y(v)+3}">${Math.round(v*100)}%</text>`).join('');
  const labels=range==='1H'?['60 分钟前','45 分钟前','30 分钟前','15 分钟前','现在']:range==='7D'?['7 天前','5 天前','3 天前','1 天前','现在']:['24 小时前','18 小时前','12 小时前','6 小时前','现在'];
  const times=labels.map((v,i)=>`<text class="chart-label" x="${L+i/4*(W-L-R)}" y="${H-2}" text-anchor="${i===0?'start':i===4?'end':'middle'}">${v}</text>`).join('');
  const paths=event.outcomes.map((o,i)=>`<path class="chart-line" stroke="${o.color}" d="${history.map((row,j)=>`${j?'L':'M'}${x(j).toFixed(1)},${y(row[i]).toFixed(1)}`).join(' ')}"/><circle cx="${W-R}" cy="${y(o.price)}" r="3.3" fill="${o.color}" stroke="white" stroke-width="2"/>`).join('');
  $('#market-chart').innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="四种结果的演示价格轨迹，非真实历史行情">${grid}${times}${paths}<line id="crosshair" x1="0" y1="${T}" x2="0" y2="${H-B}" stroke="#a2b3a8" stroke-dasharray="3 4" visibility="hidden"/></svg><div class="chart-tooltip hidden" id="chart-tooltip"></div>`;
  $('#chart-caption').textContent=`${range==='7D'?'7 天':range==='1H'?'1 小时':'24 小时'}演示轨迹 · 非真实历史行情`;
  const wrap=$('#market-chart');
  wrap.onpointermove=e=>{ const rect=wrap.getBoundingClientRect();const k=Math.max(0,Math.min(n-1,Math.round(((e.clientX-rect.left)/rect.width*W-L)/(W-L-R)*(n-1))));const line=$('#crosshair');line.setAttribute('x1',x(k));line.setAttribute('x2',x(k));line.setAttribute('visibility','visible');const tip=$('#chart-tooltip');tip.innerHTML=history[k].map((v,i)=>`<div>${esc(event.outcomes[i].title)} <b>${pct(v)}</b></div>`).join('');tip.classList.remove('hidden');tip.style.left=`${Math.min(Math.max(8,e.clientX-rect.left+12),rect.width-180)}px`;tip.style.top='12px';};
  wrap.onpointerleave=()=>{ $('#crosshair')?.setAttribute('visibility','hidden');$('#chart-tooltip')?.classList.add('hidden'); };
}
$$('[data-range]').forEach(b=>b.onclick=()=>{range=b.dataset.range;$$('[data-range]').forEach(t=>t.classList.toggle('active',t===b));renderChart();});

function setSide(next) {
  side=next;
  if(side==='sell') {const pos=account.positions.find(p=>p.eventId===event.id&&p.outcomeId===outcomeId);$('#amount-input').value=pos?fmt(pos.qty,4).replaceAll(',',''):'';}
  else $('#amount-input').value='100';
  renderOrder();
}
$('#buy-tab').onclick=()=>setSide('buy'); $('#sell-tab').onclick=()=>setSide('sell');
$('#amount-input').addEventListener('input',()=>updateQuote());
$('#amount-presets').addEventListener('click',e=>{const b=e.target.closest('[data-amount]');if(!b)return;const amount=Number(b.dataset.amount);if(side==='sell'){const pos=account.positions.find(p=>p.eventId===event.id&&p.outcomeId===outcomeId);$('#amount-input').value=pos?Math.floor(pos.qty*amount/100*10000)/10000:'';}else $('#amount-input').value=amount;updateQuote();});
function renderOrder() {
  const o=event.outcomes.find(o=>o.id===outcomeId);
  $('#selected-title').textContent=o.title; $('#selected-price').textContent=pct(o.price); $('#selected-dot').style.background=o.color;
  $('#buy-tab').classList.toggle('active',side==='buy');$('#sell-tab').classList.toggle('active',side==='sell');
  $('#amount-label').textContent=side==='buy'?'投入金额（含模拟费用）':'出售份额';
  $('#amount-prefix').textContent=side==='buy'?'$':'#';$('#amount-unit').textContent=side==='buy'?'USDC':'份';
  $('#amount-input').step=side==='buy'?'1':'0.0001';$('#amount-input').min=side==='buy'?'1':'0.0001';
  const amounts=side==='buy'?[25,50,100,250]:[25,50,75,100];
  $('#amount-presets').innerHTML=amounts.map(a=>`<button data-amount="${a}">${side==='buy'?'$':''}${a}${side==='sell'?'%':''}</button>`).join('');
  $('#order-balance').textContent=`${fmt(account.cash)} USDC`;
  $('#order-disclaimer').innerHTML=event.mode==='demo'?'使用虚拟 USDC，成交保存在此设备。<br>模拟盘口与费用不代表真实市场。':'当前为外部市场数据，只读查看。<br>未连接真实交易或钱包签名。';
  updateQuote();
}
function getDraft() { return currentQuote && !quoteError ? {outcomeId,quote:currentQuote,side} : null; }
function updateQuote() {
  currentQuote=null;quoteError='';
  if(event.mode==='live'){
    const o=event.outcomes.find(o=>o.id===outcomeId);
    $('#quote-details').innerHTML=`<div class="quote-row"><span>YES 最优买价</span><strong>${fmt(o.bid,4)} USD</strong></div><div class="quote-row"><span>YES 最优卖价</span><strong>${fmt(o.ask,4)} USD</strong></div><div class="quote-row"><span>最近成交价</span><strong>${o.last===null?'—':fmt(o.last,4)} USD</strong></div><div class="quote-row total"><span>买卖价差</span><strong>${fmt(o.ask-o.bid,4)} USD</strong></div><div class="source-meta">数据字段更新时间<br>${o.sourceUpdatedAt?esc(new Date(o.sourceUpdatedAt).toLocaleString('zh-CN',{hour12:false})):'来源未提供'}</div>`;
    $('#order-error').textContent='';$('#preview-button').disabled=true;$('#preview-button').textContent='只读行情 · 未接入交易';renderScenarios();return;
  }
  $('#preview-button').textContent='预览组合变化';
  const o=event.outcomes.find(o=>o.id===outcomeId), amount=Number($('#amount-input').value);
  try {
    if(event.mode!=='demo') throw new Error('实时数据仅供查看。请选择演示事件体验组合交易。');
    if(side==='buy') {
      if(amount<1)throw new Error('最低模拟投入为 1 USDC');
      currentQuote=quoteBuy(o,amount);
      if(currentQuote.partial)throw new Error('模拟盘口深度不足，请减小金额');
      if(currentQuote.total>account.cash)throw new Error('模拟余额不足，请减小金额');
    } else {
      const pos=account.positions.find(p=>p.eventId===event.id&&p.outcomeId===outcomeId);
      if(!pos)throw new Error('你还没有这个结果的仓位');
      if(amount>pos.qty+0.00001)throw new Error(`最多可出售 ${fmt(pos.qty,4)} 份`);
      currentQuote=quoteSell(o,amount);
      if(currentQuote.partial)throw new Error('模拟盘口深度不足，请分批出售');
    }
  } catch(e) {quoteError=e.message;}
  const q=currentQuote;
  $('#quote-details').innerHTML=`<div class="quote-row"><span>${side==='buy'?'预计获得':'预计出售'}</span><strong>${q?fmt(q.qty,4):'—'} 份 YES</strong></div><div class="quote-row"><span>盘口加权均价</span><strong>${q?fmt(q.average,4):'—'} USDC</strong></div><div class="quote-row"><span>模拟费用 ${pct(FEE_RATE)}</span><strong>${q?fmt(q.fee):'—'} USDC</strong></div><div class="quote-row total"><span>${side==='buy'?'预计总支出':'预计净回款'}</span><strong>${q?fmt(q.total):'—'} USDC</strong></div>`;
  $('#order-error').textContent=quoteError;
  $('#preview-button').disabled=!!quoteError||!q;
  renderScenarios();
}
function renderScenarios() {
  if(event.mode==='live'){
    renderPlanResults();return;
  }
  if(!event.exclusive||!event.exhaustive) {
    $('#scenario-summary').innerHTML='<span>当前事件的互斥性或覆盖范围未经核实。</span>';
    $('#scenario-cards').innerHTML='<div class="empty" style="grid-column:1/-1">为避免错误的结算试算，暂不生成分支盈亏。</div>';return;
  }
  const draft=getDraft(), rows=scenarios(account,event,draft), cost=account.positions.filter(p=>p.eventId===event.id).reduce((s,p)=>s+p.cost,0), net=cost+(draft?draft.quote.total*(side==='sell'?-1:1):0);
  const values=rows.map(r=>r.projectedPnl), max=Math.max(...values.map(Math.abs),1);
  $('#scenario-summary').innerHTML=`<span>当前持仓成本<strong>$${fmt(cost)}</strong></span><span>试算净投入<strong>$${fmt(net)}</strong></span><span>最差结局<strong class="${tone(Math.min(...values))}">${usd(Math.min(...values))}</strong></span>`;
  $('#scenario-cards').innerHTML=rows.map(r=>`<div class="scenario-card"><div><span class="scenario-name"><span class="color-dot" style="background:${r.color}"></span>${esc(r.title)}</span><span class="scenario-probability">${pct(r.price)}</span></div><div class="scenario-pnl ${tone(r.projectedPnl)}">${usd(r.projectedPnl)}</div><div class="scenario-current"><span>${draft?'交易后预计盈亏':'当前预计盈亏'}</span><span>当前 ${usd(r.pnl)}</span></div><div class="scenario-bar"><span style="background:${r.projectedPnl>=0?'#74ad95':'#d4a18d'};left:${r.projectedPnl<0?50-Math.abs(r.projectedPnl)/max*48:50}%;width:${Math.abs(r.projectedPnl)/max*48}%"></span></div><div class="scenario-current"><span>结算预计兑付</span><span class="mono">$${fmt(r.projectedPayout)}</span></div></div>`).join('');
}
function currentPlan(){if(!plans.has(event.id))plans.set(event.id,{quantities:{},fee:''});return plans.get(event.id);}
function renderPlanEditor(){
  const plan=currentPlan();
  // Preserve focus and unfinished input while a background quote refresh arrives.
  const signature=event.id+'/'+event.outcomes.map(o=>o.id).join('/');
  if(planEditorEvent!==signature){
    planEditorEvent=signature;
    $('#plan-editor').innerHTML=event.outcomes.map((o,i)=>`<tr><td><div class="outcome-name"><span class="color-dot" style="background:${o.color}"></span><strong>${esc(o.title)}</strong></div></td><td class="mono" data-plan-price="${i}"></td><td><input class="plan-quantity" type="number" min="0" max="1000000" step="0.0001" inputmode="decimal" aria-label="${esc(o.title)} 计划份额" data-plan-outcome="${esc(o.id)}" value="${esc(plan.quantities[o.id]??'')}" placeholder="0"></td><td class="mono" data-plan-cost="${i}">—</td></tr>`).join('');
    $('#plan-fee').value=plan.fee;
  }
  event.outcomes.forEach((o,i)=>{$(`[data-plan-price="${i}"]`).textContent=typeof o.ask==='number'?`$${fmt(o.ask,4)}`:'报价缺失';});
  $('#plan-asof').textContent='引用报价：'+new Date(event.fetchedAt).toLocaleTimeString('zh-CN',{hour12:false});
}
$('#plan-editor').addEventListener('input',e=>{const input=e.target.closest('[data-plan-outcome]');if(!input||event.mode!=='live')return;currentPlan().quantities[input.dataset.planOutcome]=input.validity.badInput?'invalid':input.value;renderPlanResults();});
$('#plan-fee').addEventListener('input',()=>{if(event.mode!=='live')return;currentPlan().fee=$('#plan-fee').validity.badInput?'invalid':$('#plan-fee').value;renderPlanResults();});
$('#clear-plan').onclick=()=>{plans.set(event.id,{quantities:{},fee:''});planEditorEvent=null;renderPlanEditor();renderPlanResults();};
function renderPlanResults(){
  if(event.mode!=='live')return;
  const plan=currentPlan();
  $('#scenario-section .scenario-toggle').classList.add('hidden');
  $('#scenario-section .scenario-note p').textContent='这是计划组合，非实际持仓。按每份胜出 YES 兑付 1 USD 计算；全部指示买入成本在每个结局下都扣除。未验证深度及滑点；费用留空时不计入盈亏，填写时仅扣除你手动预留的金额。';
  try{planResult=calculatePlan(event,plan.quantities,plan.fee);}
  catch(e){planResult=null;$('#plan-error').textContent=e.message;$('#review-plan').disabled=true;$('#scenario-summary').innerHTML='<span>输入或报价待修正，暂停计算。</span>';$('#scenario-cards').innerHTML='<div class="live-position-note">无法可靠试算。请修正上方输入或等待完整报价，不会用 0 补造结果。</div>';event.outcomes.forEach((o,i)=>{$(`[data-plan-cost="${i}"]`).textContent='—';});return;}
  const p=planResult;$('#plan-error').textContent='';$('#review-plan').disabled=p.activeCount===0;
  p.legs.forEach((l,i)=>{$(`[data-plan-cost="${i}"]`).textContent=l.qty?`$${fmt(l.cost,4)}`:'—';});
  if(!p.activeCount){$('#scenario-summary').innerHTML='<span>还没有计划份额。填写上方任意两个结果，即可比较不同结局。</span>';$('#scenario-cards').innerHTML='<div class="live-position-note">试算只使用当前公开卖价，不会扣除钱包余额，也不会创建订单。</div>';return;}
  const qualifier=p.feeKnown?'已扣手动预留，未计滑点':'未含费用及滑点';
  $('#scenario-summary').innerHTML=`<span>计划结果<strong>${p.activeCount} 个</strong></span><span>指示买入成本<strong>$${fmt(p.baseCost,4)}</strong></span><span>${p.feeKnown?'手动预留费用':'费用'}<strong>${p.feeKnown?'$'+fmt(p.reserve):'未知 · 未计入'}</strong></span><span>最差情景<strong class="${tone(p.worst)}">${usd(p.worst)}</strong></span>`;
  const max=Math.max(...p.rows.map(r=>Math.abs(r.pnl)),1);
  $('#scenario-cards').innerHTML=p.rows.map(r=>`<div class="scenario-card"><div><span class="scenario-name"><span class="color-dot" style="background:${r.color}"></span>${esc(r.title)}</span><span class="scenario-probability">参考卖价 ${pct(r.ask)}</span></div><div class="scenario-pnl ${tone(r.pnl)}">${usd(r.pnl)}</div><div class="scenario-current"><span>指示盈亏</span><span>${qualifier}</span></div><div class="scenario-bar"><span style="background:${r.pnl>=0?'#74ad95':'#d4a18d'};left:${r.pnl<0?50-Math.abs(r.pnl)/max*48:50}%;width:${Math.abs(r.pnl)/max*48}%"></span></div><div class="scenario-current"><span>该结局兑付</span><span class="mono">$${fmt(r.payout,4)}</span></div></div>`).join('');
}
$('#review-plan').onclick=()=>{
  renderPlanResults();if(!planResult||!planResult.activeCount)return;
  const p=structuredClone(planResult),snapshot={version:1,type:'indicative-plan',eventId:event.id,eventTitle:event.title,source:event.source,quoteFetchedAt:event.fetchedAt,priceBasis:'公开最优卖价，深度未知',actualFeesKnown:false,manualFeeReserve:p.reserve,legs:p.legs.filter(l=>l.qty>0),baseCost:p.baseCost,scenarios:p.rows.map(r=>({outcome:r.title,payout:r.payout,indicativePnl:r.pnl})),execution:false};
  showModal('多结果计划摘要',`<p><strong>${esc(event.title)}</strong></p><div class="review-rows">${p.legs.filter(l=>l.qty>0).map(l=>`<div class="quote-row"><span>${esc(l.title)} · ${fmt(l.qty,4)} 份</span><strong>$${fmt(l.cost,4)}</strong></div>`).join('')}<div class="quote-row total"><span>按卖价计算的指示成本</span><strong>$${fmt(p.baseCost,4)}</strong></div><div class="quote-row"><span>手动预留费用</span><strong>${p.feeKnown?'$'+fmt(p.reserve):'未填写，费用未计入'}</strong></div></div><div class="review-scenarios">${p.rows.map(r=>`<div><span>${esc(r.title)}</span><strong class="mono ${tone(r.pnl)}">${usd(r.pnl)}</strong></div>`).join('')}</div><p style="font-size:12px;margin:18px 0 0">引用 ${esc(new Date(event.fetchedAt).toLocaleString('zh-CN',{hour12:false}))} 抓取的公开卖价。深度、实际费用及滑点未确认，以上不是可成交报价；没有签名或下单。</p>`,`<button class="button ghost" id="adjust-plan">继续调整</button><button class="button primary" id="export-plan">导出计划 JSON</button>`);
  $('#adjust-plan').onclick=()=>$('#modal').close();$('#export-plan').onclick=()=>void download(JSON.stringify(snapshot,null,2),'parallel-plan.json','application/json');
};
$('#preview-button').onclick=()=>{
  updateQuote();if(quoteError||!currentQuote)return;
  const quote=structuredClone(currentQuote), selected=event.outcomes.find(o=>o.id===outcomeId), selectedEvent=event, selectedId=outcomeId, selectedSide=side, budget=Number($('#amount-input').value);
  const rows=scenarios(account,event,{outcomeId,quote,side});
  showModal('确认模拟交易',`<div class="review-summary"><span class="field-caption">${selectedSide==='buy'?'买入':'卖出'} · ${esc(selected.title)}</span><strong>${fmt(quote.qty,4)} <span style="font-size:14px">份 YES</span></strong><p>${esc(event.shortTitle||event.title)}</p></div><div class="review-rows"><div class="quote-row"><span>${selectedSide==='buy'?'总支出':'净回款'}</span><strong>${fmt(quote.total)} USDC</strong></div><div class="quote-row"><span>其中模拟费用</span><strong>${fmt(quote.fee)} USDC</strong></div><div class="quote-row"><span>成交后可用余额</span><strong>${fmt(account.cash+quote.total*(selectedSide==='buy'?-1:1))} USDC</strong></div></div><div class="review-scenarios">${rows.map(r=>`<div><span>${esc(r.title)}时</span><strong class="mono ${tone(r.projectedPnl)}">${usd(r.projectedPnl)}</strong></div>`).join('')}</div><p style="font-size:11px;margin:20px 0 0">这是本机模拟成交，不会发送链上交易或使用真实资金。</p>`,`<button class="button ghost" id="cancel-order">继续调整</button><button class="button primary" id="confirm-order">确认模拟${selectedSide==='buy'?'买入':'卖出'}</button>`);
  $('#cancel-order').onclick=()=>$('#modal').close();
  $('#confirm-order').onclick=async()=>{
    const button=$('#confirm-order');button.disabled=true;
    try {
      if(selectedSide==='buy')await save(buy(account,selectedEvent,selectedId,budget));
      else { const pos=account.positions.find(p=>p.eventId===selectedEvent.id&&p.outcomeId===selectedId);if(!pos)throw new Error('仓位已发生变化，请重新预览');await save(sell(account,selectedEvent,selectedId,quote.qty/pos.qty)); }
      $('#modal').close();if(selectedSide==='sell')setSide('buy');renderEvent();toast(`模拟${selectedSide==='buy'?'买入':'卖出'}成功，仓位和记录已更新`);
    }catch(e){toast(e.message);button.disabled=false;}
  };
};

function renderPositions() {
  const marketValue=account.positions.reduce((s,p)=>{const e=events.find(e=>e.id===p.eventId),o=e?.outcomes.find(o=>o.id===p.outcomeId);return s+p.qty*(o?.price||0);},0);
  const cost=account.positions.reduce((s,p)=>s+p.cost,0),total=account.cash+marketValue;
  $('#portfolio-stats').innerHTML=[['模拟总资产',`$${fmt(total)}`,'余额 + 按演示中间价估值'],['可用余额',`$${fmt(account.cash)}`,'虚拟 USDC'],['持仓浮动盈亏',usd(marketValue-cost),'按中间价，未扣卖出费用'],['已实现盈亏',usd(account.realized),'已扣模拟买卖费用']].map(([label,value,note])=>`<div class="stat"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join('');
  const groups=EVENTS.filter(e=>account.positions.some(p=>p.eventId===e.id));
  if(!groups.length){$('#positions-content').innerHTML=`<div class="empty"><h3>第一笔仓位，从一个事件开始。</h3><p>你有 1,000 虚拟 USDC，可以先试一笔交易。</p><button class="button primary" id="go-market">选择一个事件</button></div>`;$('#go-market').onclick=()=>navigate('workspace');return;}
  $('#positions-content').innerHTML=groups.map(e=>`<section class="panel position-group"><div class="panel-heading"><h3>${esc(e.shortTitle)}</h3><button class="button ghost compact" data-open-event="${e.id}">查看组合</button></div><div class="table-scroll"><table><thead><tr><th>结果</th><th>持仓份额</th><th>持仓成本</th><th>当前估值</th><th>浮动盈亏</th><th></th></tr></thead><tbody>${account.positions.filter(p=>p.eventId===e.id).map(p=>{const o=e.outcomes.find(o=>o.id===p.outcomeId);const value=p.qty*o.price;return `<tr><td><div class="outcome-name"><span class="color-dot" style="background:${o.color}"></span>${esc(o.title)}</div></td><td class="mono">${fmt(p.qty,4)}</td><td class="mono">$${fmt(p.cost)}</td><td class="mono">$${fmt(value)}</td><td class="mono ${tone(value-p.cost)}">${usd(value-p.cost)}</td><td><button class="button ghost compact" data-sell-event="${e.id}" data-sell-outcome="${p.outcomeId}">卖出</button></td></tr>`;}).join('')}</tbody></table></div></section>`).join('');
  $$('[data-open-event]').forEach(b=>b.onclick=()=>{selectEvent(b.dataset.openEvent);navigate('workspace');});
  $$('[data-sell-event]').forEach(b=>b.onclick=()=>{selectEvent(b.dataset.sellEvent);outcomeId=b.dataset.sellOutcome;setSide('sell');renderOutcomes();renderOrder();navigate('workspace');$('.order-panel').scrollIntoView({behavior:'smooth',block:'center'});});
}
function renderHistory() {
  if(!account.orders.length){$('#history-content').innerHTML='<div class="empty" style="border:0"><h3>还没有模拟成交</h3><p>成交后，这里会显示实际扣款、份额与模拟费用。</p></div>';return;}
  $('#history-content').innerHTML=`<div class="table-scroll"><table class="history-table"><thead><tr><th>时间 / 事件</th><th>方向</th><th>结果</th><th>份额</th><th>总支出 / 净回款</th><th>模拟费用</th><th>实现盈亏</th></tr></thead><tbody>${account.orders.map(o=>`<tr><td><strong>${esc(o.eventTitle)}</strong><small>${new Date(o.at).toLocaleString('zh-CN',{hour12:false})}</small></td><td><span class="side-label ${o.side==='sell'?'sell':''}">${o.side==='buy'?'买入':'卖出'}</span></td><td>${esc(o.outcomeTitle)}</td><td class="mono">${fmt(o.qty,4)}</td><td class="mono">${o.side==='buy'?'−':'+'}$${fmt(o.total)}</td><td class="mono">$${fmt(o.fee)}</td><td class="mono ${tone(o.realized||0)}">${o.side==='sell'?usd(o.realized):'—'}</td></tr>`).join('')}</tbody></table></div>`;
}

function showRules() {
  const live=event.mode!=='demo';
  showModal('事件与结算规则',`<p><strong>${esc(event.title)}</strong></p>${live?`<p>${esc(event.description)}</p><p>${event.exclusive?'来源标记结果互斥。':'来源未确认互斥关系。'}真实交易须以原始合约规则为准。</p>${event.outcomes.map(o=>`<h3>${esc(o.title)}</h3><p>${esc(o.rules||'来源未提供规则')}</p><p>${esc(o.rulesSecondary||'')}</p>`).join('')}<p><a href="${esc(event.apiUrl)}" target="_blank" rel="noopener noreferrer">查看原始事件 API 数据</a></p>`:`<p>此事件和所有价格均为产品演示。不是可交易的真实合约，也没有真实资金结算。</p><ul><li>每份 YES 在对应结果发生时兑付 1 虚拟 USDC，否则兑付 0。</li><li>所有结果互斥，且包含“其他”或完整价格区间，只有一个结果成立。</li>${event.id==='demo-sol'?'<li>价格边界归入较高区间。例如恰好 $150 属于 $150–$200。</li>':''}${event.id==='demo-ai'?'<li>榜单同分时，按 Google、Anthropic、OpenAI、其他的演示顺序选出唯一第一名。</li>':''}<li>模拟买卖费率均为 0.5%，来自产品演示设定。</li><li>成交遍历四档固定模拟盘口，超出深度时拒绝成交。</li></ul>`}<p style="font-size:12px">最终盈亏按结算规则计算；屏幕上的市场价格不保证等于真实发生概率。</p>`);
}
function showHelp(){showModal('组合是怎样算出来的？',`<h3>同一事件，逐个结局计算</h3><p>如果结果 A 发生，持有的 A 份额每份兑付 1 USDC，其余结果兑付 0。我们把该结局下全部兑付加起来，再减去该事件所有持仓的买入成本。</p><h3>加入一笔计划交易</h3><p>买入时，增加对应结果的份额和含费成本。卖出试算时，减少对应份额，并将本笔净回款计入试算盈亏。历史已实现盈亏独立显示在仓位页。</p><h3>价格与成交价</h3><p>市场价格为中间价。模拟成交会逐档消耗盘口深度，买价更高、卖价更低；每次收取 0.5% 模拟费用。小数份额保留四位，资金保留两位。</p><h3>数据与资金</h3><p>默认事件、公开买卖报价和历史成交价来自 Kalshi。仅在主动切换到演示练习时显示内置演示数据。可连接 Phantom Devnet 并读取测试余额；当前版本不请求钱包签名，也不发送真实交易。</p>`);}
$('#rules-button').onclick=showRules;$('#help-button').onclick=showHelp;$('#footer-help').onclick=showHelp;
$('#example-button').onclick=()=>{
  showModal('载入示例组合',`<p>这会用当前虚拟余额，模拟买入“${esc(event.outcomes[1].title)}”100 USDC 和“${esc(event.outcomes[2]?.title||event.outcomes[0].title)}”50 USDC。</p><p>已有仓位会保留。成交后你能直接比较，150 USDC 分散在两个结果时，每个结局分别意味着什么。</p>`,`<button class="button ghost" id="cancel-example">取消</button><button class="button primary" id="confirm-example">买入示例组合</button>`);
  $('#cancel-example').onclick=()=>$('#modal').close();$('#confirm-example').onclick=async()=>{$('#confirm-example').disabled=true;try{let next=buy(account,event,event.outcomes[1].id,100);next=buy(next,event,event.outcomes[2]?.id||event.outcomes[0].id,50);await save(next);$('#modal').close();$('#amount-input').value='25';renderEvent();toast('两笔示例交易已完成，试试调整右侧金额');}catch(e){if($('#confirm-example'))$('#confirm-example').disabled=false;toast(e.message);}};
};

async function download(content,name,type){try{const result=await exportDocument(content,name,type);if(result!=='cancelled')toast(isNative?'已打开系统分享，可保存到文件':'文件已导出');}catch(e){toast('导出失败：'+e.message);}}
function exportAccount(){void download(JSON.stringify(account,null,2),'parallel-account.json','application/json');}
function exportCSV(){if(!account.orders.length){toast('还没有可导出的交易记录');return;}const cell=v=>`"${String(v??'').replace(/^[=+@-]/, c=>"'"+c).replaceAll('"','""')}"`;const header=['时间','事件','结果','方向','份额','均价','费用','总支出或净回款','实现盈亏'];const rows=account.orders.map(o=>[o.at,o.eventTitle,o.outcomeTitle,o.side,o.qty,o.average,o.fee,o.total,o.realized??'']);void download('\uFEFF'+[header,...rows].map(row=>row.map(cell).join(',')).join('\r\n'),'parallel-trades.csv','text/csv;charset=utf-8');}
$$('[data-action="export"]').forEach(b=>b.onclick=exportAccount);$$('[data-action="csv"]').forEach(b=>b.onclick=exportCSV);
function showSettings(){showModal('账户与数据',`<p>你的模拟账户保存在当前设备中。可导出备份，并在另一台设备导入。</p><div class="settings-list"><button class="button ghost" id="export-account">导出账户 JSON</button><label class="button ghost file-label">导入账户备份<input type="file" accept="application/json,.json" id="import-account" hidden></label><button class="button ghost" id="export-csv">导出成交 CSV</button><button class="button danger" id="reset-account">重置模拟账户</button></div><p class="settings-warning" style="margin-top:20px">重置会清除当前设备的模拟仓位和记录，恢复 1,000 虚拟 USDC。不会影响任何真实钱包。</p>`);$('#export-account').onclick=exportAccount;$('#export-csv').onclick=exportCSV;$('#import-account').onchange=importAccount;$('#reset-account').onclick=()=>{showModal('重置模拟账户？','<p>当前模拟仓位和成交记录将从此设备清除。建议先导出账户 JSON。</p>','<button class="button ghost" id="cancel-reset">取消</button><button class="button danger" id="confirm-reset">确认重置</button>');$('#cancel-reset').onclick=()=>$('#modal').close();$('#confirm-reset').onclick=async()=>{$('#confirm-reset').disabled=true;await save(freshAccount());$('#modal').close();renderEvent();if(page==='positions')renderPositions();if(page==='history')renderHistory();toast('已恢复 1,000 虚拟 USDC');};};}
async function importAccount(e){try{const file=e.target.files[0];if(!file)return;if(file.size>2e6)throw new Error('备份文件超过 2 MB');const raw=JSON.parse(await file.text());if(!validateAccount(raw))throw new Error('账户格式不正确或包含无效数值');if(raw.positions.some(p=>!EVENTS.some(ev=>ev.id===p.eventId&&ev.outcomes.some(o=>o.id===p.outcomeId))))throw new Error('备份包含不支持的事件');showModal('替换当前模拟账户？',`<p>将导入 ${raw.positions.length} 个仓位、${raw.orders.length} 条记录，可用余额 ${fmt(raw.cash)} 虚拟 USDC。当前账户将被替换。</p>`,'<button class="button ghost" id="cancel-import">取消</button><button class="button primary" id="confirm-import">确认导入</button>');$('#cancel-import').onclick=()=>$('#modal').close();$('#confirm-import').onclick=async()=>{$('#confirm-import').disabled=true;await save(raw);$('#modal').close();renderEvent();if(page==='positions')renderPositions();if(page==='history')renderHistory();toast('账户备份已导入');};}catch(err){toast(err.message);}}
$('#settings-button').onclick=showSettings;

function showData(){showModal('市场数据来源',`<p>当前真实行情来自 Kalshi 公开 API，以美元计价，每 30 秒抓取一次；不是 Solana Devnet 上的可交易合约。</p><div class="data-status">${liveMode?'真实行情模式':'已主动选择演示模式'}${lastFetched?'\n最近抓取：'+new Date(lastFetched).toLocaleString('zh-CN',{hour12:false}):''}${feedError?'\n刷新错误：'+esc(feedError):''}</div><p>历史曲线仅使用接口返回的成交 K 线；缺失数据留空。当前报价和历史成交价可能不同。</p><div class="settings-list"><button class="button primary" id="load-live">刷新真实行情</button><button class="button ghost" id="use-demo">切换到演示练习</button></div><p style="font-size:12px;margin-top:16px">DFlow 接口当前返回 403，未冒充已接通。钱包与交易执行均独立显示状态。</p><p><a href="https://docs.kalshi.com/api-reference/events/get-events" target="_blank" rel="noopener noreferrer">Kalshi 官方接口说明</a></p>`);$('#load-live').onclick=async()=>{$('#load-live').disabled=true;await loadRealMarkets(true);$('#modal').close();};$('#use-demo').onclick=()=>{liveMode=false;events=[...EVENTS];feedError='';category='全部';query='';$('#search-input').value='';$$('[data-category]').forEach(b=>b.classList.toggle('active',b.dataset.category==='全部'));selectEvent(EVENTS[0].id);$('#modal').close();navigate('workspace');toast('已主动切换到演示练习，全部交易均为本机模拟');};}
$('#data-button').onclick=showData;
async function loadRealMarkets(force=false){
  if(refreshing||(!liveMode&&!force))return;
  refreshing=true;
  try{const incoming=await fetchRealEvents();const selected=event?.id;events=incoming;liveMode=true;feedError='';lastFetched=incoming[0].fetchedAt;const same=incoming.find(e=>e.id===selected);if(same){event=same;if(!event.outcomes.some(o=>o.id===outcomeId))outcomeId=event.outcomes[0].id;renderEventList();renderEvent();}else selectEvent(incoming[0].id);$('#no-events').classList.add('hidden');}
  catch(e){feedError=e.message;renderHeader();if(!events.length){$('#workspace-content').classList.add('hidden');$('#no-events').classList.remove('hidden');$('#no-events').textContent='真实行情读取失败：'+e.message+'。可点“数据来源”重试；不会自动填入演示数据。';}else toast('行情刷新失败，保留上次数据：'+e.message);}
  finally{refreshing=false;}
}
function renderLiveChart(){
  $('#market-chart').onpointermove=null;$('#market-chart').onpointerleave=null;
  const captured=event,key=`${event.id}/${range}`,token=++chartRequest,cached=historyCache.get(key);
  $('#chart-caption').textContent='Kalshi 历史成交价 · 不做插值补齐';
  const draw=series=>{
    if(token!==chartRequest||event.id!==captured.id||event.mode!=='live')return;
    const actual=series.filter(s=>s.points.length>1);
    if(!actual.length){$('#market-chart').innerHTML='<div class="empty" style="border:0;padding:40px 16px"><h3>当前区间暂无可用成交历史</h3><p>下方仍显示公开买卖报价，不绘制生成曲线。</p></div>';return;}
    const end=Math.floor(Date.now()/1000),span=range==='1H'?3600:range==='7D'?604800:86400,start=end-span,W=700,H=208,L=32,R=38,T=12,B=26,x=t=>L+(t-start)/span*(W-L-R),y=p=>T+(1-p)*(H-T-B);
    const grid=[0,.25,.5,.75,1].map(v=>`<line class="chart-grid" x1="${L}" y1="${y(v)}" x2="${W-R}" y2="${y(v)}"/><text class="chart-label" x="${W-R+6}" y="${y(v)+3}">${Math.round(v*100)}%</text>`).join('');
    const paths=actual.map(s=>{const o=captured.outcomes.find(o=>o.id===s.id);return `<path class="chart-line" stroke="${o.color}" d="${s.points.filter(p=>p.time>=start&&p.time<=end).map((p,i)=>`${i?'L':'M'}${x(p.time).toFixed(1)},${y(p.price).toFixed(1)}`).join(' ')}"/>`;}).join('');
    const times=[0,.5,1].map(v=>`<text class="chart-label" x="${L+v*(W-L-R)}" y="${H-2}" text-anchor="${v===0?'start':v===1?'end':'middle'}">${esc(new Date((start+span*v)*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}))}</text>`).join('');
    $('#market-chart').innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kalshi 真实历史成交价">${grid}${paths}${times}</svg>`;
    $('#chart-caption').textContent=`Kalshi 成交历史 · ${actual.length}/${captured.outcomes.length} 个结果有数据 · 右侧为美元公开报价`;
    $('#market-chart').onpointermove=null;$('#market-chart').onpointerleave=null;
  };
  if(cached&&Date.now()-cached.at<120000){draw(cached.series);return;}
  $('#market-chart').innerHTML='<div class="empty" style="border:0;padding:48px 16px">正在读取真实成交历史…</div>';
  fetchRealHistory(captured,range).then(results=>{const series=results.filter(r=>r.status==='fulfilled').map(r=>r.value);historyCache.set(key,{at:Date.now(),series});draw(series);}).catch(()=>draw([]));
}
function showWallet(){
  const w=getWalletState();
  showModal('Phantom · Solana Devnet',`<div class="network-banner">Solana Devnet · 测试网络</div><p>连接 Phantom 只获取公开地址；余额来自 Solana Devnet RPC。不会请求私钥、签名或转账。</p><div id="wallet-state"></div><div id="wallet-error" class="inline-error"></div><div class="settings-list"><button class="button primary" id="connect-phantom">${w.connected?'重新连接 Phantom':'连接 Phantom'}</button><label class="field-label" for="watch-address">或观察公开地址（不代表已连接钱包）</label><input class="wallet-address-input" id="watch-address" placeholder="Solana 公开地址" value="${esc(w.address||'')}" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="button ghost" id="watch-wallet">查询 Devnet 余额</button><button class="button ghost" id="wallet-refresh">刷新余额</button><button class="button ghost" id="wallet-disconnect">${w.connected?'断开钱包':'清除观察地址'}</button></div><p style="font-size:12px;margin-top:18px">模拟器内通常没有 Phantom；可先观察地址。真正连接需在已安装 Phantom 的 iPhone 或 Chrome 扩展中授权。</p>`);
  updateWalletUI();
  $('#connect-phantom').onclick=async()=>{const b=$('#connect-phantom');b.disabled=true;try{await connectPhantom();updateWalletUI();}catch(e){$('#wallet-error').textContent=e.message;}finally{b.disabled=false;}};
  $('#watch-wallet').onclick=async()=>{const b=$('#watch-wallet');b.disabled=true;try{await observeWallet($('#watch-address').value);updateWalletUI();}catch(e){$('#wallet-error').textContent=e.message;}finally{b.disabled=false;}};
  $('#wallet-refresh').onclick=async()=>{try{await refreshWalletBalance();updateWalletUI();}catch(e){$('#wallet-error').textContent=e.message;}};
  $('#wallet-disconnect').onclick=async()=>{await disconnectWallet();$('#watch-address').value='';updateWalletUI();};
}
function updateWalletUI(){
  const w=getWalletState();$('#wallet-button').textContent=w.address?`${w.connected?'Phantom':'观察'} · ${w.address.slice(0,4)}…${w.address.slice(-4)}`:'Phantom · Devnet';
  if(!$('#wallet-state'))return;
  $('#wallet-state').innerHTML=w.address?`<div class="wallet-card"><strong>${w.connected?'Phantom 已授权连接':'仅观察地址 · 未授权连接'}</strong><code>${esc(w.address)}</code><div class="wallet-balance">${w.balance===null?(w.error?'查询失败':'读取中…'):fmt(Number(BigInt(w.balance))/1e9,6)+' SOL'}</div><small>Devnet ${w.slot?'· slot '+esc(w.slot):''}${w.checkedAt?' · '+new Date(w.checkedAt).toLocaleTimeString('zh-CN',{hour12:false}):''}</small><a href="https://explorer.solana.com/address/${encodeURIComponent(w.address)}?cluster=devnet" target="_blank" rel="noopener noreferrer">在 Solana Explorer 查看</a></div>`:'<div class="data-status">尚未连接，也没有观察地址。</div>';
  if(w.error)$('#wallet-error').textContent=w.error;
}
$('#wallet-button').onclick=showWallet;window.addEventListener('parallel-wallet',updateWalletUI);
window.addEventListener('parallel-watch-request',e=>{showWallet();$('#watch-address').value=e.detail.address;});

window.addEventListener('storage',e=>{if(e.key===KEY){try{const next=JSON.parse(e.newValue);if(validateAccount(next)){account=next;renderEvent();if(page==='positions')renderPositions();if(page==='history')renderHistory();if($('#modal').open)$('#modal').close();toast('模拟账户已与另一个标签页同步');}}catch{}}});
$('#workspace-content').classList.add('hidden');$('#example-button').classList.add('hidden');$('#no-events').classList.remove('hidden');$('#no-events').textContent='正在读取 Kalshi 真实事件与报价…';
renderEventList();renderHeader();navigate(['workspace','positions','history'].includes(location.hash.slice(1))?location.hash.slice(1):'workspace');
if(storageIssue)toast(storageIssue);

await initializeWallet();
void loadRealMarkets();
setInterval(()=>{if(liveMode&&document.visibilityState==='visible')void loadRealMarkets();},30000);
document.addEventListener('visibilitychange',()=>{if(liveMode&&document.visibilityState==='visible')void loadRealMarkets();});
