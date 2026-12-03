export const COLORS = ['#137c73','#648cca','#d7a24b','#a680a8','#d66f59','#718953'];
export const EVENTS = [
  {id:'demo-fed', mode:'demo', category:'宏观', icon:'↗', title:'下一次利率决议，会走向哪一个结果？', shortTitle:'下一次利率决议', description:'用一个互斥的四结果事件，比较市场定价与组合在不同结局下的表现。', closes:'演示结算日', exclusive:true, exhaustive:true, source:'演示数据', outcomes:[
    {id:'cut50',title:'降息 50 基点',subtitle:'宽松加速',price:0.08,change:-1.4},
    {id:'cut25',title:'降息 25 基点',subtitle:'温和宽松',price:0.57,change:3.2},
    {id:'hold',title:'维持不变',subtitle:'利率持平',price:0.33,change:-1.6},
    {id:'other',title:'其他决议',subtitle:'加息或其他调整',price:0.02,change:-0.2}]},
  {id:'demo-sol',mode:'demo',category:'加密',icon:'◎',title:'SOL 在演示结算日，会落在哪个价格区间？',shortTitle:'SOL 结算价格区间',description:'所有区间互斥，边界值归入较高区间。价格仅用于演示，不对应实时 SOL 行情。',closes:'演示结算日',exclusive:true,exhaustive:true,source:'演示数据',outcomes:[
    {id:'below100',title:'低于 $100',subtitle:'SOL < 100',price:0.12,change:-0.8},
    {id:'100to150',title:'$100 – $150',subtitle:'100 ≤ SOL < 150',price:0.31,change:1.2},
    {id:'150to200',title:'$150 – $200',subtitle:'150 ≤ SOL < 200',price:0.39,change:0.6},
    {id:'above200',title:'$200 及以上',subtitle:'SOL ≥ 200',price:0.18,change:-1.0}]},
  {id:'demo-ai',mode:'demo',category:'科技',icon:'✳',title:'演示榜单结算时，哪家机构会排名第一？',shortTitle:'AI 榜单第一名',description:'演示榜单只取一个第一名；同分时按演示规则中的优先顺序裁定。',closes:'演示结算日',exclusive:true,exhaustive:true,source:'演示数据',outcomes:[
    {id:'google',title:'Google',subtitle:'演示机构 A',price:0.42,change:2.3},
    {id:'anthropic',title:'Anthropic',subtitle:'演示机构 B',price:0.28,change:-0.6},
    {id:'openai',title:'OpenAI',subtitle:'演示机构 C',price:0.23,change:-1.4},
    {id:'other',title:'其他机构',subtitle:'包括其余所有机构',price:0.07,change:-0.3}]}
].map(e => ({...e,outcomes:e.outcomes.map((o,i)=>({...o,color:COLORS[i]}))}));
export function historyFor(event, points = 40) {
  return Array.from({length:points}, (_,t) => {
    const mix = t/(points-1);
    const raw = event.outcomes.map((o,i) => Math.max(.003,o.price + (1-mix)*(Math.sin(t*.27+i*1.8)*.025 + (i===1?-.075:i===2?.055:.01))));
    const sum = raw.reduce((a,b)=>a+b,0);
    return raw.map(v=>v/sum);
  });
}
