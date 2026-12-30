/**
 * タッチ操作対応（#51 方式1：iPad）の回帰試験。
 *
 * PointerEvent を合成し、2本指での紙面の拡大縮小と移動・手描き中・競合・3本指無視・pointercancel を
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
const gesturing = page => page.evaluate(() => !!TOUCH.view);
const view = page => page.evaluate(() => ({ zoom: VIEW.zoom, px: VIEW.px, py: VIEW.py }));
const specOf = page => page.evaluate(async () => JSON.stringify((await KomaAPI.call('state', { format: 'spec' })).spec));
// 画面座標 → 原稿座標。指の下にある紙面の点が動いていないことを確かめる
const toPagePt = (page, x, y) => page.evaluate(([x, y]) => ptFromEvent({ clientX: x, clientY: y }), [x, y]);
const near = (a, b, tol) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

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

console.log('\n--- 3. 画像の上の2本指でも、紙面が拡大縮小する（作品は変わらない） ---');
for (const rot of [0, 30]) {
  const p = touch.page, tag = `（回転${rot}度）`;
  await setup(p);
  await p.evaluate(r => setViewRot(r), rot);
  const spec0 = await specOf(p), u0 = await undoLen(p), k0 = await p.evaluate(() => VIEW.k);
  const c = await centroid(p, 0), m = await toClient(p, c[0], c[1]);
  check(await scaleOf(p) === 100, '前提：コマに画像があり、大きさは100' + tag);
  await pt(p, 'pointerdown', 1, m[0] - 30, m[1]);
  await pt(p, 'pointerdown', 2, m[0] + 30, m[1]);
  check(await gesturing(p) && await ptsSize(p) === 2, '2本指の操作に入る' + tag);
  await pt(p, 'pointermove', 1, m[0] - 60, m[1]);
  await pt(p, 'pointermove', 2, m[0] + 60, m[1]);
  const v = await view(p);
  check(Math.abs(v.zoom - 2) < 0.001, '間隔が2倍で、紙面も2倍' + tag, JSON.stringify(v));
  // 1画面pxは原稿の 1/k。位置は整数pxに丸めるので2px以内
  check(near(await toPagePt(p, m[0], m[1]), c, 2 / k0), '指の真ん中にあった点が、そのまま真ん中にある' + tag, JSON.stringify([await toPagePt(p, m[0], m[1]), c]));
  await pt(p, 'pointermove', 1, m[0] - 60 + 40, m[1] + 25);
  await pt(p, 'pointermove', 2, m[0] + 60 + 40, m[1] + 25);
  check(near(await toPagePt(p, m[0] + 40, m[1] + 25), c, 2 / k0), '拡大したまま動かすと、紙面が指についてくる' + tag);
  await pt(p, 'pointerup', 1, m[0] - 20, m[1] + 25);
  await pt(p, 'pointerup', 2, m[0] + 100, m[1] + 25);
  check(!(await gesturing(p)) && await ptsSize(p) === 0, '指を離すと状態が戻る' + tag);
  check(await scaleOf(p) === 100 && await specOf(p) === spec0 && await undoLen(p) === u0, '画像の大きさ・作品・undoは変わらない' + tag);
  check(await p.evaluate(() => UIPREF.view.zoom === VIEW.zoom), '離したときに倍率を覚える' + tag);
}

console.log('\n--- 4. 上限と下限・空のコマ・指を動かすだけの移動 ---');
{
  const p = touch.page;
  await setup(p);
  const c = await centroid(p, 1), m = await toClient(p, c[0], c[1]);   // 画像の無いコマ
  await pt(p, 'pointerdown', 1, m[0] - 10, m[1]);
  await pt(p, 'pointerdown', 2, m[0] + 10, m[1]);
  await pt(p, 'pointermove', 1, m[0] - 400, m[1]);
  await pt(p, 'pointermove', 2, m[0] + 400, m[1]);
  check((await view(p)).zoom === 8, '空のコマの上でも拡大でき、8倍で止まる', JSON.stringify(await view(p)));
  await pt(p, 'pointermove', 1, m[0] - 10, m[1]);
  await pt(p, 'pointermove', 2, m[0] + 10, m[1]);
  const back = await view(p);
  check(Math.abs(back.zoom - 1) < 0.001 && Math.abs(back.px) < 0.01 && Math.abs(back.py) < 0.01, '指を元の間隔に戻すと、見え方も元に戻る（誤差が積もらない）', JSON.stringify(back));
  await pt(p, 'pointermove', 1, m[0], m[1]);
  await pt(p, 'pointermove', 2, m[0], m[1]);
  check((await view(p)).zoom === 0.25, '指が重なっても壊れず、0.25倍で止まる', JSON.stringify(await view(p)));
  await pt(p, 'pointerup', 1, m[0], m[1]); await pt(p, 'pointerup', 2, m[0], m[1]);
  await p.evaluate(() => resetView());
  const u0 = await undoLen(p);
  await pt(p, 'pointerdown', 1, m[0] - 50, m[1]);
  await pt(p, 'pointerdown', 2, m[0] + 50, m[1]);
  await pt(p, 'pointermove', 1, m[0] - 20, m[1] + 20);
  await pt(p, 'pointermove', 2, m[0] + 80, m[1] + 20);
  const v = await view(p);
  check(Math.abs(v.zoom - 1) < 0.001 && Math.abs(v.px - 30) < 0.6 && Math.abs(v.py - 20) < 0.6, '間隔を変えずに動かすと、そのぶんだけ移動する', JSON.stringify(v));
  await pt(p, 'pointerup', 1, m[0] - 20, m[1] + 20); await pt(p, 'pointerup', 2, m[0] + 80, m[1] + 20);
  check(await undoLen(p) === u0, '紙面の移動はundoを積まない');
}

console.log('\n--- 5. 競合：1本指ドラッグ中に2本目が触れたら打ち切る ---');
{
  const p = touch.page;
  await setup(p);
  await p.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
  const c = await centroid(p, 0), f = await toClient(p, c[0], c[1]);
  const spec0 = await specOf(p), u0 = await undoLen(p);
  await pt(p, 'pointerdown', 1, f[0], f[1]);
  await pt(p, 'pointermove', 1, f[0], f[1] - 2);          // 6px未満（まだ確定しない）
  await pt(p, 'pointerdown', 2, f[0] + 30, f[1]);
  await pt(p, 'pointermove', 1, f[0] - 40, f[1] - 20);
  await pt(p, 'pointermove', 2, f[0] + 60, f[1]);
  check((await view(p)).zoom > 1, '2本目が触れると紙面の拡大に移る');
  await pt(p, 'pointerup', 2, f[0] + 60, f[1]);
  await pt(p, 'pointermove', 1, f[0] - 90, f[1] - 60);    // 残った1本を動かしても画像は動かない
  await pt(p, 'pointerup', 1, f[0] - 90, f[1] - 60);
  check(await specOf(p) === spec0 && await undoLen(p) === u0, '打ち切られた1本指のドラッグは、作品もundoも変えない');
}

console.log('\n--- 5a. 手描き中に2本目が触れたら、描きかけの線と塗りを残さない ---');
for (const tool of ['pen', 'fill']) {
  const p = touch.page;
  await setup(p);
  await p.evaluate(tool => { startPagePaint(); PAINT_UI.tool = tool; }, tool);
  const c = await centroid(p, 1), m = await toClient(p, c[0], c[1]);
  const on = (type, id, x, y) => p.evaluate(([type, id, x, y]) => {
    document.getElementById('paint-panel-canvas').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, buttons: 1 }));
  }, [type, id, x, y]);
  // 合成イベントの指は実在しないので、描く面の setPointerCapture だけ失敗しないようにする
  await p.evaluate(() => { document.getElementById('paint-panel-canvas').setPointerCapture = () => {}; });
  const ops = () => p.evaluate(() => ({ n: PAINT_PAGE.ops.length, drawing: PAINT_PAGE.drawing, cur: !!PAINT_PAGE.cur }));
  await on('pointerdown', 1, m[0] - 30, m[1]); await on('pointerup', 1, m[0] - 30, m[1]);
  check((await ops()).n === 1, `前提：1本指では描ける（${tool}）`, JSON.stringify(await ops()));
  await on('pointerdown', 1, m[0] - 30, m[1]);
  await on('pointerdown', 2, m[0] + 30, m[1]);
  await on('pointermove', 1, m[0] - 60, m[1]); await on('pointermove', 2, m[0] + 60, m[1]);
  check((await view(p)).zoom > 1.9, `手描き中も紙面を拡大できる（${tool}）`);
  await on('pointerup', 2, m[0] + 60, m[1]);
  await on('pointermove', 1, m[0] - 80, m[1]); await on('pointerup', 1, m[0] - 80, m[1]);
  const o = await ops();
  check(o.n === 1 && !o.drawing && !o.cur, `2本指のあいだに線や塗りが増えない。前に描いたものは残る（${tool}）`, JSON.stringify(o));
  await p.evaluate(() => { delete document.getElementById('paint-panel-canvas').setPointerCapture; PAINT_UI.tool = 'pen'; endPagePaint(); });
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
  const b = await toClient(touch.page, c[0] - 40, c[1]);
  await pt(touch.page, 'pointermove', 1, b[0], b[1]);
  await pt(touch.page, 'pointermove', 2, a2[0], a2[1]);
  check((await view(touch.page)).zoom > 1, '3本目があっても拡大できる', JSON.stringify(await view(touch.page)));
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
  check(await gesturing(touch.page), '前提：2本指の操作中');
  const s = JSON.stringify(await view(touch.page));
  await pt(touch.page, 'pointercancel', 2, g[0], g[1]);
  check(!(await gesturing(touch.page)), 'pointercancel で2本指の操作が終わる');
  check(await touch.page.evaluate(() => drag) === null, 'pointercancel でドラッグも戻る');
  const h = await toClient(touch.page, c[0] + 60, c[1]);
  await pt(touch.page, 'pointermove', 1, h[0], h[1]);
  check(JSON.stringify(await view(touch.page)) === s, 'キャンセル後の移動では変わらない');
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
