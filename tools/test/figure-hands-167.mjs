/** 人形の持つ手・両手持ち（#167 の 3）の試験。
 * 要望：「どちらの手に持たせるのかも決めたい。両手持ちもさせたい」
 * 決定（2026-09-28）：呼び方は手前の手／奥の手。両手で持てるのは剣・銃・本。両手持ちのもう片方の腕は自動で持ち物に合わせる。
 *                   持つ手は「持ち物」で選んだ持ち物ごとに［手前］［奥］［両手］
 * A. 初めの手のまま（値を持たない・初めの手と同じ値）は以前と同じ絵
 * B. 持ち替え：選んだ手で持つ（剣・本・盾・カバン）。つまみも持つ手のまわりを回る
 * C. 両手持ち：もう片方の手首が握る所へ来る（剣は柄・銃は銃身の下・本はもう片方の端）。持つ手や持ち物の向きを変えるとついてくる。
 *    自動の腕の赤い点は出さない。届かなければ腕を伸ばす。左向きは鏡映し（剣）。両手持ちは1つだけ
 * D. 値の検査：渡した持ち物だけ変わる・null で戻す・初めの手と同じなら持たない・両手は剣・銃・本だけ・ポーズを選び直すと戻る・コマ撮り
 * E. 画面：持っている持ち物ごとの行・押すと変わる・元に戻す・操作層・仕様の往復・保存・MCP・7言語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-hands-167.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const box = { x:40, y:30, w:320, h:420 };
const flat = parts => parts.map(q => q.t === 'clip' ? 'C' + q.d + '|' + q.parts.map(x => x.d).join('|') : q.t + q.d + '|' + q.w + '|' + q.c + '|' + (q.fill || '')).join('\n');
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nums = d => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
const pts = d => { const v = nums(d), o = []; for (let i = 0; i + 1 < v.length; i += 2) o.push([v[i], v[i + 1]]); return o; };
const fig = (pose, extra = {}) => { const r = C.normalizeFigure({ pose, ...extra }); if (!r.ok) throw new Error(r.message); return { ...r.layer, x:0, y:0 }; };
const R = L => C.figurePlacement(L, box).R;
// 手の丸（紙の色の塗り・半径は頭の半径の 0.36×手足の太さ）の中心
const handCircles = (L) => { const r = R(L) * .36 * (L.body === 'female' ? .88 : 1.12);
  return C.figureParts(L, box).filter(q => q.t === 'fill' && /A/.test(q.d)).map(q => nums(q.d)).filter(v => Math.abs(v[2] - r) < .15).map(v => [v[0] + v[2], v[1]]); };

console.log('--- A. 初めの手のままは以前と同じ ---');
{
  let same = 0, n = 0;
  for (const pose of C.FIG_POSES.map(p => p.id)) for (const facing of ['right', 'left']) for (const yaw of [0, 150]){
    const L = fig(pose, { facing, bodyYaw:yaw, props:['sword', 'gun', 'flower', 'book', 'bag', 'shield'] });
    const D = fig(pose, { facing, bodyYaw:yaw, props:['sword', 'gun', 'flower', 'book', 'bag', 'shield'], propHands:{ sword:'near', gun:'near', flower:'near', book:'far', bag:'far', shield:'far' } });
    n++; if (!('propHands' in D) && flat(C.figureParts(L, box)) === flat(C.figureParts(D, box))) same++;
  }
  check(same === n, `初めの手と同じ値は持たず、以前と同じ絵（${n}通り）`, `${same}/${n}`);
  check(JSON.stringify(C.FIG_PROP_HAND) === '{"sword":1,"gun":1,"flower":1,"book":0,"bag":0,"shield":0}' && JSON.stringify(Object.keys(C.FIG_TWO_HANDED)) === '["sword","gun","book"]',
    '初めの手（剣・銃・花は手前、本・カバン・盾は奥）と、両手で持てる持ち物（剣・銃・本）');
}

console.log('--- B. 持ち替え ---');
{
  for (const facing of ['right', 'left']) for (const yaw of [0, 70]){
    const n = fig('stand', { facing, bodyYaw:yaw, props:['sword'] }), f = fig('stand', { facing, bodyYaw:yaw, props:['sword'], propHands:{ sword:'far' } });
    const Hn = C.figureHandles(n, box), Hf = C.figureHandles(f, box);
    // 剣先と持つ手の手首の距離は、正面なら 4.9（頭の半径）。どちらの手でも同じ
    const k = dist(Hn.sword, Hn.handNear) / R(n), kf = dist(Hf.sword, Hf.handFar) / R(f);
    check(yaw ? (kf > .5 && dist(Hf.sword, Hn.sword) > 5) : (Math.abs(k - 4.9) < .01 && Math.abs(kf - 4.9) < .01 && dist(Hf.sword, Hn.sword) > 5),
      `${facing}・縦軸${yaw}°：剣を奥の手に持ち替えると、奥の手首から剣が伸びる`, JSON.stringify({ k, kf }));
  }
  const bk = fig('stand', { props:['book'], propHands:{ book:'near' } }), Hb = C.figureHandles(bk, box);
  check(Math.abs(dist(Hb.book, Hb.handNear) / R(bk) - 1.05) < .01, '本を手前の手に持ち替える');
  const sh = fig('block', { props:['shield'], propHands:{ shield:'near' } }), Hs = C.figureHandles(sh, box), mid = [(Hs.elbowNear[0] + Hs.handNear[0]) / 2, (Hs.elbowNear[1] + Hs.handNear[1]) / 2];
  check(Math.abs(dist(Hs.shield, mid) / R(sh) - 1.5) < .01, '盾を手前の前腕に付け替える');
  const bg = fig('stand', { props:['bag'], propHands:{ bag:'near' } }), Hg = C.figureHandles(bg, box);
  const strap = C.figureParts(bg, box).find(q => q.t === 'stroke' && /H/.test(q.d) === false && pts(q.d).length === 3);
  check(!!strap && dist(pts(strap.d)[1], Hg.handNear) < .15, 'カバンを手前の手に持ち替える（取っ手が手前の手首）');
  // つまみのドラッグ：奥の手で持った剣は、奥の手首のまわりを回る
  const a = C.figureDragProp(f0(), 'sword', [0, 0], box);
  function f0(){ return fig('stand', { props:['sword'], propHands:{ sword:'far' } }); }
  const L = f0(), H = C.figureHandles(L, box), want = C.figureHandles({ ...L, swordAngle:10 }, box).sword, got = C.figureDragProp(L, 'sword', want, box);
  check(Math.abs(got - 10) < .15 && Number.isFinite(a), '奥の手で持った剣の先をドラッグしても、その角度になる', String(got));
  // 持つ手を外すと、その持ち物は描かない（つまみも出ない）
  const cutF = fig('stand', { props:['sword'], propHands:{ sword:'far' }, missing:['foreFar'] });
  check(!C.figureHandles(cutF, box).sword && C.figureParts(cutF, box).length === C.figureParts(fig('stand', { missing:['foreFar'] }), box).length, '持つ手を外すと、その手の持ち物は描かない');
}

console.log('--- C. 両手持ち ---');
{
  // 握る所：持ち物の部品から、手元の向き d・n を読み取って求める（写し方に関係なく成り立つ）
  const grip = (L, k) => { const P = C.figureParts(L, box), H = C.figureHandles(L, box);
    if (k === 'sword'){ const W = H[(L.propHands && L.propHands.sword === 'far') ? 'handFar' : 'handNear']; return [W[0] + (H.sword[0] - W[0]) * (-.5 / 4.9), W[1] + (H.sword[1] - W[1]) * (-.5 / 4.9)]; }
    if (k === 'gun'){ const g = P.filter(q => q.t === 'fill' && pts(q.d).length === 4).map(q => pts(q.d)).find(p => Math.abs(dist(p[0], p[1]) / R(L) - 1.9) < .05 || true);
      const bar = P.filter(q => q.t === 'fill' && pts(q.d).length === 4).map(q => pts(q.d))[1], d = [(bar[1][0] - bar[0][0]) / 1.9, (bar[1][1] - bar[0][1]) / 1.9], nn = [(bar[3][0] - bar[0][0]) / .52, (bar[3][1] - bar[0][1]) / .52];
      const W = [bar[0][0] + d[0] * .35 - nn[0] * .1, bar[0][1] + d[1] * .35 - nn[1] * .1]; void g; return [W[0] + d[0] * 1.0 + nn[0] * .45, W[1] + d[1] * 1.0 + nn[1] * .45]; }
    if (k === 'book'){ const bk = P.filter(q => q.t === 'fill' && q.fill === 'paper' && pts(q.d).length === 4).map(q => pts(q.d))[0], d = [(bk[1][0] - bk[0][0]) / 1.5, (bk[1][1] - bk[0][1]) / 1.5], nn = [(bk[3][0] - bk[0][0]) / 1.25, (bk[3][1] - bk[0][1]) / 1.25];
      const W = [bk[0][0] + d[0] * .75 + nn[0] * .2, bk[0][1] + d[1] * .75 + nn[1] * .2]; return [W[0] + nn[0] * .85, W[1] + nn[1] * .85]; }
  };
  // 届くように持つ手の腕を曲げた姿（画面の［両手］と同じ figureTwoHandPatch）で確かめる
  const both = (pose, k, extra = {}) => { const L = fig(pose, { props:[k], propHands:{ [k]:'both' }, ...extra }); return { ...L, ...(C.figureTwoHandPatch(L, k) || {}) }; };
  let ok = 0, n = 0;
  for (const [pose, k] of [['slash', 'sword'], ['ready', 'sword'], ['aim', 'gun'], ['stand', 'book'], ['walk', 'book']]) for (const facing of ['right', 'left']) for (const yaw of [0, 40, 200]) for (const roll of [0, 25]){
    const L = both(pose, k, { facing, bodyYaw:yaw, roll }), g = grip(L, k);
    n++; if (handCircles(L).some(c => dist(c, g) < .3)) ok++;
  }
  check(ok === n, `両手持ちでは、もう片方の手首が握る所へ来る（剣は柄・銃は銃身の下・本はもう片方の端。回した姿・傾き・左向き ${n}通り）`, `${ok}/${n}`);
  // 届かないとき：［両手］は持つ手の腕だけを曲げ、持ち物の画面上の向きは変えない。もう届くなら何もしない
  { let good = 0, m2 = 0;
    for (const [pose, k] of [['slash', 'sword'], ['aim', 'gun'], ['stand', 'book']]) for (const facing of ['right', 'left']){
      const L0 = fig(pose, { facing, props:[k], propHands:{ [k]:'both' } }), p = C.figureTwoHandPatch(L0, k), L1 = { ...L0, ...p }, key = C.FIG_PROP_HAND[k] ? 'armNear' : 'armFar';
      const H0 = C.figureHandles(L0, box), H1 = C.figureHandles(L1, box), W0 = H0[key === 'armNear' ? 'handNear' : 'handFar'], W1 = H1[key === 'armNear' ? 'handNear' : 'handFar'];
      const a0 = Math.atan2(H0[k][1] - W0[1], H0[k][0] - W0[0]), a1 = Math.atan2(H1[k][1] - W1[1], H1[k][0] - W1[0]);
      const others = Object.keys(L0.joints).filter(j => j !== key).every(j => JSON.stringify(L0.joints[j]) === JSON.stringify(L1.joints[j]));
      m2++; if (p && others && Math.abs(((a1 - a0) * 180 / Math.PI + 540) % 360 - 180) < 1 && !handCircles(L0).some(c => dist(c, grip(L0, k)) < .3)) good++;
    }
    check(good === m2, '届かないとき：［両手］は持つ手の腕だけを曲げ、持ち物の画面上の向きは変えない（押す前は届いていない）', `${good}/${m2}`);
    const reach = fig('ready', { props:['sword'], propHands:{ sword:'both' }, joints:{ armNear:[34, 122] } });
    check(C.figureTwoHandPatch(reach, 'sword') === null && C.figureTwoHandPatch(reach, 'flower') === null, 'もう届くとき・両手で持てない持ち物では何もしない'); }
  const L = both('slash', 'sword'), H = C.figureHandles(L, box);
  check(!H.elbowFar && !H.handFar && H.elbowNear && H.handNear && H.sword, '自動で合わせる腕（奥）の赤い点は出さない。持つ手（手前）と剣先の点は出す');
  const Lb = both('stand', 'book'), Hb = C.figureHandles(Lb, box);
  check(!Hb.elbowNear && !Hb.handNear && Hb.handFar, '本の両手持ちは、奥の手で持ち、手前の腕を自動で合わせる');
  // ついてくる：持つ手の角度・剣の向きを変えると、もう片方の手も握る所へ
  const L2 = { ...L, joints:{ ...L.joints, armNear:[L.joints.armNear[0] + 25, L.joints.armNear[1] - 10] } }, L3 = { ...L, swordAngle:L.swordAngle + 40 };
  check([L2, L3].every(M => handCircles(M).some(c => dist(c, grip(M, 'sword')) < .3)) && dist(handCircles(L2)[0], handCircles(L)[0]) + dist(handCircles(L3)[0], handCircles(L)[0]) > 5,
    '持つ手を曲げても、剣の向きを変えても、もう片方の手が握る所へついてくる');
  // 届かない：持つ手を遠くへ伸ばすと、もう片方の腕はまっすぐ伸びて握る所へ向く（数は壊れない）
  const far = fig('stand', { props:['sword'], propHands:{ sword:'both' }, joints:{ armNear:[100, 0] } });
  const P = C.figureParts(far, box);
  check(P.every(q => !/NaN|Infinity/.test(q.d)) && !handCircles(far).some(c => dist(c, grip(far, 'sword')) < .3), '届かないときは、腕を伸ばした所まで（数が壊れない）');
  // 肘は胴の下の方へ曲げる：自動の腕の肘は、肩と手首を結ぶ線より下（正面・胴がまっすぐ）
  { const M = fig('ready', { props:['sword'], propHands:{ sword:'both' } }), strokes = C.figureParts(M, box).filter(q => q.t === 'stroke' && pts(q.d).length === 2).map(q => pts(q.d));
    const Hm = C.figureHandles(M, box), wrist = handCircles(M).find(c => dist(c, Hm.handNear) > 1);
    const fore = strokes.find(s => dist(s[1], wrist) < .2), upper = fore && strokes.find(s => dist(s[1], fore[0]) < .2 && dist(s[0], fore[0]) > 1);
    const sh = upper && upper[0], el = fore && fore[0];
    const t = sh && ((el[0] - sh[0]) * (wrist[1] - sh[1]) - (el[1] - sh[1]) * (wrist[0] - sh[0]));
    const below = sh && (el[1] - (sh[1] + (wrist[1] - sh[1]) * (el[0] - sh[0]) / (wrist[0] - sh[0] || 1e-9))) > 0;
    check(!!sh && below, '自動の腕の肘は、肩と手首を結ぶ線より下へ曲げる', JSON.stringify({ sh, el, wrist, t })); }
  // 左向きは鏡映し（剣）
  { let bad = 0; for (const yaw of [0, 40, 200]){ const Rr = both('slash', 'sword', { bodyYaw:yaw }), Ll = { ...Rr, facing:'left' }, cx = box.x + box.w / 2;
      const a = handCircles(Rr).map(c => [2 * cx - c[0], c[1]]), b = handCircles(Ll); if (a.length !== b.length || !a.every(p => b.some(q => dist(p, q) < .3))) bad++; }
    check(bad === 0, '剣の両手持ちは、左向きでは鏡映し'); }
  // 両手持ちは1つだけ（一覧の順で最初＝剣）
  const two = { ...both('ready', 'sword'), props:['sword', 'gun'], propHands:{ sword:'both', gun:'both' } };
  check(!C.figureHandles(two, box).handFar && handCircles(two).some(c => dist(c, grip(both('ready', 'sword'), 'sword')) < .3),
    '両手持ちを2つ選んでも、自動で合わせるのは1つ（剣）');
  // 自動で合わせた腕に別の持ち物（奥の手の本）があれば、その前腕に沿って持つ（前腕の向きから 90°）
  { const M = { ...both('ready', 'sword'), props:['sword', 'book'] }, P = C.figureParts(M, box), Hm = C.figureHandles(M, box);
    const wrist = handCircles(M).find(c => dist(c, Hm.handNear) > 1), strokes = P.filter(q => q.t === 'stroke' && pts(q.d).length === 2).map(q => pts(q.d));
    const fore = strokes.find(st => dist(st[1], wrist) < .2 && dist(st[0], wrist) > 1), f = fore && [(fore[1][0] - fore[0][0]) / dist(fore[1], fore[0]), (fore[1][1] - fore[0][1]) / dist(fore[1], fore[0])];
    const bk = P.filter(q => q.t === 'fill' && q.fill === 'paper' && pts(q.d).length === 4).map(q => pts(q.d))[0], dd = bk && [(bk[1][0] - bk[0][0]) / dist(bk[1], bk[0]), (bk[1][1] - bk[0][1]) / dist(bk[1], bk[0])];
    check(!!f && !!dd && Math.abs(dd[0] - f[1]) < .02 && Math.abs(dd[1] + f[0]) < .02, '自動で合わせた腕に本があれば、その前腕に沿って持つ（腕の角度を書き戻す）', JSON.stringify({ f, dd })); }
  // 持っていない持ち物の両手持ちは効かない
  const none = fig('slash', { props:[], propHands:{ sword:'both' } });
  check(!!C.figureHandles(none, box).handFar, '剣を持っていなければ、両手持ちの値があっても腕は自動にならない');
  // 当たり判定・外接矩形も自動の腕で
  const bnd = C.figureBounds(L, box), hf = handCircles(L).find(c => dist(c, H.handNear) > 1);
  check(hf[0] >= bnd.x - 1 && hf[0] <= bnd.x + bnd.w + 1 && C.figureHit(L, box, hf, 2), '外接矩形と当たり判定は、自動で合わせた腕を使う');
}

console.log('--- D. 値の検査 ---');
{
  const base = { ...C.figureFromPose('stand'), id:'f1', props:['sword', 'book'] };
  const a = C.normalizeFigure({ propHands:{ sword:'both' } }, base), b = C.normalizeFigure({ propHands:{ book:'near' } }, a.layer);
  check(JSON.stringify(b.layer.propHands) === '{"sword":"both","book":"near"}', '渡した持ち物だけ変わる（前の値は残る。一覧の順にそろえる）', JSON.stringify(b.layer.propHands));
  const c = C.normalizeFigure({ propHands:{ sword:null } }, b.layer), d = C.normalizeFigure({ propHands:null }, b.layer), e = C.normalizeFigure({ propHands:{ book:'far' } }, c.layer);
  check(JSON.stringify(c.layer.propHands) === '{"book":"near"}' && !('propHands' in d.layer) && !('propHands' in e.layer), 'null で初めの手に戻す。全部戻すと propHands を持たない。初めの手と同じ値は持たない');
  const bad = [{ flower:'both' }, { bag:'both' }, { shield:'both' }, { sword:'left' }, { pencil:'near' }, 'near', ['sword']].map(v => C.normalizeFigure({ propHands:v }, base));
  check(bad.every(r => !r.ok && r.code === 'BAD_FIGURE' && /both/.test(r.hint)), '両手は剣・銃・本だけ。不明な手・持ち物・形は断る（手の選び方の例を返す）', JSON.stringify(bad.map(r => r.message)));
  const re = C.normalizeFigure({ pose:'kick' }, { ...b.layer });
  check(re.ok && !('propHands' in re.layer), '棚のポーズを選び直すと、持つ手は初めに戻る（持ち物と同じ扱い）');
  const mo = C.normalizeFigure({ motion:{ keys:[{ props:['sword'] }, { props:['sword'], propHands:{ sword:'both' } }], step:500 } }, base);
  const at = t => C.figureAt(mo.layer, t);
  check(mo.ok && !at(100).propHands && JSON.stringify(at(300).propHands) === '{"sword":"both"}', 'コマ撮り：持つ手は記録の間の真ん中で切り替わる', JSON.stringify([at(100).propHands, at(300).propHands]));
  check(C.figureFields({ ...base, propHands:{ gun:'both' } }).propHands.gun === 'both', '状態の出力に出る');
}

console.log('--- E. 画面 ---');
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
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#fig-hands .fig-hand')].map(r => ({ label:r.querySelector('label').textContent,
    opts:[...r.querySelectorAll('[data-fig-hand]')].map(b => b.dataset.v + (b.classList.contains('on') ? '*' : '') + (b.getAttribute('aria-pressed') === 'true' ? '!' : '')) })));
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'one' });
    const r = await KomaAPI.call('figure', { action:'add', panelId:state.panels[0].id, pose:'slash', props:['sword', 'flower', 'bag', 'shield'] });
    state.sel = { kind:'panel', i:0 }; state.selLayer = r.layerId; syncInspector({ keepLayerSelection:true }); render();
  });
  const r0 = await rows();
  check(JSON.stringify(r0) === JSON.stringify([
    { label:'剣', opts:['near*!', 'far', 'both'] }, { label:'花', opts:['near*!', 'far'] }, { label:'カバン', opts:['near', 'far*!'] }, { label:'盾', opts:['near', 'far*!'] }]),
    '持っている持ち物ごとに行が出る（一覧の順）。今の手が押されている。両手は剣・銃・本だけ', JSON.stringify(r0));
  check(await page.evaluate(() => [...document.querySelectorAll('#fig-hands [data-fig-hand="sword"]')].map(b => b.textContent).join('/')) === '手前/奥/両手', 'ボタンの名前は 手前・奥・両手');
  const u0 = await page.evaluate(() => undoStack.length);
  await page.click('#fig-hands [data-fig-hand="sword"][data-v="both"]');
  const r1 = await page.evaluate(() => { const L = state.panels[0].layers.find(x => x.kind === 'figure'); return { hands:L.propHands, handFar:!!figureHandles(L, figureBoxOf(0)).handFar, undo:undoStack.length,
    arm:L.joints.armNear, pose:L.pose, sword:L.swordAngle, patch:figureTwoHandPatch(L, 'sword') }; });
  check(JSON.stringify(r1.hands) === '{"sword":"both"}' && !r1.handFar && r1.undo === u0 + 1, '［両手］を押すと剣を両手で持つ（奥の腕の点は消える）。元に戻すに1段', JSON.stringify(r1));
  check(JSON.stringify(r1.arm) !== '[58,26]' && r1.pose === 'custom' && r1.sword !== -34 && r1.patch === null, '「斬る」は届かないので、［両手］で持つ手の腕を曲げて届かせる（剣の角度も直す。押したあとは届いている）', JSON.stringify(r1));
  const r1u = await page.evaluate(async () => { await KomaAPI.call('undo'); const L = state.panels[0].layers.find(x => x.kind === 'figure'); const a = [L.propHands || null, L.joints.armNear, L.pose, L.swordAngle];
    await KomaAPI.call('undo', { redo:true }); state.sel = { kind:'panel', i:0 }; state.selLayer = state.panels[0].layers.find(x => x.kind === 'figure').id; syncInspector({ keepLayerSelection:true }); return a; });
  check(JSON.stringify(r1u) === '[null,[58,26],"slash",-34]', '元に戻すと、持つ手・腕・ポーズ・剣の角度がまとめて戻る', JSON.stringify(r1u));
  check(JSON.stringify((await rows())[0].opts) === '["near","far","both*!"]', '行の押されたボタンが変わる');
  await page.click('#fig-hands [data-fig-hand="bag"][data-v="near"]');
  await page.click('#fig-hands [data-fig-hand="sword"][data-v="near"]');
  const r2 = await page.evaluate(async () => { const L = () => state.panels[0].layers.find(x => x.kind === 'figure'); const a = L().propHands; await KomaAPI.call('undo'); return [a, L().propHands]; });
  check(JSON.stringify(r2) === '[{"bag":"near"},{"sword":"both","bag":"near"}]', '手前に戻すと値を持たない。元に戻すで1つ前へ', JSON.stringify(r2));
  const api = await page.evaluate(async () => {
    const id = state.panels[0].layers.find(x => x.kind === 'figure').id;
    const bad = await KomaAPI.call('figure', { action:'set', layerId:id, propHands:{ flower:'both' } });
    const spec = (await KomaAPI.call('state', { format:'spec' })).spec;
    await KomaAPI.call('figure', { action:'set', layerId:id, propHands:null });
    const ap = await KomaAPI.call('applySpec', spec), L = () => state.panels[0].layers.find(x => x.kind === 'figure'), back = L().propHands;
    const saved = (await KomaAPI.call('project', { action:'save' })).data;
    await KomaAPI.call('figure', { action:'set', layerId:id, propHands:null });
    await KomaAPI.call('project', { action:'load', data:saved });
    const desc = (await KomaAPI.call('describe')).commands.find(c => c.name === 'figure').args;
    return { bad:bad.ok === false && bad.error.code, ap:ap.ok, back, loaded:L().propHands, desc:desc.propHands || '', props:desc.props };
  });
  check(api.bad === 'BAD_FIGURE' && api.ap && JSON.stringify(api.back) === '{"sword":"both","bag":"near"}' && JSON.stringify(api.loaded) === '{"sword":"both","bag":"near"}',
    '操作層で断る値・仕様の往復・保存と読み込みで持つ手が残る', JSON.stringify(api));
  check(/both/.test(api.desc) && /propHands/.test(api.props), 'describe に持つ手（propHands）と、持ち物の初めの手の説明', JSON.stringify([api.desc, api.props]));
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check(/propHands: z\.object\(/.test(mcp) && /FIG_TWO_HANDED\[k\] \? \['near', 'far', 'both'\]/.test(mcp), 'MCP の人形の引数に持つ手（両手は剣・銃・本だけ）');
  const keys = ['手前', '奥', '両手', '初めは 手前の手：剣・銃・花／奥の手：本・カバン／奥の前腕：盾。持ち物ごとに持つ手を変えられます（剣・銃・本は両手でも）'];
  const miss = await page.evaluate(ks => { const out = {}; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); const d = I18N.dict(); const m = ks.filter(k => d[k] == null); if (m.length) out[l] = m; } setLang('ja'); return out; }, keys);
  check(Object.keys(miss).length === 0, 'ボタンの名前と説明は7言語すべてに訳がある', JSON.stringify(miss));
  const en = await page.evaluate(() => { setLang('en'); const r = [...document.querySelectorAll('#fig-hands .fig-hand')].map(x => x.textContent); setLang('ja'); return r; });
  check(en[0] === 'SwordNearFarBoth', '英語の画面でも行が訳される', JSON.stringify(en));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
