// H-1: use real work-file/API restore and browser DOM parsing; never call an external AI.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { collectPageErrors } from './lib/page-errors.mjs';
const studio=process.env.KOMA_STUDIO || fileURLToPath(new URL('../../studio.html',import.meta.url));
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM || chromium.executablePath()});
let failures=0;
const check=(ok,name)=>{console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok) failures++;};
try {
 const page=await browser.newPage({locale:'ja-JP',viewport:{width:1440,height:1000}});
 await page.route(/^https?:/,r=>r.abort());
 const errors=[];collectPageErrors(page, errors);
 await page.goto('file://'+studio);await page.evaluate(()=>window.KOMA_READY);
 const fixture=await page.evaluate(async()=>{
  await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
  const cv=document.createElement('canvas');cv.width=cv.height=8;
  cv.getContext('2d').fillRect(0,0,8,8);
  const src=cv.toDataURL();
  await KomaAPI.call('setPanel',{panelId:state.panels[0].id,imageDataUrl:src});
  const doc=JSON.parse((await KomaAPI.call('project',{action:'save'})).data);
  const attack='&quot;\'<>&" onmouseover="window.__h1=(window.__h1||0)+1" data-probe="';
  const aid='asset'+attack,lid='layer'+attack,missing='missing'+attack;
  doc.assets=[{id:aid,src,prompt:'名前 <&> "引用"',w:8,h:8}];
  doc.pages[0].panels[0].layers[0].id=lid;
  doc.pages[0].panels[0].refAssets=[aid,missing];
  return {doc,aid,lid,missing};
 });
 for(const route of ['api','file']) {
  if(route==='api') check((await page.evaluate(data=>KomaAPI.call('project',{action:'load',data}),JSON.stringify(fixture.doc))).ok,route+' load accepted');
  else {
   await page.evaluate(()=>KomaAPI.call('project',{action:'clear'}));
   await page.locator('#work-file-input').setInputFiles({name:'h1.koma.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture.doc))});
   await page.waitForFunction(id=>state.assets[0]?.id===id,fixture.aid);
   // 復元が終わってコマの層idも入るまで待つ（CI の遅い環境での取りこぼし防止）
   await page.waitForFunction(lid=>state.panels[0]?.layers?.[0]?.id===lid,fixture.lid).catch(()=>{});
   const got=await page.evaluate(()=>({aid:state.assets[0]?.id,lid:state.panels[0]?.layers?.[0]?.id}));
   check(got.aid===fixture.aid&&got.lid===fixture.lid,route+' load accepted',JSON.stringify(got));
  }
  await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();openStockPicker();});
  const dom=await page.evaluate(()=>{
   window.__h1=0;
   const roots=['layers','stock-grid','picker-grid','p-ref-list'].map(id=>document.getElementById(id));
   const elements=roots.flatMap(root=>[...root.querySelectorAll('*')]);
   elements.forEach(el=>el.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
   return {executed:window.__h1,handlers:elements.filter(el=>[...el.attributes].some(a=>/^on/i.test(a.name))).length,
    lids:[...document.querySelectorAll('#layers [data-lid],#layers [data-op],#layers [data-layer]')].map(e=>e.dataset.lid??e.dataset.op??e.dataset.layer),
    aids:[...document.querySelectorAll('#stock-grid [data-id],#picker-grid [data-id]')].map(e=>e.dataset.id),
    refs:[...document.querySelectorAll('#p-ref-list [data-ref]')].map(e=>e.dataset.ref)};
  });
  check(dom.executed===0 && dom.handlers===0,route+' no injected event handlers or execution ('+dom.executed+' executions)');
  check(dom.lids.length>0 && dom.lids.every(id=>id===fixture.lid),route+' layer IDs remain exact in DOM');
  check(dom.aids.length===4 && dom.aids.every(id=>id===fixture.aid),route+' stock and picker IDs remain exact');
  check(JSON.stringify(dom.refs)===JSON.stringify([fixture.aid,fixture.missing]),route+' existing and missing references remain exact');
  await page.evaluate(()=>closeStockPicker());
  if(dom.executed===0 && dom.handlers===0){
   await page.locator('#layers .laystep[data-d="-1"]').click();
   check(await page.evaluate(()=>state.panels[0].layers[0].opacity===99),route+' GUI edits the original layer');
   const saved=await page.evaluate(()=>KomaAPI.call('project',{action:'save'}));
   const doc=JSON.parse(saved.data);
   check(doc.assets[0].id===fixture.aid && doc.pages[0].panels[0].layers[0].id===fixture.lid,route+' save retains IDs');
   check((await page.evaluate(()=>KomaAPI.call('undo'))).ok,route+' undo works');
   check(await page.evaluate(()=>state.panels[0].layers[0].opacity===100),route+' undo restores opacity');
   await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();openStockPicker();});
   await page.locator('#picker-grid button').click();
   await page.waitForFunction(()=>state.panels[0].layers.length===2);
   check(await page.evaluate(()=>state.assets.length===1),route+' picker adds image without removing stock');
   await page.locator('#stock-picker').waitFor({state:'hidden'});
   const png=await page.evaluate(()=>KomaAPI.call('export',{what:'png',inline:true}));
   check(png.ok && png.dataUrl?.startsWith('data:image/png'),route+' imported work exports PNG');
  }
 }
 // Adjacent text and src sinks: a valid image src with quotes and markup must remain one image, and
 // short HTML-like balloon text must remain literal in both layer locations.
 const adjacent=await page.evaluate(async()=>{
  // SEC-03 で SVG は取り込まなくなった。引用符とマークアップは、PNG の data URL の付加情報（;x="…"）に入れて、同じことを確かめる
  const src='data:image/png;x="><svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQEAMUvD/F8lp1bAAAAAElFTkSuQmCC';
  const doc=JSON.parse(snapshot());doc.assets=[{id:'normal-asset',src,prompt:'<&>"\'名前'}];
  const r=await KomaAPI.call('project',{action:'load',data:JSON.stringify(doc)});
  for(const clip of ['panel','page']) await KomaAPI.call('balloon',{action:'add',type:'text',text:'<img src=x>',panelId:state.panels[0].id,clip});
  state.sel={kind:'panel',i:0};syncInspector();openStockPicker();
  const roots=['stock-grid','picker-grid','p-ref-list'].map(id=>document.getElementById(id));
  const imgs=roots.map(root=>root.querySelector('img'));
  return {ok:r.ok,images:imgs.every(img=>img?.getAttribute('src')===src),
   markup:roots.some(root=>root.querySelector('svg,rect')),
   texts:[...document.querySelectorAll('#layers .lay span')].map(el=>el.textContent),
   injected:!!document.querySelector('#layers img'),
   prompt:document.querySelector('#stock-grid .meta').getAttribute('title')};
 });
 check(adjacent.ok && adjacent.images && !adjacent.markup,'quoted image source stays in its attribute across three lists');
 check(!adjacent.injected && adjacent.texts.filter(t=>t==='<img src=x>').length===2,'panel and loose balloon previews are literal text');
 check(adjacent.prompt==='<&>"\'名前','quoted Japanese prompt remains exact');
 check(errors.length===0,'no browser errors: '+errors.join('; '));
} finally {await browser.close();}
console.log(`HTML injection: ${failures} failures`);
process.exitCode=failures?1:0;
