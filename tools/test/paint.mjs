// #33 Stage A: hand-draw paint op (GUI + op layer share rasterizePaintOps).
// Validation bounds, resend/concurrency/conflict/Undo discipline, eviction,
// transparent PNG via Pillow, GUI flows (JA/EN, modes, narrow), CLI/MCP, spec roundtrip.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { validatePaintArgs, rasterizePaintOps, planStockEvict, paintInputKey,
  clipSegToBox, estimatePaintCover, thinStrokePoints, checkImageDims,
  PAINT_MAX_OPS, PAINT_MAX_POINTS, PAINT_WIDTH_MAX, PAINT_DIM_MAX, PAINT_MAX_COVER,
  STOCK_MAX_COUNT, STOCK_MAX_CHARS } = core;
const out = process.env.KOMA_PAINT_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-paint-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const goodOp = () => ({ tool: 'pen', points: [[1, 1], [8, 8]], color: '#ff0000', widthPx: 4 });
const goodArgs = (over = {}) => ({ requestId: 'r-' + Math.floor(Math.random() * 1e9), image: { w: 32, h: 32 }, ops: [goodOp()], ...over });

// ---- A. core validation bounds (Node, no browser, no big allocations) ----
{
  const v = (a) => validatePaintArgs(a);
  check(!v(null).ok && v(null).code === 'BAD_PAINT_OPS', 'reject null args');
  check(v({ ...goodArgs(), requestId: '' }).code === 'BAD_REQUEST_ID', 'reject empty requestId');
  check(v({ ...goodArgs(), requestId: 'x'.repeat(129) }).code === 'BAD_REQUEST_ID', 'reject long requestId');
  check(v({ ...goodArgs(), pressure: 0.5 }).code === 'PRESSURE_UNSUPPORTED', 'reject top-level pressure');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), pressure: 0.5 }] }).code === 'PRESSURE_UNSUPPORTED', 'reject per-op pressure');
  check(v({ ...goodArgs(), image: { assetId: 'a1', w: 8, h: 8 } }).code === 'BAD_PAINT_IMAGE', 'reject assetId+w/h');
  check(v({ ...goodArgs(), image: { w: 0, h: 8 } }).code === 'BAD_PAINT_IMAGE', 'reject w=0');
  check(v({ ...goodArgs(), image: { w: 2049, h: 8 } }).code === 'BAD_PAINT_IMAGE', 'reject w=2049');
  check(v({ ...goodArgs(), image: { w: 16.5, h: 8 } }).code === 'BAD_PAINT_IMAGE', 'reject float w');
  check(v({ ...goodArgs(), ops: [] }).code === 'BAD_PAINT_OPS', 'reject empty ops');
  check(v({ ...goodArgs(), ops: new Array(200).fill(goodOp()) }).ok, 'accept 200 ops');
  check(v({ ...goodArgs(), ops: new Array(201).fill(goodOp()) }).code === 'BAD_PAINT_OPS', 'reject 201 ops');
  const many = []; for (let i = 0; i < 2000; i++) many.push([i % 32, (i / 32) | 0]);
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), points: many }] }).ok, 'accept 2000 points');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), points: [...many, [0, 0]] }] }).code === 'BAD_PAINT_POINTS', 'reject 2001 points');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), points: [[0, NaN]] }] }).code === 'BAD_PAINT_POINTS', 'reject NaN point');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), color: 'red' }] }).code === 'BAD_PAINT_COLOR', 'reject bad color');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), widthPx: 0 }] }).code === 'BAD_PAINT_WIDTH', 'reject width 0');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), widthPx: 129 }] }).code === 'BAD_PAINT_WIDTH', 'reject width 129');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), tip: 'spray' }] }).code === 'BAD_PAINT_TIP', 'reject bad tip');
  check(v({ ...goodArgs(), ops: [{ tool: 'airbrush' }] }).code === 'BAD_PAINT_OP', 'reject bad tool');
  check(v({ ...goodArgs(), ops: [{ tool: 'fill', at: [1, 1], color: '#00ff00' }] }).ok, 'accept fill op');
  check(v({ ...goodArgs(), ops: [{ tool: 'fill', color: '#00ff00' }] }).code === 'BAD_PAINT_POINTS', 'reject fill without at');
  // determinism: same input pixels twice
  const mk = () => new Uint8ClampedArray(32 * 32 * 4);
  const ops = [{ tool: 'pen', points: [[2, 2], [20, 20]], color: '#ff0000', widthPx: 5, tip: 'round' },
               { tool: 'fill', at: [0, 0], color: '#0000ff', tolerance: 32 }];
  const p1 = rasterizePaintOps(mk(), 32, 32, JSON.parse(JSON.stringify(ops)));
  const p2 = rasterizePaintOps(mk(), 32, 32, JSON.parse(JSON.stringify(ops)));
  check(Buffer.from(p1).equals(Buffer.from(p2)) && p1.some((x) => x !== 0), 'rasterize is deterministic');
  // intentional erase replay on updated pixels converges (binary stamps)
  const e1 = rasterizePaintOps(Uint8ClampedArray.from(p1), 32, 32,
    [{ tool: 'erase', points: [[2, 2], [20, 20]], widthPx: 5, tip: 'round' }]);
  const e2 = rasterizePaintOps(Uint8ClampedArray.from(e1), 32, 32,
    [{ tool: 'erase', points: [[2, 2], [20, 20]], widthPx: 5, tip: 'round' }]);
  check(Buffer.from(e1).equals(Buffer.from(e2)), 'erase replay converges');
  // capacity planning uses data-URL char units, no state mutation here
  check(planStockEvict(['a'], [100], 200).ok && planStockEvict(['a'], [100], 200).evict.length === 0, 'capacity fit plans no eviction');
  const full = planStockEvict(new Array(30).fill(0).map((_, i) => 'a' + i), new Array(30).fill(100), 200);
  check(full.ok && full.evict.length === 1 && full.evict[0] === 'a0', 'count overflow evicts oldest');
  check(planStockEvict(['a'], [100], STOCK_MAX_CHARS + 1).code === 'STOCK_FULL', 'single oversize rejected');
  check(paintInputKey({ image: { w: 1, h: 1 }, ops: [], prompt: '' }) !==
        paintInputKey({ image: { w: 1, h: 1 }, ops: [], prompt: 'x' }), 'input key covers prompt');
  // R1: strict numbers (no string/null coercion), clip, thin, dims, cover
  check(validatePaintArgs({ requestId: 's1', image: { w: 16, h: 16 },
    ops: [{ tool: 'pen', points: [['20', 0]], color: '#ff0000', widthPx: 4 }] }).code === 'BAD_PAINT_POINTS',
    'reject numeric-string coords');
  check(validatePaintArgs({ requestId: 's1', image: { w: 16, h: 16 },
    ops: [{ tool: 'pen', points: [[null, 0]], color: '#ff0000', widthPx: 4 }] }).code === 'BAD_PAINT_POINTS',
    'reject null coords');
  check(validatePaintArgs({ requestId: 's1', image: { w: 16, h: 16 },
    ops: [{ tool: 'fill', at: ['5', 5], color: '#ff0000' }] }).code === 'BAD_PAINT_POINTS',
    'reject numeric-string fill point');
  check(validatePaintArgs({ requestId: 's1', image: { w: 16, h: 16 }, ops: [goodOp()], expect: 'x' }).code === 'BAD_PAINT_OPS',
    'reject malformed expect');
  check(validatePaintArgs({ requestId: 's1', image: { w: 16, h: 16 }, ops: [goodOp()],
    expect: { doc: '1' } }).ok, 'accept well-formed expect');
  check(JSON.stringify(clipSegToBox(1, 1, 5, 5, 0, 0, 8, 8)) === JSON.stringify([1, 1, 5, 5]),
    'in-bounds segment clips to itself');
  check(clipSegToBox(100, 100, 1e12, 100, 0, 0, 8, 8) === null, 'off-canvas segment clips to nothing');
  const hugeNorm = { image: { w: 8, h: 8 },
    ops: [{ tool: 'pen', points: [[0, 0], [1e12, 0]], color: '#ff0000', widthPx: 1, tip: 'round' }],
    prompt: '', requestId: 'h' };
  check(estimatePaintCover(hugeNorm, 8, 8) <= PAINT_MAX_COVER, 'extreme coords clip to tiny cover',
    `cover=${estimatePaintCover(hugeNorm, 8, 8)}`);
  const heavy = { image: { w: 2048, h: 2048 }, ops: [], prompt: '', requestId: 'h' };
  for (let i = 0; i < 200; i++) {
    const pts = [];
    for (let k = 0; k <= 50; k++) pts.push(k % 2 ? [0, 0] : [2047, 2047]);
    heavy.ops.push({ tool: 'pen', points: pts, color: '#ff0000', widthPx: 128, tip: 'round' });
  }
  const tCover = Date.now();
  const heavyCover = estimatePaintCover(heavy, 2048, 2048);
  check(heavyCover > PAINT_MAX_COVER && Date.now() - tCover < 5000, 'heavy total rejected by arithmetic only',
    `cover=${heavyCover} ms=${Date.now() - tCover}`);
  const longPts = [];
  for (let i = 0; i < 2001; i++) longPts.push([i, i]);
  const th = thinStrokePoints(longPts, 2000);
  check(th.length <= 2000 && th[0][0] === 0 && th[th.length - 1][0] === 2000, 'thinning keeps start and end',
    `len=${th.length}`);
  check(thinStrokePoints(longPts.slice(0, 2000), 2000).length === 2000, '2000 points pass through');
  check(!checkImageDims(100000, 100000).ok && checkImageDims(2048, 2048).ok, 'tracked dims checked pre-allocation');
  check(paintInputKey({ image: { w: 1, h: 1 }, ops: [], prompt: '', expect: null }) !==
        paintInputKey({ image: { w: 1, h: 1 }, ops: [], prompt: '', expect: { doc: '2' } }),
    'input key covers expect');
}

