import { EVENTS, historyFor, COLORS } from './data.js';
import { FEE_RATE, freshAccount, quoteBuy, quoteSell, buy, sell, scenarios, validateAccount, money } from './engine.js';
import { isNative, initializeNative, loadStoredAccount, storeAccount, exportDocument } from './native.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v,d=2) => Number(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const usd = v => `${v < -.005 ? '−' : v > .005 ? '+' : ''}$${fmt(Math.abs(v))}`;
const tone = v => v < -.005 ? 'negative' : v > .005 ? 'positive' : 'muted';
const pct = v => `${fmt(v*100,1).replace('.0','')}%`;
const KEY = 'parallel-account-v1';
let storageIssue = '';
let account = freshAccount();
await initializeNative();
try { const saved = await loadStoredAccount(KEY); if(saved) { const data=JSON.parse(saved); if(validateAccount(data)) account=data; else storageIssue='已保存的账户数据无效，已启用新的模拟账户。'; } } catch { storageIssue='设备存储不可用。本次操作只能在当前页面保留，请导出账户数据。'; }
let events = [...EVENTS];
let event = events[0];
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
  $('#footer-state').textContent=storageIssue?'设备存储异常 · 请导出数据':`演示模式 · ${isNative?'iPhone 本地保存':'数据保存在本机'}`;
}
function renderEvent() {
  renderHeader();
  $('#event-title').textContent=event.title;
  $('#event-category').textContent=event.category;
  $('#event-source').textContent=event.mode==='demo'?'演示事件 · 非真实市场':`${event.source} · 实时只读`;
  $('#event-close').textContent=event.closes;
  $('#event-description').textContent=event.description;
  $('#outcomes-count').textContent=event.outcomes.length;
  $('#relationship-label').textContent=event.exclusive&&event.exhaustive?'互斥 · 覆盖完整':'结果关系待核实';
  $('#example-button').disabled=event.mode!=='demo';
  renderChart(); renderOutcomes(); renderOrder();
}
function renderOutcomes() {
  $('#outcomes-body').innerHTML=event.outcomes.map(o=>{
    const pos=account.positions.find(p=>p.eventId===event.id&&p.outcomeId===o.id);
    return `<tr class="${o.id===outcomeId?'selected':''}"><td><div class="outcome-name"><span class="color-dot" style="background:${o.color}"></span><span><strong>${esc(o.title)}</strong><small>${esc(o.subtitle||'YES 合约')}</small></span></div></td><td><div class="price-cell">${pct(o.price)}</div><div class="price-bar"><span style="width:${Math.round(o.price*100)}%;background:${o.color}"></span></div></td><td class="mono ${o.change<0?'negative':'positive'}">${event.mode==='demo'?`${o.change>0?'+':''}${fmt(o.change,1)} pp`:'—'}</td><td class="mono ${pos?'':'muted'}">${pos?fmt(pos.qty,2):'—'}</td><td><button class="select-outcome" data-outcome="${esc(o.id)}" aria-label="选择 ${esc(o.title)}">${o.id===outcomeId?'已选':'选择'}</button></td></tr>`;
  }).join('');
  $$('#outcomes-body [data-outcome]').forEach(b=>b.onclick=()=>{
    outcomeId=b.dataset.outcome;
    if(side==='sell') setSide('sell');
    renderOutcomes(); renderOrder();
  });
}
function renderChart() {
  $('#chart-legend').innerHTML=event.outcomes.map(o=>`<span class="legend-item"><span class="color-dot" style="background:${o.color}"></span>${esc(o.title)} <strong>${pct(o.price)}</strong></span>`).join('');
  if(event.mode!=='demo') {
    $('#market-chart').innerHTML=`<div class="empty" style="border:0;padding:48px 16px"><h3>实时价格快照</h3><p>此接口未提供历史轨迹，不生成推测曲线。</p></div>`;
    $('#chart-caption').textContent='DFlow 价格快照 · 不含模拟历史'; return;
  }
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
  if(!event.exclusive||!event.exhaustive) {
    $('#scenario-summary').innerHTML='<span>当前事件的互斥性或覆盖范围未经核实。</span>';
    $('#scenario-cards').innerHTML='<div class="empty" style="grid-column:1/-1">为避免错误的结算试算，暂不生成分支盈亏。</div>';return;
  }
  const draft=getDraft(), rows=scenarios(account,event,draft), cost=account.positions.filter(p=>p.eventId===event.id).reduce((s,p)=>s+p.cost,0), net=cost+(draft?draft.quote.total*(side==='sell'?-1:1):0);
  const values=rows.map(r=>r.projectedPnl), max=Math.max(...values.map(Math.abs),1);
  $('#scenario-summary').innerHTML=`<span>当前持仓成本<strong>$${fmt(cost)}</strong></span><span>试算净投入<strong>$${fmt(net)}</strong></span><span>最差结局<strong class="${tone(Math.min(...values))}">${usd(Math.min(...values))}</strong></span>`;
  $('#scenario-cards').innerHTML=rows.map(r=>`<div class="scenario-card"><div><span class="scenario-name"><span class="color-dot" style="background:${r.color}"></span>${esc(r.title)}</span><span class="scenario-probability">${pct(r.price)}</span></div><div class="scenario-pnl ${tone(r.projectedPnl)}">${usd(r.projectedPnl)}</div><div class="scenario-current"><span>${draft?'交易后预计盈亏':'当前预计盈亏'}</span><span>当前 ${usd(r.pnl)}</span></div><div class="scenario-bar"><span style="background:${r.projectedPnl>=0?'#74ad95':'#d4a18d'};left:${r.projectedPnl<0?50-Math.abs(r.projectedPnl)/max*48:50}%;width:${Math.abs(r.projectedPnl)/max*48}%"></span></div><div class="scenario-current"><span>结算预计兑付</span><span class="mono">$${fmt(r.projectedPayout)}</span></div></div>`).join('');
}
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
  showModal('事件与结算规则',`<p><strong>${esc(event.title)}</strong></p>${live?`<p>${esc(event.description)}</p><p>当前只展示接口原始结果列表；结果是否互斥、是否覆盖完整尚未核实，因此不进行组合结算试算。</p>`:`<p>此事件和所有价格均为产品演示。不是可交易的真实合约，也没有真实资金结算。</p><ul><li>每份 YES 在对应结果发生时兑付 1 虚拟 USDC，否则兑付 0。</li><li>所有结果互斥，且包含“其他”或完整价格区间，只有一个结果成立。</li>${event.id==='demo-sol'?'<li>价格边界归入较高区间。例如恰好 $150 属于 $150–$200。</li>':''}${event.id==='demo-ai'?'<li>榜单同分时，按 Google、Anthropic、OpenAI、其他的演示顺序选出唯一第一名。</li>':''}<li>模拟买卖费率均为 0.5%，来自产品演示设定。</li><li>成交遍历四档固定模拟盘口，超出深度时拒绝成交。</li></ul>`}<p style="font-size:12px">最终盈亏按结算规则计算；屏幕上的市场价格不保证等于真实发生概率。</p>`);
}
function showHelp(){showModal('组合是怎样算出来的？',`<h3>同一事件，逐个结局计算</h3><p>如果结果 A 发生，持有的 A 份额每份兑付 1 USDC，其余结果兑付 0。我们把该结局下全部兑付加起来，再减去该事件所有持仓的买入成本。</p><h3>加入一笔计划交易</h3><p>买入时，增加对应结果的份额和含费成本。卖出试算时，减少对应份额，并将本笔净回款计入试算盈亏。历史已实现盈亏独立显示在仓位页。</p><h3>价格与成交价</h3><p>市场价格为中间价。模拟成交会逐档消耗盘口深度，买价更高、卖价更低；每次收取 0.5% 模拟费用。小数份额保留四位，资金保留两位。</p><h3>数据与资金</h3><p>内置三个事件使用标记清楚的演示数据。实时市场接入为只读模式，不生成虚构的历史轨迹。当前版本不请求钱包签名，也不发送真实交易。</p>`);}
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

