/**
 * 3Dデッサン人形の描画（線画・シルエット・陰影）の試験。ヘッドレス Chromium で studio.html を開く。
 *
 *   A. 3D機能は使うまで初期化しない：開いただけ・線画とシルエットを描いただけでは WebGL を作らない。陰影を描くと1つだけ作る
 *   B. 重なりの前後：線画の塗り（部品を奥から重ねる）で見える部品と、この試験で別に書いた描画（関節の計算・カメラ・WebGL の深さの比較を
 *      core を使わずに行う）で見える部品を、画素ごとに比べる。腕を胴の前・後ろに置いた姿勢・正面と斜めと横・体型2つ
 *   C. 陰影とシルエットの形が重なる（陰影の行列と、線画の写し方が同じ）
 *   D. WebGL が使えないブラウザでは、陰影を線画に落とし（fallback:'NO_WEBGL'）、例外を出さない
 *   E. 1枚を描く時間（1200×1600）。線画と陰影
 *   F. 証跡：KOMA_FIG3D_EVIDENCE にフォルダを渡すと、写真を書き出す（体型2つ×姿勢3つ×カメラ3つ×表示3つ。体型の値 0・0.5・1 の立ちポーズも）
 *   G. 頭のアタリ（線画・陰影。前からだけ出て、切り替えで消える）と、胴の境目を描かない組
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure3d-render.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { timingCheck } from './lib/env.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const EVIDENCE = process.env.KOMA_FIG3D_EVIDENCE || '';

const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2], a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const deg = C.quatAxisAngle, X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
// 姿勢（仮人形の試験 figure3d-mannequin.mjs と同じ）
const POSES = {
  stand: C.poseStand(),
  armsFront: C.normalizePose({ bones:{ leftUpperArm:mul(deg(Y, -70), deg(Z, -40)), leftLowerArm:deg(Y, -100), rightUpperArm:mul(deg(Y, 70), deg(Z, 40)), rightLowerArm:deg(Y, 100), spine:deg(X, 10) } }).pose,
  // 手を背中の真ん中で組む（上腕を下げて後ろへ振り、内側へねじって、肘を曲げる。右腕は左の鏡）
  armsBack: (() => { const L = C.normalizePose({ bones:{ leftUpperArm:mul(deg(Y, 35), mul(deg(Z, -60), deg(X, 135))), leftLowerArm:deg(Y, -70) } }).pose;
    return { ...L, bones:{ ...L.bones, ...C.poseMirror(L).bones } }; })(),
};
const CAMS = { front:{ yaw:0, pitch:0, fov:30 }, threeQuarter:{ yaw:35, pitch:5, fov:30 }, side:{ yaw:90, pitch:0, fov:30 } };
const NAMES = C.FIG3D_BONES.map(b => b[0]);

/* ---- 別に書いた描画の下ごしらえ（core の poseJoints・poseCamera・行列を使わない） ----
   回転は行列で合成し、カメラは「世界を −yaw・+pitch だけ回してから、決まった距離から見る」形で組む（tools/test/lib/pose3d_ref.py と同じ考え方） */