const python = String.raw`
import sys
from PIL import Image
filename,*raw=sys.argv[1:]
im=Image.open(filename)
im.load()
print(im.size[0], im.size[1], im.mode)
`;
function pngInfo(f) {
  return execFileSync('python3', ['-c', python, f], { encoding: 'utf8' }).trim();
}
function dataUrlToFile(dataUrl, f) {
  fs.writeFileSync(f, Buffer.from(dataUrl.split(',')[1], 'base64'));
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // ---- B. paint op: valid, resend, mismatch, concurrency, pressure, invalid ----
  const B = await page.evaluate(async () => {
    const o = {};
    const u0 = undoStack.length, n0 = state.assets.length;
    const args = { requestId: 'bمرة1', image: { w: 64, h: 64 },
      ops: [{ tool: 'pen', points: [[5, 5], [50, 50]], color: '#ff0000', widthPx: 6 },
            { tool: 'fill', at: [0, 63], color: '#0000ff' }] };
    const r1 = await KomaAPI.call('assets', { action: 'paint', ...args });
    o.r1 = { ok: r1.ok, fmt: r1.fmt, w: r1.w, h: r1.h, id: r1.id, code: r1.error && r1.error.code };
    o.undo1 = undoStack.length - u0; o.assets1 = state.assets.length - n0;
    const a1 = state.assets.find((x) => x.id === r1.id);
    o.png = !!a1 && a1.src.startsWith('data:image/png');
    const r2 = await KomaAPI.call('assets', { action: 'paint', ...args });
    o.resend = { ok: r2.ok, sameId: r2.id === r1.id, undo: undoStack.length - u0, assets: state.assets.length - n0 };
    const r3 = await KomaAPI.call('assets', { action: 'paint', ...args, requestId: 'bمرة1',
      ops: [{ tool: 'pen', points: [[5, 5], [51, 51]], color: '#ff0000', widthPx: 6 }] });
    o.mismatch = { ok: r3.ok, code: r3.error && r3.error.code, undo: undoStack.length - u0 };
    const [c1, c2] = await Promise.all([
      KomaAPI.call('assets', { action: 'paint', requestId: 'b-conc',
        image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] }),
      KomaAPI.call('assets', { action: 'paint', requestId: 'b-conc',
        image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] }),
    ]);
    o.conc = { ok: c1.ok && c2.ok, sameId: c1.id === c2.id, undo: undoStack.length - u0, assets: state.assets.length - n0 };
    o.uEnd = undoStack.length - u0; o.nEnd = state.assets.length - n0;
    return o;
  });
  check(B.r1.ok && B.r1.fmt === 'png' && B.r1.w === 64 && B.png, 'paint commits transparent PNG', JSON.stringify(B.r1));
  check(B.undo1 === 1 && B.assets1 === 1, 'one commit costs exactly one undo', `undo+${B.undo1} assets+${B.assets1}`);
  check(B.resend.ok && B.resend.sameId && B.resend.undo === 1 && B.resend.assets === 1, 'resend returns record, no reapply');
  check(!B.mismatch.ok && B.mismatch.code === 'REQUEST_MISMATCH' && B.mismatch.undo === 1, 'same requestId + different content rejected');
  check(B.conc.ok && B.conc.sameId && B.conc.undo === 2 && B.conc.assets === 2, 'concurrent resends commit once', JSON.stringify(B.conc));
  const badCalls = await page.evaluate(async () => {
    const u0 = undoStack.length, n0 = state.assets.length;
    const outs = [];
    for (const [name, args] of [
      ['pressure', { requestId: 'bx1', image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 4, pressure: 0.5 }] }],
      ['badcolor', { requestId: 'bx2', image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: 'red', widthPx: 4 }] }],
      ['tooMany', { requestId: 'bx3', image: { w: 16, h: 16 }, ops: new Array(201).fill({ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 4 }) }],
      ['badsize', { requestId: 'bx4', image: { w: 0, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 4 }] }],
      ['noreq', { image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 4 }] }],
    ]) {
      const r = await KomaAPI.call('assets', { action: 'paint', ...args });
      outs.push([name, r.ok === false ? r.error.code : 'accepted']);
    }
    return { outs, undo: undoStack.length - u0, assets: state.assets.length - n0 };
  });
  for (const [name, code] of badCalls.outs) check(code !== 'accepted', `paint rejects ${name}`, code);
  check(badCalls.undo === 0 && badCalls.assets === 0, 'rejections change no work or undo');

  // Pillow: independent decode of the concurrency asset (green dot, rest transparent).
  const dotAsset = await page.evaluate(() => {
    const all = state.assets;
    const a = all[all.length - 1];
    return { src: a.src, w: a.w, h: a.h };
  });
  const dotFile = path.join(out, 'paint-dot.png');
  dataUrlToFile(dotAsset.src, dotFile);
  check(pngInfo(dotFile).startsWith('32 32 RGBA'), 'Pillow opens committed PNG 32x32 RGBA', pngInfo(dotFile));
  const dotPx = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(dotFile)}).convert('RGBA')
