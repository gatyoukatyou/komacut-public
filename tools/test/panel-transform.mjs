// #20 S4: whole-panel move / uniform scale / rotate (page-px math, centroid).
// Core math units, API validation + contracts, GUI drag discrimination,
// buttons, neighbor invariance, undo, spec roundtrip, PNG pixels, EN, MCP.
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
const { polyCentroid, translatePolyPage, scalePolyPage, rotatePolyPage,
  clampDeltaToBounds, validateTransformPoly, polyArea, toPage, fromPage, PAGES } = core;
const out = process.env.KOMA_S4_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-s4-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// ---- A. core math units (Node, no browser) ----
{
  const sq = [[0, 0], [100, 0], [100, 50], [0, 50]];
  const c = polyCentroid(sq);
  check(near(c[0], 50) && near(c[1], 25), 'centroid is vertex average');
  check(JSON.stringify(translatePolyPage(sq, 10, -5)[0]) === JSON.stringify([10, -5]), 'translate shifts all');
  const s2 = scalePolyPage(sq, 50, 25, 2);
  const w = Math.max(...s2.map((p) => p[0])) - Math.min(...s2.map((p) => p[0]));
  const h = Math.max(...s2.map((p) => p[1])) - Math.min(...s2.map((p) => p[1]));
  check(near(w, 200) && near(h, 100) && near(w / h, 2), 'uniform scale keeps aspect');
  // same normalized op on tall vs wide shapes scales page-space ratios equally
  for (const [shape, other] of [['v', 'wide']]) {
    const pv = toPage([[0, 0.25], [1, 0.25], [1, 0.5], [0, 0.5]], false,
      { W: PAGES[shape].W, H: PAGES[shape].H, margin: 40 });
    const pw = toPage([[0, 0.25], [1, 0.25], [1, 0.5], [0, 0.5]], false,
      { W: PAGES[other].W, H: PAGES[other].H, margin: 40 });
    const bv = [Math.max(...pv.map((p) => p[0])) - Math.min(...pv.map((p) => p[0])),
                Math.max(...pv.map((p) => p[1])) - Math.min(...pv.map((p) => p[1]))];
    const bw = [Math.max(...pw.map((p) => p[0])) - Math.min(...pw.map((p) => p[0])),
                Math.max(...pw.map((p) => p[1])) - Math.min(...pw.map((p) => p[1]))];
    const cv = polyCentroid(pv), cw = polyCentroid(pw);
    const sv = scalePolyPage(pv, cv[0], cv[1], 1.5), sw = scalePolyPage(pw, cw[0], cw[1], 1.5);
    const rv = [(Math.max(...sv.map((p) => p[0])) - Math.min(...sv.map((p) => p[0]))) / bv[0],
                (Math.max(...sv.map((p) => p[1])) - Math.min(...sv.map((p) => p[1]))) / bv[1]];
    const rw = [(Math.max(...sw.map((p) => p[0])) - Math.min(...sw.map((p) => p[0]))) / bw[0],
                (Math.max(...sw.map((p) => p[1])) - Math.min(...sw.map((p) => p[1]))) / bw[1]];
    check(rv.every((v) => near(v, 1.5, 1e-9)) && rw.every((v) => near(v, 1.5, 1e-9)),
      `${shape}/${other} scale in page px is shape-independent`, JSON.stringify({ rv, rw }));
  }
  const r90 = rotatePolyPage([[0, 0], [100, 0]], 50, 0, 90).map((p) => p.map(Math.round));
  check(JSON.stringify(r90) === JSON.stringify([[50, -50], [50, 50]]), '90deg CW maps top edge to right edge');
  const rn = rotatePolyPage(sq, 50, 25, -90);
  check(near(polyArea(rn), 5000, 1e-6), 'rotation preserves area');
  const back = rotatePolyPage(rotatePolyPage(sq, 50, 25, 37), 50, 25, -37);
  check(back.every((p, i) => near(p[0], sq[i][0], 1e-9) && near(p[1], sq[i][1], 1e-9)), 'rotate inverse restores');
  check(JSON.stringify(clampDeltaToBounds(0, 0, 100, 100, 1000, -1000, -8, -8, 108, 108)) === JSON.stringify([8, -8]),
    'delta clamped uniformly to bounds');
  check(validateTransformPoly(sq).ok, 'valid poly accepted');
  check(validateTransformPoly([[0, 0], [10, 10], [10, 0], [0, 10]]).code === 'SELF_INTERSECT', 'bowtie rejected');
  check(validateTransformPoly([[0, 0], [5, 5], [10, 10]]).code === 'NO_AREA', 'degenerate rejected');
  check(validateTransformPoly([[0, 0], [1, 1]]).code === 'BAD_POINTS', 'short poly rejected');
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
  const scr = await page.evaluate(() => {
    const r = canvas.getBoundingClientRect();
    const t = -VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const k = VIEW.k || 1;
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, co, si, k, W: PW(), H: PH() };
  });
  const toXY = (px, py) => {
    const ax = (px - scr.W / 2) * scr.k, ay = (py - scr.H / 2) * scr.k;
    return [scr.cx + ax * scr.co + ay * scr.si, scr.cy + (-ax * scr.si + ay * scr.co)];
  };

  // ---- B. API move/scale/rotate contracts ----
  const B = await page.evaluate(async () => {
    const o = {};
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    const before = JSON.stringify(st.panels[0].poly);
    const nb = JSON.stringify(state.panels[1].poly);
    const layersBefore = JSON.stringify(state.panels[0].layers);
    const u0 = undoStack.length;
    o.badPanel = (await KomaAPI.call('reshapePanel', { action: 'move', panelId: 'nope', dx: 0.1 })).error.code;
    o.badMove = (await KomaAPI.call('reshapePanel', { action: 'move', panelId: pid, dx: NaN })).error.code;
    o.badMove2 = (await KomaAPI.call('reshapePanel', { action: 'move', panelId: pid })).error.code;
    o.badFactor = (await KomaAPI.call('reshapePanel', { action: 'scale', panelId: pid, factor: 0 })).error.code;
    o.badFactor2 = (await KomaAPI.call('reshapePanel', { action: 'scale', panelId: pid, factor: -2 })).error.code;
    o.badAngle = (await KomaAPI.call('reshapePanel', { action: 'rotate', panelId: pid, angle: 'x' })).error.code;
    o.badAngle2 = (await KomaAPI.call('reshapePanel', { action: 'rotate', panelId: pid })).error.code;
    o.rejectedUndo = undoStack.length - u0;
    const m = await KomaAPI.call('reshapePanel', { action: 'move', panelId: pid, dx: 0.05, dy: 0 });
    o.move = { ok: m.ok, has: !!m.moved };
    const s1 = await KomaAPI.call('state', { detail: true });
    o.movedShift = s1.panels[0].poly[0][0] - JSON.parse(before)[0][0];
    o.neighborSame = JSON.stringify(state.panels[1].poly) === nb;
    o.layersSame = JSON.stringify(state.panels[0].layers) === layersBefore;
    o.idSame = s1.panels[0].id === pid;
    o.undo1 = undoStack.length - u0;
    const sc = await KomaAPI.call('reshapePanel', { action: 'scale', panelId: pid, factor: 1.2 });
    const rt = await KomaAPI.call('reshapePanel', { action: 'rotate', panelId: pid, angle: 30 });
    o.ok23 = sc.ok && rt.ok;
    o.undo3 = undoStack.length - u0;
    // overlap allowed (edit parity): move onto the next panel succeeds
    const ov = await KomaAPI.call('reshapePanel', { action: 'move', panelId: pid, dx: 0.5, dy: 0.3 });
    o.overlapOk = ov.ok === true;
    return o;
  });
  check(B.badPanel === 'PANEL_NOT_FOUND', 'unknown panel rejected');
  check(B.badMove === 'BAD_MOVE' && B.badMove2 === 'MISSING_ARG', 'move arg errors', `${B.badMove},${B.badMove2}`);
  check(B.badFactor === 'BAD_FACTOR' && B.badFactor2 === 'BAD_FACTOR', 'factor errors');
  check(B.badAngle === 'BAD_ANGLE' && B.badAngle2 === 'BAD_ANGLE', 'angle errors');
  check(B.rejectedUndo === 0, 'rejections consume no undo (M-18)', `+${B.rejectedUndo}`);
  check(B.move.ok && B.move.has, 'move commits');
  check(Math.abs(B.movedShift - 0.05) < 0.002, 'normalized dx shifts drawable width', `dx=${B.movedShift}`);
  check(B.neighborSame && B.layersSame && B.idSame, 'neighbors, layers and ids untouched');
  check(B.undo1 === 1, 'one success costs one undo', `+${B.undo1}`);
  check(B.ok23, 'scale+rotate commit');
  check(B.undo3 === 3, 'each success costs one undo', `+${B.undo3}`);
  check(B.overlapOk, 'overlap allowed like edit');

  // ---- C. spec roundtrip error + undo restores exact poly ----
  const C = await page.evaluate(async () => {
    const o = {};
    const before = JSON.stringify(state.panels[0].poly);
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    await KomaAPI.call('applySpec', spec);
    const after = JSON.stringify(state.panels[0].poly);
    const a = JSON.parse(before), b = JSON.parse(after);
    let max = 0;
    for (let i = 0; i < a.length; i++) {
      max = Math.max(max, Math.abs(a[i][0] - b[i][0]), Math.abs(a[i][1] - b[i][1]));
    }
    o.roundErr = max;
    await KomaAPI.call('reshapePanel', { action: 'rotate', panelId: state.panels[0].id, angle: 17 });
    const mid = JSON.stringify(state.panels[0].poly);
    await KomaAPI.call('undo');
    o.restored = JSON.stringify(state.panels[0].poly) === mid ? 'same-kept?' : 'reverted';
    o.reverted = JSON.stringify(state.panels[0].poly) !== mid;
    return o;
  });
  check(C.roundErr < 2e-4, 'spec roundtrip rounding bounded', `err=${C.roundErr}`);
  check(C.reverted, 'undo restores pre-rotate poly');

  // ---- D. GUI: frame-edit drag moves whole panel; corner still edits vertex ----
  // Phase 4: #rig-on は廃止。二段選択（クリック→もう一度クリック）で形の編集に入る。
  // 二段目は同じ座標を2回クリックする（1回目=選択、2回目=形の編集へ）
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
  });
  const polyBox = await page.evaluate(() => {
    const poly = panelShape(1);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  // click panel 1 body once: selects, no undo, no move
  let bodyPt = toXY((polyBox[0] + polyBox[2]) / 2, (polyBox[1] + polyBox[3]) / 2);
  const D0 = await page.evaluate(() => ({ u: undoStack.length, poly: JSON.stringify(state.panels[1].poly) }));
  await page.mouse.move(bodyPt[0], bodyPt[1]);
  await page.mouse.down();
  await page.mouse.up();
  const D1 = await page.evaluate(() => ({ u: undoStack.length, poly: JSON.stringify(state.panels[1].poly),
    sel: state.sel && state.sel.kind === 'panel' ? state.sel.i : -1,
    active: !!(Studio.FRAME && Studio.FRAME.active) }));
  check(D1.u === D0.u && D1.poly === D0.poly && D1.sel === 1 && !D1.active, 'click selects without moving or undo');
  // Explicit control enters frame edit; repeated content selection must not.
  await page.mouse.move(bodyPt[0], bodyPt[1]);
  await page.mouse.down();
  await page.mouse.up();
  await page.click('#edit-frame');
  const D1b = await page.evaluate(() => ({ active: !!(Studio.FRAME && Studio.FRAME.active), pi: Studio.FRAME.pi }));
  check(D1b.active && D1b.pi === 1, 'explicit control enters frame edit', JSON.stringify(D1b));
  // HUD が出ると紙面の位置・大きさが変わるので、入力座標を計算し直す
  const bodyPt2 = await page.evaluate(() => {
    const poly = panelShape(1);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const r = canvas.getBoundingClientRect();
    const t = -VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const k = VIEW.k || 1;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const px = (Math.min(...xs) + Math.max(...xs)) / 2, py = (Math.min(...ys) + Math.max(...ys)) / 2;
    const ax = (px - PW() / 2) * k, ay = (py - PH() / 2) * k;
    return [cx + ax * co + ay * si, cy + (-ax * si + ay * co)];
  });
  const bodyPt0 = bodyPt;
  bodyPt = bodyPt2;
  // drag body by (+40px, +20px screen): whole panel shifts, vertex count same, neighbor same.
  // (larger drags hit the ±8% page clamp, like vertex drags; units below are normalized)
  const beforeDrag = await page.evaluate(() => ({
    me: JSON.stringify(state.panels[1].poly),
    nb: JSON.stringify(state.panels[0].poly),
    box: (() => { const poly = panelShape(1);
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })(),
    n: state.panels[1].poly.length, u: undoStack.length,
  }));
  await page.mouse.move(bodyPt[0], bodyPt[1]);
  await page.mouse.down();
  await page.mouse.move(bodyPt[0] + 40, bodyPt[1] + 20, { steps: 5 });
  await page.mouse.up();
  const D2 = await page.evaluate((b) => {
    const me = state.panels[1].poly;
    const dx = me.map((q, i) => q[0] - b.me[i][0]);
    const dy = me.map((q, i) => q[1] - b.me[i][1]);
    const poly = panelShape(1);
    const xs = poly.map((p) => p[0]);
    return { n: me.length, sameDx: dx.every((v) => Math.abs(v - dx[0]) < 1e-9),
             sameDy: dy.every((v) => Math.abs(v - dy[0]) < 1e-9),
             nbSame: JSON.stringify(state.panels[0].poly) === b.nb,
             undo: undoStack.length - b.u,
             movedPx: Math.min(...xs) - b.box[0] };
  }, { me: JSON.parse(beforeDrag.me), nb: beforeDrag.nb, u: beforeDrag.u, box: beforeDrag.box });
  check(D2.n === JSON.parse(beforeDrag.me).length && D2.sameDx && D2.sameDy, 'drag shifts all vertices equally');
  check(D2.nbSame, 'neighbor untouched by drag');
  check(D2.undo === 1 && D2.movedPx > 10, 'drag costs one undo and visibly moves', `movedPx=${D2.movedPx}`);
  // corner drag still edits a vertex (discrimination)
  const corner = await page.evaluate(() => {
    const poly = panelShape(1);
    return { x: poly[0][0], y: poly[0][1], n: state.panels[1].poly.length,
             me: JSON.stringify(state.panels[1].poly), u: undoStack.length };
  });
  const [ccx, ccy] = toXY(corner.x, corner.y);
  await page.mouse.move(ccx, ccy);
  await page.mouse.down();
  await page.mouse.move(ccx + 60, ccy + 30, { steps: 5 });
  await page.mouse.up();
  const D3 = await page.evaluate((b) => {
    const me = state.panels[1].poly;
    const changed = me.filter((q, i) => Math.abs(q[0] - b.me[i][0]) > 1e-9 || Math.abs(q[1] - b.me[i][1]) > 1e-9).length;
    return { n: me.length, changed, sameN: me.length === b.n };
  }, corner);
  check(D3.sameN && D3.changed >= 1 && D3.changed < D3.n, 'corner drag edits vertices, not the whole panel',
    JSON.stringify({ n: D3.n, changed: D3.changed }));
  // scale/rotate buttons: 形の編集中は「セッションで1段」。編集中の操作は追加のundoを積まない
  const BT0 = await page.evaluate(async () => {
    const inSession = !!(Studio.FRAME && Studio.FRAME.active);
    const u0 = undoStack.length;
    const before = JSON.stringify(state.panels[1].poly);
    state.sel = { kind: 'panel', i: 1 }; syncInspector();
    document.getElementById('rig-bigger').click();
    await new Promise((r) => setTimeout(r, 400));
    const afterBig = JSON.stringify(state.panels[1].poly);
    document.getElementById('rig-rot-r').click();
    await new Promise((r) => setTimeout(r, 400));
    const afterRot = JSON.stringify(state.panels[1].poly);
    return { inSession, changed1: afterBig !== before, changed2: afterRot !== afterBig,
             midUndo: undoStack.length - u0, n: state.panels[1].poly.length };
  });
  // 確定（Enter）でセッションが閉じる。既に1段積まれているので履歴は増えない
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const BT = await page.evaluate(() => ({ active: !!(Studio.FRAME && Studio.FRAME.active) }));
  check(BT0.changed1 && BT0.changed2 && BT0.inSession && BT0.midUndo === 0 && !BT.active,
    'scale/rotate inside a frame-edit session add no undo step; confirm closes the session',
    JSON.stringify({ ...BT0, active: BT.active }));
  // export pixels move with the panel
  const png = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
  const pf = path.join(out, 'moved.png');
  fs.writeFileSync(pf, Buffer.from(png.split(',')[1], 'base64'));
  const px = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(pf)}).convert('RGB')
