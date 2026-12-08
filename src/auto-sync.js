// One in-flight request per channel; failures back off without discarding good data.
export function createAutoSync({jobs,now=()=>Date.now(),visible=()=>true,online=()=>true,blocked=()=>false,onError=()=>{}}){
  const state=new Map(jobs.map(j=>[j.key,{last:0,attempt:0,failures:0,flight:null}]));
  async function run(force=false){
    if(!visible()||!online()||blocked())return;
    await Promise.allSettled(jobs.filter(j=>j.enabled()).map(j=>{
      const s=state.get(j.key),gap=Math.max(j.interval,Math.min(120000,5000*2**s.failures));
      if(s.flight)return s.flight;
      if(s.attempt&&now()-s.attempt<(force?5000:gap))return;
      s.attempt=now();s.flight=(async()=>{try{await j.run();s.last=now();s.failures=0;}catch(e){s.failures++;onError(j.key,e);}finally{s.flight=null;}})();return s.flight;
    }));
  }
  return {run,getState:key=>({...state.get(key)})};
}
export function singleFlight(fn){let flight=null;return (...args)=>{if(!flight)flight=Promise.resolve().then(()=>fn(...args)).finally(()=>{flight=null;});return flight;};}