print(im.getpixel((0,0))[:3], im.getpixel((31,31))[3])`], { encoding: 'utf8' }).trim();
  check(dotPx === '(0, 255, 0) 0', 'stroke pixel present, untouched stays transparent', dotPx);
  // Pillow: red diagonal present and blue fill present on the first asset.
  const lineSrc = await page.evaluate(() => state.assets[0].src);
  const lineFile = path.join(out, 'paint-commit.png');
  dataUrlToFile(lineSrc, lineFile);
  const linePx = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(lineFile)}).convert('RGBA')
print(im.getpixel((30,30))[:3], im.getpixel((0,63))[:3])`], { encoding: 'utf8' }).trim();
  check(linePx === '(255, 0, 0) (0, 0, 255)', 'red stroke and blue fill both present', linePx);

  // ---- C. track-onto keeps original; resend after source delete returns record ----
  // track-onto requires expect (doc + base fingerprint read from assets list)
  const C = await page.evaluate(async () => {
    const o = {};
    const base = await KomaAPI.call('assets', { action: 'paint', requestId: 'c-base',
      image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[2, 2]], color: '#00ff00', widthPx: 8 }] });
    const before = state.assets.find((x) => x.id === base.id).src;
    const list = await KomaAPI.call('assets', { action: 'list' });
    o.exposed = { doc: typeof list.doc === 'string' && list.doc.includes('.'),
                  fp: (list.assets.find((x) => x.id === base.id) || {}).fp };
    const noExp = await KomaAPI.call('assets', { action: 'paint', requestId: 'c-noexp',
      image: { assetId: base.id }, ops: [{ tool: 'pen', points: [[20, 20]], color: '#ff0000', widthPx: 8 }] });
    o.noExpect = noExp.ok === false ? noExp.error.code : 'accepted';
    const u0 = undoStack.length, n0 = state.assets.length;
    const tr = await KomaAPI.call('assets', { action: 'paint', requestId: 'c-track',
      image: { assetId: base.id }, ops: [{ tool: 'pen', points: [[20, 20]], color: '#ff0000', widthPx: 8 }],
      expect: { doc: list.doc, baseFp: (list.assets.find((x) => x.id === base.id) || {}).fp } });
    o.track = { ok: tr.ok, newId: tr.id !== base.id, code: tr.error && tr.error.code };
    o.origSame = state.assets.find((x) => x.id === base.id).src === before;
    o.undo1 = undoStack.length - u0;
    await KomaAPI.call('assets', { action: 'delete', id: base.id });
    const u1 = undoStack.length, n1 = state.assets.length;
    const re = await KomaAPI.call('assets', { action: 'paint', requestId: 'c-track',
      image: { assetId: base.id }, ops: [{ tool: 'pen', points: [[20, 20]], color: '#ff0000', widthPx: 8 }],
      expect: { doc: list.doc, baseFp: (list.assets.find((x) => x.id === base.id) || {}).fp } });
    o.resendGone = { ok: re.ok, sameId: re.id === tr.id, undo: undoStack.length - u1, assets: state.assets.length - n1 };
    return o;
  });
  check(C.exposed.doc && /^asset:[^:]+:[0-9a-f]{8}$/.test(C.exposed.fp || ''), 'list exposes doc token and asset fingerprint',
    JSON.stringify({ doc: C.exposed.doc, fp: C.exposed.fp }));
  check(C.noExpect === 'EXPECT_REQUIRED', 'track-onto without expect rejected', C.noExpect);
  check(C.track.ok && C.track.newId, 'track-onto with fresh expect creates a separate asset', C.track.code || '');
  check(C.origSame, 'track-onto leaves the original bytes unchanged');
  check(C.undo1 === 1, 'track-onto costs one undo');
  check(C.resendGone.ok && C.resendGone.sameId && C.resendGone.undo === 0 && C.resendGone.assets === 0,
    'resend after source delete returns record without reapply');

  // ---- D. TARGET_CHANGED via prepare/commit helpers ----
  const D = await page.evaluate(async () => {
    const o = {};
    const norm = { requestId: 'd-prep', image: { w: 32, h: 32 },
      ops: [{ tool: 'pen', points: [[3, 3]], color: '#0000ff', widthPx: 4 }], prompt: '' };
    const u0 = undoStack.length, n0 = state.assets.length;
    const p = await window.Studio.paintPrepare(norm);
    await KomaAPI.call('assets', { action: 'paint', requestId: 'd-other',
      image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[9, 9]], color: '#00ff00', widthPx: 4 }] });
    const c = window.Studio.paintCommit(p.prep);
    o.code = c.ok === false ? c.error.code : 'committed';
    o.assets = state.assets.length - n0;
    o.undo = undoStack.length - u0;
    return o;
  });
  check(D.code === 'TARGET_CHANGED', 'mid-processing change rejects at commit', D.code);
  check(D.assets === 1 && D.undo === 1, 'only the interleaving commit applied', `assets+${D.assets} undo+${D.undo}`);

  // ---- E0. spec roundtrip withImages (before the eviction seeding below) ----
  const spec = await page.evaluate(async () =>
    (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec);
  check(!!spec.assets && spec.assets.length > 0 && !!spec.assets[0].src, 'spec withImages carries bytes',
    `assets=${spec.assets && spec.assets.length}`);
  const page2 = await browser.newPage({ locale: 'ja-JP' });
  try {
    await page2.route(/^https?:/, (r) => r.abort());
    await page2.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await page2.evaluate(() => window.KOMA_READY);
    const R = await page2.evaluate(async (s) => {
      const r = await KomaAPI.call('applySpec', s);
      const st = await KomaAPI.call('state', { detail: true });
      return { ok: r.ok, assets: st.assets.count, panels: st.panels.length };
    }, spec);
    check(R.ok && R.assets === spec.assets.length, 'empty session restores assets from spec', JSON.stringify({ assets: R.assets }));
  } finally { await page2.close(); }

  // ---- E. eviction reported; one undo restores everything ----
  const E = await page.evaluate(async () => {
    const o = { ids: [], seeds: 0 };
    const u0 = undoStack.length;
    for (let i = 0; state.assets.length < 30; i++) {
      const r = await KomaAPI.call('assets', { action: 'paint', requestId: 'e-seed-' + i,
        image: { w: 16, h: 16 },
        ops: [{ tool: 'pen', points: [[i % 16, (i / 16) | 0]], color: i % 2 ? '#ff0000' : '#0000ff', widthPx: 2 }] });
      if (!r.ok) { o.seedFail = r.error.code; break; }
      o.ids.push(r.id); o.seeds++;
    }
    o.seeded = state.assets.length;
    const before = state.assets.map((x) => x.id);
    const r = await KomaAPI.call('assets', { action: 'paint', requestId: 'e-full',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#00ff00', widthPx: 2 }] });
    o.evicted = r.evicted || [];
    o.after = state.assets.length;
    o.undo1 = undoStack.length - u0;
    await KomaAPI.call('undo');
    o.restored = state.assets.length;
    o.oldestBack = state.assets.some((x) => x.id === before[0]);
    return o;
  });
  check(E.seeded === 30 && !E.seedFail, 'stock seeded to 30', `seeded=${E.seeded} ${E.seedFail || ''}`);
  check(E.evicted.length === 1 && E.after === 30, 'overflow evicts oldest and reports it', JSON.stringify(E.evicted));
  // undo history is a 30-entry ring: growth is capped, which is intended behavior
  const Eundo = await page.evaluate(() => undoStack.length);
  check(E.undo1 > 0 && Eundo <= 30, 'undos recorded within the 30-entry ring', `+${E.undo1} len=${Eundo}`);
  check(E.restored === 30 && E.oldestBack, 'one undo restores evicted asset too');

  // ---- F. spec roundtrip withImages to an empty session ----
  // (moved before eviction seeding as E0 above; kept here as a marker)
  // ---- G. GUI flow on a fresh page (exact undo/asset counts): JA/hand ----
  await page.close();
  const gui = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  try {
  collectPageErrors(gui, errors);
  await gui.route(/^https?:/, (r) => r.abort());
  await gui.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await gui.evaluate(() => window.KOMA_READY);
  const page = gui;
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'hand' }); });
  await page.evaluate(() => showTab('asset'));
  const entryVisible = await page.evaluate(() => {
    const b = document.getElementById('paint-open');
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  check(entryVisible, 'paint entry visible in hand mode');
  await page.click('#paint-open');
  const modalOpen = await page.evaluate(() => !document.getElementById('paint-modal').hidden);
  check(modalOpen, 'paint modal opens');
  // draw a red diagonal with the mouse on the 1024 canvas.
  // Expected pixel points use the same mapping expression as paintPos, so they are bit-identical.
  const rect = await page.evaluate(() => {
    const r = document.getElementById('paint-canvas').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const SIZE = 1024;
  const cxOf = (v) => rect.left + (v * rect.width) / SIZE;
  const cyOf = (v) => rect.top + (v * rect.height) / SIZE;
  const exOf = (cx) => ((cx - rect.left) * SIZE) / rect.width;
  const eyOf = (cy) => ((cy - rect.top) * SIZE) / rect.height;
  const lineV = [];
  for (let i = 0; i <= 8; i++) lineV.push(100 + i * 25);
  await page.mouse.move(cxOf(100), cyOf(100));
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(cxOf(lineV[i]), cyOf(lineV[i]));
  await page.mouse.up();
  // fill the corner blue
  await page.click('#paint-tools button[data-ptool="fill"]');
  await page.mouse.click(cxOf(900), cyOf(900));
  await page.click('#paint-tools button[data-ptool="pen"]');
  const g0 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  await page.click('#paint-save');
  await page.waitForFunction(() => document.getElementById('paint-modal').hidden, null, { timeout: 15000 });
  const G = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length,
    last: state.assets[state.assets.length - 1] }));
  check(G.n === g0.n + 1 && G.u === g0.u + 1, 'GUI save adds one asset with one undo');
  // expected pixels from the same op data through core
  const pts = lineV.map((v, i) => [exOf(cxOf(v)), eyOf(cyOf(v))]);
  const fillAt = [exOf(cxOf(900)), eyOf(cyOf(900))];
  const exp = core.rasterizePaintOps(new Uint8ClampedArray(1024 * 1024 * 4), 1024, 1024,
    [{ tool: 'pen', points: pts, color: '#ff0000', widthPx: 8, tip: 'round' },
     { tool: 'fill', at: fillAt, color: '#ff0000', tolerance: 32 }]);
  const expFile = path.join(out, 'gui-expected.rgba');
  fs.writeFileSync(expFile, exp);
  const gotFile = path.join(out, 'gui-actual.png');
  dataUrlToFile(G.last.src, gotFile);
  const cmp = execFileSync('python3', ['-c',
    `from PIL import Image
a=open(${JSON.stringify(expFile)},'rb').read()
im=Image.open(${JSON.stringify(gotFile)}).convert('RGBA')
b=im.tobytes()
print(len(a),len(b),a==b)`], { encoding: 'utf8' }).trim();
  check(cmp === `${1024 * 1024 * 4} ${1024 * 1024 * 4} True`, 'GUI draw equals op-layer raster (Pillow)', cmp);
  // fill color check used red pen color state? fill used current color (#ff0000 default) — fine, exact match above covers it.
  // place via stock grid use-button with a selected panel (real GUI handler)
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; });
  const pid = await page.evaluate(() => state.panels[0].id);
  await page.evaluate((id) => {
    const btn = [...document.querySelectorAll('#stock-grid button')].find((b) => b.dataset.act === 'use' && b.dataset.id === id);
    btn.click();
  }, G.last.id);
  await page.waitForFunction((id) => {
    const p = state.panels.find((x) => x.id === id);
    return p && p.layers.some((L) => L.kind === 'image');
  }, pid, { timeout: 15000 });
  const placed = await page.evaluate((id) => {
    const p = state.panels.find((x) => x.id === id);
    const L = p.layers.find((x) => x.kind === 'image');
    return !!L;
  }, pid);
  check(placed, 'stock use-button places drawn asset via setPanel path');
  // cancel changes nothing (placement auto-switches to the sel tab, so re-show asset tab)
  const c0 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  await page.evaluate(() => showTab('asset'));
  await page.click('#paint-open');
  // 道具の増加でモーダル内がスクロールしうる。座標計算の前にキャンバスを先頭へ戻す
  await page.evaluate(() => { document.querySelector('#paint-modal .modalbody').scrollTop = 0; });
  await page.mouse.move(cxOf(300), cyOf(300));
  await page.mouse.down(); await page.mouse.move(cxOf(400), cyOf(400)); await page.mouse.up();
  await page.keyboard.press('Escape');
  const c1 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length,
    hidden: document.getElementById('paint-modal').hidden }));
  check(c1.hidden && c1.u === c0.u && c1.n === c0.n, 'cancel changes no work or undo');
  // stroke-undo button then save keeps only first stroke
  await page.evaluate(() => showTab('asset'));
  await page.click('#paint-open');
  await page.evaluate(() => { document.querySelector('#paint-modal .modalbody').scrollTop = 0; });
  const rect2 = await page.evaluate(() => {
    const r = document.getElementById('paint-canvas').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const dxOf = (v) => rect2.left + (v * rect2.width) / 1024;
  const dyOf = (v) => rect2.top + (v * rect2.height) / 1024;
  await page.mouse.move(dxOf(500), dyOf(120)); await page.mouse.down();
  await page.mouse.move(dxOf(600), dyOf(120)); await page.mouse.up();
  await page.mouse.move(dxOf(500), dyOf(200)); await page.mouse.down();
  await page.mouse.move(dxOf(600), dyOf(200)); await page.mouse.up();
  await page.click('#paint-back');
  await page.click('#paint-save');
  await page.waitForFunction(() => document.getElementById('paint-modal').hidden, null, { timeout: 15000 });
  const S = await page.evaluate(() => state.assets[state.assets.length - 1].src);
  const sFile = path.join(out, 'stroke-undo.png');
  dataUrlToFile(S, sFile);
  const sPx = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(sFile)}).convert('RGBA')
