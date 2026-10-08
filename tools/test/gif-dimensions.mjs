// GIF dimensions: each side 1..65535 (16-bit). Reject before pixel work with BAD_GIF_SIZE.
// medianCut keeps explicit-maxColors contract; its hint must not promise omission defaults.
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
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { buildPalette, medianCut, encodeGIF, GIF_DIM_MAX } = core;
const out = process.env.KOMA_GIF_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-gif-dim-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

check(GIF_DIM_MAX === 65535, 'GIF_DIM_MAX is 65535', String(GIF_DIM_MAX));

// medianCut explicit-maxColors contract; hint must not promise omission.
try {
  medianCut([[0, 0, 0], [255, 255, 255]], undefined);
  check(false, 'medianCut rejects omitted maxColors', 'accepted');
} catch (e) {
  check(e.code === 'BAD_PALETTE_SIZE' && !!e.message && !!e.hint,
    'medianCut rejects omitted maxColors', e.code || e.message);
  check(!e.hint.includes('省略'), 'medianCut hint does not promise omission default', e.hint);
  check(e.hint.includes('明示'), 'medianCut hint asks for explicit value', e.hint);
}
// buildPalette omission still defaults to 256 (contract preserved).
try {
  const d = new Uint8ClampedArray(16 * 16 * 4).fill(128);
  const pal = buildPalette([d], 16, 16, null);
  check(pal.length >= 2 && pal.length <= 256, 'buildPalette null opts still defaults', `len=${pal.length}`);
  const pal2 = buildPalette([d], 16, 16, {});
  check(pal2.length >= 2, 'buildPalette empty opts still defaults');
} catch (e) { check(false, 'buildPalette omission defaults', e.code || e.message); }
try {
  buildPalette([new Uint8ClampedArray(16 * 16 * 4)], 16, 16, { max: 10000 });
  check(false, 'buildPalette invalid max hint mentions omission', 'accepted');
} catch (e) {
  check(e.code === 'BAD_PALETTE_SIZE' && e.hint.includes('省略'),
    'buildPalette invalid max hint mentions omission default', e.hint);
}

// w/h boundaries: reject before pixel work. Data lengths match so only the bound decides.
function dataFor(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = 200; d[i * 4 + 1] = 30; d[i * 4 + 2] = 30; d[i * 4 + 3] = 255; }
  return d;
}
const rejectCases = [
  [65536, 1, 'w=65536'], [1, 65536, 'h=65536'],
  [65537, 1, 'w=65537 wraps to 1 pre-fix'], [1, 65537, 'h=65537'],
  [100000, 100, 'w=100000'], [100, 100000, 'h=100000'],
  [0, 16, 'w=0'], [16, 0, 'h=0'], [-1, 16, 'w=-1'], [16, -1, 'h=-1'],
  [16.5, 16, 'w=16.5'], [16, 16.5, 'h=16.5'],
  [NaN, 16, 'w=NaN'], [16, NaN, 'h=NaN'],
  [Infinity, 16, 'w=Infinity'], [null, 16, 'w=null'], [16, '16', 'h=string'],
];
for (const [w, h, name] of rejectCases) {
  let data = null;
  if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 70000 && h <= 70000) data = dataFor(w, h);
  else data = dataFor(16, 16);
  try {
    // When w/h themselves are out of bound, the error must be BAD_GIF_SIZE even if data also mismatches.
    encodeGIF([{ data }], w, h, 7, null);
    check(false, `encodeGIF rejects ${name}`, 'accepted');
  } catch (e) {
    check(e.code === 'BAD_GIF_SIZE' && !!e.message && !!e.hint, `encodeGIF rejects ${name}`, e.code || e.message);
  }
}
// w/h checked before data length: huge w/h with tiny data still reports BAD_GIF_SIZE.
try {
  encodeGIF([{ data: dataFor(16, 16) }], 100000, 100000, 7, null);
  check(false, 'w/h checked before data length', 'accepted');
} catch (e) {
  check(e.code === 'BAD_GIF_SIZE', 'w/h checked before data length', e.code || e.message);
}

// Acceptance + independent Pillow decode for 65535 strips (no huge square allocated).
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
  assert actual==expected,('pixel mismatch',i)
