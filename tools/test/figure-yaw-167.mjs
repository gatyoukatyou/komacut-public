/** 人形の縦軸の回転・へそを中心に回転（#167 の 1）の試験。
 * 要望：「マネキンを３Dモデルのように、体の正中線を軸に360度回転させられるようにして欲しいし、
 *         体の中心点（へそ）を軸に時計回り、逆時計回りに回転して欲しい」
 * 決定（2026-09-28）：サイトの見本（komacut-site #10）と同じ方式＝今の線画に奥行きを足して写す
 * A. 回していない人形は以前と1文字も同じ（全ポーズ×向き×体型×持ち物×漫符×傾き。指紋は main の dev.83 の core で出したもの）
 * B. 縦軸の回転：左向きは右向きの鏡映し・背中では顔の線と胸の中心線を描かない・手前の手の持ち物が胴の後ろへ回る
 * C. へそが中心：傾けても、回してもへそ（紫の四角）は動かない。画面の時計回りの値（左向きでも見た目どおり）
 * D. 関節のドラッグ（回した姿でも、今の位置へ動かせば角度は変わらない。真横でも数が壊れない）
 * E. 値の検査・コマ撮り（0→360 で一周）・ポーズを選び直しても保つ
 * F. 画面：パレットの欄・ボタン・元に戻す・操作層・MCP・保存と読み込み（版 4 の作品は見た目を変えずに読む）・7言語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-yaw-167.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const box = { x:40, y:30, w:320, h:420 };
const flat = parts => parts.map(q => q.t === 'clip' ? 'C' + q.d + '|' + q.parts.map(x => x.d).join('|') : q.t + q.d + '|' + q.w + '|' + q.c + '|' + (q.fill || '') + '|' + (q.dash || '')).join('\n');
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

console.log('--- A. 回していない人形は以前のまま ---');
{
  // 版 4 の作品（縦軸の回転が無く、傾きの中心が腰）を、読み込むときの位置の直し（figureLegacyRollOffset）を通して描く。
  // 指紋は main（dev.83）の core で同じ組み合わせを描いたもの。傾き 0 は直しが何もしないので、今の作品の正面の姿そのもの
  const MAIN_DEV83 = 'bb5fdc2c08729d4164fa7baa35dd8100ba255eab42185a8373082a099e0c77fe';
  const h = createHash('sha256'); let n = 0;
  for (const pose of C.FIG_POSES.map(p => p.id)) for (const facing of ['right', 'left']) for (const body of ['male', 'female'])
  for (const props of [[], ['sword', 'book'], ['gun', 'bag', 'shield'], ['flower']]) for (const roll of [0, 35, -120])
  for (const marks of [[], ['sweat', 'anger', 'surprise', 'blush', 'gloom']]){
    let L = { ...C.figureFromPose(pose, { body, facing }), props, marks, roll, x:12, y:-7, scale:90, chair:pose === 'sit' };
    delete L.bodyYaw;
    L = { ...L, ...C.figureLegacyRollOffset(L, box) };
    h.update(flat(C.figureParts(L, box)) + '\n#\n'); n++;
  }
  check(h.digest('hex') === MAIN_DEV83, `回していない人形の部品は、以前（main dev.83）と1文字も同じ（${n}通り。傾きありは読み込むときに位置を直す）`);
  const L0 = { ...C.figureFromPose('walk'), x:0, y:0 }, noYaw = { ...L0 }; delete noYaw.bodyYaw;
  check(flat(C.figureParts({ ...L0, bodyYaw:0 }, box)) === flat(C.figureParts(noYaw, box)) && flat(C.figureParts({ ...L0, bodyYaw:360 }, box)) === flat(C.figureParts(noYaw, box)),
    '縦軸の回転 0・360 は、回転の値を持たない人形と同じ絵');
}

console.log('--- B. 縦軸の回転 ---');
{
  let bad = 0, n = 0, fin = true;
  for (const pose of C.FIG_POSES.map(p => p.id)) for (const yaw of [0, 20, 90, 135, 180, 250, 300]) for (const roll of [0, 40]){
    const R = { ...C.figureFromPose(pose, { facing:'right' }), props:['sword', 'shield'], bodyYaw:yaw, roll, x:5, y:-9 }, Lf = { ...R, facing:'left' };
    const hr = C.figureHandles(R, box), hl = C.figureHandles(Lf, box), cx = box.x + box.w / 2 + 5;
    for (const k of Object.keys(hr)){ n++; if (dist([2 * cx - hr[k][0], hr[k][1]], hl[k]) > 1e-6) bad++; }
    const br = C.figureBounds(R, box), bl = C.figureBounds(Lf, box);
    if (Math.abs((br.x + br.w / 2) - (2 * cx - (bl.x + bl.w / 2))) > 1e-6 || Math.abs(br.w - bl.w) > 1e-6) bad++;
    if (!C.figureParts(R, box).every(q => !/NaN|Infinity/.test(q.d))) fin = false;
  }
  check(bad === 0, `左向きは、同じ縦軸の回転の右向きを鏡に映した形（関節の点 ${n}個・外接矩形）`, String(bad));
  check(fin, '全ポーズ・どの角度でも部品の数が有限（NaN・Infinity が無い）');
  const walk = y => C.figureParts({ ...C.figureFromPose('walk'), faceYaw:0, marks:['blush', 'sweat', 'surprise'], bodyYaw:y, x:0, y:0 }, box);
  const clips = y => walk(y).filter(q => q.t === 'clip').length, dashes = y => walk(y).filter(q => q.dash && q.w < 2).length;
  check(clips(0) === 1 && clips(180) === 0 && clips(90) === 1 && clips(100) === 0, '背中を向けると顔の線（十字・照れ）を描かない（顔の左右 0 なら 90°を越えたら背中）', JSON.stringify([clips(0), clips(90), clips(100), clips(180)]));
  check(dashes(0) === 1 && dashes(180) === 0, '背中を向けると胸の中心線を描かない');
  const marksBack = walk(180).filter(q => q.t === 'fill' && /C/.test(q.d)).length;
  check(marksBack >= 1, '背中でも頭の外の汗（と驚き）は描く', String(marksBack));
  // 描く順：正面では胴の後に剣、背中では剣の後に胴（手前の手が背中側へ回る）
  const slash = y => C.figureParts({ ...C.figureFromPose('slash'), bodyYaw:y, x:0, y:0 }, box);
  const order = y => { const P = slash(y), cnt = q => (q.d.match(/L/g) || []).length;
    return { sword:P.findIndex(q => q.t === 'fill' && cnt(q) === 4 && /Z$/.test(q.d)), torso:P.findIndex(q => q.t === 'fill' && cnt(q) === 8) }; };
  const o0 = order(0), o180 = order(180);
  check(o0.sword > o0.torso && o180.sword >= 0 && o180.sword < o180.torso, '描く順：正面では剣が胴の手前、背中を向けると剣（手前の手）は胴の後ろ', JSON.stringify({ o0, o180 }));
  // 左向きでも同じ（見本は左向きで手前・奥の判定の符号が逆で、少し回しただけで手前の腕が胴の後ろへ回った）
  const orderF = (y, facing) => { const P = C.figureParts({ ...C.figureFromPose('slash', { facing }), bodyYaw:y, x:0, y:0 }, box), cnt = q => (q.d.match(/L/g) || []).length;
    const sw = P.findIndex(q => q.t === 'fill' && cnt(q) === 4 && /Z$/.test(q.d)), to = P.findIndex(q => q.t === 'fill' && cnt(q) === 8); return sw > to; };
  const ord = ['right', 'left'].map(f => [20, 340, 160, 200].map(y => orderF(y, f)));
  // 20°では手前の肩が奥へ回る（線画を板として回すので、肩の横の開きが奥行きより大きい）。340°では手前のまま。左右で同じ
  check(JSON.stringify(ord[0]) === JSON.stringify(ord[1]) && JSON.stringify(ord[0]) === '[false,true,false,true]', '手前・奥の入れ替わりは左右どちらの向きでも同じ角度で起きる', JSON.stringify(ord));
  // 部品の形も鏡映し（直線だけの部品＝胴・剣・盾・胸の中心線の座標を、腰の縦線で反転して比べる）
  { let cmp = 0, off = 0;
    for (const y of [0, 45, 120, 200, 300]) for (const pose of ['slash', 'block', 'walk']){
      // 本は以前から左向きでも腕の同じ側に置く作り（鏡映しにならない。main と同じ）なので、ここではカバンで見る
      const base = { ...C.figureFromPose(pose), props:pose === 'walk' ? ['bag'] : C.figureFromPose(pose).props, bodyYaw:y, roll:25, x:0, y:0 };
      const Pr = C.figureParts(base, box), Pl = C.figureParts({ ...base, facing:'left' }, box), cx = box.x + box.w / 2;
      // 反転すると頂点の並びが逆回りになるので、点の集まりとして比べる（小数第1位の丸めが2回重なる差 0.2 まで許す）
      const pts = d => { const v = d.match(/-?\d+(\.\d+)?/g).map(Number), o = []; for (let k = 0; k < v.length; k += 2) o.push([v[k], v[k + 1]]); return o; };
      Pr.forEach((q, i) => { if (q.t === 'clip' || !/^[MLZ\d\s.\-]+$/.test(q.d)) return;
        const a = pts(q.d).map(([x, yy]) => [2 * cx - x, yy]), b = pts(Pl[i].d), used = new Set();
        cmp++; if (a.length !== b.length || !a.every(pa => { const k = b.findIndex((pb, j) => !used.has(j) && Math.abs(pa[0] - pb[0]) <= .21 && Math.abs(pa[1] - pb[1]) <= .21); if (k < 0) return false; used.add(k); return true; })) off++; });
    }
    check(cmp > 100 && off === 0, `部品の形（胴・剣・盾・カバン・胸の中心線）も左右で鏡映し（${cmp}個）`, String(off)); }
  // 胸の中心線は、回すと前の面と一緒に横へずれる
  const dash = y => C.figureParts({ ...C.figureFromPose('stand'), bodyYaw:y, x:0, y:0 }, box).find(q => q.dash && q.w < 2);
  const dx = y => { const v = dash(y).d.match(/-?\d+(\.\d+)?/g).map(Number); return v[0]; };
  check(dx(40) > dx(0) + 3 && dx(320) < dx(0) - 3, '胸の中心線は、回した向きへ横にずれる', JSON.stringify([dx(320), dx(0), dx(40)]));
  // 真横でも胴は楕円の厚みが残る（線にならない）
  { const R = C.figurePlacement({ ...C.figureFromPose('stand'), x:0, y:0 }, box).R;
    const tw = y => { const P = C.figureParts({ ...C.figureFromPose('stand'), bodyYaw:y, x:0, y:0 }, box), t = P.find(q => q.t === 'fill' && (q.d.match(/L/g) || []).length === 8);
      const v = t.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, k) => k % 2 === 0); return (Math.max(...v) - Math.min(...v)) / R; };
    check(tw(90) > 1.5 && tw(90) < tw(0) * .8, '真横（90°）の胴は細くなるが、厚みが残る（頭の半径の 1.5 倍より太い）', JSON.stringify([tw(0), tw(90)])); }
  // 盾も回す前の姿勢で形を作ってから写す：真横では細い
  { const sw = y => { const P = C.figureParts({ ...C.figureFromPose('block'), bodyYaw:y, x:0, y:0 }, box), t = P.find(q => q.t === 'fill' && (q.d.match(/L/g) || []).length === 47);
      const v = t.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, k) => k % 2 === 0); return Math.max(...v) - Math.min(...v); };
    check(sw(90) < sw(0) * .6, '盾は真横で細くなる（基準の姿勢で作ってから写す）', JSON.stringify([sw(0), sw(90)])); }
  // 顔の縦の線は、写したあとの首の向きにそろう（回すと首の傾きの見え方が変わる）
  { const L = { ...C.figureFromPose('slash'), faceYaw:0, bodyYaw:60, x:0, y:0 }, P = C.figureParts(L, box), clip = P.find(q => q.t === 'clip');
    const c = clip.d.match(/-?\d+(\.\d+)?/g).map(Number), ctr = [c[0] + c[2], c[1]], g = clip.parts[0].d.match(/-?\d+(\.\d+)?/g).map(Number);
    const hd = C.figureHandles(L, box).head, u = [hd[0] - ctr[0], hd[1] - ctr[1]], v = [g[4] - g[0], g[5] - g[1]];
    const cross = Math.abs(u[0] * v[1] - u[1] * v[0]) / Math.hypot(...u) / Math.hypot(...v);
    check(cross < .03, '回した姿の顔の縦の線は、写したあとの首の向きにそろう', String(cross)); }
  const w0 = C.figureBounds({ ...C.figureFromPose('stand'), bodyYaw:0, x:0, y:0 }, box).w, w90 = C.figureBounds({ ...C.figureFromPose('stand'), bodyYaw:90, x:0, y:0 }, box).w;
  check(w90 < w0 * .8, '真横（90°）では幅が細くなる（胴は楕円の厚みが残る）', JSON.stringify({ w0, w90 }));
  // 持ち物は基準の姿勢で作ってから体と一緒に写す：89.99°と 90.01°で剣先が飛ばない（見本 #10 で直した不具合）
  const tip = y => { const P = C.figureParts({ ...C.figureFromPose('slash'), bodyYaw:y, x:0, y:0 }, box), s = P.find(q => q.t === 'fill' && (q.d.match(/L/g) || []).length === 4);
    const v = s.d.match(/-?\d+(\.\d+)?/g).map(Number); return [v[4], v[5]]; };
  check(dist(tip(89.99), tip(90.01)) < 1, '真横の前後で剣先が飛ばない', JSON.stringify([tip(89.99), tip(90.01)]));
}

console.log('--- C. へそが中心 ---');
{
  const L = { ...C.figureFromPose('stand'), x:10, y:20 };
  const n0 = C.figureHandles(L, box).hip;
  const moved = [[0, 70], [0, -120], [90, 0], [200, 45]].map(([yaw, roll]) => dist(C.figureHandles({ ...L, bodyYaw:yaw, roll }, box).hip, n0));
  check(moved.every(d => d < 1e-9), '傾けても、縦軸で回しても、へそ（紫の四角）は動かない', JSON.stringify(moved));
  const P = C.figurePlacement(L, box), belly = [P.px, P.py - 3.0 * .4 * P.R];
  check(dist(n0, belly) < 1e-9, '紫の四角は腰から背骨の 4 割上（へそ）', JSON.stringify([n0, belly]));
  // 画面の値は時計回りが正。見た目：頭の点がへそのまわりを時計回り（画面の y は下向きなので角度が増える）に動く
  const ang = (M, cw) => { const Lr = { ...M, roll:C.figureRollFromClockwise(M, cw) }, h = C.figureHandles(Lr, box); return Math.atan2(h.head[1] - h.hip[1], h.head[0] - h.hip[0]) * 180 / Math.PI; };
  for (const facing of ['right', 'left']){
    const M = { ...L, facing }, a0 = ang(M, 0), a30 = ang(M, 30);
    check(Math.abs(((a30 - a0 + 540) % 360) - 180 - 30) < 1e-6 && Math.abs(C.figureClockwise({ ...M, roll:C.figureRollFromClockwise(M, 30) }) - 30) < 1e-9,
      `${facing}：画面の「時計回り 30°」で、見た目どおり時計回りに 30°回る（値も 30 と読める）`, JSON.stringify({ a0, a30 }));
  }
  check(C.figureRollFromClockwise({ facing:'right' }, 15) === -15 && C.figureRollFromClockwise({ facing:'left' }, 15) === 15 && C.figureClockwise({ roll:-180 }) === -180,
    '層の roll は以前どおり反時計回りが正（右向きの値）');
  // 版 4 の作品：腰が中心の傾きで描いた点と、位置を直してへそ中心で描いた点が同じ
  for (const facing of ['right', 'left']){
    const M = { ...C.figureFromPose('supine', { facing }), x:15, y:-30, scale:80 };
    const pl = C.figurePlacement(M, box), flatH = C.figureHandles({ ...M, roll:0 }, box), r = (facing === 'left' ? -1 : 1) * M.roll * Math.PI / 180;
    // 以前の描き方：傾けていない点を、腰（px, py）のまわりに roll だけ回す（正で反時計回り）
    const old = k => { const dx = flatH[k][0] - pl.px, dy = flatH[k][1] - pl.py; return [pl.px + dx * Math.cos(r) + dy * Math.sin(r), pl.py + dy * Math.cos(r) - dx * Math.sin(r)]; };
    const mig = { ...M, ...C.figureLegacyRollOffset(M, box) }, nowH = C.figureHandles(mig, box);
    const worst = Math.max(...['chest', 'head', 'handNear', 'ankleFar'].map(k => dist(old(k), nowH[k])));
    check(worst < 1e-6, `${facing}：版 4 の傾いた人形は、位置を直すと以前（腰が中心）と同じ所に描く`, String(worst));
  }
}

console.log('--- D. 関節のドラッグ ---');
{
  let same = 0, n = 0, better = 0, m = 0;
  for (const yaw of [30, 90, 150, 200, 270]) for (const facing of ['right', 'left']){
    const L = { ...C.figureFromPose('point', { facing }), bodyYaw:yaw, roll:20, x:0, y:0 }, H = C.figureHandles(L, box);
    for (const k of ['chest', 'head', 'elbowNear', 'handNear', 'elbowFar', 'handFar', 'kneeNear', 'ankleNear', 'kneeFar', 'ankleFar']){
      n++; const j = C.figureDragJoint(L, k, H[k], box); if (JSON.stringify(j) === JSON.stringify(L.joints)) same++;
      const target = [H[k][0] + 25, H[k][1] - 15], j2 = C.figureDragJoint(L, k, target, box), H2 = C.figureHandles({ ...L, joints:j2 }, box);
      m++; if (dist(H2[k], target) <= dist(H[k], target) + 1e-9 && Object.values(j2).flat().every(Number.isFinite)) better++;
    }
  }
  check(same === n, `回した姿でも、関節の点を今の位置へ動かせば角度は変わらない（${n}通り）`, `${same}/${n}`);
  check(better === m, `回した姿で関節の点を動かすと、点は動かした先へ近づく（真横 90°・270°を含む。数が壊れない）`, `${better}/${m}`);
  const L = { ...C.figureFromPose('point'), roll:35, x:0, y:0 }, H = C.figureHandles(L, box);
  check(['elbowNear', 'handNear', 'chest'].every(k => JSON.stringify(C.figureDragJoint(L, k, H[k], box)) === JSON.stringify(L.joints)), '傾けただけ（縦軸 0°）でも、今の位置へ動かせば角度は変わらない（へそ中心で逆算）');
}

console.log('--- E. 値の検査・コマ撮り・ポーズの選び直し ---');
{
  const base = { ...C.figureFromPose('stand'), id:'f1' };
  const a = C.normalizeFigure({ bodyYaw:200 }, base), b = C.normalizeFigure({ bodyYaw:400 }, base), c = C.normalizeFigure({ bodyYaw:'90' }, base), d = C.normalizeFigure({ bodyYaw:-5 }, base);
  check(a.ok && a.layer.bodyYaw === 200 && b.ok && b.layer.bodyYaw === 360 && d.ok && d.layer.bodyYaw === 0 && !c.ok && c.code === 'BAD_FIGURE',
    '縦軸の回転は 0〜360 の数（はみ出しは端にそろえる・数でなければ断る）', JSON.stringify([a.layer?.bodyYaw, b.layer?.bodyYaw, d.layer?.bodyYaw, c.code]));
  const re = C.normalizeFigure({ pose:'kick' }, { ...base, bodyYaw:135 });
  check(re.ok && re.layer.bodyYaw === 135 && re.layer.pose === 'kick', '棚のポーズを選び直しても、縦軸の回転は保つ');
  check(C.figureFromPose('stand').bodyYaw === 0 && C.figureFields({ ...base, bodyYaw:45 }).bodyYaw === 45, '新しい人形は 0 で持ち、状態の出力にも出る');
  const mo = C.normalizeFigure({ motion:{ keys:[{ bodyYaw:0 }, { bodyYaw:360 }], step:500 } }, base);
  check(mo.ok && mo.layer.motion.keys.map(k => k.bodyYaw).join() === '0,360', 'コマ撮りの記録に縦軸の回転が入る');
  const mid = C.figureAt(mo.layer, 250), quarter = C.figureAt(mo.layer, 125);
  check(Math.abs(mid.bodyYaw - 180) < 1e-9 && quarter.bodyYaw > 0 && quarter.bodyYaw < 180, '0→360 の記録は、近い向きへ回らず一周する（真ん中で 180）', JSON.stringify([quarter.bodyYaw, mid.bodyYaw]));
}

console.log('--- F. 画面 ---');
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
try {
  const ctx = await browser.newContext({ viewport:{ width:1600, height:1000 }, locale:'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  const setup = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'one' });
    const r = await KomaAPI.call('figure', { action:'add', panelId:state.panels[0].id, pose:'walk' });
    state.sel = { kind:'panel', i:0 }; state.selLayer = r.layerId; syncInspector({ keepLayerSelection:true }); render();
    return r;
  });
  check(setup.ok, '人形を置ける', JSON.stringify(setup));
  await nextFrames(page, 2);
  const ui = await page.evaluate(() => {
    const row = id => document.getElementById(id).closest('.row');
    const labels = [...document.querySelectorAll('#fig-edit .row label')].map(x => x.textContent);
    return { spin:[document.getElementById('fig-spin').min, document.getElementById('fig-spin').max], roll:[document.getElementById('fig-roll').min, document.getElementById('fig-roll').max],
      spinLabel:row('fig-spin').querySelector('label').textContent, rollLabel:row('fig-roll').querySelector('label').textContent,
      order:labels.indexOf('縦軸の回転') === labels.indexOf('体の向き') + 1,
      btns:['fig-ccw', 'fig-cw', 'fig-rot-reset'].map(id => document.getElementById(id).textContent), reset:document.getElementById('fig-rot-reset').disabled };
  });
  check(JSON.stringify(ui.spin) === '["0","360"]' && ui.spinLabel === '縦軸の回転' && ui.order, '「縦軸の回転」の欄（0〜360°）が「体の向き」の下にある', JSON.stringify(ui));
  check(JSON.stringify(ui.roll) === '["-180","180"]' && ui.rollLabel === 'へそを中心に回転', '「へそを中心に回転」の欄（-180〜180°）', JSON.stringify(ui));
  check(JSON.stringify(ui.btns) === '["↶ 反時計回り","↷ 時計回り","回転を戻す"]' && ui.reset, '↶・↷・回転を戻す のボタン（回していなければ「戻す」は押せない）', JSON.stringify(ui));
  // スライダー：縦軸の回転を変えると絵が変わり、元に戻すで戻る
  const sl = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure'), el = document.getElementById('fig-spin');
    const before = canvas.toDataURL();
    el.dispatchEvent(new Event('pointerdown', { bubbles:true }));
    el.value = '180'; el.dispatchEvent(new Event('input', { bubbles:true })); el.dispatchEvent(new Event('change', { bubbles:true }));
    await new Promise(r => requestAnimationFrame(r));
    const after = canvas.toDataURL(), v = L().bodyYaw, shown = document.getElementById('fig-spin-v').textContent, reset = document.getElementById('fig-rot-reset').disabled;
    return { changed:before !== after, v, shown, reset };
  });
  check(sl.v === 180 && sl.changed && sl.shown === '180°' && !sl.reset, 'スライダーで縦軸の回転が変わり、絵も変わる（「回転を戻す」が押せる）', JSON.stringify(sl));
  // ボタン：↷ で見た目どおり時計回り 15°（左向きでも）。操作層を通すので元に戻せる
  const bt = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure'), out = {};
    for (const facing of ['right', 'left']){
      await KomaAPI.call('figure', { action:'set', layerId:L().id, facing, roll:0 });
      syncInspector({ keepLayerSelection:true });
      document.getElementById('fig-cw').click(); await new Promise(r => setTimeout(r, 0));
      out[facing] = { roll:L().roll, cw:figureClockwise(L()), shown:document.getElementById('fig-roll-v').textContent };
      document.getElementById('fig-ccw').click(); document.getElementById('fig-ccw').click(); await new Promise(r => setTimeout(r, 0));
      out[facing].after = figureClockwise(L());
    }
    const u0 = L().roll; await KomaAPI.call('undo'); out.undo = [u0, L().roll];
    state.sel = { kind:'panel', i:0 }; state.selLayer = L().id; syncInspector({ keepLayerSelection:true });   // 元に戻すと選択が外れるので選び直す
    document.getElementById('fig-rot-reset').click(); await new Promise(r => setTimeout(r, 0));
    out.reset = [L().bodyYaw, L().roll, document.getElementById('fig-rot-reset').disabled];
    return out;
  });
  check(bt.right.cw === 15 && bt.right.roll === -15 && bt.left.cw === 15 && bt.left.roll === 15 && bt.right.shown === '15°' && bt.right.after === -15 && bt.left.after === -15,
    '↷ で見た目どおり時計回りに 15°、↶ で反時計回り（左向きでも同じ向き）', JSON.stringify(bt));
  check(bt.undo[0] !== bt.undo[1] && JSON.stringify(bt.reset) === '[0,0,true]', 'ボタンの回転は元に戻せる。「回転を戻す」で縦軸・傾きとも 0', JSON.stringify(bt));
  // 「へそを中心に回転」のスライダーも、見た目どおり時計回りが正（左向きでも）
  const rs = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure'), el = document.getElementById('fig-roll'), out = {};
    for (const facing of ['right', 'left']){
      await KomaAPI.call('figure', { action:'set', layerId:L().id, facing, roll:0 });
      state.sel = { kind:'panel', i:0 }; state.selLayer = L().id; syncInspector({ keepLayerSelection:true });
      el.value = '30'; el.dispatchEvent(new Event('input', { bubbles:true }));
      out[facing] = [figureClockwise(L()), document.getElementById('fig-roll-v').textContent];
    }
    await KomaAPI.call('figure', { action:'set', layerId:L().id, facing:'right', roll:0 });
    return out;
  });
  check(JSON.stringify(rs) === '{"right":[30,"30°"],"left":[30,"30°"]}', '「へそを中心に回転」のスライダー 30 は、左右どちらの向きでも見た目で時計回り 30°', JSON.stringify(rs));
  // 操作層・状態・仕様の往復
  const api = await page.evaluate(async () => {
    const id = state.panels[0].layers.find(x => x.kind === 'figure').id;
    const s1 = await KomaAPI.call('figure', { action:'set', layerId:id, bodyYaw:225, roll:30 });
    const bad = await KomaAPI.call('figure', { action:'set', layerId:id, bodyYaw:'x' });
    const st = await KomaAPI.call('state', { detail:true });
    const fl = JSON.stringify(st).match(/"bodyYaw":(\d+)/);
    const spec = (await KomaAPI.call('state', { format:'spec' })).spec;
    await KomaAPI.call('figure', { action:'set', layerId:id, bodyYaw:0 });
    const ap = await KomaAPI.call('applySpec', spec);
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    const desc = (await KomaAPI.call('describe')).commands.find(c => c.name === 'figure').args;
    return { s1:s1.ok, bad:bad.ok === false && bad.error.code, fl:fl && +fl[1], ap:ap.ok, back:[L.bodyYaw, L.roll], desc:[desc.bodyYaw, desc.roll] };
  });
  check(api.s1 && api.bad === 'BAD_FIGURE' && api.fl === 225, 'figure set で縦軸の回転を変えられ、状態に出る。数でなければ断る', JSON.stringify(api));
  check(api.ap && JSON.stringify(api.back) === '[225,30]', '仕様（spec）の往復で縦軸の回転と傾きが残る', JSON.stringify(api));
  check(/0〜360/.test(api.desc[0]) && /へそが中心/.test(api.desc[1]), 'describe に縦軸の回転と、傾きの中心（へそ）の説明', JSON.stringify(api.desc));
  // 保存と読み込み：版 5 はそのまま。版 4 の作品は、傾いた人形の位置を直して見た目を保つ
  const io = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure');
    const snap = snapshot(), v = JSON.parse(snap).v;
    const hBefore = figureHandles(L(), figureBoxOf(0));
    await restore(snap); const same = JSON.stringify(figureHandles(L(), figureBoxOf(0))) === JSON.stringify(hBefore);
    // 版 4 の作品を作る：傾き 90° の人形（コマ撮りの1枚も傾き）。以前の描き方では、腰のまわりに回していた
    await KomaAPI.call('figure', { action:'set', layerId:L().id, bodyYaw:0, roll:0, x:30, y:-40, facing:'left' });
    const d = JSON.parse(snapshot()); d.v = 4;
    const F = d.pages[d.cur].panels[0].layers.find(x => x.kind === 'figure');
    delete F.bodyYaw; F.roll = 90; F.motion = { keys:[{ ...figureMotionKey(F), roll:90 }, { ...figureMotionKey(F), roll:-45, x:0, y:0 }], smooth:true, step:500 };
    F.motion.keys.forEach(k => delete k.bodyYaw);
    const box = figureBoxOf(0);
    const oldAt = (M) => { const flatH = figureHandles({ ...M, roll:0 }, box), pl = figurePlacement(M, box), r = (M.facing === 'left' ? -1 : 1) * M.roll * Math.PI / 180;
      return Object.fromEntries(Object.entries(flatH).filter(([k]) => k !== 'hip').map(([k, p]) => { const dx = p[0] - pl.px, dy = p[1] - pl.py; return [k, [pl.px + dx * Math.cos(r) + dy * Math.sin(r), pl.py + dy * Math.cos(r) - dx * Math.sin(r)]]; })); };
    const want = oldAt(F), wantK = F.motion.keys.map(k => oldAt({ ...F, ...k }));
    await restore(JSON.stringify(d));
    const M = L(), got = figureHandles(M, box), gotK = M.motion.keys.map(k => figureHandles({ ...M, ...k }, box));
    const err = Math.max(...Object.keys(want).map(k => Math.hypot(want[k][0] - got[k][0], want[k][1] - got[k][1])),
      ...wantK.flatMap((w, i) => Object.keys(w).map(k => Math.hypot(w[k][0] - gotK[i][k][0], w[k][1] - gotK[i][k][1]))));
    const again = JSON.parse(snapshot()); await restore(JSON.stringify(again));
    const stable = JSON.stringify(figureHandles(L(), box)) === JSON.stringify(got);
    return { v, same, err, roll:M.roll, stable, v2:again.v };
  });
  check(io.v === 5 && C.WORK_FORMAT_VERSION === 5 && io.same, '保存の版は 5（WORK_FORMAT_VERSION）。版 5 はそのまま読み込む', JSON.stringify(io));
  check(io.err < 1e-6 && io.roll === 90, '版 4 の作品は、傾いた人形（コマ撮りの各1枚も）を以前と同じ所に描く（腰中心→へそ中心の位置の直し）', JSON.stringify(io));
  check(io.stable && io.v2 === C.WORK_FORMAT_VERSION, '直した作品を保存し直して読んでも、もう一度は直さない', JSON.stringify(io));
  // 紙面：回した人形の関節の点をドラッグできる（例外が出ない・角度が変わる）
  const dr = await page.evaluate(async () => {
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    await KomaAPI.call('figure', { action:'set', layerId:L.id, bodyYaw:120, roll:0 });
    state.sel = { kind:'panel', i:0 }; state.selLayer = L.id; syncInspector({ keepLayerSelection:true }); render();
    const box = figureBoxOf(0), H = figureHandles(L, box), before = JSON.stringify(L.joints);
    const toScreen = p => { const r = canvas.getBoundingClientRect(), k = r.width / canvas.width; return [r.left + p[0] * k, r.top + p[1] * k]; };
    return { from:toScreen(H.elbowNear), before, k:canvas.getBoundingClientRect().width / canvas.width };
  });
  await page.mouse.move(dr.from[0], dr.from[1]); await page.mouse.down();
  await page.mouse.move(dr.from[0] + 20, dr.from[1] - 25, { steps:5 }); await page.mouse.up();
  const dr2 = await page.evaluate(() => JSON.stringify(state.panels[0].layers.find(x => x.kind === 'figure').joints));
  check(dr2 !== dr.before, '回した人形の関節の点を紙面でドラッグすると、角度が変わる', dr2);
  // MCP・7言語
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check(/bodyYaw: num\('figYaw'\)/.test(mcp), 'MCP の人形の引数に bodyYaw（層の定義・コマ撮りの1枚にも入る）');
  const tpl = fs.readFileSync(path.join(root, 'src', 'studio.template.html'), 'utf8');
  const keys = ['縦軸の回転', 'へそを中心に回転', '↶ 反時計回り', '↷ 時計回り', '回転を戻す'];
  const miss = await page.evaluate(ks => { const out = {}; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); const d = I18N.dict(); const m = ks.filter(k => d[k] == null); if (m.length) out[l] = m; } setLang('ja'); return out; }, keys);
  check(keys.every(k => tpl.includes('>' + k + '<')) && Object.keys(miss).length === 0, '新しい欄とボタンの文言は7言語すべてに訳がある', JSON.stringify(miss));
  const en = await page.evaluate(() => { setLang('en'); const r = [document.getElementById('fig-spin').closest('.row').querySelector('label').textContent, document.getElementById('fig-cw').textContent]; setLang('ja'); return r; });
  check(JSON.stringify(en) === '["Rotate around body axis","↷ Clockwise"]', '英語の画面（サイトの見本と同じ言い回し）', JSON.stringify(en));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
