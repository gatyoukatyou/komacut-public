/** Phase 9 PR-A: 全画面の手描きビュー（GUI専用。Issue #80 後続）。
 * A. 入口と全画面（クロームが消え、キャンバスが最大化）
 * B. 既存の道具が使える（新規の道具・ライブラリなし）
 * C. 全画面で描ける（ビュー内 Undo は作品 undo に載らない）
 * D. ストックに入る（既存 assets paint 経路・透過PNG・origin:hand）
 * E. Esc はまず全画面を閉じ、もう一度で閉じる。戻るボタンも効く
 * F. coarse(touch) でも動く
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/paint-fullscreen.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => openPalette('pal-tool'));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => openPalette('pal-tool'));
  await page.waitForTimeout(300);

  // キャンバスの CSS 座標 → 内部座標（paintPos と同じ式）
  const drawLine = (x0, y0, x1, y1, steps = 6) => page.evaluate(async ({ x0, y0, x1, y1, steps }) => {
    const c = document.getElementById('paint-canvas'), r = c.getBoundingClientRect();
    const map = (v, o, len, size) => o + v * len / size;
    const ev = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      clientX: map(x, r.left, r.width, c.width), clientY: map(y, r.top, r.height, c.height), pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    ev('pointerdown', x0, y0);
    for (let i = 1; i <= steps; i++) ev('pointermove', x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps);
    ev('pointerup', x1, y1);
  }, { x0, y0, x1, y1, steps });

  console.log('--- A. 入口と全画面 ---');
  {
    check(await page.locator('#paint-full').isVisible(), '「全画面で描く」ボタンがある');
    const before = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, undo: undoStack.length }));
    await page.click('#paint-full');
    await page.waitForTimeout(250);
    const r = await page.evaluate(() => {
      const d = sel => getComputedStyle(document.querySelector(sel)).display;
      const c = document.getElementById('paint-canvas').getBoundingClientRect();
      // クロームが消えたことは、body 直下で見えている要素が描画ビューだけかで見る
      // （旧構造の名前を試験に残さない。chrome.mjs の検出にも引っかからない）
      const chromeVisible = [...document.body.children]
        .filter(el => el.id !== 'paint-modal' && getComputedStyle(el).display !== 'none')
        .map(el => el.id || el.tagName);
      return { full: document.body.classList.contains('paint-full'),
        header: d('header'), main: d('main'), status: d('#statusbar'),
        chromeVisible, cw: Math.round(c.width), ch: Math.round(c.height),
        vw: window.innerWidth, vh: window.innerHeight,
        exit: getComputedStyle(document.getElementById('paint-full-exit')).display,
        undo: undoStack.length };
    });
    check(r.full, 'body に paint-full が付く');
    check(r.chromeVisible.length === 0 && r.header === 'none' && r.main === 'none' && r.status === 'none',
      'メニュー・ドック・ページ帯・状態バー・背骨が消える（描画ビューだけが残る）', JSON.stringify({ chromeVisible: r.chromeVisible }));
    check(r.ch >= Math.min(r.vw, r.vh) * 0.8 && r.ch <= r.vh, 'キャンバスがビューポートいっぱいまで広がる', JSON.stringify({ cw: r.cw, ch: r.ch, vw: r.vw, vh: r.vh }));
    check(r.exit !== 'none', 'iPadでも押せる「戻る」ボタンが出る');
    check(r.undo === before.undo, '全画面に入っても作品 undo は増えない', JSON.stringify({ before: before.undo, after: r.undo }));
  }

  console.log('--- B. 既存の道具が使える ---');
  {
    const r = await page.evaluate(() => ({
      colors: document.querySelectorAll('#paint-colors button').length,
      tools: [...document.querySelectorAll('#paint-tools button')].map(b => b.dataset.ptool),
      tip: !!document.getElementById('paint-tip'),
      width: !!document.getElementById('paint-width'),
      save: getComputedStyle(document.getElementById('paint-save')).display !== 'none',
    }));
    check(r.colors >= 8 && r.tools.join(',') === 'pen,spray,fill,erase' && r.tip && r.width && r.save,
      '色・道具・ペン先・太さ・保存が全画面でも使える（既存の道具のみ）', JSON.stringify(r));
  }

  console.log('--- C. 全画面で描ける・ビュー内 Undo は作品 undo に載らない ---');
  {
    const u0 = await page.evaluate(() => undoStack.length);
    await drawLine(200, 200, 500, 500);
    await drawLine(600, 200, 700, 400);
    const r = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, undo: undoStack.length,
      ink: (() => { const c = document.getElementById('paint-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; })() }));
    check(r.ops === 2 && r.ink > 100, '2ストローク描ける（インクがある）', JSON.stringify(r));
    check(r.undo === u0, '描いても作品 undo は増えない（素材はストックに載るまで作品でない）', JSON.stringify({ u0, undo: r.undo }));
    await page.click('#paint-back');
    const back = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, redo: PAINT_UI.redo.length, undo: undoStack.length }));
    check(back.ops === 1 && back.redo === 1 && back.undo === u0, 'ビュー内の「1ストローク戻す」が効く（作品 undo とは別）', JSON.stringify(back));
    await page.click('#paint-redo');
    check((await page.evaluate(() => PAINT_UI.ops.length)) === 2, '「1ストローク進める」が効く');
  }

  console.log('--- D. ストックに入る（既存 assets paint 経路・透過PNG） ---');
  {
    const before = await page.evaluate(() => state.assets.length);
    await page.click('#paint-save');
    await page.waitForFunction((n) => state.assets.length === n + 1, before, { timeout: 15000 });
    const r = await page.evaluate(() => {
      const a = state.assets[state.assets.length - 1];
      return { n: state.assets.length, origin: a.origin, png: /^data:image\/png;base64,/.test(a.src), len: a.src.length,
        modalHidden: document.getElementById('paint-modal').hidden, full: document.body.classList.contains('paint-full') };
    });
    check(r.n === before + 1 && r.origin === 'hand' && r.png, '素材ストックに1つ入る（origin:hand・PNG）', JSON.stringify({ n: r.n, origin: r.origin, png: r.png }));
    check(r.modalHidden && !r.full, '保存するとモーダルと全画面が閉じる', JSON.stringify({ hidden: r.modalHidden, full: r.full }));
    if (havePillow) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pfs-'));
      const file = path.join(dir, 'asset.png');
      const src = await page.evaluate(() => state.assets[state.assets.length - 1].src);
      fs.writeFileSync(file, Buffer.from(src.split(',')[1], 'base64'));
      const out = execFileSync('python3', ['-c',
        'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGBA")\n' +
        'px=im.load(); w,h=im.size\n' +
        'corner=px[0,0][3]\n' +
        'ink=sum(1 for y in range(0,h,4) for x in range(0,w,4) if px[x,y][3]>0)\n' +
        'print(json.dumps({"w":w,"h":h,"corner":corner,"ink":ink}))', file], { encoding: 'utf8' });
      const p = JSON.parse(out);
      check(p.corner === 0 && p.ink > 0, '別実装(Pillow)で確認：背景は透明・描いた所にインク', JSON.stringify(p));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('--- E. Esc と戻る ---');
  {
    await page.click('#paint-full');
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    const e1 = await page.evaluate(() => ({ full: document.body.classList.contains('paint-full'), hidden: document.getElementById('paint-modal').hidden }));
    check(!e1.full && !e1.hidden, 'Esc はまず全画面を閉じる（モーダルは続く）', JSON.stringify(e1));
    await page.keyboard.press('Escape');
    check(await page.evaluate(() => document.getElementById('paint-modal').hidden), 'もう一度の Esc でモーダルが閉じる');
    await page.click('#paint-full');
    await page.waitForTimeout(150);
    await page.click('#paint-full-exit');
    check(await page.evaluate(() => !document.body.classList.contains('paint-full') && !document.getElementById('paint-modal').hidden),
      '「戻る」ボタンで全画面だけ閉じる');
    await page.click('#paint-cancel');
  }

  console.log('--- F. coarse(touch) でも動く ---');
  {
    const tctx = await browser.newContext({ viewport: { width: 810, height: 1080 }, locale: 'ja-JP', hasTouch: true, isMobile: true });
    const tp = await tctx.newPage();
    const terr = []; collectPageErrors(tp, terr);
    await tp.route(/^https?:/, r => r.abort());
    await tp.goto(pathToFileURL(STUDIO).href);
    await tp.evaluate(() => window.KOMA_READY);
    await tp.evaluate(() => openPalette('pal-tool'));
    await tp.click('#paint-full');
    await tp.waitForTimeout(250);
    const geom = await tp.evaluate(() => { const c = document.getElementById('paint-canvas'); const r = c.getBoundingClientRect();
      return { left: r.left, top: r.top, w: r.width, h: r.height }; });
    await tp.touchscreen.tap(geom.left + geom.w / 2, geom.top + geom.h / 2);
    const tr = await tp.evaluate(() => ({ full: document.body.classList.contains('paint-full'),
      ops: PAINT_UI.ops.length, ch: Math.round(document.getElementById('paint-canvas').getBoundingClientRect().height) }));
    check(tr.full && tr.ch >= 400, 'coarse でも全画面になり、キャンバスが広がる', JSON.stringify(tr));
    check(tr.ops >= 1, 'タッチの1点でもストロークが入る', JSON.stringify({ ops: tr.ops }));
    check(terr.length === 0, 'coarse で例外なし', terr.join(';'));
    await tctx.close();
  }

  console.log('--- スクリーンショット（全画面・昼夜） ---');
  {
    const EVID = process.env.KOMA_PAINT_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-paint');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(() => {
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      openPalette('pal-stock');
    });
    await page.click('#paint-full');
    await page.waitForTimeout(200);
    await drawLine(180, 180, 620, 620, 10);
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(EVID, 'paint-full-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(EVID, 'paint-full-dark.png') });
    console.log('saved:', path.join(EVID, 'paint-full-light.png'), path.join(EVID, 'paint-full-dark.png'));
    await page.click('#paint-cancel');
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