print(json.dumps({'frames':im.n_frames,'width':w,'height':h,'pixels':'exact','delayMs':70,'loop':0}))
`;
const stripCases = [
  { name: 'w65535', w: 65535, h: 1, transparent: false },
  { name: 'h65535', w: 1, h: 65535, transparent: false },
  { name: 'w65535-t', w: 65535, h: 1, transparent: true },
];
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP' });
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  const browserInvalid = await page.evaluate(() => {
    const out = [];
    const codeOf = (fn) => { try { fn(); return 'accepted'; } catch (e) { return e.code || String(e); } };
    const d16 = new Uint8ClampedArray(16 * 16 * 4);
    out.push(codeOf(() => encodeGIF([{ data: d16 }], 65536, 1, 7, null)));
    out.push(codeOf(() => encodeGIF([{ data: d16 }], 1, 65536, 7, null)));
    try { medianCut([[0, 0, 0]], undefined); out.push('accepted'); }
    catch (e) { out.push(`${e.code}:${e.hint.includes('省略') ? 'mentions-omit' : 'no-omit'}`); }
    return out;
  });
  check(browserInvalid[0] === 'BAD_GIF_SIZE', 'browser rejects w=65536', browserInvalid[0]);
  check(browserInvalid[1] === 'BAD_GIF_SIZE', 'browser rejects h=65536', browserInvalid[1]);
  check(browserInvalid[2].startsWith('BAD_PALETTE_SIZE') && browserInvalid[2].endsWith('no-omit'),
    'browser medianCut hint has no omission promise', browserInvalid[2]);

  for (const c of stripCases) {
    const mk = (transparent) => {
      const d = new Uint8ClampedArray(c.w * c.h * 4);
      for (let i = 0; i < c.w * c.h; i++) {
        if (transparent && i % 5 === 0) { d[i * 4] = 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0; d[i * 4 + 3] = 0; }
        else { d[i * 4] = 200; d[i * 4 + 1] = 30; d[i * 4 + 2] = 30; d[i * 4 + 3] = 255; }
      }
      return d;
    };
    const datas = [mk(c.transparent), mk(c.transparent)];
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
          bytes = Buffer.from(await encodeGIF(datas.map(data => ({ data })), c.w, c.h, 7,
            c.transparent ? { transparent: true } : null).arrayBuffer());
          nodeBytes = bytes;
        } else {
          const b64 = await page.evaluate(async ({ w, h, transparent }) => {
            const d = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < w * h; i++) {
              if (transparent && i % 5 === 0) { d[i * 4] = 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0; d[i * 4 + 3] = 0; }
              else { d[i * 4] = 200; d[i * 4 + 1] = 30; d[i * 4 + 2] = 30; d[i * 4 + 3] = 255; }
            }
            const frames = [{ data: d }, { data: d.slice() }];
            const blob = encodeGIF(frames, w, h, 7, transparent ? { transparent: true } : null);
            const buf = new Uint8Array(await blob.arrayBuffer());
            let s = '';
            for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
            return btoa(s);
          }, { w: c.w, h: c.h, transparent: c.transparent });
          bytes = Buffer.from(b64, 'base64');
        }
        // Header must carry the full 16-bit dimension, not a wrapped value.
        check((bytes[6] | (bytes[7] << 8)) === c.w && (bytes[8] | (bytes[9] << 8)) === c.h,
          `${c.name}/${runtime}: header keeps ${c.w}x${c.h}`);
        const filename = path.join(out, `${c.name}-${runtime}.gif`);
        fs.writeFileSync(filename, bytes);
        const decoded = execFileSync('python3', ['-c', python, filename, String(c.w), String(c.h),
          c.transparent ? '1' : '0', ...raws], { encoding: 'utf8' }).trim();
        const dec = JSON.parse(decoded);   // Python 側は不一致なら止まる。通ったときの中身も確かめる
        check(dec.pixels === 'exact' && dec.width === c.w && dec.height === c.h && dec.frames === raws.length,
          `${c.name}/${runtime}: independent Pillow decode`, decoded);
        if (runtime === 'browser' && nodeBytes) check(bytes.equals(nodeBytes), `${c.name}: Node/browser bytes identical`);
      } catch (e) { check(false, `${c.name}/${runtime}`, e.message); }
    }
  }
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_GIF_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`GIF dimensions: ${failures} failures`); process.exitCode = failures ? 1 : 0;