const qm = ([x, y, z, w]) => [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
const mm = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const mv = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
function referenceClip(body, pose, camera, W, H){
  const S = C.fig3dSkeleton(body), mesh = C.fig3dMannequin(body), Rw = {}, J = {}, rest = S.rest;
  for (const [b, p] of C.FIG3D_BONES){
    const local = pose.bones[b] ? qm(pose.bones[b]) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    if (!p){ Rw[b] = local; J[b] = rest[b].map((v, i) => v + pose.root.position[i]); continue; }
    J[b] = mv(Rw[p], rest[b].map((v, i) => v - rest[p][i])).map((v, i) => v + J[p][i]);
    Rw[b] = mm(Rw[p], local);
  }
  const yaw = camera.yaw * Math.PI / 180, pitch = camera.pitch * Math.PI / 180, c = Math.cos, s = Math.sin;
  const V = mm([[1, 0, 0], [0, c(pitch), -s(pitch)], [0, s(pitch), c(pitch)]], [[c(-yaw), 0, s(-yaw)], [0, 1, 0], [-s(-yaw), 0, c(-yaw)]]);
  const t = 1 / Math.tan(camera.fov * Math.PI / 360), dist = 1.1 * t, near = .05, far = 30, aspect = W / H;
  const clip = [], part = [], idx = [];
  mesh.parts.forEach(pt => {
    const base = clip.length / 4, b = pt.bone, k = NAMES.indexOf(b);
    for (let i = 0; i < pt.pos.length; i += 3){
      const w = mv(Rw[b], [pt.pos[i] - rest[b][0], pt.pos[i + 1] - rest[b][1], pt.pos[i + 2] - rest[b][2]]).map((v, j) => v + J[b][j]);
      const q = mv(V, [w[0], w[1] - .86, w[2]]), depth = dist - q[2];
      clip.push(q[0] * t / aspect, q[1] * t, ((depth - near) / (far - near) * 2 - 1) * depth, depth);
      part.push(k);
    }
    for (const i of pt.idx) idx.push(base + i);
  });
  return { clip, part, idx };
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
async function open(args = []){
  const browser = await chromium.launch({ executablePath:CHROME, args });
  const page = await (await browser.newContext({ viewport:{ width:1400, height:1000 }, locale:'ja-JP' })).newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  // WebGL を作った回数を数える（3D機能は使うまで初期化しない、の確かめ）
  await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; window.__webgl = 0;
    HTMLCanvasElement.prototype.getContext = function(type, ...rest){ if (/webgl/.test(type)) window.__webgl++; return get.call(this, type, ...rest); }; });
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  return { browser, page, errs };
}
// 画面の中で使う下ごしらえ：線画・陰影を描いて、塗りの数を数える
const PAGE_LIB = () => {
  window.__fig3d = {
    canvas(W, H){ const c = document.createElement('canvas'); c.width = W; c.height = H; return c; },
    pose(body, pose, camera){ return { mesh:fig3dMannequin(body), S:fig3dSkeleton(body), P:{ ...pose, camera } }; },
    ink(c){ const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; return n; },
  };
};

