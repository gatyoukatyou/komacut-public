/**
 * タッチ操作対応（#51 方式1：iPad）の回帰試験。
 *
 * PointerEvent を合成し、2本指のピンチ・紙面移動・競合・3本指無視・pointercancel を
 * 実ハンドラ（stageWrap の捕捉段）を通して確かめる。CSSは pointer:coarse を
 * hasTouch で発動させ、マウス文脈と比較する。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/touch-ipad.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }
const pause = ms => new Promise(r => setTimeout(r, ms));
const EVID = process.env.KOMA_TOUCH_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'touch');
fs.mkdirSync(EVID, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME });
async function openCtx({ touch, width = 1180, height = 900 } = {}) {
  const ctx = await browser.newContext({ hasTouch: !!touch, viewport: { width, height }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = [];
  collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  // #194：幅 760px 以下の指の端末はスマホの画面になる。ここでは「PC の画面」（縦に積む組み方）を確かめる
  if (touch && width <= 760) await page.evaluate(() => KomaAPI.call('project', { action: 'ui', layout: 'pc' }));
  return { ctx, page, errs };
}
// タッチのポインタイベントを合成して #stage に流す（捕捉段の stageWrap まで届く）
const pt = (page, type, id, x, y) => page.evaluate(([type, id, x, y]) => {
  const el = document.getElementById('stage');
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
    pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, width: 24, height: 24 }));
}, [type, id, x, y]);
// 原稿座標 → 画面座標（VIEWの回転・倍率を掛ける。回転0なら ptFromEvent の逆）
const toClient = (page, px, py) => page.evaluate(([px, py]) => {
  const r = document.getElementById('stage').getBoundingClientRect();
  const k = VIEW.k || 1, t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
  const dx = px - PW() / 2, dy = py - PH() / 2;
  return [ r.left + r.width / 2 + (dx * co - dy * si) * k, r.top + r.height / 2 + (dx * si + dy * co) * k ];
}, [px, py]);
const centroid = (page, i) => page.evaluate(i => {
  const poly = panelShape(i); let x = 0, y = 0;   // 画面に出すコマ形状（原稿座標=px）
  for (const q of poly) { x += q[0]; y += q[1]; }
  return [x / poly.length, y / poly.length];
}, i);
async function setup(page) {
  await page.evaluate(async (IMG) => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layerAction: 'add', layer: { kind: 'image', src: IMG } });
    await resetView();
  }, IMG);
}
const scaleOf = (page, i = 0) => page.evaluate(i => panelTopImage(state.panels[i]).scale, i);
const undoLen = page => page.evaluate(() => undoStack.length);
const ptsSize = page => page.evaluate(() => TOUCH.pts.size);
const touchMode = page => page.evaluate(() => TOUCH.mode);

const touch = await openCtx({ touch: true });
const mouse = await openCtx({ touch: false });

console.log('\n--- 0. 読み込みとポインタ種別 ---');
{
  check(await touch.page.evaluate(() => window.matchMedia('(pointer:coarse)').matches),
        'タッチ文脈で pointer:coarse が一致する');
  check(!(await mouse.page.evaluate(() => window.matchMedia('(pointer:coarse)').matches)),
        'マウス文脈では pointer:coarse は不一致');
  check(touch.errs.length === 0, 'タッチ文脈で読み込みエラーが無い', touch.errs.join(';'));
  check(mouse.errs.length === 0, 'マウス文脈で読み込みエラーが無い', mouse.errs.join(';'));
}

console.log('\n--- 1. B1: coarse のみタッチターゲットが大きくなる ---');
{
  const rule = await touch.page.evaluate(() => {
    for (const ss of document.styleSheets) {
      let rules; try { rules = ss.cssRules; } catch (_) { continue; }
      for (const r of rules || []) {
        const m = r.media && (r.conditionText || r.media.mediaText);
        if (m && /pointer:\s*coarse/.test(m)) return { cond: m, text: r.cssText };
      }
    }
    return null;
  });
  check(!!rule && /\.stock \.ops button/.test(rule.text) &&
        /#paint-colors button/.test(rule.text) && /\.numctl \.nbtn/.test(rule.text) &&
        /\.pg\b/.test(rule.text) && /\.tone\b/.test(rule.text),
        'coarse用CSSが対象セレクタを含む', rule ? rule.cond : 'none');
  const t = await touch.page.evaluate(() => ({
    nbtn: getComputedStyle(document.querySelector('.numctl .nbtn')).minWidth,
    chip: getComputedStyle(document.querySelector('#paint-colors button')).minWidth }));
  const m = await mouse.page.evaluate(() => ({
    nbtn: getComputedStyle(document.querySelector('.numctl .nbtn')).minWidth,
    chip: getComputedStyle(document.querySelector('#paint-colors button')).minWidth }));
  check(t.nbtn === '32px' && m.nbtn === '22px', '±ボタン：coarse 32px / マウス 22px', `${t.nbtn}/${m.nbtn}`);
  check(t.chip === '38px' && m.chip === '26px', '色チップ：coarse 38px / マウス 26px', `${t.chip}/${m.chip}`);
}

console.log('\n--- 2. B2: 吹き出しつまみの判定半径 ---');
{
  check(await touch.page.evaluate(() => Math.round(resizeHandleRadius()*VIEW.k)) === 22, 'coarse時は画面上22px');
  check(await mouse.page.evaluate(() => Math.round(resizeHandleRadius()*VIEW.k)) === 12, 'マウス時は画面上12px');
}

console.log('\n--- 3. A1: 2本指ピンチ（距離比・上限clamp・undo1段） ---');
{
  await setup(touch.page);
  const c = await centroid(touch.page, 0);
  const a1 = await toClient(touch.page, c[0] - 20, c[1]);
  const a2 = await toClient(touch.page, c[0] + 20, c[1]);
  const b1 = await toClient(touch.page, c[0] - 40, c[1]);   // 開始距離の2倍
  const b2 = await toClient(touch.page, c[0] + 40, c[1]);
  const c1 = await toClient(touch.page, c[0] - 600, c[1]);  // 上限を試す（約30倍）
  const c2 = await toClient(touch.page, c[0] + 600, c[1]);

  const u0 = await undoLen(touch.page);
  check(await scaleOf(touch.page) === 100, '前提：scale は100', String(await scaleOf(touch.page)));

  await pt(touch.page, 'pointerdown', 1, a1[0], a1[1]);
  await pt(touch.page, 'pointerdown', 2, a2[0], a2[1]);
  check(await touchMode(touch.page) === 'pinch', '画像の上の2本指でピンチに入る');
  check(await ptsSize(touch.page) === 2, 'アクティブポインタは2本');

  await pt(touch.page, 'pointermove', 1, b1[0], b1[1]);
  await pt(touch.page, 'pointermove', 2, b2[0], b2[1]);
  const s2 = await scaleOf(touch.page);
  check(Math.abs(s2 - 200) < 1, '距離2倍で scale が約200（開始比）', String(s2));
  check(await undoLen(touch.page) === u0 + 1, 'ピンチ中にundoは1段だけ');

  await pt(touch.page, 'pointermove', 1, c1[0], c1[1]);
  await pt(touch.page, 'pointermove', 2, c2[0], c2[1]);
  check(await scaleOf(touch.page) === 2000, '上限2000で止まる', String(await scaleOf(touch.page)));

  await pt(touch.page, 'pointerup', 1, c1[0], c1[1]);
  await pt(touch.page, 'pointerup', 2, c2[0], c2[1]);
  check(await touchMode(touch.page) === null && await ptsSize(touch.page) === 0, '指を離すと状態が戻る');
  check(await undoLen(touch.page) === u0 + 1, 'ピンチ全体でundoは1段', `${u0}→${await undoLen(touch.page)}`);
}

console.log('\n--- 4. A2: 2本指pan（画像でない指なら紙面移動・undoなし・書き出し不変） ---');
{
  await setup(touch.page);
  const spec0 = await touch.page.evaluate(async () => JSON.stringify((await KomaAPI.call('state', { format: 'spec' })).spec));
  const u0 = await undoLen(touch.page);
  const c0 = await centroid(touch.page, 0), c1 = await centroid(touch.page, 1);
  const f1 = await toClient(touch.page, c0[0], c0[1]);
  const f2 = await toClient(touch.page, c1[0], c1[1]);
  const view0 = await touch.page.evaluate(() => ({ px: VIEW.px, py: VIEW.py }));

  await pt(touch.page, 'pointerdown', 1, f1[0], f1[1]);
  await pt(touch.page, 'pointerdown', 2, f2[0], f2[1]);
  check(await touchMode(touch.page) === 'pan', '2本目が画像の上でなければpan');

  await pt(touch.page, 'pointermove', 1, f1[0] + 30, f1[1] + 20);
  await pt(touch.page, 'pointermove', 2, f2[0] + 30, f2[1] + 20);
  const view1 = await touch.page.evaluate(() => ({ px: VIEW.px, py: VIEW.py }));
  check(Math.abs(view1.px - view0.px - 30) < 0.6 && Math.abs(view1.py - view0.py - 20) < 0.6,
        '2本指の中点の移動量だけVIEWが動く', JSON.stringify({ dpx: view1.px - view0.px, dpy: view1.py - view0.py }));
  check(await undoLen(touch.page) === u0, '紙面移動はundoを積まない');

  await pt(touch.page, 'pointerup', 1, f1[0] + 30, f1[1] + 20);
  await pt(touch.page, 'pointerup', 2, f2[0] + 30, f2[1] + 20);
  const spec1 = await touch.page.evaluate(async () => JSON.stringify((await KomaAPI.call('state', { format: 'spec' })).spec));
  check(spec0 === spec1, '紙面移動は書き出し内容を変えない');
}

console.log('\n--- 5. 競合：1本指ドラッグ中に2本目が触れたら打ち切る ---');
{
  await setup(touch.page);
  await touch.page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
  const c = await centroid(touch.page, 0);
  const f = await toClient(touch.page, c[0], c[1]);
  const g = await toClient(touch.page, c[0], c[1] - 3);   // 6px未満の小さな移動
  const u0 = await undoLen(touch.page);

  await pt(touch.page, 'pointerdown', 1, f[0], f[1]);
  await pt(touch.page, 'pointermove', 1, g[0], g[1]);      // pan-maybe（まだ確定しない）
  const sx0 = await touch.page.evaluate(() => panelTopImage(state.panels[0]).sx || 0);
  check(sx0 === 0, '1本指の小さな移動では画像位置が変わらない（タッチは6pxで確定）', String(sx0));

  await pt(touch.page, 'pointerdown', 2, f[0] + 30, f[1]);  // 2本目（画像の上）
  check(await touchMode(touch.page) === 'pinch', '2本目でピンチへ移行');
  const bx = await toClient(touch.page, c[0], c[1] - 30);
  await pt(touch.page, 'pointermove', 1, bx[0], bx[1]);
  await pt(touch.page, 'pointermove', 2, f[0] + 60, f[1]);
  const mid = await touch.page.evaluate(() => ({ sx: panelTopImage(state.panels[0]).sx || 0, scale: panelTopImage(state.panels[0]).scale }));
  check(mid.sx === 0, '打ち切られた1本指ドラッグは画像位置を動かさない', JSON.stringify(mid));
  check(mid.scale !== 100, 'ピンチは効いている', JSON.stringify(mid));

  await pt(touch.page, 'pointerup', 1, bx[0], bx[1]);
  await pt(touch.page, 'pointerup', 2, f[0] + 60, f[1]);
  check(await undoLen(touch.page) === u0 + 1, '競合時もundoはピンチの1段だけ', `${u0}→${await undoLen(touch.page)}`);
}

console.log('\n--- 5b. タッチの1本指ドラッグ（画像の位置）は従来どおり動く ---');
{
  await setup(touch.page);
  await touch.page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
  const c = await centroid(touch.page, 0);
  const f = await toClient(touch.page, c[0], c[1]);
  const g = await toClient(touch.page, c[0] + 20, c[1] + 10);
  const u0 = await undoLen(touch.page);
  await pt(touch.page, 'pointerdown', 1, f[0], f[1]);
  await pt(touch.page, 'pointermove', 1, g[0], g[1]);
  const r = await touch.page.evaluate(() => ({ sx: panelTopImage(state.panels[0]).sx || 0, sy: panelTopImage(state.panels[0]).sy || 0 }));
  check(Math.abs(r.sx - 20) < 1 && Math.abs(r.sy - 10) < 1, '6pxを超えたら画像が動く', JSON.stringify(r));
  await pt(touch.page, 'pointerup', 1, g[0], g[1]);
  check(await undoLen(touch.page) === u0 + 1, '1本指ドラッグでundoは1段', `${u0}→${await undoLen(touch.page)}`);
}

console.log('\n--- 6. 3本目以降は無視（先頭2本のみ追跡） ---');
{
  await setup(touch.page);
  const c = await centroid(touch.page, 0);
  const f = await toClient(touch.page, c[0], c[1]);
  const a2 = await toClient(touch.page, c[0] + 20, c[1]);
  const a3 = await toClient(touch.page, c[0], c[1] + 20);
  await pt(touch.page, 'pointerdown', 1, f[0], f[1]);
  await pt(touch.page, 'pointerdown', 2, a2[0], a2[1]);
  await pt(touch.page, 'pointerdown', 3, a3[0], a3[1]);
  check(await ptsSize(touch.page) === 2, '3本目は追跡しない（2本のまま）', String(await ptsSize(touch.page)));
  check(await touchMode(touch.page) === 'pinch', 'モードは維持される');
  const b = await toClient(touch.page, c[0] - 40, c[1]);
  await pt(touch.page, 'pointermove', 1, b[0], b[1]);
  await pt(touch.page, 'pointermove', 2, a2[0], a2[1]);
  check(await scaleOf(touch.page) !== 100, '3本目があってもピンチは動く', String(await scaleOf(touch.page)));
  await pt(touch.page, 'pointerup', 3, a3[0], a3[1]);
  await pt(touch.page, 'pointerup', 1, b[0], b[1]);
  await pt(touch.page, 'pointerup', 2, a2[0], a2[1]);
  check(await ptsSize(touch.page) === 0, '片付け後は0本');
}

console.log('\n--- 7. pointercancel で状態をリセットする ---');
{
  await setup(touch.page);
  const c = await centroid(touch.page, 0);
  const f = await toClient(touch.page, c[0] - 20, c[1]);
  const g = await toClient(touch.page, c[0] + 20, c[1]);
  await pt(touch.page, 'pointerdown', 1, f[0], f[1]);
  await pt(touch.page, 'pointerdown', 2, g[0], g[1]);
  check(await touchMode(touch.page) === 'pinch', '前提：ピンチ中');
  const s = await scaleOf(touch.page);
  await pt(touch.page, 'pointercancel', 2, g[0], g[1]);
  check(await touchMode(touch.page) === null, 'pointercancel でモードが戻る');
  check(await touch.page.evaluate(() => drag) === null, 'pointercancel でドラッグも戻る');
  const h = await toClient(touch.page, c[0] + 60, c[1]);
  await pt(touch.page, 'pointermove', 1, h[0], h[1]);
  check(await scaleOf(touch.page) === s, 'キャンセル後の移動では変わらない', String(await scaleOf(touch.page)));
  await pt(touch.page, 'pointerup', 1, h[0], h[1]);
  check(await ptsSize(touch.page) === 0, '片付け後は0本');
}

console.log('\n--- 8. マウス既存操作は不変（保持） ---');
{
  await setup(mouse.page);
  const c = await centroid(mouse.page, 0);
  const cl = await toClient(mouse.page, c[0], c[1]);
  const s0 = await scaleOf(mouse.page);
  await mouse.page.evaluate(([x, y]) => {
    document.getElementById('stage').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: -1 }));
  }, [cl[0], cl[1]]);
  check(await scaleOf(mouse.page) === s0 + 6, 'ホイール拡縮は従来どおり+6', `${s0}→${await scaleOf(mouse.page)}`);
  await mouse.page.evaluate(([x, y]) => {
    document.getElementById('stage').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 99, pointerType: 'mouse', clientX: x, clientY: y, button: 0 }));
  }, [cl[0], cl[1]]);
  check(await ptsSize(mouse.page) === 0, 'マウスは2本指管理の対象外');
}

console.log('\n--- 9. 狭幅(360px)+coarse の両立 ---');
{
  const nar = await openCtx({ touch: true, width: 360, height: 700 });
  const base = await openCtx({ touch: false, width: 360, height: 700 });
  // コマを選んで「選択中」タブを出してから測る（タブ外は高さ0になるため）
  for (const pg of [nar.page, base.page]) {
    await pg.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector(); });
  }
  const o = await nar.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  const ob = await base.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check(o.sw <= ob.sw + 2, 'narrow+coarse で横スクロールがマウス時より増えない',
        `coarse=${JSON.stringify(o)} mouse=${JSON.stringify(ob)}`);
  check(await nar.page.evaluate(() => Math.round(resizeHandleRadius()*VIEW.k)) === 22, 'narrow+coarse でもつまみ画面半径22');
  const btn = await nar.page.evaluate(() => {
    const b = document.querySelector('.numctl .nbtn');
    if (!b) return null; const r = b.getBoundingClientRect();
    return { w: r.width, h: r.height, vis: r.width > 0 && r.height > 0 };
  });
  check(btn && btn.vis && btn.w >= 32, 'narrow+coarse でも±ボタンが押せる大きさ', JSON.stringify(btn));
  check(nar.errs.length === 0, 'narrow文脈でエラーが無い', nar.errs.join(';'));
  await nar.ctx.close();
  await base.ctx.close();
}

check(touch.errs.length === 0 && mouse.errs.length === 0, '全操作を通してJS例外が無い',
      [...touch.errs, ...mouse.errs].join(';'));

console.log('\n--- 10. 証跡スクリーンショット ---');
{
  await setup(touch.page);
  await touch.page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector(); });
  await pause(250);
  await touch.page.screenshot({ path: path.join(EVID, 'touch-coarse-wide.png'), fullPage: true });
  console.log('PASS screenshot', path.join(EVID, 'touch-coarse-wide.png'));
  const nar = await openCtx({ touch: true, width: 360, height: 700 });
  await nar.page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector(); });
  await pause(250);
  await nar.page.screenshot({ path: path.join(EVID, 'touch-coarse-narrow.png'), fullPage: true });
  console.log('PASS screenshot', path.join(EVID, 'touch-coarse-narrow.png'));
  await nar.ctx.close();
}

await touch.ctx.close();
await mouse.ctx.close();
await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
