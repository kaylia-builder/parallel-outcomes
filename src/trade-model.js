import {
  address, getAddressEncoder, getProgramDerivedAddress, getU64Encoder,
  createTransactionMessage, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions, compileTransaction, getTransactionEncoder, getTransactionDecoder,
  getCompiledTransactionMessageDecoder
} from '@solana/kit';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import swapIdl from './vendor/pm-swap.json' with {type:'json'};
import settlement from './vendor/pm-settlement.json' with {type:'json'};
import { PROGRAM, COLLATERAL, parseBudget, validateGroupMarkets } from './pm-model.js';
import { quoteSwap } from './vendor/pm-helpers.ts';

export const TOKEN=address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ATA=address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const SYSTEM=address('11111111111111111111111111111111');
export const COMPUTE=address('ComputeBudget111111111111111111111111111111');
export const DAO=address('4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph');
const enc=getAddressEncoder(),u64=getU64Encoder(),utf8=new TextEncoder();
const concat=(...xs)=>{const out=new Uint8Array(xs.reduce((n,x)=>n+x.length,0));let i=0;for(const x of xs){out.set(x,i);i+=x.length;}return out;};
const pda=async(program,seeds)=>(await getProgramDerivedAddress({programAddress:address(program),seeds}))[0];
export const associatedToken=async(owner,mint)=>pda(ATA,[enc.encode(address(owner)),enc.encode(TOKEN),enc.encode(address(mint))]);
export async function validateMarketPdas(m){
  const market=await pda(PROGRAM,[utf8.encode('market'),u64.encode(m.marketId)]);
  if(m.address!==market)throw new Error('市场 PDA 与 ID 不一致');
  for(const [key,seed] of [['yesMint','yes_mint'],['noMint','no_mint'],['vault','vault']]){
    if(m[key]!==await pda(PROGRAM,[utf8.encode(seed),enc.encode(market)]))throw new Error('结果 mint 或 vault PDA 不匹配');
  }
}
export function createAtaInstruction(payer,owner,mint,tokenAddress){
  return {programAddress:ATA,accounts:[{address:payer,role:3},{address:tokenAddress,role:1},{address:owner,role:0},{address:mint,role:0},{address:SYSTEM,role:0},{address:TOKEN,role:0}],data:Uint8Array.of(1)};
}
export async function buildTradePlan({group,markets,owner,values,side='buy',tokenSide='yes',slippageBps=100,now=Math.floor(Date.now()/1000)}){
  owner=address(owner);validateGroupMarkets(group,markets,now);
  if(!['yes','no'].includes(tokenSide)||!['buy','sell'].includes(side)||!Number.isInteger(slippageBps)||slippageBps<10||slippageBps>500)throw new Error('交易方向或滑点无效（允许 0.1%–5%）');
  if(values.length!==markets.length)throw new Error('组合结果数量不匹配');
  const specs=[],atas=new Map();
  const requireAta=async(who,mint)=>{const key=await associatedToken(who,mint);atas.set(key,{address:key,owner:who,mint});return key;};
  const userCollateral=await requireAta(owner,COLLATERAL),daoCollateral=await requireAta(DAO,COLLATERAL);
  for(let i=0;i<markets.length;i++){
    const amount=parseBudget(values[i]);if(!amount)continue;
    const m=markets[i];await validateMarketPdas(m);
    const q=quoteSwap(m,side==='buy'?(tokenSide==='yes'?'usdcToYes':'usdcToNo'):(tokenSide==='yes'?'yesToUsdc':'noToUsdc'),amount,now);
    if(!Number.isSafeInteger(q.out)||q.out<=0)throw new Error(`${m.name} 金额太小或报价无效`);
    const minOut=Number(BigInt(q.out)*BigInt(10000-slippageBps)/10000n);
    if(minOut<=0)throw new Error('最少收到份额为 0，请增加金额');
    const userYes=await requireAta(owner,m.yesMint),userNo=await requireAta(owner,m.noMint);
    const creatorCollateral=m.authority===owner?PROGRAM:await requireAta(m.authority,COLLATERAL);
    const accounts={signer:owner,market:m.address,collateral_mint:COLLATERAL,yes_mint:m.yesMint,no_mint:m.noMint,vault:m.vault,user_collateral:userCollateral,user_yes:userYes,user_no:userNo,dao_usdc:daoCollateral,creator_usdc:creatorCollateral,token_program:TOKEN};
    const ix={programAddress:address(PROGRAM),accounts:swapIdl.accounts.map(a=>({address:address(accounts[a.name]),role:a.name==='creator_usdc'&&creatorCollateral===PROGRAM?0:a.signer?3:a.writable?1:0})),data:concat(Uint8Array.from(swapIdl.discriminator),Uint8Array.of(side==='buy'?(tokenSide==='yes'?0:1):(tokenSide==='yes'?2:3)),u64.encode(BigInt(amount)),u64.encode(BigInt(minOut)))};
    specs.push({market:m.address,name:m.name,yesMint:m.yesMint,noMint:m.noMint,tokenSide,vault:m.vault,amount,out:q.out,minOut,fee:q.fee,ix});
  }
  if(!specs.length)throw new Error('请填写至少一个结果的交易金额');
  return {owner,group:group.address,groupName:group.name,side,tokenSide,slippageBps,legs:specs,atas:[...atas.values()],userCollateral,createdAt:now,totalInput:specs.reduce((n,l)=>n+l.amount,0),totalOutput:specs.reduce((n,l)=>n+l.out,0),totalMinOutput:specs.reduce((n,l)=>n+l.minOut,0),protocolFee:specs.reduce((n,l)=>n+l.fee,0),cluster:'devnet'};
}
export function compileTrade(plan,missingAtas,lifetime){
  if(plan.cluster!=='devnet')throw new Error('只允许 Solana Devnet');
  const limit=new Uint8Array(5);limit[0]=2;new DataView(limit.buffer).setUint32(1,1400000,true);
  // Explicit zero priority fee keeps Phantom from adding an unreviewed fee instruction.
  const price=new Uint8Array(9);price[0]=3;
  const ixs=[{programAddress:COMPUTE,accounts:[],data:price},{programAddress:COMPUTE,accounts:[],data:limit},...missingAtas.map(a=>createAtaInstruction(plan.owner,a.owner,a.mint,a.address)),...plan.legs.flatMap(l=>l.instructions||[l.ix])];
  let message=createTransactionMessage({version:'legacy'});
  message=setTransactionMessageFeePayer(plan.owner,message);message=setTransactionMessageLifetimeUsingBlockhash(lifetime,message);message=appendTransactionMessageInstructions(ixs,message);
  const transaction=compileTransaction(message),bytes=getTransactionEncoder().encode(transaction);
  if(bytes.length>1232)throw new Error(`组合需 ${bytes.length} 字节，超过单笔 1232 字节限制。请减少本次结果数量；不会自动拆单。`);
  return {transaction,bytes,messageBase64:btoa(String.fromCharCode(...transaction.messageBytes)),wireBase64:btoa(String.fromCharCode(...bytes)),byteLength:bytes.length};
}
export function validateSignedTransaction(unsigned,signed,owner){
  if(unsigned.messageBytes.length!==signed.messageBytes.length||unsigned.messageBytes.some((x,i)=>x!==signed.messageBytes[i]))throw new Error('钱包返回的交易内容发生变化，请重新预览和模拟');
  const keys=Object.keys(signed.signatures);if(keys.length!==1||keys[0]!==owner)throw new Error('交易签名者与当前钱包不一致');
  const signature=signed.signatures[owner];
  if(!signature||signature.length!==64||!nacl.sign.detached.verify(Uint8Array.from(signed.messageBytes),Uint8Array.from(signature),bs58.decode(owner)))throw new Error('钱包交易签名无效');
  return bs58.encode(signature);
}
export const decodeWire=bytes=>getTransactionDecoder().decode(bytes);
export function validateTradeWire(encoded,{signed=false}={}){
  if(typeof encoded!=='string'||encoded.length>1700)throw new Error('交易编码超限');
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));if(bytes.length>1232)throw new Error('交易超限');
  const tx=decodeWire(bytes),m=getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if(m.version!=='legacy'||m.header.numSignerAccounts!==1)throw new Error('只接受单钱包签名的 legacy 交易');
  const programs=m.instructions.map(ix=>m.staticAccounts[ix.programAddressIndex]);
  const setupOnly=!programs.includes(PROGRAM)&&programs.includes(ATA)&&programs.every(p=>[ATA,COMPUTE].includes(p));
  if((!programs.includes(PROGRAM)&&!setupOnly)||programs.some(p=>![PROGRAM,ATA,COMPUTE].includes(p)))throw new Error('只允许 pm-AMM 交易与必要账户准备');
  for(const ix of m.instructions){
    const program=m.staticAccounts[ix.programAddressIndex],data=ix.data;
    if(program===PROGRAM){
      const matches=(name,size,accounts)=>{const schema=settlement.find(x=>x.name===name);return data?.length===size&&ix.accountIndices.length===accounts&&schema.discriminator.every((v,i)=>data[i]===v);};
      const swap=data?.length===25&&swapIdl.discriminator.every((v,i)=>data[i]===v)&&[0,1,2,3].includes(data[8])&&ix.accountIndices.length===12&&data.slice(9,17).some(v=>v)&&data.slice(17,25).some(v=>v);
      if(!swap&&!matches('claim_winnings',16,10)&&!matches('resolve_group_leg',9,2))throw new Error('只允许带最少输出的买卖或已裁定结果领取');
    }
    if(program===ATA&&(data?.length!==1||data[0]!==1||ix.accountIndices.length!==6))throw new Error('只允许幂等初始化关联账户');
    if(program===ATA&&setupOnly){
      const keys=Array.from(ix.accountIndices,i=>m.staticAccounts[i]);
      if(keys[0]!==m.staticAccounts[0]||keys[2]!==m.staticAccounts[0]||keys[4]!==SYSTEM||keys[5]!==TOKEN)throw new Error('账户准备只允许当前钱包的标准关联账户');
    }
    if(program===COMPUTE){
      const limit=data?.length===5&&data[0]===2&&new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(1,true)<=1400000;
      const zeroPrice=data?.length===9&&data[0]===3&&data.slice(1).every(x=>x===0);
      if(!limit&&!zeroPrice)throw new Error('计算预算或优先费指令无效');
    }
  }
  if(signed)validateSignedTransaction(tx,tx,m.staticAccounts[0]);
  return tx;
}
export function parseTokenAccounts(result,owner){
  if(!Array.isArray(result?.value))throw new Error('钱包 token 返回结构无效');
  const balances=new Map();
  for(const entry of result.value){
    if(entry.account?.owner!==TOKEN||entry.account.executable!==false||entry.account.data?.program!=='spl-token')throw new Error('钱包 token 账户类型无效');
    const p=entry.account.data.parsed;if(p?.type!=='account')throw new Error('钱包 token 账户无法解析');
    const info=p.info;if(info.owner!==owner||typeof info.mint!=='string'||info.tokenAmount?.decimals!==6||!/^\d+$/.test(info.tokenAmount?.amount||''))continue;
    if(info.state!=='initialized')continue;
    const amount=BigInt(info.tokenAmount.amount);balances.set(info.mint,(balances.get(info.mint)||0n)+amount);
  }
  return balances;
}

