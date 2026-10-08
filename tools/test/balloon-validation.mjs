// H-4: reject bad geometry before changing the work or undo history.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { collectPageErrors } from './lib/page-errors.mjs';
const studio=process.env.KOMA_STUDIO || fileURLToPath(new URL('../../studio.html',import.meta.url));
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM || chromium.executablePath()});
let failures=0;
const check=(ok,name)=>{console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok) failures++;};
try {
 const page=await browser.newPage({locale:'ja-JP'});
 await page.route(/^https?:/,r=>r.abort());
 const errors=[];collectPageErrors(page, errors);
 await page.goto('file://'+studio);await page.evaluate(()=>window.KOMA_READY);
 const results=await page.evaluate(async()=>{
  await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
  const {balloonId}=await KomaAPI.call('balloon',{action:'add',type:'bubble',text:'original',panelId:state.panels[0].id});
  const clean=snapshot();
  const out=[];
  for(const key of ['x','y','w','h','size','tail']) {
   const bad=[NaN,Infinity,-Infinity,null,'20','bad',true,{},[]];
   if(['w','h','size'].includes(key)) bad.push(0,-1);
   if(key==='tail') bad.push(-1,361);
   for(const value of bad){
    await restore(clean);undoStack.length=0;
    const before=snapshot(),o=JSON.stringify(state.objects),layers=JSON.stringify(state.panels);
    const r=await KomaAPI.call('balloon',{action:'set',balloonId,text:'CHANGED',clip:'free',[key]:value});
    out.push({name:key+'='+String(value),actual:r.error?.code || 'accepted',rejected:r.ok===false && r.error?.code==='BAD_BALLOON_NUMBER' && !!r.error?.hint,
     unchanged:snapshot()===before && JSON.stringify(state.objects)===o && JSON.stringify(state.panels)===layers && undoStack.length===0});
   }
  }
  await restore(clean);undoStack.length=0;
  return out;
 });
 for(const r of results){check(r.rejected,r.name+' structured rejection ('+r.actual+')');check(r.unchanged,r.name+' work and undo unchanged');}
 const good=await page.evaluate(async()=>{
  const id=state.objects[0].id,base=snapshot();
  const r=await KomaAPI.call('balloon',{action:'set',balloonId:id,x:-10.5,y:0,w:0.5,h:1,size:0.5,tail:360,clip:'free'});
  const o={...state.objects[0]};const depth=undoStack.length;
  renderTo(offscreen().getContext('2d'),false);
  await KomaAPI.call('undo');
  const restored=snapshot()===base;
  const png=await KomaAPI.call('export',{what:'png',inline:true});
  return {ok:r.ok,o,depth,png:png.ok && png.dataUrl?.startsWith('data:image/png'),restored};
 });
 check(good.ok && good.o.w===0.5 && good.o.h===1 && good.o.x===-10.5 && good.o.y===0 && good.o.tail===360,'positive fractional size, negative position, and tail 360 accepted');
 check(good.depth===1 && good.restored,'valid update creates exactly one undo and restores the work');
 check(good.png,'render/export still works after rejected and valid updates');
 const types=await page.evaluate(async()=>{
  const out=[];
  for(const type of ['bubble','rect','think','flash','narration','text','fx']) {
   const added=await KomaAPI.call('balloon',{action:'add',type,text:'test',clip:'free'});
   const size=type==='fx'?800:400;
   const r=await KomaAPI.call('balloon',{action:'set',balloonId:added.balloonId,size,w:240,h:180,tail:0,x:0,y:-2.5});
   const o=state.objects.find(o=>o.id===added.balloonId);
   out.push({type,ok:r.ok && o.size===size && o.w===240 && o.h===180 && o.tail===0});
  }
  return out;
 });
 for(const t of types) check(t.ok,t.type+' accepts existing GUI maximum font size and tail zero');
 const history=await page.evaluate(async()=>{
  // Use explicitly sized artwork: auto-fit balloons intentionally resize on text edits.
  const target=state.objects.at(-1),id=target.id;
  const geometry=JSON.stringify(target);
  undoStack.length=0;
  for(let i=0;i<30;i++) pushUndo();
  const before=JSON.stringify(undoStack);
  await KomaAPI.call('balloon',{action:'set',balloonId:id,w:-100});
  const kept=JSON.stringify(undoStack)===before && JSON.stringify(target)===geometry;
  const o=target,shape=[o.x,o.y,o.w,o.h,o.size,o.tail];
  const r=await KomaAPI.call('balloon',{action:'set',balloonId:id,text:'text only'});
  return {kept,partial:r.ok && JSON.stringify([o.x,o.y,o.w,o.h,o.size,o.tail])===JSON.stringify(shape)};
 });
 check(history.kept,'rejection preserves a full 30-entry undo history');
 check(history.partial,'omitted numeric fields stay unchanged in a partial update');
 check(errors.length===0,'no browser errors: '+errors.join('; '));
} finally {await browser.close();}
console.log(`Balloon validation: ${failures} failures`);process.exitCode=failures?1:0;