print(im.getpixel((550,120))[:3], im.getpixel((550,200))[3])`], { encoding: 'utf8' }).trim();
  check(sPx === '(255, 0, 0) 0', 'stroke-undo keeps first stroke only', sPx);
  await page.screenshot({ path: path.join(out, 'paint-wide.png') });
  console.log('PASS screenshot paint-wide', path.join(out, 'paint-wide.png'));

  // ---- H. EN + ai mode labels and save; narrow screen ----
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'ai' }); });
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => ({
    entry: document.getElementById('paint-open').textContent,
    save: document.getElementById('paint-save').textContent,
  }));
  check(enLabels.entry === 'Start drawing' && enLabels.save === 'Save as asset', 'EN labels', JSON.stringify(enLabels));
  // Phase 7: ツール（手描き）パレットは手動専用（§2-2）。ラベルはAIモードでも読めるが、
  // 実際の保存操作は手動モードで行う（ロジックはモード非依存のまま）
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'hand' }); });
  await page.evaluate(() => showTab('asset'));
  const e0 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  await page.click('#paint-open');
  const rect3 = await page.evaluate(() => {
    const r = document.getElementById('paint-canvas').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const ex3 = (v) => rect3.left + (v * rect3.width) / 1024;
  const ey3 = (v) => rect3.top + (v * rect3.height) / 1024;
  await page.mouse.move(ex3(700), ey3(700)); await page.mouse.down();
  await page.mouse.move(ex3(800), ey3(800)); await page.mouse.up();
  await page.click('#paint-save');
  await page.waitForFunction(() => document.getElementById('paint-modal').hidden, null, { timeout: 15000 });
  const e1 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  check(e1.n === e0.n + 1 && e1.u === e0.u + 1, 'EN/ai save adds one asset with one undo');
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(() => showTab('asset'));
    await narrow.click('#paint-open');
    const nv = await narrow.evaluate(() => {
      const m = document.getElementById('paint-modal');
      const c = document.getElementById('paint-canvas').getBoundingClientRect();
      return { open: !m.hidden, canvasVisible: c.width > 0 && c.height > 0 };
    });
    check(nv.open && nv.canvasVisible, 'narrow modal opens with visible canvas', JSON.stringify(nv));
    // full save flow at 360px proves the modal stays usable end to end
    const nn0 = await narrow.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
    await narrow.evaluate(() => {
      document.getElementById('paint-size').value = '512';
      document.getElementById('paint-size').dispatchEvent(new Event('change'));
    });
    const nr = await narrow.evaluate(() => {
      const r = document.getElementById('paint-canvas').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const nx = (v) => nr.left + (v * nr.width) / 512;
    const ny = (v) => nr.top + (v * nr.height) / 512;
    await narrow.mouse.move(nx(50), ny(50));
    await narrow.mouse.down(); await narrow.mouse.move(nx(400), ny(400)); await narrow.mouse.up();
    await narrow.screenshot({ path: path.join(out, 'paint-drawing-narrow.png') });
    console.log('PASS screenshot paint-drawing-narrow', path.join(out, 'paint-drawing-narrow.png'));
    await narrow.evaluate(() => document.getElementById('paint-save').scrollIntoView());
    await narrow.click('#paint-save');
    await narrow.waitForFunction(() => document.getElementById('paint-modal').hidden, null, { timeout: 15000 });
    const nn1 = await narrow.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
    check(nn1.n === nn0.n + 1 && nn1.u === nn0.u + 1, 'narrow save adds one asset with one undo');
    await narrow.screenshot({ path: path.join(out, 'paint-narrow.png') });
    console.log('PASS screenshot paint-narrow', path.join(out, 'paint-narrow.png'));
  } finally { await narrow.close(); }
  } finally { await gui.close(); }

  // ---- I. CLI + MCP paint ----
  const cliOut = execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'call', 'assets', '--json',
    JSON.stringify({ action: 'paint', requestId: 'cli-1', image: { w: 32, h: 32 },
      ops: [{ tool: 'pen', points: [[2, 2], [20, 20]], color: '#00ff00', widthPx: 5 }] })], {
    encoding: 'utf8',
    env: { ...process.env, KOMA_SESSION: path.join(out, '.koma-session-cli.json') },
  });
  const cliJson = JSON.parse(cliOut.slice(cliOut.indexOf('{')));
  check(cliJson.ok === true && typeof cliJson.id === 'string', 'CLI paint commits', `id=${cliJson.id}`);
  console.log('PASS CLI paint', cliJson.id);
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'paint-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const mcp = JSON.parse((await client.callTool({ name: 'assets', arguments: { action: 'paint', requestId: 'mcp-1',
      image: { w: 32, h: 32 }, ops: [{ tool: 'fill', at: [0, 0], color: '#0000ff' }] } })).content[0].text);
    check(mcp.ok === true && typeof mcp.id === 'string', 'MCP paint commits', `id=${mcp.id}`);
    console.log('PASS MCP paint', mcp.id);
  } finally { await client.close(); }

  // ---- J. R1 browser: extreme coords finish fast; heavy totals rejected w/o canvas ----
  const pJ = await browser.newPage({ locale: 'ja-JP' });
  try {
    await pJ.route(/^https?:/, (r) => r.abort());
    await pJ.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pJ.evaluate(() => window.KOMA_READY);
    const t0 = Date.now();
    const r1 = await Promise.race([
      pJ.evaluate(() => KomaAPI.call('assets', { action: 'paint', requestId: 'j-huge',
        image: { w: 8, h: 8 }, ops: [{ tool: 'pen', points: [[0, 0.5], [1e12, 0.5]], color: '#ff0000', widthPx: 2 }] })),
      new Promise((res) => setTimeout(() => res({ timeout: true }), 20000)),
    ]);
    const ms = Date.now() - t0;
    check(!r1.timeout && r1.ok === true && ms < 10000, 'extreme coords finish fast via clipping', `ms=${ms}`);
    const hugeSrc = r1.ok ? (await pJ.evaluate((id) => state.assets.find((x) => x.id === id).src, r1.id)) : null;
    if (hugeSrc) {
      const hf = path.join(out, 'huge-clip.png');
      dataUrlToFile(hugeSrc, hf);
      const hp = execFileSync('python3', ['-c',
        `from PIL import Image
