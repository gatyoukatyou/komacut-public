/** #239 GIF の書き出しを速くする（色の対応は箱で候補を絞る・圧縮の辞書は数値の表）。出力は1バイトも変えない。
 * 比べる相手は、直す前（main 6bcc772）の paletteMapper・lzwEncode・encodeGIF をそのまま写したもの（lib/gif-before-239.mjs）。
 * A. paletteMapper：直す前と同じ番号を返す（箱の境目・同じ距離・重なる色・1色・256色・0〜255 の整数でない値）。覚える量は PALETTE_CACHE_MAX まで
 * B. lzwEncode：直す前と同じバイト列（辞書のやり直しが起きる長さ・同じ色の長い並び・1画素・型付き配列と普通の配列）
 * C. encodeGIF：直す前と同じ GIF のバイト列（写真調・少ない色・透過・1色・パレットがちょうど256色・小さい絵・半端な大きさ）
 * D. 写真調の絵で、直す前より3倍以上速い（Node とブラウザ。ブラウザは studio.html に組み込んだもの）
 * E. 写真調の GIF を Pillow で開くと、各画素が「一番近いパレットの色」になっている（別の実装での確認。Pillow が無ければこの節だけ SKIP）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/gif-fast-239.mjs
 *   直す前で確かめるときは KOMA_CORE=<main の src/core.mjs> KOMA_STUDIO=<main の studio.html> を付ける（D が落ちる）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { gifBefore239 } from './lib/gif-before-239.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { buildPalette, paletteMapper, lzwEncode, encodeGIF, PALETTE_CACHE_MAX } = core;
const before = gifBefore239(core);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const SPEED_MIN = 3;   // 直す前の何倍速ければよいか

// 絵を作る道具。ブラウザでも同じ絵を作るので、外の名前を使わない関数にする
function makeGifFrame(kind, w, h, seed) {
  const d = new Uint8ClampedArray(w * h * 4);
  let n = (seed * 2654435761) >>> 0 || 1;
  const rnd = () => { n ^= n << 13; n ^= n >>> 17; n ^= n << 5; return n >>> 0; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    if (kind === 'solid') { d[p] = 200; d[p + 1] = 30; d[p + 2] = 30; d[p + 3] = 255; continue; }
    if (kind === 'few') { const v = (x + y * 3 + seed) % 4; d[p] = v & 1 ? 255 : 0; d[p + 1] = v & 2 ? 255 : 0; d[p + 2] = v === 3 ? 255 : 0; d[p + 3] = 255; continue; }
    if (kind === 'exact256') {   // 4×4 の塊ごとに違う色。256色がちょうど同じ数ずつ
      const k = ((y >> 2) * (w >> 2) + (x >> 2) + seed) & 255;
      d[p] = k; d[p + 1] = (k * 37) & 255; d[p + 2] = 255 - ((k * 101) & 255); d[p + 3] = 255; continue;
    }
    // 写真調：なだらかな変化に揺らぎを足し、ほぼ毎画素が違う色になる
    const nz = rnd() % 17 - 8;
    d[p] = x * 255 / w + nz;
    d[p + 1] = y * 255 / h - nz / 2 + seed * 9;
    d[p + 2] = 128 + 100 * Math.sin((x + y + seed * 13) / 23) + (rnd() % 9 - 4);
    // 透過の絵は、透明（0）・境目（127 と 128）・不透明を混ぜる
    d[p + 3] = kind === 'photoClear' ? [0, 127, 128, 255][((x >> 3) + (y >> 3) + seed) % 4] : 255;
  }
  return d;
}
const gifBytes = async blob => Buffer.from(await blob.arrayBuffer());
const minTime = (fn, reps) => { let best = Infinity; for (let i = 0; i < reps; i++) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; };

// ---- A. paletteMapper ----
let seed = 239;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const photoDatas = [1, 2, 3].map(s => makeGifFrame('photo', 200, 150, s));
const palettes = {
  photo: buildPalette(photoDatas, 200, 150, null),
  photoClear: buildPalette(photoDatas, 200, 150, { max: 255, skipClear: true }),
  tieLattice: Array.from({ length: 256 }, (_, i) => [100 + 2 * (i & 7), 100 + 2 * ((i >> 3) & 7), 100 + 2 * (i >> 6)]),
  tieGrid: Array.from({ length: 256 }, (_, i) => [(i & 7) * 36, ((i >> 3) & 7) * 36, (i >> 6) * 85]),
  duplicates: (() => { const p = []; for (let i = 0; i < 200; i++) p.push([rnd() * 256 | 0, rnd() * 256 | 0, rnd() * 256 | 0]); for (let i = 0; i < 56; i++) p.splice(rnd() * p.length | 0, 0, p[rnd() * p.length | 0].slice()); return p; })(),
  cluster: Array.from({ length: 256 }, () => [120 + (rnd() * 12 | 0), 60 + (rnd() * 12 | 0), 200 + (rnd() * 12 | 0)]),
  one: [[17, 200, 3]],
  twoSame: [[9, 9, 9], [9, 9, 9]],
  boxEdges: [[0, 0, 0], [255, 255, 255], [0, 255, 0], [255, 0, 255], [15, 16, 15], [16, 15, 16], [31, 32, 47], [32, 31, 48]],
};
check(palettes.tieGrid.length === 256 && new Set(palettes.tieGrid.map(String)).size === 256, 'A: 256 distinct colors palette is prepared');
check(palettes.duplicates.length === 256, 'A: palette with duplicated colors has 256 entries', String(palettes.duplicates.length));
// 箱の境目（16 の倍数の前後）と箱の中ほどを、3つの軸すべてで組み合わせる
const axis = []; for (let k = 0; k < 16; k++) axis.push(16 * k, 16 * k + 7, 16 * k + 8, 16 * k + 15);
for (const [name, pal] of Object.entries(palettes)) {
  const now = paletteMapper(pal), was = before.paletteMapper(pal);
  let bad = null, n = 0;
  for (const r of axis) for (const g of axis) for (const b of axis) { n++; if (now(r, g, b) !== was(r, g, b) && !bad) bad = [r, g, b, now(r, g, b), was(r, g, b)]; }
  for (let i = 0; i < 100000 && !bad; i++) {
    const r = rnd() * 256 | 0, g = rnd() * 256 | 0, b = rnd() * 256 | 0; n++;
    if (now(r, g, b) !== was(r, g, b)) bad = [r, g, b, now(r, g, b), was(r, g, b)];
  }
  check(!bad, `A: paletteMapper ${name} (${pal.length} colors) matches before`, bad ? `rgb=${bad.slice(0, 3)} now=${bad[3]} before=${bad[4]}` : `${n} colors`);
  check(now.cache && now.cache.size <= PALETTE_CACHE_MAX, `A: paletteMapper ${name} memory stays bounded`, `size=${now.cache && now.cache.size} limit=${PALETTE_CACHE_MAX}`);
}
// 0〜255 の整数でない値。パレットは直す前と同じ答え。問いは直す前の「初めて聞いた色」と同じ答え（総当たり）
{
  const odd = [[0.5, 10, 20], [300, -4, 7], [128, 128, 128], [40, 40, 40]];
  const now = paletteMapper(odd), was = before.paletteMapper(odd);
  let ok = true;
  for (const r of axis) for (const g of [0, 9, 128, 255]) for (const b of [0, 20, 255]) if (now(r, g, b) !== was(r, g, b)) ok = false;
  check(ok, 'A: palette with non-byte values matches before');
  const queries = [[1.5, 2, 3], [-1, 0, 0], [256, 0, 0], [0, 300, 7], [NaN, 5, 5], [127.5, 128, 128]];
  for (const pal of [palettes.photo, odd]) {
    const m = paletteMapper(pal);
    const bad = queries.find(q => m(...q) !== before.paletteMapper(pal)(...q));
    check(!bad, `A: non-byte query matches before (${pal === odd ? 'odd' : 'photo'} palette)`, bad ? String(bad) : '');
  }
  // 壊れた色が混ざっていても、作る時には断らず、その色を見る問いで同じように止まる
  const broken = [[0, 0, 0], null];
  const errOf = f => { try { return 'ok:' + f(); } catch (e) { return e.constructor.name; } };
  check(errOf(() => paletteMapper(broken)(0, 0, 0)) === errOf(() => before.paletteMapper(broken)(0, 0, 0)), 'A: broken palette, exact hit is same as before');
  check(errOf(() => paletteMapper(broken)(5, 5, 5)) === errOf(() => before.paletteMapper(broken)(5, 5, 5)), 'A: broken palette, scan error is same as before', errOf(() => paletteMapper(broken)(5, 5, 5)));
}

// ---- B. lzwEncode ----
{
  const cases = [];
  for (const mcs of [2, 4, 8]) {
    const lim = 1 << mcs;
    for (const len of [1, 2, 3, 5000, 200000]) {
      const a = new Uint8Array(len); for (let i = 0; i < len; i++) a[i] = rnd() * lim | 0;
      cases.push([`random mcs=${mcs} len=${len}`, a, mcs]);
    }
    // 同じ色が長く続いたり、少しずつ変わったりする並び（写真や塗りに近い）
    const runs = new Uint8Array(300000); let v = 0;
    for (let i = 0; i < runs.length; i++) { if (rnd() < 0.05) v = rnd() * lim | 0; runs[i] = v; }
    cases.push([`runs mcs=${mcs}`, runs, mcs]);
  }
  cases.push(['all zero 300000', new Uint8Array(300000), 8]);
  cases.push(['plain array', Array.from({ length: 20000 }, () => rnd() * 256 | 0), 8]);
  for (const [name, idx, mcs] of cases) {
    const now = lzwEncode(idx, mcs), was = before.lzwEncode(idx, mcs);
    check(Array.isArray(now) && now.length === was.length && now.every((b, i) => b === was[i]), `B: lzwEncode ${name} matches before`, `${now.length} bytes`);
  }
}

// ---- C. encodeGIF ----
const gifCases = [
  { name: 'photo', kind: 'photo', w: 200, h: 150, n: 3 },
  { name: 'photo-transparent', kind: 'photoClear', w: 200, h: 150, n: 3, transparent: true },
  { name: 'few colors', kind: 'few', w: 64, h: 48, n: 2 },
  { name: 'few colors transparent', kind: 'few', w: 64, h: 48, n: 2, transparent: true },
  { name: 'one color', kind: 'solid', w: 40, h: 30, n: 2 },
  { name: 'exactly 256 colors', kind: 'exact256', w: 64, h: 64, n: 1, palette: 256 },
  { name: '1x1', kind: 'photo', w: 1, h: 1, n: 1 },
  { name: 'odd size', kind: 'photo', w: 37, h: 23, n: 2 },
];
const nodeGifs = {};
for (const c of gifCases) {
  const frames = Array.from({ length: c.n }, (_, i) => ({ data: makeGifFrame(c.kind, c.w, c.h, i + 1) }));
  if (c.palette) {
    const pal = buildPalette(frames.map(f => f.data), c.w, c.h, null);
    check(pal.length === c.palette && new Set(pal.map(String)).size === c.palette, `C: ${c.name} really has ${c.palette} palette colors`, String(pal.length));
  }
  const opts = c.transparent ? { transparent: true } : null;
  const now = await gifBytes(encodeGIF(frames, c.w, c.h, 7, opts));
  const was = await gifBytes(before.encodeGIF(frames, c.w, c.h, 7, opts));
  nodeGifs[c.name] = now;
  check(now.equals(was), `C: encodeGIF ${c.name} bytes match before`, `${now.length} bytes`);
}

// ---- D. 速さ（Node） ----
const speedFrames = [1, 2, 3, 4].map(s => ({ data: makeGifFrame('photo', 400, 300, s) }));
{
  encodeGIF(speedFrames.slice(0, 1), 400, 300, 7); before.encodeGIF(speedFrames.slice(0, 1), 400, 300, 7);   // 最適化が効くまで回してから測る
  const was = minTime(() => before.encodeGIF(speedFrames, 400, 300, 7), 3);
  const now = minTime(() => encodeGIF(speedFrames, 400, 300, 7), 3);
  check(was / now >= SPEED_MIN, `D: Node encodeGIF (photo 400x300x4) is ${SPEED_MIN}x faster than before`, `before=${was.toFixed(0)}ms now=${now.toFixed(0)}ms (${(was / now).toFixed(1)}x)`);
}

// ---- D・C. ブラウザ（studio.html に組み込んだもの） ----
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP' });
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.addScriptTag({ content: `window.makeGifFrame=${makeGifFrame.toString()};window.gifBefore239=${gifBefore239.toString()};` });
  const res = await page.evaluate(async ({ SPEED_MIN_REPS }) => {
    const toB64 = async blob => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const ref = window.gifBefore239({ buildPalette, GIF_PALETTE_MAX, PALETTE_CACHE_MAX, GIF_DIM_MAX });
    const enc = window.Studio.encodeGIF;
    const frames = [1, 2, 3].map(s => ({ data: window.makeGifFrame('photo', 200, 150, s) }));
    const clearFrames = [1, 2, 3].map(s => ({ data: window.makeGifFrame('photoClear', 200, 150, s) }));
    const out = {
      photo: await toB64(enc(frames, 200, 150, 7, null)),
      photoBefore: await toB64(ref.encodeGIF(frames, 200, 150, 7, null)),
      clear: await toB64(enc(clearFrames, 200, 150, 7, { transparent: true })),
    };
    const speed = [1, 2, 3, 4].map(s => ({ data: window.makeGifFrame('photo', 400, 300, s) }));
    enc(speed.slice(0, 1), 400, 300, 7); ref.encodeGIF(speed.slice(0, 1), 400, 300, 7);
    const minTime = fn => { let best = Infinity; for (let i = 0; i < SPEED_MIN_REPS; i++) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; };
    out.was = minTime(() => ref.encodeGIF(speed, 400, 300, 7));
    out.now = minTime(() => enc(speed, 400, 300, 7));
    return out;
  }, { SPEED_MIN_REPS: 3 });
  const b = k => Buffer.from(res[k], 'base64');
  check(b('photo').equals(b('photoBefore')), 'C: browser encodeGIF photo bytes match before');
  check(b('photo').equals(nodeGifs.photo), 'C: browser and Node photo bytes identical');
  check(b('clear').equals(nodeGifs['photo-transparent']), 'C: browser and Node transparent photo bytes identical');
  check(res.was / res.now >= SPEED_MIN, `D: browser encodeGIF (photo 400x300x4) is ${SPEED_MIN}x faster than before`, `before=${res.was.toFixed(0)}ms now=${res.now.toFixed(0)}ms (${(res.was / res.now).toFixed(1)}x)`);
  check(errs.length === 0, 'browser: no page errors or warnings', errs.join(' | '));
} catch (e) {
  check(false, 'browser', e.message);
} finally {
  if (browser) await browser.close();
}

// ---- E. Pillow で開いて、各画素が一番近いパレットの色か（別の実装での確認） ----
let pillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { pillow = false; }   // 無い環境ではこの節だけ飛ばす（SKIP と出す）
if (!pillow) console.log('SKIP E: Pillow decode (Pillowなし)');
else {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-gif-fast-'));
  const python = String.raw`
import sys,json
from PIL import Image
filename,w,h,*raw=sys.argv[1:]
w,h=int(w),int(h)
im=Image.open(filename)
assert im.size==(w,h),im.size
assert im.n_frames==len(raw),im.n_frames
for i,f in enumerate(raw):
  im.seek(i)
  actual=im.convert('RGBA').tobytes()
  expected=open(f,'rb').read()
  if actual!=expected:
    k=next(j for j in range(len(actual)) if actual[j]!=expected[j])//4
    raise SystemExit('pixel mismatch frame %d pixel %d got %s want %s'%(i,k,tuple(actual[k*4:k*4+4]),tuple(expected[k*4:k*4+4])))
print(json.dumps({'frames':im.n_frames,'pixels':'exact'}))
`;
  try {
    for (const c of gifCases.filter(c => c.kind === 'photo' || c.kind === 'photoClear')) {
      const datas = Array.from({ length: c.n }, (_, i) => makeGifFrame(c.kind, c.w, c.h, i + 1));
      const pal = buildPalette(datas, c.w, c.h, c.transparent ? { max: 255, skipClear: true } : null);
      // 期待する画素は、この試験の中の素朴な総当たりで決める（同じ距離なら番号の小さい色）
      const raws = datas.map((d, fi) => {
        const want = new Uint8Array(d.length);
        for (let p = 0; p < d.length; p += 4) {
          if (c.transparent && d[p + 3] < 128) continue;   // 透明は (0,0,0,0)
          let bd = Infinity, bi = 0;
          pal.forEach((q, i) => { const e = (d[p] - q[0]) ** 2 + (d[p + 1] - q[1]) ** 2 + (d[p + 2] - q[2]) ** 2; if (e < bd) { bd = e; bi = i; } });
          want[p] = pal[bi][0]; want[p + 1] = pal[bi][1]; want[p + 2] = pal[bi][2]; want[p + 3] = 255;
        }
        const f = path.join(out, `${c.kind}-${c.w}x${c.h}-${fi}.rgba`); fs.writeFileSync(f, want); return f;
      });
      const gif = path.join(out, `${c.kind}-${c.w}x${c.h}.gif`); fs.writeFileSync(gif, nodeGifs[c.name]);
      try {
        const r = JSON.parse(execFileSync('python3', ['-c', python, gif, String(c.w), String(c.h), ...raws], { encoding: 'utf8' }).trim());
        check(r.pixels === 'exact' && r.frames === c.n, `E: Pillow decodes ${c.name} to the nearest palette colors`);
      } catch (e) { check(false, `E: Pillow decodes ${c.name} to the nearest palette colors`, String(e.stderr || e.message).trim().split('\n').pop()); }
    }
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}

console.log(`GIF fast (#239): ${failures} failures`); process.exitCode = failures ? 1 : 0;
