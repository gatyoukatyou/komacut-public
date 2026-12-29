/** トゲの吹き出し（爆発）の強弱と、白黒の紙面に合う描き文字2種。
 * A. トゲの形の関数：先と谷が交互に一周する。長いとげと短いとげが交互で、長さに揺れがある。谷は前より外（文字の周りに余白）。
 *    形は吹き出しの id から決まり、同じ id なら同じ形（保存→読み込みで変わらない）
 * B. 画素（Pillow）：台詞に合わせた自動の大きさで、灰色の地にトゲの吹き出しを描き、文字の枠のまわり（字の大きさの 0.18 倍）に
 *    輪郭の墨も外の地もかからない（余白がある）
 * C. 画素（Pillow）：描き文字の白抜き・筆書きは、黒と白だけで描く（色が無い）。筆書きは墨の字に白い縁、
 *    白抜きは白い字に墨の縁（横棒「ー」の線の真ん中が、筆書きは墨、白抜きは白）。どちらも字の上が前（右）へ倒れる
 * D. 命令と保存：balloon で新しい描き文字を選べる・知らない名前は断る（使える名前に新しい2つが入る）。
 *    読み込み→保存で吹き出しの項目が同じ（トゲの形のための項目は保存しない）
 * E. 名前の訳：7言語。英語の画面で描き文字の一覧に訳が出る
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/flash-fx-mono.mjs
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
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flash-fx-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const NEW_FX = ['hollow', 'brush'];

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

console.log('--- A. トゲの形の関数 ---');
{
  const shapes = [[300, 220, 'o-a1'], [260, 360, 'o-b2'], [180, 160, 'o-c3']];
  const r = await page.evaluate((shapes) => shapes.map(([w, h, id]) => {
    const o = { id, type: 'flash', x: 50, y: 40, w, h, size: 34, text: '' };
    const cx = o.x + w / 2, cy = o.y + h / 2, rx = w / 2, ry = h / 2;
    const p = flashPoints(o), q = flashPoints({ ...o }), moved = flashPoints({ ...o, x: o.x + 30, y: o.y - 20 }), other = flashPoints({ ...o, id: id + 'x' });
    const ang = p.map(([x, y]) => Math.atan2(y - cy, x - cx)), rad = p.map(([x, y]) => Math.hypot((x - cx) / rx, (y - cy) / ry));
    let turn = 0, mono = true;
    for (let i = 0; i < p.length; i++) { let d = ang[(i + 1) % p.length] - ang[i]; while (d <= -Math.PI) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI; if (d <= 0) mono = false; turn += d; }
    const peaks = rad.filter((_, i) => i % 2 === 0), valleys = rad.filter((_, i) => i % 2 === 1);
    const longs = peaks.filter((_, i) => i % 2 === 0), shorts = peaks.filter((_, i) => i % 2 === 1);
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    return { w, h, n: p.length, mono, turn: +(turn / (2 * Math.PI)).toFixed(3),
      alternate: p.every((_, i) => i % 2 === 0 ? rad[i] > Math.max(rad[(i + 1) % p.length], rad[(i - 1 + p.length) % p.length]) : true),
      same: JSON.stringify(p) === JSON.stringify(q), shifted: moved.every(([x, y], i) => Math.abs(x - p[i][0] - 30) < 1e-9 && Math.abs(y - p[i][1] + 20) < 1e-9),
      differs: JSON.stringify(other) !== JSON.stringify(p),
      longShort: +(mean(longs) / mean(shorts)).toFixed(3), spread: +(Math.max(...peaks) / Math.min(...peaks)).toFixed(3),
      valleyMin: +Math.min(...valleys).toFixed(3), peakMax: +Math.max(...peaks).toFixed(3) };
  }), shapes);
  for (const x of r) {
    const tag = `${x.w}×${x.h}`;
    check(x.n >= 24 && x.mono && Math.abs(x.turn - 1) < 1e-6 && x.alternate, `${tag}：先と谷が交互に、中心のまわりを1周する`, JSON.stringify(x));
    check(x.longShort >= 1.12 && x.spread >= 1.2, `${tag}：長いとげと短いとげが交互で、長さに揺れがある（長短の比 ${x.longShort}・最長/最短 ${x.spread}）`);
    check(x.valleyMin >= 0.7, `${tag}：谷は中心から半径の 0.7 倍より外（文字の周りに余白。前は 0.62）`, String(x.valleyMin));
    check(x.peakMax <= 1.45, `${tag}：とげの先は半径の 1.45 倍まで（箱から大きくはみ出さない）`, String(x.peakMax));
    check(x.same && x.shifted && x.differs, `${tag}：形は吹き出しの id から決まる（同じ id なら同じ形・動かせば同じだけ動く・id が違えば形も違う）`);
  }
}

console.log('--- B. 文字の周りの余白（Pillow） ---');
if (!havePillow) check(false, 'Pillow が無いので画素の試験を回せません（pip install pillow）');
else {
  const TEXTS = ['ドン！', '問答無用！\n武装解除だッ！', 'どこから\n見ても\n一輪の花だろ！', 'ワァァ', 'そっちは\n本物だろ\nォォ！！', '抜き身\nかッ！？', '間合いに入ったな\nワタリ！！\n返り討ちだッ！'];
  const MARGIN = 0.18;
  const r = await page.evaluate(({ TEXTS, MARGIN }) => {
    const cases = [];
    TEXTS.forEach((t, ti) => [false, true].forEach(vertical => ['straight', 'hand'].forEach(lineStyle => cases.push({ t, ti, vertical, lineStyle }))));
    const cell = 520, cols = 4, cv = document.createElement('canvas'); cv.width = cell * cols; cv.height = cell * Math.ceil(cases.length / cols);
    const c = cv.getContext('2d'); c.fillStyle = '#808080'; c.fillRect(0, 0, cv.width, cv.height);
    const rects = cases.map(({ t, ti, vertical, lineStyle }, k) => {
      const o = { id: `o-flash-${ti}`, type: 'flash', text: t, size: 30, lh: 145, vertical, lineStyle, font: 'sans', x: 0, y: 0, w: 10, h: 10, autoFit: true };
      autoFitSize(o);
      o.x = (k % cols) * cell + cell / 2 - o.w / 2; o.y = Math.floor(k / cols) * cell + cell / 2 - o.h / 2;
      const m = measureText(o);
      drawBalloon(c, { ...o, text: '' });   // 形と縁だけ（文字は描かない）
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2, g = o.size * MARGIN;
      return { tag: `${vertical ? '縦' : '横'}・${lineStyle}「${t.replace(/\n/g, '／')}」`, box: [cx - m.w / 2 - g, cy - m.h / 2 - g, cx + m.w / 2 + g, cy + m.h / 2 + g].map(Math.round) };
    });
    return { url: cv.toDataURL('image/png'), rects };
  }, { TEXTS, MARGIN });
  const file = path.join(tmp, 'margin.png'); fs.writeFileSync(file, Buffer.from(r.url.split(',')[1], 'base64'));
  const res = py(`
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('L'); boxes = json.loads(sys.argv[2])
out = []
for b in boxes:
    h = im.crop(tuple(b)).histogram()
    out.append({ 'ink': sum(h[:100]), 'gray': sum(h[100:200]), 'n': sum(h) })
print(json.dumps(out))
`, [file, JSON.stringify(r.rects.map(x => x.box))]);
  r.rects.forEach((x, i) => check(res[i].ink === 0 && res[i].gray === 0, `${x.tag}：文字の枠のまわり（字の 0.18 倍）は紙の色だけ（輪郭も外の地もかからない）`, JSON.stringify(res[i])));
}

console.log('--- C. 白黒の描き文字（Pillow） ---');
if (havePillow) {
  const r = await page.evaluate((NEW_FX) => {
    const cell = 420, T = ['ギラッ', '口', 'ー', '口'], cv = document.createElement('canvas'); cv.width = cell * NEW_FX.length * T.length; cv.height = 260;
    const c = cv.getContext('2d'); c.fillStyle = '#808080'; c.fillRect(0, 0, cv.width, cv.height);
    const boxes = [];
    NEW_FX.forEach((fx, i) => T.forEach((text, j) => {
      if (!FXSTYLES[fx]) { boxes.push(null); return; }
      // 傾きを見るので、回さずに描く（rot:0）。「口」は、傾けたもの（2つ目）と傾けないもの（4つ目）の、上下の中心のずれの差が傾き
      // （字の形そのものの左右の偏りを引く）。「ー」は線の真ん中の色を見る
      const o = { id: 'o-fx-' + fx, type: 'fx', fx, text, size: 90, rot: 0, x: 0, y: 0, w: 10, h: 10, autoFit: true };
      autoFitSize(o); const x0 = (i * T.length + j) * cell; o.x = x0 + cell / 2 - o.w / 2; o.y = 130 - o.h / 2;
      const st = FXSTYLES[fx], keep = st.skew; if (j === 3) st.skew = 0;
      drawFx(c, o); st.skew = keep; boxes.push([x0, 0, x0 + cell, 260]);
    }));
    return { url: cv.toDataURL('image/png'), boxes };
  }, NEW_FX);
  const file = path.join(tmp, 'fx.png'); fs.writeFileSync(file, Buffer.from(r.url.split(',')[1], 'base64'));
  const res = py(`
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB'); boxes = json.loads(sys.argv[2])
out = []
for b in boxes:
    if not b: out.append(None); continue
    c = im.crop(tuple(b)); px = list(c.getdata()); w, h = c.size
    chroma = max(max(p) - min(p) for p in px)
    black = sum(1 for p in px if max(p) < 60); white = sum(1 for p in px if min(p) > 230)
    # 墨（暗い所）の、行ごとの左右の中心。上の行ほど右なら、前へ倒れている（字の高さあたりの横のずれ）
    rows = []
    for y in range(h):
        xs = [x for x in range(w) if max(c.getpixel((x, y))) < 60]
        if len(xs) > 2: rows.append((y, sum(xs) / len(xs)))
    lean = 0
    if len(rows) > 10:
        n = len(rows); my = sum(r[0] for r in rows) / n; mx = sum(r[1] for r in rows) / n
        lean = -sum((r[0] - my) * (r[1] - mx) for r in rows) / (sum((r[0] - my) ** 2 for r in rows) or 1)
    # 灰色の地でない所の外接の箱の真ん中（横棒「ー」なら線の真ん中）の明るさ
    ink = [(x, y) for y in range(h) for x in range(w) if abs(c.getpixel((x, y))[0] - 128) > 20]
    mid = None
    if ink:
        xs = [p[0] for p in ink]; ys = [p[1] for p in ink]
        mid = max(c.getpixel(((min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2)))
    out.append({ 'chroma': chroma, 'black': black, 'white': white, 'lean': round(lean, 3), 'mid': mid })
print(json.dumps(out))
`, [file, JSON.stringify(r.boxes)]);
  NEW_FX.forEach((fx, i) => {
    const a = res[i * 4], b = res[i * 4 + 1], d = res[i * 4 + 2], u = res[i * 4 + 3];
    if (!a || !b || !d || !u) { check(false, `${fx}：描き文字の種類がある`); return; }
    check(a.chroma <= 24 && b.chroma <= 24 && d.chroma <= 24, `${fx}：黒と白だけで描く（色が無い）`, `色みの最大 ${a.chroma}・${b.chroma}・${d.chroma}`);
    const kind = a.black > 500 && a.white > 500 && (fx === 'hollow' ? d.mid > 230 : d.mid < 60);
    check(kind, `${fx}：${fx === 'hollow' ? '白い字に墨の縁' : '墨の字に白い縁'}`, `墨 ${a.black}・白 ${a.white}・「ー」の線の真ん中の明るさ ${d.mid}`);
    check(b.lean - u.lean >= 0.05, `${fx}：字の上が前（右）へ倒れる`, `傾き ${(b.lean - u.lean).toFixed(3)}（傾けたとき ${b.lean}・傾けないとき ${u.lean}）`);
  });
}

console.log('--- D. 命令と保存 ---');
{
  const r = await page.evaluate(async (NEW_FX) => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const fl = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'flash', text: '問答無用！' });
    const fx = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'fx', text: 'ギラッ' });
    const sets = [];
    for (const s of NEW_FX) sets.push((await KomaAPI.call('balloon', { action: 'set', balloonId: fx.balloonId, fxStyle: s })).ok);
    const bad = await KomaAPI.call('balloon', { action: 'set', balloonId: fx.balloonId, fxStyle: 'nosuchstyle' });
    const s1 = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: s1 });
    const s2 = (await KomaAPI.call('project', { action: 'save' })).data;
    const objs = d => JSON.parse(d).pages.map(p => p.objects);
    const o1 = JSON.parse(s1).pages[0].objects;
    return { sets, bad: { ok: bad.ok, code: bad.error && bad.error.code, hint: bad.error && bad.error.hint },
      last: (o1.find(o => o.type === 'fx') || {}).fx, same: JSON.stringify(objs(s1)) === JSON.stringify(objs(s2)),
      flashKeys: Object.keys(o1.find(o => o.type === 'flash') || {}).sort() };
  }, NEW_FX);
  check(r.sets.length === 2 && r.sets.every(Boolean) && r.last === 'brush', 'balloon set で白抜き・筆書き（hollow・brush）を選べる', JSON.stringify(r.sets));
  check(r.bad.ok === false && r.bad.code === 'BAD_FX' && NEW_FX.every(s => String(r.bad.hint).includes(s)), '知らない名前は断り、使える名前に新しい2つが入る', JSON.stringify(r.bad));
  check(r.same, '読み込み→保存で、吹き出しの項目が同じ');
  check(!r.flashKeys.some(k => /spike|flash|seed/i.test(k)), 'トゲの形のための項目は保存に足していない', r.flashKeys.join(','));
}

console.log('--- E. 名前の訳 ---');
{
  const want = { '白抜き': ['Outlined', '白字黑邊', '白字黑边', '흰 글자', 'Évidé', 'Hueco', 'Vazado'],
    '筆書き': ['Brush strokes', '毛筆字', '毛笔字', '붓글씨', 'Coups de pinceau', 'Pinceladas', 'Pinceladas'] };
  const r = await page.evaluate(async ({ want, NEW_FX }) => {
    const langs = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'];
    const dict = Object.fromEntries(Object.keys(want).map(k => [k, langs.map(l => (I18N[l] || {})[k])]));
    const labels = NEW_FX.map(id => FXSTYLES[id] && FXSTYLES[id].label);
    setLang('en');
    const tiles = [...document.querySelectorAll('#fx-styles .fxs span')].map(s => s.textContent);
    setLang('ja');
    return { dict, labels, tiles };
  }, { want, NEW_FX });
  check(JSON.stringify(r.labels) === JSON.stringify(Object.keys(want)), '描き文字の名前は 白抜き・筆書き', JSON.stringify(r.labels));
  for (const [k, v] of Object.entries(want)) check(JSON.stringify(r.dict[k]) === JSON.stringify(v), `「${k}」の訳が7言語にある`, JSON.stringify(r.dict[k]));
  check(['Outlined', 'Brush strokes'].every(s => r.tiles.includes(s)), '英語の画面で、描き文字の一覧に訳が出る', JSON.stringify(r.tiles));
}

check(errs.length === 0, 'ページのエラーが無い', errs.slice(0, 3).join(' / '));
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `FAILED ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
