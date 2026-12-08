const ticker=x=>typeof x==='string'&&/^[A-Z0-9][A-Z0-9._-]{0,149}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{8,64}$/.test(x);
export function orderInput({price,size,side='buy',outcome='yes'}){
  if(!['buy','sell'].includes(side)||!['yes','no'].includes(outcome))throw new Error('交易方向无效');
  if(!/^\d+(?:\.\d{1,4})?$/.test(String(price))||Number(price)<=0||Number(price)>=1)throw new Error('限价须在 0 与 1 之间，最多 4 位小数');
  if(!/^\d+(?:\.\d{1,2})?$/.test(String(size))||Number(size)<=0||Number(size)>10000)throw new Error('份额须在 0–10,000 之间，最多 2 位小数');
  return {price:String(price),size:String(size),side,outcome,cost:Number(price)*Number(size)};
}
export function kalshiOrder(t,values,id){
  if(!ticker(t)||!uuid(id))throw new Error('市场或订单 ID 无效');const v=orderInput(values);
  // Kalshi V2 is one YES-price book. Buying NO is an ask at 1 - NO price.
  const yesPrice=v.outcome==='yes'?Number(v.price):1-Number(v.price);
  return {ticker:t,side:(v.side==='buy')===(v.outcome==='yes')?'bid':'ask',count:v.size,price:yesPrice.toFixed(4),time_in_force:'good_till_canceled',self_trade_prevention_type:'taker_at_cross',client_order_id:id};
}
export function kalshiRequest(input,now=Date.now()){
  if(!input||input.environment!=='demo')throw new Error('当前仅开放 Kalshi Demo 交易');
  const method=input.method,path=input.path;let needsAuth=true;
  if(method==='GET'&&(path==='/events?status=open&with_nested_markets=true&limit=100'||/^\/markets\/[A-Z0-9][A-Z0-9._-]{0,149}$/.test(path)))needsAuth=false;
  else if(method==='GET'&&(path==='/portfolio/balance'||path==='/portfolio/orders?limit=100'||path==='/portfolio/positions?limit=100'||/^\/portfolio\/orders\/[a-zA-Z0-9-]{1,100}$/.test(path))){}
  else if(method==='POST'&&path==='/portfolio/events/orders'){
    const b=input.body;if(!b||!ticker(b.ticker)||!uuid(b.client_order_id)||!['bid','ask'].includes(b.side)||!/^\d+(?:\.\d{1,2})?$/.test(b.count)||Number(b.count)<=0||Number(b.count)>10000||!/^0\.\d{4}$/.test(b.price)||Number(b.price)<=0||Number(b.price)>=1||b.time_in_force!=='good_till_canceled'||b.self_trade_prevention_type!=='taker_at_cross'||Object.keys(b).some(k=>!['ticker','side','count','price','time_in_force','self_trade_prevention_type','client_order_id'].includes(k)))throw new Error('不支持的模拟订单');
  }else if(method==='DELETE'&&/^\/portfolio\/events\/orders\/[a-zA-Z0-9-]{1,100}\?market_ticker=[A-Z0-9][A-Z0-9._-]{0,149}$/.test(path)){}
  else throw new Error('不支持的模拟交易请求');
  const headers={'Content-Type':'application/json'};
  if(needsAuth){const a=input.auth;if(!a||!/^[a-zA-Z0-9-]{8,100}$/.test(a.key)||!/^\d{13}$/.test(a.timestamp)||Math.abs(now-Number(a.timestamp))>60000||!/^[a-zA-Z0-9+/=]{80,700}$/.test(a.signature))throw new Error('模拟账户授权无效');
    headers['KALSHI-ACCESS-KEY']=a.key;headers['KALSHI-ACCESS-TIMESTAMP']=a.timestamp;headers['KALSHI-ACCESS-SIGNATURE']=a.signature;
  }
  if(method!=='POST'&&input.body!==undefined)throw new Error('请求正文无效');
  return {url:'https://external-api.demo.kalshi.co/trade-api/v2'+path,method,headers,...(method==='POST'?{body:JSON.stringify(input.body)}:{})};
}
