// #54 第2弾 PR-A: hand-draw additions (tips fude/crayon/gpen, tool spray, opacity, drafts).
// - core determinism + backward compatibility (round/flat/erase unchanged)
// - Pillow independent verification of channels
// - GUI (tool/tip/opacity/drafts) + API/MCP path
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { validatePaintArgs, rasterizePaintOps, estimatePaintCover, paintInputKey,
        clipSegToBox, PAINT_TIPS } = core;
const out = process.env.KOMA_PAINT_TOOLS_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-paint-tools-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };

const W = 96, H = 96;
const blank = () => new Uint8ClampedArray(W * H * 4);
const norm = (ops) => { const v = validatePaintArgs({ requestId: 'r', image: { w: W, h: H }, ops }); if (!v.ok) throw new Error(JSON.stringify(v)); return v.norm; };
const render = (ops) => rasterizePaintOps(blank(), W, H, norm(ops).ops);
const alphaAt = (px, x, y) => px[(y * W + x) * 4 + 3];
const pxAt = (px, x, y) => [px[(y * W + x) * 4], px[(y * W + x) * 4 + 1], px[(y * W + x) * 4 + 2], px[(y * W + x) * 4 + 3]];
const ink = (px) => { let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 0) n++; return n; };
const line = (tool, tip, extra = {}) => ({ tool, points: [[10, 10], [80, 80]], color: '#ff0000', widthPx: 10, tip, ...extra });

// 変更前（ペン先・道具を足す前）のラスタライザ。round/flat/erase/fill の画素が一致することを直接確かめる
function oldRaster(pixels, w, h, ops){
  const hex2 = s => parseInt(s, 16);
  const stamp = (cx, cy, wd, tip, apply) => {
    const r = wd / 2;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r) - 1);
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r) - 1);
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++){
      const dx = (px + 0.5) - cx, dy = (py + 0.5) - cy;
      const hit = tip === 'flat' ? (Math.abs(dx) <= r && Math.abs(dy) <= r) : (dx * dx + dy * dy <= r * r);
      if (hit) apply((py * w + px) * 4);
    }
  };
  for (const o of ops){
    if (o.tool === 'fill'){
      const sx = Math.floor(o.at[0]), sy = Math.floor(o.at[1]);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const si = (sy * w + sx) * 4;
      const tr = pixels[si], tg = pixels[si + 1], tb = pixels[si + 2], ta = pixels[si + 3];
      const nr = hex2(o.color.slice(1, 3)), ng = hex2(o.color.slice(3, 5)), nb = hex2(o.color.slice(5, 7));
      if (tr === nr && tg === ng && tb === nb && ta === 255) continue;
      const tol = o.tolerance;
      const near = i => Math.abs(pixels[i] - tr) <= tol && Math.abs(pixels[i + 1] - tg) <= tol &&
                        Math.abs(pixels[i + 2] - tb) <= tol && Math.abs(pixels[i + 3] - ta) <= tol;
      const stack = [si]; const seen = new Uint8Array(w * h); seen[si / 4] = 1;
      while (stack.length){ const i = stack.pop(); if (!near(i)) continue;
        pixels[i] = nr; pixels[i + 1] = ng; pixels[i + 2] = nb; pixels[i + 3] = 255;
        const x = (i / 4) % w, y = ((i / 4) - x) / w;
        if (x > 0 && !seen[i / 4 - 1]){ seen[i / 4 - 1] = 1; stack.push(i - 4); }
        if (x < w - 1 && !seen[i / 4 + 1]){ seen[i / 4 + 1] = 1; stack.push(i + 4); }
        if (y > 0 && !seen[i / 4 - w]){ seen[i / 4 - w] = 1; stack.push(i - w * 4); }
        if (y < h - 1 && !seen[i / 4 + w]){ seen[i / 4 + w] = 1; stack.push(i + w * 4); } }
      continue;
    }
    const pts = o.points, erase = o.tool === 'erase';
    const cr = erase ? 0 : hex2(o.color.slice(1, 3)), cg = erase ? 0 : hex2(o.color.slice(3, 5)), cb = erase ? 0 : hex2(o.color.slice(5, 7));
    const apply = i => { pixels[i] = cr; pixels[i + 1] = cg; pixels[i + 2] = cb; pixels[i + 3] = erase ? 0 : 255; };
    const m = o.widthPx;
    for (let s = 0; s < pts.length; s++){
      const p0 = pts[s], p1 = pts[Math.min(s + 1, pts.length - 1)];
      const c = clipSegToBox(p0[0], p0[1], p1[0], p1[1], -m, -m, w + m, h + m);
      if (!c) continue;
      const dx = c[2] - c[0], dy = c[3] - c[1];
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 2));
      for (let k = 0; k <= n; k++) stamp(c[0] + dx * k / n, c[1] + dy * k / n, m, o.tip, apply);
      if (s === pts.length - 1) break;
    }
  }
  return pixels;
}
const same = (a, b) => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));

