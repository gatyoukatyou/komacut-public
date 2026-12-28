import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {StudioDriver,findServer} from '../src/driver.mjs';
import {createServer} from '../src/server.mjs';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'komacut-integrity-'));
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM});
const servers=[];let driver;
try{
 const p=await browser.newPage();await p.route(/^https?:/,r=>r.abort());await p.goto(pathToFileURL(path.join(root,'studio.html')).href);await p.evaluate(()=>KOMA_READY);
 const expected=await p.evaluate(async()=>{
  const c=document.createElement('canvas');c.width=80;c.height=80;const x=c.getContext('2d');x.fillStyle='#c34090';x.fillRect(0,0,80,80);
  await addPageLayerImage(c.toDataURL());
  const pid=state.panels[0].id;
  await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',text:'Round trip'});
  const balloon=state.objects[0];Object.assign(balloon,{x:123.25,y:156.75,w:210,h:140,tail:63,bold:true,size:29,autoFit:false,lineStyle:'hand'});
  state.frameStyle='jagged';if(state.panels[1])state.panels[1].frameStyle='cloud';P().background='black';state.panels[0].lock=false;P().readingOrder=state.panels.map(p=>p.id).reverse();
  // Visible artwork with page layer behind panels; preserve actual ordering.
  P().elements.unshift(P().elements.pop());
  const png=(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl;
  const saved=(await KomaAPI.call('project',{action:'save'})).data;
  const spec=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
  const detail=await KomaAPI.call('state',{detail:true});
  return {png,saved,spec,detail};
 });
 assert.equal(expected.detail.pageLayers.length,1);assert(!JSON.stringify(expected.detail).includes('data:image'));assert(expected.detail.elements.length>=5);
 // Cold-cache reload detects the missing page-layer image preload defect.
 await p.reload();await p.evaluate(()=>KOMA_READY);
 assert((await p.evaluate(data=>KomaAPI.call('project',{action:'load',data}),expected.saved)).ok);
 assert.equal(await p.evaluate(async()=>(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl),expected.png);
 const restored=await p.evaluate(async spec=>{const r=await KomaAPI.call('applySpec',spec);return {r,png:(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl,spec:(await KomaAPI.call('state',{format:'spec',withImages:true})).spec};},expected.spec);
 assert(restored.r.ok,JSON.stringify(restored.r));assert(restored.png===expected.png,'spec roundtrip must preserve pixels, including ID-seeded outlines and geometry');assert.deepEqual(restored.spec,expected.spec);
 const dup=await p.evaluate(async()=>{const before=structuredClone(P());addPage(true);return {before,after:structuredClone(P()),png:(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl};});
 assert.notEqual(dup.after.id,dup.before.id);assert.deepEqual({...dup.after,id:dup.before.id},dup.before);assert(dup.png===expected.png);
 // A duplicate intentionally shares page-local layer IDs. Summary references
 // must resolve within their page, including after pages are reordered.
 const scoped=await p.evaluate(async()=>{
  const c=document.createElement('canvas');c.width=80;c.height=80;const x=c.getContext('2d');x.fillStyle='#20c090';x.fillRect(0,0,80,80);
  const src=c.toDataURL();await cacheImageSrc(src);state.pages[1].pageLayers[0].src=src;
  const wanted=state.pages.map(pg=>({id:pg.id,src:pg.pageLayers[0].src})).reverse();
  const spec=(await KomaAPI.call('state',{format:'spec',withImages:true})).spec;
  spec.pages.forEach(pg=>pg.pageLayers.forEach(L=>delete L.src));spec.pages.reverse();
  const r=await KomaAPI.call('applySpec',spec);
  return {ok:r.ok,wanted,actual:state.pages.map(pg=>({id:pg.id,src:pg.pageLayers[0].src}))};
 });assert(scoped.ok);assert.deepEqual(scoped.actual,scoped.wanted,'page-local image references must not resolve to a duplicated sibling');
 for(const transform of [d=>d.pages[0].pageLayers[0].src='https://example.invalid/private',d=>d.pages[0].pageLayers[0].liftPoly='bad',d=>d.pages[0].pageLayers[0].opacity=-1]){
  const data=JSON.parse(expected.saved);transform(data);
  const res=await p.evaluate(async data=>{const before=snapshot(),u=undoStack.length;const r=await KomaAPI.call('project',{action:'load',data});return {ok:r.ok,same:before===snapshot(),undo:u===undoStack.length};},JSON.stringify(data));assert.deepEqual(res,{ok:false,same:true,undo:true});
 }
 const atomic=await p.evaluate(async()=>{
  const pid=state.panels[0].id,source=P().pageLayers[0].src;
  const cases=[{panelId:pid,imageDataUrl:source,style:123},{panelId:pid,prompt:'should not persist',scale:NaN},{panelId:pid,layers:[{id:'duplicate',kind:'tone',tone:'white'},{id:'duplicate',kind:'tone',tone:'gray'}]}];
  const results=[];
  for(const args of cases){const before=snapshot(),u=undoStack.length;const r=await KomaAPI.call('setPanel',args);results.push({ok:r.ok,same:before===snapshot(),undo:u===undoStack.length});}
  const r=await KomaAPI.call('setPanel',{panelId:pid,imageDataUrl:source});if(!r.ok)throw new Error(JSON.stringify(r));
  const layer=panelTopImage(state.panels[0]), before=snapshot(),u=undoStack.length;
  const bad=await KomaAPI.call('setPanel',{panelId:pid,layerAction:'update',layerId:layer.id,layer:{src:source,srcRef:'missing'}});
  results.push({ok:bad.ok,same:before===snapshot(),undo:u===undoStack.length});return results;
 });for(const r of atomic)assert.deepEqual(r,{ok:false,same:true,undo:true});
 console.log('PASS cold restore, duplicate, spec pixel roundtrip, state detail and atomic invalid page-layer rejection');
 // Hold PNG callbacks while a user edits/selects another page. Export must use
 // its initial images and must not change which page receives the edit.
 const archives=await p.evaluate(async()=>{
  const native=HTMLCanvasElement.prototype.toBlob;let release;
  const gate=new Promise(r=>release=r);
  HTMLCanvasElement.prototype.toBlob=function(cb,...args){native.call(this,b=>gate.then(()=>cb(b)),...args);};
  try{
   state.cur=state.pages.length-1;
   const active=state.cur, count=state.pages.length;
   const pending=allPagesZipBlob(), during=state.cur;
   const edit=await KomaAPI.call('setPage',{title:'edited during ZIP'});
   const title=state.pages[active].title;state.cur=0;release();
   const zip=await pending, after=state.cur;
   state.tpl='x/../../../../escape\\file';
   const framesPending=framesZipBlob(), panels=state.panels.length;
   state.panels=[]; // Already captured frame images must survive a concurrent edit.
   const frames=await framesPending;
   return {active,during,after,count,title,edit,panels,framesCount:frames.count,
    zip:await blobToDataURL(zip.blob),frames:await blobToDataURL(frames.blob),
    assetName:assetFileName({id:'x/../../evil',ext:'png/../../evil'})};
  }finally{release();HTMLCanvasElement.prototype.toBlob=native;}
 });
 assert.equal(archives.active,archives.during);assert.equal(archives.after,0);
 assert(archives.edit.ok);assert.equal(archives.title,'edited during ZIP');
 assert.equal(archives.framesCount,archives.panels);assert(!/[\\/]/.test(archives.assetName));
 for(const key of ['zip','frames'])fs.writeFileSync(path.join(tmp,key+'.zip'),Buffer.from(archives[key].split(',')[1],'base64'));
 execFileSync(process.env.KOMA_PDF_PYTHON||'python3',['-c',`import zipfile,sys,io\nfrom PIL import Image\nfor name,count in [('zip',int(sys.argv[2])),('frames',int(sys.argv[3]))]:\n with zipfile.ZipFile(sys.argv[1]+'/'+name+'.zip') as z:\n  assert len(z.namelist())==count and z.testzip() is None\n  for entry in z.namelist():\n   assert '/' not in entry and chr(92) not in entry and '..' not in entry\n   Image.open(io.BytesIO(z.read(entry))).verify()\n`,tmp,String(archives.count),String(archives.panels)]);
 console.log('PASS ZIP edit isolation, frame snapshot and independently decoded path-safe archives');
 // Persistence failures do not advance server revision or replace the existing document.
 const broken=createServer({sessionFile:path.join(tmp,'missing','work.json')});servers.push(broken);const addr=await broken.listen(0);const base=`http://127.0.0.1:${addr.port}`;
 const fail=await fetch(base+'/api/doc',{method:'PUT',headers:{'x-sync-token':broken.token},body:JSON.stringify({rev:0,doc:expected.saved})});assert.equal(fail.status,500);assert.equal(broken.rev,0);
 await assert.rejects(()=>findServer('http://127.0.0.1:1'),/接続できません/);
 // Separate read and write tokens work through the real browser/driver path.
 process.env.KOMA_SYNC_READ_TOKEN='test-read-only';process.env.KOMA_SYNC_TOKEN='test-write-only';
 const secure=createServer({sessionFile:path.join(tmp,'work.json')});servers.push(secure);const address=await secure.listen(0);process.env.KOMA_SERVER=`http://127.0.0.1:${address.port}`;
 driver=await new StudioDriver({session:false,actor:'audit:driver'}).open();
 assert.equal((await driver.call('describe')).actor,'audit:driver');
 await driver.call('setPage',{title:'saved by driver'});await driver.saveSession();
 assert.equal(JSON.parse((await (await fetch(process.env.KOMA_SERVER+'/api/doc',{headers:{'x-sync-token':'test-read-only'}})).json()).doc).pages[0].title,'saved by driver');
 // No successful-save response while a human/AI conflict remains unresolved.
 await driver.call('setPage',{title:'not yet saved'});await driver.page.evaluate(()=>{SYNC.conflict=true;clearTimeout(SYNC.timer);});
 await assert.rejects(()=>driver.saveSession(),/保存を確認できません/);assert.equal(driver.dirty,true);
 console.log('PASS server write failure atomicity, configured-server failure, read-token sync, actor and save conflict reporting');
}finally{if(driver)await driver.close({save:false});await browser.close();for(const s of servers)await s.close();fs.rmSync(tmp,{recursive:true,force:true});}
