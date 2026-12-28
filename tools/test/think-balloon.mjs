/** 心の声（思考）の吹き出しの形。
 * A. 形の関数：雲の本体は、谷と谷を外へふくらむ弧でつないだ1本の輪。線種用の外形も同じ弧の上にある
 * B. 画素（別実装 Pillow）：灰色の地に4つの線種で描き、
 *    ・中は紙の色で塗られている（地が透けない）
 *    ・墨は輪郭の線だけ（円の重なりの線や短い線が中に残らない）
 *    ・輪郭は途切れずに閉じている
 * C. 話し手へ向かう小さな泡は残る（しっぽの向きの外に、離れて並ぶ）
 * D. 保存の中身は変わらない（読み込み→保存で吹き出しの項目が同じ）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/think-balloon.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { LINE_STYLES } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

// 丸に近い形・横長・縦長・小さい形。しっぽは右上・左下・下・右
const SHAPES = [[265, 255, 10], [400, 160, 200], [150, 320, 120], [90, 80, 45]];

console.log('--- A. 形の関数 ---');
{
  const r = await page.evaluate((shapes) => typeof thinkCloud !== 'function' ? [] : shapes.map(([w, h, tail]) => {
    const o = { id: 'o-t', type: 'think', x: 100, y: 100, w, h, tail, size: 22, text: '' };
    const S = BALLOON_SHAPE, cx = o.x + w / 2, cy = o.y + h / 2, ax = w / 2 * S.thinkInset, ay = h / 2 * S.thinkInset;
    const arcs = thinkCloud(o), n = arcs.length, d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const chained = arcs.every((s, k) => d(s.q, arcs[(k + 1) % n].p) < 1e-6) && arcs.every(s => d(s.p, [s.x + Math.cos(s.a0) * s.R, s.y + Math.sin(s.a0) * s.R]) < 1e-6);
    // 弧の真ん中は、弦の真ん中より外（楕円の中心から遠い）
    const rad = p => Math.hypot((p[0] - cx) / ax, (p[1] - cy) / ay);
    const bulge = arcs.every(s => { let a1 = s.a1; while (a1 < s.a0) a1 += Math.PI * 2; const m = (s.a0 + a1) / 2;
      return rad([s.x + Math.cos(m) * s.R, s.y + Math.sin(m) * s.R]) > rad([(s.p[0] + s.q[0]) / 2, (s.p[1] + s.q[1]) / 2]) + 0.02; });
    const out = balloonOutline(o), env = out[0];
    const closed = d(env[0], env[env.length - 1]) < 1e-6;
    const onArc = env.every(p => arcs.some(s => Math.abs(d(p, [s.x, s.y]) - s.R) < 1e-6));
    const minR = Math.min(...env.map(rad)), maxR = Math.max(...env.map(rad));
    return { w, h, n, chained, bulge, closed, onArc, minR: +minR.toFixed(3), maxR: +maxR.toFixed(3), polys: out.length, bumps: thinkBumps(o).length };
  }), SHAPES);
  check(r.length === SHAPES.length, '雲の本体を作る関数（thinkCloud）がある');
  for (const x of r) {
    const tag = `${x.w}×${x.h}`;
    check(x.n >= 8 && x.chained, `${tag}：雲の本体は谷と谷をつないだ1本の輪（弧 ${x.n} 本・前の弧の終わり＝次の弧の始まり）`, JSON.stringify(x));
    check(x.bulge, `${tag}：どの弧も外へふくらむ`);
    check(x.closed && x.onArc, `${tag}：線種用の外形は閉じていて、塗りと同じ弧の上にある`);
    check(x.minR > 0.99 && x.maxR < 1.4, `${tag}：外形は谷の楕円より内へ入らず、大きくはみ出さない`, `${x.minR}〜${x.maxR}`);
    check(x.polys === 1 + x.bumps && x.bumps === 3, `${tag}：線種用の外形は、雲の本体1本と話し手へ向かう泡3つ`);
  }
}

console.log('--- B. 画素：中は塗られ、輪郭は外まわりの1本だけ（4つの線種） ---');
if (!havePillow) console.log('SKIP B（Pillow が無いので画素を見られない）');
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-think-'));
  const cases = [];
  for (const st of LINE_STYLES) for (const [w, h, tail] of SHAPES) {
    const o = { id: 'o-think-' + w, type: 'think', x: 0, y: 0, w, h, tail, size: 22, lh: 145, cols: 7, text: '', lineStyle: st };
    const M = 120, W = w + M * 2 + 260, H = h + M * 2 + 260;
    o.x = (W - w) / 2; o.y = (H - h) / 2;
    const { png, start } = await page.evaluate(({ o, W, H }) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      drawBalloon(g, o);
      return { png: c.toDataURL('image/png'), start: typeof balloonOutline === 'function' ? balloonOutline(o)[0][0] : [0, 0] };
    }, { o, W, H });
    const file = path.join(dir, `${st}-${w}x${h}.png`);
    fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    cases.push({ st, file, cx: o.x + w / 2, cy: o.y + h / 2, rx: w / 2, ry: h / 2, tail, w, h, start });
  }
  // 外の地＝四隅からつながる灰色（Pillow の塗りつぶしで印を付ける）。そのうえで
  //  ・中（楕円の 0.78 倍の内側）はすべて紙の色
  //  ・墨（暗い画素）は、外の地から 8px 以内にしかない（輪郭の線の外に、円の重なりの線や短い線が残らない）。泡のある向きは除く
  //  ・紙の色の画素は、外の地にじかに接しない（輪郭が途切れずに閉じている。Gペンが細く抜く描き始めの谷は除く）
  const res = JSON.parse(execFileSync('python3', ['-c', `
import sys, json
from PIL import Image, ImageDraw, ImageFilter, ImageChops
cnt = lambda m: m.histogram()[255]
out = []
for q in json.loads(sys.argv[1]):
    g = Image.open(q['file']).convert('L'); W, H = g.size
    im = g.convert('RGB')
    for c in ((0, 0), (W - 1, 0), (0, H - 1), (W - 1, H - 1)): ImageDraw.floodfill(im, c, (255, 0, 0), thresh=12)
    r, gg, _ = im.split()
    outside = ImageChops.multiply(r.point(lambda v: 255 if v == 255 else 0), gg.point(lambda v: 255 if v == 0 else 0))
    ink = g.point(lambda v: 255 if v < 100 else 0)
    paper = g.point(lambda v: 255 if v > 220 else 0)
    # 線種の小さな波が谷で作る輪の中の地（外とつながらない灰色の粒）も外の地として扱う。泡のある向き（しっぽの ±40°）は除く
    near = ImageChops.lighter(outside, g.point(lambda v: 255 if 116 <= v <= 140 else 0)).filter(ImageFilter.MaxFilter(17))
    wedge = Image.new('L', (W, H), 0)
    ImageDraw.Draw(wedge).pieslice((q['cx'] - W, q['cy'] - W, q['cx'] + W, q['cy'] + W), q['tail'] - 40, q['tail'] + 40, fill=255)
    far_ink = cnt(ImageChops.multiply(ImageChops.multiply(ink, ImageChops.invert(near)), ImageChops.invert(wedge)))
    # Gペンは描き始めと終わり（雲の上の谷）を細く抜くので、そこの半径 6px は除く
    keep = Image.new('L', (W, H), 255); sx, sy = q['start']
    ImageDraw.Draw(keep).ellipse((sx - 6, sy - 6, sx + 6, sy + 6), fill=0)
    touch_map = ImageChops.multiply(paper, outside.filter(ImageFilter.MaxFilter(3)))
    touch = cnt(ImageChops.multiply(touch_map, keep)); touch_start = cnt(touch_map) - touch
    inner = Image.new('L', (W, H), 0)
    ImageDraw.Draw(inner).ellipse((q['cx'] - q['rx'] * 0.78, q['cy'] - q['ry'] * 0.78, q['cx'] + q['rx'] * 0.78, q['cy'] + q['ry'] * 0.78), fill=255)
    inner_n = cnt(inner); inner_bad = inner_n - cnt(ImageChops.multiply(inner, g.point(lambda v: 255 if v >= 235 else 0)))
    out.append({'st': q['st'], 'w': q['w'], 'h': q['h'], 'inner_bad': inner_bad, 'inner_n': inner_n, 'ink': cnt(ink), 'far_ink': far_ink, 'touch': touch, 'touch_start': touch_start})
print(json.dumps(out))
`, JSON.stringify(cases)], { encoding: 'utf8', maxBuffer: 1 << 24 }));
  for (const x of res) {
    const tag = `${x.st}・${x.w}×${x.h}`;
    check(x.inner_n > 0 && x.inner_bad === 0, `${tag}：中は紙の色で塗られている（地が透けず、中に線が残らない）`, `外れ ${x.inner_bad}/${x.inner_n}`);
    check(x.ink > 0 && x.far_ink === 0, `${tag}：墨は輪郭の線だけ（外の地から 8px より奥に墨が無い）`, `奥の墨 ${x.far_ink}/${x.ink}`);
    check(x.touch === 0, `${tag}：輪郭は途切れずに閉じている（紙の色が外の地にじかに接しない。Gペンの描き始めの谷は除く）`, `接する画素 ${x.touch}（描き始めの谷 ${x.touch_start}）`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('--- C. 話し手へ向かう泡は残る ---');
{
  const r = await page.evaluate(() => {
    const o = { id: 'o-t', type: 'think', x: 100, y: 100, w: 265, h: 255, tail: 10, size: 22, text: '' };
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = o.tail * Math.PI / 180;
    const far = Math.max(...balloonOutline(o)[0].map(p => (p[0] - cx) * Math.cos(a) + (p[1] - cy) * Math.sin(a)));   // 雲のしっぽの向きの一番外
    return thinkBumps(o).map(b => ({ near: (b.x - cx) * Math.cos(a) + (b.y - cy) * Math.sin(a) - b.r, r: b.r, far }));
  });
  check(r.length === 3 && r.every(b => b.near > b.far), '泡3つは、しっぽの向きで雲の外に離れて並ぶ', JSON.stringify(r.map(b => [+b.near.toFixed(1), +b.r.toFixed(1), +b.far.toFixed(1)])));
  check(r[0].r > r[1].r && r[1].r > r[2].r, '泡は話し手へ向かって小さくなる');
}

console.log('--- D. 保存の中身は変わらない ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const b = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'think', text: '普通に\nサラッと' });
    await KomaAPI.call('balloon', { action: 'set', balloonId: b.balloonId, lineStyle: 'gpen', vertical: true });
    const s1 = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: s1 });
    const s2 = (await KomaAPI.call('project', { action: 'save' })).data;
    const obj = d => JSON.parse(d).pages.map(p => p.objects);
    return { same: JSON.stringify(obj(s1)) === JSON.stringify(obj(s2)), keys: Object.keys(JSON.parse(s1).pages[0].objects.find(o => o.type === 'think')).sort() };
  });
  check(r.same, '読み込み→保存で、吹き出しの項目は同じ');
  check(!r.keys.some(k => /cloud|scallop|puff/i.test(k)), '心の声の形のための項目は保存に足していない', r.keys.join(','));
}

check(errs.length === 0, 'ページのエラーが無い', errs.slice(0, 3).join(' | '));
await browser.close();
console.log(failures ? `FAIL ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
