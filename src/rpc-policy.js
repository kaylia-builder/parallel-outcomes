import bs58 from 'bs58';
import { PROGRAM, GROUP_FILTER } from './pm-model.js';
import { TOKEN, validateTradeWire } from './trade-model.js';
const key=x=>typeof x==='string'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)&&bs58.decode(x).length===32;
const signature=x=>typeof x==='string'&&x.length<=88&&bs58.decode(x).length===64;
export function normalizeRpc(input){
  const method=input?.method,p=input?.params;
  if(!Array.isArray(p))throw new Error('RPC 参数无效');let params;
  switch(method){
    case 'getProgramAccounts':if(p[0]!==PROGRAM)break;params=[PROGRAM,{encoding:'base64',withContext:true,commitment:'confirmed',filters:[GROUP_FILTER]}];break;
    case 'getMultipleAccounts':if(!Array.isArray(p[0])||!p[0].length||p[0].length>100||!p[0].every(key))break;params=[p[0],{encoding:'base64',commitment:'confirmed'}];break;
    case 'getBalance':if(!key(p[0]))break;params=[p[0],{commitment:'confirmed'}];break;
    case 'getTokenAccountsByOwner':if(!key(p[0]))break;params=[p[0],{programId:TOKEN},{encoding:'jsonParsed',commitment:'confirmed'}];break;
    case 'getLatestBlockhash':params=[{commitment:'confirmed'}];break;
    case 'getMinimumBalanceForRentExemption':if(p[0]!==165)break;params=[165,{commitment:'confirmed'}];break;
    case 'getFeeForMessage':if(typeof p[0]!=='string'||p[0].length>1700)break;params=[p[0],{commitment:'confirmed'}];break;
    case 'simulateTransaction':validateTradeWire(p[0]);params=[p[0],{encoding:'base64',sigVerify:false,replaceRecentBlockhash:false,commitment:'confirmed'}];break;
    case 'sendTransaction':validateTradeWire(p[0],{signed:true});params=[p[0],{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0}];break;
    case 'getSignatureStatuses':if(!Array.isArray(p[0])||!p[0].length||p[0].length>30||!p[0].every(signature))break;params=[p[0],{searchTransactionHistory:true}];break;
    case 'getBlockHeight':params=[{commitment:'finalized'}];break;
    case 'getTransaction':if(!signature(p[0]))break;params=[p[0],{encoding:'jsonParsed',commitment:'confirmed',maxSupportedTransactionVersion:0}];break;
  }
  if(!params)throw new Error('不支持的 Devnet RPC 请求');return {jsonrpc:'2.0',id:1,method,params};
}