im=Image.open(${JSON.stringify(hf)}).convert('RGBA')
print(im.getpixel((4,0))[:3])`], { encoding: 'utf8' }).trim();
      check(hp === '(255, 0, 0)', 'clipped line still paints the visible row', hp);
    } else { check(false, 'clipped line still paints the visible row', 'no asset'); }
    const vStart = Date.now();
    const vHeavy = await pJ.evaluate(() => {
      const ops = [];
      for (let i = 0; i < 4; i++) {
        const pts = [];
        for (let k = 0; k <= 30; k++) pts.push(k % 2 ? [0, 0] : [511, 511]);
        ops.push({ tool: 'pen', points: pts, color: '#ff0000', widthPx: 128, tip: 'round' });
      }
      return KomaAPI.call('assets', { action: 'paint', requestId: 'j-vol', image: { w: 512, h: 512 }, ops });
    });
    check(vHeavy.ok === false && vHeavy.error.code === 'BAD_PAINT_VOLUME' && Date.now() - vStart < 10000,
      'heavy total rejected before raster', `${vHeavy.error && vHeavy.error.code} ms=${Date.now() - vStart}`);
    const vStr = await pJ.evaluate(() => KomaAPI.call('assets', { action: 'paint', requestId: 'j-str',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [['20', 0]], color: '#ff0000', widthPx: 4 }] }));
    check(vStr.ok === false && vStr.error.code === 'BAD_PAINT_POINTS', 'op layer rejects numeric strings');
  } finally { await pJ.close(); }

  // ---- K. R2 concurrent load + R3 cross-document resends ----
  const pK = await browser.newPage({ locale: 'ja-JP' });
  try {
    await pK.route(/^https?:/, (r) => r.abort());
    await pK.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pK.evaluate(() => window.KOMA_READY);
    const blank = await pK.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    // R2: paint racing a document load loses with TARGET_CHANGED; loaded work is exact
    const R2 = await pK.evaluate(async (blankData) => {
      const u0 = undoStack.length;
      const p1 = KomaAPI.call('assets', { action: 'paint', requestId: 'k-race',
        image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[2, 2], [20, 20]], color: '#00ff00', widthPx: 5 }] });
      const p2 = KomaAPI.call('project', { action: 'load', data: blankData });
      const [a, b] = await Promise.all([p1, p2]);
      return { paintCode: a.ok ? 'committed' : a.error.code, loadOk: b.ok,
               assets: state.assets.length, undo: undoStack.length - u0 };
    }, blank);
    check(!R2.paintCode || R2.paintCode === 'TARGET_CHANGED', 'racing paint loses to load', R2.paintCode);
    check(R2.loadOk && R2.assets === 0 && R2.undo === 1, 'loaded work exact, only load undo', JSON.stringify({ a: R2.assets, u: R2.undo }));
    // R3: paint ok -> load other work -> same request is STALE, counts unchanged
    const R3 = await pK.evaluate(async (blankData) => {
      const o = {};
      const args = { action: 'paint', requestId: 'k-doc',
        image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[2, 2], [20, 20]], color: '#00ff00', widthPx: 5 }] };
      const r1 = await KomaAPI.call('assets', args);
      o.first = { ok: r1.ok, doc: r1.doc };
      await KomaAPI.call('project', { action: 'load', data: blankData });
      const rNew = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-doc-new',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[2, 2]], color: '#00ff00', widthPx: 3 }] });
      o.docAdvanced = rNew.doc !== r1.doc;
      const u1 = undoStack.length, n1 = state.assets.length;
      const re = await KomaAPI.call('assets', args);
      o.resend = { ok: re.ok, code: re.error && re.error.code, assets: state.assets.length - n1, undo: undoStack.length - u1 };
      const ex1 = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-exp1',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }],
        expect: { doc: 'no-such-doc' } });
      o.expectDoc = ex1.ok === false ? ex1.error.code : 'accepted';
      const base = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-expbase',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] });
      const ex2 = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-exp2',
        image: { assetId: base.id }, ops: [{ tool: 'pen', points: [[8, 8]], color: '#ff0000', widthPx: 3 }],
        expect: { baseFp: 'deadbeef' } });
      o.expectFp = ex2.ok === false ? ex2.error.code : 'accepted';
      return o;
    }, blank);
    check(R3.first.ok && typeof R3.first.doc === 'string' && R3.docAdvanced, 'paint result carries doc identity',
      JSON.stringify({ doc: R3.first.doc, advanced: R3.docAdvanced }));
    check(!R3.resend.ok && R3.resend.code === 'STALE_REQUEST' && R3.resend.assets === 0 && R3.resend.undo === 0,
      'cross-document resend rejected without changes', JSON.stringify(R3.resend));
    check(R3.expectDoc === 'STALE_REQUEST', 'expect.doc mismatch rejected', R3.expectDoc);
    check(R3.expectFp === 'TARGET_CHANGED', 'expect.baseFp mismatch rejected', R3.expectFp);
    // ring expiry: 51 distinct tiny paints, first record drops out -> fresh processing, new id
    const R4 = await pK.evaluate(async () => {
      const o = { firstId: null };
      for (let i = 0; i < 51; i++) {
        const r = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-ring-' + i,
          image: { w: 16, h: 16 },
          ops: [{ tool: 'pen', points: [[i % 16, ((i / 16) | 0) % 16]], color: i % 2 ? '#ff0000' : '#0000ff', widthPx: 2 }] });
        if (i === 0) o.firstId = r.id;
      }
      const u1 = undoStack.length, n1 = state.assets.length;
      const re = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-ring-0',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 2 }] });
      // undo history itself is a 30-entry ring: prove the single Undo by restoring
      const newId = re.id, evicted = re.evicted || [];
      let restoredOk = false;
      if (re.ok) {
        await KomaAPI.call('undo');
        restoredOk = !state.assets.some((x) => x.id === newId) &&
          evicted.every((id) => state.assets.some((x) => x.id === id));
      }
      o.resend = { ok: re.ok, newId: re.id !== o.firstId, code: re.error && re.error.code,
                   restoredOk };
      return o;
    });
    check(R4.resend.ok && R4.resend.newId && R4.resend.restoredOk, 'expired record processes fresh, one undo covers it',
      JSON.stringify({ newId: R4.resend.newId, restoredOk: R4.resend.restoredOk }));
  } finally { await pK.close(); }
  // restart: fresh page has no records -> same payload processes as new
  const pR = await browser.newPage({ locale: 'ja-JP' });
  try {
    await pR.route(/^https?:/, (r) => r.abort());
    await pR.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pR.evaluate(() => window.KOMA_READY);
    const RR = await pR.evaluate(async () => {
      const u0 = undoStack.length;
      const r = await KomaAPI.call('assets', { action: 'paint', requestId: 'k-ring-0',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 2 }] });
      return { ok: r.ok, undo: undoStack.length - u0, assets: state.assets.length };
    });
    check(RR.ok && RR.undo === 1 && RR.assets === 1, 'restart treats request as new', JSON.stringify(RR));
  } finally { await pR.close(); }

  // ---- M. document identity leftovers: load->paint, restart session, applySpec ----
  const pM = await browser.newPage({ locale: 'ja-JP' });
  try {
    await pM.route(/^https?:/, (r) => r.abort());
    await pM.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pM.evaluate(() => window.KOMA_READY);
    const blankM = await pM.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    // R2 leftover: load starts first, paint (expecting the old doc) must not commit into the new one.
    // New-canvas variant mirrors the reported repro; epoch already contains load's push,
    // so only the doc check can reject here.
    const R2b = await pM.evaluate(async (blankData) => {
      const d0 = (await KomaAPI.call('assets', { action: 'list' })).doc;
      const u0 = undoStack.length;
      const pLoad = KomaAPI.call('project', { action: 'load', data: blankData });
      const pPaint = KomaAPI.call('assets', { action: 'paint', requestId: 'm-race',
        image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[2, 2]], color: '#00ff00', widthPx: 5 }],
        expect: { doc: d0 } });
      const [ld, pt] = await Promise.all([pLoad, pPaint]);
      return { paintCode: pt.ok ? 'committed:' + pt.doc : pt.error.code,
               loadOk: ld.ok, assets: state.assets.length, undo: undoStack.length - u0 };
    }, blankM);
    check(R2b.paintCode === 'TARGET_CHANGED', 'load->paint loses at commit on doc check', R2b.paintCode);
    check(R2b.loadOk && R2b.assets === 0 && R2b.undo === 1, 'load result exact, no paint changes', JSON.stringify({ a: R2b.assets, u: R2b.undo }));
    // track-onto variant: prepare, then switch the document, then commit must refuse.
    // Sequenced through the shared helpers so the mid-processing switch is deterministic.
    const R2c = await pM.evaluate(async () => {
      const base = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-race-base',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] });
      const withBase = (await KomaAPI.call('project', { action: 'save' })).data;
      const list = await KomaAPI.call('assets', { action: 'list' });
      const fp = (list.assets.find((x) => x.id === base.id) || {}).fp;
      const norm = { requestId: 'm-race-track', image: { assetId: base.id },
        ops: [{ tool: 'pen', points: [[8, 8]], color: '#ff0000', widthPx: 3 }],
        prompt: '', expect: { doc: list.doc, baseFp: fp } };
      const u0 = undoStack.length;
      const p = await window.Studio.paintPrepare(norm);
      if (!p.ok) return { paintCode: 'prepare-' + (p.error && p.error.code) };
      await KomaAPI.call('project', { action: 'load', data: withBase });
      const c = window.Studio.paintCommit(p.prep);
      return { paintCode: c.ok ? 'committed' : c.error.code,
               assets: state.assets.length, undo: undoStack.length - u0 };
    });
    check(R2c.paintCode === 'TARGET_CHANGED', 'prepared commit after doc switch refuses', R2c.paintCode);
    check(R2c.assets === 1 && R2c.undo === 1, 'loaded work keeps only its own asset', JSON.stringify({ a: R2c.assets, u: R2c.undo }));
    // R3 leftover 1: another session's doc token never matches, even with expect
    const docA = await pM.evaluate(async () => (await KomaAPI.call('assets', { action: 'paint', requestId: 'm-doc-a',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }] })).doc);
    const pM2 = await browser.newPage({ locale: 'ja-JP' });
    try {
      await pM2.route(/^https?:/, (r) => r.abort());
      await pM2.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
      await pM2.evaluate(() => window.KOMA_READY);
      const XS = await pM2.evaluate(async (foreignDoc) => {
        const u0 = undoStack.length;
        const stale = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-doc-a',
          image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }],
          expect: { doc: foreignDoc } });
        const fresh = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-doc-a',
          image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }] });
        return { staleCode: stale.ok ? 'accepted' : stale.error.code,
                 freshOk: fresh.ok, undo: undoStack.length - u0, assets: state.assets.length };
      }, docA);
      check(XS.staleCode === 'STALE_REQUEST', 'foreign session doc rejected', XS.staleCode);
      check(XS.freshOk && XS.undo === 1 && XS.assets === 1, 'new-canvas omission still processes as new', JSON.stringify({ u: XS.undo, n: XS.assets }));
    } finally { await pM2.close(); }
    // R3 leftover 2: applySpec wipes stock -> old record goes stale, resend adds nothing
    const R3b = await pM.evaluate(async () => {
      const o = {};
      const r1 = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-spec',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[3, 3]], color: '#0000ff', widthPx: 3 }] });
      o.firstId = r1.id;
      await KomaAPI.call('applySpec', { pages: [{ template: 'v4' }] });
      const u1 = undoStack.length;
      const re = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-spec',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[3, 3]], color: '#0000ff', widthPx: 3 }] });
      o.resend = { ok: re.ok, code: re.error && re.error.code, assets: state.assets.length, undo: undoStack.length - u1 };
      return o;
    });
    check(!R3b.resend.ok && R3b.resend.code === 'STALE_REQUEST' && R3b.resend.assets === 0 && R3b.resend.undo === 0,
      'applySpec advances doc; old resend adds nothing', JSON.stringify(R3b.resend));
    // R3 leftover 3: track-onto without expect is rejected with counts unchanged
    const R3c = await pM.evaluate(async () => {
      const base = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-noexp-base',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] });
      const u0 = undoStack.length, n0 = state.assets.length;
      const r = await KomaAPI.call('assets', { action: 'paint', requestId: 'm-noexp',
        image: { assetId: base.id }, ops: [{ tool: 'pen', points: [[8, 8]], color: '#ff0000', widthPx: 3 }] });
      return { code: r.ok ? 'accepted' : r.error.code, undo: undoStack.length - u0, assets: state.assets.length - n0 };
    });
    check(R3c.code === 'EXPECT_REQUIRED' && R3c.undo === 0 && R3c.assets === 0, 'track-onto requires expect', JSON.stringify(R3c));
  } finally { await pM.close(); }

  // ---- L. R4 long stroke: thinning keeps the start; EN coverage; drawing evidence ----
  const pT = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  try {
    await pT.route(/^https?:/, (r) => r.abort());
    await pT.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pT.evaluate(() => window.KOMA_READY);
    await pT.evaluate(() => showTab('asset'));
    await pT.click('#paint-open');
    await pT.evaluate(() => {
      document.getElementById('paint-size').value = '512';
      document.getElementById('paint-size').dispatchEvent(new Event('change'));
    });
    const rt = await pT.evaluate(() => {
      const r = document.getElementById('paint-canvas').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const tx = (v) => rt.left + (v * rt.width) / 512;
    const ty = (v) => rt.top + (v * rt.height) / 512;
    // 2001 moves traveling away from the start: pre-fix splice would erase the start
    await pT.mouse.move(tx(50), ty(50));
    await pT.mouse.down();
    for (let i = 1; i <= 2001; i++) {
      const t = i / 2001;
      await pT.mouse.move(tx(50 + 350 * t), ty(50 + 350 * t));
    }
    await pT.mouse.up();
    await pT.screenshot({ path: path.join(out, 'paint-drawing-wide.png') });
    console.log('PASS screenshot paint-drawing-wide', path.join(out, 'paint-drawing-wide.png'));
    const uT = await pT.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
    await pT.click('#paint-save');
    await pT.waitForFunction(() => document.getElementById('paint-modal').hidden, null, { timeout: 30000 });
    const T = await pT.evaluate(() => {
      const a = state.assets[state.assets.length - 1];
      return { u: undoStack.length, n: state.assets.length, src: a && a.src };
    });
    check(T.n === uT.n + 1 && T.u === uT.u + 1, 'thinned long stroke still saves once');
    const tFile = path.join(out, 'long-stroke.png');
    dataUrlToFile(T.src, tFile);
    const tPx = execFileSync('python3', ['-c',
      `from PIL import Image
