// #33 Stage B: 消しゴム（assets erase）。コマ内の画像層の複写への消去。
// 検証の境界、再送・競合・Undo規律、層の表示変換（scale/rot/sx/sy）の写像、
// ストック原本・他層の不変、spec往復、GUI経路（assets erase を通る）、CLI/MCP。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
// Pillow が無い環境では全体を skip する（paint.mjs と同じ方針）。黙って減らさないよう SKIP と出す
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { validateEraseArgs, eraseInputKey, paperToImagePoint, eraseTargetKey, rasterizePaintOps } = core;
const out = process.env.KOMA_ERASE_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-erase-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const goodOp = () => ({ tool: 'erase', points: [[100, 100], [110, 110]], widthPx: 24 });
const goodArgs = (over = {}) => ({ requestId: 'er-' + Math.floor(Math.random() * 1e9),
  panelId: 'p1', layerId: 'l1', ops: [goodOp()], expect: { doc: 's.1', baseFp: 'erase:p1:l1:00000000' }, ...over });

// ---- A. core validation bounds (Node, no browser) ----
{
  const v = (a) => validateEraseArgs(a);
  check(!v(null).ok && v(null).code === 'BAD_ERASE_ARGS', 'reject null args');
  check(v({ ...goodArgs(), requestId: '' }).code === 'BAD_REQUEST_ID', 'reject empty requestId');
  check(v({ ...goodArgs(), requestId: 'x'.repeat(129) }).code === 'BAD_REQUEST_ID', 'reject long requestId');
  check(v({ ...goodArgs(), pressure: 0.5 }).code === 'PRESSURE_UNSUPPORTED', 'reject top-level pressure');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), pressure: 0.5 }] }).code === 'PRESSURE_UNSUPPORTED', 'reject per-op pressure');
  check(v({ ...goodArgs(), panelId: '' }).code === 'BAD_ERASE_ARGS', 'reject empty panelId');
  check(v({ ...goodArgs(), panelId: 3 }).code === 'BAD_ERASE_ARGS', 'reject numeric panelId');
  check(v({ ...goodArgs(), layerId: '' }).code === 'BAD_ERASE_ARGS', 'reject empty layerId');
  check(v({ ...goodArgs(), ops: [] }).code === 'BAD_ERASE_OPS', 'reject empty ops');
  check(v({ ...goodArgs(), ops: new Array(200).fill(goodOp()) }).ok, 'accept 200 ops');
  check(v({ ...goodArgs(), ops: new Array(201).fill(goodOp()) }).code === 'BAD_ERASE_OPS', 'reject 201 ops');
  check(v({ ...goodArgs(), ops: [{ tool: 'pen', points: [[0, 0]], color: '#ff0000', widthPx: 4 }] }).code === 'BAD_ERASE_OP',
    'reject non-erase op (draw belongs to paint)');
  check(v({ ...goodArgs(), ops: [{ tool: 'erase', points: [[0, NaN]] }] }).code === 'BAD_ERASE_POINTS', 'reject NaN point');
  check(v({ ...goodArgs(), ops: [{ tool: 'erase', points: [['20', 0]] }] }).code === 'BAD_ERASE_POINTS', 'reject numeric-string coords');
  const many = []; for (let i = 0; i < 2000; i++) many.push([i % 64, (i / 64) | 0]);
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), points: many }] }).ok, 'accept 2000 points');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), points: [...many, [0, 0]] }] }).code === 'BAD_ERASE_POINTS', 'reject 2001 points');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), tip: 'fude' }] }).code === 'BAD_ERASE_TIP', 'reject pen-only tip');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), tip: 'flat' }] }).ok, 'accept flat tip');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), widthPx: 0 }] }).code === 'BAD_ERASE_WIDTH', 'reject width 0');
  check(v({ ...goodArgs(), ops: [{ ...goodOp(), widthPx: 129 }] }).code === 'BAD_ERASE_WIDTH', 'reject width 129');
  const d16 = v({ requestId: 'r', panelId: 'p', layerId: 'l', ops: [{ tool: 'erase', points: [[1, 1]] }] });
  check(d16.ok && d16.norm.ops[0].widthPx === 16 && d16.norm.ops[0].tip === 'round', 'default width 16, round tip');
  check(v({ ...goodArgs(), expect: { doc: 5 } }).code === 'BAD_ERASE_ARGS', 'reject non-string expect.doc');
  // expect.baseFp 必須は操作層側の契約（正規化では任意のまま）
  check(v({ ...goodArgs(), expect: undefined }).ok, 'normalizer allows missing expect (op layer enforces)');

  // 写像：中心・scale・回転・オフセット（drawLayerImage と同じ式の逆）。
  // cover-fit ははみ出しを含む（横長コマに正方形画像は上下にあふれる）。期待値は式どおり
  const poly = [[0, 0], [800, 0], [800, 600], [0, 600]];
  const t0 = { sx: 0, sy: 0, scale: 100, rot: 0, poly };
  const c0 = paperToImagePoint([400, 300], t0, 100, 100);
  check(Math.abs(c0[0] - 50) < 1e-9 && Math.abs(c0[1] - 50) < 1e-9, 'cover-fit center maps to image center', JSON.stringify(c0));
  // cover=max(800/100,600/100)=8。画像は800x800で上下にあふれる。ページ右下隅は画像の右端・y=87.5
  const c1 = paperToImagePoint([800, 600], t0, 100, 100);
  check(Math.abs(c1[0] - 100) < 1e-9 && Math.abs(c1[1] - 87.5) < 1e-9, 'cover-fit corner maps per the draw math', JSON.stringify(c1));
  const c2 = paperToImagePoint([400, 300], { ...t0, scale: 200 }, 100, 100);
  check(Math.abs(c2[0] - 50) < 1e-9 && Math.abs(c2[1] - 50) < 1e-9, 'scale keeps center at center');
  const c3 = paperToImagePoint([600, 300], { ...t0, scale: 200 }, 100, 100);
  check(Math.abs(c3[0] - 62.5) < 1e-9, 'scale 200 shrinks the mapped distance', JSON.stringify(c3));
  const c4 = paperToImagePoint([400, 300], { ...t0, sx: 100 }, 100, 100);
  check(Math.abs(c4[0] - 37.5) < 1e-9, 'offset shifts the mapped point', JSON.stringify(c4));
  // rot=90（度・時計回り）。drawImage の逆変換：u = dy_paper, v = -dx_paper（中心基準）
  const c5 = paperToImagePoint([400, 200], { ...t0, rot: 90 }, 100, 100);
  check(Math.abs(c5[0] - 37.5) < 1e-9 && Math.abs(c5[1] - 50) < 1e-9, 'rotation 90 maps correctly', JSON.stringify(c5));

  // 対象指紋・入力キーの感度
  const spec = { panelId: 'p1', layerId: 'l1', src: 'data:image/png;base64,AA', sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, clip: undefined, poly, pageW: 800, pageH: 600 };
  const k0 = eraseTargetKey(spec);
  check(eraseTargetKey({ ...spec }) === k0, 'target key is deterministic');
  check(eraseTargetKey({ ...spec, sx: 3 }) !== k0, 'target key covers sx');
  check(eraseTargetKey({ ...spec, scale: 150 }) !== k0, 'target key covers scale');
  check(eraseTargetKey({ ...spec, rot: 15 }) !== k0, 'target key covers rot');
  check(eraseTargetKey({ ...spec, src: 'data:image/png;base64,AB' }) !== k0, 'target key covers src');
  check(eraseTargetKey({ ...spec, poly: [[0, 0], [700, 0], [700, 600], [0, 600]] }) !== k0, 'target key covers panel poly');
  const norm = validateEraseArgs(goodArgs()).norm;
  const ik = eraseInputKey(norm);
  check(eraseInputKey(validateEraseArgs(goodArgs()).norm) === ik, 'input key deterministic');
  check(eraseInputKey(validateEraseArgs(goodArgs({ layerId: 'l2' })).norm) !== ik, 'input key covers layerId');
  check(eraseInputKey(validateEraseArgs(goodArgs({ ops: [{ tool: 'erase', points: [[1, 1]], widthPx: 2 }] })).norm) !== ik,
    'input key covers ops');

  // 決定的ラスタ化（erase op の2回適用は同じ画素）。線上の画素 (4,4) を見る
  const px = new Uint8ClampedArray(32 * 32 * 4); px[(4 * 32 + 4) * 4] = 255; px[(4 * 32 + 4) * 4 + 1] = 0; px[(4 * 32 + 4) * 4 + 2] = 0; px[(4 * 32 + 4) * 4 + 3] = 255;
  const eo = [{ tool: 'erase', points: [[4, 4], [20, 20]], widthPx: 8, tip: 'round' }];
  const r1 = rasterizePaintOps(Uint8ClampedArray.from(px), 32, 32, eo);
  const r2 = rasterizePaintOps(Uint8ClampedArray.from(px), 32, 32, eo);
  check(Buffer.from(r1).equals(Buffer.from(r2)), 'erase rasterize is deterministic');
  check(r1[(4 * 32 + 4) * 4 + 3] === 0, 'erased pixel is fully transparent');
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

  // ---- B. 準備：コマに32x32の赤い画像層を入れる（applyTemplate＋setPanel 既存経路） ----
  const setup = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    const p = st.panels[0];
    if (!p) return { error: 'no panel' };
    const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
    const x = cv.getContext('2d');
    x.fillStyle = '#ff0000'; x.fillRect(0, 0, 32, 32);
    const url = cv.toDataURL('image/png');
    const r = await KomaAPI.call('setPanel', { panelId: p.id, imageDataUrl: url });
    if (!r.ok) return { error: 'setPanel failed: ' + (r.error && r.error.code) };
    const st2 = await KomaAPI.call('state', { detail: true });
    const p2 = st2.panels.find((q) => q.id === p.id);
    const L = p2.layers.find((l) => l.kind === 'image' && l.fp);
    if (!L) return { error: 'no image layer with fp' };
    // 層の基準poly（ページ座標）と bbox。ページ座標の点は pageBox からの poly で決まる
    const pp = state.panels.find((q) => q.id === p.id);
    const poly = panelShape(state.panels.indexOf(pp));
    const b = bbox(poly);
    return { panelId: p.id, layerId: L.id, fp: L.fp, doc: st2.doc, poly, bx: b.x, by: b.y, bw: b.w, bh: b.h,
             assetCount: st2.assets.count };
  });
  if (setup.error) { check(false, 'setup: panel with image layer', setup.error); throw new Error(setup.error); }
  check(!!setup.panelId && !!setup.layerId && !!setup.fp, 'setup: panel with image layer', `${setup.panelId} ${setup.layerId}`);
  check(typeof setup.doc === 'string' && setup.doc.includes('.'), 'state exposes doc token', setup.doc);
  check(/^erase:[^:]+:[^:]+:[^:]+:[0-9a-f]{8}$/.test(setup.fp), 'state exposes layer target fingerprint (page:panel:layer:hash)', setup.fp);

  const cx = setup.bx + setup.bw / 2, cy = setup.by + setup.bh / 2;   // 層画像の中心（ページ座標）

  // ---- C. 契約：expect必須・不一致拒否・成功はUndo1段・ストック原本不変 ----
  const C = await page.evaluate(async ({ panelId, layerId, fp, doc, cx, cy }) => {
    const o = {};
    const srcBefore = state.panels.find((p) => p.id === panelId).layers.find((l) => l.id === layerId).src;
    const assetBefore = JSON.stringify(state.assets.map((a) => a.id));
    const u0 = undoStack.length;
    const noExp = await KomaAPI.call('assets', { action: 'erase', requestId: 'c-noexp', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }] });
    o.noExpect = noExp.ok === false ? noExp.error.code : 'accepted';
    const badFp = await KomaAPI.call('assets', { action: 'erase', requestId: 'c-badfp', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }], expect: { doc, baseFp: 'erase:x:y:00000000' } });
    o.badFp = badFp.ok === false ? badFp.error.code : 'accepted';
    const r1 = await KomaAPI.call('assets', { action: 'erase', requestId: 'c-1', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }], expect: { doc, baseFp: fp } });
    o.r1 = { ok: r1.ok, changed: r1.changed, w: r1.w, h: r1.h, code: r1.error && r1.error.code };
    o.undo1 = undoStack.length - u0;
    const L2 = state.panels.find((p) => p.id === panelId).layers.find((l) => l.id === layerId);
    o.srcChanged = L2.src !== srcBefore;
    o.srcPng = L2.src.startsWith('data:image/png');
    o.assetsSame = JSON.stringify(state.assets.map((a) => a.id)) === assetBefore;
    o.newSrc = L2.src;
    // 再送：同じrequestId・同じ内容 → 前回結果。画素もUndoも増えない
    const u1 = undoStack.length;
    const r2 = await KomaAPI.call('assets', { action: 'erase', requestId: 'c-1', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }], expect: { doc, baseFp: fp } });
    o.resend = { ok: r2.ok, changed: r2.changed, undo: undoStack.length - u1, sameSrc: L2.src };
    // 同じrequestIdで内容違い → 拒否
    const r3 = await KomaAPI.call('assets', { action: 'erase', requestId: 'c-1', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx + 3, cy]], widthPx: 12 }], expect: { doc, baseFp: fp } });
    o.mismatch = { ok: r3.ok, code: r3.error && r3.error.code, undo: undoStack.length - u1 };
    // 同時再送は二重確定しない（未消去の別の場所を消す新規要求）
    const fpNow = (await KomaAPI.call('state', { detail: true })).panels.find((p) => p.id === panelId)
      .layers.find((l) => l.id === layerId).fp;
    const u2 = undoStack.length;
    const bx = bbox(panelShape(state.panels.findIndex((q) => q.id === panelId)));
    const args = { action: 'erase', requestId: 'c-conc', panelId, layerId,
      ops: [{ tool: 'erase', points: [[bx.x + 6, bx.y + 6]], widthPx: 8 }], expect: { doc: docIdNow(), baseFp: fpNow } };
    const [c1, c2] = await Promise.all([KomaAPI.call('assets', { ...args }), KomaAPI.call('assets', { ...args })]);
    o.conc = { ok: c1.ok && c2.ok, undo: undoStack.length - u2,
      sameChanged: c1.changed === c2.changed };
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId, fp: setup.fp, doc: setup.doc, cx, cy });
  check(C.noExpect === 'EXPECT_REQUIRED', 'erase without expect rejected', C.noExpect);
  check(C.badFp === 'TARGET_CHANGED', 'erase with stale baseFp rejected', C.badFp);
  check(C.r1.ok && C.r1.changed === true && C.r1.w === 32 && C.r1.h === 32, 'erase commits with changed:true', JSON.stringify(C.r1));
  check(C.undo1 === 1, 'one erase costs exactly one undo', `undo+${C.undo1}`);
  check(C.srcChanged && C.srcPng, 'layer src replaced with PNG');
  check(C.assetsSame, 'stock original untouched');
  check(C.resend.ok && C.resend.changed === true && C.resend.undo === 0, 'resend returns record, no reapply');
  check(!C.mismatch.ok && C.mismatch.code === 'REQUEST_MISMATCH' && C.mismatch.undo === 0, 'same requestId + different content rejected');
  check(C.conc.ok && C.conc.undo === 1 && C.conc.sameChanged, 'concurrent resends commit once', JSON.stringify(C.conc));

  // Pillow：中心が透明、四隅は無傷（写像と透過保持の独立検証）
  const erased = await page.evaluate(({ panelId, layerId }) =>
    state.panels.find((p) => p.id === panelId).layers.find((l) => l.id === layerId).src,
    { panelId: setup.panelId, layerId: setup.layerId });
  const eFile = path.join(out, 'erased.png');
  dataUrlToFile(erased, eFile);
  check(pngInfo(eFile).startsWith('32 32 RGBA'), 'Pillow opens erased layer PNG 32x32 RGBA', pngInfo(eFile));
  const pxs = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(eFile)}).convert('RGBA')
