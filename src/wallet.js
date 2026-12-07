import { createClient, createSolanaRpc, address, getTransactionEncoder, getTransactionDecoder } from '@solana/kit';
import { walletSigner } from '@solana/kit-plugin-wallet';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { AppLauncher } from '@capacitor/app-launcher';
import { Preferences } from '@capacitor/preferences';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

export const DEVNET='https://api.devnet.solana.com';
const native=Capacitor.isNativePlatform();
const client=createClient().use(walletSigner({chain:'solana:devnet',storage:null,autoConnect:false,filter:w=>w.name==='Phantom'}));
const rpc=createSolanaRpc(DEVNET);
let state={address:null,connected:false,mode:'disconnected',balance:null,slot:null,checkedAt:null,error:null};
let pending=null,balanceGeneration=0,nativeSession=null,pendingSign=null;
function clearSession(){if(nativeSession)nativeSession.pair.secretKey.fill(0);nativeSession=null;if(pendingSign){clearTimeout(pendingSign.timer);pendingSign.reject(new Error('钱包已断开'));pendingSign=null;}}
const WATCH_KEY='parallel-watch-address-v1';
async function rememberAddress(value){
  if(native){if(value)await Preferences.set({key:WATCH_KEY,value});else await Preferences.remove({key:WATCH_KEY});}
  else{if(value)localStorage.setItem(WATCH_KEY,value);else localStorage.removeItem(WATCH_KEY);}
}
const emit=()=>window.dispatchEvent(new CustomEvent('parallel-wallet',{detail:{...state}}));
export const getWalletState=()=>({...state});
export function validateWalletAddress(value){try{if(typeof value!=='string')throw new Error();return address(value.trim());}catch{throw new Error('请输入有效的 Solana 公开地址。');}}
export async function refreshWalletBalance(){
  if(!state.address)return;
  const generation=++balanceGeneration,account=state.address;
  try{
    let result;
    if(native){
      const response=await CapacitorHttp.post({url:DEVNET,headers:{'Content-Type':'application/json'},data:{jsonrpc:'2.0',id:1,method:'getBalance',params:[account,{commitment:'confirmed'}]},connectTimeout:12000,readTimeout:15000,responseType:'json'});
      const body=typeof response.data==='string'?JSON.parse(response.data):response.data;
      if(response.status!==200||body.error)throw new Error(body.error?.message||`RPC HTTP ${response.status}`);
      if(!Number.isSafeInteger(body.result?.value)||body.result.value<0||!Number.isSafeInteger(body.result?.context?.slot))throw new Error('RPC 返回了无效余额');
      result={value:BigInt(body.result.value),context:{slot:BigInt(body.result.context.slot)}};
    }else result=await rpc.getBalance(address(account),{commitment:'confirmed'}).send({abortSignal:AbortSignal.timeout(15000)});
    if(generation!==balanceGeneration||state.address!==account)return;
    state={...state,balance:result.value.toString(),slot:result.context.slot.toString(),checkedAt:new Date().toISOString(),error:null};emit();
  }catch(e){if(generation===balanceGeneration){state={...state,error:`Devnet 查询失败：${e.message}`};emit();}throw e;}
}
export async function observeWallet(value){
  const publicKey=validateWalletAddress(value);
  if(state.connected)await disconnectWallet();
  state={address:publicKey,connected:false,mode:'watch',balance:null,slot:null,checkedAt:null,error:null};emit();
  await rememberAddress(publicKey);
  await refreshWalletBalance();
}
export async function connectPhantom(){
  if(native){
    if(pendingSign)throw new Error('请先完成或取消当前 Phantom 签名');
    clearSession();state={...state,connected:false,mode:state.address?'watch':'disconnected',error:null};emit();
    if(pending?.pair)pending.pair.secretKey.fill(0);pending=null;
    const {value:installed}=await AppLauncher.canOpenUrl({url:'phantom://'});
    if(!installed)throw new Error('此设备未安装 Phantom。模拟器中的 App Store 版钱包通常不可用；请在装有 Phantom 的真机上连接，或在桌面 Chrome 里使用 Phantom 扩展。也可先观察公开地址。');
    const pair=nacl.box.keyPair(),token=crypto.randomUUID();
    pending={pair,token,createdAt:Date.now()};
    const redirect=`paralleloutcomes://phantom/connect?state=${token}`;
    const url=new URL('phantom://v1/connect');
    url.searchParams.set('app_url','https://parallel-outcomes.jwu326720.workers.dev');
    url.searchParams.set('dapp_encryption_public_key',bs58.encode(pair.publicKey));
    url.searchParams.set('redirect_link',redirect);url.searchParams.set('cluster','devnet');
    try{const result=await AppLauncher.openUrl({url:url.href});if(!result.completed)throw new Error('未能打开 Phantom');}catch(e){pending=null;throw e;}
    return;
  }
  const wallet=client.wallet.getState().wallets.find(w=>w.name==='Phantom');
  if(!wallet)throw new Error('当前浏览器未发现 Phantom。请在已安装 Phantom 扩展的 Chrome 中打开此产品；Codex 内置浏览器不会加载你的 Chrome 扩展。');
  await client.wallet.connect(wallet);
  const connected=client.wallet.getState().connected;
  if(!connected)throw new Error('Phantom 未授权连接');
  state={address:connected.account.address,connected:true,mode:'connected',balance:null,slot:null,checkedAt:null,error:null};emit();
  await rememberAddress(connected.account.address);
  await refreshWalletBalance();
}
export async function disconnectWallet(){
  clearSession();if(pending?.pair)pending.pair.secretKey.fill(0);
  pending=null;balanceGeneration++;
  if(!native)await client.wallet.disconnect();
  state={address:null,connected:false,mode:'disconnected',balance:null,slot:null,checkedAt:null,error:null};emit();
  await rememberAddress(null);
}
// Called only after an explicit review confirmation by the app's user.
// Signs locally in Phantom; this function never broadcasts a transaction.
export async function signDevnetTransaction(transaction){
  if(!state.connected||!state.address)throw new Error('请先授权连接 Phantom；观察地址不能签名');
  if(!native){
    const connected=client.wallet.getState().connected;
    if(connected?.account.address!==state.address||!connected.supportedTransactionVersions.has('legacy')||!connected.signer?.modifyAndSignTransactions)throw new Error('此 Phantom 连接不支持交易签名，请重新连接');
    const [signed]=await connected.signer.modifyAndSignTransactions([transaction]);if(!signed)throw new Error('Phantom 没有返回签名交易');return signed;
  }
  if(!nativeSession||nativeSession.address!==state.address||Date.now()-nativeSession.createdAt>1800000){clearSession();state={...state,connected:false,mode:'watch'};emit();throw new Error('Phantom 授权已过期，请重新连接');}
  if(pendingSign)throw new Error('已有签名请求，请勿重复点击');
  const wire=getTransactionEncoder().encode(transaction);if(wire.length>1232)throw new Error('交易超过单笔大小限制');
  const token=crypto.randomUUID(),nonce=nacl.randomBytes(24),session=nativeSession;
  const cipher=nacl.box(new TextEncoder().encode(JSON.stringify({transaction:bs58.encode(wire),session:session.session})),nonce,session.key,session.pair.secretKey);
  const url=new URL('phantom://v1/signTransaction');
  url.searchParams.set('dapp_encryption_public_key',bs58.encode(session.pair.publicKey));url.searchParams.set('nonce',bs58.encode(nonce));url.searchParams.set('payload',bs58.encode(cipher));url.searchParams.set('redirect_link',`paralleloutcomes://phantom/sign?state=${token}`);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{if(pendingSign?.token===token){pendingSign=null;reject(new Error('Phantom 签名请求已超时，未广播交易'));}},180000);
    pendingSign={token,resolve,reject,timer,address:state.address,createdAt:Date.now()};
    void AppLauncher.openUrl({url:url.href}).then(r=>{if(!r.completed)throw new Error('无法打开 Phantom');}).catch(e=>{if(pendingSign?.token===token){clearTimeout(timer);pendingSign=null;reject(e);}});
  });
}
export async function initializeWallet(){
  try{
    const saved=native?(await Preferences.get({key:WATCH_KEY})).value:localStorage.getItem(WATCH_KEY);
    if(saved){state={...state,address:validateWalletAddress(saved),mode:'watch'};emit();void refreshWalletBalance().catch(()=>{});}
  }catch{/* Corrupt or unavailable preferences never imply an authorized wallet. */}
  if(!native){
    client.wallet.subscribe(()=>{
      if(state.mode!=='connected')return;
      const account=client.wallet.getState().connected?.account;
      if(!account){state={...state,address:null,connected:false,mode:'disconnected',balance:null};balanceGeneration++;emit();}
      else if(account.address!==state.address){state={...state,address:account.address,balance:null,slot:null,checkedAt:null};emit();void refreshWalletBalance().catch(()=>{});}
    });return;
  }
  await App.addListener('appUrlOpen',async({url:raw})=>{
    let url;try{url=new URL(raw);}catch{return;}
    if(url.protocol==='paralleloutcomes:'&&url.hostname==='watch'){
      try{const publicKey=validateWalletAddress(url.searchParams.get('address')||'');window.dispatchEvent(new CustomEvent('parallel-watch-request',{detail:{address:publicKey}}));}catch{state={...state,error:'观察链接中的地址无效'};emit();}
      return;
    }
    if(url.protocol==='paralleloutcomes:'&&url.hostname==='phantom'&&url.pathname==='/sign'){
      const request=pendingSign;
      if(!request||url.searchParams.get('state')!==request.token)return;
      pendingSign=null;clearTimeout(request.timer);
      try{
        if(!nativeSession||request.address!==state.address||!state.connected||Date.now()-request.createdAt>180000)throw new Error('签名请求无效或已过期');
        if(url.searchParams.has('errorCode'))throw new Error(url.searchParams.get('errorMessage')||'Phantom 拒绝签名');
        const nonce=bs58.decode(url.searchParams.get('nonce')||''),cipher=bs58.decode(url.searchParams.get('data')||'');if(nonce.length!==24||cipher.length>8000)throw new Error('签名响应无效');
        const decoded=nacl.box.open(cipher,nonce,nativeSession.key,nativeSession.pair.secretKey);if(!decoded)throw new Error('签名响应无法解密');
        const body=JSON.parse(new TextDecoder().decode(decoded));if(typeof body.transaction!=='string'||body.transaction.length>1700)throw new Error('签名交易无效');
        request.resolve(getTransactionDecoder().decode(bs58.decode(body.transaction)));
      }catch(e){request.reject(e);}return;
    }
    if(url.protocol!=='paralleloutcomes:'||url.hostname!=='phantom'||url.pathname!=='/connect')return;
    if(!pending||Date.now()-pending.createdAt>300000||url.searchParams.get('state')!==pending.token){state={...state,error:'Phantom 回调无效或已过期，请重新连接'};emit();return;}
    const session=pending;pending=null;
    try{
      if(url.searchParams.has('errorCode'))throw new Error(url.searchParams.get('errorMessage')||'Phantom 拒绝了连接');
      const key=bs58.decode(url.searchParams.get('phantom_encryption_public_key')||''),nonce=bs58.decode(url.searchParams.get('nonce')||''),cipher=bs58.decode(url.searchParams.get('data')||'');
      if(key.length!==32||nonce.length!==24)throw new Error('Phantom 返回的加密参数无效');
      const decrypted=nacl.box.open(cipher,nonce,key,session.pair.secretKey);
      if(!decrypted)throw new Error('Phantom 响应无法解密');
      const payload=JSON.parse(new TextDecoder().decode(decrypted));
      const publicKey=validateWalletAddress(payload.public_key);
      if(typeof payload.session!=='string'||payload.session.length>3000)throw new Error('Phantom 未返回有效签名 session');
      nativeSession={pair:session.pair,key,session:payload.session,address:publicKey,createdAt:Date.now()};
      state={address:publicKey,connected:true,mode:'connected',balance:null,slot:null,checkedAt:null,error:null};emit();
      await rememberAddress(publicKey);
      await refreshWalletBalance();
    }catch(e){state={...state,error:e.message};emit();}
    finally{if(nativeSession?.pair!==session.pair)session.pair.secretKey.fill(0);}
  });
}
