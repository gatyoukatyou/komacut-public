/** Issue #133: compact edit controls and optional page strip auto-hide.
 * 証跡：KOMA_ISSUE133_EVIDENCE=<フォルダ> のときだけ、そのフォルダに画面写真（expanded.png・collapsed.png）を書く（作業コピーのファイルは書き換えない）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const studio=process.env.KOMA_STUDIO || path.join(root,'studio.html');
const EVID=process.env.KOMA_ISSUE133_EVIDENCE || '';
if(EVID) fs.mkdirSync(EVID,{recursive:true});
const chrome=[process.env.KOMA_CHROMIUM,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',chromium.executablePath()]
  .filter(Boolean).find(file=>fs.existsSync(file));
if(!chrome) throw new Error('Chromium is unavailable');
let failures=0;
const check=(ok,name,detail='')=>{
  console.log(`${ok?'PASS':'FAIL'} ${name}${ok?'':' '+detail}`);
  if(!ok) failures++;
};
const browser=await chromium.launch({executablePath:chrome});
try{
  const page=await browser.newPage({viewport:{width:1920,height:900},locale:'ja-JP'});
  const errors=[];
  collectPageErrors(page, errors);
  await page.route(/^https?:/,r=>r.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(()=>window.KOMA_READY);
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await page.evaluate(()=>window.KOMA_READY);

  const layout=()=>page.evaluate(()=>{
    const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
    return {header:box('header'),target:box('#edit-target'),stage:box('.stagewrap'),
      strip:box('#pagestrip-wrap'),main:box('main'),editParent:document.getElementById('edit-target').parentElement.tagName,
      // 何も選んでいないときは現在地（ページ）だけで、切り替えは出さない（#158 で「コマを選択」の案内から置き換え）
      empty:document.getElementById('edit-seg').hidden && document.querySelectorAll('#where-list .crumb').length===1,
      content:!document.getElementById('edit-content').hidden,
      frame:!document.getElementById('edit-frame').hidden,
      frameDisabled:document.getElementById('edit-frame').disabled,
      undo:undoStack.length,art:snapshot(),
      // 新しい作品のときだけ、紙面の上に3つの始め方の帯が出る（#158）。それ以外の段は紙面の上に置かない
      guide:(()=>{const g=document.getElementById('start-guide');return g&&!g.hidden?Math.round(g.getBoundingClientRect().bottom*100)/100:null;})()};
  });
  const initial=await layout();
  check(initial.editParent==='HEADER' && Math.abs(initial.target.x+initial.target.w/2-960)<3 &&
    Math.abs(initial.stage.y-(initial.guide ?? initial.main.y))<1,
  'edit controls sit at header center and canvas starts without a mode row (only the start guide for a new work)',JSON.stringify(initial));
  check(initial.empty && !initial.content && !initial.frame && initial.strip.h===118,
    'no selection has a compact prompt and page strip keeps its old default');

  await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();});
  const panel=await layout();
  check(!panel.empty && panel.content && panel.frame && !panel.frameDisabled,
    'panel selection shows both editing buttons');
  await page.locator('#edit-frame').click();
  check(await page.locator('#edit-frame').getAttribute('aria-pressed')==='true',
    'moved panel-shape button still enters frame editing');
  await page.locator('#edit-content').click();
  check(await page.locator('#edit-content').getAttribute('aria-pressed')==='true',
    'moved images-and-text button still returns to content editing');
  await page.evaluate(()=>{state.sel={kind:'obj',i:0};syncEditTarget();});
  check(await page.locator('#edit-content').isVisible() && !(await page.locator('#edit-frame').isVisible()),
    'object selection shows only the applicable editing button');
  await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();setTheme('light');});
  await page.waitForTimeout(250);

  const before=await layout();
  const enabled=await page.evaluate(()=>KomaAPI.call('project',{action:'ui',pagesAutoHide:true}));
  check(enabled.ok && enabled.pagesAutoHide && enabled.pagesVisible &&
    await page.locator('#pagestrip-auto').isChecked(),
    'API enables the same auto-hide setting as the checkbox');
  if(EVID)
    await page.screenshot({path:path.join(EVID,'expanded.png')});
  await page.mouse.move(960,400);
  await page.waitForTimeout(4300);
  const hidden=await layout();
  check(hidden.strip.h===24 && hidden.stage.h>before.stage.h+80 &&
    await page.locator('#pagestrip-reveal').isVisible(),
    'after four seconds the strip shrinks and the canvas gains height',JSON.stringify(hidden.strip));
  if(EVID)
    await page.screenshot({path:path.join(EVID,'collapsed.png')});
  await page.evaluate(()=>setPagesPos('top'));
  const top=await layout();
  check(top.strip.h===24 && top.strip.y<top.main.y,
    'auto-hide also works when the page strip is positioned above the canvas');
  await page.evaluate(()=>setPagesPos('bottom'));
  await page.locator('#pagestrip-reveal').click();
  check((await layout()).strip.h===118,'reveal control opens the page strip');
  await page.reload(); await page.evaluate(()=>window.KOMA_READY);
  check(await page.locator('#pagestrip-auto').isChecked(),
    'auto-hide preference survives reload');
  const invalid=await page.evaluate(async()=>{
    const u=undoStack.length,art=snapshot(),pref=JSON.stringify(UIPREF);
    const r=await KomaAPI.call('project',{action:'ui',pagesAutoHide:'yes'});
    return {code:r.error?.code,undo:undoStack.length===u,art:snapshot()===art,pref:JSON.stringify(UIPREF)===pref};
  });
  check(invalid.code==='BAD_UI_OPTION' && invalid.undo && invalid.art && invalid.pref,
    'invalid preference is rejected before any change',JSON.stringify(invalid));
  await page.locator('#pagestrip-auto').uncheck();
  await page.waitForTimeout(50);
  check((await layout()).strip.h===118 &&
    (await page.evaluate(()=>KomaAPI.call('project',{action:'ui'}))).pagesAutoHide===false,
    'turning auto-hide off restores permanent page strip');
  await page.locator('#pagestrip-auto').check();
  await page.mouse.move(960,400);
  await page.waitForTimeout(4300);
  check((await layout()).strip.h===24,
    'checking auto-hide with a mouse still collapses after inactivity');
  await page.evaluate(()=>KomaAPI.call('project',{action:'ui',pagesAutoHide:false}));
  await page.evaluate(()=>setLang('en'));
  await page.waitForTimeout(100);
  check((await page.locator('#pagestrip-auto-label').innerText()).includes('Auto-hide') &&
    (await page.locator('#pagestrip-reveal').textContent()).includes('Show pages'),
    'page strip controls have translated labels');
  await page.evaluate(()=>setLang('ja'));
  check((await layout()).art===before.art && (await layout()).undo===before.undo,
    'page strip setting does not change artwork or Undo');

  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();});
  const narrow=await page.evaluate(()=>{
    const h=document.querySelector('header').getBoundingClientRect(),e=document.getElementById('edit-target').getBoundingClientRect();
    return {header:h.height,target:e.toJSON(),outside:e.left<h.left||e.right>h.right||e.top<h.top||e.bottom>h.bottom,
      overlaps:[...document.querySelectorAll('header button')].filter(b=>!document.getElementById('edit-target').contains(b))
        .filter(b=>{const r=b.getBoundingClientRect();return r.width&&r.height&&r.left<e.right&&r.right>e.left&&r.top<e.bottom&&r.bottom>e.top;}).map(b=>b.id)};
  });
  check(!narrow.outside && narrow.overlaps.length===0,
    'header edit controls fit without covering menu buttons at 1440px',JSON.stringify(narrow));
  let responsive=true, firstOverlap='';
  for(const width of [1920,1440,1024]){
    await page.setViewportSize({width,height:900});
    for(const lang of ['ja','en','fr','es','pt']){
      for(const mode of ['hand','ai']){
        const x=await page.evaluate(async ({lang,mode})=>{
          setLang(lang);
          await KomaAPI.call('project',{action:'ui',mode});
          state.sel={kind:'panel',i:0};syncInspector();
          const h=document.querySelector('header').getBoundingClientRect();
          const e=document.getElementById('edit-target').getBoundingClientRect();
          const overlap=[...document.querySelectorAll('header button')]
            .filter(b=>!document.getElementById('edit-target').contains(b))
            .filter(b=>{const r=b.getBoundingClientRect();return r.width&&r.height&&r.left<e.right&&r.right>e.left&&r.top<e.bottom&&r.bottom>e.top;})
            .map(b=>b.id);
          return {outside:e.left<h.left||e.right>h.right||e.top<h.top||e.bottom>h.bottom,overlap};
        },{lang,mode});
        if(x.outside||x.overlap.length){responsive=false;firstOverlap=`${width}/${lang}/${mode}: ${JSON.stringify(x)}`;}
      }
    }
  }
  check(responsive,'editing toolbar avoids menu controls across widths, languages and modes',firstOverlap);
  check(errors.length===0,'browser reports no page errors',errors.join('; '));
}finally{await browser.close();}
process.exit(failures?1:0);
