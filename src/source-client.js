import {Capacitor,CapacitorHttp} from '@capacitor/core';
import {sourceRequest,normalizeSource} from './market-sources.js';
export async function fetchSource(source,id=null){
  const target=sourceRequest(source,id);
  if(Capacitor.isNativePlatform()){
    const r=await CapacitorHttp.get({url:target,connectTimeout:12000,readTimeout:20000,responseType:'json'});if(r.status!==200)throw new Error(`${source} HTTP ${r.status}`);
    return normalizeSource(source,typeof r.data==='string'?JSON.parse(r.data):r.data,id);
  }
  const r=await fetch(`/api/markets/${source}${id?'/'+encodeURIComponent(id):''}`,{signal:AbortSignal.timeout(25000),cache:'no-store'});
  if(!r.ok)throw new Error(`行情读取失败（${r.status}）`);const data=await r.json();
  if(!Array.isArray(data.events)||typeof data.fetchedAt!=='string')throw new Error('行情响应格式无效');return data;
}
