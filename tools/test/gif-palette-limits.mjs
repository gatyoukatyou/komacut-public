// H-8: palette max validation, bounded cache, encodeGIF validation.
// Pillow independently decodes valid GIFs; invalid inputs are rejected before heavy work.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const coreUrl = pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href;
const core = await import(coreUrl);
const { buildPalette, medianCut, paletteMapper, encodeGIF, GIF_PALETTE_MAX, PALETTE_CACHE_MAX } = core;
const out = process.env.KOMA_GIF_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-gif-palette-'));
fs.mkdirSync(out, { recursive: true });
// Pillow is required for independent decode; missing is a failure, not a skip.
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

function mkData(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a] = fn(i);
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a === undefined ? 255 : a;
  }
  return d;
}
const fewColors = (i) => { const v = i % 4; return v === 0 ? [255, 0, 0] : v === 1 ? [0, 255, 0] : v === 2 ? [0, 0, 255] : [255, 255, 0]; };
const solidRed = () => [200, 30, 30];

const W = 32, H = 24;
const dFew = mkData(W, H, fewColors);
const dSolid = mkData(W, H, solidRed);

// 1. Constants are sane and bounded.
check(GIF_PALETTE_MAX === 256, 'GIF_PALETTE_MAX is 256');
check(Number.isInteger(PALETTE_CACHE_MAX) && PALETTE_CACHE_MAX >= 1024 && PALETTE_CACHE_MAX <= 16384,
  'PALETTE_CACHE_MAX is bounded (1024..16384)', String(PALETTE_CACHE_MAX));

// 2. Valid max values are accepted; defaults preserved.
for (const [opts, expectMax, name] of [
  [null, 256, 'null opts defaults to 256'],
  [undefined, 256, 'undefined opts defaults to 256'],
  [{}, 256, 'empty opts defaults to 256'],
  [{ max: 1 }, 2, 'max 1 accepted (padded to 2)'],
  [{ max: 2 }, 2, 'max 2 accepted'],
  [{ max: 255 }, 255, 'max 255 accepted'],
  [{ max: 256 }, 256, 'max 256 accepted'],
]) {
  try {
    const pal = buildPalette([dFew], W, H, opts);
    const okLen = pal.length >= 2 && pal.length <= expectMax;
    check(okLen, `buildPalette valid ${name}`, `len=${pal.length}`);
  } catch (e) { check(false, `buildPalette valid ${name}`, e.code || e.message); }
}

// 3. Invalid max values are rejected before heavy work with machine-readable code.
const invalidMax = [0, -1, 257, 300, 1000, 10000, 256.5, NaN, Infinity, -Infinity, null, '256', '96', true, false, {}, []];
for (const v of invalidMax) {
  try {
    buildPalette([dFew], W, H, { max: v });
    check(false, `buildPalette rejects max=${String(v)}`, 'accepted');
  } catch (e) {
    check(e.code === 'BAD_PALETTE_SIZE' && !!e.message && !!e.hint,
      `buildPalette rejects max=${String(v)}`, e.code || e.message);
  }
}
// Rejection happens before sampling: invalid max with null data still gives BAD_PALETTE_SIZE.
try {
  buildPalette(null, W, H, { max: 10000 });
  check(false, 'buildPalette validates max before sampling', 'accepted');
} catch (e) {
  check(e.code === 'BAD_PALETTE_SIZE', 'buildPalette validates max before sampling', e.code || e.message);
}
// medianCut direct validation.
for (const v of [0, -1, 257, 1000, 256.5, NaN, '256', null]) {
  try {
    medianCut([[0, 0, 0], [255, 255, 255]], v);
    check(false, `medianCut rejects maxColors=${String(v)}`, 'accepted');
  } catch (e) {
    check(e.code === 'BAD_PALETTE_SIZE' && !!e.hint, `medianCut rejects maxColors=${String(v)}`, e.code || e.message);
  }
}
try {
  const r = medianCut([[0, 0, 0], [255, 255, 255]], 2);
  check(Array.isArray(r) && r.length <= 2, 'medianCut accepts maxColors=2');
} catch (e) { check(false, 'medianCut accepts maxColors=2', e.code || e.message); }

