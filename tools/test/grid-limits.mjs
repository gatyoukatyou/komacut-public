// H-7: exercise the actual core in Node and Chromium, intercepting oversized
// allocations so the pre-fix regression can be run without allocating 100M cells.
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../../',import.meta.url));
const {emptyRegionPolygon}=await import(pathToFileURL(process.env.KOMA_CORE || path.join(root,'src/core.mjs')));
let failures=0;
const check=(ok,name)=>{console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok) failures++;};
function probeGrid(opts,full=false){
 const allocations=[],originals={Uint8Array:globalThis.Uint8Array,Int32Array:globalThis.Int32Array};
 const panels=full?[{poly:[[0,0],[1,0],[1,1],[0,1]],bleed:false}]:[];
 const page={W:1080,H:1920,margin:40};
 const before=JSON.stringify({panels,page,opts});
 for(const [name,Ctor] of Object.entries(originals)){
  globalThis[name]=new Proxy(Ctor,{construct(target,args){
   if(typeof args[0]==='number'){
    allocations.push(args[0]);
    if(args[0]>65536) throw Object.assign(new Error('test intercepted oversized allocation'),{code:'TEST_ALLOCATION_BLOCKED'});
   }
   return Reflect.construct(target,args);
  }});
 }
 let result,error;
 try {result=emptyRegionPolygon(panels,page,opts);}
 catch(e){error={code:e.code,message:e.message,hint:e.hint};}
 finally {Object.assign(globalThis,originals);}
 return {result,error,allocations,unchanged:before===JSON.stringify({panels,page,opts})};
}
const invalid=[];
for(const key of ['gw','gh']) for(const v of [7,0,-1,256.5,257,10000,1e12,NaN,Infinity,-Infinity,null,'96','bad',true,{}]) invalid.push({[key]:v});
invalid.push({gw:10000,gh:10000},{gw:8,gh:10000},{gw:10000,gh:8});
const good=[{}, {gw:8,gh:8},{gw:64,gh:64},{gw:96,gh:96},{gw:255,gh:255},{gw:256,gh:256},{gw:256,gh:8},{gw:8,gh:256}];
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM || chromium.executablePath()});
try {
 const page=await browser.newPage({locale:'ja-JP'});
 await page.route(/^https?:/,r=>r.abort());
 await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root,'studio.html')).href);
 await page.evaluate(()=>window.KOMA_READY);
 await page.addScriptTag({content:'window.probeGrid='+probeGrid.toString()});
 for(const runtime of ['node','browser']){
  const probe=runtime==='node'?async(opts,full)=>probeGrid(opts,full):async(opts,full)=>page.evaluate(({opts,full})=>window.probeGrid(opts,full),{opts,full});
  for(const opts of invalid){
   const r=await probe(opts,false),name=runtime+' '+Object.entries(opts).map(([k,v])=>k+'='+String(v)).join(',');
   check(r.error?.code==='BAD_GRID_SIZE' && !!r.error.message && !!r.error.hint,name+' structured rejection ('+(r.error?.code || 'accepted')+')');
   check(r.allocations.length===0 && r.unchanged,name+' no allocation or input mutation; attempted='+r.allocations.join(','));
  }
  for(const opts of good) for(const shape of ['poly','rect']){
   const r=await probe({...opts,shape},false);
   const corners=r.result?.map(p=>p.join(',')).sort().join(';');
   check(!r.error && r.unchanged && corners==='0,0;0,1;1,0;1,1',runtime+' valid '+JSON.stringify({...opts,shape})+' returns full empty page');
   check(r.allocations.length>0 && Math.max(...r.allocations)<=65536,runtime+' valid grid allocations remain bounded');
  }
  const full=await probe({gw:256,gh:256},true);
  check(!full.error && full.result===null && full.unchanged,runtime+' full page still returns no empty region at maximum grid');
 }
} finally {await browser.close();}
console.log(`Grid limits: ${failures} failures`);process.exitCode=failures?1:0;
