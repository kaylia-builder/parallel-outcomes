import bs58 from 'bs58';
export const JOURNAL_KEY='parallel-devnet-trades-v1';
export function readJournal(text){
  if(!text)return [];
  let items;try{items=JSON.parse(text);}catch{throw new Error('交易记录损坏，暂停下单以避免重复交易');}
  if(!Array.isArray(items)||items.some(x=>x.cluster!=='devnet'||typeof x.signature!=='string'||bs58.decode(x.signature).length!==64||typeof x.owner!=='string'||!Array.isArray(x.legs)||!['pending','confirmed','failed','expired'].includes(x.state)||!/^\d+$/.test(x.lastValidBlockHeight)))throw new Error('交易记录无效，暂停下单');
  return pruneJournal(items);
}
// Pending signatures are retry guards, never disposable history.
export function pruneJournal(items){const keep=new Set(items.filter(x=>x.state!=='pending').slice(-30).map(x=>x.signature));return items.filter(x=>x.state==='pending'||keep.has(x.signature));}
let tail=Promise.resolve();
export function withJournalLock(fn,{tryOnly=false}={}){
  if(globalThis.navigator?.locks)return navigator.locks.request('parallel-devnet-order',tryOnly?{ifAvailable:true}:{},lock=>{if(!lock)throw new Error('另一个页面正在处理交易');return fn();});
  // Native app has one WebView. The module queue also serializes all local instances.
  const next=tail.catch(()=>{}).then(fn);tail=next;return next;
}