console.log('\n--- 1. 後方互換：round/flat/erase/fill は従来と同一画素 ---');
{
  const cases = [
    [{ tool: 'pen', points: [[10, 10], [80, 40]], color: '#ff0000', widthPx: 8, tip: 'round' }],
    [{ tool: 'pen', points: [[10, 10], [80, 40]], color: '#00ff00', widthPx: 7, tip: 'flat' }],
    [{ tool: 'erase', points: [[30, 30], [60, 60]], widthPx: 12, tip: 'round' }],
    [{ tool: 'pen', points: [[20, 20], [70, 70]], color: '#0000ff', widthPx: 6, tip: 'round' },
     { tool: 'fill', at: [2, 2], color: '#ffff00', tolerance: 20 }],
  ];
  for (let i = 0; i < cases.length; i++){
    const normOps = norm(cases[i]).ops;
    const got = rasterizePaintOps(blank(), W, H, normOps);
    const exp = oldRaster(blank(), W, H, JSON.parse(JSON.stringify(normOps)));
    check(same(got, exp), `ケース${i + 1} が従来と同一`, `${ink(got)}px`);
  }
}

console.log('\n--- 2. 決定的（同じ入力→同じ画素） ---');
{
  for (const tip of ['fude', 'crayon', 'gpen']){
    const a = render([line('pen', tip)]), b = render([line('pen', tip)]);
    check(same(a, b) && ink(a) > 0, `pen/${tip} は決定的`, `${ink(a)}px`);
  }
  const s1 = render([line('spray', 'round')]), s2 = render([line('spray', 'round')]);
  check(same(s1, s2) && ink(s1) > 0, 'spray は決定的', `${ink(s1)}px`);
  // 乱数も時刻も使っていない（Math.random/Date を無効化しても同じ）
  const realRandom = Math.random; Math.random = () => { throw new Error('Math.random called'); };
  let ok = true; try { render([line('pen', 'crayon'), line('spray', 'round')]); } catch (_) { ok = false; }
  Math.random = realRandom;
  check(ok, 'スタンプは Math.random を使わない');
}

console.log('\n--- 3. 新ペン先の性質（速度で太さが変わる） ---');
{
  const slow = render([{ tool: 'pen', points: [[20, 50], [24, 50], [28, 50], [32, 50], [36, 50]], color: '#ff0000', widthPx: 20, tip: 'gpen' }]);
  const fast = render([{ tool: 'pen', points: [[20, 50], [76, 50]], color: '#ff0000', widthPx: 20, tip: 'gpen' }]);
  // 速い線分の方が細い（同じ距離あたりの面積が小さい）＝太さが速度で変わる
  const area = (px) => ink(px);
  check(area(slow) > area(fast), 'gpen は速いほど細い', `slow=${area(slow)} fast=${area(fast)}`);
  const crayon = render([line('pen', 'crayon')]);
  // クレヨンは粒状（同じ幅の丸より被覆が少ない）
  const round = render([line('pen', 'round')]);
  check(ink(crayon) < ink(round), 'crayon は粒状で被覆が減る', `crayon=${ink(crayon)} round=${ink(round)}`);
}