// 4. paletteMapper validation and bounded cache.
for (const [pal, name, shouldReject] of [
  [[], 'empty palette', true],
  [null, 'null palette', true],
  [new Array(257).fill([0, 0, 0]), '257 colors', true],
  [[[0, 0, 0]], '1 color', false],
  [[[0, 0, 0], [255, 255, 255]], '2 colors', false],
]) {
  try {
    paletteMapper(pal);
    check(!shouldReject, `paletteMapper ${name} ${shouldReject ? 'rejected' : 'accepted'}`);
  } catch (e) {
    check(shouldReject && e.code === 'BAD_PALETTE_SIZE' && !!e.hint, `paletteMapper ${name} rejected`, e.code || e.message);
  }
}
// Cache stays bounded and eviction preserves nearest-color output.
{
  const pal = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
  const m = paletteMapper(pal);
  const N = PALETTE_CACHE_MAX + 4000;
  for (let i = 0; i < N; i++) m(i & 255, (i >> 8) & 255, (i * 13) & 255);
  check(m.cache && m.cache.size <= PALETTE_CACHE_MAX, 'paletteMapper cache stays bounded', `size=${m.cache && m.cache.size} limit=${PALETTE_CACHE_MAX}`);
  const ref = (r, g, b) => {
    let bd = Infinity, idx = 0;
    for (let i = 0; i < pal.length; i++) {
      const dr = r - pal[i][0], dg = g - pal[i][1], db = b - pal[i][2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; idx = i; }
    }
    return idx;
  };
  let ok = true;
  for (let i = 0; i < N; i++) {
    const r = i & 255, g = (i >> 8) & 255, b = (i * 13) & 255;
    if (m(r, g, b) !== ref(r, g, b)) { ok = false; break; }
  }
  check(ok, 'bounded cache preserves nearest-color output');
}

// 5. encodeGIF validation (before heavy work).
for (const [frames, w, h, code, name] of [
  [[], 16, 16, 'BAD_GIF_FRAMES', 'empty frames'],
  [null, 16, 16, 'BAD_GIF_FRAMES', 'null frames'],
  [[{ data: mkData(16, 16, fewColors) }], 0, 16, 'BAD_GIF_SIZE', 'w=0'],
  [[{ data: mkData(16, 16, fewColors) }], -1, 16, 'BAD_GIF_SIZE', 'w=-1'],
  [[{ data: mkData(16, 16, fewColors) }], 16.5, 16, 'BAD_GIF_SIZE', 'w=16.5'],
  [[{ data: mkData(16, 16, fewColors) }], 16, NaN, 'BAD_GIF_SIZE', 'h=NaN'],
  [[{ data: new Uint8ClampedArray(10) }], 16, 16, 'BAD_GIF_FRAMES', 'data length mismatch'],
]) {
  try {
    encodeGIF(frames, w, h, 7, null);
    check(false, `encodeGIF rejects ${name}`, 'accepted');
  } catch (e) {
    check(e.code === code && !!e.message && !!e.hint, `encodeGIF rejects ${name}`, e.code || e.message);
  }
}