export async function buildClaimPlan({group,markets,owner,values,now=Math.floor(Date.now()/1000)}){
  owner=address(owner);validateGroupMarkets(group,markets,now,{allowClosed:true});
  if(!group.resolved||group.endTs.toNumber()>now||(!Number.isInteger(group.winningLeg)||!((group.winningLeg>=0&&group.winningLeg<group.legCount)||group.winningLeg===255)))throw new Error('事件尚未由 authority 裁定，不能领取');
  if(group.address!==await pda(PROGRAM,[utf8.encode('group'),u64.encode(group.groupId)]))throw new Error('结果组 PDA 不匹配');
  if(values.length!==markets.length||values.some(v=>typeof v!=='boolean'))throw new Error('领取结果数量或选择格式不匹配');
  const atas=new Map(),legs=[];
  const requireAta=async(mint)=>{const key=await associatedToken(owner,mint);atas.set(key,{address:key,owner,mint});return key;};
  const userCollateral=await requireAta(COLLATERAL);
  for(let index=0;index<markets.length;index++){
    if(!values[index])continue;
    const m=markets[index];await validateMarketPdas(m);
    const winner=group.winningLeg===index?1:2;
    if(m.resolved&&m.winningSide!==winner)throw new Error('市场裁定与结果组不一致');
    const yes=await requireAta(m.yesMint),no=await requireAta(m.noMint);
    const accounts={signer:owner,market:m.address,collateral_mint:COLLATERAL,yes_mint:m.yesMint,no_mint:m.noMint,vault:m.vault,user_yes:yes,user_no:no,user_collateral:userCollateral,token_program:TOKEN};
    const schema=settlement.find(x=>x.name==='claim_winnings'),instructions=[];
    if(!m.resolved){const cascade=settlement.find(x=>x.name==='resolve_group_leg');instructions.push({programAddress:address(PROGRAM),accounts:[{address:address(group.address),role:0},{address:address(m.address),role:1}],data:concat(Uint8Array.from(cascade.discriminator),Uint8Array.of(index))});}
    instructions.push({programAddress:address(PROGRAM),accounts:schema.accounts.map(a=>({address:address(accounts[a.name]),role:a.signer?3:a.writable?1:0})),data:concat(Uint8Array.from(schema.discriminator),u64.encode(1n))});
    legs.push({market:m.address,name:m.name,yesMint:m.yesMint,noMint:m.noMint,vault:m.vault,tokenSide:winner===1?'yes':'no',amount:0,out:0,minOut:0,fee:0,instructions});
  }
  if(!legs.length)throw new Error('请选择要领取的结果');
  return {owner,group:group.address,groupName:group.name,side:'claim',legs,atas:[...atas.values()],userCollateral,createdAt:now,cluster:'devnet',slippageBps:0,totalInput:0,totalOutput:0,totalMinOutput:0,protocolFee:0};
}
