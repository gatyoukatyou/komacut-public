/** 人形2体の組（からんだ腕や体の前後）と、Booca All Sports から選んだポーズの一覧（booca-poses.js・CC BY 4.0）の試験。
 * A. core：一覧の全件が読める・出典・組にする／外すの計算
 * B. 命令：poses（library:booca）・boocaPose・pairWith（undo・断る場合）
 * C. 描き方：層の順を入れ替えても同じ絵・全部の表示で描ける・相手から離れた腕や剣の先が切れない
 * D. 画面：さがす・置く・一緒に動く・1体だけ動かす・手前と奥・外す・編集・英語
 * E. 保存と読み直し・動くコマの HTML・koma serve・CLI・MCP
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/booca-pairs.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
import { createServer } from '../src/server.mjs';
import { BOOCA_LIBRARY_FORMAT, boocaLibraryPoses, normalizeFigure, figureFromPose, figurePairJoin, figurePairLeave, figurePairReady, figurePartner, figureBounds, poseJoints, fig3dSkeleton } from '../../src/core.mjs';
import '../../booca-poses.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-booca-'));
const lib = globalThis.KOMACUT_BOOCA_POSES, J = JSON.stringify, CHOKE = 'bj_rnc@1.93';
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const all = lib.poses.map(boocaLibraryPoses), sk = fig3dSkeleton(), two = lib.poses.filter(r => r[6].length === 2);
  check(lib.format === BOOCA_LIBRARY_FORMAT && lib.license === 'CC BY 4.0' && /booca\.org, CC BY 4\.0/.test(lib.credit) && lib.changes && /^[0-9a-f]{40}$/.test(lib.commit), '一覧に、出典の文・ライセンス・変えた点・もとのコミットがある');
  check(all.length === 233 && two.length === 102 && all.every(Boolean) && new Set(lib.poses.map(r => r[0])).size === 233 && new Set(lib.poses.map(r => r[1])).size === 233 && lib.poses.every(r => r[1] && r[2] && !/[ぁ-んァ-ヶ一-龠]/.test(r[2])), '全233件（2人は102件）が読め、id と名前が重ならず、英語名がある');
  const low = all.map(ps => Math.min(...ps.flatMap(p => Object.values(poseJoints(p, sk).tips).map(v => v[1]))));
  check(low.every(v => v > -.01) && all.every(ps => ps.every(p => normalizeFigure({ pose: p }).warnings.length === 0)), 'どのポーズも床の下に出ず、Pose JSON として直しなしで通る', Math.min(...low));
  check(two.every((r, i) => r[3].startsWith('pair-')) && lib.poses.filter(r => r[6].length === 1).every(r => !r[3].startsWith('pair-')), '2人のポーズは、二人の分類に入っている');
  check(boocaLibraryPoses([...lib.poses[0].slice(0, 6), ['AAAA']]) === null && boocaLibraryPoses([]) === null, '壊れた1件は null');
  const box = { x: 0, y: 0, w: 900, h: 420 }, A = { ...figureFromPose('walk'), id: 'a', x: -90, y: 5 }, B = { ...figureFromPose('point', { model: 'dora', facing: 'left' }), id: 'b', x: 120, y: 5 };
  A.pose.camera.yaw = 40; B.pose.camera.yaw = 10;
  const { a, b } = figurePairJoin(A, B, box, 'g1'), near = (P, Q, d) => { const p = figureBounds(P, box), q = figureBounds(Q, box); return ['x', 'y', 'w', 'h'].every(k => Math.abs(p[k] - q[k]) < d); };
  check(figurePairReady(a, b) && figurePartner([a, b], a) === b && near(A, a, 1.5) && near(B, b, 25), '組にしても、2体の見えている位置と形はほぼ同じ', J([figureBounds(A, box), figureBounds(a, box), figureBounds(B, box), figureBounds(b, box)]));
  const back = figurePairLeave(b, box);
  check(!back.pair && near(b, back, 12) && Math.abs(back.pose.root.position[0]) + Math.abs(back.pose.root.position[2]) === 0, '組を外しても、見えている位置はほぼ同じ', J([figureBounds(b, box), figureBounds(back, box)]));
  check(figurePartner([a, b, { ...b, id: 'c' }], a) === null && figurePartner([a], a) === null, '同じ印が3体や1体のときは、組とみなさない');
  check(!normalizeFigure({ pair: '<x>' }).ok && normalizeFigure({ pair: 'g1' }).layer.pair === 'g1' && !('pair' in normalizeFigure({ pair: null }, a).layer), 'pair の印の形を確かめる');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const open = async url => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' })).newPage(), errs = collectPageErrors(page), ext = [];
  await page.route(/^https?:/, r => { const u = new URL(r.request().url()); if (u.hostname === '127.0.0.1') return r.continue(); ext.push(u.href); return r.abort(); });
  await page.goto(url); await page.evaluate(() => window.KOMA_READY);
  return { page, errs, ext, api: (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]) };
};
let srv;
try {
  const { page, errs, ext, api } = await open(pathToFileURL(path.join(root, 'studio.html')).href);
  const depth = () => page.evaluate(() => undoStack.length), layer = id => page.evaluate(x => state.panels.flatMap(p => p.layers || []).find(l => l.id === x), id), figs = i => page.evaluate(i => (state.panels[i].layers || []).filter(l => l.kind === 'figure').map(l => l.id), i);
  const P = (await api('state')).panels.map(p => p.id), same = async (a, b) => { const [A, B] = [await layer(a), await layer(b)]; return figurePairReady(A, B); };

  console.log('--- B. 命令 ---');
  const s = await api('figure', { action: 'poses', library: 'booca', query: '首 絞' });
  check(s.ok && s.total === 1 && s.poses[0].id === CHOKE && s.poses[0].people === 2 && s.license === 'CC BY 4.0' && /booca\.org/.test(s.credit), 'poses：Booca の一覧をさがすと、人数と出典が返る', J(s));
  const a = await api('figure', { action: 'add', panelId: P[0], boocaPose: CHOKE, mode: 'toon' });
  check(a.ok && a.partnerLayerId && (await figs(0)).length === 2 && await depth() === 1 && await same(a.layerId, a.partnerLayerId) && (await layer(a.layerId)).model !== (await layer(a.partnerLayerId)).model && (await layer(a.partnerLayerId)).mode === 'toon', 'add：2体が組で置かれる（undo 1段・人形は別・表示は同じ）', J(a));
  await api('figure', { action: 'set', layerId: a.partnerLayerId, x: 40, scale: 80, facing: 'left', opacity: 70, pose: { camera: { yaw: 10 } } });
  const L = await layer(a.layerId);
  check(L.x === 40 && L.scale === 80 && L.facing === 'left' && L.opacity === 70 && L.pose.camera.yaw === 10 && await same(a.layerId, a.partnerLayerId), 'set：置き場所・大きさ・向き・カメラは2体そろって変わる', J(L));
  const root0 = (await layer(a.layerId)).pose.root.position; await api('figure', { action: 'set', layerId: a.layerId, preset: 'walk' }); const L2 = await layer(a.layerId);
  check(L2.pose.root.position[0] === root0[0] && L2.pose.root.position[2] === root0[2] && (await figs(0)).length === 2, 'set：棚のポーズを当てても、立っている場所は保つ', J([root0, L2.pose.root]));
  const d0 = await depth(), again = await api('figure', { action: 'set', layerId: a.layerId, x: 40 });
  check(again.unchanged === true && await depth() === d0, '同じ値なら、履歴を積まない');
  await api('figure', { action: 'set', layerId: a.layerId, boocaPose: 'su_yorikiri@1.00' });
  check((await figs(0)).length === 2 && await same(a.layerId, a.partnerLayerId), 'set：組に2人のポーズを当てると、2体とも変わる（増えない）');
  const tall = lib.poses.find(r => r[1] === '肩の上に立つ')[0], inside = (i, ids) => page.evaluate(([i, ids]) => { const box = bbox(panelShape(i)); return ids.every(id => { const b = figureBounds(state.panels[i].layers.find(l => l.id === id), box); return b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h; }); }, [i, ids]);
  const t1 = await api('figure', { action: 'add', panelId: P[3], boocaPose: tall }), t2 = await api('figure', { action: 'add', panelId: P[3], preset: 'stand' }), t3 = await api('figure', { action: 'set', layerId: t2.layerId, boocaPose: tall });
  check(t1.scale < 100 && await inside(3, [t1.layerId, t1.partnerLayerId]) && await inside(3, [t2.layerId, t3.partnerLayerId]), '背の高い組は、2人がコマに収まる大きさで置く（add・set）', J([t1, t3]));
  const r1 = await api('figure', { action: 'delete', layerId: a.layerId });
  check(r1.ok && !(await layer(a.partnerLayerId)).pair && (await layer(a.partnerLayerId)).pose.root.position[0] === 0, 'delete：残った1体は、ふつうの人形に戻る', J(await layer(a.partnerLayerId)));
  const x = await api('figure', { action: 'add', panelId: P[1], preset: 'stand', x: -60 }), y = await api('figure', { action: 'add', panelId: P[1], preset: 'stand', x: 60, model: 'dora' }), z = await api('figure', { action: 'add', panelId: P[1], preset: 'stand' }), d1 = await depth();
  const pr = await api('figure', { action: 'set', layerId: x.layerId, pairWith: y.layerId });
  check(pr.ok && pr.partnerLayerId === y.layerId && await depth() === d1 + 1 && await same(x.layerId, y.layerId), 'pairWith：今ある2体を組にする（undo 1段）', J(pr));
  const d2 = await depth(), no = {}, set = v => api('figure', { action: 'set', layerId: x.layerId, ...v });
  for (const [k, v] of Object.entries({ third: { pairWith: z.layerId }, gone: { pairWith: 'l999' }, other: { pairWith: a.partnerLayerId }, self: { pairWith: x.layerId }, raw: { pair: 'g1' }, type: { pairWith: 3 }, both: { boocaPose: CHOKE, karadaPose: 'lib/1' }, pose: { boocaPose: 'x' }, ik: { boocaPose: CHOKE, ik: { hips: [0, 1, 0] } } })) no[k] = (await set(v)).error?.code;
  no.lib = (await api('figure', { action: 'poses', library: 'x' })).ok; no.cat = (await api('figure', { action: 'poses', library: 'booca', category: 'yoga' })).error?.code;
  check(J(no) === J({ third: 'BAD_FIGURE', gone: 'LAYER_NOT_FOUND', other: 'LAYER_NOT_FOUND', self: 'LAYER_NOT_FOUND', raw: 'BAD_FIGURE', type: 'BAD_FIGURE', both: 'BAD_FIGURE', pose: 'POSE_NOT_FOUND', ik: 'BAD_FIGURE', lib: false, cat: 'BAD_ARG' }) && await depth() === d2, '3体目・別のコマ・自分自身・形の違う引数は断り、何も変えない', J(no));
  await set({ pairWith: null });
  check(!(await layer(x.layerId)).pair && !(await layer(y.layerId)).pair, 'pairWith:null で、2体とも組から外れる');

  console.log('--- C. 描き方 ---');
  // 組の2体を、層の順を変えて描いた差（色の違う画素の割合）と、別々に重ねたときの差
  const diff = await page.evaluate(async ([id, modes]) => {
    const out = {}, box = { x: 0, y: 0, w: 900, h: 600 }, row = globalThis.KOMACUT_BOOCA_POSES.poses.find(r => r[0] === id), ps = boocaLibraryPoses(row);
    const mk = (i, mode, pair) => normalizeFigure({ model: FIG3D_BODIES[i], mode, y: 120, pose: { ...ps[i], camera: { yaw: row[4] } }, ...(pair ? { pair: 'g' } : {}) }).layer;
    const draw = f => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const x = c.getContext('2d'); f(x); return x.getImageData(0, 0, 900, 600).data; };
    const col = { ink: '#111111', paper: '#ffffff', accent: '#e35' }, cmp = (p, q) => { let n = 0, on = 0; for (let i = 0; i < p.length; i += 4) { if (p[i + 3] > 8) on++; if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 3] - q[i + 3]) > 90) n++; } return n / on; };
    for (const m of modes) {
      const [A, B] = [mk(0, m, true), mk(1, m, true)], one = draw(x => drawFigurePair(x, A, B, box, col)), two = draw(x => drawFigurePair(x, B, A, box, col));
      const s1 = draw(x => { drawFigure(x, A, box, col); drawFigure(x, B, box, col); }), s2 = draw(x => { drawFigure(x, B, box, col); drawFigure(x, A, box, col); });
      out[m] = [cmp(one, two), cmp(s1, s2), cmp(one, s1), cmp(one, s2)].map(v => +v.toFixed(4));
    }
    return out;
  }, ['su_yorikiri@1.00', ['line', 'toon', 'pencil', 'shaded', 'silhouette']]);
  check(['line', 'toon', 'pencil', 'shaded'].every(m => diff[m][0] < .004 && diff[m][1] > .008 && diff[m][2] > .008 && diff[m][3] > .008), '組は層の順を入れ替えても同じ絵。別々に重ねた2通りのどちらとも違う（腕は手前・胴は奥）', J(diff));
  check(diff.silhouette[0] < .004, 'シルエットでも描ける', J(diff.silhouette));
  const reach = await page.evaluate(() => {
    const box = { x: 0, y: 0, w: 1400, h: 500 }, c = document.createElement('canvas'); c.width = 1400; c.height = 500; const x = c.getContext('2d'), L = normalizeFigure({ preset: 'shock', mode: 'toon', props: ['sword'], y: 40 }).layer;
    const span = m => { x.clearRect(0, 0, 1400, 500); drawFigure(x, { ...L, mode: m }, box, { ink: '#111111', paper: '#ffffff', accent: '#e35' }); const d = x.getImageData(0, 0, 1400, 500).data; let a = 1400, b = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 100) { const q = (i >> 2) % 1400; a = Math.min(a, q); b = Math.max(b, q); } return [a, b]; };
    return [span('line'), span('toon'), span('shaded')];
  });
  check(reach.every(r => Math.abs(r[0] - reach[0][0]) < 8 && Math.abs(r[1] - reach[0][1]) < 8), 'トゥーンと陰影でも、振り上げた剣の先まで線画と同じ範囲に描ける', J(reach));
  const ms = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'), p = state.panels[1], f = p.layers.filter(l => l.kind === 'figure').slice(0, 2).map((l, i) => ({ ...l, mode: 'toon', pair: 'g', x: 0, y: 0, scale: 100, facing: 'right', pose: { ...l.pose, root: { position: [i * .2, 0, 0] } } })), col = { ink: '#111', paper: '#fff', accent: '#e35' }, box = { x: 0, y: 0, w: 1000, h: 900 }; drawFigurePair(x, f[0], f[1], box, col); x.getImageData(0, 0, 1, 1); const t = performance.now(); for (let i = 0; i < 5; i++) { drawFigurePair(x, f[0], f[1], box, col); x.getImageData(0, 0, 1, 1); } return (performance.now() - t) / 5; });
  console.log(`   組を1回描く時間：${ms.toFixed(0)}ms（高さ900pxのコマ・この計算機）`);

  console.log('--- D. 画面 ---');
  const f0 = await api('figure', { action: 'add', panelId: P[2], preset: 'stand' });
  const pick = id => page.evaluate(id => { state.sel = { kind: 'panel', i: 2 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, id);
  await pick(f0.layerId);
  check(await page.locator('#fig-pair-box').isHidden(), '人形が1体のコマでは、組のボタンを出さない');
  await page.click('#fig-booca-open');
  check(await page.waitForFunction(() => /^233件 · Booca All Sports \(Booca \/ CC BY 4\.0\)/.test($('fig-karada-n').textContent), null, { timeout: 8000 }).then(() => true, () => false) && await page.locator('#fig-karada-n a').count() === 2 && /booca\.org, CC BY 4\.0/.test(await page.evaluate(() => $('fig-karada-n').textContent)), '「Booca からさがす」で、件数・出典・ライセンスへのリンクが見える', await page.evaluate(() => $('fig-karada-n').textContent));
  await page.fill('#fig-karada-q', '首'); await page.selectOption('#fig-karada-cat', 'pair-grapple'); await page.locator(`[data-karada="${CHOKE}"]`).waitFor();
  check(await page.waitForFunction(id => { const c = document.querySelector(`[data-karada="${id}"] canvas`), d = c && c.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d && d.some((v, i) => i % 4 === 3 && v); }, CHOKE, { timeout: 5000 }).then(() => true, () => false), '2人の見本の絵が描かれる');
  await page.click(`[data-karada="${CHOKE}"]`); await page.waitForFunction(() => state.panels[2].layers.filter(l => l.kind === 'figure').length === 2); await nextFrames(page);
  const mate = (await figs(2)).find(i => i !== f0.layerId);
  check(await same(f0.layerId, mate) && (await page.textContent('#fig-pair')) === '組を外す' && await page.locator('#fig-solo').isVisible(), '見本を押すと、相手の人形が足されて組になる');
  const at = () => page.evaluate(([i, id]) => { const L = state.panels[i].layers.find(l => l.id === id), b = figureBounds(L, bbox(panelShape(i))), c = $('stage').getBoundingClientRect(), k = c.width / 1080, V = figurePlacement(L, bbox(panelShape(i))), q = poseProjector(L.pose.camera)(poseJoints(L.pose, fig3dFigure(L.model).skeleton).joints.hips); return [c.left + (V.ox + q.x * V.k) * k, c.top + (V.oy + q.y * V.k) * k]; }, [2, f0.layerId]);
  const drag = async (dx, dy) => { const [u, v] = await at(); await page.mouse.move(u, v); await page.mouse.down(); await page.mouse.move(u + dx / 2, v + dy / 2); await page.mouse.move(u + dx, v + dy); await page.mouse.up(); await nextFrames(page); return page.evaluate(() => state.selLayer); };
  const x0 = (await layer(f0.layerId)).x, sel = await drag(40, 0);
  check((await layer(f0.layerId)).x > x0 + 20 && await same(f0.layerId, mate), 'ドラッグすると、2体が一緒に動く', J([x0, sel, await layer(f0.layerId)]));
  await pick(f0.layerId); await page.click('#fig-solo'); const before = [await layer(f0.layerId), await layer(mate)]; const who = await drag(30, 0), after = [await layer(f0.layerId), await layer(mate)], moved = who === f0.layerId ? 0 : 1;
  check(after[0].x === before[0].x && J(after[moved].pose.root) !== J(before[moved].pose.root) && J(after[1 - moved].pose.root) === J(before[1 - moved].pose.root), '「この1体だけ動かす」では、つかんだ1体の立つ場所だけが変わる', J([before.map(l => l.pose.root), after.map(l => l.pose.root)]));
  await pick(f0.layerId); const z0 = (await layer(f0.layerId)).pose.root.position; await page.click('#fig-far'); await page.waitForFunction(([id, r]) => JSON.stringify(state.panels[2].layers.find(l => l.id === id).pose.root.position) !== r, [f0.layerId, J(z0)]);
  const z1 = (await layer(f0.layerId)).pose.root.position; check(Math.abs(Math.hypot(z1[0] - z0[0], z1[2] - z0[2]) - .1) < 1e-3 && z1[1] === z0[1], '「奥へ」で、10cm 奥へ動く', J([z0, z1]));
  const root2 = J((await layer(mate)).pose); await page.click('#fig-pose-edit'); await nextFrames(page); await page.locator('#fe-shelf [data-pose="walk"], #fe-shelf button').first().click(); await nextFrames(page);
  await page.evaluate(() => figeditDone()); await nextFrames(page);
  check(J((await layer(f0.layerId)).pose.root.position.filter((_, i) => i !== 1)) === J([z1[0], z1[2]]) && J((await layer(mate)).pose) === root2 && await same(f0.layerId, mate), '「ポーズを編集」で棚のポーズに変えても、立つ場所と相手はそのまま', J((await layer(f0.layerId)).pose.root));
  await page.click('#fig-pair'); await page.waitForFunction(id => !state.panels[2].layers.find(l => l.id === id).pair, f0.layerId);
  check((await page.textContent('#fig-pair')) === 'もう1体と組にする' && await page.locator('#fig-solo').isHidden(), '「組を外す」で、ふつうの2体に戻る');
  await page.click('#fig-pair'); await page.waitForFunction(id => state.panels[2].layers.find(l => l.id === id).pair, f0.layerId);
  await page.evaluate(() => I18N.set ? I18N.set('en') : setLang('en')); await nextFrames(page); await page.waitForTimeout(200);
  const en = await page.evaluate(() => ['fig-booca-open', 'fig-pair', 'fig-solo', 'fig-near', 'fig-far', 'fig-karada-cat', 'fig-karada-n'].map(i => $(i).textContent + $(i).title).join('|'));
  check(!/[ぁ-んァ-ヶ一-龠]/.test(en), '英語の画面では、足した文字も英語', en);

  console.log('--- E. 保存・書き出し・ほかの入口 ---');
  const png = async () => (await api('export', { what: 'png', inline: true })).dataUrl, p0 = await png(), doc = await page.evaluate(() => snapshot());
  const html = await page.evaluate(() => { const pg = movingPageData(); return { n: pg.items.filter(i => i.k === 'fig' && i.M).length, text: movingHtmlText([pg]) }; });
  check(html.n === 3 && /function drawFigurePair\(/.test(html.text), '動くコマの HTML に、組は1組が1つの絵として入る', html.n);
  const f = path.join(TMP, 'moving.html'); fs.writeFileSync(f, html.text); const mv = await open(pathToFileURL(f).href).catch(e => ({ errs: [String(e)] })); await mv.page?.waitForTimeout(500);
  check(mv.errs.length === 0, '動くコマの HTML が、エラーなしで動く', J(mv.errs));
  const re = await open(pathToFileURL(path.join(root, 'studio.html')).href), back = await re.page.evaluate(async d => { const r = await KomaAPI.call('project', { action: 'load', data: d }); return r.ok ? state.panels[2].layers.filter(l => l.pair).length : JSON.stringify(r); }, doc).catch(e => String(e));
  check(back === 2, '保存した作品を開き直しても、組のまま', back);
  check((await re.api('export', { what: 'png', inline: true })).dataUrl === p0, '開き直した絵は、保存前と同じ');
  check(!ext.length, 'よそのサイトへ通信しない', J(ext)); check(errs.length === 0 && re.errs.length === 0, '画面の例外と警告が0件', J([errs, re.errs]));
  srv = createServer({ studio: path.join(root, 'studio.html') }); const http = srv.server || srv;
  await new Promise(r => http.listen(0, '127.0.0.1', r));
  const served = await open(`http://127.0.0.1:${http.address().port}/`), sr = await served.api('figure', { action: 'poses', library: 'booca', category: 'pair-throw' });
  check(sr.ok && sr.total === 20, 'koma serve の画面でもさがせる', J(sr));
} finally { await browser.close(); (srv?.server || srv)?.closeAllConnections?.(); (srv?.server || srv)?.close?.(); }
{
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-cli.json') };
  const cli = args => { try { return JSON.parse(execFileSync('node', [path.join(root, 'tools', 'src', 'cli.mjs'), 'call', 'figure', '--json', J(args)], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return JSON.parse(String(e.stdout) || '{}'); } };
  const c = cli({ action: 'add', panelId: 'p1', boocaPose: CHOKE });
  check(c.ok && c.partnerLayerId, 'CLI：boocaPose で2体を置く', J(c));
  const env2 = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
  for (const k of Object.keys(env2)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env2[k];
  const client = new Client({ name: 'booca', version: '1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env: env2 }));
  try {
    const call = async args => JSON.parse((await client.callTool({ name: 'figure', arguments: args })).content.find(x => x.type === 'text').text);
    const s = await call({ action: 'poses', library: 'booca', query: 'choking' }), a = await call({ action: 'add', panelId: 'p1', boocaPose: s.poses?.[0]?.id }), u = await call({ action: 'set', layerId: a.layerId, pairWith: null }), v = await call({ action: 'set', layerId: a.layerId, pairWith: a.partnerLayerId });
    check(s.ok && a.partnerLayerId && u.ok && !u.partnerLayerId && v.partnerLayerId === a.partnerLayerId, 'MCP：さがす → 2体を置く → 組を外す → また組にする', J({ s, a, u, v }));
  } finally { await client.close(); }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
