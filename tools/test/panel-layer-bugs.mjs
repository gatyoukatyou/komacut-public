/**
 * 監査で上がったコマ・レイヤーのバグ（B1〜B5）の回帰試験。
 *
 *   B1: 全面＋隅の子コマ（inset2）で、子コマをクリックしても下の全面が選ばれる
 *   B2: オチだけ斜め4（v4wedge）のコマ3・4が重なる／gutterで楔状の空白
 *   B3: 背景の「濃さ」が画像層に効いてしまう（トーンに効くべき）
 *   B4: トーンを絵の上に重ねたとき、ベタ・白が不透明に出ない
 *   B5: 層の不透明度に可視ラベルが無い
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/panel-layer-bugs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewportSize: { width: 1440, height: 900 } });
page.on('pageerror', e => console.log('  PAGEERROR', e.message));
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

const red = await page.evaluate(() => {
  const cv=document.createElement('canvas'); cv.width=cv.height=16;
  const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16);
  return cv.toDataURL('image/png');
});
const countPix = (kind) => page.evaluate(kind => {
  const cv=window.Studio.offscreen(); const c=cv.getContext('2d');
  window.Studio.renderTo(c, true);
  const d=c.getImageData(0,0,cv.width,cv.height).data; let n=0;
  for(let i=0;i<d.length;i+=4){
    if (kind==='red'   ? (d[i]>180&&d[i+1]<80&&d[i+2]<80)
    :   kind==='white' ? (d[i]>235&&d[i+1]>235&&d[i+2]>235)
    :   kind==='reddish' ? (d[i]>d[i+1]+20 && d[i]>d[i+2]+20)
    :                    (d[i]<60&&d[i+1]<60&&d[i+2]<60)) n++;
  }
  return n;
}, kind);

console.log('\n--- B1. 全面＋隅の子コマ：子コマを選べる ---');
{
  const r = await page.evaluate(() => {
    applyTemplate('inset2', false);
    const c = i => { const p = window.Studio.panelShape(i); const x=p.reduce((a,q)=>a+q[0],0)/p.length, y=p.reduce((a,q)=>a+q[1],0)/p.length; return [x,y]; };
    return { n: window.Studio.state.panels.length,
             hitParent: hitPanel(c(0)), hit1: hitPanel(c(1)), hit2: hitPanel(c(2)),
             center: hitPanel([PW()/2, PH()/2]) };
  });
  check(r.n === 3, '前提：inset2 は3コマ', JSON.stringify(r));
  check(r.hit1 === 1 && r.hit2 === 2, '隅の子コマの中心で子コマが選ばれる', JSON.stringify(r));
  check(r.center === 0, '子コマの外（中央）では全面が選ばれる', JSON.stringify(r));
}

console.log('\n--- B2. オチだけ斜め4：コマ3と4が重ならず、辺を共有する ---');
{
  const r = await page.evaluate(() => {
    window.Studio.state.gutter = 0;
    applyTemplate('v4wedge', false);
    const s2 = window.Studio.panelShape(2), s3 = window.Studio.panelShape(3);
    const near = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1.5;
    const share = near(s2[3],s3[0]) && near(s2[2],s3[1]);
    const W=PW(), H=PH();
    const pt=[0.7*W, 0.66*H];
    const inside = (poly)=> { let c=false;
      for(let i=0,j=poly.length-1;i<poly.length;j=i++){ const [xi,yi]=poly[i],[xj,yj]=poly[j];
        if(((yi>pt[1])!==(yj>pt[1])) && (pt[0] < (xj-xi)*(pt[1]-yi)/(yj-yi)+xi)) c=!c; }
      return c; };
    return { share, in3:inside(s2), in4:inside(s3) };
  });
  check(r.share, 'gutter=0 でコマ3の下辺とコマ4の上辺が一致する（重なりなし）', JSON.stringify(r));
  check(r.in3 !== r.in4, 'かつて重なっていた点は、どちらか一方のコマにだけ属する', JSON.stringify(r));

  const ord = await page.evaluate(() => {
    window.Studio.state.gutter = 0;
    applyTemplate('v4wedge', false);
    return readingPermutation(window.Studio.state.panels, pageBox(), window.Studio.state.rtl !== false);
  });
  check(JSON.stringify(ord) === JSON.stringify([0,1,2,3]), '読み順が崩れていない（[0,1,2,3]）', JSON.stringify(ord));

  const g = await page.evaluate(() => {
    window.Studio.state.gutter = 18;
    applyTemplate('v4wedge', false);
    const s2 = window.Studio.panelShape(2), s3 = window.Studio.panelShape(3);
    const dist = (p, a, b) => { const [x,y]=p,[x1,y1]=a,[x2,y2]=b;
      return Math.abs((x2-x1)*(y1-y)-(x1-x)*(y2-y1))/Math.hypot(x2-x1,y2-y1); };
    // 4番目の上辺の左端・右端から、3番目の下辺までの距離（平行なので一様になるはず）
    const dL = dist(s3[0], s2[3], s2[2]);
    const dR = dist(s3[1], s2[3], s2[2]);
    return { dL, dR };
  });
  check(Math.abs(g.dL - g.dR) < 2, 'gutter=18 でも左右の間隔が揃う（楔状の空白にならない）', JSON.stringify(g));
}

console.log('\n--- B3. 背景の「濃さ」は画像層ではなくトーンに効く ---');
{
  const r = await page.evaluate(async (red) => {
    applyTemplate('one', false);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: red });
    const p = window.Studio.state.panels[0];
    const img = p.layers.find(L=>L.kind==='image'); img.opacity = 90;
    const tone = { id: uid('l'), kind:'tone', tone:'dotM', opacity:40, visible:true };
    p.layers.unshift(tone);
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const shown = document.getElementById('p-bgop').value;
    // スライダーを動かす → トーンだけ変わる
    const el = document.getElementById('p-bgop');
    el.value = 60; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
    return { shown, tone: tone.opacity, img: img.opacity };
  }, red);
  check(r.shown === '40', '選択直後、濃さはトーンの値を表示する', JSON.stringify(r));
  check(r.tone === 60 && r.img === 90, '濃さの変更はトーンだけに効き、画像層は変えない', JSON.stringify(r));
}

console.log('\n--- B3b. トーンが無いコマで濃さを触ってもundoの空段を積まない ---');
{
  const r = await page.evaluate(() => {
    applyTemplate('one', false);
    const p = window.Studio.state.panels[0];
    p.layers = [];                                   // トーン無し
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const before = undoStack.length;
    const el = document.getElementById('p-bgop');
    el.value = 55; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
    return { before, after: undoStack.length, toneNone: panelToneLayers(p).length === 0 };
  });
  check(r.toneNone && r.after === r.before, 'トーン無しでは undo を積まない（無操作）', JSON.stringify(r));
}

console.log('\n--- B4. 絵の上に重ねたベタ／白は不透明に出る ---');
{
  await page.evaluate(async ({ red, kind }) => {
    window.Studio.state.gutter = 18;
    applyTemplate('one', false);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: red });
    const p = window.Studio.state.panels[0];
    p.layers = p.layers.filter(L=>L.kind==='image');
    p.layers.push({ id: uid('l'), kind:'tone', tone:kind, opacity:100, visible:true });   // 画像の後ろ＝上に重ねる
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector(); render();
  }, { red, kind:'black' });
  const blackRed = await countPix('red');
  check(blackRed === 0, 'ベタ（op=100）は赤い絵を完全に覆う', `red=${blackRed}`);

  await page.evaluate(async ({ red }) => {
    const p = window.Studio.state.panels[0];
    p.layers = p.layers.filter(L=>L.kind==='image');
    p.layers.push({ id: uid('l'), kind:'tone', tone:'white', opacity:100, visible:true });
    syncInspector(); render();
  }, { red });
  const whiteRed = await countPix('red');
  const whiteWhite = await countPix('white');
  check(whiteRed === 0 && whiteWhite > 0, '白（op=100）は赤い絵を覆って白く出る', `red=${whiteRed} white=${whiteWhite}`);

  await page.evaluate(async ({ red }) => {
    const p = window.Studio.state.panels[0];
    p.layers = p.layers.filter(L=>L.kind==='image');
    p.layers.push({ id: uid('l'), kind:'tone', tone:'gray', opacity:100, visible:true });
    syncInspector(); render();
  }, { red });
  const grayRed = await countPix('red');
  check(grayRed === 0, 'グレー（op=100）は赤い絵を覆う', `red=${grayRed}`);
}

console.log('\n--- B4b. グラデ／放射／白フラッシュの over はヴィネット（絵を残しつつ暗くなる） ---');
{
  // コマ内部（枠線を除く）の同じ画素を、トーンOFF/ONで比較する。
  // 「赤い画素と暗い画素がある」だけでは、赤い絵＋黒枠でも通ってしまうため
  const vignette = (kind) => page.evaluate(async ({ red, kind }) => {
    applyTemplate('one', false);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: red });
    const p = window.Studio.state.panels[0];
    p.layers = p.layers.filter(L=>L.kind==='image');
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const cv = window.Studio.offscreen(); const c = cv.getContext('2d');
    window.Studio.renderTo(c, true);
    const off = c.getImageData(0,0,cv.width,cv.height).data;
    p.layers.push({ id: uid('l'), kind:'tone', tone:kind, opacity:100, visible:true });
    syncInspector(); window.Studio.renderTo(c, true);
    const on = c.getImageData(0,0,cv.width,cv.height).data;
    const poly = window.Studio.panelShape(0);
    const xs=poly.map(q=>q[0]), ys=poly.map(q=>q[1]);
    const m = window.Studio.state.stroke + 5;              // 枠線を除く
    const x0=Math.min(...xs)+m, x1=Math.max(...xs)-m, y0=Math.min(...ys)+m, y1=Math.max(...ys)-m;
    const lum = d => 0.2126*d[0]+0.7152*d[1]+0.0722*d[2];
    let n=0, darker=0, redOn=0, so=0, sn=0;
    for(let y=Math.ceil(y0); y<y1; y+=6) for(let x=Math.ceil(x0); x<x1; x+=6){
      const i=(y*cv.width+x)*4; n++;
      const lo=lum([off[i],off[i+1],off[i+2]]), ln=lum([on[i],on[i+1],on[i+2]]);
      so+=lo; sn+=ln;
      if(ln < lo-5) darker++;
      if(on[i]>on[i+1]+20 && on[i]>on[i+2]+20) redOn++;
    }
    return { n, meanOff:+(so/n).toFixed(1), meanOn:+(sn/n).toFixed(1),
             darkerFrac:+(darker/n).toFixed(2), redOnFrac:+(redOn/n).toFixed(2) };
  }, { red, kind });
  for (const kind of ['grad','gradR','flashW']){
    const v = await vignette(kind);
    check(v.meanOn < v.meanOff && v.darkerFrac > 0.3 && v.redOnFrac > 0.02,
          `${kind} over は絵を残しつつ実際に暗くなる（同一画素比較）`, JSON.stringify(v));
  }
}

console.log('\n--- B5. 層の不透明度に可視ラベルがある ---');
{
  const r = await page.evaluate(() => {
    applyTemplate('one', false);
    const p = window.Studio.state.panels[0];
    p.layers = [{ id: uid('l'), kind:'tone', tone:'dotM', opacity:80, visible:true }];
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const el = document.querySelector('#layers .layopname');
    return el ? el.textContent.trim() : null;
  });
  check(r === '不透明度' || r === 'Opacity', '層の不透明度にラベルが表示される', String(r));
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
