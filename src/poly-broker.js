import {createPublicClient,createSecureClient,OrderSide} from '@polymarket/client';
import {fetchBalanceAllowance} from '@polymarket/client/actions';
import {signerFrom} from '@polymarket/client/viem';
import {createWalletClient,custom} from 'viem';
import {polygon} from 'viem/chains';
import {orderInput} from './broker-policy.js';
export function createPolyBroker({publicClient=createPublicClient(),secure=createSecureClient,readBalance=fetchBalanceAllowance,getProvider=()=>window.phantom?.ethereum||window.ethereum,now=()=>Date.now()}={}){
  let client=null,provider=null,owner=null,generation=0;const prepared=new WeakSet();
  function disconnect(){generation++;client=null;owner=null;provider=null;}
  async function identity(){if(!client||!provider)throw new Error('请连接 Polymarket 账户');const a=await provider.request({method:'eth_accounts'});if(a?.[0]?.toLowerCase()!==owner?.toLowerCase()){disconnect();throw new Error('钱包已切换，请重新连接 Polymarket');}const chain=await provider.request({method:'eth_chainId'});if(BigInt(chain)!==137n)throw new Error('请将 EVM 钱包切换到 Polygon');return client.account;}
  async function connect(wallet){
    disconnect();
    if(!/^0x[0-9a-fA-F]{40}$/.test(wallet||''))throw new Error('请输入 Polymarket 账户钱包地址（0x 开头）');
    provider=getProvider();if(!provider?.request)throw new Error('请在支持 EVM 钱包扩展的浏览器中连接；iOS 可使用钱包内的浏览器');
    const accounts=await provider.request({method:'eth_requestAccounts'});owner=accounts?.[0];if(!owner)throw new Error('钱包未授权');
    if(BigInt(await provider.request({method:'eth_chainId'}))!==137n)throw new Error('请在钱包中切换到 Polygon 后重新连接');
    if(wallet.toLowerCase()!==owner.toLowerCase()&&/^0x0*$/.test(await provider.request({method:'eth_getCode',params:[wallet,'latest']})))throw new Error('此账户钱包尚未部署，请先在 Polymarket 完成开户');
    const walletClient=createWalletClient({account:owner,chain:polygon,transport:custom(provider)});
    const signer=signerFrom(walletClient),readOnlySigner={...signer,sendTransaction:()=>{throw new Error('请先在 Polymarket 完成账户部署或交易授权');}};
    // Authentication may sign a login challenge, but never deploys/funds/approves a wallet here.
    try{client=await secure({wallet,signer:readOnlySigner});generation++;await identity();return client.account;}catch(e){disconnect();throw e;}
  }
  async function account(){await identity();const [balance,orders,positions]=await Promise.all([readBalance(client,{assetType:'COLLATERAL'}),client.listOpenOrders().firstPage(),client.listPositions().firstPage()]);
    return {balance:Number(balance.balance)/1e6,orders:orders.items||[],positions:positions.items||[],wallet:client.account.wallet};
  }
  async function prepare(marketId,values){await identity();const v=orderInput(values),[market,a]=await Promise.all([publicClient.fetchMarket({id:marketId}),account()]);
    if(!market.state?.acceptingOrders||market.state.closed||Date.parse(market.state.endDate)<=now())throw new Error('此市场当前不接受订单');
    const outcome=market.outcomes?.[v.outcome],assetId=market.version==='v2'?outcome?.positionId:outcome?.tokenId;if(!assetId)throw new Error('市场交易标识缺失');
    const book=await publicClient.fetchOrderBook({assetId}),tick=Number(book.tickSize??book.tick_size),min=Number(book.minOrderSize??book.min_order_size);
    if(!Number.isFinite(tick)||!Number.isFinite(min)||tick<=0||min<=0)throw new Error('市场最小价格与份额读取失败');
    if(Number(v.size)<min||Math.abs(Number(v.price)/tick-Math.round(Number(v.price)/tick))>1e-6)throw new Error(`最少 ${min} 份，价格步长 ${tick}`);
    if(v.side==='buy'&&a.balance<v.cost)throw new Error('Polymarket pUSD 余额不足');
    if(v.side==='sell'&&!a.positions.some(p=>String(p.assetId)===String(assetId)&&Number(p.size)>=Number(v.size)))throw new Error('可卖出 Polymarket 份额不足');
    const approvals=await client.fetchTradingApprovalsState();if(!approvals.isFullyApproved)throw new Error('请先在 Polymarket 完成交易授权，再返回下单');
    const request=Object.freeze({assetId,price:v.price,size:v.size,side:v.side==='buy'?OrderSide.BUY:OrderSide.SELL,expiration:Math.floor(now()/1000)+360});
    const order=Object.freeze({...v,request,assetId,marketId,marketName:market.question||marketId,owner:client.account.wallet,generation,preparedAt:now(),environment:'production',expiresAt:request.expiration});prepared.add(order);return order;
  }
  async function submit(o){await identity();if(!prepared.has(o)||o.generation!==generation||o.owner!==client.account.wallet||now()-o.preparedAt>20000)throw new Error('订单预览已失效，请重新预览');prepared.delete(o);
    let signed;try{signed=await client.createLimitOrder(o.request);await identity();if(now()-o.preparedAt>180000)throw new Error('签名耗时过长，本次未提交');}catch(e){e.mayHaveSubmitted=false;throw e;}
    try{const result=await client.postOrder(signed);if(!result.ok){const e=new Error(result.message||'订单被拒绝');e.mayHaveSubmitted=false;throw e;}return result;}catch(e){if(e.mayHaveSubmitted!==false)e.mayHaveSubmitted=true;throw e;}
  }
  async function cancel(id){await identity();return client.cancelOrder({orderId:id});}
  return {connect,disconnect,connected:()=>Boolean(client),identity:()=>client?.account?.wallet,account,prepare,submit,cancel};
}
