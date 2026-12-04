import { createClient, createSolanaRpc, address } from '@solana/kit';
import { walletWithoutSigner } from '@solana/kit-plugin-wallet';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { AppLauncher } from '@capacitor/app-launcher';
import { Preferences } from '@capacitor/preferences';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

export const DEVNET='https://api.devnet.solana.com';
const native=Capacitor.isNativePlatform();
const client=createClient().use(walletWithoutSigner({chain:'solana:devnet',storage:null,autoConnect:false,filter:w=>w.name==='Phantom'}));
const rpc=createSolanaRpc(DEVNET);
let state={address:null,connected:false,mode:'disconnected',balance:null,slot:null,checkedAt:null,error:null};
let pending=null,balanceGeneration=0;
const WATCH_KEY='parallel-watch-address-v1';
async function rememberAddress(value){
  if(native){if(value)await Preferences.set({key:WATCH_KEY,value});else await Preferences.remove({key:WATCH_KEY});}
  else{if(value)localStorage.setItem(WATCH_KEY,value);else localStorage.removeItem(WATCH_KEY);}
}
const emit=()=>window.dispatchEvent(new CustomEvent('parallel-wallet',{detail:{...state}}));
export const getWalletState=()=>({...state});
export function validateWalletAddress(value){return address(value.trim());}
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
    const {value:installed}=await AppLauncher.canOpenUrl({url:'phantom://'});
    if(!installed)throw new Error('此设备未安装 Phantom。模拟器中的 App Store 版钱包通常不可用；请在装有 Phantom 的真机上连接，或在桌面 Chrome 里使用 Phantom 扩展。也可先观察公开地址。');
    const pair=nacl.box.keyPair(),token=crypto.randomUUID();
    pending={pair,token,createdAt:Date.now()};
    const redirect=`paralleloutcomes://phantom/connect?state=${token}`;
    const url=new URL('phantom://v1/connect');
    url.searchParams.set('app_url','https://github.com/kaylia-builder/parallel-outcomes');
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
  pending=null;balanceGeneration++;
  if(!native)await client.wallet.disconnect();
  state={address:null,connected:false,mode:'disconnected',balance:null,slot:null,checkedAt:null,error:null};emit();
  await rememberAddress(null);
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
      // This integration is read-only: discard the returned session capability.
      state={address:publicKey,connected:true,mode:'connected',balance:null,slot:null,checkedAt:null,error:null};emit();
      await rememberAddress(publicKey);
      await refreshWalletBalance();
    }catch(e){state={...state,error:e.message};emit();}
    finally{session.pair.secretKey.fill(0);}
  });
}