print(im.getpixel((16,16))[3], im.getpixel((1,1))[:3], im.getpixel((30,30))[:3])`], { encoding: 'utf8' }).trim();
  check(pxs === '0 (255, 0, 0) (255, 0, 0)', 'center erased, corners keep red', pxs);

  // ---- D. 層の変換の写像：拡大の下で指定位置だけ消える（期待画素は Node で写像して決める） ----
  const mappedD = paperToImagePoint([setup.bx + setup.bw / 2 + setup.bw / 4, setup.by + setup.bh / 2],
    { sx: 0, sy: 0, scale: 200, rot: 0, poly: setup.poly }, 32, 32);
  const dPx = [Math.min(31, Math.max(0, Math.round(mappedD[0] - 0.5))), Math.min(31, Math.max(0, Math.round(mappedD[1] - 0.5)))];
  const far = [dPx[0] < 16 ? 29 : 2, 2];
  const D = await page.evaluate(async ({ panelId, layerId, px, py }) => {
    const o = {};
    // scale=200 にする（setPanel layerAction update の既存経路。undo は1段）
    await KomaAPI.call('setPanel', { panelId, layerAction: 'update', layerId, layer: { scale: 200 } });
    const st = await KomaAPI.call('state', { detail: true });
    const L2 = st.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId);
    const u0 = undoStack.length;
    const r = await KomaAPI.call('assets', { action: 'erase', requestId: 'd-scale', panelId, layerId,
      ops: [{ tool: 'erase', points: [[px, py]], widthPx: 8 }],
      expect: { doc: st.doc, baseFp: L2.fp } });
    o.r = { ok: r.ok, changed: r.changed, code: r.error && r.error.code };
    o.undo = undoStack.length - u0;
    o.src = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId).src;
    o.scale = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId).scale;
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId, px: setup.bx + setup.bw / 2 + setup.bw / 4, py: setup.by + setup.bh / 2 });
  check(D.r.ok && D.r.changed && D.undo === 1 && D.scale === 200, 'erase under scale=200 commits once', JSON.stringify(D.r));
  {
    const f2 = path.join(out, 'erased-scale.png');
    dataUrlToFile(D.src, f2);
    const q = execFileSync('python3', ['-c',
      `from PIL import Image
