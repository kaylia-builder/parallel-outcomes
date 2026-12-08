import {fetchSource} from './source-client.js';
import {SOURCES,referenceScenario} from './market-sources.js';
import {routeFromHash} from './navigation.js';
import {singleFlight} from './auto-sync.js';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=n=>Number(Object.is(n,-0)?0:n).toLocaleString('en-US',{maximumFractionDigits:4}),time=t=>new Date(t).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
export function createBrowseUI(){
  const catalogs=new Map(),drafts=new Map(),flights=new Map();let event=null,version=0,detailKey=null;
  const source=()=>$('#market-source').value;
  const request=(s,id=null)=>{const key=s+':'+(id||'catalog');if(!flights.has(key))flights.set(key,singleFlight(()=>fetchSource(s,id)));return flights.get(key)();};
  function renderList(){
    const s=source();if(s==='pm')return;const data=catalogs.get(s),search=$('#market-search').value.trim().toLowerCase(),filter=$('#market-filter').value;
    if(!data){$('#market-count').textContent='正在同步行情…';$('#market-list').innerHTML='';return;}
    const list=data.events.filter(e=>(filter==='all'||filter==='open')&&e.title.toLowerCase().includes(search));
    $('#market-count').textContent=`${list.length} 个市场 · 更新 ${time(data.fetchedAt)}`;
    $('#market-list').innerHTML=list.length?list.map(e=>`<a class="market-card" href="#/browse/${s}/${encodeURIComponent(e.id)}"><div class="card-meta"><span class="tag">${SOURCES[s].name} · 行情</span><span>${e.outcomes.length} 个结果</span></div><h2>${esc(e.title)}</h2><div class="card-bottom"><span>截止 ${time(e.outcomes[0].closeTime)}</span><b>查看行情 →</b></div></a>`).join(''):'<div class="empty-state"><h2>没有匹配的市场</h2><p>此来源当前展示开放的多结果事件。</p></div>';
  }
  async function refreshCatalog(){
    const s=source();if(s==='pm')return;$('#markets-refresh').disabled=true;
    try{const data=await request(s);catalogs.set(s,data);if(source()===s){$('#market-error').textContent='';renderList();}}
    catch(e){if(source()===s){$('#market-error').textContent='更新失败，保留上次数据：'+e.message;if(!catalogs.has(s))$('#market-count').textContent='行情暂不可用';}throw e;}
    finally{if(source()===s)$('#markets-refresh').disabled=false;}
  }
  function storeInputs(){if(!detailKey)return;for(const input of all('[data-browse-amount]'))drafts.set(detailKey+':'+input.dataset.browseAmount,input.value);}
  function renderDetail(){
    if(!event)return;const e=event,s=SOURCES[e.source];$('#browse-title').textContent=e.title;$('#browse-meta').textContent=`${s.name} · ${s.asset} · 行情`;$('#browse-updated').textContent=`更新 ${time(e.fetchedAt)}`;
    $('#browse-original').href=e.sourceUrl;$('#browse-broker').href='#/broker/'+e.source;$('#browse-broker').textContent=e.source==='kalshi'?'进入模拟盘交易 →':'连接账户并交易 →';$('#browse-rules').innerHTML=e.outcomes.map(o=>`<details class="wallet-help"><summary>${esc(o.title)}</summary><p class="raw-rule">${esc(o.rules||'请在原平台查看完整规则。')}</p></details>`).join('');
    const ids=e.outcomes.map(o=>o.id).join('|'),old=$('#browse-legs').dataset.ids;
    if(ids!==old){storeInputs();$('#browse-legs').dataset.ids=ids;$('#browse-legs').innerHTML=e.outcomes.map(o=>`<div class="trade-leg"><div class="leg-top"><h3>${esc(o.title)}</h3><span class="leg-price" data-browse-price="${esc(o.id)}"></span></div><label ${e.exclusive?'':'hidden'}>试算投入 · USD<input data-browse-amount="${esc(o.id)}" type="number" min="0" max="10000" step="0.000001" inputmode="decimal" placeholder="0" aria-label="${esc(o.title)} 试算金额" value="${esc(drafts.get(detailKey+':'+o.id)||'')}"></label><p class="subtle" data-browse-ask="${esc(o.id)}"></p>${e.source==='polymarket'?`<a class="back-link" href="#/broker/polymarket/${esc(o.id)}">交易此结果 →</a>`:''}</div>`).join('');}
    e.outcomes.forEach(o=>{$(`[data-browse-price="${o.id}"]`).textContent=number(o.price*100)+'%';$(`[data-browse-ask="${o.id}"]`).textContent=o.ask?`YES 卖一价 $${number(o.ask)}`:'暂无有效卖价';});
    $('#browse-summary-panel').hidden=!e.exclusive;$('#browse-independent').hidden=e.exclusive;
    renderSummary();
  }
  function renderSummary(){
    storeInputs();if(!event?.exclusive)return;
    try{
      if(Date.now()-Date.parse(event.fetchedAt)>90000)throw new Error('参考报价已过期，等待重新同步');
      const inputs=all('[data-browse-amount]').map(x=>x.validity.badInput?'invalid':x.value),q=referenceScenario(event,inputs);
      $('#browse-total').textContent=number(q.total)+' USD';$('#browse-scenarios').innerHTML=q.scenarios.map(r=>`<article class="scenario-row"><div><span>${esc(r.name)}${r.name==='以上结果均未胜出'?'':' 胜出'}</span><strong class="${r.change<0?'loss':'gain'}">${r.change>0?'+':''}${number(r.change)}</strong></div><div class="scenario-numbers"><span>参考兑付 ${number(r.payout)} USD</span></div></article>`).join('');$('#browse-analysis-error').textContent='';
    }catch(e){$('#browse-scenarios').innerHTML='';$('#browse-total').textContent='—';$('#browse-analysis-error').textContent=e.message;}
  }
  async function refreshDetail(){
    const route=routeFromHash(location.hash),v=version;if(route.page!=='browse')return;
    let data;try{data=await request(route.source,route.event);}catch(e){if(v!==version||location.hash!==`#/browse/${route.source}/${route.event}`)return;throw e;}
    if(v!==version||location.hash!==`#/browse/${route.source}/${route.event}`)return;
    event=data.events[0];$('#browse-error').textContent='';renderDetail();
  }
  async function open(route){
    version++;event=null;detailKey=route.source+':'+route.event;$('#browse-legs').dataset.ids='';$('#browse-legs').innerHTML='';$('#browse-scenarios').innerHTML='';$('#browse-title').textContent='正在读取行情…';$('#browse-meta').textContent=SOURCES[route.source].name+' · 只读';$('#browse-error').textContent='';$('#browse-updated').textContent='';$('#browse-rules').innerHTML='';$('#browse-original').hidden=true;$('#browse-summary-panel').hidden=true;$('#browse-independent').hidden=true;
    const cached=catalogs.get(route.source)?.events.find(x=>x.id===route.event);if(cached){event=cached;renderDetail();$('#browse-original').hidden=false;}
    try{await refreshDetail();if(event)$('#browse-original').hidden=false;}catch(e){$('#browse-error').textContent='更新失败，保留上次数据：'+e.message;}
  }
  $('#browse-legs').oninput=renderSummary;$('#browse-refresh').onclick=()=>void refreshDetail().catch(e=>{$('#browse-error').textContent='更新失败：'+e.message;});
  return {renderList,refreshCatalog,refreshDetail,open,renderSummary};
}
