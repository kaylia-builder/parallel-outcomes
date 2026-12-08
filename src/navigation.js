export function routeFromHash(hash){
  const path=hash.replace(/^#/,'').split('/').filter(Boolean),page=path[0]||'markets';
  if(page==='broker'&&['kalshi','polymarket'].includes(path[1]))return {page:'broker',source:path[1],target:/^[A-Za-z0-9._-]{1,150}$/.test(path[2]||'')?path[2]:null,market:null};
  if(page==='browse'&&['kalshi','polymarket'].includes(path[1])&&/^[A-Za-z0-9-]{1,100}$/.test(path[2]||''))return {page:'browse',source:path[1],event:path[2],market:null};
  if(!['markets','trade','portfolio','activity','wallet'].includes(page))return {page:'markets',market:null};
  return {page,market:page==='trade'&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(path[1]||'')?path[1]:null};
}
