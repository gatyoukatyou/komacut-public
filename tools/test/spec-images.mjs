import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM});
try{
 const p=await browser.newPage();const network=[];
 await p.route(/^https?:/,r=>{network.push(r.request().url());return r.abort();});
 await p.goto(pathToFileURL(path.join(root,'studio.html')).href);await p.evaluate(()=>KOMA_READY);
 const roundtrip=await p.evaluate(async()=>{
  const png=color=>{const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,32,32);return c.toDataURL();};
  const colors=['#e02030','#10a070','#3040e0','#d09020'];
  const initial={pages:[0,1].map(i=>({id:`page-${i}`,template:'v4',
   panels:[0,1,2,3].map(j=>({id:`panel-${j}`,layers:[{id:'image-same-id',kind:'image',src:png(colors[(i+j)%4])}]})),
   pageLayers:[{id:'page-image',kind:'image',src:png(colors[i])}]}))};
  const setup=await KomaAPI.call('applySpec',initial);if(!setup.ok)throw new Error(JSON.stringify(setup));
  window.imageRefs=spec=>Object.fromEntries(spec.pages.flatMap(pg=>[
   ...pg.panels.flatMap(panel=>(panel.layers||[]).filter(L=>L.kind==='image').map(L=>[`${pg.id}/${panel.id}/${L.id}`,L.src])),
   ...(pg.pageLayers||[]).filter(L=>L.kind==='image').map(L=>[`${pg.id}/page/${L.id}`,L.src])
  ]));
  const full=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
  const summary=(await KomaAPI.call('state',{format:'spec'})).spec;
  summary.pages.reverse();summary.pages.forEach(pg=>pg.panels.reverse());
  const u=undoStack.length,result=await KomaAPI.call('applySpec',summary);
  const actual=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
  return {result,wanted:imageRefs(full),actual:imageRefs(actual),summaryHasPixels:JSON.stringify(summary).includes('data:image'),undo:undoStack.length-u};
 });
 assert(roundtrip.result.ok);assert.equal(roundtrip.summaryHasPixels,false);assert.equal(roundtrip.undo,1);
 assert.deepEqual(roundtrip.actual,roundtrip.wanted,'lightweight spec must retain all images by page/panel/layer ID');
 const invalid=await p.evaluate(async()=>{
  const full=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
  const cases=[
   s=>{s.pages[0].panels.find(p=>p.layers?.some(L=>L.kind==='image')).layers.find(L=>L.kind==='image').src='https://example.invalid/image.png';},
   s=>{s.pages[0].panels.find(p=>p.layers?.some(L=>L.kind==='image')).layers.find(L=>L.kind==='image').src='data:image/png;base64,broken';},
   s=>{const L=s.pages[0].panels.find(p=>p.layers?.some(L=>L.kind==='image')).layers.find(L=>L.kind==='image');delete L.src;L.id='missing';},
   s=>{delete s.pages[0].pageLayers[0].src;s.pages[0].id='missing-page';},
   s=>{const panel=s.pages[0].panels[0];delete panel.layers;panel.image='data:image/png;base64,broken';}
  ];
  const results=[];
  for(const alter of cases){
   const spec=structuredClone(full);alter(spec);const before=snapshot(),history=JSON.stringify([undoStack,redoStack]);
   const r=await KomaAPI.call('applySpec',spec);
   results.push({ok:r.ok,code:r.error?.code,same:before===snapshot(),history:history===JSON.stringify([undoStack,redoStack])});
  }
  return results;
 });
 for(const result of invalid)assert.deepEqual(result,{ok:false,code:'BAD_IMAGE',same:true,history:true});
 // Pause an actual image decode boundary; both successful and failing candidates
 // must preserve the intervening human edit and its exact Undo/Redo stacks.
 for(const mode of ['success','failure','gesture']){
  const result=await p.evaluate(async mode=>{
   const fail=mode==='failure';
   const spec=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
   const original=cacheImageSrc;let start,release;
   const started=new Promise(r=>start=r),gate=new Promise(r=>release=r);let first=true;
   cacheImageSrc=async src=>{if(first){first=false;start();await gate;if(fail)throw new Error('test decode failure');}return original(src);};
   try{
    const pending=KomaAPI.call('applySpec',spec);await started;
    if(mode==='gesture') state.title='ongoing GUI gesture';
    else await KomaAPI.call('setPage',{title:fail?'human edit 2':'human edit 1'});
    const wanted=snapshot(),history=JSON.stringify([undoStack,redoStack]);release();
    const r=await pending;return {ok:r.ok,code:r.error?.code,same:wanted===snapshot(),history:history===JSON.stringify([undoStack,redoStack])};
   }finally{release();cacheImageSrc=original;}
  },mode);
  assert.deepEqual(result,{ok:false,code:mode==='failure'?'BAD_IMAGE':'TARGET_CHANGED',same:true,history:true});
 }
 assert.deepEqual(network,[]);
 console.log('PASS lightweight spec images, scoped references, atomic invalid-image rejection and concurrent human edits');
}finally{await browser.close();}
