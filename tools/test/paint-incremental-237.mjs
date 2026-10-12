/** #237 手描きのプレビューを、線の数に比例して重くしない。
 * 描き終えた線は1枚の下絵に覚えておき、ペンが動いている間は今の線だけを重ねる。確定の絵は今までどおり全部の op から作る。
 * A. core：描き終えた線を描いた画素に続きの線だけを足しても（first を渡す）、全部を一度に描いたのと同じ画素になる
 *    （ペン先・スプレー・透明度・塗りつぶし・消しを混ぜ、分け目をすべて試す）
 * B. 画面：60本描いたあとでも、1回のペンの移動で描く op の数が1本目と同じ（全画面・コマに描く・紙面に描く・消しゴム）
 * C. 画面：プレビューの画素が、下絵を使わずに全部を描き直した絵と同じ
 *    （描いている途中・描き終えた後・戻す・進める・白紙・大きさの変更・下書きの再開）
 * D. 直す前の studio.html（KOMA_STUDIO_BASE）と、同じ操作でプレビューと確定した絵（素材・コマの層・ページの層・消した層）が
 *    画素まで同じ。KOMA_STUDIO_BASE が無いときは D だけ飛ばす（SKIP と出す）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> [KOMA_STUDIO_BASE=<直す前の studio.html>] node tools/test/paint-incremental-237.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const BASE = process.env.KOMA_STUDIO_BASE || '';
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core：続きだけを足しても、全部を一度に描いたのと同じ画素 ---');
{
  const { rasterizePaintOps } = core;
  const W = 72, H = 64;
  const blank = () => new Uint8ClampedArray(W * H * 4);
  const ln = (pts, o) => ({ tool: 'pen', points: pts, color: '#ff0000', widthPx: 8, tip: 'round', opacity: 100, ...o });
  // 途中の絵に依存する op（塗り・消し・半透明）を、依存する相手より後ろに置く
  const ops = [
    ln([[4, 4], [60, 20], [30, 50]], { tip: 'crayon', color: '#0000ff', widthPx: 12 }),
    ln([[10, 50], [66, 8]], { tip: 'fude', color: '#00a000', widthPx: 14 }),
    { tool: 'fill', at: [2, 60], color: '#ffff00', tolerance: 32 },
    ln([[8, 30], [64, 34]], { tool: 'spray', color: '#ff8000', widthPx: 10 }),
    ln([[20, 6], [22, 60]], { opacity: 40, color: '#ff00ff', widthPx: 16 }),
    { tool: 'erase', points: [[0, 40], [70, 44]], widthPx: 9, tip: 'round' },
    ln([[36, 2], [40, 62], [44, 4]], { tip: 'gpen', color: '#000000', widthPx: 10 }),
    { tool: 'fill', at: [70, 62], color: '#00ffff', tolerance: 10 },
    ln([[2, 20], [70, 22]], { opacity: 70, tip: 'flat', color: '#123456', widthPx: 6 }),
    ln([[30, 30], [31, 31]], { tool: 'spray', color: '#000000', widthPx: 18 }),
  ];
  const whole = rasterizePaintOps(blank(), W, H, JSON.parse(JSON.stringify(ops)));
  const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
  const bad = [];
  for (let k = 0; k <= ops.length; k++){
    // 下絵（先頭 k 本）に、残りを first=k で足す
    const base = rasterizePaintOps(blank(), W, H, JSON.parse(JSON.stringify(ops.slice(0, k))));
    const got = rasterizePaintOps(base, W, H, JSON.parse(JSON.stringify(ops.slice(k))), k);
    if (!same(got, whole)) bad.push(k);
  }
  check(bad.length === 0, '分け目を 0〜10 のどこに置いても、全部を一度に描いたのと同じ画素', bad.length ? 'ずれた分け目: ' + bad.join(',') : '');
  // 1本ずつ足していく（プレビューの下絵の作り方）
  const step = blank();
  for (let i = 0; i < ops.length; i++) rasterizePaintOps(step, W, H, [JSON.parse(JSON.stringify(ops[i]))], i);
  check(same(step, whole), '1本ずつ番号を付けて足しても、全部を一度に描いたのと同じ画素');
  // first を渡さないと乱数の種がずれる（＝この試験が種のずれを見分けられる）
  const noFirst = rasterizePaintOps(rasterizePaintOps(blank(), W, H, JSON.parse(JSON.stringify(ops.slice(0, 3)))), W, H, JSON.parse(JSON.stringify(ops.slice(3))));
  check(!same(noFirst, whole), '番号を渡さずに足すと画素がずれる（種のずれを見分けられる）');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP（Chromium が無い）'); process.exit(failures ? 1 : 0); }

// 決まった並びの乱数（直す前と後で同じ線を描くため）
const lcg = (seed) => () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
// 0〜1 に正規化した折れ線（moves 回の移動）。描く面の区域へは画面側で当てはめる
const strokePts = (rnd, moves) => {
  const pts = [[rnd(), rnd()]];
  for (let i = 0; i < moves; i++){
    const [x, y] = pts[pts.length - 1];
    pts.push([Math.min(1, Math.max(0, x + (rnd() - 0.5) * 0.3)), Math.min(1, Math.max(0, y + (rnd() - 0.5) * 0.3))]);
  }
  return pts;
};

const SURFACES = ['full', 'panel', 'page', 'erase'];
const NAME = { full: '全画面で描く', panel: 'コマに描く', page: '紙面に描く', erase: '消しゴム' };

// 1つの studio.html で、4つの面の筋書きを流す。返すのは B・C の結果と、D で比べる指紋の並び
async function runStudio(browser, file){
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  // 画面側の道具。rasterizePaintOps を包んで、描いた op の数を数える（直す前も後も、画面は大域の名前で呼ぶ）
  await page.evaluate(() => {
    const orig = window.rasterizePaintOps;
    const T = window.__r237 = { count: 0, fps: [], checks: [] };
    window.rasterizePaintOps = function (px, w, h, ops, ...rest){ T.count += ops.length; return orig(px, w, h, ops, ...rest); };
    T.el = s => document.getElementById(s === 'full' ? 'paint-canvas' : 'paint-panel-canvas');
    T.st = s => ({ full: PAINT_UI, panel: PAINT_PANEL, page: PAINT_PAGE, erase: ERASE_UI })[s];
    T.render = s => { if (s === 'full') paintRender(PAINT_UI.cur || undefined); else if (s === 'panel') paintPanelRender(); else if (s === 'page') paintPageRender(); else eraseRender(); };
    T.region = s => {
      if (s === 'full'){ const c = T.el(s); return [24, 24, c.width - 24, c.height - 24]; }
      if (s === 'page') return [16, 16, PW() - 16, PH() - 16];
      const p = state.panels[0], b = bbox(toPage(p.poly, p.bleed, pageBox()));
      return [b.x + 10, b.y + 10, b.x + b.w - 10, b.y + b.h - 10];
    };
    T.client = (s, x, y) => {
      if (s !== 'full') return pageToScreen(x, y);
      const c = T.el(s), r = c.getBoundingClientRect();
      return [r.left + x * r.width / c.width, r.top + y * r.height / c.height];
    };
    T.ev = (s, type, p) => {
      const [cx, cy] = T.client(s, p[0], p[1]);
      T.el(s).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    };
    T.hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    T.fpPixels = async s => { const c = T.el(s); return T.hex(await crypto.subtle.digest('SHA-256', c.getContext('2d').getImageData(0, 0, c.width, c.height).data)); };
    T.fpText = async t => T.hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
    // C：今の表示と、下絵を使わずに全部を最初から描いた表示を比べる。覚えた下絵を捨て（直す前の版には無い）、
    // 描いている途中の線も「描き終えた線」に入れて描かせるので、下絵の使い回しも、今の線だけを重ねる道も通らない
    T.rebuildSame = async (s, label) => {
      const before = await T.fpPixels(s);
      const st = T.st(s);
      const ops = JSON.parse(JSON.stringify(st.ops)), cur = st.cur ? JSON.parse(JSON.stringify(st.cur)) : null;
      if (typeof PAINT_PREVIEW !== 'undefined') paintPreviewDrop(PAINT_PREVIEW[s]);
      st.ops = cur ? ops.concat([cur]) : ops; st.cur = null;
      T.render(s);
      const after = await T.fpPixels(s);
      st.ops = ops; st.cur = cur;   // 描いている途中なら、続きはこの複製に描かれる
      T.render(s);
      T.checks.push({ label, ok: before === after });
      T.fps.push({ label, fp: before });
    };
    // 正規化した点列で1本描く。mid があれば、その回数だけ動いたところで C を確かめる。返すのは移動1回あたりの op の数
    T.stroke = async (s, pts, opt = {}) => {
      const [x0, y0, x1, y1] = T.region(s);
      const at = p => [x0 + p[0] * (x1 - x0), y0 + p[1] * (y1 - y0)];
      T.ev(s, 'pointerdown', at(pts[0]));
      T.count = 0;
      for (let i = 1; i < pts.length; i++){
        T.ev(s, 'pointermove', at(pts[i]));
        if (opt.mid === i){ const c = T.count; await T.rebuildSame(s, opt.label + '（描いている途中）'); T.count = c; }
      }
      const perMove = T.count / Math.max(1, pts.length - 1);
      T.ev(s, 'pointerup', at(pts[pts.length - 1]));
      return perMove;
    };
  });

  const out = { perMove: {}, checks: [], fps: [], errs };
  const T = (fn, arg) => page.evaluate(fn, arg);

  for (const s of SURFACES){
    const rnd = lcg(237 + SURFACES.indexOf(s));
    // 開始
    if (s === 'full'){
      await T(() => { document.getElementById('paint-full').click(); });
      await page.waitForFunction(() => document.body.classList.contains('paint-full') && document.getElementById('paint-canvas').getBoundingClientRect().width > 100);
    } else if (s === 'panel') await T(() => startPanelPaint(0));
    else if (s === 'page') await T(() => startPagePaint());
    else {
      await T(async () => {
        // 消す相手の画像層（模様つき・一部は半透明）をコマ1に入れる
        const cv = document.createElement('canvas'); cv.width = 480; cv.height = 360;
        const x = cv.getContext('2d');
        const g = x.createLinearGradient(0, 0, 480, 360); g.addColorStop(0, '#2060ff'); g.addColorStop(1, '#ffd040');
        x.fillStyle = g; x.fillRect(0, 0, 480, 360);
        x.fillStyle = 'rgba(255,0,0,0.5)'; for (let i = 0; i < 12; i++){ x.clearRect(i * 40, 0, 18, 360); x.fillRect(i * 40, 0, 18, 360); }
        const st = await KomaAPI.call('state', { detail: true });
        await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: cv.toDataURL('image/png') });
        const L = state.panels[0].layers.filter(l => l.kind === 'image').pop();
        await startLayerErase(0, L.id);
      });
    }
    const style = (o) => T((o) => { if (o.s === 'erase') ERASE_UI.width = o.width; else Object.assign(PAINT_UI, o.ui); }, { s, ...o });
    const pen = (ui) => style({ ui: { tool: 'pen', tip: 'round', color: '#ff0000', width: 6, opacity: 100, ...ui }, width: ui.width || 12 });

    // 1本目（20回の移動）を測る
    await pen({ width: 6 });
    out.perMove[s] = { first: await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 20)]) };

    // いろいろな道具を混ぜる。塗りつぶし・消し・半透明は途中の絵に依存する
    const mixed = s === 'erase'
      ? [{ width: 30 }, { width: 8 }, { width: 50 }, { width: 14 }, { width: 22 }]
      : [{ tip: 'crayon', color: '#0000ff', width: 14 }, { tip: 'fude', color: '#00a000', width: 18 },
         { tip: 'gpen', color: '#000000', width: 10 }, { tool: 'spray', color: '#ff8000', width: 12 },
         { tool: 'fill', color: '#ffff00' }, { tool: 'erase', width: 16 },
         { opacity: 40, color: '#ff00ff', width: 24 }, { tip: 'flat', color: '#123456', width: 8 },
         { opacity: 60, color: '#00a0a0', width: 30 }];
    // 描いている途中（5回動いたところ）も毎回確かめる。クレヨン・筆・スプレーは乱数の種が画素に効く
    for (let i = 0; i < mixed.length; i++){
      await pen(mixed[i]);
      const what = mixed[i].tool || mixed[i].tip || (mixed[i].opacity ? '半透明' : '線');
      if (mixed[i].tool === 'fill') await T(([s, p]) => __r237.stroke(s, [p]), [s, [rnd(), rnd()]]);
      else await T(([s, pts, label]) => __r237.stroke(s, pts, { mid: 5, label }), [s, strokePts(rnd, 8), `${NAME[s]}：${i + 1}本目（${what}）`]);
    }
    await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：いろいろな道具を描き終えた後`]);

    // 戻す（2回）・進める（全画面だけ）・その後に1本
    const undoId = { full: 'paint-back', panel: 'paint-in-undo', page: 'paint-in-undo', erase: 'erase-undo' }[s];
    await T((id) => { document.getElementById(id).click(); document.getElementById(id).click(); }, undoId);
    await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：2本戻した後`]);
    if (s === 'full'){
      await T(() => document.getElementById('paint-redo').click());
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：1本進めた後`]);
    }
    await pen({ opacity: 50, color: '#804000', width: 20 });
    await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 6)]);
    await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：戻した後にもう1本`]);

    // 60本になるまで描き足す（短い線）
    await pen({ width: 4, color: '#202020' });
    const n0 = await T((s) => __r237.st(s).ops.length, s);
    for (let i = n0; i < 60; i++) await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 2)]);
    await pen({ width: 6 });
    out.perMove[s].n = await T((s) => __r237.st(s).ops.length, s);
    out.perMove[s].after60 = await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 20)]);
    await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：60本描いた後`]);
    // 比べている表示が空でないこと（色の付いた画素の数）
    out.perMove[s].ink = await T((s) => { const c = __r237.el(s), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; }, s);

    // 確定する
    if (s === 'full'){
      const n = await T(() => state.assets.length);
      await T(() => document.getElementById('paint-save').click());
      await page.waitForFunction((n) => state.assets.length === n + 1, n, { timeout: 30000 });
      out.fps.push({ label: `${NAME[s]}：保存した素材`, fp: await T(() => __r237.fpText(state.assets[state.assets.length - 1].src)) });
      // 白紙・大きさの変更・下書きの再開
      await T(() => { document.getElementById('paint-full').click(); });
      await pen({ tip: 'crayon', color: '#0000ff', width: 14 });
      for (let i = 0; i < 3; i++) await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 6)]);
      await T(() => document.getElementById('paint-clear').click());
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：白紙に戻した後`]);
      for (let i = 0; i < 2; i++) await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 6)]);
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：白紙のあとに2本`]);
      await T(() => { const el = document.getElementById('paint-size'); el.value = '512'; el.dispatchEvent(new Event('change')); });
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：大きさを 512 にした後`]);
      await pen({ tip: 'fude', color: '#00a000', width: 18 });
      for (let i = 0; i < 2; i++) await T(([s, pts]) => __r237.stroke(s, pts), [s, strokePts(rnd, 6)]);
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：512 で2本`]);
      await T(() => document.getElementById('paint-draft-save').click());
      await T(() => document.getElementById('paint-clear').click());
      await T(() => document.getElementById('paint-resume').click());
      await T(([s, l]) => __r237.rebuildSame(s, l), [s, `${NAME[s]}：下書きを再開した後`]);
      await T(() => document.getElementById('paint-cancel').click());
    } else if (s === 'panel'){
      const n = await T(() => state.panels[0].layers.filter(l => l.kind === 'image').length);
      await T(() => document.getElementById('paint-in-ok').click());
      await page.waitForFunction((n) => state.panels[0].layers.filter(l => l.kind === 'image').length === n + 1, n, { timeout: 30000 });
      out.fps.push({ label: `${NAME[s]}：コマに入れた層`, fp: await T(() => __r237.fpText(state.panels[0].layers.filter(l => l.kind === 'image').pop().src)) });
    } else if (s === 'page'){
      const n = await T(() => pageLayers().length);
      await T(() => document.getElementById('paint-in-ok').click());
      await page.waitForFunction((n) => pageLayers().length === n + 1, n, { timeout: 30000 });
      out.fps.push({ label: `${NAME[s]}：紙面に入れた層`, fp: await T(() => __r237.fpText(pageLayers()[pageLayers().length - 1].src)) });
    } else {
      const lid = await T(() => ERASE_UI.lid);
      await T(() => eraseCommit());
      await page.waitForFunction(() => !ERASE_UI.on);
      out.fps.push({ label: `${NAME[s]}：消した層`, fp: await T((lid) => __r237.fpText(state.panels[0].layers.find(l => l.id === lid).src), lid) });
    }
  }
  const r = await T(() => ({ checks: __r237.checks, fps: __r237.fps }));
  out.checks = r.checks;
  out.fps = r.fps.concat(out.fps);
  await ctx.close();
  return out;
}

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const cur = await runStudio(browser, STUDIO);

  console.log('--- B. 60本描いたあとでも、1回のペンの移動で描く op の数が増えない ---');
  for (const s of SURFACES){
    const m = cur.perMove[s];
    check(m.n >= 60 && m.after60 <= m.first && m.after60 <= 1,
      `${NAME[s]}：1回の移動で描く op は ${m.first} 個（1本目）→ ${m.after60} 個（${m.n} 本描いた後）`, JSON.stringify(m));
  }

  console.log('--- C. プレビューが、全部を描き直した絵と同じ ---');
  for (const s of SURFACES) check(cur.perMove[s].ink > 1000, `${NAME[s]}：比べる表示に絵が出ている`, `${cur.perMove[s].ink}画素`);
  for (const c of cur.checks) check(c.ok, c.label);

  console.log('--- D. 直す前の studio.html と、プレビューと確定した絵が画素まで同じ ---');
  if (!BASE) console.log('SKIP（KOMA_STUDIO_BASE が無い。直す前の studio.html のパスを渡すと比べる）');
  else {
    const base = await runStudio(browser, BASE);
    check(base.fps.length === cur.fps.length, `比べる絵の数が同じ（${cur.fps.length}）`, `直す前 ${base.fps.length}`);
    for (let i = 0; i < cur.fps.length; i++){
      const b = base.fps[i];
      check(!!b && b.label === cur.fps[i].label && b.fp === cur.fps[i].fp, `${cur.fps[i].label} が直す前と同じ`, b && b.fp !== cur.fps[i].fp ? `${b.fp.slice(0, 12)} → ${cur.fps[i].fp.slice(0, 12)}` : '');
    }
    check(base.errs.length === 0, '直す前の画面：例外・警告なし', base.errs.join(' | '));
  }
  check(cur.errs.length === 0, '例外・警告なし', cur.errs.join(' | '));
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