// 6. Valid encodeGIF outputs verified independently with Pillow (Node + browser).
const python = String.raw`
import sys,json
from PIL import Image
filename,w,h,transparent,*raw=sys.argv[1:]
w,h=int(w),int(h)
transparent=transparent=='1'
im=Image.open(filename)
assert im.size==(w,h),im.size
assert im.n_frames==len(raw),im.n_frames
assert im.info.get('loop')==0,im.info
for i,f in enumerate(raw):
  im.seek(i)
  assert im.info.get('duration')==70,im.info
  actual=im.convert('RGBA').tobytes()
  expected=open(f,'rb').read()
  assert actual==expected,('pixel mismatch',i,len(actual),len(expected))
print(json.dumps({'frames':im.n_frames,'width':w,'height':h,'pixels':'exact','delayMs':70,'loop':0,'transparent':transparent}))
`;
function caseFrames(kind) {
  if (kind === 'solid') return [mkData(W, H, solidRed), mkData(W, H, solidRed)];
  if (kind === 'few') return [mkData(W, H, fewColors), mkData(W, H, fewColors)];
  // transparent: checker with alpha 0 holes; opaque colors are few so exact match holds.
  const fn = (i) => {
    const x = i % W, y = (i / W) | 0;
    if ((x + y) % 5 === 0) return [0, 0, 0, 0];
    return fewColors(i);
  };
  return [mkData(W, H, fn), mkData(W, H, fn)];
}
const gifCases = [
  { name: 'solid-opaque', kind: 'solid', transparent: false },
  { name: 'few-opaque', kind: 'few', transparent: false },
  { name: 'few-transparent', kind: 'transparent', transparent: true },
];
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP' });
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  // Browser-side validation mirrors Node (same inlined core).
  const browserInvalid = await page.evaluate(() => {
    const out = [];
    const tryCode = (fn) => { try { fn(); return 'accepted'; } catch (e) { return e.code || String(e); } };
    const d = new Uint8ClampedArray(16 * 16 * 4);
    out.push(tryCode(() => buildPalette([d], 16, 16, { max: 10000 })));
    out.push(tryCode(() => medianCut([[0, 0, 0]], 257)));
    out.push(tryCode(() => paletteMapper([])));
    out.push(tryCode(() => encodeGIF([], 16, 16, 7, null)));
    out.push(tryCode(() => encodeGIF([{ data: d }], 0, 16, 7, null)));
    const m = paletteMapper([[0, 0, 0], [255, 255, 255]]);
    for (let i = 0; i < 8000; i++) m(i & 255, (i >> 8) & 255, (i * 13) & 255);
    out.push(m.cache.size <= 4096 ? 'bounded' : 'unbounded:' + m.cache.size);
    return out;
  });
  check(browserInvalid[0] === 'BAD_PALETTE_SIZE', 'browser buildPalette rejects max=10000', browserInvalid[0]);
  check(browserInvalid[1] === 'BAD_PALETTE_SIZE', 'browser medianCut rejects 257', browserInvalid[1]);
  check(browserInvalid[2] === 'BAD_PALETTE_SIZE', 'browser paletteMapper rejects empty', browserInvalid[2]);
  check(browserInvalid[3] === 'BAD_GIF_FRAMES', 'browser encodeGIF rejects empty frames', browserInvalid[3]);
  check(browserInvalid[4] === 'BAD_GIF_SIZE', 'browser encodeGIF rejects w=0', browserInvalid[4]);
  check(browserInvalid[5] === 'bounded', 'browser paletteMapper cache bounded', browserInvalid[5]);

  for (const c of gifCases) {
    const datas = caseFrames(c.kind);
    const raws = datas.map((d, i) => {
      const name = path.join(out, `${c.name}-${i}.rgba`);
      fs.writeFileSync(name, d);
      return name;
    });
    let nodeBytes = null;
    for (const runtime of ['node', 'browser']) {
      try {
        let bytes;
        if (runtime === 'node') {
          const frames = datas.map(data => ({ data }));
          bytes = Buffer.from(await encodeGIF(frames, W, H, 7, c.transparent ? { transparent: true } : null).arrayBuffer());
          nodeBytes = bytes;
        } else {
          const payload = await page.evaluate(async ({ W, H, kind, transparent }) => {
            const mk = (fnSrc) => {
              const fn = eval(`(${fnSrc})`);
              const d = new Uint8ClampedArray(W * H * 4);
              for (let i = 0; i < W * H; i++) {
                const [r, g, b, a] = fn(i, W);
                d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a === undefined ? 255 : a;
              }
              return d;
            };
            const few = (i) => { const v = i % 4; return v === 0 ? [255, 0, 0] : v === 1 ? [0, 255, 0] : v === 2 ? [0, 0, 255] : [255, 255, 0]; };
            const solid = () => [200, 30, 30];
            const trans = (i, Wd) => {
              const x = i % Wd, y = (i / Wd) | 0;
              if ((x + y) % 5 === 0) return [0, 0, 0, 0];
              return few(i);
            };
            const fn = kind === 'solid' ? solid : kind === 'few' ? few : trans;
            const datas = [{ data: mk(fn.toString()) }, { data: mk(fn.toString()) }];
            const blob = encodeGIF(datas, W, H, 7, transparent ? { transparent: true } : null);
            const buf = new Uint8Array(await blob.arrayBuffer());
            let s = '';
            for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
            return btoa(s);
          }, { W, H, kind: c.kind, transparent: c.transparent });
          bytes = Buffer.from(payload, 'base64');
        }
        const filename = path.join(out, `${c.name}-${runtime}.gif`);
        fs.writeFileSync(filename, bytes);
        const decoded = execFileSync('python3', ['-c', python, filename, String(W), String(H), c.transparent ? '1' : '0', ...raws], { encoding: 'utf8' }).trim();
        const dec = JSON.parse(decoded);   // Python 側は不一致なら止まる。通ったときの中身も確かめる
        check(dec.pixels === 'exact' && dec.width === W && dec.height === H && dec.frames === raws.length && dec.transparent === !!c.transparent,
          `${c.name}/${runtime}: independent Pillow decode`, decoded);
        if (runtime === 'browser' && nodeBytes) check(bytes.equals(nodeBytes), `${c.name}: Node/browser bytes identical`);
      } catch (e) { check(false, `${c.name}/${runtime}`, e.message); }
    }
  }
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_GIF_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`GIF palette limits: ${failures} failures`); process.exitCode = failures ? 1 : 0;