const { browser, page, errs } = await open();
try {
  await page.evaluate(PAGE_LIB);
  console.log('--- A. 3D機能は使うまで初期化しない ---');
  const a = await page.evaluate(({ POSES, CAMS }) => {
    const at0 = window.__webgl, L = __fig3d, c = L.canvas(600, 800);
    for (const mode of ['line', 'silhouette']){ const { mesh, S, P } = L.pose('watari', POSES.armsFront, CAMS.threeQuarter); paintFigure3d(c.getContext('2d'), mesh, P, S, { mode, W:600, H:800 }); }
    const afterLine = window.__webgl, glBefore = FIG3D_GL.gl;
    const { mesh, S, P } = L.pose('watari', POSES.armsFront, CAMS.threeQuarter);
    const r1 = paintFigure3d(c.getContext('2d'), mesh, P, S, { mode:'shaded', W:600, H:800 }), r2 = paintFigure3d(c.getContext('2d'), mesh, P, S, { mode:'shaded', W:600, H:800 });
    return { at0, afterLine, glBefore:glBefore === null, afterShaded:window.__webgl, r1, r2, ink:L.ink(c) };
  }, { POSES, CAMS });
  check(a.at0 === 0, '開いただけでは WebGL を作らない', JSON.stringify(a));
  check(a.afterLine === 0 && a.glBefore, '線画とシルエットを描いても WebGL を作らない', JSON.stringify(a));
  const hasGL = a.r1.mode === 'shaded';
  if (hasGL) check(a.afterShaded === 1 && a.r2.mode === 'shaded' && a.ink > 1000, '陰影を描くと WebGL を1つだけ作り、2回目は使い回す', JSON.stringify(a));
  else console.log('SKIP このブラウザでは WebGL が使えないので、陰影の確かめ（A の後半・B・C）を飛ばす');

  console.log('--- B. 重なりの前後（深さの比較で描いた絵と比べる） ---');
  if (hasGL){
    const rows = [];
    for (const body of C.FIG3D_BODIES) for (const [pn, pose] of Object.entries(POSES)) for (const [cn, camera] of Object.entries(CAMS)){
      const ref = referenceClip(body, pose, camera, 600, 800);
      const r = await page.evaluate(({ body, pose, camera, ref, NAMES }) => {
        const W = 600, H = 800, L = __fig3d, n = NAMES.length;
        const pal = [...Array(n).keys()].map(i => [30 + 60 * (i % 4), 30 + 80 * (Math.floor(i / 4) % 3), 60 + 120 * (Math.floor(i / 12) % 2)]);
        // 別に書いた描画：WebGL の深さの比較。色は部品ごと（ぼかしなし）
        const cv = L.canvas(W, H), gl = cv.getContext('webgl', { antialias:false, preserveDrawingBuffer:true });
        const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
        const pr = gl.createProgram();
        gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec4 aC; attribute vec3 aK; varying vec3 v; void main(){ gl_Position = aC; v = aK; }'));
        gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, 'precision highp float; varying vec3 v; void main(){ gl_FragColor = vec4(v, 1.); }'));
        gl.linkProgram(pr); gl.useProgram(pr);
        const col = []; for (const k of ref.part) col.push(...pal[k].map(v => v / 255));
        const bind = (name, data, size) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); const l = gl.getAttribLocation(pr, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); };
        bind('aC', ref.clip, 4); bind('aK', col, 3);
        const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ref.idx), gl.STATIC_DRAW);
        gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
        gl.drawElements(gl.TRIANGLES, ref.idx.length, gl.UNSIGNED_SHORT, 0);
        const truth = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, truth);
        // 線画の塗り：core の部品を奥から、部品ごとの色で塗る
        const { mesh, S, P } = L.pose(body, pose, camera), c2 = L.canvas(W, H), x = c2.getContext('2d'), k = H / POSE_VIEW.frame;
        const parts = figure3dDrawParts(mesh, P, S, { seam:false });   // 部品ごとの色で塗る（まとめない）
        for (const p of parts){ x.fillStyle = `rgb(${pal[NAMES.indexOf(p.bone)].join(',')})`; x.beginPath(); for (let i = 0; i < p.fill.length; i += 6){ x.moveTo(W / 2 + p.fill[i] * k, H / 2 + p.fill[i + 1] * k); x.lineTo(W / 2 + p.fill[i + 2] * k, H / 2 + p.fill[i + 3] * k); x.lineTo(W / 2 + p.fill[i + 4] * k, H / 2 + p.fill[i + 5] * k); x.closePath(); } x.fill(); }
        const painted = x.getImageData(0, 0, W, H).data;
        const id = (d, i) => { if (d[i + 3] < 250) return -1; let best = -1, bd = 1e9; pal.forEach((c, j) => { const e = Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]); if (e < bd){ bd = e; best = j; } }); return bd <= 6 ? best : -2; };
        let both = 0, diff = 0; const pairs = {};
        for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++){
          const a = id(truth, 4 * ((H - 1 - y) * W + xx)), b = id(painted, 4 * (y * W + xx));   // readPixels は下から
          if (a < 0 || b < 0) continue;
          both++; if (a !== b){ diff++; const key = NAMES[a] + '>' + NAMES[b]; pairs[key] = (pairs[key] || 0) + 1; }
        }
        const top = Object.entries(pairs).sort((p, q) => q[1] - p[1]).slice(0, 3);
        const arms = Object.entries(pairs).filter(([kk]) => /Arm|Hand/.test(kk) && /(chest|spine|hips)/.test(kk)).reduce((s, [, v]) => s + v, 0);
        return { both, diff, arms, top };
      }, { body, pose, camera, ref, NAMES });
      rows.push({ body, pn, cn, ...r, ratio:r.diff / r.both, armRatio:r.arms / r.both });
    }
    for (const r of rows) console.log(`  ${r.body} ${r.pn.padEnd(9)} ${r.cn.padEnd(12)} 違う画素 ${(100 * r.ratio).toFixed(2)}%（腕と胴の取り違え ${(100 * r.armRatio).toFixed(2)}%）  ${r.top.map(([k, v]) => `${k}:${v}`).join(' ')}`);
    const arm = rows.filter(r => r.pn !== 'stand');
    check(arm.every(r => r.armRatio < .005), '腕を胴の前・後ろに置いた姿勢で、腕と胴の前後の取り違えは、見える画素の0.5%未満（深さの比較で描いた絵と比べて）',
      arm.filter(r => r.armRatio >= .005).map(r => `${r.body} ${r.pn} ${r.cn} ${(100 * r.armRatio).toFixed(2)}%`).join(', '));
    // 部品は剛体で、関節で食い込む。奥から重ねる描き方では、食い込んだ所の境目が深さの比較とずれる（実測 4〜7.5%。PR3 の説明欄）。
    // ここは「部品の前後を大きく取り違えていないか」の見張り（胴の部品の順が逆になると 10% を超える）
    check(rows.every(r => r.ratio < .1), 'どの組み合わせでも、見える部品の違いは10%未満（関節で部品が食い込む所の差。大きく取り違えていないかの見張り）',
      rows.filter(r => r.ratio >= .1).map(r => `${r.body} ${r.pn} ${r.cn} ${(100 * r.ratio).toFixed(2)}%`).join(', '));
  }

  console.log('--- C. 陰影とシルエットの形 ---');
  if (hasGL){
    const iou = await page.evaluate(({ POSES, CAMS }) => {
      const L = __fig3d, out = [];
      for (const body of ['watari', 'dora']) for (const camera of Object.values(CAMS)) for (const pose of Object.values(POSES)) for (const build of [0, 1]){
        const { mesh, S, P } = L.pose(body, pose, camera), a = L.canvas(600, 800), b = L.canvas(600, 800);
        paintFigure3d(a.getContext('2d'), mesh, P, S, { mode:'silhouette', W:600, H:800, build });
        paintFigure3d(b.getContext('2d'), mesh, P, S, { mode:'shaded', W:600, H:800, build });
        const da = a.getContext('2d').getImageData(0, 0, 600, 800).data, db = b.getContext('2d').getImageData(0, 0, 600, 800).data;
        let i = 0, u = 0; for (let k = 3; k < da.length; k += 4){ const p = da[k] > 128, q = db[k] > 128; if (p && q) i++; if (p || q) u++; }
        out.push(i / u);
      }
      return out;
    }, { POSES, CAMS });
    check(iou.every(v => v > .97), `陰影とシルエットの形はほぼ重なる（体型0と1。重なりの割合の最小 ${Math.min(...iou).toFixed(3)}）`);
  }

  console.log('--- E. 1枚の時間（1200×1600） ---');
  const tm = await page.evaluate(({ POSES, hasGL }) => {
    const L = __fig3d, c = L.canvas(1200, 1600), x = c.getContext('2d'), S = fig3dSkeleton('watari'), mesh = fig3dMannequin('watari');
    const keys = [POSES.stand, POSES.armsFront, POSES.armsBack].map(p => ({ ...p, camera:{ yaw:35, pitch:5, fov:30 } }));
    const frame = i => { const t = (i % 90) / 30, k = Math.floor(t); return poseLerp(keys[k % 3], keys[(k + 1) % 3], t - k); };
    const run = mode => { const ts = []; for (let i = 0; i < 100; i++){ const t0 = performance.now(); x.clearRect(0, 0, 1200, 1600); paintFigure3d(x, mesh, frame(i), S, { mode, W:1200, H:1600, lw:4 }); x.getImageData(0, 0, 1, 1); if (i >= 10) ts.push(performance.now() - t0); } ts.sort((a, b) => a - b); return ts[ts.length >> 1]; };
    return { tris:mesh.tris, line:run('line'), silhouette:run('silhouette'), shaded:hasGL ? run('shaded') : null };
  }, { POSES, hasGL });
  console.log(`  面 ${tm.tris}・線画 ${tm.line.toFixed(2)}ms・シルエット ${tm.silhouette.toFixed(2)}ms・陰影 ${tm.shaded == null ? '—' : tm.shaded.toFixed(2) + 'ms'}（中央値。姿勢の補間を含む）`);
  timingCheck(check, tm.line < 50 && tm.silhouette < 50 && (tm.shaded == null || tm.shaded < 50), '1枚の時間は 50ms 未満（大きく遅くなっていないかの見張り。正確な値は上の行）', JSON.stringify(tm));

  console.log('--- G. 頭のアタリ・胴の境目 ---');
  {
    const g = await page.evaluate(({ POSES, hasGL }) => {
      const L = __fig3d, S = fig3dSkeleton('watari'), mesh = fig3dMannequin('watari'), W = 600, H = 800, k = H / POSE_VIEW.frame;
      const px = p => [W / 2 + p.x * k, H / 2 + p.y * k], to = cam => poseProjector(cam);
      // 範囲の中の暗い画素（線）の数
      const dark = (c, x0, y0, x1, y1, thr = 128) => { const d = c.getContext('2d').getImageData(Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] < thr) n++; return n; };
      const head = (mode, yaw, face) => {
        const cam = { yaw, pitch:0, fov:30 }, c = L.canvas(W, H), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
        paintFigure3d(x, mesh, { ...POSES.stand, camera:cam }, S, { mode, W, H, face });
        const [cx, cy] = px(to(cam)([0, 1.6, 0])), r = .055 * k;   // 頭の中（輪郭より内側）
        return dark(c, cx - r, cy - r, cx + r, cy + r, mode === 'shaded' ? 100 : 128);
      };
      const band = seam => {   // 胸と腹の継ぎ目の高さで、胴の内側の横の帯
        const cam = { yaw:0, pitch:0, fov:30 }, c = L.canvas(W, H), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
        drawFigure3d(x, figure3dDrawParts(mesh, { ...POSES.stand, camera:cam }, S, { seam }), { k, ox:W / 2, oy:H / 2, lw:2 });
        const [x0, y0] = px(to(cam)([-.06, 1.27, .1])), [x1, y1] = px(to(cam)([.06, 1.12, .1]));
        return dark(c, x0, y0, x1, y1);
      };
      return { front:[head('line', 0, true), head('line', 0, false)], back:[head('line', 180, true), head('line', 180, false)],
        shaded:hasGL ? [head('shaded', 0, true), head('shaded', 0, false)] : null, seam:[band(true), band(false)] };
    }, { POSES, hasGL });
    check(g.front[0] - g.front[1] > 30 && g.back[0] === g.back[1], `線画のアタリ：前からは頭の中に十字線が出る（${g.front[0]}画素）。後ろからは出ない。切り替えで消える`, JSON.stringify(g));
    if (g.shaded) check(g.shaded[0] - g.shaded[1] > 20, `陰影のアタリ：頭の中に十字線が出て、切り替えで消える（${g.shaded[0]}／${g.shaded[1]}画素）`, JSON.stringify(g.shaded));
    check(g.seam[0] === 0 && g.seam[1] > 20, `胴の境目：胸と腹の継ぎ目に線を描かない（${g.seam[0]}画素。まとめないと ${g.seam[1]}画素）`, JSON.stringify(g.seam));
  }

  if (EVIDENCE){
    fs.mkdirSync(EVIDENCE, { recursive:true });
    for (const body of C.FIG3D_BODIES) for (const [pn, pose] of Object.entries(POSES)) for (const [cn, camera] of Object.entries(CAMS)) for (const mode of ['line', 'silhouette', 'shaded']){
      if (mode === 'shaded' && !hasGL) continue;
      const png = await page.evaluate(({ body, pose, camera, mode }) => {
        const L = __fig3d, c = L.canvas(600, 800), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800);
        const { mesh, S, P } = L.pose(body, pose, camera); paintFigure3d(x, mesh, P, S, { mode, W:600, H:800, lw:2 }); return c.toDataURL('image/png');
      }, { body, pose, camera, mode });
      fs.writeFileSync(path.join(EVIDENCE, `${body}-${pn}-${cn}-${mode}.png`), Buffer.from(png.split(',')[1], 'base64'));
    }
    for (const body of C.FIG3D_BODIES) for (const build of [0, .5, 1]) for (const [cn, camera] of Object.entries(CAMS)) for (const mode of ['line', 'shaded']){
      if (mode === 'shaded' && !hasGL) continue;
      const png = await page.evaluate(({ body, pose, camera, mode, build }) => {
        const L = __fig3d, c = L.canvas(600, 800), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800);
        const { mesh, S, P } = L.pose(body, pose, camera); paintFigure3d(x, mesh, P, S, { mode, W:600, H:800, lw:2, build }); return c.toDataURL('image/png');
      }, { body, pose:POSES.stand, camera, mode, build });
      fs.writeFileSync(path.join(EVIDENCE, `${body}-build${build}-${cn}-${mode}.png`), Buffer.from(png.split(',')[1], 'base64'));
    }
    console.log(`  証跡を ${EVIDENCE} に書いた`);
  }
  check(errs.length === 0, 'ページの例外・アプリの警告は0件', errs.join(' / '));
} finally { await browser.close(); }

