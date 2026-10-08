import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
import { collectPageErrors } from './lib/page-errors.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'komacut-109-'));
const b=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM});
try{
 const p=await b.newPage({viewport:{width:1440,height:1000},locale:'en-US'});const errors=[];collectPageErrors(p, errors);
 await p.route(/^https?:/,r=>r.abort());
 await p.goto(pathToFileURL(path.join(root,'studio.html')).href);await p.evaluate(()=>KOMA_READY);
 assert.equal(await p.title(),'Komacut');assert.equal(await p.locator('#lang-switch option').count(),8);
 for(const lang of ['en','ja','zh-TW','zh-CN','ko','fr','es','pt']){
  await p.selectOption('#lang-switch',lang);assert.equal(await p.locator('html').getAttribute('lang'),lang);
  const labels=await p.locator('#edit-target').innerText();assert(labels.length>2);
 }
 await p.selectOption('#lang-switch','en');
 assert.equal(await p.locator('#paint-entry-hint').isVisible(),false);
 await p.evaluate(()=>openPalette('pal-tool'));
 await p.click('#pal-tool .pal-help');assert.equal(await p.locator('#paint-entry-hint').isVisible(),true);
 await p.click('#pal-tool .pal-help');
 await p.click('#btn-icons');await p.click('.railbtn[data-rail="pal-stock"]');
 assert((await p.locator('#pal-stock').boundingBox()).width>=300);
 const grip=await p.locator('#pal-stock .pal-resize').boundingBox();await p.mouse.move(grip.x+grip.width-4,grip.y+5);await p.mouse.down();await p.mouse.move(grip.x+grip.width+65,grip.y+100);await p.mouse.up();
 assert((await p.locator('#pal-stock').boundingBox()).width>360);
 await p.click('#btn-icons');
 await p.click('#paint-full');let paint=await p.locator('#paint-canvas').boundingBox();assert(paint.width>700);assert(Math.abs(paint.width-paint.height)<2);
 const left=await p.locator('#paint-tools-left').boundingBox(),right=await p.locator('#paint-panel').boundingBox();assert(left.x+left.width<paint.x&&right.x>paint.x+paint.width);
 await p.click('#paint-cancel');
 await p.click('#hd-export');assert(!/Canva/.test(await p.locator('#export-modal').innerText()));
 await p.click('#export-close');
 // Distinct solid backgrounds let another PDF implementation verify page order and pixels.
 const rendered=await p.evaluate(async()=>{
  await KomaAPI.call('applyTemplate',{templateId:'v4',keepContent:false});
  await KomaAPI.call('setPanel',{panelId:state.panels[0].id,bg:'black'});
  const png1=(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl;
  await KomaAPI.call('pages',{action:'add'});
  const png2=(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl;
  const before=snapshot(),cur=state.cur,u=undoStack.length;
  const r=await KomaAPI.call('export',{what:'pdf',inline:true,nomble:{on:false}});
  return {r,pngs:[png1,png2],before,after:snapshot(),cur,afterCur:state.cur,u,afterU:undoStack.length};
 });
 assert(rendered.r.ok);assert.equal(rendered.r.count,2);assert.equal(rendered.before,rendered.after);assert.equal(rendered.cur,rendered.afterCur);assert.equal(rendered.u,rendered.afterU);
 const pdf=path.join(tmp,'pages.pdf');fs.writeFileSync(pdf,Buffer.from(rendered.r.dataUrl.split(',')[1],'base64'));
 // Independent parser/decoder, including Flate stream bytes; Pillow checks real pixels.
 rendered.pngs.forEach((png,i)=>fs.writeFileSync(path.join(tmp,`page-${i}.png`),Buffer.from(png.split(',')[1],'base64')));
 const py=process.env.KOMA_PDF_PYTHON||'python3';
 execFileSync(py,['-c',`from pypdf import PdfReader\nfrom PIL import Image\nimport sys\nr=PdfReader(sys.argv[1]); assert len(r.pages)==2\nfor i,p in enumerate(r.pages):\n im=p.images[0].image.convert('RGB'); ref=Image.open(sys.argv[2]+'/page-'+str(i)+'.png').convert('RGB'); assert im.size==ref.size and im.tobytes()==ref.tobytes(); assert float(p.mediabox.width)==im.width*0.75 and float(p.mediabox.height)==im.height*0.75\nassert not r.trailer['/Root'].get('/OpenAction')\n`,pdf,tmp]);
 const d=await p.waitForEvent('download',{predicate:()=>true,timeout:5000}).catch(()=>null); // no implicit downloads from API inline
 assert.equal(d,null);
 assert.deepEqual(errors,[]);console.log('PASS Issue109 chrome, languages, resize, paint and independently decoded PDF');
}finally{await b.close();fs.rmSync(tmp,{recursive:true,force:true});}