print(im.size)`], { encoding: 'utf8' }).trim();
  check(/^\(\d+, \d+\)$/.test(px), 'export opens after transform', px);
  await page.screenshot({ path: path.join(out, 's4-wide.png') });
  console.log('PASS screenshot s4-wide', path.join(out, 's4-wide.png'));

  // ---- E. EN + narrow + MCP ----
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => [
    document.getElementById('rig-smaller').textContent,
    document.getElementById('rig-bigger').textContent,
  ]);
  check(enLabels[0] !== '縮小' && enLabels[1] !== '拡大', 'EN rig buttons', enLabels.join('/'));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(() => showTab('sel'));
    await narrow.evaluate(() => { state.sel = { kind:'panel', i:0 }; Studio.enterFrameEdit(0); });
    await narrow.evaluate(() => {
      document.getElementById('pal-shape').scrollIntoView({ block: 'center' });
    });
    await narrow.waitForTimeout(300);
    const nv = await narrow.evaluate(() => {
      const ids = ['rig-smaller', 'rig-bigger', 'rig-rot-l', 'rig-rot-r'];
      return ids.every((x) => !!document.getElementById(x));
    });
    check(nv, 'narrow has rig buttons');
    await narrow.screenshot({ path: path.join(out, 's4-narrow.png') });
    console.log('PASS screenshot s4-narrow', path.join(out, 's4-narrow.png'));
  } finally { await narrow.close(); }
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 's4-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const j = (r) => JSON.parse(r.content[0].text);
    const st = j(await client.callTool({ name: 'state', arguments: {} }));
    const pid = st.panels[0].id;
    const r = j(await client.callTool({ name: 'reshapePanel', arguments: { action: 'move', panelId: pid, dx: 0.02 } }));
    check(r.ok === true && r.moved === pid, 'MCP move commits');
    const bad = await client.callTool({ name: 'reshapePanel', arguments: { action: 'scale', panelId: pid, factor: 0 } })
      .then((x) => j(x)).catch((e) => ({ ok: false, error: { code: 'zod:' + e.code } }));
    check(bad.ok === false, 'MCP rejects bad factor', JSON.stringify(bad.error || bad).slice(0, 80));
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_S4_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Panel transform: ${failures} failures`); process.exitCode = failures ? 1 : 0;