im=Image.open(${JSON.stringify(tFile)}).convert('RGBA')
print(im.getpixel((50,50))[:3], im.getpixel((400,400))[:3])`], { encoding: 'utf8' }).trim();
    check(tPx === '(255, 0, 0) (255, 0, 0)', 'stroke start and end both painted', tPx);
    // EN: added operation texts, error mapping, empty-save notice
    await pT.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
    await nextFrames(pT);
    const EN = await pT.evaluate(() => ({
      entryHint: document.getElementById('paint-entry-hint').textContent,
      errStock: paintErrText({ code: 'STOCK_FULL' }),
      errStale: paintErrText({ code: 'STALE_REQUEST' }),
      errTarget: paintErrText({ code: 'TARGET_CHANGED' }),
      errJa: paintErrText({ code: 'NOPE_UNKNOWN' , message: '原文メッセージ'}),
    }));
    check(EN.entryHint.includes('transparent-background PNG'), 'EN entry hint', EN.entryHint.slice(0, 60));
    check(EN.errStock.startsWith('⚠ ') && !EN.errStock.includes('素材'), 'EN STOCK_FULL mapped', EN.errStock);
    check(EN.errStale.includes('another work'), 'EN STALE_REQUEST mapped', EN.errStale);
    check(EN.errTarget.includes('changed'), 'EN TARGET_CHANGED mapped', EN.errTarget);
    check(EN.errJa === '⚠ 原文メッセージ', 'unknown code falls back to raw message', EN.errJa);
    await pT.click('#paint-open');
    const modalHint = await pT.evaluate(() => {
      const ps = [...document.querySelectorAll('#paint-modal .hint')];
      return ps.map((p) => p.textContent).join(' / ');
    });
    check(modalHint.includes('Pressure is not supported'), 'EN modal hint', modalHint.slice(0, 80));
    await pT.click('#paint-save');
    const emptyMsg = await pT.evaluate(() => document.getElementById('paint-msg').textContent);
    check(emptyMsg === 'Nothing drawn yet', 'EN empty-save notice', emptyMsg);
    await pT.keyboard.press('Escape');
  } finally { await pT.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_PAINT_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Paint: ${failures} failures`); process.exitCode = failures ? 1 : 0;
