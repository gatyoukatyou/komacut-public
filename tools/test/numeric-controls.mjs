/**
 * S9：スライダー＋「−／数値／＋」と、画像・文字の拡大上限の検証。
 *
 *   - ±1クリックで実値が1変わる／直接入力で確定／スライダーと双方向同期
 *   - 空欄・NaN・範囲外の扱い、上下限で±無効
 *   - 対象（コマ/層）を切り替えても同じ対象の現在値を表示
 *   - 一連の操作が undo にまとまる／自動保存に乗る
 *   - 旧上限（画像400%・文字90）を超える指定が、画面の描画でも実際に大きくなる
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/numeric-controls.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { openHosted } from './lib/hosted.mjs';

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

// 自動保存に乗ることも見るので、配布サイト版（https）として開く（HTML を直接開いた版は作品をブラウザに保存しない。#258）
await openHosted(page, STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

const red = await page.evaluate(() => {
  const cv=document.createElement('canvas'); cv.width=cv.height=16;
  const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16);
  return cv.toDataURL('image/png');
});
await page.evaluate(async (red) => {
  await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
  const st = await KomaAPI.call('state');
  await KomaAPI.call('setPanel', { panelId:st.panels[0].id, imageDataUrl:red });
  window.Studio.state.sel = { kind:'panel', i:0 };
  syncInspector();
}, red);

// ヘルパ：描画して赤画素／暗い画素を数える
const countPix = async (kind) => page.evaluate(kind => {
  const cv = window.Studio.offscreen(); const c = cv.getContext('2d');
  window.Studio.renderTo(c, true);
  const d = c.getImageData(0,0,cv.width,cv.height).data; let n = 0;
  for (let i=0;i<d.length;i+=4){
    if (kind==='red' ? (d[i]>180 && d[i+1]<80 && d[i+2]<80) : (d[i]<100 && d[i+1]<100 && d[i+2]<100)) n++;
  }
  return n;
}, kind);
const setScale = v => page.evaluate(v => {
  const L = window.Studio.state.panels[0].layers.find(x=>x.kind==='image');
  L.scale = v; syncInspector();
}, v);
const getScale = () => page.evaluate(() => window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale);
const ctl = () => `document.getElementById('p-scale').parentElement.querySelector('.numctl')`;

console.log('\n--- 1. 共通部品がある（スライダー＋−／数値／＋＋単位、上限2000） ---');
{
  const a = await page.evaluate(() => {
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const bs = w ? [...w.querySelectorAll('.nbtn')].map(b=>b.textContent) : [];
    return { has:!!w, btns:bs, num:!!(w&&w.querySelector('.ninp')), unit:w&&w.querySelector('.nunit').textContent,
             min:document.getElementById('p-scale').min, max:document.getElementById('p-scale').max };
  });
  check(a.has && a.num, '拡大スライダーの横に数値調整がある', JSON.stringify(a));
  check(a.btns.join('')==='−＋', '「−」と「＋」がある', JSON.stringify(a.btns));
  check(a.unit==='%', '単位(%)が付く', a.unit);
  check(a.min==='20' && a.max==='2000', '画像拡大の上限が400→2000%になっている', JSON.stringify([a.min,a.max]));
}

console.log('\n--- 2. ±1クリックで実値が1変わる／数値欄へ反映 ---');
{
  await setScale(100);
  const r = await page.evaluate(() => {
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const plus = [...w.querySelectorAll('.nbtn')].find(b=>b.textContent==='＋');
    const minus = [...w.querySelectorAll('.nbtn')].find(b=>b.textContent==='−');
    plus.click();
    const up = window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale;
    const shownUp = w.querySelector('.ninp').value;
    minus.click();
    const down = window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale;
    return { up, shownUp, down };
  });
  check(r.up === 101 && r.down === 100, '＋／−で実値が1ずつ変わる', JSON.stringify(r));
  check(r.shownUp === '101', '数値欄が±に追随する', JSON.stringify(r));
}

console.log('\n--- 3. 直接入力・不正値・範囲外・上下限の無効化 ---');
{
  const r = await page.evaluate(() => {
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const num = w.querySelector('.ninp');
    const plus = [...w.querySelectorAll('.nbtn')].find(b=>b.textContent==='＋');
    const minus = [...w.querySelectorAll('.nbtn')].find(b=>b.textContent==='−');
    const sc = () => window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale;
    num.value='1500'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    const s1=sc();
    num.value=''; num.dispatchEvent(new Event('change',{bubbles:true}));
    const s2=sc(), shownAfterEmpty=num.value;
    num.value='1'; num.dispatchEvent(new Event('change',{bubbles:true}));
    const s3=sc();
    num.value='9999'; num.dispatchEvent(new Event('change',{bubbles:true}));
    const s4=sc();
    num.value='2000'; num.dispatchEvent(new Event('change',{bubbles:true}));
    const plusDisabled=plus.disabled, minusDisabled=minus.disabled;
    return { s1,s2,shownAfterEmpty,s3,s4,plusDisabled,minusDisabled };
  });
  check(r.s1 === 1500, '直接入力＋Enterで確定する', JSON.stringify(r));
  check(r.s2 === 1500 && r.shownAfterEmpty === '1500', '空欄は拒否して元の値へ戻す（NaNを入れない）', JSON.stringify(r));
  check(r.s3 === 20, '下限未満は下限へ丸める', JSON.stringify(r));
  check(r.s4 === 2000, '上限超えは上限へ丸める', JSON.stringify(r));
  check(r.plusDisabled && !r.minusDisabled, '上限で＋が無効になる', JSON.stringify(r));
}

console.log('\n--- 4. スライダー→数値の双方向同期 ---');
{
  const r = await page.evaluate(() => {
    const el = document.getElementById('p-scale');
    const w = el.parentElement.querySelector('.numctl');
    el.value = 300; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
    return { num:w.querySelector('.ninp').value,
             scale:window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale };
  });
  check(r.num === '300' && r.scale === 300, 'スライダー操作が数値欄と実体に一致する', JSON.stringify(r));
}

console.log('\n--- 5. 選択を外して戻しても同じ対象の現在値を出す ---');
{
  const r = await page.evaluate(() => {
    const st = window.Studio.state;
    st.sel = { kind:'panel', i:0 }; syncInspector();
    const a = document.getElementById('p-scale').parentElement.querySelector('.ninp').value;
    st.sel = null; syncInspector();
    st.sel = { kind:'panel', i:0 }; syncInspector();
    const b = document.getElementById('p-scale').parentElement.querySelector('.ninp').value;
    return { a, b };
  });
  check(r.a === '300' && r.b === '300', '切替後も対象の現在値を表示する', JSON.stringify(r));
}

console.log('\n--- 6. undo（操作のまとまり）と自動保存 ---');
{
  await setScale(100);
  const r = await page.evaluate(async () => {
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const num = w.querySelector('.ninp');
    num.value='777'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    const changed = window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale;
    await new Promise(r=>setTimeout(r,1900));
    let saved=null; try{ saved=JSON.parse(localStorage.getItem('koma-studio')||'null'); }catch(_){}
    let savedScale=null;
    try{ savedScale = saved.pages[0].panels[0].layers.find(x=>x.kind==='image').scale; }catch(_){}
    await KomaAPI.call('undo');
    const afterUndo = window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale;
    return { changed, savedScale, afterUndo };
  });
  check(r.changed === 777, '直接入力が実体に反映される', JSON.stringify(r));
  check(r.savedScale === 777, '自動保存に乗る', JSON.stringify(r));
  check(r.afterUndo === 100, 'undo で戻せる', JSON.stringify(r));
}

console.log('\n--- 7. 旧上限を超える画像が実際に大きく描かれる ---');
{
  // 小さいコマほど拡大の差が見える。はみ出し可にして紙面いっぱいまで描かせる
  await page.evaluate(async (red) => {
    await KomaAPI.call('applyTemplate', { templateId:'v6', keepContent:false });
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId:st.panels[0].id, imageDataUrl:red });
    const L = window.Studio.state.panels[0].layers.find(x=>x.kind==='image');
    L.clip = false;
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
  }, red);
  await setScale(400);  const small = await countPix('red');
  await setScale(1600); const big   = await countPix('red');
  check(big > small * 1.2, '画像400%より1600%のほうが大きく描画される', `${small} → ${big}`);
}

console.log('\n--- 8. 旧上限を超える文字サイズが実際に大きく描かれる ---');
{
  const r = await page.evaluate(async () => {
    const add = await KomaAPI.call('balloon', { action:'add', type:'text', text:'あいうえおかきくけこ' });
    const id = add.balloonId;
    await KomaAPI.call('balloon', { action:'set', balloonId:id, size:90 });
    return { id };
  });
  const dark90 = await countPix('dark');
  await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'set', balloonId:id, size:300 }); }, r.id);
  const dark300 = await countPix('dark');
  check(dark300 > dark90 * 1.5, '文字90より300のほうが大きく描画される', `${dark90} → ${dark300}`);
  // #164 の 3 で文字サイズのスライダーは対数の目盛り（つまみは 0〜1000）にした。上限は数字の欄の範囲で確かめる
  const max = await page.evaluate(() => document.getElementById('o-size').closest('.row').querySelector('.ninp').max);
  check(max === '400', '文字サイズの上限が90→400になっている', max);
}

console.log('\n--- 9. 層の不透明度も −／数値／＋ で1%ずつ変わる ---');
{
  const r = await page.evaluate(() => {
    const L = window.Studio.state.panels[0].layers.find(x=>x.kind==='image');
    L.opacity = 50; window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const row = [...document.querySelectorAll('#layers .lay')].find(el => el.dataset.layer === L.id);
    const plus = row.querySelector('.laystep[data-d="1"]');
    const minus = row.querySelector('.laystep[data-d="-1"]');
    const num = row.querySelector('.layninp');
    plus.click();
    const up = L.opacity;
    num.value='55'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    const typed = L.opacity;
    num.value='0'; num.dispatchEvent(new Event('change',{bubbles:true}));
    const minDisabled = minus.disabled;
    return { up, typed, minDisabled, hasMinus:!!minus, hasNum:!!num };
  });
  check(r.hasMinus && r.hasNum, '層の不透明度にも−／数値がある', JSON.stringify(r));
  check(r.up === 51 && r.typed === 55, '±と直接入力が1%単位で効く', JSON.stringify(r));
  check(r.minDisabled, '下限0で−が無効になる', JSON.stringify(r));
}

console.log('\n--- 10. 数値欄のEnterは生成を起動しない（この画面に画像AIは無関係の入力） ---');
{
  const r = await page.evaluate(() => {
    const before = JSON.stringify(window.Studio.state.panels[0].layers.map(L=>L.kind));
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const num = w.querySelector('.ninp');
    num.value='250'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    return { before, after: JSON.stringify(window.Studio.state.panels[0].layers.map(L=>L.kind)) };
  });
  check(r.before === r.after, 'Enterで層が増えない（生成を起動しない）', JSON.stringify(r));
}

console.log('\n--- 11. 確定の不整合：空欄は0にしない／範囲外は丸めた値を表示 ---');
{
  // 層の不透明度：空欄で確定しても0%に落ちず、元の値へ戻る
  const a = await page.evaluate(() => {
    const L = window.Studio.state.panels[0].layers.find(x=>x.kind==='image');
    L.opacity = 60; window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    const row = [...document.querySelectorAll('#layers .lay')].find(el => el.dataset.layer === L.id);
    const box = row.querySelector('.layninp');
    box.value=''; box.dispatchEvent(new Event('input',{bubbles:true})); box.dispatchEvent(new Event('change',{bubbles:true}));
    return { opacity:L.opacity, shown:box.value };
  });
  check(a.opacity === 60 && a.shown === '60', '不透明度の空欄確定は0%にせず元の値へ戻す', JSON.stringify(a));

  // 画像の拡大率：2500 を入れても実値は上限2000、表示も2000
  const b = await page.evaluate(() => {
    const w = document.getElementById('p-scale').parentElement.querySelector('.numctl');
    const num = w.querySelector('.ninp');
    num.value='2500'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    return { scale:window.Studio.state.panels[0].layers.find(x=>x.kind==='image').scale, shown:num.value };
  });
  check(b.scale === 2000 && b.shown === '2000', '2500入力は実値も表示も2000へ丸める', JSON.stringify(b));
}

console.log('\n--- 12. 速度・開始位置：共通部品の初期化順（上書きされていない） ---');
{
  const r = await page.evaluate(async () => {
    const L = window.Studio.state.panels[0].layers.find(x=>x.kind==='image');
    const before = (L.speed==null?1:L.speed);
    const sp = document.getElementById('p-speed').parentElement.querySelector('.numctl');
    const hasCtl = !!(sp && sp.querySelector('.ninp'));
    const num = sp.querySelector('.ninp');
    num.value='150'; num.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    const after = L.speed;
    const shown = num.value;
    const label = document.getElementById('p-speed-v').textContent;
    await KomaAPI.call('undo');
    const undone = window.Studio.state.panels[0].layers.find(x=>x.kind==='image').speed;
    return { hasCtl, before, after, shown, label, undone };
  });
  check(r.hasCtl, '速度にも共通部品が付いている', JSON.stringify(r));
  check(Math.abs(r.after - 1.5) < 1e-9 && r.shown === '150' && r.label === '1.5x',
        '速度150で実体1.5x・数値欄150（上書きされていない）', JSON.stringify(r));
  check(Math.abs((r.undone==null?1:r.undone) - (r.before==null?1:r.before)) < 1e-9,
        '速度の変更も undo で戻る', JSON.stringify(r));

  const o = await page.evaluate(() => {
    const w = document.getElementById('p-offset').parentElement.querySelector('.numctl');
    return { has: !!(w && w.querySelector('.ninp')) };
  });
  check(o.has, '開始位置にも共通部品が付いている', JSON.stringify(o));
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