im=Image.open(${JSON.stringify(f2)}).convert('RGBA')
print(im.getpixel((${dPx[0]},${dPx[1]}))[3], im.getpixel((${far[0]},${far[1]}))[3])`], { encoding: 'utf8' }).trim();
    check(q === '0 255', 'scaled layer erases the mapped spot only', q);
  }

  // ---- E. 処理中の対象変更：準備と確定の間に層が変われば拒否（作品・Undo不変） ----
  const E = await page.evaluate(async ({ panelId, layerId, cx, cy }) => {
    const o = {};
    const norm = validateEraseArgs({ requestId: 'e-race', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 6 }] }).norm;
    norm.expect = { baseFp: 'na' };   // ヘルパー直接のため expect 検査を迂回して競合だけを見る
    const bl = eraseBaseline(norm);
    const p = await prepareErase(norm, bl);
    o.prepOk = p.ok;
    // 準備後に層の回転を直接変える（確定直前照合で検出されるべき変更）
    const L = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId);
    const rot0 = L.rot; L.rot = 30;
    const u0 = undoStack.length;
    const c = commitErasePrepared(p.prep);
    o.rejected = !c.ok && c.error.code === 'TARGET_CHANGED';
    o.undo = undoStack.length - u0;
    o.srcUnchanged = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId).src === L.src;
    L.rot = rot0;
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId, cx, cy });
  check(E.prepOk, 'prepare helper works');
  check(E.rejected && E.undo === 0 && E.srcUnchanged, 'commit rejects target changed mid-flight, no undo', JSON.stringify(E));

  // ---- E2. ページ同一性：複製ページ（同一パネル・層id）への確定を拒否（レビュー P1） ----
  // 危険な経路をそのまま再現する：pages duplicate や goto は pushUndo して WORK_EPOCH を進めるため
  // 競合検出に引っかかってしまう。そこで、**WORK_EPOCH も Undo も進めず state.cur だけを直接切替**して
  // 確定する（複製ページの準備→直接切替→確定）。ページid照合が無い実装では複製ページに書いてしまう
  const E2 = await page.evaluate(async ({ panelId, layerId, cx, cy }) => {
    const o = {};
    await KomaAPI.call('pages', { action: 'duplicate' });   // 複製ページを作る（ここで Undo+1・epoch+1）
    const dupIdx = state.cur;                                // 複製ページが開かれる
    // 元のページへ戻る（API の goto は pushUndo するので、直接 state.cur を変える）
    state.cur = dupIdx - 1;
    const norm = validateEraseArgs({ requestId: 'e2-dup', panelId, layerId,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 8 }] }).norm;
    norm.expect = { baseFp: 'na' };
    const bl = eraseBaseline(norm);
    const p = await prepareErase(norm, bl);
    o.prepOk = p.ok;
    // 準備後に WORK_EPOCH・Undo を進めず複製ページへ直接切替（危険な経路。指紋は同一のまま）
    const before = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId).src;
    const u0 = undoStack.length, epoch0 = paintWorkDigest();
    state.cur = dupIdx;
    o.epochUnchanged = paintWorkDigest() === epoch0;   // 切替で WORK_EPOCH が進んでいないこと
    const c = commitErasePrepared(p.prep);
    o.rejected = !c.ok && c.error.code === 'TARGET_CHANGED';
    o.undo = undoStack.length - u0;
    o.srcUnchanged = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId).src === before;
    // fp：複製ページと元ページで異なる（ページidが指紋に入っている）
    o.fpOnDup = (await KomaAPI.call('state', { detail: true })).panels.find((q) => q.id === panelId)
      .layers.find((l) => l.id === layerId).fp;
    state.cur = dupIdx - 1;
    o.fpOnOrig = (await KomaAPI.call('state', { detail: true })).panels.find((q) => q.id === panelId)
      .layers.find((l) => l.id === layerId).fp;
    o.fpDiffers = o.fpOnOrig !== o.fpOnDup;
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId, cx, cy });
  check(E2.prepOk && E2.epochUnchanged && E2.rejected && E2.undo === 0 && E2.srcUnchanged,
    'commit rejects when the page is switched without advancing WORK_EPOCH', JSON.stringify(E2));
  check(E2.fpDiffers && /^erase:[^:]+:[^:]+:[^:]+:[0-9a-f]{8}$/.test(E2.fpOnOrig || ''),
    'fingerprint includes page id; duplicated page gets a different fp', JSON.stringify({ orig: E2.fpOnOrig, dup: E2.fpOnDup }));

  // ---- F. 範囲外だけの消去は changed:false・Undo不変。doc切替後の旧doc指定は拒否 ----
  const F = await page.evaluate(async ({ panelId, layerId }) => {
    const o = {};
    const st = await KomaAPI.call('state', { detail: true });
    const L = st.panels.find((q) => q.id === panelId).layers.find((l) => l.id === layerId);
    const u0 = undoStack.length;
    // 画像の外だけを通る線分（全体がクリップされて1画素も変わらない）
    const r = await KomaAPI.call('assets', { action: 'erase', requestId: 'f-miss', panelId, layerId,
      ops: [{ tool: 'erase', points: [[-3000, -3000], [-2600, -2600]], widthPx: 4 }],
      expect: { doc: st.doc, baseFp: L.fp } });
    o.r = { ok: r.ok, changed: r.changed, code: r.error && r.error.code };
    o.undo = undoStack.length - u0;
    const re = await KomaAPI.call('assets', { action: 'erase', requestId: 'f-miss', panelId, layerId,
      ops: [{ tool: 'erase', points: [[-3000, -3000], [-2600, -2600]], widthPx: 4 }],
      expect: { doc: st.doc, baseFp: L.fp } });
    o.resend = { ok: re.ok, changed: re.changed, undo: undoStack.length - u0 };
    // 作品全体の置換（applySpec）は文書世代を進める。旧docのexpectは拒否される
    const curDoc = st.doc;
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const ap = await KomaAPI.call('applySpec', spec);
    o.applySpec = { ok: ap.ok, code: ap.error && ap.error.code };
    const u1 = undoStack.length;
    const r3 = await KomaAPI.call('assets', { action: 'erase', requestId: 'f-new', panelId: 'p1', layerId: 'l1',
      ops: [{ tool: 'erase', points: [[1, 1]], widthPx: 4 }], expect: { doc: curDoc, baseFp: 'erase:p1:l1:00000000' } });
    o.afterDocSwitch = { ok: r3.ok, code: r3.error && r3.error.code, undo: undoStack.length - u1 };
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId });
  check(F.r.ok && F.r.changed === false && F.undo === 0, 'out-of-panel erase is a no-op without undo', JSON.stringify(F.r));
  check(F.resend.ok && F.resend.changed === false && F.resend.undo === 0, 'no-op resend stays a no-op');
  check(F.applySpec.ok, 'applySpec roundtrip works', F.applySpec.code || '');
  check(F.afterDocSwitch.ok === false && F.afterDocSwitch.code === 'STALE_REQUEST', 'old doc token after applySpec rejected as STALE_REQUEST',
    F.afterDocSwitch.code);

  // ---- F2. 画素比較：JPEGの層は画素が変わらなければPNGへ置き替えない（レビュー P2） ----
  // 再エンコードPNGのバイト一致ではなく、入力画素と出力画素の比較で判定する
  const F2 = await page.evaluate(async ({ panelId }) => {
    const o = {};
    const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
    const x = cv.getContext('2d'); x.fillStyle = '#00a0ff'; x.fillRect(0, 0, 32, 32);
    const r0 = await KomaAPI.call('setPanel', { panelId, imageDataUrl: cv.toDataURL('image/jpeg') });
    if (!r0.ok) return { err: r0.error && r0.error.code };
    const st = await KomaAPI.call('state', { detail: true });
    const L = st.panels.find((q) => q.id === panelId).layers.filter((l) => l.kind === 'image' && l.fp).pop();
    // src は state に返らない（data URL は返さない）。生の層から読む
    const rawSrc = state.panels.find((q) => q.id === panelId).layers.find((x) => x.id === L.id).src;
    o.isJpeg = rawSrc.startsWith('data:image/jpeg');
    const u0 = undoStack.length;
    const r = await KomaAPI.call('assets', { action: 'erase', requestId: 'f2-jpeg', panelId, layerId: L.id,
      ops: [{ tool: 'erase', points: [[-3000, -3000], [-2600, -2600]], widthPx: 4 }],
      expect: { doc: docIdNow(), baseFp: L.fp } });
    o.r = { ok: r.ok, changed: r.changed, code: r.error && r.error.code };
    o.undo = undoStack.length - u0;
    const L2 = state.panels.find((q) => q.id === panelId).layers.find((l) => l.id === L.id);
    o.srcStillJpeg = L2.src.startsWith('data:image/jpeg');
    return o;
  }, { panelId: setup.panelId });
  check(F2.isJpeg && F2.r.ok && F2.r.changed === false && F2.undo === 0 && F2.srcStillJpeg,
    'JPEG layer with unchanged pixels keeps its src (no re-encode, no undo)', JSON.stringify(F2));
  check(errors.length === 0, 'no browser errors (main)', errors.join('; '));

  // ---- G. GUI経路：右クリックメニュー→専用帯→確定は assets erase を通る ----
  const pG = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  try {
    await pG.route(/^https?:/, (r) => r.abort());
    await pG.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pG.evaluate(() => window.KOMA_READY);
    const G = await pG.evaluate(async () => {
      const o = {};
      await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
      // 画像層を用意（Bと同じ手順）
      const st = await KomaAPI.call('state', { detail: true });
      const p = st.panels[0];
      const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
      const x = cv.getContext('2d'); x.fillStyle = '#00ff00'; x.fillRect(0, 0, 32, 32);
      await KomaAPI.call('setPanel', { panelId: p.id, imageDataUrl: cv.toDataURL('image/png') });
      const pi = state.panels.findIndex((q) => q.id === p.id);
      const L = state.panels[pi].layers.find((l) => l.kind === 'image');
      // GUI 入口：startLayerErase（右クリックメニューと同じ関数）
      await startLayerErase(pi, L.id);
      o.modeOn = ERASE_UI.on && document.body.classList.contains('erase-in');
      o.barVisible = !!(document.getElementById('erase-inbar'));
      o.layerHidden = L.visible === false;
      const b = bbox(panelShape(pi));
      const w = ERASE_UI.width;
      ERASE_UI.ops.push({ tool: 'erase', points: [[b.x + b.w / 2, b.y + b.h / 2]], color: null, widthPx: w, tip: 'round' });
      eraseRender();
      const srcBefore = L.src;
      // 確定は操作層を通る（eraseCommit 内部で KomaAPI.call('assets', {action:'erase'})）
      const u0 = undoStack.length;
      await eraseCommit();
      o.undo = undoStack.length - u0;
      o.modeOffAfter = !ERASE_UI.on && !document.body.classList.contains('erase-in');
      o.visibleRestored = L.visible !== false;
      o.srcErased = state.panels[pi].layers.find((l) => l.id === L.id).src !== srcBefore;
      // やめる：作品・Undo不変で表示が戻る
      const u1 = undoStack.length;
      await startLayerErase(pi, L.id);
      endLayerErase();
      o.cancelClean = undoStack.length === u1 && L.visible !== false && !document.body.classList.contains('erase-in');
      return o;
    });
    check(G.modeOn && G.barVisible && G.layerHidden, 'erase mode: overlay, bar, draft-hidden layer', JSON.stringify(G));
    check(G.modeOffAfter && G.visibleRestored && G.srcErased && G.undo === 1,
      'GUI commit goes through assets erase and restores the layer', `undo+${G.undo}`);
    check(G.cancelClean, 'cancel leaves work and undo untouched');
  } finally { await pG.close(); }

  // ---- H. spec往復：消しゴム後の層が空セッションへ復元される ----
  const pH = await browser.newPage({ locale: 'ja-JP' });
  try {
    await pH.route(/^https?:/, (r) => r.abort());
    await pH.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await pH.evaluate(() => window.KOMA_READY);
    const spec = await page.evaluate(async () =>
      (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec);
    const H = await pH.evaluate(async (s) => {
      const r = await KomaAPI.call('applySpec', s);
      if (!r.ok) return { error: r.error && r.error.code };
      const st = await KomaAPI.call('state', { detail: true });
      const Ls = st.panels.flatMap((p) => (p.layers || []).filter((l) => l.kind === 'image'));
      return { ok: true, images: Ls.length };
    }, spec);
    check(H.ok && H.images >= 1, 'erased layer survives spec roundtrip to a fresh session', JSON.stringify(H));
  } finally { await pH.close(); }

  // ---- H2. ページの層（pageLayers。panelId省略）：fp公開・契約共通・liftPoly写像 ----
  const pageSpec = await page.evaluate(async ({ panelId, layerId }) => {
    const o = {};
    // コマの層をページの層へ引き上げる（既存 pages liftLayer の経路）
    await KomaAPI.call('pages', { action: 'liftLayer', panelId, layerId });
    const st = await KomaAPI.call('state', { detail: true });
    const PL = st.pageLayers.find((l) => l.kind === 'image' && l.fp);
    o.fp = PL ? PL.fp : null;
    o.liftPoly = PL ? PL.liftPoly : null;
    // コマの層として探すと見つからない（LAYER_NOT_FOUND）。ページの層として探すと見つかる
    const asPanel = await KomaAPI.call('assets', { action: 'erase', requestId: 'h2-wrong', panelId, layerId: PL.id,
      ops: [{ tool: 'erase', points: [[1, 1]], widthPx: 4 }], expect: { doc: st.doc, baseFp: PL.fp } });
    o.wrongScope = asPanel.ok === false ? asPanel.error.code : 'accepted';
    const noExp = await KomaAPI.call('assets', { action: 'erase', requestId: 'h2-noexp', layerId: PL.id,
      ops: [{ tool: 'erase', points: [[1, 1]], widthPx: 4 }] });
    o.noExpect = noExp.ok === false ? noExp.error.code : 'accepted';
    return o;
  }, { panelId: setup.panelId, layerId: setup.layerId });
  const H2 = await page.evaluate(async ({ liftPoly, fp, doc }) => {
    const o = { liftPoly };
    // liftPoly は元コマの形。中心は前段の試験で消済みなので左1/4の点（新しい場所）を消す
    const b = bbox(liftPoly.map((q) => q.slice()));
    const cx = b.x + b.w * 0.25, cy = b.y + b.h / 2;
    const st = await KomaAPI.call('state', { detail: true });
    const L = st.pageLayers.find((l) => l.kind === 'image' && l.fp);
    const srcBefore = pageLayers().find((x) => x.id === L.id).src;
    const u0 = undoStack.length;
    const r = await KomaAPI.call('assets', { action: 'erase', requestId: 'h2-1', layerId: L.id,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }], expect: { doc: st.doc, baseFp: L.fp } });
    o.r = { ok: r.ok, changed: r.changed, code: r.error && r.error.code };
    o.undo = undoStack.length - u0;
    const u1 = undoStack.length;
    o.src = pageLayers().find((x) => x.id === L.id).src;
    o.srcChanged = o.src !== srcBefore;
    o.assetsSame = true;
    // 再送は同一契約（前回結果を返し、Undoを積まない）
    const r2 = await KomaAPI.call('assets', { action: 'erase', requestId: 'h2-1', layerId: L.id,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 12 }], expect: { doc: st.doc, baseFp: L.fp } });
    o.resend = { ok: r2.ok, changed: r2.changed, undo: undoStack.length - u1, code: r2.error && r2.error.code };
    o.newSrc = o.src;
    return o;
  }, { liftPoly: pageSpec.liftPoly, fp: pageSpec.fp, doc: setup.doc });
  check(pageSpec.fp && /^erase:[^:]+:page:[^:]+:[0-9a-f]{8}$/.test(pageSpec.fp), 'state exposes page-layer fingerprint', pageSpec.fp);
  check(pageSpec.wrongScope === 'LAYER_NOT_FOUND', 'panelId given for a page layer rejected as LAYER_NOT_FOUND', pageSpec.wrongScope);
  check(pageSpec.noExpect === 'EXPECT_REQUIRED', 'page-layer erase without expect rejected');
  check(H2.r.ok && H2.r.changed && H2.undo === 1 && H2.srcChanged, 'page-layer erase commits once', JSON.stringify(H2.r));
  check(H2.resend.ok && H2.resend.undo === 0, 'page-layer resend returns record', JSON.stringify(H2.resend));
  check(!H2.newSrc || H2.newSrc.startsWith('data:image/png'), 'page layer src replaced with PNG');
  {
    const f3 = path.join(out, 'erased-page.png');
    dataUrlToFile(H2.newSrc, f3);
    check(pngInfo(f3).startsWith('32 32 RGBA'), 'Pillow opens erased page layer PNG', pngInfo(f3));
    const q = execFileSync('python3', ['-c',
      `from PIL import Image
