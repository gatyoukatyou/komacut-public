/** 彩色の往復（docs/workflow/design.md §3 ①・W1）の試験。
 * A. core：縦横比をそろえる大きさ・塗った絵の中の範囲・札の検査（Node だけで確かめる）
 * B. 書き出し（export colorkit）：ZIP の中身を Python（zipfile・Pillow）で開いて確かめる。
 *    line.png に入るのは画像・人形だけ（トーン・吹き出し・枠は入らない）・shape.png はコマの中が白・倍率・縦横比・ページ1枚
 * C. 戻す（setPanel colorKit）：位置（Python で別に計算した場所に、塗った絵の印が出る）・解像度が違っても合う・縦横比が違うとき（収める／切り抜く）・
 *    入る場所（画像・人形の層のいちばん上、トーン・吹き出しより下）・入れ替え・undo 1段・断る場合（履歴を積まない）・ページ1枚の札・
 *    画像の共通の検査（SEC-03：中身の形式・容量・一辺・画素数）を通る・切り出しも上限の内
 * D. 線を残して重ねる（乗算）：PNG・PDF・動くコマの HTML・動くコマの GIF で、線は黒のまま・白い所が塗りの色。保存・spec の往復で残る
 * E. 画面：コマのパレットの欄から書き出して戻す・英語の画面
 * F. CLI と MCP：書き出し（拡張子・返り値の札）と、塗った絵のファイルを戻す（koma image --colorkit・MCP の colorKit.imagePath）
 * KOMA_COLORKIT_EVIDENCE=<フォルダ> を渡すと、乗算の見え方の証跡（docs/workflow/evidence/ 用）を書き出す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/colorkit.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { colorKitFrame, colorKitSource, colorKitGuideProblem, colorKitAspectOff, INPUT_LIMITS } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const outDir = process.env.KOMA_COLORKIT_EVIDENCE || '';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-colorkit-'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = JSON.stringify;
const near = (a, b, d = 1e-6) => Math.abs(a - b) <= d;
// Python（zipfile・Pillow）で調べる。結果は JSON
const py = (script, ...args) => JSON.parse(execFileSync('python3', ['-I', '-c', script, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }));
const save = (name, dataUrl) => { const f = path.join(TMP, name); fs.writeFileSync(f, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')); return f; };
const dataUrlOf = (f, mime = 'image/png') => `data:${mime};base64,${fs.readFileSync(f).toString('base64')}`;

// ZIP を開いて、名前・札・画像の大きさを返す。画像は TMP に取り出す
const UNZIP = `
import sys, json, zipfile, io
from PIL import Image
z = zipfile.ZipFile(sys.argv[1]); out = sys.argv[2]
names = z.namelist(); g = json.loads(z.read('guide.json'))
r = { 'names': names, 'guide': g, 'bad': z.testzip() }
for n in ('line.png', 'shape.png'):
    im = Image.open(io.BytesIO(z.read(n))); r[n] = { 'size': im.size, 'mode': im.mode }
    im.convert('RGB').save(out + '-' + n)
print(json.dumps(r))`;
const unzip = (zipFile, tag) => py(UNZIP, zipFile, path.join(TMP, tag));

console.log('--- A. core ---');
{
  const f0 = colorKitFrame(400, 300, null);
  check(f0.w === 400 && f0.h === 300 && J(f0.content) === J({ x: 0, y: 0, w: 400, h: 300 }), '縦横比の指定なし：そのまま', J(f0));
  const f1 = colorKitFrame(400, 300, '1:1');
  check(f1.w === 400 && f1.h === 400 && J(f1.content) === J({ x: 0, y: 50, w: 400, h: 300 }), '横長を 1:1 に：上下を白で埋める', J(f1));
  const f2 = colorKitFrame(300, 400, '16:9');
  check(f2.h === 400 && f2.w === 711 && f2.content.x === 205 && f2.content.y === 0, '縦長を 16:9 に：左右を埋める', J(f2));
  const f3 = colorKitFrame(1600, 900, '16:9');
  check(f3.w === 1600 && f3.h === 900 && f3.content.x === 0 && f3.content.y === 0, 'もともと同じ比なら埋めない', J(f3));
  const g = { image: { w: 400, h: 400 }, content: { x: 0, y: 50, w: 400, h: 300 }, box: { x: 100, y: 200, w: 200, h: 150 } };
  const s1 = colorKitSource(g, { x: 100, y: 200, w: 200, h: 150 }, 400, 400, 'contain');
  check([s1.x, s1.y, s1.w, s1.h].every((v, i) => near(v, [0, 50, 400, 300][i])), '同じ大きさで戻す：書き出した範囲そのもの', J(s1));
  const s2 = colorKitSource(g, { x: 100, y: 200, w: 200, h: 150 }, 800, 800, 'contain');
  check([s2.x, s2.y, s2.w, s2.h].every((v, i) => near(v, [0, 100, 800, 600][i])), '2倍の大きさで返ってきても、同じ所', J(s2));
  const s3 = colorKitSource(g, { x: 150, y: 200, w: 100, h: 75 }, 400, 400, 'contain');
  check([s3.x, s3.y, s3.w, s3.h].every((v, i) => near(v, [100, 50, 200, 150][i])), '範囲の中の一部（ページ1枚の札のコマ）', J(s3));
  // 横長 800×400 の絵を 400×400 の枠に：収める＝縦 200 に縮めて上下に 100 ずつ空く／切り抜く＝高さ 400 に合わせて左右を 200 ずつ切る
  const c = colorKitSource(g, g.box, 800, 400, 'contain'), v = colorKitSource(g, g.box, 800, 400, 'cover');
  check([c.x, c.y, c.w, c.h].every((x, i) => near(x, [0, -100, 800, 600][i])), '縦横比が違う・収める：絵の外にかかる範囲（空く所は透明）', J(c));
  check([v.x, v.y, v.w, v.h].every((x, i) => near(x, [200, 50, 400, 300][i])), '縦横比が違う・切り抜く：左右を切る', J(v));
  check(!colorKitAspectOff(g, 403, 400) && !colorKitAspectOff(g, 400, 403) && colorKitAspectOff(g, 405, 400), '縦横比の違いは 1% まで同じとみなす（0.75% は同じ・1.25% は違う）');
  const good = { format: 'komacut-colorkit', version: 1, pageId: 'pg1', size: { w: 1080, h: 1920 }, image: { w: 10, h: 10 }, content: { x: 0, y: 0, w: 10, h: 10 }, box: { x: 0, y: 0, w: 10, h: 10 }, panels: [{ id: 'p1', box: { x: 0, y: 0, w: 10, h: 10 } }] };
  check(colorKitGuideProblem(good) === null, '正しい札は通る');
  const bads = [null, {}, { ...good, format: 'x' }, { ...good, version: 2 }, { ...good, panels: [] }, { ...good, panels: [{ id: 'p1', box: { x: 0, y: 0, w: 0, h: 1 } }] }, { ...good, image: { w: 'a', h: 1 } }, { ...good, pageId: 3 }];
  check(bads.every(b => colorKitGuideProblem(b)?.code === 'BAD_COLOR_KIT'), '形の違う札は BAD_COLOR_KIT', J(bads.map(b => colorKitGuideProblem(b))));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP', acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);

  // 作品の用意：縦 9:16・4コマ。コマ1〜3に横縞の線画（白地に太い黒の横線）。コマ1にはトーン（絵の上）と吹き出し、コマ4には人形
  const setup = await page.evaluate(async () => {
    const stripes = (w, h, step = 40, th = 12) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); x.fillStyle = '#000000'; for (let y = 0; y < h; y += step) x.fillRect(0, y, w, th); return c.toDataURL('image/png'); };
    const r0 = await KomaAPI.call('state');
    const ids = r0.panels.map(p => p.id);
    const out = { ids, n: ids.length };
    for (const id of ids.slice(0, 3)) out[id] = await KomaAPI.call('setPanel', { panelId: id, imageDataUrl: stripes(600, 600) });
    out.tone = await KomaAPI.call('setPanel', { panelId: ids[0], bg: 'dotM', bgFront: true });
    out.balloon = await KomaAPI.call('balloon', { action: 'add', panelId: ids[0], type: 'bubble', text: 'あいうえお' });
    out.fig = await KomaAPI.call('figure', { action: 'add', panelId: ids[3] });
    out.stroke = state.stroke;
    return out;
  });
  check(setup.n >= 4 && setup.tone.ok && setup.balloon.ok && setup.fig.ok && setup.stroke > 0, '作品の用意（4コマ以上・トーン・吹き出し・人形・枠線あり）', J(setup));
  const [P1, P2, P3, P4] = setup.ids;
  const PANEL = (id) => page.evaluate(id => { const i = state.panels.findIndex(p => p.id === id); const b = bbox(panelShape(i)); return { x: b.x, y: b.y, w: b.w, h: b.h }; }, id);

  console.log('--- B. 書き出し ---');
  {
    const r = await page.evaluate(async id => { const x = await KomaAPI.call('export', { what: 'colorkit', panelId: id, inline: true }); return x; }, P1);
    check(r.ok && r.mime === 'application/zip' && /^komacut-colorkit-p1-/.test(r.name) && r.count === 1 && r.guide && r.guide.panels.length === 1, 'コマ1つ：ZIP・名前・返り値に札', J({ ...r, dataUrl: undefined }));
    const z = unzip(save('k1.zip', r.dataUrl), 'k1');
    const g = z.guide, b = await PANEL(P1);
    check(J(z.names) === J(['line.png', 'shape.png', 'guide.json']) && z.bad === null, 'ZIP の中は line.png・shape.png・guide.json（Python の zipfile で開ける）', J(z.names));
    check(g.format === 'komacut-colorkit' && g.version === 1 && g.pageId && g.page === 1 && g.size.w === 1080 && g.size.h === 1920 && g.scale === 1 && g.aspect === null
      && g.panels[0].id === P1 && Array.isArray(g.panels[0].poly), '札の項目（形式・版・ページ・判型・倍率・縦横比・コマ）', J(g));
    check(J(z['line.png'].size) === J([g.image.w, g.image.h]) && J(z['shape.png'].size) === J([g.image.w, g.image.h]), '画像の大きさは札の image', J(z));
    check(g.box.x === Math.floor(b.x) && g.box.y === Math.floor(b.y) && g.box.w === Math.ceil(b.x + b.w) - Math.floor(b.x) && g.content.w === g.box.w && g.content.x === 0,
      '絵の範囲はコマの外接矩形（画素にそろえる）', J({ g: g.box, b }));
    check(J(r.guide) === J(g), '返り値の札と guide.json は同じ');
    // line.png：横縞の線画だけなら、どの行も左右で同じ色（トーンの網点・吹き出し・枠線があれば崩れる）
    const rows = py(`
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L'); w, h = im.size; px = im.load()
bad = []; dark = 0
for y in range(2, h - 2):
    row = [px[x, y] for x in range(2, w - 2)]
    if max(row) - min(row) > 40: bad.append(y)
    if sum(row) / len(row) < 128: dark += 1
print(json.dumps({ 'bad': len(bad), 'first': bad[:5], 'dark': dark, 'h': h }))`, path.join(TMP, 'k1-line.png'));
    check(rows.bad === 0 && rows.dark > rows.h * 0.15 && rows.dark < rows.h * 0.5, 'line.png は線画だけ（トーン・吹き出し・枠線が入らない。行ごとに左右が同じ色）', J(rows));
    // 比べる：同じコマを、トーン・吹き出し・枠線を外して普通に描いたもの（書き出しの PNG と同じ描き方）と同じ画素
    const ref = await page.evaluate(id => {
      const i = state.panels.findIndex(p => p.id === id), p = state.panels[i], hid = p.layers.filter(L => L.kind !== 'image'), st = state.stroke, objs = state.objects.slice();
      hid.forEach(L => L.visible = false); state.stroke = 0; state.objects = [];
      try { const c = offscreen(); renderTo(c.getContext('2d'), false); return c.toDataURL('image/png'); }
      finally { hid.forEach(L => L.visible = true); state.stroke = st; state.objects = objs; }
    }, P1);
    const diff = py(`
import sys, json
from PIL import Image, ImageChops
g = json.loads(sys.argv[3]); b = g['box']
ref = Image.open(sys.argv[1]).convert('RGB').crop((b['x'], b['y'], b['x'] + b['w'], b['y'] + b['h']))
line = Image.open(sys.argv[2]).convert('RGB')
d = ImageChops.difference(ref, line).convert('L'); hist = d.histogram()
n = sum(hist); big = sum(hist[33:])
print(json.dumps({ 'big': big, 'n': n }))`, save('k1-ref.png', ref), path.join(TMP, 'k1-line.png'), J(g));
    check(diff.big <= diff.n * 0.002, 'line.png は、そのコマの画像だけを普通に描いた絵と同じ（ずれ・倍率違いなし。縁の0.2%まで）', J(diff));

    // 2倍・縦横比 16:9、ページ1枚・1:1
    const r2 = await page.evaluate(async id => { const a = await KomaAPI.call('export', { what: 'colorkit', panelId: id, scale: 2, aspect: '16:9', inline: true });
      const b = await KomaAPI.call('export', { what: 'colorkit', aspect: '1:1', inline: true }); return { a, b }; }, P2);
    const z2 = unzip(save('k2.zip', r2.a.dataUrl), 'k2'), g2 = z2.guide;
    check(g2.scale === 2 && g2.aspect === '16:9' && g2.content.w === g2.box.w * 2 && g2.content.h === g2.box.h * 2 && Math.abs(g2.image.w / g2.image.h - 16 / 9) < 0.01,
      '2倍・16:9：絵は2倍で、白で埋めて 16:9 にそろえる', J(g2));
    const pad = py(`
import sys, json
from PIL import Image
g = json.loads(sys.argv[3]); c = g['content']
L = Image.open(sys.argv[1]).convert('L'); S = Image.open(sys.argv[2]).convert('L')
pts = [(1, 1), (g['image']['w'] - 2, g['image']['h'] - 2)]
if c['x'] > 2: pts.append((c['x'] // 2, g['image']['h'] // 2))
if c['y'] > 2: pts.append((g['image']['w'] // 2, c['y'] // 2))
print(json.dumps({ 'line': [L.getpixel(p) for p in pts], 'shape': [S.getpixel(p) for p in pts], 'inShape': S.getpixel((c['x'] + c['w'] // 2, c['y'] + c['h'] // 2)) }))`,
    path.join(TMP, 'k2-line.png'), path.join(TMP, 'k2-shape.png'), J(g2));
    check(pad.line.every(v => v === 255) && pad.shape.every(v => v === 0) && pad.inShape === 255, '埋めた所：line.png は白・shape.png は黒（コマの中は白）', J(pad));
    const z3 = unzip(save('k3.zip', r2.b.dataUrl), 'k3'), g3 = z3.guide;
    check(/^komacut-colorkit-p1-[^p]/.test(r2.b.name) && g3.panels.length === setup.n && g3.box.w === 1080 && g3.box.h === 1920 && g3.image.w === g3.image.h, 'ページ1枚：全部のコマ・ページ全体・1:1', J({ name: r2.b.name, g3 }));
    const sh = py(`
import sys, json
from PIL import Image
g = json.loads(sys.argv[2]); c = g['content']; s = c['w'] / g['box']['w']
S = Image.open(sys.argv[1]).convert('L')
P = lambda x, y: S.getpixel((round(c['x'] + x * s), round(c['y'] + y * s)))
inside = [P(p['box']['x'] + p['box']['w'] / 2, p['box']['y'] + p['box']['h'] / 2) for p in g['panels']]
print(json.dumps({ 'inside': inside, 'corner': P(3, 3), 'mid': P(g['box']['w'] / 2, 2) }))`, path.join(TMP, 'k3-shape.png'), J(g3));
    check(sh.inside.every(v => v === 255) && sh.corner === 0 && sh.mid === 0, 'shape.png：コマの中は白・余白は黒', J(sh));
    // 人形は line.png に入る（コマ4の範囲に暗い画素がある）
    const fig = py(`
import sys, json
from PIL import Image
g = json.loads(sys.argv[2]); c = g['content']; s = c['w'] / g['box']['w']; p = [q for q in g['panels'] if q['id'] == sys.argv[3]][0]['box']
L = Image.open(sys.argv[1]).convert('L')
box = tuple(round(v) for v in (c['x'] + p['x'] * s, c['y'] + p['y'] * s, c['x'] + (p['x'] + p['w']) * s, c['y'] + (p['y'] + p['h']) * s))
h = L.crop(box).histogram(); print(json.dumps({ 'dark': sum(h[:100]) }))`, path.join(TMP, 'k3-line.png'), J(g3), P4);
    check(fig.dark > 200, '人形は line.png に入る', J(fig));
    // 断る
    const e = await page.evaluate(async id => ({
      scale: await KomaAPI.call('export', { what: 'colorkit', scale: 3 }), aspect: await KomaAPI.call('export', { what: 'colorkit', aspect: '5:4' }),
      other: await KomaAPI.call('export', { what: 'png', panelId: id }), panel: await KomaAPI.call('export', { what: 'colorkit', panelId: 'nope' }),
      pages: await KomaAPI.call('export', { what: 'colorkit', pages: '1-2' }) }), P1);
    check(e.scale.error?.code === 'BAD_COLOR_KIT' && e.aspect.error?.code === 'BAD_COLOR_KIT' && e.other.error?.code === 'BAD_COLOR_KIT' && e.panel.error?.code === 'PANEL_NOT_FOUND' && e.pages.error?.code === 'BAD_PAGES',
      '断る：倍率・縦横比・ほかの形式に panelId・無いコマ・2ページ以上', J(e));
  }

  // 塗った絵を作る（Python）：札の範囲を青で塗り、ページの座標 (px,py) に緑の四角（一辺 side）。size で返す大きさを変える
  const PAINT = `
import sys, json
from PIL import Image, ImageDraw
g = json.loads(sys.argv[1]); o = json.loads(sys.argv[2])
W, H = g['image']['w'], g['image']['h']; c = g['content']; s = c['w'] / g['box']['w']
im = Image.new('RGB', (W, H), tuple(o.get('bg', (0, 0, 255))))
d = ImageDraw.Draw(im)
for m in o.get('marks', []):
    x = c['x'] + (m['x'] - g['box']['x']) * s; y = c['y'] + (m['y'] - g['box']['y']) * s; r = m['side'] * s / 2
    d.rectangle((x - r, y - r, x + r, y + r), fill=tuple(m.get('rgb', (0, 255, 0))))
if 'size' in o: im = im.resize(tuple(o['size']), Image.NEAREST)
im.save(o['out'])
print(json.dumps({ 'size': im.size }))`;
  const paint = (g, o) => { const out = path.join(TMP, o.name || 'paint.png'); py(PAINT, J(g), J({ ...o, out })); return out; };
  // ページの書き出し（PNG）の画素を Python で読む
  const PIX = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB'); pts = json.loads(sys.argv[2])
def med(x, y, r):
    a = [im.getpixel((xx, yy)) for xx in range(int(x - r), int(x + r) + 1) for yy in range(int(y - r), int(y + r) + 1)]
    return [sorted(v[i] for v in a)[len(a) // 2] for i in range(3)]
print(json.dumps([med(p[0], p[1], p[2] if len(p) > 2 else 3) for p in pts]))`;
  const pagePng = async (name) => save(name, (await page.evaluate(() => KomaAPI.call('export', { what: 'png', inline: true }))).dataUrl);
  const isGreen = c => c[0] < 60 && c[1] > 190 && c[2] < 60, isBlue = c => c[0] < 60 && c[1] < 60 && c[2] > 190;

  console.log('--- C. 戻す ---');
  {
    // コマ2：2倍・1:1 で書き出し、印を2つ付けて戻す
    const r = await page.evaluate(async id => KomaAPI.call('export', { what: 'colorkit', panelId: id, scale: 2, aspect: '1:1' }), P2);
    const g = r.guide, b = await PANEL(P2);
    const marks = [{ x: b.x + b.w * 0.25, y: b.y + b.h * 0.3, side: 30 }, { x: b.x + b.w * 0.75, y: b.y + b.h * 0.7, side: 30 }];
    const f = paint(g, { marks, name: 'p2.png' });
    const before = await page.evaluate(() => undoStack.length);
    const a = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }), { g, u: dataUrlOf(f) });
    check(a.ok && a.panels.length === 1 && a.panels[0].panelId === P2 && a.panels[0].replaced === false && a.blend === 'normal' && a.fit === 'contain' && !a.warnings,
      '戻す：コマ2に1層・そのまま重ねる・全体を収める・警告なし', J(a));
    const lay = await page.evaluate(id => state.panels.find(p => p.id === id).layers.map(L => L.kind + (L.colorKit ? '*' : '')), P2);
    check(J(lay) === J(['image', 'image*']) && (await page.evaluate(() => undoStack.length)) === before + 1, '画像の層のいちばん上に入る・undo は1段', J(lay));
    const s1 = await page.evaluate(async id => (await KomaAPI.call('state', { detail: true })).panels.find(p => p.id === id).layers.at(-1), P2);
    check(s1.colorKit === true && s1.kind === 'image' && s1.blend === undefined, 'state に彩色の層の印（colorKit）', J(s1));
    const px = py(PIX, await pagePng('c1.png'), J([[marks[0].x, marks[0].y], [marks[1].x, marks[1].y], [b.x + b.w * 0.5, b.y + b.h * 0.5]]));
    check(isGreen(px[0]) && isGreen(px[1]) && isBlue(px[2]), '印は書き出したときと同じページの位置に出る（Python で別に計算した場所）', J(px));
    // 半分の解像度で返ってきても同じ所
    const fHalf = paint(g, { marks, name: 'p2h.png', size: [g.image.w / 2, g.image.h / 2] });
    const a2 = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }), { g, u: dataUrlOf(fHalf) });
    const lay2 = await page.evaluate(id => state.panels.find(p => p.id === id).layers.map(L => L.kind + (L.colorKit ? '*' : '')), P2);
    const px2 = py(PIX, await pagePng('c2.png'), J([[marks[0].x, marks[0].y], [marks[1].x, marks[1].y]]));
    check(a2.ok && a2.panels[0].replaced === true && J(lay2) === J(['image', 'image*']) && isGreen(px2[0]) && isGreen(px2[1]), '半分の大きさで返ってきても同じ所・2回目は入れ替え（層は増えない）', J({ a2, lay2, px2 }));
    const u = await page.evaluate(async id => { const src = () => state.panels.find(p => p.id === id).layers.at(-1).src; const s0 = src(); await KomaAPI.call('undo'); const s1 = src(); return { changed: s0 !== s1, n: state.panels.find(p => p.id === id).layers.length }; }, P2);
    check(u.changed && u.n === 2, 'undo 1回で1回目の彩色の層に戻る', J(u));

    // 縦横比が違う絵：横 2 倍の絵（印は絵の横 1/4・縦 1/2）。収める＝枠の横 1/4 → コマの横 1/4・縦は真ん中、上の 1/4 は元の線画が見える
    const wide = (name, rgbAt) => { const out = path.join(TMP, name); py(`
import sys, json
from PIL import Image, ImageDraw
g = json.loads(sys.argv[1]); W, H = g['image']['w'] * 2, g['image']['h']
im = Image.new('RGB', (W, H), (0, 0, 255)); d = ImageDraw.Draw(im)
for fx in json.loads(sys.argv[3]): d.rectangle((W * fx - 12, H / 2 - 12, W * fx + 12, H / 2 + 12), fill=(0, 255, 0))
im.save(sys.argv[2]); print('{}')`, J(g), out, J(rgbAt)); return out; };
    const fw = wide('wide.png', [0.25, 0.6]);
    const c = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }), { g, u: dataUrlOf(fw) });
    // 枠（1:1）の中の位置：収める＝絵を 1/2 に縮めて上下に 1/4 ずつ空く。枠の (u,v) → ページ = box + (u - content.x)/scale
    const toPage = (u, v) => [g.box.x + (u - g.content.x) / g.scale, g.box.y + (v - g.content.y) / g.scale];
    const W = g.image.w, H = g.image.h;
    const pc = py(PIX, await pagePng('c3.png'), J([[...toPage(W * 0.25, H / 2), 2], [...toPage(W * 0.5, H / 2), 2]]));
    const topBand = toPage(W / 2, H * 0.25 / 2);   // 塗った絵が届かない上の帯（元の線画）
    const inBand = topBand[1] > b.y + 4;
    const pb = inBand ? py(PIX, path.join(TMP, 'c3.png'), J([[...topBand, 1]]))[0] : null;
    check(c.ok && c.warnings?.[0]?.code === 'ASPECT_MISMATCH' && c.warnings[0].expected === `${W}:${H}` && c.warnings[0].got === `${W * 2}:${H}`, '縦横比が違う：断らずに入れて warnings で知らせる', J(c));
    check(isGreen(pc[0]) && isBlue(pc[1]) && (!inBand || !isBlue(pb)), '全体を収める：絵は切れず、届かない所は元の絵が見える', J({ pc, pb, inBand }));
    const fw2 = wide('wide2.png', [0.6]);
    const v = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u, fit: 'cover' } }), { g, u: dataUrlOf(fw2) });
    // 切り抜く：高さを合わせ、左右を W/2 ずつ切る。絵の横 0.6 → 枠の横 (0.6*2W - W/2) = 0.7W
    const pv = py(PIX, await pagePng('c4.png'), J([[...toPage(W * 0.7, H / 2), 2], ...(inBand ? [[...topBand, 1]] : [])]));
    check(v.ok && v.fit === 'cover' && isGreen(pv[0]) && (!inBand || isBlue(pv[1])), '枠いっぱいに切り抜く：左右を切って、収めるときに空いた上の帯まで塗りの色', J({ v, pv, inBand }));

    // コマ1（トーン・吹き出しあり）：トーンと吹き出しより下、画像の上
    const r1 = await page.evaluate(async id => KomaAPI.call('export', { what: 'colorkit', panelId: id }), P1);
    const a1 = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }), { g: r1.guide, u: dataUrlOf(paint(r1.guide, { name: 'p1.png' })) });
    const lay1 = await page.evaluate(id => state.panels.find(p => p.id === id).layers.map(L => L.kind + (L.colorKit ? '*' : '')), P1);
    check(a1.ok && J(lay1) === J(['image', 'image*', 'tone', 'object']), '入る場所：画像の上、トーン（絵の上）と吹き出しより下', J(lay1));
    // 画像の層が無いコマ（人形だけ・トーンを下に）：人形の上
    const r4 = await page.evaluate(async id => { await KomaAPI.call('setPanel', { panelId: id, bg: 'gray' }); return KomaAPI.call('export', { what: 'colorkit', panelId: id }); }, P4);
    const a4 = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }), { g: r4.guide, u: dataUrlOf(paint(r4.guide, { name: 'p4.png' })) });
    const lay4 = await page.evaluate(id => state.panels.find(p => p.id === id).layers.map(L => L.kind + (L.colorKit ? '*' : '')), P4);
    check(a4.ok && lay4.at(-1) === 'image*' && lay4.indexOf('figure') < lay4.indexOf('image*'), '人形だけのコマ：人形の上に入る', J(lay4));
    await page.evaluate(() => KomaAPI.call('undo'));

    // ページ1枚の札：panelId を省くと全部のコマ、panelId で1つだけ
    const rp = await page.evaluate(async () => KomaAPI.call('export', { what: 'colorkit' }));
    const fp = paint(rp.guide, { bg: [255, 128, 0], name: 'page.png' });
    const one = await page.evaluate(async ({ g, u, id }) => { const n0 = undoStack.length; const r = await KomaAPI.call('setPanel', { panelId: id, colorKit: { guide: g, imageDataUrl: u } }); return { r, du: undoStack.length - n0 }; }, { g: rp.guide, u: dataUrlOf(fp), id: P3 });
    check(one.r.ok && one.r.panels.length === 1 && one.r.panels[0].panelId === P3 && one.du === 1, 'ページ1枚の札から1コマだけ戻す（panelId）', J(one));
    const all = await page.evaluate(async ({ g, u }) => { const n0 = undoStack.length; const r = await KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }); return { r, du: undoStack.length - n0,
      n: state.panels.map(p => p.layers.filter(L => L.colorKit).length) }; }, { g: rp.guide, u: dataUrlOf(fp) });
    check(all.r.ok && all.r.panels.length === setup.n && all.du === 1 && all.n.every(x => x === 1) && all.r.panels.find(x => x.panelId === P3).replaced === true,
      'ページ1枚の札：全部のコマに1層ずつ・undo は1段', J(all));
    const pp = py(PIX, await pagePng('c5.png'), J((await page.evaluate(() => state.panels.map((_, i) => { const b = bbox(panelShape(i)); return [b.x + b.w * 0.2, b.y + b.h * 0.8]; })))));
    check(pp.every(c => c[0] > 200 && c[1] > 90 && c[1] < 170 && c[2] < 60), 'ページ1枚の札：どのコマも同じ所が塗りの色', J(pp));

    // 断る（履歴を積まない）
    const bad = await page.evaluate(async ({ g, gp, u, P1, P2 }) => {
      const n0 = undoStack.length, c = a => KomaAPI.call('setPanel', a);
      const o = {
        guide: await c({ colorKit: { guide: { format: 'x' }, imageDataUrl: u } }),
        broken: await c({ colorKit: { guide: '{', imageDataUrl: u } }),
        both: await c({ colorKit: { guide: g, imageDataUrl: u, assetId: 'a1' } }),
        none: await c({ colorKit: { guide: g } }),
        mix: await c({ panelId: P2, name: 'x', colorKit: { guide: g, imageDataUrl: u } }),
        blend: await c({ colorKit: { guide: g, imageDataUrl: u, blend: 'screen' } }),
        fit: await c({ colorKit: { guide: g, imageDataUrl: u, fit: 'fill' } }),
        notIn: await c({ panelId: P1, colorKit: { guide: g, imageDataUrl: u } }),
        noPage: await c({ colorKit: { guide: { ...g, pageId: 'zz' }, imageDataUrl: u } }),
        size: await c({ colorKit: { guide: { ...g, size: { w: 1080, h: 1080 } }, imageDataUrl: u } }),
        gone: await c({ colorKit: { guide: { ...gp, panels: [...gp.panels, { id: 'p999', box: { x: 0, y: 0, w: 9, h: 9 } }] }, imageDataUrl: u } }),
        img: await c({ colorKit: { guide: g, imageDataUrl: 'data:image/png;base64,AAAA' } }),
        asset: await c({ colorKit: { guide: g, assetId: 'nope' } })
      };
      await KomaAPI.call('pages', { action: 'add' });
      o.other = await c({ colorKit: { guide: g, imageDataUrl: u } });
      await KomaAPI.call('undo');
      o.du = undoStack.length - n0;
      return o;
    }, { g, gp: rp.guide, u: dataUrlOf(f), P1, P2 });
    const codes = Object.fromEntries(Object.entries(bad).filter(([k]) => k !== 'du').map(([k, v]) => [k, v.error?.code]));
    check(J(codes) === J({ guide: 'BAD_COLOR_KIT', broken: 'BAD_COLOR_KIT', both: 'BAD_COLOR_KIT', none: 'BAD_COLOR_KIT', mix: 'BAD_COLOR_KIT', blend: 'BAD_COLOR_KIT', fit: 'BAD_COLOR_KIT',
      notIn: 'COLORKIT_PANEL_NOT_IN_GUIDE', noPage: 'COLORKIT_NO_PAGE', size: 'COLORKIT_SIZE_MISMATCH', gone: 'COLORKIT_PANEL_NOT_FOUND', img: 'IMAGE_DECODE_FAILED', asset: 'ASSET_NOT_FOUND', other: 'COLORKIT_OTHER_PAGE' })
      && bad.du === 0, '断る（札・塗った絵の渡し方・ほかの項目と一緒・重ね方・収め方・札に無いコマ・ページ・判型・消えたコマ・壊れた絵・素材・別のページ）。履歴は積まない', J({ codes, du: bad.du, other: bad.other }));
    check(/pages \{action:"goto", index:1\}/.test(bad.other.error?.hint || ''), '別のページの札は、開くページを案内する', J(bad.other));

    // 素材ストックの id で渡す・コマの形が変わっていたら警告して今のコマに合わせる・層がいっぱいなら断る（入れ替えは通る）
    const ast = await page.evaluate(async ({ g, u, id }) => {
      const add = await KomaAPI.call('assets', { action: 'add', src: u });
      const aid = add.id || add.asset?.id || state.assets.at(-1)?.id;
      const viaAsset = await KomaAPI.call('setPanel', { colorKit: { guide: g, assetId: aid } });
      await KomaAPI.call('reshapePanel', { panelId: id, action: 'move', dx: 0.01, dy: 0 });
      const moved = await KomaAPI.call('setPanel', { colorKit: { guide: g, assetId: aid } });
      return { add: { ok: add.ok, aid }, viaAsset, moved };
    }, { g, u: dataUrlOf(f), id: P2 });
    check(ast.viaAsset.ok && ast.viaAsset.panels[0].replaced, '素材ストックの id（assetId）でも戻せる', J(ast));
    check(ast.moved.ok && ast.moved.warnings?.some(w => w.code === 'COLORKIT_SHAPE_CHANGED' && w.panelId === P2), 'コマの形が変わっていたら、警告を付けて入れる', J(ast.moved));
    const full = await page.evaluate(async ({ g, u, id }) => {
      const p = state.panels.find(q => q.id === id); const n = MAX_IMAGE_LAYERS_PER_PANEL - p.layers.filter(L => L.kind === 'image').length;
      for (let k = 0; k < n; k++) await KomaAPI.call('setPanel', { panelId: id, layerAction: 'add', layer: { kind: 'image', src: u } });
      const replace = await KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } });
      delete state.panels.find(q => q.id === id).layers.find(L => L.colorKit).colorKit;   // 彩色の層をふつうの画像にすると、足す1枚の空きが無い
      const add = await KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } });
      return { replace: replace.ok, add: add.error?.code };
    }, { g, u: dataUrlOf(f), id: P2 });
    check(full.replace === true && full.add === 'TOO_MANY_LAYERS', '画像の層がいっぱい：入れ替えは通り、足すときは断る', J(full));
  }

  console.log('--- C2. 画像の共通の検査（SEC-03） ---');
  {
    // 上限を小さくして確かめる（同じ data URL は読み込み済みとして検査を飛ばすので、毎回新しい絵を作る）。コマ2は画像の層がいっぱいなのでコマ3で
    const g = await page.evaluate(async id => (await KomaAPI.call('export', { what: 'colorkit', panelId: id, scale: 2, aspect: '1:1' })).guide, P3);
    const lim = await page.evaluate(async ({ g, id }) => {
      const save = { ...IMAGE_LIMITS }, n0 = undoStack.length, c = a => KomaAPI.call('setPanel', a);
      let seed = 0; const img = (w, h) => { const x = document.createElement('canvas'); x.width = w; x.height = h; const t = x.getContext('2d'); t.fillStyle = `rgb(${++seed},90,200)`; t.fillRect(0, 0, w, h); return x.toDataURL('image/png'); };
      const o = { fake: await c({ colorKit: { guide: g, imageDataUrl: 'data:image/png;base64,' + btoa('this is not an image at all') } }) };
      try {
        IMAGE_LIMITS.maxBytes = 50; o.bytes = await c({ colorKit: { guide: g, imageDataUrl: img(60, 40) } }); Object.assign(IMAGE_LIMITS, save);
        IMAGE_LIMITS.maxSide = 100; o.side = await c({ colorKit: { guide: g, imageDataUrl: img(120, 40) } }); Object.assign(IMAGE_LIMITS, save);
        IMAGE_LIMITS.maxPixels = 1000; o.pixels = await c({ colorKit: { guide: g, imageDataUrl: img(60, 40) } }); Object.assign(IMAGE_LIMITS, save);
        o.du0 = undoStack.length - n0;
        // 極端に横長の絵を「全体を収める」で戻すと、範囲が絵よりずっと大きくなる。切り出しは画素数の上限（ここでは 400万）の内に収める
        IMAGE_LIMITS.maxPixels = 4e6;
        o.wide = await c({ colorKit: { guide: g, imageDataUrl: img(4000, 2) } });
        const L = state.panels.find(p => p.id === id).layers.find(x => x.colorKit), im = L && imgCache.get(L.src);
        o.crop = im ? [im.naturalWidth, im.naturalHeight] : [0, 0];
      } finally { Object.assign(IMAGE_LIMITS, save); }
      o.du = undoStack.length - n0;
      return o;
    }, { g, id: P3 });
    check(lim.fake.error?.code === 'IMAGE_DECODE_FAILED' && /画像の形式が分かりません/.test(lim.fake.error.message), '画像でない中身（data:image/png と名乗る文字）は断る（形式が分からない）', J(lim.fake));
    check(['bytes', 'side', 'pixels'].every(k => lim[k].error?.code === 'IMAGE_TOO_LARGE') && lim.du0 === 0, '容量・一辺・画素数の上限を超える絵は IMAGE_TOO_LARGE で断る（履歴は積まない）', J({ bytes: lim.bytes, side: lim.side, pixels: lim.pixels, du0: lim.du0 }));
    check(lim.wide.ok && lim.crop[0] * lim.crop[1] <= 4e6 && lim.crop[0] * lim.crop[1] > 3.5e6 && lim.du === 1, '極端に横長の絵：切り出しは画素数の上限の内に縮めて入れる', J({ wide: lim.wide, crop: lim.crop }));
  }

  console.log('--- D. 線を残して重ねる（乗算） ---');
  {
    // コマ3：赤一色を乗算で戻す → 線（黒）は黒のまま、白い所が赤
    await page.evaluate(id => KomaAPI.call('pages', { action: 'goto', index: 1 }), P3);
    const r = await page.evaluate(async id => KomaAPI.call('export', { what: 'colorkit', panelId: id }), P3);
    const fr = paint(r.guide, { bg: [230, 0, 0], name: 'red.png' });
    const m = await page.evaluate(async ({ g, u }) => KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u, blend: 'multiply' } }), { g: r.guide, u: dataUrlOf(fr) });
    check(m.ok && m.blend === 'multiply', '乗算で戻す', J(m));
    const b = await PANEL(P3);
    // 横縞（40 画素ごと・太さ 12）。コマの外接矩形に cover で拡大されるので、線の位置は state から計算する
    const rowsAt = await page.evaluate(id => { const i = state.panels.findIndex(p => p.id === id), p = state.panels[i], L = p.layers.find(x => x.kind === 'image' && !x.colorKit), b = bbox(panelShape(i));
      const r = layerDrawRect(b.x, b.y, b.w, b.h, L, 600, 600), k = r.h / 600, top = r.cy - r.h / 2;
      const lineY = top + 6 * k + Math.ceil((b.y + 20 - top) / (40 * k)) * 40 * k, whiteY = lineY + 26 * k; return { lineY, whiteY, x: b.x + b.w / 2 }; }, P3);
    const pts = J([[rowsAt.x, rowsAt.lineY, 1], [rowsAt.x, rowsAt.whiteY, 1]]);
    const isLine = c => c.every(v => v < 50), isRed = c => c[0] > 200 && c[1] < 40 && c[2] < 40;
    const okPair = (px) => isLine(px[0]) && isRed(px[1]);
    const png = py(PIX, await pagePng('m-png.png'), pts);
    check(okPair(png), 'PNG：線は黒のまま・白い所が塗りの色', J({ png, rowsAt }));
    // PDF：ページの画像（FlateDecode の RGB）を Python で取り出す
    const pdfFile = save('m.pdf', (await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', pages: [1], inline: true }))).dataUrl);
    const pdfPng = path.join(TMP, 'm-pdf.png');
    py(`
import sys, re, zlib, json
from PIL import Image
d = open(sys.argv[1], 'rb').read()
m = re.search(rb'/Width (\\d+) /Height (\\d+) /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length (\\d+) >>\\s*stream\\r?\\n', d)
w, h, n = int(m.group(1)), int(m.group(2)), int(m.group(3))
raw = zlib.decompress(d[m.end():m.end() + n]); Image.frombytes('RGB', (w, h), raw).save(sys.argv[2]); print(json.dumps([w, h]))`, pdfFile, pdfPng);
    const pdf = py(PIX, pdfPng, pts);
    check(okPair(pdf), 'PDF：同じ見た目', J(pdf));
    // 動くコマの HTML：開いて、絵が描かれたキャンバスを読む
    const html = save('m.html', (await page.evaluate(() => KomaAPI.call('export', { what: 'html', pages: [1], inline: true }))).dataUrl);
    const hp = await ctx.newPage();
    const herrs = collectPageErrors(hp);
    await hp.goto(pathToFileURL(html).href);
    await hp.waitForFunction(() => { const c = document.querySelector('canvas'); return c && c.width > 0; });
    await hp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shot = await hp.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
    await hp.close();
    const hpx = py(PIX, save('m-html.png', shot), pts);
    check(okPair(hpx) && herrs.length === 0, '動くコマの HTML：同じ見た目（層ごとの画像も乗算で重ねる）', J({ hpx, herrs }));
    // 動くコマの GIF（weak）：最初の1枚を Pillow で開く
    const gif = save('m.gif', (await page.evaluate(() => KomaAPI.call('export', { what: 'gif', moving: 'weak', inline: true }))).dataUrl);
    const gifPng = path.join(TMP, 'm-gif.png');
    py(`
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]); im.seek(0); im.convert('RGB').resize((1080, 1920), Image.BILINEAR).save(sys.argv[2]); print(json.dumps(im.size))`, gif, gifPng);   // GIF は縮めて書き出すので、ページの大きさに戻して読む
    const gpx = py(PIX, gifPng, pts);
    check(okPair(gpx.map(c => c)) || (gpx[0].every(v => v < 70) && gpx[1][0] > 180 && gpx[1][1] < 70), '動くコマの GIF：同じ見た目（256色に減色した誤差まで）', J(gpx));
    // そのまま重ねる（比べる）：線も赤で隠れる
    await page.evaluate(id => KomaAPI.call('setPanel', { panelId: id, layerAction: 'update', layerId: state.panels.find(p => p.id === id).layers.find(L => L.colorKit).id, layer: { blend: 'normal' } }), P3);
    const nrm = py(PIX, await pagePng('m-normal.png'), pts);
    check(isRed(nrm[0]) && isRed(nrm[1]), 'そのまま重ねる（layer の blend:normal に変えた）：線も塗りの色で隠れる', J(nrm));
    await page.evaluate(id => KomaAPI.call('setPanel', { panelId: id, layerAction: 'update', layerId: state.panels.find(p => p.id === id).layers.find(L => L.colorKit).id, layer: { blend: 'multiply' } }), P3);
    // 保存と読み込み・spec の往復で残る
    const keep = await page.evaluate(async id => {
      const pick = async () => (await KomaAPI.call('state', { detail: true })).panels.find(p => p.id === id).layers.find(L => L.colorKit) || null;
      const s = await KomaAPI.call('project', { action: 'save' });
      await KomaAPI.call('project', { action: 'clear' });
      const l = await KomaAPI.call('project', { action: 'load', data: s.data });
      const afterLoad = await pick();
      const spec = await KomaAPI.call('state', { format: 'spec', withImages: true });
      const sp = spec.spec || spec;
      const lay = sp.pages[0].panels.find(p => p.id === id).layers.find(L => L.colorKit);
      const ap = await KomaAPI.call('applySpec', sp);
      return { load: l.ok, afterLoad, specLayer: lay && { blend: lay.blend, colorKit: lay.colorKit }, ap: ap.ok, apErr: ap.error, afterSpec: await pick() };
    }, P3);
    check(keep.load && keep.afterLoad?.blend === 'multiply' && keep.afterLoad?.colorKit === true, '保存して読み込んでも、乗算と彩色の層の印が残る', J(keep));
    check(keep.specLayer?.blend === 'multiply' && keep.ap && keep.afterSpec?.blend === 'multiply' && keep.afterSpec?.colorKit === true, 'spec（state format:spec → applySpec）の往復でも残る', J(keep));
    const badBlend = await page.evaluate(async id => (await KomaAPI.call('setPanel', { panelId: id, layerAction: 'add', layer: { kind: 'image', src: state.panels[0].layers.find(L => L.kind === 'image').src, blend: 'screen' } })).error?.code, P3);
    check(badBlend === 'BAD_LAYER', '層の blend は normal か multiply だけ', badBlend);
  }

  if (outDir) {
    // 証跡：乗算の見え方（人形の線画・陰影・シルエット、白地の画像、透明な地の画像）
    fs.mkdirSync(outDir, { recursive: true });
    const shots = await page.evaluate(async () => {
      await KomaAPI.call('project', { action: 'clear' });
      const tp = await KomaAPI.call('applyTemplate', { templateId: 'v6', keepContent: false }); if (!tp.ok) throw new Error(JSON.stringify(tp));   // 6コマ（5種類を並べる）
      const ids = (await KomaAPI.call('state')).panels.map(p => p.id);
      const mk = (bg) => { const c = document.createElement('canvas'); c.width = 600; c.height = 600; const x = c.getContext('2d');
        if (bg) { x.fillStyle = bg; x.fillRect(0, 0, 600, 600); }
        x.lineWidth = 14; x.strokeStyle = state.ink; x.beginPath(); x.arc(300, 300, 200, 0, 7); x.moveTo(100, 520); x.lineTo(500, 520); x.stroke(); return c.toDataURL('image/png'); };
      const plan = [['line', ids[0]], ['shaded', ids[1]], ['silhouette', ids[2]]];
      for (const [mode, id] of plan) await KomaAPI.call('figure', { action: 'add', panelId: id, mode });
      await KomaAPI.call('setPanel', { panelId: ids[3], imageDataUrl: mk(state.paper) });
      await KomaAPI.call('setPanel', { panelId: ids[4], imageDataUrl: mk(null) });
      const r = await KomaAPI.call('export', { what: 'colorkit' });
      // 塗った絵：コマごとに違う色の縦の帯
      const g = r.guide, c = document.createElement('canvas'); c.width = g.image.w; c.height = g.image.h; const x = c.getContext('2d');
      ['#f9c74f', '#90be6d', '#f8961e', '#43aa8b', '#f94144', '#577590'].forEach((col, k, a) => { x.fillStyle = col; x.fillRect(k * c.width / a.length, 0, c.width / a.length + 1, c.height); });
      const u = c.toDataURL('image/png'), shot = async () => { const im = new Image(); im.src = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl; await im.decode(); return im; };
      // 左から：戻す前・線を残して重ねる（乗算）・そのまま重ねる。半分の大きさで横に並べる
      const ims = [await shot()];
      await KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u, blend: 'multiply' } }); ims.push(await shot());
      await KomaAPI.call('setPanel', { colorKit: { guide: g, imageDataUrl: u } }); ims.push(await shot());
      const W = PW() / 2, H = PH() / 2, o = document.createElement('canvas'); o.width = W * 3 + 40; o.height = H; const ox = o.getContext('2d');
      ox.fillStyle = state.paper; ox.fillRect(0, 0, o.width, o.height); ims.forEach((im, k) => ox.drawImage(im, k * (W + 20), 0, W, H));
      return { compare: o.toDataURL('image/png') };
    });
    for (const [k, v] of Object.entries(shots)) fs.writeFileSync(path.join(outDir, `w1-${k}.png`), Buffer.from(v.slice(v.indexOf(',') + 1), 'base64'));
    console.log('証跡を書き出しました: ' + outDir);
  }

  console.log('--- E. 画面 ---');
  {
    await page.evaluate(async () => { await KomaAPI.call('project', { action: 'clear' }); });
    const ids = await page.evaluate(async () => (await KomaAPI.call('state')).panels.map(p => p.id));
    await page.evaluate(async id => { const c = document.createElement('canvas'); c.width = 300; c.height = 300; const x = c.getContext('2d'); x.fillStyle = state.paper; x.fillRect(0, 0, 300, 300);
      await KomaAPI.call('setPanel', { panelId: id, imageDataUrl: c.toDataURL('image/png') }); state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); openPalette('pal-layer'); document.getElementById('ck-row').open = true; }, ids[0]);
    const ui = await page.evaluate(() => ({ aspect: [...document.querySelectorAll('#ck-aspect option')].map(o => o.value), visible: !!document.getElementById('ck-out').offsetWidth }));
    check(ui.visible && J(ui.aspect) === J(['', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16']), 'コマのパレットに「彩色の往復」の欄（縦横比の選択肢）', J(ui));
    await page.selectOption('#ck-scale', '2'); await page.selectOption('#ck-aspect', '3:2');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ck-out')]);
    const zf = path.join(TMP, 'ui.zip'); await dl.saveAs(zf);
    const z = unzip(zf, 'ui');
    check(/^komacut-colorkit-p1-/.test(dl.suggestedFilename()) && z.guide.scale === 2 && z.guide.aspect === '3:2' && z.guide.panels[0].id === ids[0], '「彩色用に書き出す」：選んだコマ・倍率・縦横比で ZIP を保存', J({ name: dl.suggestedFilename(), g: z.guide }));
    const gfile = path.join(TMP, 'guide.json'); fs.writeFileSync(gfile, J(z.guide));
    const pf = paint(z.guide, { name: 'ui-paint.png', size: [z.guide.image.w, Math.round(z.guide.image.h * 1.3)] });
    await page.selectOption('#ck-blend', 'multiply'); await page.selectOption('#ck-fit', 'cover');
    // 札のページでないページを開いていても、札のページを開いてから戻す
    await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'add' }); });
    await page.setInputFiles('#ck-file', [pf, gfile]);
    await page.waitForFunction(() => state.cur === 0 && state.panels[0].layers.some(L => L.colorKit));
    const got = await page.evaluate(() => ({ L: state.panels[0].layers.find(L => L.colorKit), msg: document.getElementById('msg').textContent }));
    check(got.L.blend === 'multiply' && /塗った絵を戻しました（1コマ）/.test(got.msg) && /縦横比が書き出したときと違います/.test(got.msg), '「塗った絵を戻す」：札のページを開いて、乗算・切り抜きで入れ、縦横比の違いを知らせる', J({ blend: got.L.blend, msg: got.msg }));
    await page.setInputFiles('#ck-file', [pf]);
    check(/guide\.json と塗った絵を一緒に選んでください/.test(await page.evaluate(() => document.getElementById('msg').textContent)), '絵だけ選んだら、札も一緒に選ぶよう案内する');
    // 英語の画面
    await page.evaluate(() => setLang('en'));
    await page.evaluate(async () => { while (I18N._raf) await new Promise(r => requestAnimationFrame(r)); });
    const en = await page.evaluate(() => ({ sum: document.querySelector('#ck-row summary').textContent, out: document.getElementById('ck-out').textContent, inn: document.getElementById('ck-in').textContent,
      opts: [...document.querySelectorAll('#ck-row option')].map(o => o.textContent), hint: document.querySelector('#ck-row p').textContent, m: t('✅ 塗った絵を戻しました（{n}コマ）') }));
    const JA = /[ぁ-ゖァ-ヺ一-龠]/;
    check(en.sum === 'Coloring round trip' && en.out === 'Export for coloring' && !JA.test(J(en)), '英語の画面：欄の文字に日本語が残らない', J(en));
    await page.evaluate(() => setLang('ja'));
  }

  console.log('--- F. CLI ---');
  {
    const CLI = path.join(root, 'tools', 'src', 'cli.mjs');
    const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-session.json') };
    const cli = (...a) => { try { return JSON.parse(execFileSync('node', [CLI, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)[0]); } catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : { raw: String(e.stdout || '') }; } };
    const out = path.join(TMP, 'cli.zip');
    const r1 = cli('export', '--what', 'colorkit', '--aspect', '16:9', '--scale', '2', '--out', out);
    const z = r1.ok ? unzip(out, 'cli') : null;
    check(r1.ok && r1.guide?.aspect === '16:9' && z && z.guide.scale === 2 && J(z.names) === J(['line.png', 'shape.png', 'guide.json']), 'koma export --what colorkit --aspect 16:9 --scale 2 --out *.zip（返り値に札）', J(r1));
    const r2 = cli('export', '--what', 'colorkit', '--out', path.join(TMP, 'cli.png'));
    check(r2.ok === false && r2.error?.code === 'BAD_OUT_EXT', '.zip 以外には書かない（BAD_OUT_EXT）', J(r2));
    const gj = path.join(TMP, 'cli-guide.json'); fs.writeFileSync(gj, J(z.guide));
    const r3 = cli('image', '--colorkit', gj, '--file', paint(z.guide, { name: 'cli-paint.png' }), '--blend', 'multiply');
    check(r3.ok && r3.panels?.length === z.guide.panels.length && r3.blend === 'multiply', 'koma image --colorkit guide.json --file 塗った絵.png --blend multiply', J(r3));
    // パスで渡す道も、画像の共通の検査（SEC-03）を通る：拡張子・読む前の容量はドライバ、中身の形式・一辺・画素数は画面の側
    const fakePng = path.join(TMP, 'fake.png'); fs.writeFileSync(fakePng, 'this is not an image at all');
    const txt = path.join(TMP, 'note.txt'); fs.writeFileSync(txt, 'hello');
    const huge = path.join(TMP, 'huge.png'); fs.writeFileSync(huge, ''); fs.truncateSync(huge, 31 * 1024 * 1024);
    const side = path.join(TMP, 'side.png'); py(`
import sys
from PIL import Image
Image.new('L', (12001, 1), 255).save(sys.argv[1]); print('{}')`, side);
    const v = { txt: cli('image', '--colorkit', gj, '--file', txt), fake: cli('image', '--colorkit', gj, '--file', fakePng),
      huge: cli('image', '--colorkit', gj, '--file', huge), side: cli('image', '--colorkit', gj, '--file', side) };
    check(v.txt.error?.code === 'BAD_FORMAT' && v.fake.error?.code === 'IMAGE_DECODE_FAILED' && /画像の形式が分かりません/.test(v.fake.error.message)
      && v.huge.error?.code === 'IMAGE_TOO_LARGE' && v.side.error?.code === 'IMAGE_TOO_LARGE' && /一辺/.test(v.side.error.message),
      'CLI：画像でないファイル（拡張子・中身）・容量・一辺の上限は断る', J(v));
    // 札と塗った絵のパスは、ふつうのファイルか・大きさを読む前に見て、上限までしか読まない（札は操作層の文字列1つの上限まで）。
    // フォルダ・FIFO は NOT_A_FILE（FIFO で待ち続けない）。断ったときは作品を変えない。
    // 時間切れは SIGKILL で止める（CLI は SIGTERM で後片付けをするので、読み込みで固まっていると終わらない）
    const cliT = (...a) => { try { return JSON.parse(execFileSync('node', [CLI, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000, killSignal: 'SIGKILL' }).match(/\{[\s\S]*\}/)[0]); }
      catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : { raw: String(e.stdout || ''), timedOut: e.code === 'ETIMEDOUT' || !!e.signal }; } };
    const okPaint = paint(z.guide, { name: 'cli-paint2.png' });
    const bigGuide = path.join(TMP, 'big-guide.json'); fs.writeFileSync(bigGuide, J({ ...z.guide, pad: 'x'.repeat(INPUT_LIMITS.strChars) }));
    const dirPng = path.join(TMP, 'folder.png'); fs.mkdirSync(dirPng, { recursive: true });
    const fifoGuide = path.join(TMP, 'fifo-guide.json'), fifoPng = path.join(TMP, 'fifo.png');
    execFileSync('mkfifo', [fifoGuide, fifoPng]);
    const before = cliT('state', '--detail').panels?.map(q => q.layers?.length);
    const g = { big: cliT('image', '--colorkit', bigGuide, '--file', okPaint), dir: cliT('image', '--colorkit', TMP, '--file', okPaint),
      fifo: cliT('image', '--colorkit', fifoGuide, '--file', okPaint), imgDir: cliT('image', '--colorkit', gj, '--file', dirPng), imgFifo: cliT('image', '--colorkit', gj, '--file', fifoPng) };
    const after = cliT('state', '--detail').panels?.map(q => q.layers?.length);
    check(g.big.error?.code === 'GUIDE_TOO_LARGE' && /上限 97KiB/.test(g.big.error.message) && g.dir.error?.code === 'NOT_A_FILE' && g.fifo.error?.code === 'NOT_A_FILE'
      && g.imgDir.error?.code === 'NOT_A_FILE' && g.imgFifo.error?.code === 'NOT_A_FILE' && J(before) === J(after) && Array.isArray(before),
      'CLI：上限を超える札は GUIDE_TOO_LARGE、フォルダ・FIFO の札と塗った絵は NOT_A_FILE（待ち続けない）。作品は変わらない', J({ g, before, after }));

    // MCP（本物の stdio のクライアント）：outPath に書き出した返り値の札と、塗った絵のパスで戻す
    const env2 = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
    for (const k of Object.keys(env2)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env2[k];
    const client = new Client({ name: 'colorkit', version: '1.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env: env2 }));
    try {
      const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content.find(x => x.type === 'text').text);
      const st = await call('state', {});
      const mz = path.join(TMP, 'mcp.zip');
      const e = await call('export', { what: 'colorkit', panelId: st.panels[0].id, aspect: '1:1', outPath: mz });
      check(e.ok && e.guide?.panels?.[0]?.id === st.panels[0].id && e.guide.aspect === '1:1' && fs.existsSync(mz), 'MCP：export colorkit を outPath に書き、返り値に札（panelId・aspect が届く）', J(e));
      const s = await call('setPanel', { colorKit: { guide: e.guide, imagePath: paint(e.guide, { name: 'mcp-paint.png' }), blend: 'multiply', fit: 'cover' } });
      check(s.ok && s.panels?.[0]?.panelId === st.panels[0].id && s.blend === 'multiply' && s.fit === 'cover', 'MCP：setPanel の colorKit に塗った絵のパス（imagePath）で戻す', J(s));
      const mv = { fake: await call('setPanel', { colorKit: { guide: e.guide, imagePath: fakePng } }), huge: await call('setPanel', { colorKit: { guide: e.guide, imagePath: huge } }),
        txt: await call('setPanel', { colorKit: { guide: e.guide, imagePath: txt } }) };
      check(mv.fake.error?.code === 'IMAGE_DECODE_FAILED' && mv.huge.error?.code === 'IMAGE_TOO_LARGE' && mv.txt.error?.code === 'BAD_FORMAT', 'MCP：画像でないファイル・容量の上限は断る', J(mv));
      const mg = await call('setPanel', { colorKit: { guide: bigGuide, imagePath: paint(e.guide, { name: 'mcp-paint2.png' }) } });
      check(mg.error?.code === 'GUIDE_TOO_LARGE', 'MCP：札を guide.json のパスで渡して上限を超えたら GUIDE_TOO_LARGE（読む前に断る）', J(mg));
      const l = (await call('state', { detail: true })).panels[0].layers.find(x => x.colorKit);
      const u1 = await call('setPanel', { panelId: st.panels[0].id, layerAction: 'update', layerId: l.id, layer: { blend: 'normal' } });
      const b1 = (await call('state', { detail: true })).panels[0].layers.find(x => x.colorKit).blend;
      const spec = await call('state', { format: 'spec' });
      const sp = spec.spec || spec; sp.pages[0].panels[0].layers.find(x => x.colorKit).blend = 'multiply';
      const ap = await call('applySpec', sp);
      const l2 = (await call('state', { detail: true })).panels[0].layers.find(x => x.colorKit);
      check(l?.blend === 'multiply' && u1.ok && b1 === undefined && ap.ok && l2?.blend === 'multiply' && l2.colorKit === true,
        'MCP：layer の blend の変更と、applySpec の層の blend・colorKit が届く（引数の形で落ちない）', J({ l, u1, b1, ap, l2 }));
    } finally { await client.close(); }
  }

  check(errs.length === 0, 'ページエラーなし', J(errs));
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて合格');
process.exit(failures ? 1 : 0);
