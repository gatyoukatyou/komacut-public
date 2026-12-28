/**
 * 3D 持ち物の描画（剣・花・本・カバン・盾。銃は 2D の絵のまま、椅子の目安は不変）。
 *
 *   A. 5種の 3D 描画と銃（2D）・椅子（破線）の不変、カバンの鉛直垂下（世界の真下 -y）
 *   B. 左右の持ち替え・両手持ち・角度（上下・左右・ひねり）・カメラ回転（骨に固定・体の陰による遮蔽・握る手の輪郭保持）
 *   C. 花びら・カバンの面の隙間なし（Pillow で外周塗りつぶし後の内部欠け 0 個を検証）とバラの差し色（prop_accent）
 *   D. 5つの表示モード（線画・陰影・トゥーン・青鉛筆・シルエット）と WebGL 無効時の線画フォールバック
 *   E. 旧作品（版5の 2D 人形・版6の既存作品）の読込・再保存・仕様の往復・CLI 経路（保存形式不変）
 *   F. 静止画（PNG）・動画（GIF・WebM）・動くコマ HTML の書き出し（使用中の持ち物だけを埋め込む）
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure3d-props-draw.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);

let hasPil = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio:'ignore' }); } catch (_) { hasPil = false; }
if (!hasPil){ console.log('SKIP Pillow が無いので画像検証を飛ばします'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-props-draw-'));
const py = (src, args = []) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding:'utf8' }));
const saveUrl = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// Node 側でも 5 種の GLB を採用して core を検証
C.fig3dAdoptModels({ props:Object.fromEntries(C.FIG3D_PROP_KINDS.map(k => [k, fs.readFileSync(path.join(root, 'docs/figure3d/models', `prop-${k}.glb`)).toString('base64')])) });

console.log('--- A. core：5種の3D部品・銃(2D)・椅子不変・カバンの鉛直垂下 ---');
{
  const box = { x:20, y:20, w:300, h:400 };
  const all = C.normalizeFigure({ preset:'stand', props:['sword', 'gun', 'flower', 'book', 'bag', 'shield'], chair:true }).layer;
  const X = C.figureExtras(all, box), B = C.figureBody(all), held = C.fig3dHeldProps(all);
  const propSet = [...new Set(B.filter(p => p.prop).map(p => p.prop))].sort();
  check(J(propSet) === J(['bag', 'book', 'flower', 'shield', 'sword']), '5種すべてが figureBody の 3D 部品に入る', J(propSet));
  check(held.filter(p => p.accent).length === 1 && held.find(p => p.accent).prop === 'flower', '差し色（accent）はバラの花びらだけ', J(held.map(p => [p.prop, p.accent])));
  check(X.props.length === 1 && C.figureExtras({ ...all, props:['sword', 'flower', 'book', 'bag', 'shield'] }, box).props.length === 0,
    'figureExtras.props には 2D の銃だけが入る（5種は 2D 部品を出さない）', J(X.props.length));
  const chairOnly = C.figureExtras(C.normalizeFigure({ preset:'sit', chair:true }).layer, box).back;
  const chairWithProps = C.figureExtras(C.normalizeFigure({ preset:'sit', props:['sword', 'shield', 'bag'], chair:true }).layer, box).back;
  check(chairOnly.length === 1 && J(chairOnly) === J(chairWithProps), '椅子の破線は 3D 持ち物の有無で変わらない');
  check(J(C.fig3dHeldProps(null)) === '[]' && J(C.fig3dHeldProps(undefined)) === '[]' && J(C.fig3dHeldProps({})) === '[]',
    'fig3dHeldProps は null・未定義・空オブジェクトでも例外にならず空配列を返す');
  // 盾の描画位置と操作点（つまみ）が全ポーズ・カメラ角で同じ基準（1.5px 以内）にあること
  {
    const badShield = [];
    for (const preset of ['stand', 'ready', 'block', 'sit', 'supine']) for (const yaw of [0, 45, 90]){
      const b0 = C.normalizeFigure({ preset, props:['shield'] }).layer;
      const L = { ...b0, ...C.figureGroundedOffset(b0, box), pose:{ ...b0.pose, camera:{ ...b0.pose.camera, yaw, pitch:20, fov:30 } } };
      const H = C.figureHandles(L, box).shield, V = C.figurePlacement(L, box), to = C.poseProjector(L.pose.camera), q = C.fig3dHeldProps(L)[0];
      let best = Infinity;
      for (let i = 0; i < q.part.pos.length; i += 3){
        const w = [0, 1, 2].map(j => q.mat[j] * q.part.pos[i] + q.mat[4 + j] * q.part.pos[i + 1] + q.mat[8 + j] * q.part.pos[i + 2] + q.mat[12 + j]), r = to(w);
        const sx = V.ox + r.x * V.k; best = Math.min(best, Math.hypot(H[0] - (V.flip ? 2 * V.ax - sx : sx), H[1] - (V.oy + r.y * V.k)));
      }
      if (!(best <= 1.5)) badShield.push(`${preset}@${yaw}:${best.toFixed(2)}`);
    }
    check(!badShield.length, '盾の操作点（つまみ）は5ポーズ×3カメラ角すべてで描いた盾の縁（頂点から1.5px以内）に一致する', badShield.join(' '));
  }
  for (const preset of ['stand', 'walk', 'slash', 'supine']){
    const L = C.normalizeFigure({ preset, props:['bag'] }).layer, m = C.fig3dHeldProps(L)[0].mat;
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    check(m[0] === 0 && m[1] === -1 && m[2] === 0 && Math.abs(det - 1) < 1e-5, `カバン（${preset}）：姿勢が変わっても世界の真下（-y）へ垂れ、右手系（det=1）`, J([...m.slice(0, 3), det]));
  }
  // カメラを回しても 3D の持ち物の世界座標は動かない（骨に固定）
  for (const k of ['sword', 'flower', 'book', 'shield']){
    const L0 = C.normalizeFigure({ preset:'block', props:[k] }).layer;
    const w0 = C.figurePropWorld(L0, k);
    const sameWorld = [45, 90, 180].every(yaw => {
      const Lw = C.normalizeFigure({ pose:{ camera:{ yaw, pitch:15, fov:30 } } }, L0).layer, w = C.figurePropWorld(Lw, k);
      return Math.hypot(w[0] - w0[0], w[1] - w0[1], w[2] - w0[2]) < 1e-6;
    });
    check(sameWorld, `${k}：カメラを回しても 3D 世界座標の向きは変わらない（骨に追従）`, J(w0));
  }
}

const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ viewport:{ width:1440, height:960 }, locale:'ja-JP', deviceScaleFactor:1 });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage(), errs = collectPageErrors(page);
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);

  const renderFig = (cfg, { W = 360, H = 440, nogl = false } = {}) => page.evaluate(({ cfg, W, H, nogl }) => {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d'); c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    const r = normalizeFigure(cfg);
    if (!r.ok) throw new Error(r.message);
    const box = { x:16, y:16, w:W - 32, h:H - 32 }, L = { ...r.layer, ...figureGroundedOffset(r.layer, box) };
    const keep = { gl:FIG3D_GL.gl, none:FIG3D_GL.none };
    if (nogl){ FIG3D_GL.gl = null; FIG3D_GL.none = true; }
    try {
      drawFigure(c, L, box, { ink:FIG_COLORS.ink, paper:FIG_COLORS.paper, accent:FIG_COLORS.accent });
      return cv.toDataURL('image/png');
    } finally {
      if (nogl){ FIG3D_GL.gl = keep.gl; FIG3D_GL.none = keep.none; }
    }
  }, { cfg, W, H, nogl });

  const DIFF_PY = `
import json, sys
from PIL import Image, ImageChops
A, B = Image.open(sys.argv[1]).convert('RGB'), Image.open(sys.argv[2]).convert('RGB')
if B.size != A.size: B = B.resize(A.size, Image.BILINEAR)
d = ImageChops.difference(A, B).convert('L')
h = d.histogram()
print(json.dumps({'px': sum(h[16:]), 'exact': sum(h[1:])}))
`;
  const diffPx = (a, b) => py(DIFF_PY, [a, b]);

  console.log('--- B. 持ち替え・ひねり・カメラ回転・手と体の前後関係 ---');
  {
    const bare = saveUrl('bare.png', await renderFig({ preset:'stand', mode:'toon' }));
    for (const k of ['sword', 'flower', 'book', 'bag', 'shield', 'gun']){
      const f = saveUrl(`prop-${k}.png`, await renderFig({ preset:'stand', mode:'toon', props:[k] }));
      check(diffPx(bare, f).px > 120, `${k} を持つと絵に描かれる`);
    }
    // 左右の持ち替えとひねり（twist）で 3D の形が変わる
    const swR = saveUrl('sw-r.png', await renderFig({ preset:'ready', mode:'shaded', props:['sword'], propHands:{ sword:'right' } }));
    const swL = saveUrl('sw-l.png', await renderFig({ preset:'ready', mode:'shaded', props:['sword'], propHands:{ sword:'left' } }));
    const swB = saveUrl('sw-b.png', await renderFig({ preset:'ready', mode:'shaded', props:['sword'], propHands:{ sword:'both' } }));
    const swTw = saveUrl('sw-tw.png', await renderFig({ preset:'ready', mode:'shaded', props:['sword'], propHands:{ sword:'right' }, propAngles:{ sword:{ twist:85 } } }));
    check(diffPx(swR, swL).px > 400 && diffPx(swR, swB).px > 400 && diffPx(swR, swTw).px > 80,
      '剣：右手・左手・両手・ひねり（twist）のそれぞれで 3D の見え方が変わる');

    // 体の陰に入ると隠れる：Dora が右手にバラを持つ立ち姿で、右側面（yaw=-90）では赤いバラが見え、左側面（yaw=90）では胴体の陰に隠れる
    const RED_PY = `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
b = im.tobytes()
red = blue = black = 0
for i in range(0, len(b), 3):
    r, g, bl = b[i], b[i+1], b[i+2]
    if r > 140 and r - g > 55 and r - bl > 55: red += 1
    if bl > 120 and bl - r > 50: blue += 1
    if max(r, g, bl) <= 85: black += 1
print(json.dumps({'red': red, 'blue': blue, 'black': black}))
`;
    const flNear = saveUrl('fl-near.png', await renderFig({ preset:'stand', model:'dora', mode:'toon', props:['flower'], pose:{ camera:{ yaw:-90, pitch:0, fov:30 } } }));
    const flHide = saveUrl('fl-hide.png', await renderFig({ preset:'stand', model:'dora', mode:'toon', props:['flower'], pose:{ camera:{ yaw:90, pitch:0, fov:30 } } }));
    const rn = py(RED_PY, [flNear]).red, rh = py(RED_PY, [flHide]).red;
    check(rn > 120 && rh === 0, `体の陰の遮蔽：手前側（yaw=-90）ではバラが見え（赤 ${rn}px）、反対側（yaw=90）では体の陰に隠れる（赤 ${rh}px）`, J({ rn, rh }));

    // 1) 手前へ突き出した剣（sword.z < rightHand.z）：剣自身の線を除外した「剣の白塗り内部 × 握る手の可視輪郭」画素マスクで、手の線が消えず残ることを直接確認
    // 2) 前腕の手前に構えた盾（shield.z < leftLowerArm.z）：盾自身の線を除外した「盾の白塗り内部 × 素手の前腕輪郭」画素マスクで、隠れた前腕の線が1画素も透けないことを直接確認
    const occCheck = await page.evaluate(() => {
      const W = 420, H = 500, box = { x:20, y:20, w:W - 40, h:H - 40 };
      const blank = () => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d'); c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H); return [cv, c]; };
      const lum = c => { const d = c.getImageData(0, 0, W, H).data, a = new Uint8Array(W * H); for (let i = 0; i < a.length; i++) a[i] = Math.max(d[4 * i], d[4 * i + 1], d[4 * i + 2]); return a; };
      const drawSegs = (c, V, segs, lw) => {
        c.save(); if (V.flip){ c.translate(2 * V.ax, 0); c.scale(-1, 1); }
        c.strokeStyle = '#000000'; c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = lw;
        c.beginPath();
        for (let i = 0; i < segs.length; i += 4){ c.moveTo(V.ox + segs[i] * V.k, V.oy + segs[i + 1] * V.k); c.lineTo(V.ox + segs[i + 2] * V.k, V.oy + segs[i + 3] * V.k); }
        c.stroke(); c.restore();
      };
      const drawOnlyParts = (parts, V, mode) => {
        const [, c] = blank();
        c.save(); if (V.flip){ c.translate(2 * V.ax, 0); c.scale(-1, 1); }
        drawFigure3d(c, parts, { k:V.k, ox:V.ox, oy:V.oy, lw:V.lw, mode, ink:'#000000', paper:'#ffffff', accent:'#ffffff' });
        c.restore();
        return lum(c);
      };

      // (1) 手前に突き出した剣と握る右手
      const rSw = normalizeFigure({ preset:'slash', mode:'line', props:['sword'], propAngles:{ sword:{ v:50, h:-55 } } }).layer;
      const Lsw = { ...rSw, ...figureGroundedOffset(rSw, box) }, Vsw = figurePlacement(Lsw, box), Bsw = figureBody(Lsw);
      const swPart = Bsw.find(p => p.prop === 'sword'), handParts = Bsw.filter(p => /^right(Hand|LowerArm)$/.test(p.bone));
      const [, cActSw] = blank(); drawFigure(cActSw, Lsw, box, { ink:'#000000', paper:'#ffffff', accent:'#000000' });
      const actSw = lum(cActSw);
      const [, cHandVis] = blank(); for (const hp of handParts) drawSegs(cHandVis, Vsw, hp.line, Vsw.lw);
      const handVis = lum(cHandVis);
      const swSil = drawOnlyParts([swPart], Vsw, 'silhouette');
      const swLine = drawOnlyParts([swPart], Vsw, 'line');
      let overlapHandPx = 0, keptHandPx = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++){
        const i = y * W + x;
        // 剣の塗り内部（swSil < 64）かつ剣自身の輪郭線から離れた白地（3×3 近傍すべて swLine > 245）にある、手の可視輪郭の中心画素（handVis < 80）
        if (handVis[i] >= 80 || swSil[i] >= 64) continue;
        let nearSwLine = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (swLine[(y + dy) * W + (x + dx)] <= 245) nearSwLine = true;
        if (nearSwLine) continue;
        overlapHandPx++;
        if (actSw[i] < 140) keptHandPx++;
      }

      // (2) 左前腕の手前に構えた盾と、盾の陰に隠れる左前腕・左手（yaw=+35° は左腕の外側＝盾の表側から見る向き）
      const rSh = normalizeFigure({ preset:'block', mode:'line', props:['shield'], pose:{ ...figureFromPose('block').pose, camera:{ yaw:35, pitch:0, fov:30 } } }).layer;
      const Lsh = { ...rSh, ...figureGroundedOffset(rSh, box) }, Vsh = figurePlacement(Lsh, box), Bsh = figureBody(Lsh);
      const Lbare = { ...Lsh, props:[] }, Bbare = figureBody(Lbare);
      const shPart = Bsh.find(p => p.prop === 'shield'), armSh = Bsh.find(p => p.bone === 'leftLowerArm');
      const [, cActSh] = blank(); drawFigure(cActSh, Lsh, box, { ink:'#000000', paper:'#ffffff', accent:'#000000' });
      const actSh = lum(cActSh);
      const [, cBareFig] = blank(); drawFigure(cBareFig, Lbare, box, { ink:'#000000', paper:'#ffffff', accent:'#000000' });
      const bareFig = lum(cBareFig);
      // 盾と左腕以外の体部品（万一盾より手前に来る体部位があれば除外するため）
      const otherBody = drawOnlyParts(Bsh.filter(p => !p.prop && !/^left(Hand|LowerArm)$/.test(p.bone)), Vsh, 'silhouette');
      const [, cBareArm] = blank();
      for (const ap of Bbare.filter(p => /^left(Hand|LowerArm)$/.test(p.bone))){ drawSegs(cBareArm, Vsh, ap.line, Vsh.lw); drawSegs(cBareArm, Vsh, ap.outer, Vsh.lw * 2.6); }
      const bareArm = lum(cBareArm);
      const shSil = drawOnlyParts([shPart], Vsh, 'silhouette');
      const shLine = drawOnlyParts([shPart], Vsh, 'line');
      let hiddenArmPx = 0, bareDarkPx = 0, leakedArmPx = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++){
        const i = y * W + x;
        if (bareArm[i] >= 80 || shSil[i] >= 64 || otherBody[i] < 250) continue;
        let nearShLine = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (shLine[(y + dy) * W + (x + dx)] <= 245) nearShLine = true;
        if (nearShLine) continue;
        hiddenArmPx++;
        if (bareFig[i] < 140) bareDarkPx++;
        if (actSh[i] < 235) leakedArmPx++;
      }
      return {
        swordInFront:swPart.z < Math.min(...handParts.map(p => p.z)),
        overlapHandPx, keptHandPx, keptRatio:overlapHandPx ? +(keptHandPx / overlapHandPx).toFixed(3) : 0,
        shieldInFront:shPart.z < armSh.z,
        hiddenArmPx, bareDarkPx, leakedArmPx,
      };
    });
    check(occCheck.swordInFront && occCheck.overlapHandPx >= 15 && occCheck.keptRatio >= .9,
      '手前に突き出した剣：剣自身の線を除いた剣の白塗り領域の上でも、握る手の可視輪郭画素が90%以上残る', J(occCheck));
    check(occCheck.shieldInFront && occCheck.hiddenArmPx >= 30 && occCheck.bareDarkPx >= 25 && occCheck.leakedArmPx === 0,
      '手前に構えた盾：素手なら描かれる前腕・手の輪郭画素が、盾の白塗り内部では1画素も透けて出ない', J(occCheck));

    console.log('--- C. 花びら・カバンの面の隙間なし（Canvas 2D と WebGL 照合＋内部欠け検査） ---');
    // 1) Canvas 2D（silhouette）と WebGL（shaded の不透明領域）で同じ 3D 小物部品を描き比べ、パス閉じ破綻や三角形欠落が無いことを確認
    // 2) 花びら（flower.accent 単体）とカバン本体（持ち手より下の長方形部）の内部に白い塗り残しの隙間（穴）が 0 個であることを確認
    const MESH_CHECK_PY = `
import json, sys
from collections import deque
from PIL import Image
sil = Image.open(sys.argv[1]).convert('RGBA')
gl = Image.open(sys.argv[2]).convert('RGBA')
w, h = sil.size
sp, gp = sil.load(), gl.load()
inter = union = solidMissed = 0
for y in range(h):
    for x in range(w):
        sa, ga = sp[x, y][3], gp[x, y][3]
        s, g = sa > 128, ga > 128
        if s and g: inter += 1
        if s or g: union += 1
        if ga == 255 and sa < 128: solidMissed += 1
# 外周から 8 近傍で透明画素（alpha < 64）を探索し、内部に取り残された塗り残しの穴を数える
vis = [[False]*h for _ in range(w)]
q = deque()
for x in range(w):
    for y in (0, h-1):
        if sp[x, y][3] < 64 and not vis[x][y]: vis[x][y] = True; q.append((x, y))
for y in range(h):
    for x in (0, w-1):
        if sp[x, y][3] < 64 and not vis[x][y]: vis[x][y] = True; q.append((x, y))
while q:
    x, y = q.popleft()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            if not dx and not dy: continue
            nx, ny = x+dx, y+dy
            if 0 <= nx < w and 0 <= ny < h and not vis[nx][ny] and sp[nx, ny][3] < 64:
                vis[nx][ny] = True; q.append((nx, ny))
holes = sum(1 for x in range(w) for y in range(h) if sp[x, y][3] < 64 and not vis[x][y])
print(json.dumps({'iou': round(inter / max(union, 1), 4), 'solidMissed': solidMissed, 'holes': holes, 'area': inter}))
`;
    for (const [k, yaw, boxCrop] of [['flower', 0, [260, 110, 460, 310]], ['flower', -45, [260, 110, 460, 310]], ['bag', 0, [240, 370, 480, 620]], ['bag', 40, [240, 370, 480, 620]]]){
      const pair = await page.evaluate(({ k, yaw, boxCrop }) => {
        const W = 720, H = 720, pose = normalizePose({ camera:{ yaw, pitch:10, fov:30 } }).pose;
        const sk = fig3dFigure('dora').skeleton, L = normalizeFigure({ preset:'stand', model:'dora', props:[k], pose }).layer;
        const allProps = fig3dHeldProps(L, pose, sk);
        // 小物（全パーツ）を注視点（0, 0.86, 0）に置いて 1:1 の解像度で Canvas 2D と WebGL を比べる
        const at = allProps[0].mat.slice(12, 15);
        const shiftProps = allProps.map(p => { const m = new Float32Array(p.mat); m[12] -= at[0]; m[13] -= at[1] - .86; m[14] -= at[2]; return { ...p, mat:m }; });
        const emptyMesh = { parts:[], hairs:[], seamless:[], build:null, skeleton:sk };
        const parts2d = figure3dDrawParts(emptyMesh, pose, sk, { props:shiftProps });
        const [x0, y0, x1, y1] = boxCrop, cw = x1 - x0, ch = y1 - y0;
        const c1 = document.createElement('canvas'); c1.width = cw; c1.height = ch;
        drawFigure3d(c1.getContext('2d'), parts2d, { k:H / POSE_VIEW.frame, ox:W / 2 - x0, oy:H / 2 - y0, mode:'silhouette', ink:'#111111' });
        const glImg = figure3dShaded(emptyMesh, pose, sk, W, H, { props:shiftProps });
        const c2 = document.createElement('canvas'); c2.width = cw; c2.height = ch;
        if (glImg) c2.getContext('2d').drawImage(glImg, -x0, -y0);
        return { sil:c1.toDataURL('image/png'), gl:c2.toDataURL('image/png'), hasGl:!!glImg };
      }, { k, yaw, boxCrop });
      const fsil = saveUrl(`prop-sil-${k}-${yaw}.png`, pair.sil), fgl = saveUrl(`prop-gl-${k}-${yaw}.png`, pair.gl);
      const mr = py(MESH_CHECK_PY, [fsil, fgl]);
      check(mr.area > 400 && mr.holes === 0 && (!pair.hasGl || (mr.iou > .97 && mr.solidMissed === 0)), `${k} yaw=${yaw}°：面の内部に隙間0個・WebGL不透明画素の欠落0個`, J(mr));
    }

    console.log('--- D. 5つの表示モードと WebGL 無効時の表示 ---');
    const modes = {};
    for (const mode of ['line', 'shaded', 'toon', 'pencil', 'silhouette']){
      modes[mode] = saveUrl(`m-${mode}.png`, await renderFig({ preset:'stand', model:'dora', mode, props:['flower', 'sword'], propHands:{ sword:'left', flower:'right' } }));
    }
    const cLine = py(RED_PY, [modes.line]), cShaded = py(RED_PY, [modes.shaded]), cToon = py(RED_PY, [modes.toon]), cPencil = py(RED_PY, [modes.pencil]), cSil = py(RED_PY, [modes.silhouette]);
    check(cLine.red > 80 && cShaded.red > 80 && cToon.red > 80, '線画・陰影・トゥーンではバラの花びらに赤い差し色が出る', J({ cLine, cShaded, cToon }));
    check(cPencil.black === 0 && cPencil.red === 0 && cPencil.blue > 400, '青鉛筆では体も持ち物も青で描かれ、黒画素・赤画素は0', J(cPencil));
    check(cSil.red === 0 && cSil.black > 5000, 'シルエットでは持ち物も一色で塗られる', J(cSil));

    // WebGL が使えないとき
    const noglShaded = saveUrl('nogl-shaded.png', await renderFig({ preset:'stand', model:'dora', mode:'shaded', props:['flower', 'sword'], propHands:{ sword:'left', flower:'right' } }, { nogl:true }));
    const noglToon = saveUrl('nogl-toon.png', await renderFig({ preset:'stand', model:'dora', mode:'toon', props:['flower', 'sword'], propHands:{ sword:'left', flower:'right' } }, { nogl:true }));
    const noglPencil = saveUrl('nogl-pencil.png', await renderFig({ preset:'stand', model:'dora', mode:'pencil', props:['flower', 'sword'], propHands:{ sword:'left', flower:'right' } }, { nogl:true }));
    check(diffPx(modes.line, noglShaded).exact === 0 && diffPx(modes.line, noglToon).exact === 0,
      'WebGL 無効時：陰影・トゥーンは線画（差し色あり）と1画素も違わない');
    const cpNogl = py(RED_PY, [noglPencil]);
    check(cpNogl.black === 0 && cpNogl.red === 0 && cpNogl.blue > 400, 'WebGL 無効時：青鉛筆は青い線画になり、黒・赤画素は0', J(cpNogl));
  }

  console.log('--- E. 旧作品の読込・再保存・仕様往復（保存形式不変） ---');
  {
    const compat = await page.evaluate(async () => {
      await KomaAPI.call('project', { action:'clear' });
      await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
      const base = JSON.parse((await KomaAPI.call('project', { action:'save' })).data);
      // 版5（2D 人形）の作品 JSON を作る
      const v5 = { ...base, v:5 };
      delete v5.appVersion;
      v5.pages[0].panels[0].layers = [{
        id:'f_old', kind:'figure', body:'female', pose:'slash', facing:'left', mode:'line',
        props:['sword', 'flower', 'book', 'bag', 'shield', 'gun'],
        propHands:{ sword:'both', book:'far', shield:'near' }, swordAngle:25, chair:true, scale:95, x:10, y:-5, opacity:100, visible:true, clip:true
      }];
      const lr = await KomaAPI.call('project', { action:'load', data:JSON.stringify(v5) });
      const png1 = (await KomaAPI.call('export', { what:'png', inline:true })).dataUrl;
      const saved1 = (await KomaAPI.call('project', { action:'save' })).data;
      const parsed = JSON.parse(saved1);
      const fig = parsed.pages[0].panels[0].layers[0];
      await KomaAPI.call('project', { action:'load', data:saved1 });
      const saved2 = (await KomaAPI.call('project', { action:'save' })).data;
      const spec = (await KomaAPI.call('state', { format:'spec' })).spec;
      const ar = await KomaAPI.call('applySpec', spec);
      const spec2 = (await KomaAPI.call('state', { format:'spec' })).spec;
      return {
        loadOk:lr.ok, pngOk:png1.startsWith('data:image/png'), v:parsed.v, saved1, panelId:parsed.pages[0].panels[0].id,
        props:fig.props, propHands:fig.propHands, chair:fig.chair,
        extraKeys:Object.keys(fig).filter(k => !['id','kind','preset','pose','model','build','facing','mode','face','hair','jointLines','marks','props','propHands','propAngles','missing','chair','floor','scale','x','y','opacity','visible','clip','motion'].includes(k)),
        idempotentSave:JSON.stringify(JSON.parse(saved1).pages) === JSON.stringify(JSON.parse(saved2).pages),
        specOk:ar.ok && JSON.stringify(spec) === JSON.stringify(spec2),
      };
    });
    check(compat.loadOk && compat.pngOk && compat.v === 6 && !compat.extraKeys.length && compat.idempotentSave && compat.specOk
      && J(compat.props) === J(['sword', 'gun', 'flower', 'book', 'bag', 'shield']) && compat.chair === true,
      '旧作品（版5）を読み込んで 3D で書き出せ、保存形式（項目名・構造）は変わらず再保存・仕様往復とも冪等', J(compat));

    // CLI 経路（KOMA_SESSION を一時領域に向けて figure の追加・持ち替え・角度指定が保存されることを確認）
    const cliFile = path.join(root, 'tools/src/cli.mjs'), sessFile = path.join(tmp, 'cli-session.json');
    fs.writeFileSync(sessFile, compat.saved1);
    const cliAdd = JSON.parse(execFileSync(process.execPath, [cliFile, 'call', 'figure', '--json', J({
      action:'add', panelId:compat.panelId, preset:'stand', props:['sword', 'flower', 'book', 'bag', 'shield'],
      propHands:{ sword:'both', flower:'left' }, propAngles:{ sword:{ v:30, h:-10, twist:45 } }
    })], { env:{ ...process.env, KOMA_SESSION:sessFile, KOMA_STUDIO:STUDIO }, encoding:'utf8' }));
    const savedSess = JSON.parse(fs.readFileSync(sessFile, 'utf8'));
    const cliFig = savedSess.pages[0].panels[0].layers.find(l => l.id === cliAdd.layerId);
    check(cliAdd.ok && cliFig && J(cliFig.props) === J(['sword', 'flower', 'book', 'bag', 'shield'])
      && cliFig.propHands.sword === 'both' && cliFig.propAngles.sword.twist === 45,
      'CLI 経路：5種の持ち物・持ち手・ひねり角が既存の保存形式でセッションに保存される', J({ cliAdd, cliFig }));
  }

  console.log('--- F. PNG・GIF・WebM・動くコマ HTML の書き出しと使用中小物の絞り込み ---');
  {
    const ex = await page.evaluate(async () => {
      await KomaAPI.call('project', { action:'clear' });
      await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
      // 1) 3D 持ち物を使わない人形（銃だけ）→ HTML に FIG3D_MODEL_DATA.props を埋め込まない
      const f = await KomaAPI.call('figure', { action:'add', panelId:state.panels[0].id, preset:'aim', mode:'toon' });
      const htmlNo3d = (await KomaAPI.call('export', { what:'html', inline:true })).dataUrl;
      // 2) コマ撮りで flower → sword に切り替わる人形 → HTML に flower と sword の 2 種だけを埋め込む
      await KomaAPI.call('figure', {
        action:'set', layerId:f.layerId, preset:'stand', mode:'toon', props:['flower'],
        motion:{ keys:[{ props:['flower'], propAngles:{ flower:{ v:0 } } }, { props:['sword'], propAngles:{ sword:{ v:45 } } }], smooth:false, step:300 }
      });
      const png = (await KomaAPI.call('export', { what:'png', inline:true })).dataUrl;
      const gif = (await KomaAPI.call('export', { what:'gif', inline:true })).dataUrl;
      const webm = (await KomaAPI.call('export', { what:'webm', inline:true })).dataUrl;
      const htmlSub = (await KomaAPI.call('export', { what:'html', inline:true })).dataUrl;
      return { htmlNo3d, png, gif, webm, htmlSub };
    });

    const textOf = url => Buffer.from(url.split(',')[1], 'base64').toString('utf8');
    const h0 = textOf(ex.htmlNo3d), h1 = textOf(ex.htmlSub);
    const mdOf = h => { const m = /const FIG3D_MODEL_DATA=(\{[^\n;]*\});/.exec(h); return m ? JSON.parse(m[1]) : null; };
    const md0 = mdOf(h0), md1 = mdOf(h1);
    check(md0 && md0.props === undefined && md1 && J(Object.keys(md1.props).sort()) === J(['flower', 'sword']) && h1.length - h0.length > 16000 && h1.length - h0.length < 18000,
      `3D 持ち物を使わない作品では動くコマ HTML に props を埋め込まず、flower・sword 使用時は2種分（+${h1.length - h0.length}B）だけ増える`, J({ p0:md0 && md0.props, p1:md1 && Object.keys(md1.props) }));

    // GIF を Pillow で独立検証
    const gifFile = saveUrl('anim.gif', ex.gif);
    const gifInfo = py(`
import json, sys
from PIL import Image, ImageChops
im = Image.open(sys.argv[1])
frames = []
for i in range(im.n_frames):
    im.seek(i)
    frames.append(im.convert('RGB'))
diff = sum(ImageChops.difference(frames[0], frames[-1]).convert('L').histogram()[16:]) if len(frames) >= 2 else 0
print(json.dumps({'frames': im.n_frames, 'diff': diff}))
`, [gifFile]);
    check(gifInfo.frames >= 2 && gifInfo.diff > 100, 'GIF 書き出し：Pillow で複数フレームと 3D 持ち物の変化を確認', J(gifInfo));

    // WebM 先頭マジック（EBML 0x1A45DFA3）を確認
    const webmBuf = Buffer.from(ex.webm.split(',')[1], 'base64');
    check(webmBuf.length > 500 && webmBuf[0] === 0x1a && webmBuf[1] === 0x45 && webmBuf[2] === 0xdf && webmBuf[3] === 0xa3,
      `WebM 書き出し：有効な EBML コンテナ（${webmBuf.length} バイト）`);

    // 動くコマ HTML を実際にブラウザで開いて、埋め込まれた種類が flower・sword の2種だけで描画も動くことを検証
    const htmlFile = path.join(tmp, 'sub.html');
    fs.writeFileSync(htmlFile, h1);
    const vp = await ctx.newPage(), verrs = collectPageErrors(vp);
    await vp.goto(pathToFileURL(htmlFile).href);
    await vp.waitForFunction(() => { const c = document.querySelector('canvas'); return c && c.width > 0; });
    // コマ撮りはバラ → 剣 → バラ…と入れ替わる。開いた直後はまだ描かれていないことがあるので、バラが出るまで待つ（出なければ 10 秒で FAIL）
    const redOf = () => {
      const c = document.querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let red = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 140 && d[i] - d[i + 1] > 55 && d[i] - d[i + 2] > 55) red++;
      return red;
    };
    const red = await vp.waitForFunction(`(${redOf})() > 50 && (${redOf})()`, null, { timeout: 10000, polling: 30 }).then(h => h.jsonValue(), () => 0);
    const subCheck = await vp.evaluate(() => {
      const keys = typeof FIG3D_PROPS !== 'undefined' ? [...FIG3D_PROPS.keys()].sort() : null;
      const dataKeys = typeof FIG3D_MODEL_DATA !== 'undefined' && FIG3D_MODEL_DATA.props ? Object.keys(FIG3D_MODEL_DATA.props).sort() : null;
      return { keys, dataKeys };
    });
    await vp.close();
    check(J(subCheck.keys) === J(['flower', 'sword']) && J(subCheck.dataKeys) === J(['flower', 'sword']) && red > 50 && !verrs.length,
      '動くコマ HTML：使用中の flower・sword の2種だけを埋め込み、開いた画面でバラが描かれ例外なし', J({ subCheck, red, verrs }));
  }

  check(!errs.length, '画面の例外・アプリの警告0', J(errs));
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive:true, force:true });
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
