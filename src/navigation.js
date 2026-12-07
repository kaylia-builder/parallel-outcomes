export function routeFromHash(hash){
  const path=hash.replace(/^#/,'').split('/').filter(Boolean),page=path[0]||'markets';
  if(!['markets','trade','portfolio','activity','wallet'].includes(page))return {page:'markets',market:null};
  return {page,market:page==='trade'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(path[1]||'')?path[1]:null};
}