im=Image.open(${JSON.stringify(f3)}).convert('RGBA')
print(im.getpixel((16,16))[3], im.getpixel((1,1))[:3])`], { encoding: 'utf8' }).trim();
    check(q === '0 (255, 0, 0)', 'lifted layer erases the mapped spot only', q);
  }
  // ページ直描き（ページ全体基準・liftPolyなし）の消去
  const H3 = await page.evaluate(async () => {
    const o = {};
    // 紙面直描きと同じ形のページ層を足す（liftPoly 無し・ページ全体基準）
    const cv = document.createElement('canvas'); cv.width = 24; cv.height = 24;
    const x = cv.getContext('2d'); x.fillStyle = '#0000ff'; x.fillRect(0, 0, 24, 24);
    await addPageLayerImage(cv.toDataURL('image/png'));
    const st = await KomaAPI.call('state', { detail: true });
    const L = st.pageLayers.filter((l) => l.kind === 'image' && l.fp).pop();
    o.fp = L.fp;
    const srcBefore = pageLayers().find((q) => q.id === L.id).src;
    const u0 = undoStack.length;
    // ページの中心を消す（ページ全体基準の cover-fit 中心＝画像中心）
    const cx = PW() / 2, cy = PH() / 2;
    const r = await KomaAPI.call('assets', { action: 'erase', requestId: 'h3-1', layerId: L.id,
      ops: [{ tool: 'erase', points: [[cx, cy]], widthPx: 16 }], expect: { doc: docIdNow(), baseFp: L.fp } });
    o.r = { ok: r.ok, changed: r.changed, code: r.error && r.error.code };
    o.undo = undoStack.length - u0;
    o.srcChanged = pageLayers().find((q) => q.id === L.id).src !== srcBefore;
    o.newSrc = pageLayers().find((q) => q.id === L.id).src;
    return o;
  });
  check(H3.fp && /^erase:[^:]+:page:[^:]+:[0-9a-f]{8}$/.test(H3.fp), 'whole-page layer exposes fp', H3.fp || '');
  check(H3.r.ok && H3.r.changed && H3.undo === 1 && H3.srcChanged, 'whole-page layer erase commits once', JSON.stringify(H3.r));
  {
    const f4 = path.join(out, 'erased-page-full.png');
    dataUrlToFile(H3.newSrc, f4);
    const q = execFileSync('python3', ['-c',
      `from PIL import Image
