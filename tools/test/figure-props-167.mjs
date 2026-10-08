/** 人形の持ち物の向き・先のつまみ（#167 の 2）の試験。
 * 要望：「マネキンが手荷物について、たとえば剣などについても角度を調整したい。…剣の先にも動きを調整するつまみを用意して、刀の角度を変更できるようにしてほしい」
 * 決定（2026-09-28）：手に持つもの全部（剣・銃・花・本・盾）に先の赤い輪のつまみ。カバンは真下に垂れるので付けない。
 *                   どれも今の角度を初めの値にし、作りかけの作品の見た目は変えない
 * A. 値が無い（作りかけの作品）・0 は以前と同じ絵。値を変えるとその持ち物だけが回る
 * B. つまみの位置：持っている持ち物だけ・持つ手を外したら出さない・カバンは無い。描いた持ち物の先と同じ所（回した姿・傾き・左向きでも）
 * C. つまみのドラッグ：今の位置なら値は変わらない・動かした先へ近づく・持つ手の上では変えない。剣と盾は左右で鏡映し
 * D. 値の検査・コマ撮り（近い向きへ回る）・ポーズを選び直すと 0 に戻る
 * E. 画面：紙面のドラッグで角度だけ変わる（関節・ポーズは変わらない）・元に戻す・赤い輪を描く・操作層・仕様の往復・保存・MCP・7言語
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
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const box = { x:40, y:30, w:320, h:420 };
const flat = parts => parts.map(q => q.t === 'clip' ? 'C' + q.d + '|' + q.parts.map(x => x.d).join('|') : q.t + q.d + '|' + q.w + '|' + q.c + '|' + (q.fill || '')).join('\n');
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nums = d => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
const PROPS = ['sword', 'gun', 'flower', 'book', 'shield'];
const fnormT = a => ((a + 180) % 360 + 360) % 360 - 180;
const FIELDS = { sword:'swordAngle', gun:'gunAngle', flower:'flowerAngle', book:'bookAngle', shield:'shieldAngle' };
const make = (pose, extra = {}) => ({ ...C.figureFromPose(pose), props:[...PROPS, 'bag'], x:0, y:0, ...extra });

console.log('--- A. 以前と同じ・その持ち物だけが回る ---');
{
  check(JSON.stringify(Object.keys(C.FIG_PROP_ANGLES)) === JSON.stringify(PROPS) && PROPS.every(k => C.FIG_PROP_ANGLES[k].field === FIELDS[k]),
    'つまみを持つのは剣・銃・花・本・盾（カバンは無い）');
  let same = 0, n = 0;
  for (const pose of C.FIG_POSES.map(p => p.id)) for (const facing of ['right', 'left']) for (const yaw of [0, 150]) for (const roll of [0, 30]){
    const L = make(pose, { facing, bodyYaw:yaw, roll }), legacy = { ...L };
    for (const f of ['gunAngle', 'flowerAngle', 'bookAngle', 'shieldAngle']) delete legacy[f];
    n++; if (flat(C.figureParts(L, box)) === flat(C.figureParts(legacy, box))) same++;
  }
  check(same === n, `値を持たない人形（作りかけの作品）と、値 0 の人形は同じ絵（${n}通り）`, `${same}/${n}`);
  check(['gunAngle', 'flowerAngle', 'bookAngle', 'shieldAngle'].every(f => C.figureFromPose('stand')[f] === 0) && C.figureFromPose('slash').swordAngle === -34,
    '新しい人形は 0 で持つ（剣は以前どおりポーズの値）');
  // 1つだけ回すと、その持ち物の部品だけが変わる
  const base = C.figureParts(make('aim'), box);
  for (const k of ['gun', 'flower', 'book', 'shield']){
    const P = C.figureParts(make('aim', { [FIELDS[k]]:40 }), box);
    const changed = P.map((q, i) => flat([q]) !== flat([base[i]])).filter(Boolean).length;
    check(P.length === base.length && changed >= 1 && changed <= (k === 'flower' ? 8 : 2), `${k} の角度を変えると、${k} の部品だけが変わる（花は茎・葉・花びら5枚・真ん中）`, String(changed));
  }
}

console.log('--- B. つまみの位置 ---');
{
  const H = C.figureHandles(make('stand'), box);
  check(PROPS.every(k => H[k]) && !H.bag, '持っている持ち物の先につまみ（カバンには無い）');
  const none = C.figureHandles({ ...C.figureFromPose('stand'), x:0, y:0 }, box);
  check(PROPS.every(k => !none[k]), '持っていなければつまみは出ない');
  const cutN = C.figureHandles(make('stand', { missing:['foreNear'] }), box), cutF = C.figureHandles(make('stand', { missing:['armFar'] }), box);
  check(!cutN.sword && !cutN.gun && !cutN.flower && cutN.book && cutN.shield && !cutF.book && !cutF.shield && cutF.sword,
    '持つ手（手前の前腕・奥の腕）を外すと、その手の持ち物のつまみは出ない');
  // 描いた持ち物の先と同じ所
  let bad = 0, n = 0;
  for (const facing of ['right', 'left']) for (const yaw of [0, 120]) for (const roll of [0, 20]){
    const L = make('ready', { facing, bodyYaw:yaw, roll, gunAngle:25, flowerAngle:-40, bookAngle:60, shieldAngle:-30, swordAngle:10 });
    const L1 = { ...L, props:['sword'] }, L2 = { ...L, props:['gun'] }, L3 = { ...L, props:['flower'] }, L4 = { ...L, props:['book'] }, L5 = { ...L, props:['shield'] };
    const P0 = C.figureParts({ ...L, props:[] }, box), diff = M => C.figureParts(M, box).filter(q => !P0.some(o => flat([o]) === flat([q])));
    const pts = d => { const v = nums(d), o = []; for (let i = 0; i + 1 < v.length; i += 2) o.push([v[i], v[i + 1]]); return o; };
    // 剣：刃の多角形の3つ目の点が剣先
    const sw = diff(L1).find(q => q.t === 'fill' && (q.d.match(/L/g) || []).length === 4); n++; if (!sw || dist(pts(sw.d)[2], C.figureHandles(L1, box).sword) > .15) bad++;
    // 銃：筒の先の2点の真ん中
    const gn = diff(L2).filter(q => q.t === 'fill')[1]; n++; { const p = pts(gn.d); if (dist([(p[1][0] + p[2][0]) / 2, (p[1][1] + p[2][1]) / 2], C.figureHandles(L2, box).gun) > .15) bad++; }
    // 花：赤い真ん中の円の中心
    const fl = diff(L3).find(q => q.fill === 'accent'); n++; { const v = nums(fl.d); if (dist([v[0] + v[2], v[1]], C.figureHandles(L3, box).flower) > .15) bad++; }
    // 本：表紙の先の辺の真ん中
    const bk = diff(L4).find(q => q.t === 'fill' && q.fill === 'paper'); n++; { const p = pts(bk.d); if (dist([(p[2][0] + p[3][0]) / 2, (p[2][1] + p[3][1]) / 2], C.figureHandles(L4, box).book) > .15) bad++; }
    // 盾：外側の楕円の48点のうち 12番目（長い方の半径の端。写したあとも同じ点）
    const sh = diff(L5).find(q => q.t === 'fill'); n++; if (dist(pts(sh.d)[12], C.figureHandles(L5, box).shield) > .15) bad++;
  }
  check(bad === 0, `つまみは描いた持ち物の先と同じ所（剣先・銃口・花・本の先・盾の端。回した姿・傾き・左向きでも ${n}通り）`, String(bad));
}

console.log('--- C. つまみのドラッグ ---');
{
  let same = 0, best = 0, hit = 0, n = 0, m = 0;
  for (const facing of ['right', 'left']) for (const yaw of [0, 60, 90, 200]) for (const roll of [0, 35]){
    const L = make('block', { facing, bodyYaw:yaw, roll, swordAngle:-20, gunAngle:10 }), H = C.figureHandles(L, box);
    for (const k of PROPS){
      n++; const a0 = C.figureDragProp(L, k, H[k], box); if (Math.abs(a0 - (L[FIELDS[k]])) < .05) same++;
      // 円の外の点へ動かしたとき：先がいちばん近くなる角度を選ぶ（0.1度刻みで全部試した最小と比べる）
      const tgt = [H[k][0] + 18, H[k][1] - 14], a1 = C.figureDragProp(L, k, tgt, box), d1 = dist(C.figureHandles({ ...L, [FIELDS[k]]:a1 }, box)[k], tgt);
      let mn = Infinity; for (let a = -180; a <= 180; a += .1) mn = Math.min(mn, dist(C.figureHandles({ ...L, [FIELDS[k]]:a }, box)[k], tgt));
      if (Number.isFinite(a1) && a1 >= -180 && a1 <= 180 && d1 <= mn + .05 && d1 <= dist(H[k], tgt) + 1e-9) best++;
      // 別の角度の先の位置へ動かすと、先がそこへ来る（真横でも）
      // 半端な角度（50.3度）でも、0.1度まで詰めるので先がほぼ重なる
      m++; const want = C.figureHandles({ ...L, [FIELDS[k]]:(L[FIELDS[k]] || 0) + 50.3 }, box)[k], a2 = C.figureDragProp(L, k, want, box);
      if (dist(C.figureHandles({ ...L, [FIELDS[k]]:a2 }, box)[k], want) < .25) hit++;
    }
  }
  check(same === n, `つまみを今の位置へ動かしても角度は変わらない（回した姿・真横・傾き・左向き ${n}通り）`, `${same}/${n}`);
  check(best === n, 'つまみを円の外へ動かすと、持ち物の先がいちばん近くなる角度を選ぶ（角度は -180〜180）', `${best}/${n}`);
  check(hit === m, 'つまみを別の角度の先の位置へ動かすと、持ち物の先がそこへ来る', `${hit}/${m}`);
  const L = make('aim'), H = C.figureHandles(L, box);
  // 回した姿では、先の通り道が手のまわりの楕円になる（手の上でも角度で距離が変わる）。それでも手の上では変えない
  const Ls = make('aim', { bodyYaw:60, roll:20, gunAngle:33, swordAngle:12 }), Hs = C.figureHandles(Ls, box);
  check(C.figureDragProp(Ls, 'gun', Hs.handNear, box) === 33 && C.figureDragProp(Ls, 'sword', Hs.handNear, box) === 12 && C.figureDragProp(Ls, 'shield', [(Hs.elbowFar[0] + Hs.handFar[0]) / 2, (Hs.elbowFar[1] + Hs.handFar[1]) / 2], box) === 0,
    '回した姿でも、持つ手（盾は前腕の真ん中）の上では角度を変えない');
  // 真横（90°）では、2つの角度が同じ所に写る。今の角度に近い方を選ぶ
  // （今の値を ±100° にすると、遠い方の解の方が角度の数が小さくなる。1度ずつ下から試すだけだと遠い方を選んでしまう）
  { let ok = 0, n2 = 0;
    for (const k of ['sword', 'gun', 'flower', 'book']) for (const cur of [100, -100]) for (const dA of [30, -30]){
      const Le = make('stand', { bodyYaw:90, [FIELDS[k]]:cur }), want = C.figureHandles({ ...Le, [FIELDS[k]]:cur + dA }, box)[k];
      n2++; const a = C.figureDragProp(Le, k, want, box);
      if (dist(C.figureHandles({ ...Le, [FIELDS[k]]:a }, box)[k], want) < .25 && Math.abs(fnormT(a - cur)) <= Math.abs(dA) + .2) ok++;
    }
    check(ok === n2, '真横で2つの角度が同じ所に写るときは、今の角度に近い方を選ぶ', `${ok}/${n2}`); }
  check(C.figureDragProp({ ...L, gunAngle:33 }, 'gun', H.handNear, box) === 33 && C.figureDragProp(L, 'bag', H.handFar, box) === null && C.figureDragProp(L, 'gun', [NaN, 1], box) === null,
    '持つ手の上では角度を変えない。カバン・数でない点は扱わない');
  // 剣と盾は左右で鏡映し（ほかの持ち物は、以前から左向きでも腕の同じ側に描く作り）
  let mb = 0;
  for (const yaw of [0, 45, 200]) for (const a of [-60, 0, 80]){
    const R = make('ready', { bodyYaw:yaw, swordAngle:a, shieldAngle:a }), Lf = { ...R, facing:'left' }, cx = box.x + box.w / 2;
    for (const k of ['sword', 'shield']){ const hr = C.figureHandles(R, box)[k], hl = C.figureHandles(Lf, box)[k]; if (dist([2 * cx - hr[0], hr[1]], hl) > 1e-6) mb++; }
  }
  check(mb === 0, '剣と盾の角度は、左向きでは鏡映しに回る');
  // 右向きで反時計回りが正（画面の y は下向き）
  const ang = (M, k) => { const h = C.figureHandles(M, box), piv = k === 'shield' ? [(h.elbowFar[0] + h.handFar[0]) / 2, (h.elbowFar[1] + h.handFar[1]) / 2] : h.handNear; return Math.atan2(h[k][1] - piv[1], h[k][0] - piv[0]) * 180 / Math.PI; };
  const turn = k => { const a = ang(make('stand'), k), b = ang(make('stand', { [FIELDS[k]]:(k === 'sword' ? -40 : 0) + 20 }), k); return ((b - a + 540) % 360) - 180; };
  check(['gun', 'flower', 'shield', 'sword'].every(k => Math.abs(turn(k) + 20) < 1e-6), '右向きでは、値を増やすと見た目で反時計回りに回る', JSON.stringify(['gun', 'flower', 'shield', 'sword'].map(turn)));
}

console.log('--- D. 値の検査・コマ撮り・ポーズの選び直し ---');
{
  const base = { ...C.figureFromPose('stand'), id:'f1' };
  const ok = C.normalizeFigure({ gunAngle:45, flowerAngle:-200, bookAngle:190, shieldAngle:12.5 }, base), bad = C.normalizeFigure({ bookAngle:'x' }, base), extra = C.normalizeFigure({ bagAngle:3 }, base);
  check(ok.ok && ok.layer.gunAngle === 45 && ok.layer.flowerAngle === -180 && ok.layer.bookAngle === 180 && ok.layer.shieldAngle === 12.5 && !bad.ok && bad.code === 'BAD_FIGURE' && !extra.ok,
    '角度は -180〜180 の数（はみ出しは端にそろえる・数でなければ断る・カバンの角度は無い）', JSON.stringify([ok.layer, bad.code, extra.code]));
  const re = C.normalizeFigure({ pose:'kick' }, { ...base, gunAngle:40 });
  check(re.ok && re.layer.gunAngle === 0, '棚のポーズを選び直すと、持ち物の角度は 0 に戻る（剣の向きと同じ扱い）');
  const mo = C.normalizeFigure({ motion:{ keys:[{ props:['gun'], gunAngle:170 }, { props:['gun'], gunAngle:-170 }], step:500 } }, base);
  const mid = C.figureAt(mo.layer, 250);
  check(mo.ok && Math.abs(Math.abs(mid.gunAngle) - 180) < 1e-9, 'コマ撮りでは近い向きへ回る（170→-170 の真ん中は 180）', String(mid.gunAngle));
  check(C.figureFields({ ...base, bookAngle:30 }).bookAngle === 30, '状態の出力に出る');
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
  const g = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'one' });
    const r = await KomaAPI.call('figure', { action:'add', panelId:state.panels[0].id, pose:'slash', props:['sword', 'shield'], scale:45, x:-40, y:60 });
    state.sel = { kind:'panel', i:0 }; state.selLayer = r.layerId; syncInspector({ keepLayerSelection:true }); render();
    await new Promise(q => requestAnimationFrame(q));
    const L = state.panels[0].layers.find(x => x.kind === 'figure'), H = figureHandles(L, figureBoxOf(0));
    const rc = canvas.getBoundingClientRect(), k = rc.width / canvas.width, scr = q => [rc.left + q[0] * k, rc.top + q[1] * k];
    // 赤い輪：先の点から半径ぶん横の画素がつまみの色、真ん中は抜けている
    const x = canvas.getContext('2d', { willReadFrequently:true }), rad = (coarsePointer() ? 10 : 7) / VIEW.k * .9;
    const px = p => [...x.getImageData(Math.round(p[0]), Math.round(p[1]), 1, 1).data];
    const ring = px([H.sword[0] + rad, H.sword[1]]), mid = px(H.sword);
    return { sword:scr(H.sword), before:{ sword:L.swordAngle, joints:JSON.stringify(L.joints), pose:L.pose }, ring, mid, undo0:undoStack.length,
      hint:document.querySelector('#fig-add-box .hint').textContent };
  });
  const red = c => c[0] > 180 && c[1] < 130 && c[2] < 110;
  check(red(g.ring) && !red(g.mid), '剣先に赤い輪を描く（真ん中は抜けていて、関節の赤い点と見分けられる）', JSON.stringify([g.ring, g.mid]));
  check(/持ち物の先の赤い輪で、持ち物の向きが変わります/.test(g.hint), '人形の説明に、持ち物の先の赤い輪を書く', g.hint);
  await page.mouse.move(g.sword[0], g.sword[1]); await page.mouse.down();
  await page.mouse.move(g.sword[0] - 10, g.sword[1] - 120, { steps:8 }); await page.mouse.up();
  await nextFrames(page, 2);
  const d = await page.evaluate(async () => { const L = state.panels[0].layers.find(x => x.kind === 'figure');
    const a = { sword:L.swordAngle, joints:JSON.stringify(L.joints), pose:L.pose, undo:undoStack.length };
    await KomaAPI.call('undo'); const L2 = state.panels[0].layers.find(x => x.kind === 'figure'); a.afterUndo = L2.swordAngle; return a; });
  check(d.sword !== g.before.sword && d.joints === g.before.joints && d.pose === 'slash', '剣先をドラッグすると、刀の角度だけが変わる（関節・ポーズは変わらない）', JSON.stringify({ before:g.before, d }));
  check(d.undo === g.undo0 + 1 && d.afterUndo === g.before.sword, 'ドラッグは1段で元に戻せる', JSON.stringify(d));
  const api = await page.evaluate(async () => {
    const id = state.panels[0].layers.find(x => x.kind === 'figure').id;
    const s1 = await KomaAPI.call('figure', { action:'set', layerId:id, props:['gun', 'flower', 'book', 'shield'], gunAngle:30, flowerAngle:-45, bookAngle:15, shieldAngle:60 });
    const bad = await KomaAPI.call('figure', { action:'set', layerId:id, gunAngle:'x' });
    const spec = (await KomaAPI.call('state', { format:'spec' })).spec;
    await KomaAPI.call('figure', { action:'set', layerId:id, gunAngle:0, flowerAngle:0, bookAngle:0, shieldAngle:0 });
    const ap = await KomaAPI.call('applySpec', spec);
    const L = () => state.panels[0].layers.find(x => x.kind === 'figure'), back = [L().gunAngle, L().flowerAngle, L().bookAngle, L().shieldAngle];
    const saved = (await KomaAPI.call('project', { action:'save' })).data;
    await KomaAPI.call('figure', { action:'set', layerId:id, gunAngle:0 });
    const ld = await KomaAPI.call('project', { action:'load', data:saved });
    const desc = (await KomaAPI.call('describe')).commands.find(c => c.name === 'figure').args;
    return { s1:s1.ok, bad:bad.ok === false && bad.error.code, ap:ap.ok, back, loaded:[ld.ok, L().gunAngle], v:JSON.parse(saved).v,
      desc:['gunAngle', 'flowerAngle', 'bookAngle', 'shieldAngle'].map(k => !!desc[k]) };
  });
  check(api.s1 && api.bad === 'BAD_FIGURE', 'figure set で持ち物の角度を変えられる。数でなければ断る', JSON.stringify(api));
  check(api.ap && JSON.stringify(api.back) === '[30,-45,15,60]' && api.loaded[0] && api.loaded[1] === 30, '仕様の往復・保存と読み込みで角度が残る', JSON.stringify(api));
  check(api.v === C.WORK_FORMAT_VERSION && api.desc.every(Boolean), '保存形式の版は変えない（値が無ければ以前の向き）。describe に4つの角度', JSON.stringify(api));
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check(['gunAngle', 'flowerAngle', 'bookAngle', 'shieldAngle'].every(k => new RegExp(`${k}: num\\('figRoll'\\)`).test(mcp)), 'MCP の人形の引数に4つの角度');
  const key = '人形をドラッグすると動かせます。赤い点で関節が曲がり、紫の四角で体ごと動きます。持ち物の先の赤い輪で、持ち物の向きが変わります。';
  const miss = await page.evaluate(k => { const out = []; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); if (I18N.dict()[k] == null) out.push(l); } setLang('ja'); return out; }, key);
  check(miss.length === 0, '説明の文は7言語すべてに訳がある', JSON.stringify(miss));
  // 訳も3つの文（持ち物の先の赤い輪の文まで訳してある。以前の2つの文だけの訳が残っていない）
  const short = await page.evaluate(k => { const out = []; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); const v = I18N.dict()[k] || ''; if ((v.match(/[。.]/g) || []).length < 3) out.push(l); } setLang('ja'); return out; }, key);
  check(short.length === 0, '説明の訳は、どの言語も持ち物の先の文まで入っている', JSON.stringify(short));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
