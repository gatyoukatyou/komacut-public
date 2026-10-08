// Issue #54 R1: pointer drag from the stock palettes into a panel.
// Covers mouse/touch input, target feedback, setPanel/undo, cancellation, and the old button path.
// #118 review: P2 (no placement behind the manager window) and P1 (edge auto-scroll in the stacked narrow layout).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE=path.dirname(url.fileURLToPath(import.meta.url));
const ROOT=path.resolve(HERE,'../..');
const STUDIO=process.env.KOMA_STUDIO || path.join(ROOT,'studio.html');
const CHROME=[process.env.KOMA_CHROMIUM,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find(p=>fs.existsSync(p));
if(!CHROME){console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください');process.exit(1);}
let failures=0;
const check=(ok,name,detail='')=>{console.log(`${ok?'PASS':'FAIL'} ${name}${detail?' '+detail:''}`);if(!ok)failures++;};
const browser=await chromium.launch({executablePath:CHROME});
try{
  const page=await browser.newPage({locale:'ja-JP',viewport:{width:1440,height:1000}});
  const pageErrors=[];collectPageErrors(page, pageErrors);
  await page.route(/^https?:/,r=>r.abort());
  await page.goto(url.pathToFileURL(STUDIO).href);
  await page.evaluate(()=>window.KOMA_READY);
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await page.evaluate(()=>window.KOMA_READY);
  await page.evaluate(async()=>{await KomaAPI.call('project',{action:'ui',mode:'hand'});openPalette('pal-stock');});
  const ids=await page.evaluate(async()=>{
    const make=color=>{const c=document.createElement('canvas');c.width=10;c.height=10;const x=c.getContext('2d');
      x.fillStyle=color;x.fillRect(0,0,10,10);return c.toDataURL('image/png');};
    await KomaAPI.call('assets',{action:'add',src:make('#e03030'),prompt:'drag A'});
    await KomaAPI.call('assets',{action:'add',src:make('#3060e0'),prompt:'drag B'});
    return (await KomaAPI.call('assets',{action:'list'})).assets.map(x=>x.id);
  });
  await page.waitForFunction(()=>document.querySelectorAll('#stock-grid .stock img').length>=2);
  await page.locator('#stock-grid .stock img').first().scrollIntoViewIfNeeded();
  const initial=await page.evaluate(()=>({panels:state.panels.map(p=>p.id),assets:state.assets.length}));
  check(initial.panels.length>=3 && initial.assets===2,'fixture has several panels and two stock assets',JSON.stringify(initial));

  // The existing “コマへ” click path remains selection-based and still creates one undo step.
  const clickCheck=await page.evaluate(async(id)=>{
    state.sel=null;
    const u=undoStack.length;
    document.querySelector(`#stock-grid button[data-act="use"][data-id="${CSS.escape(id)}"]`).click();
    await new Promise(r=>setTimeout(r,50));
    const warning=document.getElementById('stock-msg')?.textContent || document.getElementById('msg')?.textContent || '';
    state.sel={kind:'panel',i:0};syncInspector();
    const before=undoStack.length;
    document.querySelector(`#stock-grid button[data-act="use"][data-id="${CSS.escape(id)}"]`).click();
    return {warning,u,before,pid:state.panels[0].id};
  },ids[0]);
  check(/コマ/.test(clickCheck.warning),'old button still asks for a selected panel',clickCheck.warning);
  await page.waitForFunction(pid=>state.panels.find(p=>p.id===pid)?.layers.some(L=>L.kind==='image'),clickCheck.pid);
  check(await page.evaluate(u=>undoStack.length===u+1,clickCheck.before),'old button still adds through setPanel with one undo');

  const panelPoint=async index=>page.evaluate(i=>{
    const poly=panelShape(i),xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
    const b={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
    let pt=null;
    for(const fy of [.22,.3,.7,.78,.5])for(const fx of [.22,.3,.7,.78,.5]){
      const q=[b.x+b.w*fx,b.y+b.h*fy];if(pointInPoly(q,poly)){pt=q;break;}
    }
    if(!pt)throw new Error('No interior point for panel '+i);
    const r=document.getElementById('stage').getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
    const dx=(pt[0]-PW()/2)*(VIEW.k||1),dy=(pt[1]-PH()/2)*(VIEW.k||1),a=VIEW.rot*Math.PI/180;
    return {paper:pt,client:{x:cx+dx*Math.cos(a)-dy*Math.sin(a),y:cy+dx*Math.sin(a)+dy*Math.cos(a)},id:state.panels[i].id};
  },index);
  const dragMouse=async(sourceSelector,point,{screenshot=false}={})=>{
    const box=await page.locator(sourceSelector).first().boundingBox();
    if(!box)throw new Error(`Missing drag source: ${sourceSelector}`);
    const start={x:box.x+box.width/2,y:box.y+box.height/2};
    await page.mouse.move(start.x,start.y);await page.mouse.down();
    await page.mouse.move(start.x+10,start.y+3,{steps:2});
    await page.mouse.move(point.client.x,point.client.y,{steps:6});
    await page.waitForFunction(id=>STOCK_DND.active && STOCK_DND.dragging && STOCK_DND.targetPanelId===id,point.id);
    const feedback=await page.evaluate(pt=>{
      const data=ctx.getImageData(Math.round(pt[0]),Math.round(pt[1]),1,1).data;
      return {ghost:!!document.querySelector('body > img[aria-hidden="true"]'),opacity:STOCK_DND.ghost?.style.opacity,
        color:[data[0],data[1],data[2]],panel:STOCK_DND.targetPanelId};
    },point.paper);
    if(screenshot){
      // 既定は一時フォルダ。追跡している docs/evidence/issue54-stock-dnd/ を作り直すときだけ、KOMA_DND_EVIDENCE でそこを渡す
      const out=process.env.KOMA_DND_EVIDENCE||path.join(os.tmpdir(),'koma-evidence','issue54-stock-dnd');fs.mkdirSync(out,{recursive:true});
      await page.screenshot({path:path.join(out,'target-panel.png')});
    }
    await page.mouse.up();
    return feedback;
  };

  const target1=await panelPoint(1), beforeMouse=await page.evaluate(()=>({u:undoStack.length,a:state.assets.length,n:state.panels[1].layers.length}));
  const feedback=await dragMouse('#stock-grid .stock img',target1,{screenshot:true});
  check(feedback.panel===target1.id && feedback.ghost && feedback.opacity==='0.68','mouse drag shows ghost and marks the hovered panel',JSON.stringify(feedback));
  check(feedback.color[2]-feedback.color[0]>25,'target panel has visible blue highlight',JSON.stringify(feedback.color));
  await page.waitForFunction(id=>state.panels.find(p=>p.id===id)?.layers.length>0,target1.id);
  const afterMouse=await page.evaluate(({id,u,a})=>({layers:state.panels.find(p=>p.id===id).layers.length,
    u:undoStack.length,assets:state.assets.length,active:STOCK_DND.active,ghost:!!document.querySelector('body > img[aria-hidden="true"]')}),
    {id:target1.id,u:beforeMouse.u,a:beforeMouse.a});
  const selectedAfterMouse=await page.evaluate(()=>state.sel && state.sel.kind==='panel' && state.sel.i===0);
  check(afterMouse.layers===beforeMouse.n+1 && afterMouse.u===beforeMouse.u+1 && selectedAfterMouse,
    'mouse drop adds one image layer and one undo without changing selection',JSON.stringify({...afterMouse,selectedAfterMouse}));
  check(afterMouse.assets===beforeMouse.a && !afterMouse.active && !afterMouse.ghost,'drop keeps the asset and removes the ghost');

  // The management window uses the same pointer placement path; CDP emits a touch pointer.
  await page.evaluate(()=>openStockWindow());
  await page.waitForFunction(()=>document.querySelectorAll('#stockwin-grid .stock img').length>=2);
  const source=await page.locator('#stockwin-grid .stock img').first().boundingBox();
  const target2=await panelPoint(2), beforeTouch=await page.evaluate(()=>({u:undoStack.length,n:state.panels[2].layers.length,a:state.assets.length}));
  await page.evaluate(()=>{window.__stockPointerType=null;document.addEventListener('pointerdown',e=>{
    if(e.target?.closest?.('#stockwin-grid .stock img'))window.__stockPointerType=e.pointerType;
  },{capture:true,once:true});});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,configuration:'mobile'});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:source.x+source.width/2,y:source.y+source.height/2,id:21}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:source.x+source.width/2+10,y:source.y+source.height/2+3,id:21}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target2.client.x,y:target2.client.y,id:21}]});
  await page.waitForFunction(id=>STOCK_DND.active && STOCK_DND.targetPanelId===id,target2.id);
  const touchType=await page.evaluate(()=>({type:window.__stockPointerType,ghost:!!STOCK_DND.ghost}));
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForFunction(id=>state.panels.find(p=>p.id===id)?.layers.length>0,target2.id);
  const afterTouch=await page.evaluate(id=>({n:state.panels.find(p=>p.id===id).layers.length,u:undoStack.length,a:state.assets.length,
    active:STOCK_DND.active,ghost:!!document.querySelector('body > img[aria-hidden="true"]')}),target2.id);
  await cdp.detach();
  check(touchType.type==='touch' && touchType.ghost && afterTouch.n===beforeTouch.n+1 && afterTouch.u===beforeTouch.u+1,
    'touch drag from manager window places one layer with one undo',JSON.stringify({touchType,afterTouch}));
  check(afterTouch.a===beforeTouch.a && !afterTouch.active && !afterTouch.ghost,'touch drop keeps stock and clears its ghost');

  // Outside drop and Escape cancel without changing artwork, stock, or undo history.
  const outside=await page.locator('#stock-grid .stock img').first().boundingBox();
  const stable=await page.evaluate(()=>({u:undoStack.length,a:state.assets.length,s:JSON.stringify(state.panels.map(p=>p.layers))}));
  await page.mouse.move(outside.x+outside.width/2,outside.y+outside.height/2);await page.mouse.down();
  await page.mouse.move(outside.x+outside.width/2+10,outside.y+outside.height/2+2);
  await page.mouse.move(450,80,{steps:3});await page.mouse.up();
  await page.waitForTimeout(80);
  const outsideAfter=await page.evaluate(()=>({u:undoStack.length,a:state.assets.length,s:JSON.stringify(state.panels.map(p=>p.layers)),active:STOCK_DND.active,ghost:!!STOCK_DND.ghost}));
  check(outsideAfter.u===stable.u && outsideAfter.a===stable.a && outsideAfter.s===stable.s && !outsideAfter.active && !outsideAfter.ghost,'drop outside a panel cancels without changes');

  const target3=await panelPoint(3), source2=await page.locator('#stock-grid .stock img').first().boundingBox();
  await page.mouse.move(source2.x+source2.width/2,source2.y+source2.height/2);await page.mouse.down();
  await page.mouse.move(source2.x+source2.width/2+10,source2.y+source2.height/2+3,{steps:2});
  await page.mouse.move(target3.client.x,target3.client.y,{steps:5});
  await page.waitForFunction(id=>STOCK_DND.targetPanelId===id,target3.id);
  await page.keyboard.press('Escape');await page.mouse.up();await page.waitForTimeout(80);
  const escapeAfter=await page.evaluate(()=>({u:undoStack.length,a:state.assets.length,s:JSON.stringify(state.panels.map(p=>p.layers)),active:STOCK_DND.active,ghost:!!STOCK_DND.ghost}));
  check(escapeAfter.u===stable.u && escapeAfter.a===stable.a && escapeAfter.s===stable.s && !escapeAfter.active && !escapeAfter.ghost,'Escape cancels a highlighted drag without changes');

  // pointercancel is the browser/touch cancellation route.
  const cancelSource=await page.locator('#stock-grid .stock img').first().boundingBox();
  const cancelCoords=await panelPoint(3);
  await page.evaluate(({x,y,tx,ty})=>{
    const img=document.querySelector('#stock-grid .stock img');
    const emit=(target,type,cx,cy)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,
      pointerId:77,pointerType:'touch',isPrimary:true,button:0,clientX:cx,clientY:cy}));
    emit(img,'pointerdown',x,y);emit(document,'pointermove',x+10,y+2);emit(document,'pointermove',tx,ty);
    emit(document,'pointercancel',tx,ty);
  },{x:cancelSource.x+cancelSource.width/2,y:cancelSource.y+cancelSource.height/2,
     tx:cancelCoords.client.x,ty:cancelCoords.client.y});
  const cancelAfter=await page.evaluate(()=>({u:undoStack.length,a:state.assets.length,s:JSON.stringify(state.panels.map(p=>p.layers)),active:STOCK_DND.active,ghost:!!STOCK_DND.ghost}));
  check(cancelAfter.u===stable.u && cancelAfter.a===stable.a && cancelAfter.s===stable.s && !cancelAfter.active && !cancelAfter.ghost,'pointercancel cancels a highlighted drag without changes');
  check(pageErrors.length===0,'no browser errors',pageErrors.join('; '));

  // #118 レビュー P2：素材管理ウィンドウの上で離しても、座標上の背後にある見えないコマへ置かない
  {
    const p2=await browser.newPage({locale:'ja-JP',viewport:{width:650,height:1000}});
    const errs=[];collectPageErrors(p2, errs);
    await p2.route(/^https?:/,r=>r.abort());
    await p2.goto(url.pathToFileURL(STUDIO).href);await p2.evaluate(()=>window.KOMA_READY);
    await p2.evaluate(async()=>{const c=document.createElement('canvas');c.width=c.height=10;c.getContext('2d').fillRect(0,0,10,10);
      await KomaAPI.call('applyTemplate',{templateId:'v4'});await KomaAPI.call('assets',{action:'add',src:c.toDataURL('image/png'),prompt:'p2'});openStockWindow();});
    await p2.waitForFunction(()=>document.querySelectorAll('#stockwin-grid .stock img').length>=1);
    const win=await p2.locator('#stock-window').boundingBox(), src=await p2.locator('#stockwin-grid .stock img').first().boundingBox();
    // ウィンドウ自身（画像カード以外）が最前面で、座標上の背後にコマがある地点
    const drop=await p2.evaluate(({x0,y0,w,h})=>{const W=document.getElementById('stock-window');
      for(let y=y0+8;y<y0+h-8;y+=12)for(let x=x0+8;x<x0+w-8;x+=12){const el=document.elementFromPoint(x,y);
        if(el&&W.contains(el)&&!el.closest('.stock')&&hitPanel(ptFromEvent({clientX:x,clientY:y}))>=0)return[x,y];}return null;},
      {x0:win.x,y0:win.y,w:win.width,h:win.height});
    check(!!drop,'P2: fixture has a window point with a hidden panel behind it');
    if(drop){
      const before=await p2.evaluate(()=>({u:undoStack.length,s:JSON.stringify(state.panels.map(p=>p.layers))}));
      await p2.mouse.move(src.x+src.width/2,src.y+src.height/2);await p2.mouse.down();
      await p2.mouse.move(src.x+src.width/2+10,src.y+src.height/2+3,{steps:2});
      await p2.mouse.move(drop[0],drop[1],{steps:6});
      const hover=await p2.evaluate(()=>STOCK_DND.targetPanelId);
      await p2.mouse.up();await p2.waitForTimeout(150);
      const after=await p2.evaluate(()=>({u:undoStack.length,s:JSON.stringify(state.panels.map(p=>p.layers)),active:STOCK_DND.active}));
      check(hover===null,'P2: no panel is highlighted while hovering the manager window',String(hover));
      check(after.u===before.u && after.s===before.s && !after.active,'P2: releasing over the manager window places nothing and adds no undo',JSON.stringify({before:before.u,after:after.u}));
    }
    check(errs.length===0,'P2: no browser errors',errs.join('; '));
    await p2.close();
  }

  // #118 レビュー P1：縦積みの狭い画面（744×1024・タッチ）で、素材を上端まで運ぶと紙面まで自動でスクロールし、コマに置ける
  {
    const ctx1=await browser.newContext({locale:'ja-JP',viewport:{width:744,height:1024},hasTouch:true,isMobile:true});
    const p1=await ctx1.newPage();const errs=[];collectPageErrors(p1, errs);
    await p1.route(/^https?:/,r=>r.abort());
    await p1.goto(url.pathToFileURL(STUDIO).href);await p1.evaluate(()=>window.KOMA_READY);
    // #194：744px の指の端末はスマホの画面になる。ここでは「PC の画面」（縦に積む組み方）の自動スクロールを確かめる
    await p1.evaluate(()=>KomaAPI.call('project',{action:'ui',layout:'pc'}));
    await p1.evaluate(async()=>{const c=document.createElement('canvas');c.width=c.height=10;c.getContext('2d').fillRect(0,0,10,10);
      await KomaAPI.call('applyTemplate',{templateId:'v4'});await KomaAPI.call('assets',{action:'add',src:c.toDataURL('image/png'),prompt:'p1'});openPalette('pal-stock');});
    await p1.waitForFunction(()=>document.querySelectorAll('#stock-grid .stock img').length>=1);
    await p1.locator('#stock-grid .stock img').first().scrollIntoViewIfNeeded();
    const far=await p1.evaluate(()=>{const cv=document.getElementById('stage').getBoundingClientRect();return cv.bottom<0||cv.top>innerHeight;});
    check(far,'P1: fixture reproduces the stacked layout (the page canvas is off screen while the stock is visible)');
    const s=await p1.locator('#stock-grid .stock img').first().boundingBox();
    // 素材を包むスクロールする箱の上端（アプリの関数に頼らず、ここで探す）
    const scTop=await p1.evaluate(()=>{for(let p=document.querySelector('#stock-grid .stock img').parentElement;p&&p!==document.documentElement;p=p.parentElement){
      const oy=getComputedStyle(p).overflowY;if((oy==='auto'||oy==='scroll')&&p.scrollHeight>p.clientHeight+1)return Math.max(0,p.getBoundingClientRect().top);}return 0;});
    const before=await p1.evaluate(()=>({u:undoStack.length,n:state.panels.map(p=>(p.layers||[]).length)}));
    const cdp=await ctx1.newCDPSession(p1);
    const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y,id:31}]});
    await touch('touchStart',s.x+s.width/2,s.y+s.height/2);
    await touch('touchMove',s.x+s.width/2+8,s.y+s.height/2-8);
    await touch('touchMove',s.x+s.width/2,scTop+12);     // 上端で止める → 自動スクロール
    await p1.waitForFunction(()=>{const r=document.getElementById('stage').getBoundingClientRect();return r.top>=0&&r.bottom>60;},null,{timeout:15000}).catch(()=>{});
    const visible=await p1.evaluate(()=>{const r=document.getElementById('stage').getBoundingClientRect();return r.top>=0&&r.bottom>60;});
    check(visible,'P1: holding the dragged asset at the top edge scrolls the page canvas into view');
    // 見えたコマの中へ運んで離す
    const pt=await p1.evaluate(()=>{for(let i=0;i<state.panels.length;i++){const poly=panelShape(i),xs=poly.map(q=>q[0]),ys=poly.map(q=>q[1]);
      const q=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2],[x,y]=pageToScreen(q[0],q[1]);
      if(y>90&&y<innerHeight-90&&document.elementFromPoint(x,y)===canvas)return{x,y,id:state.panels[i].id};}return null;});
    check(!!pt,'P1: a panel is reachable after the auto-scroll');
    if(pt){
      await touch('touchMove',pt.x,pt.y);
      await p1.waitForFunction(id=>STOCK_DND.targetPanelId===id,pt.id,{timeout:5000}).catch(()=>{});
      const hover=await p1.evaluate(()=>STOCK_DND.targetPanelId);
      await touch('touchEnd');
      await p1.waitForFunction(({id,n})=>(state.panels.find(p=>p.id===id).layers||[]).length>n,{id:pt.id,n:before.n[await p1.evaluate(id=>state.panels.findIndex(p=>p.id===id),pt.id)]},{timeout:5000}).catch(()=>{});
      const after=await p1.evaluate(id=>({u:undoStack.length,n:(state.panels.find(p=>p.id===id).layers||[]).length}),pt.id);
      const idx=await p1.evaluate(id=>state.panels.findIndex(p=>p.id===id),pt.id);
      check(hover===pt.id && after.n===before.n[idx]+1 && after.u===before.u+1,'P1: after scrolling, the drop places one layer with one undo',JSON.stringify({hover,after,before:before.n[idx]}));
    }
    await cdp.detach();
    check(errs.length===0,'P1: no browser errors',errs.join('; '));
    await ctx1.close();
  }
}finally{await browser.close();}
if(failures)process.exit(1);