function showData(){showModal('市场数据',`<p>内置演示事件可以完整试算和模拟买卖。也可尝试读取 DFlow 的 Solana 预测市场公开接口。</p><div class="data-status" id="data-status">演示模式：3 个事件，价格、历史、盘口均为演示数据。\n实时模式：只读；接口可能需要访问权限，失败时保留演示数据。</div><div class="settings-list"><button class="button primary" id="load-live">读取 DFlow 实时事件</button><button class="button ghost" id="use-demo">返回演示事件</button></div><p style="font-size:12px;margin-top:20px">数据来源：<a href="https://dflow.net" target="_blank" rel="noopener noreferrer">DFlow</a>。此版本未接入真实下单，实时事件的结算关系仍需核实。</p>`);$('#load-live').onclick=loadLive;$('#use-demo').onclick=()=>{fetchController?.abort();events=[...EVENTS];category='全部';query='';$('#search-input').value='';$$('[data-category]').forEach(b=>b.classList.toggle('active',b.dataset.category==='全部'));selectEvent(EVENTS[0].id);$('#modal').close();navigate('workspace');toast('已切换到演示事件');};}
$('#data-button').onclick=showData;
async function loadLive(){const status=$('#data-status'),button=$('#load-live');button.disabled=true;button.textContent='正在读取…';status.classList.remove('error');status.textContent='正在连接 DFlow 公开接口…';fetchController?.abort();fetchController=new AbortController();const timer=setTimeout(()=>fetchController.abort(),12000);try{const response=await fetch('https://prediction-markets-api.dflow.net/api/v1/events?limit=100&withNestedMarkets=true',{signal:fetchController.signal});if(!response.ok)throw new Error(`接口返回 HTTP ${response.status}`);const raw=await response.json();const source=Array.isArray(raw)?raw:raw.events||raw.data;if(!Array.isArray(source))throw new Error('接口结构与预期不符');const live=source.map(normalizeDFlow).filter(Boolean).slice(0,12);if(!live.length)throw new Error('未找到包含有效报价的多结果事件');events=[...EVENTS,...live];category='全部';query='';$('#search-input').value='';$$('[data-category]').forEach(b=>b.classList.toggle('active',b.dataset.category==='全部'));selectEvent(live[0].id);$('#modal').close();navigate('workspace');toast(`已读取 ${live.length} 个多结果事件（只读）`);}catch(err){status.classList.add('error');status.textContent=`实时接入未成功：${err.name==='AbortError'?'连接超时或请求取消':err.message}。\n当前仍为演示数据，没有把模拟价格显示为实时行情。`;button.disabled=false;button.textContent='重试读取';}finally{clearTimeout(timer);}}
function normalizeDFlow(raw){if(!raw||typeof raw.title!=='string'||!Array.isArray(raw.markets)||raw.markets.length<2)return null;const outcomes=raw.markets.map((m,i)=>{const bid=Number(m.yesBid),ask=Number(m.yesAsk);if(!Number.isFinite(bid)||!Number.isFinite(ask)||bid<0||ask<=0||bid>ask||ask>1)return null;const id=m.ticker||m.marketTicker,title=m.yesSubTitle||m.title;if(typeof id!=='string'||typeof title!=='string')return null;return{id,title,price:(bid+ask)/2,color:COLORS[i%COLORS.length],subtitle:'接口 YES 报价',change:0};});if(outcomes.some(o=>!o)||outcomes.length>12)return null;const id=raw.ticker||raw.eventTicker;if(typeof id!=='string')return null;return{id:`dflow-${id}`,mode:'live',category:'实时',icon:'◈',title:raw.title,shortTitle:raw.title,description:typeof raw.subTitle==='string'?raw.subTitle:'DFlow 原始事件结果列表。结算关系尚未核实，暂不生成组合试算。',closes:'以原始市场规则为准',exclusive:false,exhaustive:false,source:'DFlow',outcomes};}

window.addEventListener('storage',e=>{if(e.key===KEY){try{const next=JSON.parse(e.newValue);if(validateAccount(next)){account=next;renderEvent();if(page==='positions')renderPositions();if(page==='history')renderHistory();if($('#modal').open)$('#modal').close();toast('模拟账户已与另一个标签页同步');}}catch{}}});
renderEventList();renderEvent();navigate(['workspace','positions','history'].includes(location.hash.slice(1))?location.hash.slice(1):'workspace');
if(storageIssue)toast(storageIssue);
