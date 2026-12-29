/** 人形の持ち物（#167 の 2・3）の試験。人形は3D（持ち物は、手首と前腕の向きを2Dに写して2Dの絵を描く。investigation.md §5）。
 * 要望：「剣などについても角度を調整したい。…剣の先にも動きを調整するつまみを」「どちらの手に持たせるのかも決めたい。両手持ちもさせたい」
 * 決定（2026-09-28）：手に持つもの全部（剣・銃・花・本・盾）に先の赤い輪のつまみ。カバンは真下に垂れるので付けない。両手で持てるのは剣・銃・本。
 *   3Dでは持つ手を右手・左手で呼ぶ（初めは 剣・銃・花＝右手、本・カバン＝左手、盾＝左の前腕）
 * A. 値の無い人形と値 0 の人形は同じ絵。値を変えるとその持ち物だけが回る
 * B. つまみは描いた持ち物の先と同じ所（正面・回した姿・持ち替え・左向き）
 * C. 持つ手：選んだ手で持つ・つまみもその手のまわりを回る・両手持ちはもう片方の腕が動く・棚のポーズを選び直すと戻る・コマ撮りで切り替わる
 * D. 画面：剣先に赤い輪・紙面のドラッグで角度だけ変わる・元に戻す・持つ手の行（右手・左手・両手）・命令・仕様の往復・保存・MCP・7言語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-props-167.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
C.fig3dAdoptModels({ props:Object.fromEntries(C.FIG3D_PROP_KINDS.map(k => [k, fs.readFileSync(path.join(root, 'docs/figure3d/models', `prop-${k}.glb`)).toString('base64')])) });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const box = { x:40, y:30, w:320, h:420 };
const PROPS = ['sword', 'gun', 'flower', 'book', 'shield'];
const withAngle = (L, k, a) => ({ ...L, propAngles:{ ...L.propAngles, [k]:{ ...(L.propAngles || {})[k], ...a } } });
const make = (raw = {}) => C.normalizeFigure({ preset:'stand', props:[...PROPS, 'bag'], ...raw }).layer;
const flat = X => X.props.map(p => p.parts.map(q => q.t + q.d).join('|'));
const snap = (L, k) => k === 'gun' ? JSON.stringify(flat(C.figureExtras(L, box))) : JSON.stringify(C.figureBody(L).filter(p => p.prop === k).map(p => [[...p.fill], [...p.line]]));
const nums = d => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);

console.log('--- A. 値の無い人形・その持ち物だけが回る ---');
{
  check(JSON.stringify(Object.keys(C.FIG_PROP_ANGLES)) === JSON.stringify(PROPS), '向きを持つ持ち物（カバンは持たない）');
  let same = 0, n = 0;
  for (const p of C.FIG_POSES){
    const noVal = make({ preset:p.id }), L = { ...noVal, propAngles:Object.fromEntries(PROPS.map(k => [k, { v:C.figurePropAngle(noVal, k)[0], h:0, twist:0 }])) };
    n++; if (JSON.stringify(C.figureExtras(L, box)) === JSON.stringify(C.figureExtras(noVal, box)) && PROPS.every(k => snap(L, k) === snap(noVal, k))) same++;
  }
  check(same === n, `値を持たない人形と、既定の値（左右 0・ひねり 0）を書いた人形は同じ絵（${n}通り）`, `${same}/${n}`);
  check(JSON.stringify(PROPS.map(k => C.figurePropAngle(C.figureFromPose('stand'), k))) === JSON.stringify([[C.FIG_SWORD_ANGLE_DEFAULT, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]])
    && JSON.stringify(C.figurePropAngle(C.figureFromPose('slash'), 'sword')) === '[50,0,0]', '初めの値：剣の上下は -40（斬るは 50）、ほかは 0。左右とひねりは 0');
  // 持ち物ごとに別の手へ分けて、1つの角度だけ変えると、その持ち物の絵だけが変わる
  const split = { sword:'right', gun:'left', flower:'right', book:'left', shield:'right' };
  for (const k of PROPS){
    const other = PROPS.find(x => x !== k && split[x] !== split[k]);
    const L = make({ props:[k, other], propHands:Object.fromEntries(Object.entries(split)) });
    const a0 = snap(L, k), b0 = snap(L, other), v0 = C.figurePropAngle(L, k)[0];
    for (const [name, ang] of [['上下', { v:v0 + 25 }], ['左右', { h:40 }]]){
      const L2 = withAngle(L, k, ang);
      check(a0 !== '[]' && b0 !== '[]' && snap(L2, k) !== a0 && snap(L2, other) === b0, `${k} の${name}の角度を変えると、${k} の絵だけが変わる`);
    }
  }
}

console.log('--- B. つまみは描いた持ち物の先 ---');
{
  // つまみの点が、描いた持ち物の先（銃は2Dの辺 1px 以内、3Dの剣・本・盾は先の頂点 1.5px 以内、花は茎軸上の花びら中心 1.5px 以内かつ花びら枠の内側）にあることを見る
  let bad = [], n = 0;
  for (const [label, extra] of [['正面', {}], ['回した姿', { pose:{ ...make().pose, camera:{ yaw:140, pitch:20, fov:30 } } }], ['持ち替え', { propHands:{ sword:'left', gun:'left', flower:'left', book:'right', shield:'right' } }]]){
    for (const k of PROPS){
      const L = { ...make({ props:[k] }), ...extra }, X = C.figureExtras(L, box), H = C.figureHandles(L, box)[k], V = C.figurePlacement(L, box);
      const seg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); };
      const proj = (m, x, y, z) => { const to = C.poseProjector(L.pose.camera), r = to([0, 1, 2].map(j => m[j] * x + m[4 + j] * y + m[8 + j] * z + m[12 + j])), sx = V.ox + r.x * V.k; return [V.flip ? 2 * V.ax - sx : sx, V.oy + r.y * V.k]; };
      let d, lim = 1.5, inside = true;
      if (k === 'gun'){
        lim = 1;
        d = Math.min(...X.props.flatMap(p => p.parts).filter(q => !/[AQC]/.test(q.d)).flatMap(q => {
          const v = nums(q.d), P = []; for (let i = 0; i + 1 < v.length; i += 2) P.push([v[i], v[i + 1]]);
          return P.map((a, i) => seg(H, a, P[(i + 1) % P.length]));
        }));
      } else if (k === 'flower'){
        // 花のつまみは「花びら（accent）の中心」（茎の u 軸上で花びら前後の真ん中、かつ写した花びら外接枠の内側）
        const acc = C.fig3dHeldProps(L).find(q => q.accent), p = acc.part.pos;
        let u0 = Infinity, u1 = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < p.length; i += 3){
          if (p[i] < u0) u0 = p[i]; if (p[i] > u1) u1 = p[i];
          const [sx, sy] = proj(acc.mat, p[i], p[i + 1], p[i + 2]);
          if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
        }
        const fc = proj(acc.mat, (u0 + u1) / 2, 0, 0);
        d = Math.hypot(H[0] - fc[0], H[1] - fc[1]);
        inside = H[0] > x0 && H[0] < x1 && H[1] > y0 && H[1] < y1;
      } else {
        const pts = [];
        for (const q of C.fig3dHeldProps(L)){
          const p = q.part.pos;
          for (let i = 0; i < p.length; i += 3) pts.push(proj(q.mat, p[i], p[i + 1], p[i + 2]));
        }
        d = Math.min(...pts.map(a => Math.hypot(H[0] - a[0], H[1] - a[1])));
      }
      n++; if (!(d <= lim && inside)) bad.push(`${label}/${k}:${d.toFixed(2)}>${lim}${inside ? '' : '(out)'}`);
    }
  }
  check(bad.length === 0, `つまみは描いた持ち物の先の点にある（${n}通り）`, bad.join(' '));
  const R = make({ props:['sword'] }), Lf = { ...R, facing:'left' }, V = C.figurePlacement(R, box), hr = C.figureHandles(R, box).sword, hl = C.figureHandles(Lf, box).sword;
  check(Math.abs(2 * V.ax - hr[0] - hl[0]) < 1e-6 && Math.abs(hr[1] - hl[1]) < 1e-6, '左向きでは、つまみも腰の縦の線で鏡に映した所');
}

console.log('--- C. 持つ手 ---');
{
  const sk = C.fig3dMannequin('watari').skeleton;
  const handPt = (L, side) => { const V = C.figurePlacement(L, box), J = C.poseJoints(C.figurePose(L), sk), q = C.poseProjector(L.pose.camera)(J.joints[side + 'Hand']); return [V.ox + q.x * V.k, V.oy + q.y * V.k]; };
  const near = (L, k, side) => { const h = C.figureHandles(L, box)[k], p = handPt(L, side); return Math.hypot(h[0] - p[0], h[1] - p[1]); };
  const L0 = make({ props:['sword', 'book'] }), L1 = C.normalizeFigure({ propHands:{ sword:'left', book:'right' } }, L0).layer;
  check(near(L0, 'sword', 'right') < near(L0, 'sword', 'left') && near(L1, 'sword', 'left') < near(L1, 'sword', 'right') && near(L1, 'book', 'right') < near(L1, 'book', 'left'),
    '持ち替えると、持ち物とつまみはその手のまわりへ移る');
  const both = C.normalizeFigure({ propHands:{ sword:'both' } }, L0).layer;
  check(JSON.stringify(C.figurePose(both).bones.leftUpperArm) !== JSON.stringify(both.pose.bones.leftUpperArm) && JSON.stringify(C.figurePose(L0)) === JSON.stringify(L0.pose), '両手持ちでは、もう片方の腕を持ち物に合わせる（片手なら合わせない）');
  check(!C.normalizeFigure({ preset:'walk' }, L1).layer.propHands, '棚のポーズを選び直すと、初めの手に戻る');
  const mo = C.normalizeFigure({ motion:{ keys:[{ propHands:null }, { propHands:{ sword:'left' } }], step:400 } }, L0).layer;
  check(!C.figureAt(mo, 100).propHands && C.figureAt(mo, 300).propHands.sword === 'left', 'コマ撮りでは、持つ手は真ん中で次の1枚に切り替わる');
  const hidden = C.normalizeFigure({ missing:['rightFore'] }, L0).layer, hb = C.figureBody(hidden);
  check(!hb.some(p => p.prop === 'sword') && hb.some(p => p.prop === 'book'), '持つ手の前腕を外すと、その手の持ち物は描かない');
}

console.log('--- D. 画面 ---');
const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
try {
  const page = await browser.newPage({ viewport:{ width:1600, height:1000 }, locale:'ja-JP' });
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  const g = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'one' });
    const f = await KomaAPI.call('figure', { action:'add', panelId:state.panels[0].id, preset:'slash', scale:45, x:-40, y:60 });
    state.sel = { kind:'panel', i:0 }; state.selLayer = f.layerId; syncInspector({ keepLayerSelection:true }); openPalette('pal-figure'); render();
    await new Promise(q => requestAnimationFrame(q));
    const L = state.panels[0].layers.find(x => x.id === f.layerId), H = figureHandles(L, figureBoxOf(0)), c = canvas.getContext('2d', { willReadFrequently:true });
    const px = (x, y) => [...c.getImageData(Math.round(x), Math.round(y), 1, 1).data];   // 紙面のキャンバスはページ座標のまま
    const r = (coarsePointer() ? 10 : 7) / VIEW.k * .9;
    const rc = canvas.getBoundingClientRect(), k = rc.width / canvas.width;
    return { id:f.layerId, tip:[rc.left + H.sword[0] * k, rc.top + H.sword[1] * k], ring:px(H.sword[0] + r, H.sword[1]), mid:px(H.sword[0], H.sword[1]), before:{ sword:JSON.stringify(figurePropAngle(L, 'sword')), pose:JSON.stringify(L.pose) },
      undo0:undoStack.length, hint:[...document.querySelectorAll('#fig-add-box .hint')].map(e => e.textContent).join(' '),
      hands:[...document.querySelectorAll('#fig-hands [data-fig-hand]')].map(b => b.dataset.figHand + ':' + b.dataset.v + (b.classList.contains('on') ? '*' : '')) };
  });
  const red = p => p[0] > 180 && p[1] < 140 && p[2] < 140;
  check(red(g.ring) && !red(g.mid), '剣先に赤い輪を描く（真ん中は抜けている）', JSON.stringify([g.ring, g.mid]));
  check(/持ち物の先の赤い輪で、持ち物の向きが変わります/.test(g.hint) && !/関節/.test(g.hint), '人形の説明は持ち物の先の赤い輪だけ（関節の点は無い）', g.hint);
  check(JSON.stringify(g.hands) === JSON.stringify(['sword:right*', 'sword:left', 'sword:both']), '持っている持ち物ごとに、右手・左手・両手の行（今の手が選ばれている）', JSON.stringify(g.hands));
  await page.mouse.move(g.tip[0], g.tip[1]); await page.mouse.down(); await page.mouse.move(g.tip[0] - 10, g.tip[1] - 120, { steps:8 }); await page.mouse.up();
  await nextFrames(page, 2);
  const d = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure');
    const out = { sword:JSON.stringify(figurePropAngle(L(), 'sword')), pose:JSON.stringify(L().pose), preset:L().preset, undo:undoStack.length };
    await KomaAPI.call('undo', {}); out.afterUndo = JSON.stringify(figurePropAngle(L(), 'sword'));
    return out;
  });
  check(d.sword !== g.before.sword && d.pose === g.before.pose && d.preset === 'slash', '剣先をドラッグすると、剣の角度だけが変わる（ポーズは変わらない）', JSON.stringify({ before:g.before.sword, d:d.sword }));
  check(d.undo === g.undo0 + 1 && d.afterUndo === g.before.sword, 'ドラッグは1段で元に戻せる', JSON.stringify(d));
  const hb = await page.evaluate(async () => {
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure');
    state.sel = { kind:'panel', i:0 }; state.selLayer = L().id; syncInspector({ keepLayerSelection:true });   // 元に戻すと選択が外れるので選び直す
    const u = undoStack.length;
    const until = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 20)); };
    document.querySelector('#fig-hands [data-fig-hand="sword"][data-v="both"]').click(); await until(() => L().propHands);
    const both = L().propHands && L().propHands.sword, steps = undoStack.length - u;
    document.querySelector('#fig-hands [data-fig-hand="sword"][data-v="right"]').click(); await until(() => !L().propHands);
    return { both, steps, back:!L().propHands };
  });
  check(hb.both === 'both' && hb.steps === 1 && hb.back, '［両手］で両手持ち（Undo 1段）、［右手］で初めの手に戻る', JSON.stringify(hb));
  const api = await page.evaluate(async () => {
    const out = {}, id = state.panels[0].layers.find(x => x.kind === 'figure').id;
    out.s1 = (await KomaAPI.call('figure', { action:'set', layerId:id, props:['sword', 'gun', 'flower', 'book', 'shield'], propAngles:{ sword:{ v:30, h:20 }, gun:{ v:-45, h:-60, twist:10 }, flower:{ v:15 }, book:{ v:60 }, shield:{ v:5 } } })).ok;
    out.part = (await KomaAPI.call('figure', { action:'set', layerId:id, propAngles:{ gun:{ h:35 } } })).ok && JSON.stringify(state.panels[0].layers.find(x => x.id === id).propAngles.gun);   // 渡した値だけ変わる
    await KomaAPI.call('figure', { action:'set', layerId:id, propAngles:{ gun:{ h:-60 } } });
    out.bad = (await KomaAPI.call('figure', { action:'set', layerId:id, propAngles:{ gun:{ h:'up' } } })).error?.code;
    out.bag = (await KomaAPI.call('figure', { action:'set', layerId:id, propAngles:{ bag:{ v:10 } } })).error?.code;
    const o = (await KomaAPI.call('figure', { action:'set', layerId:id, gunAngle:20 })).error; out.old = o && [o.code, /propAngles/.test(o.hint)];
    out.near = (await KomaAPI.call('figure', { action:'set', layerId:id, propHands:{ book:'far' } })).error?.code;
    const sp = (await KomaAPI.call('state', { format:'spec' })).spec;
    out.ap = (await KomaAPI.call('applySpec', sp)).ok;
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    out.back = L.propAngles;
    const data = (await KomaAPI.call('project', { action:'save' })).data;
    await KomaAPI.call('project', { action:'load', data });
    const L2 = state.panels[0].layers.find(x => x.kind === 'figure');
    out.loaded = L2.propAngles;
    const desc = (await KomaAPI.call('describe', {})).commands.find(c => c.name === 'figure');
    out.desc = /sword\|gun\|flower\|book\|shield/.test(desc.args.propAngles) && /v=上下/.test(desc.args.propAngles) && /h=左右/.test(desc.args.propAngles) && !('swordAngle' in desc.args) && /right/.test(desc.args.propHands) && /both/.test(desc.args.propHands);
    return out;
  });
  check(api.s1 && api.part === '{"v":-45,"h":35,"twist":10}' && api.bad === 'BAD_FIGURE' && api.bag === 'BAD_FIGURE' && api.near === 'FIGURE_2D', 'figure set の propAngles で持ち物の上下・左右・ひねりを変えられる（渡した値だけ変わる）。数でない値・向きを持たないカバンは断り、手前・奥（2Dの書き方）は FIGURE_2D', JSON.stringify(api));
  check(api.old && api.old[0] === 'FIGURE_2D' && api.old[1], '前の書き方（gunAngle など）は FIGURE_2D で断り、propAngles の書き方を案内する', JSON.stringify(api.old));
  const WANT = JSON.stringify({ sword:{ v:30, h:20 }, gun:{ v:-45, h:-60, twist:10 }, flower:{ v:15 }, book:{ v:60 }, shield:{ v:5 } });
  check(api.ap && JSON.stringify(api.back) === WANT && JSON.stringify(api.loaded) === WANT && api.desc, '仕様の往復・保存と読み込みで向きが残る。describe に propAngles（上下・左右）と持つ手', JSON.stringify(api));
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check(/propAngles: z\.object/.test(mcp) && /v:num\('figRoll'\)/.test(mcp) && /h:num\('figRoll'\)/.test(mcp) && !/swordAngle/.test(mcp) && /right（右手）\|left（左手）\|both（両手/.test(mcp), 'MCP の人形の引数に propAngles（上下・左右・ひねり）と持つ手（右手・左手・両手）');
  const miss = await page.evaluate(() => ['初めは 右手：剣・銃・花／左手：本・カバン／左の前腕：盾。持ち物ごとに持つ手を変えられます（剣・銃・本は両手でも）', '人形をドラッグすると動かせます。持ち物の先の赤い輪で、持ち物の向きが変わります。', '右手', '左手', '両手']
    .flatMap(k => ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].filter(l => !(k in I18N[l])).map(l => l + ':' + k.slice(0, 8))));
  check(miss.length === 0, '説明と持つ手の文言は7言語すべてに訳がある', JSON.stringify(miss));
  await nextFrames(page);
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