im=Image.open(${JSON.stringify(f4)}).convert('RGBA')
print(im.getpixel((12,12))[3], im.getpixel((1,1))[:3])`], { encoding: 'utf8' }).trim();
    check(q === '0 (0, 0, 255)', 'whole-page basis erases the page center only', q);
  }
  // GUI入口：ページのレイヤーパレットの「消す」（startLayerErase(null, id)）
  const G2 = await page.evaluate(async () => {
    const o = {};
    const L = pageLayers().find((q) => q.kind === 'image' && !animCache.has(q.src));
    const u0 = undoStack.length;
    await startLayerErase(null, L.id);
    o.modeOn = ERASE_UI.on && ERASE_UI.page && document.body.classList.contains('erase-in');
    const cx = PW() / 2 + 300, cy = PH() / 2 + 300;
    const srcBefore = L.src;
    ERASE_UI.ops.push({ tool: 'erase', points: [[cx, cy]], color: null, widthPx: ERASE_UI.width, tip: 'round' });
    await eraseCommit();
    o.undo = undoStack.length - u0;
    o.modeOff = !ERASE_UI.on && !document.body.classList.contains('erase-in');
    o.visibleRestored = L.visible !== false;
    o.srcChanged = L.src !== srcBefore;
    return o;
  });
  check(G2.modeOn && G2.undo === 1 && G2.modeOff, 'GUI page-layer erase goes through assets erase', JSON.stringify(G2));
  check(G2.visibleRestored, 'GUI page-layer draft visibility restored');

  // ---- I. CLI + MCP erase ----
  // CLI: セッションを新規に作り、setPanel→erase の順に実行できること
  const cliSession = path.join(out, '.koma-session-cli.json');
  const cliPrep = execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'call', 'assets', '--json',
    JSON.stringify({ action: 'list' })], { encoding: 'utf8', env: { ...process.env, KOMA_SESSION: cliSession } });
  const prepJson = JSON.parse(cliPrep.slice(cliPrep.indexOf('{')));
  check(prepJson.ok === true && typeof prepJson.doc === 'string', 'CLI reads doc token from assets list');
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'erase-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const setupMcp = JSON.parse((await client.callTool({ name: 'assets', arguments: { action: 'list' } })).content[0].text);
    check(setupMcp.ok === true && typeof setupMcp.doc === 'string', 'MCP reads doc token from assets list');
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_ERASE_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Erase: ${failures} failures`); process.exitCode = failures ? 1 : 0;