console.log('\n--- 4. 透明度（pen系のみ・ストローク単位で合成） ---');
{
  for (const [op, exp] of [[100, 255], [50, 128], [20, 51], [0, 0]]){
    const px = render([{ tool: 'pen', points: [[10, 48], [85, 48]], color: '#ff0000', widthPx: 24, tip: 'round', opacity: op }]);
    check(alphaAt(px, 48, 48) === exp, `opacity ${op} → alpha ${exp}`, String(alphaAt(px, 48, 48)));
  }
  const two = render([{ tool: 'pen', points: [[10, 48], [85, 48]], color: '#ff0000', widthPx: 24, tip: 'round', opacity: 50 },
                      { tool: 'pen', points: [[10, 48], [85, 48]], color: '#ff0000', widthPx: 24, tip: 'round', opacity: 50 }]);
  check(alphaAt(two, 48, 48) === 192, '50%を重ねると source-over で192', String(alphaAt(two, 48, 48)));
  // erase は opacity を無視（現行どおり透明化）
  const er = render([{ tool: 'pen', points: [[10, 48], [85, 48]], color: '#ff0000', widthPx: 24, tip: 'round' },
                     { tool: 'erase', points: [[48, 10], [48, 85]], widthPx: 24, tip: 'round', opacity: 50 }]);
  check(alphaAt(er, 48, 48) === 0, 'erase は opacity を無視して透明化', String(alphaAt(er, 48, 48)));
  // spray も透明度が効く
  const sp = render([{ tool: 'spray', points: [[48, 48]], color: '#ff0000', widthPx: 20, opacity: 40 }]);
  let a = 0; for (let i = 3; i < sp.length; i += 4) a = Math.max(a, sp[i]);
  check(a > 0 && a <= 102, 'spray に opacity が効く', String(a));
}

console.log('\n--- 5. 検証（tool/tip/opacity） ---');
{
  const v = (ops) => validatePaintArgs({ requestId: 'r', image: { w: 32, h: 32 }, ops });
  check(v([{ tool: 'spray', points: [[1, 1]], color: '#ff0000', widthPx: 4 }]).ok, 'spray を受け付ける');
  for (const tip of PAINT_TIPS) check(v([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, tip }]).ok, `tip ${tip} を受け付ける`);
  check(v([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: 101 }]).code === 'BAD_PAINT_OPACITY', 'opacity 101 を拒否');
  check(v([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: -1 }]).code === 'BAD_PAINT_OPACITY', 'opacity -1 を拒否');
  check(v([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: 50.4 }]).norm.ops[0].opacity === 50, 'opacity は四捨五入', JSON.stringify(v([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: 50.4 }]).norm.ops[0]));
  // paintInputKey は opacity/tool/tip の違いを区別する
  const k = (ops) => paintInputKey(norm(ops));
  check(k([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: 50 }]) !==
        k([{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 4, opacity: 100 }]), '鍵は opacity を含む');
  check(k([line('spray', 'round')]) !== k([line('pen', 'round')]), '鍵は tool を含む');
  check(k([line('pen', 'fude')]) !== k([line('pen', 'round')]), '鍵は tip を含む');
}

console.log('\n--- 6. 走査量の見積もり（spray は 2×半径） ---');
{
  const pen = norm([line('pen', 'round')]);
  const spray = norm([line('spray', 'round')]);
  const cp = estimatePaintCover(pen, W, H), cs = estimatePaintCover(spray, W, H);
  check(cs > cp * 3 && cs < cp * 5, 'spray の見積もりが約4倍', `pen=${cp} spray=${cs}`);
}