console.log('--- D. WebGL が使えないブラウザ ---');
{
  const { browser:b2, page:p2, errs:e2 } = await open(['--disable-webgl', '--disable-webgl2']);
  try {
    await p2.evaluate(PAGE_LIB);
    const r = await p2.evaluate(({ POSES, CAMS }) => {
      if (document.createElement('canvas').getContext('webgl')) return null;
      const L = __fig3d, c = L.canvas(600, 800), { mesh, S, P } = L.pose('dora', POSES.stand, CAMS.front);
      return { res:paintFigure3d(c.getContext('2d'), mesh, P, S, { mode:'shaded', W:600, H:800 }), ink:L.ink(c), none:FIG3D_GL.none, again:paintFigure3d(c.getContext('2d'), mesh, P, S, { mode:'shaded', W:600, H:800 }) };
    }, { POSES, CAMS });
    if (!r) console.log('SKIP このブラウザでは WebGL を止められなかったので、落とし方の確かめを飛ばす');
    else check(r.res.mode === 'line' && r.res.fallback === 'NO_WEBGL' && r.again.fallback === 'NO_WEBGL' && r.none && r.ink > 1000 && e2.length === 0,
      '陰影は線画に落とし、fallback:NO_WEBGL を返す。2回目も同じで、例外も警告も出さない', JSON.stringify({ ...r, e2 }));
  } finally { await b2.close(); }
}

console.log(failures ? `\n${failures} 件の失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
