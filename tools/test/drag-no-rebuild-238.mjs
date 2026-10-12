/** #238 ドラッグの間に、レイヤー一覧（#layers）とコマの脇のチップ（#layer-chips）を作り直さない。
 * A. 画像のドラッグ（マウスで40回動かす）の間、一覧とチップの HTML を作り直さない（描き直しは毎回起きている）
 * B. 吹き出しの大きさ変え（角をつまんで40回動かす）の間も、一覧を作り直さない。
 *    大きさの欄（幅・高さ・文字の大きさ）は動かすたびに合い、離したら残りの欄も合う
 * C. ドラッグのあと、一覧とチップの中身・位置が正しい。層を選び直す・表示を切り替える・不透明度を変えると両方に出る
 * D. 一覧の不透明度を動かしたあと元に戻すと、欄も元の値に戻る（作り直さない間に古い値を残さない）
 * E. 紙面を拡大する・動かす・窓の大きさを変えると、チップが付いてくる
 * F. 英語の画面：翻訳で文字が変わってチップの大きさが変わっても、位置の計算に使う大きさを測り直す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/drag-no-rebuild-238.mjs
 *        （KOMA_STUDIO で別の studio.html を指せる。直す前の版では A・B が落ちる）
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

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  // 1コマ目に 画像・網・吹き出し を重ねる（写真ほどの大きさの画像で、ドラッグで動かせるもの）
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 600;
    const g = c.getContext('2d'); g.fillStyle = '#c66'; g.fillRect(0, 0, 600, 600); g.fillStyle = '#36c'; g.fillRect(100, 100, 200, 200);
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    const id = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: id, imageDataUrl: c.toDataURL('image/jpeg', .8) });
    await KomaAPI.call('setPanel', { panelId: id, bg: 'dotM' });
    await KomaAPI.call('balloon', { action: 'add', panelId: id, type: 'bubble', text: 'せりふです' });
    state.sel = null; syncInspector(); render();
  });
  await nextFrames(page);

  // 原稿の座標 → 画面の座標。アプリの pageToScreen を使わず、canvas の矩形から求める（回転していない前提）
  const toScreen = (x, y) => page.evaluate(([x, y]) => {
    const r = canvas.getBoundingClientRect();
    return [r.left + x * r.width / PW(), r.top + y * r.height / PH()];
  }, [x, y]);
  // 一覧とチップの HTML の作り直し（子の出し入れ・文字の書き換え）と、描き直しの回数を数え始める
  const startCount = () => page.evaluate(() => {
    const n = { layers: 0, chips: 0, renders: 0 };
    const mo = new MutationObserver(recs => recs.forEach(r => {
      const where = r.target.closest ? r.target : r.target.parentElement;
      if (where && where.closest('#layers')) n.layers++;
      if (where && where.closest('#layer-chips')) n.chips++;
    }));
    const opts = { childList: true, subtree: true, characterData: true };
    mo.observe(document.getElementById('layers'), opts);
    mo.observe(document.getElementById('layer-chips'), opts);
    const orig = window.render;
    window.render = function () { n.renders++; return orig.apply(this, arguments); };
    window.__count238 = { n, mo, orig };
  });
  const stopCount = () => page.evaluate(() => {
    const { n, mo, orig } = window.__count238;
    mo.takeRecords().forEach(r => {
      const where = r.target.closest ? r.target : r.target.parentElement;
      if (where && where.closest('#layers')) n.layers++;
      if (where && where.closest('#layer-chips')) n.chips++;
    });
    mo.disconnect(); window.render = orig; delete window.__count238;
    return n;
  });
  // 一覧の行とチップの並び・選択・表示を、作品の状態と比べられる形で取り出す
  const listsOf = () => page.evaluate(() => {
    const p = state.panels[0];
    const rows = [...document.querySelectorAll('#layers .lay[data-layer]')].map(r => ({
      id: r.dataset.layer, on: r.classList.contains('on'),
      vis: (r.querySelector('.laybtn[data-act="vis"]') || {}).textContent,
      op: (r.querySelector('.layop') || {}).value, num: (r.querySelector('.layninp') || {}).value,
      sub: (r.querySelector('.laysub') || {}).textContent }));
    const chips = [...document.querySelectorAll('#layer-chips .lchip')].map(c => ({
      id: c.dataset.layer, on: c.classList.contains('on'), dim: c.classList.contains('hidden-layer'),
      vis: c.querySelector('.lc-vis').textContent }));
    return { rows, chips, model: p.layers.map(L => ({ id: L.id, visible: L.visible !== false, opacity: L.opacity == null ? 100 : L.opacity })).reverse(),
      selLayer: state.selLayer, chipsHidden: document.getElementById('layer-chips').hidden };
  });
  // チップがコマの外接矩形の右上（右に余地が無ければ左上）に付いているか。canvas の矩形から独立に求めて比べる
  const chipPlace = (pi = 0) => page.evaluate(pi => {
    const p = state.panels[pi];
    const b = bbox(toPage(p.poly, p.bleed, pageBox()));
    const cr = canvas.getBoundingClientRect(), sw = canvas.parentElement.getBoundingClientRect();
    const k = cr.width / PW();
    const right = cr.left + (b.x + b.w) * k, left = cr.left + b.x * k, top = cr.top + b.y * k;
    const box = document.getElementById('layer-chips').getBoundingClientRect();
    const onRight = Math.abs(box.left - (right + 8)) <= 1.5;
    const onLeft = Math.abs(box.right - (left - 8)) <= 1.5 || Math.abs(box.left - (sw.left + 4)) <= 1.5;
    const wantTop = Math.max(sw.top + 4, Math.min(top, sw.bottom - box.height - 4));
    return { ok: (onRight || onLeft) && Math.abs(box.top - wantTop) <= 1.5,
      box: [Math.round(box.left), Math.round(box.top)], panel: [Math.round(left), Math.round(right), Math.round(top)] };
  }, pi);

  console.log('--- A. 画像のドラッグの間は、一覧とチップを作り直さない ---');
  {
    const cr = await page.evaluate(() => { const r = canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const p0 = await page.evaluate(() => { const b = bbox(toPage(state.panels[0].poly, state.panels[0].bleed, pageBox())); return { x: b.x + b.w * .25, y: b.y + b.h * .8 }; });   // 吹き出しに当たらない所
    const [sx, sy] = await toScreen(p0.x, p0.y);
    await page.mouse.click(sx, sy);   // コマを選ぶ（チップが出る）
    await nextFrames(page);
    const before = await page.evaluate(() => { const L = panelTopImage(state.panels[0]); return { sel: state.sel && state.sel.kind, sx: L.sx || 0, sy: L.sy || 0 }; });
    check(before.sel === 'panel', 'コマを押すとコマが選ばれる', JSON.stringify(before));
    await startCount();
    await page.mouse.move(sx, sy); await page.mouse.down();
    for (let i = 1; i <= 40; i++) await page.mouse.move(sx + i * 2, sy + i);
    await page.mouse.up();
    const n = await stopCount();
    const after = await page.evaluate(() => { const L = panelTopImage(state.panels[0]); return { sx: L.sx || 0, sy: L.sy || 0 }; });
    check(after.sx !== before.sx && after.sy !== before.sy, '画像が動いた（ドラッグが画像の移動になった）', JSON.stringify({ before, after, canvas: cr }));
    check(n.renders >= 35, '描き直しは動かすたびに起きている（動き始めの数回は判定の遊び）', JSON.stringify(n));
    check(n.layers === 0, 'レイヤー一覧の HTML を作り直さない', JSON.stringify(n));
    check(n.chips === 0, 'チップの HTML を作り直さない', JSON.stringify(n));
    const s = await listsOf();
    check(!s.chipsHidden && s.chips.length === s.model.length && s.rows.length === s.model.length, 'ドラッグのあとも一覧とチップは層の数だけある', JSON.stringify({ rows: s.rows.length, chips: s.chips.length, model: s.model.length }));
    const pl = await chipPlace();
    check(pl.ok, 'ドラッグのあとも、チップはコマの脇にある', JSON.stringify(pl));
  }

  console.log('--- B. 吹き出しの大きさ変えの間も、一覧を作り直さない ---');
  {
    const o0 = await page.evaluate(() => {
      const i = state.objects.findIndex(o => o.type === 'bubble');
      state.sel = { kind: 'obj', i }; syncInspector(); render();
      const o = state.objects[i];
      return { i, x: o.x, y: o.y, w: o.w, h: o.h, size: o.size };
    });
    await nextFrames(page);
    const [hx, hy] = await toScreen(o0.x + o0.w, o0.y + o0.h);
    await startCount();
    await page.mouse.move(hx - 2, hy - 2); await page.mouse.down();
    for (let i = 1; i <= 40; i++) await page.mouse.move(hx - 2 + i * 2, hy - 2 + i);
    // 離す前：大きさの欄が、いまの大きさを示している（動かすたびに合っている）
    const mid = await page.evaluate(i => {
      const o = state.objects[i], num = id => { const el = document.getElementById(id); const n = el.parentElement.querySelector('.ninp'); return n ? n.value : null; };
      return { w: Math.round(o.w), h: Math.round(o.h), size: o.size,
        ow: document.getElementById('o-w').value, oh: document.getElementById('o-h').value,
        osize: Math.round(sliderValue(document.getElementById('o-size'))),
        nw: num('o-w'), nh: num('o-h'), nsize: num('o-size') };
    }, o0.i);
    await page.mouse.up();
    const n = await stopCount();
    check(mid.w !== Math.round(o0.w) && mid.size !== o0.size, '吹き出しの大きさが変わった（角のつまみをつかめた）', JSON.stringify({ o0, mid }));
    check(n.renders >= 35, '描き直しは動かすたびに起きている（動き始めの数回は判定の遊び）', JSON.stringify(n));
    check(n.layers === 0, 'レイヤー一覧の HTML を作り直さない', JSON.stringify(n));
    check(mid.ow === String(mid.w) && mid.oh === String(mid.h) && mid.osize === mid.size,
      '動かしている間も、幅・高さ・文字の大きさのスライダーがいまの値を示す', JSON.stringify(mid));
    check(mid.nw === String(mid.w) && mid.nh === String(mid.h) && mid.nsize === String(mid.size),
      '動かしている間も、数値の欄がいまの値を示す', JSON.stringify(mid));
    const fin = await page.evaluate(i => ({ sel: state.sel && state.sel.kind, i: state.sel && state.sel.i,
      info: document.getElementById('sel-info').textContent, ins: document.getElementById('ins-obj').style.display }), o0.i);
    check(fin.sel === 'obj' && fin.i === o0.i && fin.ins === 'block', '離したあとも吹き出しが選ばれ、文字のパレットが出ている', JSON.stringify(fin));
    await page.evaluate(() => KomaAPI.call('undo'));
  }

  console.log('--- C. ドラッグのあと、選び直し・表示の切り替え・不透明度が一覧とチップに出る ---');
  {
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
    let s = await listsOf();
    check(JSON.stringify(s.rows.map(r => r.id)) === JSON.stringify(s.model.map(m => m.id)), '一覧の並びが層の並びと同じ（手前が上）', JSON.stringify({ rows: s.rows.map(r => r.id), model: s.model.map(m => m.id) }));
    check(JSON.stringify(s.chips.map(r => r.id)) === JSON.stringify(s.model.map(m => m.id)), 'チップの並びが層の並びと同じ（手前が上）', JSON.stringify(s.chips.map(r => r.id)));
    // 一覧の行を押して、別の層（網）を選ぶ
    const tone = await page.evaluate(() => state.panels[0].layers.find(L => L.kind === 'tone').id);
    await page.click(`#layers .lay[data-layer="${tone}"] em`);
    s = await listsOf();
    check(s.selLayer === tone && s.rows.filter(r => r.on).map(r => r.id).join() === tone, '一覧の行を押すと、その行だけが選ばれた形になる', JSON.stringify({ sel: s.selLayer, on: s.rows.filter(r => r.on).map(r => r.id) }));
    check(s.chips.filter(r => r.on).map(r => r.id).join() === tone, '選び直した層がチップにも出る', JSON.stringify(s.chips.filter(r => r.on).map(r => r.id)));
    // チップで画像の層を選び直す
    const img = await page.evaluate(() => panelTopImage(state.panels[0]).id);
    await page.click(`#layer-chips .lchip[data-layer="${img}"] .lc-pick`);
    s = await listsOf();
    check(s.selLayer === img && s.rows.find(r => r.id === img).on && s.chips.find(r => r.id === img).on, 'チップで選び直すと、一覧とチップの両方に出る', JSON.stringify({ sel: s.selLayer }));
    // 一覧の表示ボタンで網を隠す
    await page.click(`#layers .lay[data-layer="${tone}"] .laybtn[data-act="vis"]`);
    s = await listsOf();
    const tr = s.rows.find(r => r.id === tone), tc = s.chips.find(r => r.id === tone);
    check(s.model.find(m => m.id === tone).visible === false && tr.vis === '☐' && tc.dim && tc.vis === '☐', '一覧で隠すと、一覧とチップの両方が「隠れている」になる', JSON.stringify({ tr, tc }));
    // チップの表示ボタンで戻す（操作層を通る）
    await page.click(`#layer-chips .lchip[data-layer="${tone}"] .lc-vis`);
    await page.waitForFunction(t => state.panels[0].layers.find(L => L.id === t).visible !== false, tone);
    s = await listsOf();
    check(s.rows.find(r => r.id === tone).vis === '👁' && !s.chips.find(r => r.id === tone).dim, 'チップで戻すと、一覧とチップの両方が「見えている」になる', JSON.stringify({ r: s.rows.find(r => r.id === tone), c: s.chips.find(r => r.id === tone) }));
    // 操作層で不透明度を変える：選んでいる層は欄に、選んでいない層は補足に出る
    await page.evaluate(async ([img, tone]) => {
      const pid = state.panels[0].id;
      await KomaAPI.call('setPanel', { panelId: pid, layerAction: 'update', layerId: img, layer: { opacity: 40 } });
      await KomaAPI.call('setPanel', { panelId: pid, layerAction: 'update', layerId: tone, layer: { opacity: 70 } });
    }, [img, tone]);
    s = await listsOf();
    const ir = s.rows.find(r => r.id === img), tr2 = s.rows.find(r => r.id === tone);
    check(ir.op === '40' && ir.num === '40', '不透明度を変えると、選んでいる層の欄に出る', JSON.stringify(ir));
    check(/70%/.test(tr2.sub || ''), '不透明度を変えると、選んでいない層の補足に出る', JSON.stringify(tr2));
    const pl = await chipPlace();
    check(pl.ok, '操作のあとも、チップはコマの脇にある', JSON.stringify(pl));
  }

  console.log('--- D. 一覧の不透明度を動かしたあと、前の値へ戻すと、欄も戻る ---');
  {
    // 一覧は「前に作った HTML と同じなら作り直さない」。スライダーを動かした欄は、その HTML と食い違う。
    // 操作層で前の値（一覧を作ったときの値）へ戻したとき、欄に動かした値が残らないこと
    const img = await page.evaluate(() => panelTopImage(state.panels[0]).id);
    const r = await page.evaluate(async img => {
      const row = () => document.querySelector(`#layers .lay[data-layer="${img}"]`);
      const before = row().querySelector('.layop').value;
      const sl = row().querySelector('.layop');
      sl.value = '15'; sl.dispatchEvent(new Event('input', { bubbles: true })); sl.dispatchEvent(new Event('change', { bubbles: true }));
      const moved = { model: state.panels[0].layers.find(L => L.id === img).opacity, ui: row().querySelector('.layop').value };
      await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'update', layerId: img, layer: { opacity: +before } });
      const L = state.panels[0].layers.find(L => L.id === img);
      return { before, moved, sel: state.sel && state.sel.kind, model: L.opacity == null ? 100 : L.opacity,
        ui: row().querySelector('.layop').value, num: row().querySelector('.layninp').value };
    }, img);
    check(r.moved.model === 15 && r.moved.ui === '15', 'スライダーを動かすと不透明度が変わる', JSON.stringify(r));
    check(r.sel === 'panel' && String(r.model) === r.before && r.ui === r.before && r.num === r.before, '前の値へ戻すと、スライダーと数値の欄も前の値になる', JSON.stringify(r));
  }

  console.log('--- E. 紙面を拡大する・動かす・窓の大きさを変えると、チップが付いてくる ---');
  {
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
    let a = await chipPlace();
    check(a.ok, '始め：チップはコマの脇にある', JSON.stringify(a));
    await page.evaluate(() => setZoom(1.4));
    a = await chipPlace();
    check(a.ok, '拡大したあとも、チップはコマの脇にある', JSON.stringify(a));
    await page.evaluate(() => { VIEW.px += 60; VIEW.py += 40; fitStage(); });
    a = await chipPlace();
    check(a.ok, '紙面を動かしたあとも、チップはコマの脇にある', JSON.stringify(a));
    await page.evaluate(() => resetView());
    await page.setViewportSize({ width: 1300, height: 820 });
    await page.waitForFunction(() => window.innerWidth === 1300);
    await nextFrames(page);
    a = await chipPlace();
    check(a.ok, '窓の大きさを変えたあとも、チップはコマの脇にある', JSON.stringify(a));
    // 窓を変えたあとのドラッグでも、作り直さない・付いてくる
    const p0 = await page.evaluate(() => { const b = bbox(toPage(state.panels[0].poly, state.panels[0].bleed, pageBox())); return { x: b.x + b.w * .25, y: b.y + b.h * .8 }; });   // 吹き出しに当たらない所
    const [sx, sy] = await toScreen(p0.x, p0.y);
    await startCount();
    await page.mouse.move(sx, sy); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(sx - i * 2, sy - i);
    await page.mouse.up();
    const n = await stopCount();
    check(n.layers === 0 && n.chips === 0 && n.renders >= 8, '窓を変えたあとのドラッグでも作り直さない', JSON.stringify(n));
    a = await chipPlace();
    check(a.ok, '窓を変えたあとのドラッグのあとも、チップはコマの脇にある', JSON.stringify(a));
  }

  console.log('--- F. 英語の画面：翻訳で大きさが変わったチップを測り直す ---');
  {
    // 2コマ目は画像の層だけ。チップの幅は名前（「画像」→「Image」）で決まるので、翻訳で幅が変わる
    const w0 = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
      await KomaAPI.call('setPanel', { panelId: state.panels[1].id, imageDataUrl: c.toDataURL('image/png') });
      state.sel = { kind: 'panel', i: 1 }; state.selLayer = null; syncInspector(); render();
      return document.getElementById('layer-chips').offsetWidth;
    });
    await page.evaluate(() => { setLang('en'); state.sel = { kind: 'panel', i: 1 }; syncInspector(); render(); });
    await page.waitForFunction(() => [...document.querySelectorAll('#layer-chips .lc-nm')].some(e => e.textContent === 'Image'));
    await nextFrames(page, 3);
    const r = await page.evaluate(() => {
      const box = document.getElementById('layer-chips');
      return { known: typeof CHIPS === 'undefined' ? null : [CHIPS.w, CHIPS.h], real: [box.offsetWidth, box.offsetHeight] };
    });
    check(r.real[0] !== w0, '翻訳でチップの幅が変わる（この節の前提）', JSON.stringify({ ja: w0, en: r.real[0] }));
    check(r.known === null || (r.known[0] === r.real[0] && r.known[1] === r.real[1]), '位置の計算に使うチップの大きさが、翻訳後の大きさと同じ', JSON.stringify(r));
    const a = await chipPlace(1);
    check(a.ok, '英語の画面でも、チップはコマの脇にある', JSON.stringify(a));
    await page.evaluate(() => setLang('ja'));
  }

  check(errs.length === 0, 'ページの例外・警告が0件', JSON.stringify(errs.slice(0, 5)));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて成功');
process.exit(failures ? 1 : 0);