console.log('\n--- 7. Pillow 別実装での画素照合 ---');
{
  const ops = [
    { tool: 'pen', points: [[10, 12], [85, 12]], color: '#ff0000', widthPx: 16, tip: 'round' },        // y=12: 不透明の赤
    { tool: 'pen', points: [[10, 40], [85, 40]], color: '#0000ff', widthPx: 16, tip: 'round', opacity: 50 }, // y=40: 半透明の青
    { tool: 'spray', points: [[48, 72]], color: '#00a000', widthPx: 14, opacity: 100 },                 // y=72付近: 緑の散布
  ];
  const px = rasterizePaintOps(blank(), W, H, norm(ops).ops);
  const rgbaFile = path.join(out, 'tools.rgba');
  fs.writeFileSync(rgbaFile, px);
  const py = `from PIL import Image
im = Image.frombytes('RGBA', (${W},${H}), open(${JSON.stringify(rgbaFile)},'rb').read())
print(im.getpixel((48,12)))
print(im.getpixel((48,40)))
import collections
tot=0; green=0
for y in range(52,92):
  for x in range(28,68):
    r,g,b,a=im.getpixel((x,y))
    if a>0: tot+=1
    if g>150 and r<120 and a>0: green+=1
print(tot, green)`;
  const res = execFileSync('python3', ['-c', py], { encoding: 'utf8' }).trim().split('\n');
  check(res[0] === '(255, 0, 0, 255)', 'Pillow: 不透明の赤が(255,0,0,255)', res[0]);
  check(res[1] === '(0, 0, 255, 128)', 'Pillow: 半透明の青がalpha128で合成', res[1]);
  const [tot, green] = res[2].split(' ').map(Number);
  check(tot > 0 && green > 0, 'Pillow: スプレーの緑が散布されている', `tot=${tot} green=${green}`);
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
await page.evaluate(() => window.KOMA_READY);
await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'hand' }); localStorage.removeItem('koma-paint-drafts'); });
const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
const openPaint = async () => { await page.evaluate(() => showTab('asset')); await page.click('#paint-open'); await page.evaluate(() => { document.querySelector('#paint-modal .modalbody').scrollTop = 0; }); };
const rectOf = () => page.evaluate(() => { const r = document.getElementById('paint-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; });
const draw = async (rect, a, b) => {
  const X = v => rect.left + v * rect.width / 1024, Y = v => rect.top + v * rect.height / 1024;
  await page.mouse.move(X(a[0]), Y(a[1])); await page.mouse.down();
  await page.mouse.move(X((a[0] + b[0]) / 2), Y((a[1] + b[1]) / 2)); await page.mouse.move(X(b[0]), Y(b[1])); await page.mouse.up();
};

console.log('\n--- 8. GUI: 道具・ペン先・透明度 ---');
{
  await openPaint();
  const ui = await page.evaluate(() => ({
    spray: !!document.querySelector('#paint-tools button[data-ptool="spray"]'),
    tips: [...document.getElementById('paint-tip').options].map(o => o.value),
    opacity: !!document.getElementById('paint-opacity') }));
  check(ui.spray && ui.tips.includes('fude') && ui.tips.includes('crayon') && ui.tips.includes('gpen') && ui.opacity,
        'スプレー・筆・クレヨン・Gペン・透明度がUIにある', JSON.stringify(ui));

  await page.click('#paint-tools button[data-ptool="spray"]');
  await page.selectOption('#paint-tip', 'fude');
  await page.evaluate(() => { const s = document.getElementById('paint-opacity'); s.value = '60'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  const rect = await rectOf();
  await draw(rect, [200, 300], [700, 300]);
  const op = await page.evaluate(() => PAINT_UI.ops[PAINT_UI.ops.length - 1]);
  check(op.tool === 'spray' && op.opacity === 60, 'スプレー・透明度60で描ける', JSON.stringify({ tool: op.tool, opacity: op.opacity }));
  await page.evaluate(() => { const s = document.getElementById('paint-opacity'); s.value = '100'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#paint-tools button[data-ptool="pen"]');
  await page.selectOption('#paint-tip', 'crayon');
  await draw(rect, [200, 500], [700, 500]);
  const op2 = await page.evaluate(() => PAINT_UI.ops[PAINT_UI.ops.length - 1]);
  check(op2.tool === 'pen' && op2.tip === 'crayon', 'クレヨンで描ける', JSON.stringify({ tool: op2.tool, tip: op2.tip }));
}

// 下書きの置き場所：HTML を直接開いた版（file://）は、保存場所に書かずこのページの記憶だけ（#258）。
// 一覧は loadPaintDrafts／storePaintDrafts を通して見る（配布サイト版で localStorage に置くことは file-work-save-258.mjs が見る）
console.log('\n--- 9. 下書き保存・再開・削除（file:// はページの記憶） ---');
{
  const saved = await page.evaluate(() => {
    PAINT_UI.tool = 'spray'; PAINT_UI.tip = 'fude'; PAINT_UI.opacity = 60;
    const n = PAINT_UI.ops.length;
    document.getElementById('paint-draft-save').click();
    const raw = loadPaintDrafts();
    return { n, count: raw.length, ops: (raw[0] && raw[0].ops || []).length, chars: JSON.stringify(raw).length, stored: localStorage.getItem('koma-paint-drafts') };
  });
  check(saved.count === 1 && saved.ops === saved.n && saved.stored === null, '下書きとして持つ（file:// では保存場所に書かない）', JSON.stringify({ ...saved, stored: saved.stored && saved.stored.length }));
  console.log('  下書き合計文字数（実測・短い2ストローク）:', saved.chars);
  // 件数の上限（10件）を超えたら古いものから落ちる
  const trimmed = await page.evaluate(() => {
    for (let i = 0; i < 12; i++) document.getElementById('paint-draft-save').click();
    return loadPaintDrafts().length;
  });
  check(trimmed === 10, '下書きは10件で打ち切られる', String(trimmed));
  // 最新の1件だけ残して再開を確かめる
  await page.evaluate(() => { storePaintDrafts(loadPaintDrafts().slice(0, 1)); });
  await page.evaluate(() => document.getElementById('paint-cancel').click());
  await page.evaluate(() => { PAINT_UI.ops = []; });
  await openPaint();
  const reopened = await page.evaluate(() => ({ opts: document.getElementById('paint-drafts').options.length,
    resumeDisabled: document.getElementById('paint-resume').disabled }));
  check(reopened.opts >= 1 && !reopened.resumeDisabled, '再オープンで下書き一覧が出る', JSON.stringify(reopened));
  await page.evaluate(() => document.getElementById('paint-resume').click());
  const resumed = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, opacity: PAINT_UI.opacity, tip: PAINT_UI.tip, tool: PAINT_UI.tool, size: PAINT_UI.size }));
  check(resumed.ops === saved.n && resumed.opacity === 60 && resumed.tip === 'fude' && resumed.tool === 'spray',
        '下書きを再開すると設定ごと戻る', JSON.stringify(resumed));
  await page.evaluate(() => document.getElementById('paint-draft-del').click());
  check(await page.evaluate(() => loadPaintDrafts().length) === 0, '下書きを削除できる');
  await page.evaluate(() => document.getElementById('paint-cancel').click());
}

console.log('\n--- 10. API経由（assets paint）で spray + fude + opacity ---');
{
  const before = await page.evaluate(() => state.assets.length);
  const r = await call('assets', { action: 'paint',
    requestId: 'tools-' + Date.now(),
    image: { w: 256, h: 256 },
    ops: [{ tool: 'spray', points: [[64, 80], [192, 80]], color: '#ff0000', widthPx: 20, opacity: 70 },
          { tool: 'pen', points: [[40, 180], [216, 180]], color: '#0000ff', widthPx: 12, tip: 'fude' }] });
  check(r.ok && r.id, 'API: spray+fude+opacity を受理', JSON.stringify(r && r.error || {}));
  const after = await page.evaluate(() => state.assets.length);
  check(after === before + 1, 'API: 素材が1件増える', `${before}→${after}`);
  // ピンチの素材PNGをPillowで確認
  const src = await page.evaluate(() => state.assets[state.assets.length - 1].src);
  const png = path.join(out, 'api-tools.png');
  fs.writeFileSync(png, Buffer.from(src.split(',')[1], 'base64'));
  const a = execFileSync('python3', ['-c', `from PIL import Image
im=Image.open(${JSON.stringify(png)}).convert('RGBA')
print(im.size, im.getpixel((128,80))[3]>0, im.getpixel((128,180))[3]>0)`], { encoding: 'utf8' }).trim();
  check(/^\(256, 256\) True True$/.test(a), 'API: PNGが256x256で各ストロークが描かれている', a);
  // MCP スキーマが spray を受ける（describe 経由の存在確認）
  const d = await call('describe');
  const undoDoc = d.commands.find(c => c.name === 'assets');
  check(!!undoDoc && String(undoDoc.doc).includes('ストック'), 'describe に assets がある');
}

console.log('\n--- 11. EN表示（道具・ペン先・透明度・下書き） ---');
{
  await page.evaluate(() => { (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})(); showTab('asset'); document.getElementById('paint-open').click(); });
  await nextFrames(page);
  const en = await page.evaluate(() => ({
    spray: (document.querySelector('#paint-tools button[data-ptool="spray"]') || {}).textContent,
    tips: [...document.getElementById('paint-tip').options].map(o => o.textContent),
    label: (document.querySelector('label') || {}).textContent }));
  check(en.spray === 'Spray' && en.tips.includes('Brush') && en.tips.includes('Crayon') && en.tips.includes('G-pen'),
        'EN: 道具・ペン先が英語', JSON.stringify(en));
  await page.evaluate(() => { document.getElementById('paint-cancel').click(); (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})(); });
}

check(errs.length === 0, 'JS例外0', errs.join(';'));

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
