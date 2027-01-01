/** 布の服と小物（スカート3種・コートのすそ・マフラー・はちまき・帯。層の sway と sway.fit）の試験。
 * A. core：値の検証・同じ値なら同じ形・長さと広がりと布の種類・脚が布を突き抜けない・腰と脚の表面が布の外へ出ない（本番の人形の全ポーズ）・吹き上げで裏返らない・重ね着・コマ撮り
 * B. 命令：add／set・調整の消し方・スカートは1つだけ・保存と読み込み
 * C. 描き方：5つの表示で絵に出る・動く HTML でも描ける
 * D. 画面：スカートの入れ替え・調整の欄・元に戻す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-drape.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), J = JSON.stringify;
let fails = 0;
const check = (ok, name, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + info}`); if (!ok) fails++; };
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const WEAR = Object.keys(core.FIG_WEAR), SKIRTS = ['miniskirt', 'skirt', 'longskirt'];

console.log('--- A. core ---');
{
  const models = Object.fromEntries(core.FIG3D_BODIES.map(m => [m, fs.readFileSync(path.join(root, 'docs/figure3d/models', `${m}.glb`)).toString('base64')]));
  check(core.fig3dAdoptModels(models).loaded.length === core.FIG3D_BODIES.length, '本番の人形で確かめる（読み込まないと仮人形になり、体の形が違う）');
  const fig = o => core.normalizeFigure(o), L = (items, sway = {}, o = {}) => { const r = fig({ model:'dora', preset:'stand', ...o, sway:{ items, ...sway } }); if (!r.layer) throw new Error(J(r)); return r.layer; };
  const parts = l => core.figureSwayParts(l), pts = l => parts(l).flatMap(q => [...q.part.pos]);
  const range = (a, k) => { let lo = 9, hi = -9; for (let i = k; i < a.length; i += 3){ lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); } return [lo, hi]; };
  const one = L(['skirt'], { fit:{ skirt:{ len:999, flare:100, cloth:'silk' }, coat:{ len:50 } } }).sway;
  check(J(one.fit) === J({ skirt:{ len:core.RANGES.swayLen.max, cloth:'silk' } }), '調整は範囲に収め、標準と同じ値・付けていない物の値は残さない', J(one));
  const base = L(['skirt'], { fit:{ skirt:{ len:130, cloth:'wool' } } });
  check(J(core.normalizeFigure({ sway:{ fit:{ skirt:{ flare:50 } } } }, base).layer.sway.fit) === J({ skirt:{ len:130, cloth:'wool', flare:50 } }), '渡した値だけ変わる');
  check([{ fit:null }, { fit:{ skirt:null } }, { items:['coat'] }].every(sway => !('fit' in core.normalizeFigure({ sway }, base).layer.sway)) && J(base.sway.fit) === J({ skirt:{ len:130, cloth:'wool' } }), 'null か、物を外すと調整も消える。元の層は書き換えない', J(base.sway));
  check([{ items:['skirt', 'miniskirt'] }, ...[{ wing:{} }, { skirt:3 }, { skirt:{ len:'x' } }, { skirt:{ cloth:'paper' } }, { skirt:{ size:1 } }, { tail:{ len:50 } }, 3].map(fit => ({ items:['skirt'], fit }))].every(sway => !fig({ sway }).ok), 'スカート2つ・知らない物・値・項目は断る');

  const a = pts(L(['skirt'], { power:60 })); pts(L(['skirt'], { power:61 }));
  check(a.every(Number.isFinite) && J(a) === J(pts(L(['skirt'], { power:60 }))) && J(a) !== J(pts(L(['skirt'], { power:60, shape:1 }))), '同じ値なら同じ形・波の形の番号で変わる');
  const calm = f => pts(L(['skirt'], { power:0, ...(f ? { fit:{ skirt:f } } : {}) })), low = f => range(calm(f), 1)[0], wide = f => { const [l, h] = range(calm(f), 0); return h - l; };
  const S = { len:[low({ len:60 }), low(), low({ len:150 })], flare:[wide({ flare:0 }), wide(), wide({ flare:250 })] };
  check(S.len[0] > S.len[1] + .1 && S.len[1] > S.len[2] + .1 && S.flare[0] < S.flare[1] - .05 && S.flare[1] < S.flare[2] - .05, '長さと広がりが効く', J(S));
  const back = cloth => -range(pts(L(['skirt'], { power:40, fit:{ skirt:{ cloth } } })), 2)[0];
  check(back('silk') > back('leather') + .1, '絹は革より風に流れる', J([back('silk'), back('leather')]));

  // 脚の芯（股→膝→足首）が布の三角形を横切ったら、突き抜けている
  const pierce = (p, q, P, idx) => {
    let n = 0; const d = [0, 1, 2].map(k => q[k] - p[k]);
    for (let t = 0; t < idx.length; t += 3){
      const [A, B, C] = [0, 1, 2].map(k => { const i = 3 * idx[t + k]; return [P[i], P[i + 1], P[i + 2]]; }), e = sub(B, A), f = sub(C, A), h = crs(d, f), det = dot(e, h); if (Math.abs(det) < 1e-12) continue;
      const s = sub(p, A), u = dot(s, h) / det, g = crs(s, e), v = dot(d, g) / det, w = dot(f, g) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && w >= 0 && w <= 1) n++;
    }
    return n;
  };
  // 腰と脚の表面の点から体の内側へ 6cm 以内に布があれば、その点は布の外へ出ている（後ろから見ると、布に穴が開いて見える）
  const NAMES = Object.keys(core.fig3dFigure('dora').skeleton.rest), IN = /^(hips|(left|right)(Upper|Lower)Leg)$/, CELL = .06;
  const outside = (l, ps) => {
    const fig = core.fig3dFigure(l.model), M = core.poseBoneMatrices(l.pose, fig.skeleton, core.fig3dScales(fig, 0)), G = new Map(), cell = v => Math.floor(v / CELL); let n = 0, low = 9;
    for (const { part:{ pos:P, idx } } of ps) for (let t = 0; t < idx.length; t += 3){
      const [A, B, C] = [0, 1, 2].map(k => [0, 1, 2].map(c => P[3 * idx[t + k] + c])), T = [A, sub(B, A), sub(C, A)], [X, Y, Z] = [0, 1, 2].map(c => { const v = [A[c], B[c], C[c]]; return [cell(Math.min(...v) - .03), cell(Math.max(...v) + .03)]; });
      for (let x = X[0]; x <= X[1]; x++) for (let y = Y[0]; y <= Y[1]; y++) for (let z = Z[0]; z <= Z[1]; z++){ const k = `${x},${y},${z}`; if (G.has(k)) G.get(k).push(T); else G.set(k, [T]); }
    }
    for (const p of fig.parts){
      const o = 16 * NAMES.indexOf(p.bone), at = i => { const [a, b, c] = [p.pos[3 * i], p.pos[3 * i + 1], p.pos[3 * i + 2]]; return [0, 1, 2].map(k => M[o + k] * a + M[o + 4 + k] * b + M[o + 8 + k] * c + M[o + 12 + k]); };
      for (let t = 0; t < p.idx.length; t += 3){
        const [A, B, C] = [0, 1, 2].map(k => at(p.idx[t + k])); if (/^(hips|spine|chest|(left|right)UpperLeg)$/.test(p.bone)) low = Math.min(low, A[1], B[1], C[1]); if (!IN.test(p.bone)) continue;
        const c = crs(sub(B, A), sub(C, A)), L = Math.hypot(...c); if (L < 1e-10) continue;
        const d = c.map(v => -v / L), q = A.map((v, i) => (v + B[i] + C[i]) / 3);
        if ((G.get(q.map(cell).join()) || []).some(([a, e, f]) => {
          const h = crs(d, f), det = dot(e, h); if (Math.abs(det) < 1e-12) return false;
          const s = sub(q, a), u = dot(s, h) / det, g = crs(s, e), v = dot(d, g) / det, w = dot(f, g) / det; return u >= 0 && v >= 0 && u + v <= 1 && w > .002 && w < .06;
        })) n++;
      }
    }
    return [n, low];
  };
  const poke = [], out = []; let worst = 0, broken = 0, floor = 9;
  for (const model of core.FIG3D_BODIES) for (const { id:preset } of core.FIG_POSES) for (const k of SKIRTS){
    const l = L([k], { power:0 }, { model, preset }), t = performance.now(), ps = parts(l), ms = performance.now() - t; worst = Math.max(worst, ms);
    const sk = core.fig3dFigure(model).skeleton, j = core.poseJoints(l.pose, sk).joints;
    const [n, low] = outside(l, ps); if (n > 20) out.push(`${model}/${preset}/${k}:${n}`);
    for (const q of ps){ if (![...q.part.pos].every(Number.isFinite)) broken++; floor = Math.min(floor, range(q.part.pos, 1)[0] - Math.min(0, low)); }
    for (const s of ['left', 'right']) if (ps.some(q => pierce(j[s + 'UpperLeg'], j[s + 'LowerLeg'], q.part.pos, q.part.idx) || pierce(j[s + 'LowerLeg'], j[s + 'Foot'], q.part.pos, q.part.idx))) poke.push(`${model}/${preset}/${k}/${s}`);
  }
  check(!broken && floor > -.02, '値が壊れず、床（体が床より下に出るポーズでは体）の下へ抜けない', J([broken, floor]));
  check(!out.length, 'どのポーズでも、腰と脚の表面が布の外へ出ない', `${out.length} 件 ${out.join(' ')}`);
  check(!poke.length, 'どのポーズでも、脚がスカートを突き抜けない', `${poke.length} 件 ${poke.join(' ')}`);
  console.log(`   いちばん重い1着：${Math.round(worst)}ms（この計算機）`);

  const chest = core.fig3dFigure('dora').skeleton.rest.chest[1], up = SKIRTS.map(k => { const p = pts(L([k], { power:100, rise:90 })); return [range(p, 1)[1], range(p, 0)[1] - range(p, 0)[0]]; });
  check(up.every(([top, w]) => top < chest - .1 && w > .5), '真上への強い風でも裏返らず、傘の形に開く', J(up));
  const sash = l => parts(l).filter(q => q.prop === 'sash' && q.part.name !== 'loop'), gap = l => { const r = range(sash(l).flatMap(q => [...q.part.pos]), 2); return r[0]; };
  check(gap(L(['skirt', 'sash'], { power:0 })) < gap(L(['sash'], { power:0 })) - .02, '帯は、スカートの外側に垂れる', J([gap(L(['skirt', 'sash'], { power:0 })), gap(L(['sash'], { power:0 }))]));
  check(J(parts(L(['headband', 'sash'], {}, { missing:['head'] })).map(q => q.prop)) === J(['sash', 'sash', 'sash']), '頭を外すと、はちまきも消える');
  const M = core.normalizeFigure({ sway:{ items:['skirt'] }, motion:{ keys:[{ preset:'stand' }, { preset:'stand' }], step:500 } }).layer, at = ms => pts(core.figureAt(M, ms));
  check(J(at(0)) === J(at(1000)) && J(at(0)) !== J(at(500)), 'コマ撮りは1周で形が戻り、途中は動く');
}

const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
const page = await browser.newPage(); const errors = collectPageErrors(page);
await page.goto(pathToFileURL(path.join(root, 'studio.html')).href); await page.evaluate(() => window.KOMA_READY);
const api = (n, a) => page.evaluate(([n, a]) => KomaAPI.call(n, a), [n, a]), sway = id => page.evaluate(id => state.panels.flatMap(p => p.layers).find(l => l.id === id).sway, id);

console.log('--- B. 命令 ---');
const pid = await page.evaluate(() => state.panels[0].id);
const A = await api('figure', { action:'add', panelId:pid, preset:'sit', model:'dora', sway:{ items:['skirt', 'scarf'], power:20, fit:{ skirt:{ len:130, cloth:'silk' } } } }), id = A.layerId;
check(A.ok && J((await sway(id)).fit) === J({ skirt:{ len:130, cloth:'silk' } }), 'add で付けて、調整もできる', J(A));
const two = await api('figure', { action:'set', layerId:id, sway:{ items:['skirt', 'longskirt'] } }), bad = await api('figure', { action:'set', layerId:id, sway:{ fit:{ skirt:{ cloth:'paper' } } } });
check(!two.ok && /1つ/.test(two.error.message) && !bad.ok && /silk/.test(bad.error.hint) && (await sway(id)).items.length === 2, '断るときは、使い方を添えて何も変えない', J([two, bad]));
const before = await sway(id), saved = await page.evaluate(() => snapshot()), r = await api('project', { action:'load', data:saved });
check(r.ok && J(await sway(id)) === J(before), '保存して開いても同じ', J([r.ok, await sway(id)]));

console.log('--- C. 描き方 ---');
const pic = await page.evaluate(wear => {
  const col = { ink:'#111111', paper:'#ffffff', accent:'#ee3355' }, box = { x:0, y:0, w:400, h:400 }, out = {};
  const shot = (mode, items) => { const c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d', { willReadFrequently:true }); drawFigure(x, normalizeFigure({ model:'dora', preset:'stand', mode, pose:{ camera:{ yaw:60 } }, ...(items ? { sway:{ items } } : {}) }).layer, box, col); return x.getImageData(0, 0, 400, 400).data; };
  const diff = (a, b) => { let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 60) n++; return n; };
  for (const [m] of FIG_MODES){ const base = shot(m); out[m] = wear.map(k => diff(base, shot(m, [k]))); }
  return out;
}, WEAR);
check(Object.keys(pic).length === 5 && Object.values(pic).every(v => v.every(n => n > 60)), '5つの表示のどれでも、7つの物が体の外に描かれる', J(pic));
await api('figure', { action:'set', layerId:id, motion:{ keys:[{ preset:'stand' }, { preset:'walk' }], step:400, smooth:false } });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-drape-')), file = path.join(tmp, 'moving.html');
fs.writeFileSync(file, await page.evaluate(() => movingHtmlText([movingPageData()])));
const mv = await browser.newPage(), mvErr = collectPageErrors(mv); await mv.goto(pathToFileURL(file).href);
const mov = await mv.evaluate(async () => {   // 描くのは実際の時計なので、絵が2通り出るまで少しずつ待って描く
  const c = document.querySelector('canvas'), seen = new Set(), end = performance.now() + 15000;
  while (seen.size < 2 && performance.now() < end){ KOMA_MOVING.draw(); seen.add(c.toDataURL()); await new Promise(r => setTimeout(r, 90)); }
  return [seen.size > 1, typeof swayDrape]; }).catch(e => [String(e)]);
check(mov[0] === true && mov[1] === 'function' && !mvErr.length, '動く HTML を開くと、布の入った人形が動く', J([mov, mvErr]));
await mv.close(); fs.rmSync(tmp, { recursive:true });

console.log('--- D. 画面 ---');
await api('figure', { action:'set', layerId:id, sway:null, motion:null });
await page.evaluate(id => { state.sel = { kind:'panel', i:0 }; state.selLayer = id; syncInspector({ keepLayerSelection:true }); render(); }, id);
const click = s => page.evaluate(s => document.querySelector(s).click(), s), until = (f, a) => page.waitForFunction(f, a);
const items = want => until(([id, want]) => JSON.stringify(state.panels.flatMap(p => p.layers).find(l => l.id === id).sway?.items) === want, [id, J(want)]);
const ui = () => page.evaluate(() => ({ box:document.querySelector('#fig-fit-box').hidden, shown:[...document.querySelectorAll('#fig-fit [data-fig-fit]')].filter(b => !b.hidden).map(b => b.dataset.figFit + (b.classList.contains('on') ? '*' : '')), cloth:[...document.querySelectorAll('#fig-fit-cloth .on')].map(b => b.dataset.figCloth), len:document.querySelector('#fig-fit-len-v').textContent }));
await click('#fig-sway [data-fig-sway="cape"]'); await items(['cape']);
check((await ui()).box, 'マントだけなら、布の調整は出さない');
await click('#fig-sway [data-fig-sway="miniskirt"]'); await items(['cape', 'miniskirt']); await click('#fig-sway [data-fig-sway="longskirt"]'); await items(['cape', 'longskirt']);
check(!(await ui()).box && J((await ui()).shown) === J(['longskirt*']), '別のスカートを押すと入れ替わり、布の調整が出る', J(await ui()));
await click('#fig-sway [data-fig-sway="scarf"]'); await items(['cape', 'longskirt', 'scarf']); await click('#fig-fit [data-fig-fit="longskirt"]');
await page.evaluate(() => { const e = document.getElementById('fig-fit-len'); e.value = '70'; e.dispatchEvent(new Event('input', { bubbles:true })); e.dispatchEvent(new Event('change', { bubbles:true })); });
await click('#fig-fit-cloth [data-fig-cloth="silk"]'); await until(id => state.panels.flatMap(p => p.layers).find(l => l.id === id).sway.fit?.longskirt?.cloth === 'silk', id);
check(J((await sway(id)).fit) === J({ longskirt:{ len:70, cloth:'silk' } }) && J(await ui()) === J({ box:false, shown:['longskirt*', 'scarf'], cloth:['silk'], len:'70%' }), '選んだ物だけ、長さと布の種類が変わる', J([await sway(id), await ui()]));
await click('#btn-undo'); await until(id => !state.panels.flatMap(p => p.layers).find(l => l.id === id).sway.fit?.longskirt?.cloth, id);
check((await sway(id)).items.length === 3, '元に戻すと、布の種類も戻る', J(await sway(id)));
check(!errors.length, '画面のエラーが無い', J(errors));
await browser.close();
console.log(fails ? `\nFAIL ${fails} 件` : '\nすべて PASS'); process.exit(fails ? 1 : 0);
