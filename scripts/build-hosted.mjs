import {build} from 'esbuild';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const args=process.argv.slice(2),arg=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const root=resolve(arg('--assets','dist')),outfile=resolve(arg('--output','.hosting-dist/server/index.js'));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
const assets={};
async function collect(dir,prefix=''){
  for(const f of await readdir(dir,{withFileTypes:true})){
    if(f.name.startsWith('.')||f.name==='server')continue;
    if(f.isDirectory()){await collect(resolve(dir,f.name),prefix+'/'+f.name);continue;}
    const type=types[extname(f.name)];if(!type)continue;
    const data=await readFile(resolve(dir,f.name)),binary=['.png','.ico'].includes(extname(f.name));assets[prefix+'/'+f.name]={type,binary,body:data.toString(binary?'base64':'utf8')};
  }
}
await collect(root);if(!assets['/index.html']||!assets['/solana.js'])throw new Error('Missing built Solana app');
await mkdir(resolve(outfile,'..'),{recursive:true});
await build({entryPoints:['worker.mjs'],outfile,bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',plugins:[{name:'embedded-assets',setup(b){b.onResolve({filter:/^parallel:assets$/},()=>({path:'assets',namespace:'parallel'}));b.onLoad({filter:/.*/,namespace:'parallel'},()=>({contents:JSON.stringify(assets),loader:'json'}));}}]});
console.log(`Built Worker with ${Object.keys(assets).length} public assets`);
