import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
const b=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM});
try{
 const p=await b.newPage({viewport:{width:1440,height:1000},locale:'ja-JP'});
 const errors=[];collectPageErrors(p, errors);await p.route(/^https?:/,r=>r.abort());
 await p.goto(new URL('../../studio.html',import.meta.url).href);await p.evaluate(()=>KOMA_READY);
 assert(await p.locator('#pal-tool').evaluate(e=>e.classList.contains('folded')));
 await p.evaluate(async()=>{
  await KomaAPI.call('applyTemplate',{templateId:'v4'});
  await KomaAPI.call('assets',{action:'paint',requestId:'ui46',image:{w:16,h:16},ops:[{tool:'fill',at:[0,0],color:'#ff0000'}]});
  for(const id of ['pal-koma','pal-pageinfo','pal-stock','pal-adjust']){
   const pal=document.getElementById(id);pal.style.width='196px';pal.classList.remove('folded');
   pal.querySelectorAll('.shut').forEach(e=>e.classList.remove('shut'));
  }
 });
 const overflow=await p.evaluate(()=>[...document.querySelectorAll('#pal-pageinfo .row,#pal-stock .stock,#pal-stock .ops button')].filter(e=>e.getClientRects().length).filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>({id:e.id,cls:e.className,text:e.textContent,width:e.clientWidth,scroll:e.scrollWidth})));
 assert.deepEqual(overflow,[]);
 for(const act of ['use','dl','del']){
  const button=p.locator(`#stock-grid button[data-act=${act}]`);const r=await button.boundingBox();assert(r.width>=48&&r.height>=32,JSON.stringify(r));
 }
 // Real pointer selection must not consume undo; drag gets exactly one undo.
 for(const type of ['bubble','fx']){
  await p.evaluate(async type=>{
   await KomaAPI.call('balloon',{action:'add',type,text:'test',x:240,y:350,w:280,h:180,autoFit:false});
   state.sel=null;syncInspector();render();
  },type);
  const target=await p.evaluate(()=>{const o=state.objects.at(-1),r=canvas.getBoundingClientRect();return {x:r.left+(o.x+o.w/2)*VIEW.k,y:r.top+(o.y+o.h/2)*VIEW.k,u:undoStack.length};});
  await p.mouse.click(target.x,target.y);
  assert.equal(await p.evaluate(()=>undoStack.length),target.u);
  const rows=await p.locator('#pal-adjust .row').evaluateAll(es=>es.filter(e=>e.getClientRects().length&&e.scrollWidth>e.clientWidth+2).map(e=>e.id));assert.deepEqual(rows,[]);
  await p.mouse.dblclick(target.x,target.y);
  assert.equal(await p.evaluate(()=>document.activeElement.id),type==='fx'?'fx-text':'o-text');
  const before=await p.evaluate(()=>({u:undoStack.length,x:state.objects.at(-1).x}));
  await p.mouse.move(target.x,target.y);await p.mouse.down();await p.mouse.move(target.x+25,target.y+10,{steps:5});await p.mouse.up();
  const after=await p.evaluate(()=>({u:undoStack.length,x:state.objects.at(-1).x}));assert.equal(after.u,before.u+1);assert(after.x>before.x);
  await p.evaluate(()=>KomaAPI.call('undo'));assert.equal(await p.evaluate(()=>state.objects.at(-1).x),before.x);
  if(type==='fx'){
   const corner=await p.evaluate(()=>{const o=state.objects.at(-1),r=canvas.getBoundingClientRect();state.sel={kind:'obj',i:state.objects.length-1};render();return {x:r.left+(o.x+o.w)*VIEW.k,y:r.top+(o.y+o.h)*VIEW.k,size:o.size,u:undoStack.length};});
   await p.mouse.move(corner.x,corner.y);await p.mouse.down();await p.mouse.move(corner.x+30,corner.y+20,{steps:5});await p.mouse.up();
   assert(await p.evaluate(()=>state.objects.at(-1).size)>corner.size);
   assert.equal(await p.evaluate(()=>undoStack.length),corner.u+1);
   await p.evaluate(()=>KomaAPI.call('undo'));assert.equal(await p.evaluate(()=>state.objects.at(-1).size),corner.size);
  }
  await p.evaluate(()=>KomaAPI.call('balloon',{action:'delete',balloonId:state.objects.at(-1).id}));
 }
 assert.equal(await p.locator('[data-add=text]').innerText(),'T（枠なし）');
 await p.evaluate(()=>{UIPREF.palFree=true;palPrefs()['pal-stock']={free:true,x:1300,y:800,w:360,h:250};applyPalPrefs();});
 await p.setViewportSize({width:800,height:650});
 await p.waitForFunction(()=>{const r=document.getElementById('pal-stock').getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;});
 const free=await p.locator('#pal-stock').boundingBox();assert(free.x>=0&&free.x+free.width<=800&&free.y+free.height<=650);
 await p.screenshot({path:process.env.KOMA_UI46_SHOT||'/tmp/komacut-ui46.png'});
 assert.deepEqual(errors,[]);console.log('PASS usability46: narrow controls, stock actions, optional tools, text focus, pointer undo and viewport clamp');
}finally{await b.close();}
