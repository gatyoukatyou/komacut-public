/** いま触っているものを1か所で見せる（#158 の 1）の試験。
 * A. 現在地の段：何も選ばない／コマ（空・名前付き・画像・人形・トーン）／吹き出し（コマの層・ページ直置き）／2ページ目／枠の形。
 *    いま触っている段だけが aria-current。上の段は押せるボタンで、案内に段の名前が入る。丸は対象の色
 * B. 上の段を押すと、その段を選び直す（ページ＝選択を外す／コマ＝そのコマを選ぶ）。枠の形の間は確定して抜ける。作品は変えない。Enter でも押せる
 * C. 紙面の選択枠は対象の色（コマ＝青・吹き出し＝橙・人形＝紫。ピンクは使わない）。色は CSS の対象の色（昼）と同じ。書き出しには出ない
 * D. パレットの見出しの左端の線・レイヤー一覧とコマ脇のチップの選択中の枠も、対象の色
 * E. 枠の形：押す前から黄の丸。モードの間は、ボタン・紙面の縁・状態バーが黄色。抜けると戻る
 * F. メニューバー：1280〜1920px・手動／AI・選択の有無で1行のまま。現在地が左右の操作に重ならない。1440px 以上は現在地を縮めない。
 *    選んだあと画面が落ち着いてから測る（#260：選んだ直後に測ると、まれに詰めた状態を拾った。直後と違えば NOTE で出す）
 *    1280px では上の段を丸だけにし、いま触っている段は見える。文書情報は作品の題だけ
 * G. 英語の画面
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/where-158.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

// 画面の中で使う道具（ページに入れる）
const HELPERS = () => {
  window.__crumbs = () => [...document.querySelectorAll('#where-list .crumb')].map(c => ({
    text: c.textContent, tg: c.dataset.tg, cur: c.getAttribute('aria-current'), tag: c.tagName, title: c.title || '',
    dot: getComputedStyle(c, '::before').backgroundColor }));
  window.__tok = name => { const el = document.createElement('i'); el.style.color = `var(${name})`; document.body.appendChild(el); const c = getComputedStyle(el).color; el.remove(); return c; };
  window.__count = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    renderTo(canvas.getContext('2d'), true, displayPaper());
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) <= 14 && Math.abs(d[i + 1] - g) <= 14 && Math.abs(d[i + 2] - b) <= 14) n++;
    render();
    return n;
  };
  window.__sel = (s, layer) => { state.sel = s; state.selLayer = layer || null; syncInspector({ keepLayerSelection: !!layer }); render(); };
};
const TG_TOKEN = { page: '--tgPage', panel: '--tgPanel', image: '--tgImage', text: '--tgText', figure: '--tgFigure', frame: '--tgFrame' };

async function openPage(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP', ...ctxOpts });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(HELPERS);
  return { ctx, page, errs };
}

try {
  const { ctx, page, errs } = await openPage();
  // 1コマ目に画像、2コマ目に名前と人形、3コマ目にトーン
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d');
    x.fillStyle = '#7a8a99'; x.fillRect(0, 0, 300, 200);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
    await KomaAPI.call('setPanel', { panelId: st.panels[1].id, name: 'オチ', layerAction: 'add', layer: { kind: 'figure' } });
    await KomaAPI.call('setPanel', { panelId: st.panels[2].id, layerAction: 'add', layer: { kind: 'tone', tone: 'dotM' } });
    await new Promise(r => setTimeout(r, 200));
  });

  console.log('--- A. 現在地の段 ---');
  const a = await page.evaluate(() => {
    const out = {};
    __sel(null); out.none = __crumbs(); out.segHidden = document.getElementById('edit-seg').hidden;
    __sel({ kind: 'panel', i: 3 }); out.empty = __crumbs();
    __sel({ kind: 'panel', i: 0 }); out.image = __crumbs(); out.segShown = !document.getElementById('edit-seg').hidden;
    const fig = state.panels[1].layers.find(L => L.kind === 'figure');
    __sel({ kind: 'panel', i: 1 }, fig.id); out.figure = __crumbs();
    const tone = state.panels[2].layers.find(L => L.kind === 'tone');
    __sel({ kind: 'panel', i: 2 }, tone.id); out.tone = __crumbs();
    __sel({ kind: 'panel', i: 1 }); const ob = addObject('bubble'); out.objLayer = __crumbs();
    // コマの層になっている吹き出しは、中心がコマの外にはみ出しても、そのコマの吹き出し
    const keep = [ob.x, ob.y]; let yy = PH() - 2; while (yy > 0 && hitPanel([PW() / 2, yy]) >= 0) yy -= 2;
    ob.x = PW() / 2 - ob.w / 2; ob.y = yy - ob.h / 2; whereKey = ''; syncInspector(); render();
    out.objOwned = __crumbs(); out.ownedHit = hitPanel([ob.x + ob.w / 2, ob.y + ob.h / 2]);
    [ob.x, ob.y] = keep; syncInspector(); render();
    // ページ直置きの吹き出しを、どのコマにも入らない下の余白へ動かす
    __sel(null); const o = addObject('text', { noPanelLayer: true });
    let y = PH() - 2; while (y > 0 && hitPanel([PW() / 2, y]) >= 0) y -= 2;
    o.x = PW() / 2 - o.w / 2; o.y = y - o.h / 2; syncInspector(); render();
    out.objLoose = __crumbs(); out.looseHit = hitPanel([o.x + o.w / 2, o.y + o.h / 2]);
    // ドラッグで3コマ目へ動かす（ドラッグの間は描き直しだけが呼ばれる）
    const b3 = bbox(panelShape(2)); o.x = b3.x + b3.w / 2 - o.w / 2; o.y = b3.y + b3.h / 2 - o.h / 2; render();
    out.objMoved = __crumbs();
    return out;
  });
  const shape = cs => cs.map(c => `${c.text}:${c.tg}${c.cur ? '*' : ''}`).join(' › ');
  check(shape(a.none) === 'ページ 1:page*' && a.segHidden, '何も選ばない：ページだけ（切り替えは出さない）', shape(a.none));
  check(shape(a.empty) === 'ページ 1:page › コマ 4:panel*' && shape(a.image) === 'ページ 1:page › コマ 1:panel › 画像:image*' && a.segShown,
    'コマ：空のコマはコマまで、画像があれば「画像」まで', `${shape(a.empty)} / ${shape(a.image)}`);
  check(shape(a.figure) === 'ページ 1:page › コマ 2（オチ）:panel › 人形:figure*', '名前付きのコマは「コマ 2（オチ）」。人形を選べば「人形」（紫）', shape(a.figure));
  check(shape(a.tone) === 'ページ 1:page › コマ 3:panel › トーン:panel*', 'トーンはコマの色（青）', shape(a.tone));
  check(shape(a.objLayer) === 'ページ 1:page › コマ 2（オチ）:panel › 吹き出し:text*', '吹き出し：属するコマの下に出す（橙）', shape(a.objLayer));
  check(a.ownedHit < 0 && shape(a.objOwned) === 'ページ 1:page › コマ 2（オチ）:panel › 吹き出し:text*', 'コマの層の吹き出しは、中心がコマの外でもそのコマの下に出す', shape(a.objOwned));
  check(a.looseHit < 0 && shape(a.objLoose) === 'ページ 1:page › テキスト:text*', 'どのコマにも入らない文字は、コマの段を出さない', shape(a.objLoose));
  check(shape(a.objMoved) === 'ページ 1:page › コマ 3:panel › テキスト:text*', '文字をドラッグで別のコマへ動かすと、現在地もそのコマに変わる', shape(a.objMoved));
  const all = [a.none, a.empty, a.image, a.figure, a.tone, a.objLayer, a.objLoose];
  check(all.every(cs => cs.filter(c => c.cur).length === 1 && cs[cs.length - 1].cur === 'location' && cs[cs.length - 1].tag === 'SPAN'),
    'いま触っている段は最後の1つだけ（aria-current="location"・押すものではない）');
  check(all.every(cs => cs.slice(0, -1).every(c => c.tag === 'BUTTON' && c.title.startsWith(c.text + '：'))),
    '上の段は押せるボタン。案内に段の名前が入る（丸だけになってもわかる）', JSON.stringify(a.figure.map(c => c.title)));
  const dots = await page.evaluate(TG => Object.fromEntries(Object.entries(TG).map(([k, v]) => [k, __tok(v)])), TG_TOKEN);
  check(all.flat().every(c => c.dot === dots[c.tg]), '段の丸は対象の色（ページ灰・コマ青・画像緑・文字橙・人形紫）', JSON.stringify(dots));
  const a2 = await page.evaluate(async () => {
    await KomaAPI.call('pages', { action: 'add' }); __sel(null); const p2 = __crumbs();
    await KomaAPI.call('pages', { action: 'goto', index: 1 });   // 1から数える
    __sel({ kind: 'panel', i: 0 }); enterFrameEdit(0); render(); const fr = __crumbs();
    confirmFrameEdit(true); __sel(null);
    return { p2, fr };
  });
  check(shape(a2.p2) === 'ページ 2:page*', '2ページ目では「ページ 2」', shape(a2.p2));
  check(shape(a2.fr) === 'ページ 1:page › コマ 1:panel › 枠の形:frame*', '枠の形の間は「枠の形」（黄）', shape(a2.fr));
  await page.evaluate(() => __sel({ kind: 'panel', i: 3 }));
  await page.fill('#panel-name', '導入'); await page.press('#panel-name', 'Enter'); await nextFrames(page);
  const renamed = await page.evaluate(() => __crumbs().map(c => c.text));
  check(renamed[1] === 'コマ 4（導入）', 'コマの名前を打ち替えると、現在地もすぐ変わる', JSON.stringify(renamed));
  await page.evaluate(async () => { await doUndo(); });

  console.log('--- B. 上の段を押す ---');
  const clickCrumb = async i => { await page.locator('#where-list .crumb').nth(i).click(); await nextFrames(page); };
  await page.evaluate(() => { const i = state.objects.findIndex(o => o.type === 'bubble'); __sel({ kind: 'obj', i }); });
  await clickCrumb(1);
  const b1 = await page.evaluate(() => ({ sel: state.sel, crumbs: __crumbs().map(c => c.text) }));
  check(b1.sel && b1.sel.kind === 'panel' && b1.sel.i === 1, '吹き出しから「コマ 2（オチ）」を押すと、そのコマを選ぶ', JSON.stringify(b1));
  // 1コマ目に人形を足して選ぶ。コマを押すと、紙面でコマを押したのと同じ（いちばん上の画像）になる
  await page.evaluate(async () => {
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layerAction: 'add', layer: { kind: 'figure' } });
    const fig = state.panels[0].layers.find(L => L.kind === 'figure');
    __sel({ kind: 'panel', i: 0 }, fig.id);
  });
  const bArt = await page.evaluate(() => ({ art: JSON.stringify(snapshot()), undo: undoStack.length }));
  await clickCrumb(1);
  const b2 = await page.evaluate(() => { const L = state.panels[0].layers.find(x => x.id === state.selLayer); return { sel: state.sel, kind: L && L.kind, crumbs: __crumbs().map(c => c.text) }; });
  check(b2.sel.kind === 'panel' && b2.sel.i === 0 && b2.kind === 'image', '人形から「コマ 1」を押すと、紙面でコマを押したのと同じ（いちばん上の画像）', JSON.stringify(b2));
  await clickCrumb(0);
  check(await page.evaluate(() => state.sel === null), '「ページ 1」を押すと選択を外す（ページ全体へ）');
  await page.evaluate(() => { __sel({ kind: 'panel', i: 2 }); enterFrameEdit(2); render(); });
  await clickCrumb(1);
  const b3 = await page.evaluate(() => ({ active: FRAME.active, sel: state.sel, frameEdit: document.body.classList.contains('frame-edit') }));
  check(!b3.active && !b3.frameEdit && b3.sel && b3.sel.kind === 'panel' && b3.sel.i === 2, '枠の形の間に「コマ 3」を押すと、確定して抜け、そのコマを選ぶ', JSON.stringify(b3));
  await page.evaluate(() => { enterFrameEdit(2); render(); });
  await clickCrumb(0);
  const b4 = await page.evaluate(() => ({ active: FRAME.active, sel: state.sel }));
  check(!b4.active && b4.sel === null, '枠の形の間に「ページ 1」を押すと、確定して抜け、選択を外す', JSON.stringify(b4));
  await page.evaluate(() => __sel({ kind: 'panel', i: 1 }));
  await page.locator('#where-list button.crumb').first().focus();
  await page.keyboard.press('Enter'); await nextFrames(page);
  check(await page.evaluate(() => state.sel === null), 'キーボード（Enter）でも上の段を押せる');
  const bEnd = await page.evaluate(() => ({ art: JSON.stringify(snapshot()), undo: undoStack.length }));
  check(bEnd.art === bArt.art && bEnd.undo === bArt.undo, '上の段を押しても作品は変わらず、元に戻すにも積まない', `${bArt.undo}→${bEnd.undo}`);

  console.log('--- C. 紙面の選択枠 ---');
  const c = await page.evaluate(() => {
    const out = { ui: { ...CANVAS_UI } };
    const root = getComputedStyle(document.documentElement);   // :root は昼の値（夜は body で上書き）
    out.light = { panel: root.getPropertyValue('--tgPanel').trim(), text: root.getPropertyValue('--tgText').trim(), figure: root.getPropertyValue('--tgFigure').trim() };
    __sel({ kind: 'panel', i: 3 });
    out.panel = { blue: __count(CANVAS_UI.selPanel), pink: __count('#ec4899') };
    const i = state.objects.findIndex(o => o.type === 'bubble'); __sel({ kind: 'obj', i });
    out.obj = { orange: __count(CANVAS_UI.selText), pink: __count('#ec4899'), blue: __count(CANVAS_UI.selPanel) };
    const fig = state.panels[1].layers.find(L => L.kind === 'figure'); __sel({ kind: 'panel', i: 1 }, fig.id);
    out.fig = { purple: __count(CANVAS_UI.selFigure), pink: __count('#ec4899') };
    __sel(null); out.none = { blue: __count(CANVAS_UI.selPanel), orange: __count(CANVAS_UI.selText), purple: __count(CANVAS_UI.selFigure) };
    return out;
  });
  check(c.ui.selPanel === c.light.panel && c.ui.selText === c.light.text && c.ui.selFigure === c.light.figure,
    '紙面の選択枠の色は、CSS の対象の色（昼）と同じ', JSON.stringify({ ui: [c.ui.selPanel, c.ui.selText, c.ui.selFigure], css: c.light }));
  check(c.panel.blue > 0 && c.panel.pink === 0, 'コマを選ぶと青の枠（ピンクは出ない）', JSON.stringify(c.panel));
  check(c.obj.orange > 0 && c.obj.pink === 0 && c.obj.blue === 0, '吹き出しを選ぶと橙の枠', JSON.stringify(c.obj));
  check(c.fig.purple > 0 && c.fig.pink === 0, '人形を選ぶと紫の枠', JSON.stringify(c.fig));
  check(c.none.blue === 0 && c.none.orange === 0 && c.none.purple === 0, '何も選ばないと枠は出ない', JSON.stringify(c.none));
  const cx = await page.evaluate(async () => {
    const i = state.objects.findIndex(o => o.type === 'bubble'); __sel({ kind: 'obj', i });
    const r = await KomaAPI.call('export', { what: 'png', inline: true });
    const im = new Image(); await new Promise(res => { im.onload = res; im.src = r.dataUrl; });
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const x = cv.getContext('2d'); x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, cv.width, cv.height).data; const [R, G, B] = [1, 3, 5].map(k => parseInt(CANVAS_UI.selText.slice(k, k + 2), 16));
    let n = 0; for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - R) <= 14 && Math.abs(d[k + 1] - G) <= 14 && Math.abs(d[k + 2] - B) <= 14) n++;
    return { ok: r.ok, n };
  });
  check(cx.ok && cx.n === 0, '選択中でも書き出しに選択枠は出ない', JSON.stringify(cx));

  console.log('--- D. パレットの見出しと層 ---');
  const d = await page.evaluate(async () => {
    const tg = id => document.getElementById(id).dataset.tg || '';
    const out = { map: Object.fromEntries(['pal-koma', 'pal-pageinfo', 'pal-pagelayers', 'pal-layer', 'pal-tone', 'pal-figure', 'pal-how', 'pal-shape', 'pal-fix', 'pal-hist', 'pal-tool', 'pal-stock'].map(id => [id, tg(id)])) };
    out.stripe = { layer: getComputedStyle(document.querySelector('#pal-layer .pal-head')).boxShadow, figure: getComputedStyle(document.querySelector('#pal-figure .pal-head')).boxShadow,
      tool: getComputedStyle(document.querySelector('#pal-tool .pal-head')).boxShadow };
    // #158 の 2 で「コマの調整」を分けた：画像（緑）と文字（橙）は、選んだものに関わらず決まった色
    __sel({ kind: 'panel', i: 0 }); out.adjPanel = [tg('pal-adjust'), tg('pal-text')];
    const i = state.objects.findIndex(o => o.type === 'bubble'); __sel({ kind: 'obj', i }); out.adjObj = [tg('pal-adjust'), tg('pal-text')];
    addObject('fx'); out.adjFx = [tg('pal-adjust'), tg('pal-text')]; await doUndo();
    const lay = () => { const r = document.querySelector('#layers .lay.on'); return r ? getComputedStyle(r).borderTopColor : ''; };
    const chip = () => { const r = document.querySelector('#layer-chips .lchip.on'); return r ? getComputedStyle(r).borderTopColor : ''; };
    __sel({ kind: 'panel', i: 0 }); out.imgLay = lay(); out.imgChip = chip();
    const fig = state.panels[1].layers.find(L => L.kind === 'figure'); __sel({ kind: 'panel', i: 1 }, fig.id); out.figLay = lay(); out.figChip = chip();
    out.tok = { page: __tok('--tgPage'), panel: __tok('--tgPanel'), image: __tok('--tgImage'), figure: __tok('--tgFigure'), frame: __tok('--tgFrame') };
    return out;
  });
  const want = { 'pal-koma': 'page', 'pal-pageinfo': 'page', 'pal-pagelayers': 'page', 'pal-layer': 'panel', 'pal-tone': 'panel', 'pal-figure': 'figure',
    'pal-how': 'frame', 'pal-shape': 'frame', 'pal-fix': 'frame', 'pal-hist': 'frame', 'pal-tool': '', 'pal-stock': '' };
  check(JSON.stringify(d.map) === JSON.stringify(want), 'パレットの対象：ページ（灰）・コマ（青）・人形（紫）・枠の形（黄）。足す・作るものと AI には付けない', JSON.stringify(d.map));
  check(d.stripe.layer.includes(d.tok.panel) && d.stripe.figure.includes(d.tok.figure) && d.stripe.tool === 'none', '見出しの左端に対象の色の線', JSON.stringify(d.stripe));
  check([d.adjPanel, d.adjObj, d.adjFx].every(x => x[0] === 'image' && x[1] === 'text'), '「画像」の見出しは緑、「文字」は橙（選んだものに関わらない）', JSON.stringify([d.adjPanel, d.adjObj, d.adjFx]));
  check(d.imgLay === d.tok.image && d.imgChip === d.tok.image && d.figLay === d.tok.figure && d.figChip === d.tok.figure,
    'レイヤー一覧とコマ脇のチップの選択中の枠も対象の色（画像＝緑・人形＝紫）', JSON.stringify([d.imgLay, d.imgChip, d.figLay, d.figChip]));

  console.log('--- E. 枠の形 ---');
  const e = await page.evaluate(() => {
    const st = () => ({ btn: getComputedStyle(document.getElementById('edit-frame')).backgroundColor, dot: getComputedStyle(document.getElementById('edit-frame'), '::before').backgroundColor,
      bar: getComputedStyle(document.getElementById('statusbar')).backgroundColor, edge: getComputedStyle(document.querySelector('.stagewrap'), '::after').borderTopColor,
      edgeOn: getComputedStyle(document.querySelector('.stagewrap'), '::after').content !== 'none' });
    __sel({ kind: 'panel', i: 3 }); const before = st();
    return { before, frame: __tok('--tgFrame') };
  });
  await page.locator('#edit-frame').click(); await page.mouse.move(5, 500); await page.waitForTimeout(300);   // 色の切り替えのアニメーションを待つ
  const eOn = await page.evaluate(() => ({ btn: getComputedStyle(document.getElementById('edit-frame')).backgroundColor, bar: getComputedStyle(document.getElementById('statusbar')).backgroundColor,
    edge: getComputedStyle(document.querySelector('.stagewrap'), '::after').borderTopColor, edgeOn: getComputedStyle(document.querySelector('.stagewrap'), '::after').content !== 'none', active: FRAME.active }));
  await page.locator('#edit-content').click(); await page.mouse.move(5, 500); await page.waitForTimeout(300);
  const eOff = await page.evaluate(() => ({ bar: getComputedStyle(document.getElementById('statusbar')).backgroundColor, edgeOn: getComputedStyle(document.querySelector('.stagewrap'), '::after').content !== 'none', active: FRAME.active }));
  check(e.before.dot === e.frame && e.before.btn !== e.frame && e.before.bar !== e.frame && !e.before.edgeOn, '押す前：枠の形のボタンに黄の丸（ほかのボタンと見分ける）。状態バーと紙面の縁はふだんのまま', JSON.stringify(e.before));
  check(eOn.active && eOn.btn === e.frame && eOn.bar === e.frame && eOn.edgeOn && eOn.edge === e.frame, '枠の形の間：ボタン・状態バー・紙面の縁が黄色', JSON.stringify(eOn));
  check(!eOff.active && eOff.bar === e.before.bar && !eOff.edgeOn, '画像・文字に戻ると、ふだんの色に戻る', JSON.stringify(eOff));
  check(errs.length === 0, 'ページの例外・警告なし（A〜E）', errs.join(' / ').slice(0, 300));
  await ctx.close();

  console.log('--- F. メニューバー ---');
  const rows = [];
  for (const width of [1280, 1440, 1600, 1920]) {
    const { ctx: c2, page: p2, errs: e2 } = await openPage({ viewport: { width, height: 900 } });
    // #158：制作モードの切り替えはなくなった。ネーム列を閉じたとき・開いたときで測る
    for (const mode of ['closed', 'names']) {
      if (mode === 'names') await p2.click('#btn-names');
      for (const st of ['none', 'panel', 'obj']) {
        // 選んだ直後（同じ処理の中）の現在地の詰め方と、ヘッダの部品の幅を控える。測るのは画面が落ち着いたあと（#260）
        const just = await p2.evaluate(([st]) => {
          state.panels[1].name = 'オチ';
          if (st === 'none') __sel(null);
          if (st === 'panel') __sel({ kind: 'panel', i: 1 });
          if (st === 'obj') { __sel({ kind: 'panel', i: 1 }); addObject('bubble'); }
          return { tight: document.getElementById('where-list').classList.contains('tight'),
            kids: [...document.querySelector('header').children].filter(x => x.getClientRects().length).map(x => (x.id || x.className.split(' ')[0]) + ':' + Math.round(x.getBoundingClientRect().width)).join(' '),
            fonts: document.fonts.status };
        }, [st]);
        await nextFrames(p2, 2);
        const r = await p2.evaluate(() => {
          const h = document.querySelector('header'), et = document.getElementById('edit-target').getBoundingClientRect();
          const kids = [...h.children].filter(x => x.getClientRects().length && x.getBoundingClientRect().width > 0 && !x.classList.contains('spacer'));
          const i = kids.findIndex(x => x.id === 'edit-target');
          const prev = kids[i - 1].getBoundingClientRect(), next = kids[i + 1].getBoundingClientRect();
          const spans = [...document.querySelectorAll('#where-list .crumb>span')];
          const last = spans[spans.length - 1];
          return { h: Math.round(h.getBoundingClientRect().height), overlap: et.left < prev.right - 0.5 || et.right > next.left + 0.5,
            cut: spans.filter(x => x.getClientRects().length && x.scrollWidth > x.clientWidth + 1).length, tight: document.getElementById('where-list').classList.contains('tight'),
            lastW: Math.round(last.getBoundingClientRect().width), hiddenUpper: spans.slice(0, -1).every(x => !x.getClientRects().length), doc: document.getElementById('doc-info').textContent,
            kids: [...h.children].filter(x => x.getClientRects().length).map(x => (x.id || x.className.split(' ')[0]) + ':' + Math.round(x.getBoundingClientRect().width)).join(' ') };
        });
        // 選んだ直後と落ち着いたあとで詰め方が違ったら、そのときのヘッダを出す（原因の手がかり。#260 は単独では再現しない）
        if (just.tight !== r.tight) console.log(`NOTE ${width}px ${mode} ${st}：選んだ直後 tight=${just.tight}（${just.kids}・fonts=${just.fonts}）→ 落ち着いたあと tight=${r.tight}（${r.kids}）`);
        rows.push({ width, mode, st, ...r, justTight: just.tight });
      }
    }
    check(e2.length === 0, `${width}px：ページの例外・警告なし`, e2.join(' / ').slice(0, 300));
    await c2.close();
  }
  const bad = rows.filter(r => r.h > 44 || r.overlap);
  check(bad.length === 0, 'メニューバーは1行のまま（選んでも紙面が下にずれない）。現在地が左右の操作に重ならない', JSON.stringify(bad.slice(0, 3)));
  const wide = rows.filter(r => r.width >= 1440);
  // 画面が落ち着いたあとの表示で判定する（利用者が見る状態）。落ちたときはヘッダの部品の幅も出す
  check(wide.every(r => r.cut === 0 && !r.tight), '1440px 以上は現在地を縮めない', JSON.stringify(wide.filter(r => r.cut || r.tight).slice(0, 3)));
  const narrow = rows.filter(r => r.width === 1280 && r.st !== 'none');
  check(narrow.every(r => r.tight && r.hiddenUpper && r.lastW >= 32), '1280px では上の段を丸だけにし、いま触っている段は見える', JSON.stringify(narrow.map(r => [r.mode, r.st, r.tight, r.lastW])));
  for (const [width, height] of [[390, 844], [1024, 768]]) {
    const { ctx: c4, page: p4, errs: e4 } = await openPage({ viewport: { width, height }, hasTouch: true });
    // #194：390px の指の端末はスマホの画面になる。ここでは「PC の画面」のメニューバーを確かめる（スマホの画面は phone-194.mjs）
    if (width <= 760) await p4.evaluate(() => KomaAPI.call('project', { action: 'ui', layout: 'pc' }));
    const r = await p4.evaluate(() => {
      state.panels[1].name = 'オチ'; __sel({ kind: 'panel', i: 1 });
      const spans = [...document.querySelectorAll('#where-list .crumb>span')];
      return { cut: spans.filter(x => !x.getClientRects().length || x.scrollWidth > x.clientWidth + 1).map(x => x.textContent),
        tight: document.getElementById('where-list').classList.contains('tight'), over: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    });
    check(r.cut.length === 0 && !r.tight && !r.over, `${width}px（指）：メニューバーは複数行のまま、現在地は入る行へ送り、縮めない`, JSON.stringify(r));
    check(e4.length === 0, `${width}px：ページの例外・警告なし`, e4.join(' / ').slice(0, 300));
    await c4.close();
  }
  check(rows.every(r => r.doc === '無題'), '文書情報は作品の題だけ（今のページは現在地、ページ数と倍率は状態バー）', JSON.stringify([...new Set(rows.map(r => r.doc))]));

  console.log('--- G. 英語の画面 ---');
  const { ctx: c3, page: p3, errs: e3 } = await openPage();
  const g = await p3.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 30; c.height = 20; c.getContext('2d').fillRect(0, 0, 30, 20);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
    setLang('en');
    __sel({ kind: 'panel', i: 0 }); const img = __crumbs();
    __sel(null); addObject('narration', { noPanelLayer: true }); const nar = __crumbs();
    const out = { img: img.map(x => x.text), imgTitle: img[1].title, nar: nar.map(x => x.text), nav: document.getElementById('where').getAttribute('aria-label'),
      seg: document.getElementById('edit-seg').getAttribute('aria-label') };
    setLang('ja');
    out.ja = __crumbs().map(x => x.text);
    return out;
  });
  check(JSON.stringify(g.img) === JSON.stringify(['Page 1', 'Panel 1', 'Image']) && g.imgTitle === 'Panel 1：Select this panel', '英語：Page 1 › Panel 1 › Image。案内も英語', JSON.stringify([g.img, g.imgTitle]));
  check(g.nar[g.nar.length - 1] === 'Narration box' && g.nav === 'Location' && g.seg === 'Editing target', '英語：吹き出しの種類の名前・読み上げの名前も英語', JSON.stringify(g));
  check(g.ja[0] === 'ページ 1', '日本語に戻すと現在地も日本語', JSON.stringify(g.ja));
  check(e3.length === 0, 'ページの例外・警告なし（G）', e3.join(' / ').slice(0, 300));
  await c3.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
