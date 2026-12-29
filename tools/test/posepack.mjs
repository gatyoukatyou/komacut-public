/** ポーズパック（docs/workflow/design.md §3 ②・W2）の試験。
 * A. core：形の検査（大きさ・形式・出典の URL・上限）・通らないポーズを飛ばす・冪等・クレジットの文の案
 * B. 命令（figure の packs と packPose）：一覧・読む・外す・上限・ライセンスの無いパック・undo 1段・断る場合は履歴を積まない・
 *    当てたポーズの骨が見本と同じ・カメラは保つ・クレジットの文の案を返す
 * C. 作品への保存：保存と読み込み・古い作品・壊れたパックは捨てて開く・spec の往復
 * D. 画面：人形のパレットの棚（読む・選ぶ・当てる・出典とライセンスの見出し・クレジットの文の案・ライセンスの無いパック・外す）・
 *    ポーズ編集の棚・英語の画面
 * E. CLI と MCP：パックのファイル（packPath）を読む・断る場合・applySpec の引数の形で落ちない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/posepack.mjs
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
import { normalizePosePack, posePackCredit, POSE_PACK_LIMITS, FIG3D_BONES, FIG_POSES } from '../../src/core.mjs';
import { isMutating } from '../src/driver.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const SAMPLE = path.join(root, 'docs', 'workflow', 'recipes', 'sample-pose-pack.json');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-posepack-'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = JSON.stringify;
const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
const Q = (deg, axis) => { const a = deg * Math.PI / 360, s = Math.sin(a); return axis.map(v => +(v * s).toFixed(6)).concat(+Math.cos(a).toFixed(6)); };
// 見本の形を元に、いろいろなパックを作る
const packOf = (over = {}, poses) => ({ format: 'komacut-pose-pack', version: 1, title: 'テストのパック', license: 'CC0-1.0', ...over,
  poses: poses || [{ id: 'p1', name: 'ポーズ1', pose: { bones: { head: Q(30, [0, 1, 0]) } } }] });
const many = (n, pre = 'm') => Array.from({ length: n }, (_, i) => ({ id: `${pre}${i}`, name: `ポーズ${i}`, pose: { bones: { head: Q(i % 60, [0, 1, 0]) } } }));

console.log('--- A. core ---');
{
  const r = normalizePosePack(sample);
  check(r.ok && r.pack.poses.length === 6 && r.skipped.length === 0, '見本のパック（docs/workflow/recipes/sample-pose-pack.json）は6ポーズとも通る', J(r).slice(0, 300));
  check(J(normalizePosePack(r.pack).pack) === J(r.pack), '整えた結果をもう一度通すと同じ（冪等）');
  check(J(normalizePosePack(fs.readFileSync(SAMPLE, 'utf8')).pack) === J(r.pack), 'JSON の文字でも同じに読む');
  check(r.pack.poses.every(q => !q.pose.camera && !q.pose.meta), 'カメラ・meta は持たない（人形の層のカメラを使う）');
  const bad = {
    json: normalizePosePack('{not json'), format: normalizePosePack({ ...sample, format: 'komacut-pose' }), version: normalizePosePack({ ...sample, version: 0 }),
    title: normalizePosePack({ ...sample, title: ' ' }), src: normalizePosePack({ ...sample, source: 'javascript:alert(1)' }), src2: normalizePosePack({ ...sample, source: 'file:///etc/passwd' }),
    author: normalizePosePack({ ...sample, author: 'あ'.repeat(201) }), empty: normalizePosePack({ ...sample, poses: [] }), arr: normalizePosePack([sample]),
  };
  check(Object.values(bad).every(x => x.ok === false && x.code === 'BAD_POSE_PACK'), '形の違うパックは BAD_POSE_PACK（JSON でない・format・version・title・source が http(s) でない・長すぎる・poses が空）', J(Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, v.code || v.ok]))));
  check(normalizePosePack({ ...sample, source: 'https://example.com/poses' }).pack?.source === 'https://example.com/poses', 'source は http(s) の URL なら持つ');
  const big = packOf({}, many(10)); big.note = 'x'.repeat(POSE_PACK_LIMITS.bytes);
  const tb = normalizePosePack(big), tbs = normalizePosePack(J(big));
  check(tb.code === 'POSE_PACK_TOO_LARGE' && tbs.code === 'POSE_PACK_TOO_LARGE' && /512KiB/.test(tb.message), `${POSE_PACK_LIMITS.bytes / 1024}KiB を超えるパックは POSE_PACK_TOO_LARGE（オブジェクトでも文字でも）`, J(tb));
  check(normalizePosePack(packOf({}, many(POSE_PACK_LIMITS.poses))).ok && normalizePosePack(packOf({}, many(POSE_PACK_LIMITS.poses + 1))).code === 'POSE_PACK_LIMIT', `1パックは ${POSE_PACK_LIMITS.poses} ポーズまで（超えると POSE_PACK_LIMIT）`);
  // 通らないポーズは飛ばす。直せる違い（長さ1でない・指の骨・範囲の外）は通す
  const mixed = packOf({}, [
    { id: 'ok', name: '良い', names: { en: 'Good', 'zh-TW': '好', bad_lang: 'x' }, tags: ['日常', '日常', ''], pose: { bones: { head: Q(20, [0, 1, 0]) }, camera: { yaw: 90 }, meta: { name: { ja: 'x' } } } },
    { name: 'id なし', pose: { bones: {} } },
    { id: 'ok', name: '重なり', pose: { bones: {} } },
    { id: 'noname', pose: { bones: {} } },
    { id: 'nopose', name: 'pose なし' },
    { id: 'badq', name: '回転が壊れている', pose: { bones: { head: [0, 0, 0] } } },
    { id: 'bvh', name: 'BVH の骨の名前', pose: { bones: { LeftArm: [0, 0, 0, 1] } } },
    { id: 'root', name: '腰が壊れている', pose: { root: { position: [0, 'a', 0] } } },
    { id: 'fix', name: '直せる違い', pose: { bones: { head: [0, 0.5, 0, 1], leftIndexProximal: [0, 0, 0, 1] }, root: { position: [0, 20, 0] } } },
    'ただの文字',
  ]);
  const m = normalizePosePack(mixed);
  check(m.ok && J(m.pack.poses.map(q => q.id)) === J(['ok', 'fix']) && J(m.skipped.map(s => s.index)) === J([1, 2, 3, 4, 5, 6, 7, 9]),
    '通らないポーズ（id・name・pose が無い・id の重なり・回転が壊れている・知らない骨・腰が壊れている・オブジェクトでない）は飛ばし、何番目かと理由を返す', J(m.skipped));
  const ok0 = m.pack.poses[0], fix = m.pack.poses[1];
  check(J(ok0.names) === J({ en: 'Good', 'zh-TW': '好' }) && J(ok0.tags) === J(['日常']) && !ok0.pose.camera && !ok0.pose.meta, '名前（言語ごと）とタグは整えて持つ', J(ok0));
  check(Math.abs(Math.hypot(...fix.pose.bones.head) - 1) < 1e-5 && !fix.pose.bones.leftIndexProximal && fix.pose.root.position[1] === 10, '直せる違い（長さ1でない回転・指の骨・範囲の外の腰）は直して通す', J(fix.pose));
  const none = normalizePosePack(packOf({}, [{ id: 'x', name: 'x', pose: { bones: { head: 'x' } } }]));
  check(none.ok === false && none.code === 'BAD_POSE_PACK' && none.skipped?.length === 1 && /読めるポーズがありません/.test(none.message), '読めるポーズが1つも無ければ断る（飛ばした理由を添える）', J(none));
  const cr = { cc0: posePackCredit({ title: 'A', license: 'CC0-1.0' }), by: posePackCredit({ title: 'A', author: 'B', license: 'CC-BY-4.0' }), sa: posePackCredit({ title: 'A', license: 'CC-BY-SA-4.0' }),
    own: posePackCredit({ title: 'A', license: 'CC0-1.0', credit: 'ポーズ：A さん' }), mit: posePackCredit({ title: 'A', license: 'MIT' }), none: posePackCredit({ title: 'A' }) };
  check(cr.cc0 === '' && cr.by === 'A / B / CC-BY-4.0' && cr.sa === 'A / CC-BY-SA-4.0' && cr.own === 'ポーズ：A さん' && cr.mit === '' && cr.none === '',
    'クレジットの文の案：credit があればそれ、CC BY 系は名前・作者・ライセンス、それ以外は無し', J(cr));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);
  const api = (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]);
  const undoDepth = () => page.evaluate(() => undoStack.length);
  const BY = packOf({ title: '表示が要るパック', author: '作者さん', license: 'CC-BY-4.0', source: 'https://example.com/poses' },
    [{ id: 'turn', name: '首を回す', pose: { bones: { head: Q(40, [0, 1, 0]), spine: Q(10, [1, 0, 0]) }, root: { position: [0, -0.1, 0] } } }]);

  console.log('--- B. 命令 ---');
  {
    const l0 = await api('figure', { action: 'packs' });
    check(l0.ok && J(l0.packs) === '[]' && l0.limits?.packs === 5 && l0.limits.poses === 300 && l0.limits.bytes === 512 * 1024, 'packs（op を省くと list）：空の一覧と上限', J(l0));
    const d0 = await undoDepth();
    const a = await api('figure', { action: 'packs', op: 'add', pack: sample });
    check(a.ok && a.packId === 'pk1' && a.title === sample.title && a.license === 'CC0-1.0' && a.poses.length === 6 && a.skipped === 0 && !a.credit && (await undoDepth()) === d0 + 1,
      'packs add：見本を読む（packId・6ポーズ・飛ばした数 0・CC0 なのでクレジットの文は無し・undo 1段）', J(a).slice(0, 300));
    const s = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: '飛ばすパック' }, [...many(2, 's'), { id: 'x', name: 'x', pose: 3 }]) });
    check(s.ok && s.packId === 'pk2' && s.poses.length === 2 && s.skipped === 1 && s.skippedPoses?.[0]?.index === 2, '読めないポーズは飛ばして、数と何番目かを返す', J(s));
    const d1 = await undoDepth();
    const refuse = {
      nolicense: await api('figure', { action: 'packs', op: 'add', pack: packOf({ license: '' }) }),
      bad: await api('figure', { action: 'packs', op: 'add', pack: { format: 'x' } }),
      big: await api('figure', { action: 'packs', op: 'add', pack: 'x'.repeat(POSE_PACK_LIMITS.bytes + 1) }),
      extra: await api('figure', { action: 'packs', op: 'add', pack: sample, panelId: 'p1' }),
      op: await api('figure', { action: 'packs', op: 'clear' }),
      gone: await api('figure', { action: 'packs', op: 'remove', packId: 'pk9' }),
    };
    const codes = Object.fromEntries(Object.entries(refuse).map(([k, v]) => [k, v.error?.code]));
    check(J(codes) === J({ nolicense: 'POSE_PACK_NO_LICENSE', bad: 'BAD_POSE_PACK', big: 'POSE_PACK_TOO_LARGE', extra: 'BAD_FIGURE', op: 'BAD_FIGURE', gone: 'POSE_PACK_NOT_FOUND' }) && (await undoDepth()) === d1
      && (await api('figure', { action: 'packs' })).packs.length === 2, '断る場合（ライセンスが無い・形が違う・大きすぎる・知らない項目・知らない op・無いパック）は作品も履歴も変えない', J(codes));
    check(/licenseChecked/.test(refuse.nolicense.error.hint), 'ライセンスが無いと断るときは、確かめて licenseChecked:true で読むよう案内する', J(refuse.nolicense));
    const nl = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: 'ライセンス無し', license: undefined }), licenseChecked: true });
    check(nl.ok && nl.packId === 'pk3' && !nl.license, 'licenseChecked:true なら、ライセンスの無いパックも読む', J(nl));
    const by = await api('figure', { action: 'packs', op: 'add', pack: BY });
    check(by.ok && by.packId === 'pk4' && by.credit === '表示が要るパック / 作者さん / CC-BY-4.0' && by.source === 'https://example.com/poses', '表示が要るパックは、クレジットに足す文の案を返す', J(by));
    const five = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: '5つ目' }) });
    const six = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: '6つ目' }) });
    check(five.ok && six.error?.code === 'POSE_PACK_LIMIT', '1作品 5 パックまで（6つ目は POSE_PACK_LIMIT）', J(six));
    const rm = await api('figure', { action: 'packs', op: 'remove', packId: five.packId });
    const over = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: '多い' }, many(300 - 6 - 2 - 1 - 1 + 1)) });
    check(rm.ok && rm.removed === 'pk5' && over.error?.code === 'POSE_PACK_LIMIT' && /合計 300 ポーズ/.test(over.error.message), 'packs remove で外せる・合計 300 ポーズを超えるパックは断る', J(over));
    const exact = await api('figure', { action: 'packs', op: 'add', pack: packOf({ title: 'ちょうど' }, many(300 - 6 - 2 - 1 - 1)) });
    check(exact.ok && exact.packId === 'pk5', '外した番号は空くので次のパックに使う・合計 300 ちょうどまでは読む', J(exact).slice(0, 200));
    await api('figure', { action: 'packs', op: 'remove', packId: 'pk5' });

    // 人形に当てる
    const st = await api('state');
    const f = await api('figure', { action: 'add', panelId: st.panels[0].id, preset: 'slash' });
    await api('figure', { action: 'set', layerId: f.layerId, pose: { camera: { yaw: 35, pitch: 10 } } });
    const d2 = await undoDepth();
    const set = await api('figure', { action: 'set', layerId: f.layerId, packPose: { packId: 'pk1', poseId: 'kneel' } });
    const L = await page.evaluate(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id), f.layerId);
    const want = sample.poses.find(q => q.id === 'kneel').pose;
    check(set.ok && !set.credit && L.preset === 'custom' && J(L.pose.bones) === J(want.bones) && J(L.pose.root) === J(want.root) && L.pose.camera.yaw === 35 && L.pose.camera.pitch === 10 && (await undoDepth()) === d2 + 1,
      'packPose：骨と腰は見本と同じ値になり（前のポーズの骨は残らない）、preset は custom・カメラは保つ・undo 1段', J({ set, bones: L.pose.bones, cam: L.pose.camera }));
    check(FIG3D_BONES.every(([b]) => (b in L.pose.bones) === (b in want.bones)), 'パックに無い骨は回転なしに戻る');
    const add = await api('figure', { action: 'add', panelId: st.panels[1].id, packPose: { packId: 'pk4', poseId: 'turn' } });
    const L2 = await page.evaluate(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id), add.layerId);
    check(add.ok && add.credit === '表示が要るパック / 作者さん / CC-BY-4.0' && L2.pose.root.position[1] === -0.1 && J(L2.pose.bones.head) === J(BY.poses[0].pose.bones.head),
      'add でも packPose で置ける・表示が要るパックならクレジットの文の案を返す（書き込まない）', J(add));
    check(await page.evaluate(() => state.credit === DEFAULT_CREDIT), 'クレジットの欄は自動では書き換えない');
    const d3 = await undoDepth();
    const pr = {
      pack: await api('figure', { action: 'set', layerId: f.layerId, packPose: { packId: 'pk9', poseId: 'kneel' } }),
      pose: await api('figure', { action: 'set', layerId: f.layerId, packPose: { packId: 'pk1', poseId: 'nope' } }),
      str: await api('figure', { action: 'set', layerId: f.layerId, packPose: 'kneel' }),
      both: await api('figure', { action: 'set', layerId: f.layerId, packPose: { packId: 'pk1', poseId: 'bow' }, preset: 'stand' }),
      both2: await api('figure', { action: 'set', layerId: f.layerId, packPose: { packId: 'pk1', poseId: 'bow' }, pose: { bones: {} } }),
    };
    const pc = Object.fromEntries(Object.entries(pr).map(([k, v]) => [k, v.error?.code]));
    check(J(pc) === J({ pack: 'POSE_NOT_FOUND', pose: 'POSE_NOT_FOUND', str: 'POSE_NOT_FOUND', both: 'BAD_FIGURE', both2: 'BAD_FIGURE' }) && (await undoDepth()) === d3, 'packPose の断る場合（無いパック・無いポーズ・形が違う・pose や preset と一緒）は履歴を積まない', J(pc));
    // 外しても、当てた人形のポーズは残る。undo でパックが戻る
    await api('figure', { action: 'packs', op: 'remove', packId: 'pk1' });
    const L3 = await page.evaluate(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id), f.layerId);
    check(J(L3.pose.bones) === J(want.bones), 'パックを外しても、当てた人形のポーズは残る');
    await api('undo');
    check((await api('figure', { action: 'packs' })).packs.some(k => k.packId === 'pk1'), 'undo で外したパックが戻る');
  }

  console.log('--- C. 作品への保存 ---');
  {
    const before = await api('figure', { action: 'packs' });
    const saved = (await api('project', { action: 'save' })).data;
    const d = JSON.parse(saved);
    check(Array.isArray(d.posePacks) && J(d.posePacks.map(k => k.id)) === J(before.packs.map(k => k.packId)), '作品の保存にポーズパックが入る（id も）', J(d.posePacks?.map(k => k.id)));
    for (const k of before.packs) await api('figure', { action: 'packs', op: 'remove', packId: k.packId });
    const ld = await api('project', { action: 'load', data: saved });
    const after = await api('figure', { action: 'packs' });
    check(ld.ok !== false && J(after.packs) === J(before.packs), '読み込むと、同じ id・同じ中身のパックに戻る', J(after.packs.map(k => k.packId)));
    const old = { ...d }; delete old.posePacks;
    await api('project', { action: 'load', data: J(old) });
    check((await api('figure', { action: 'packs' })).packs.length === 0, 'パックの無い作品（前の版）を開くと、パックは空');
    const broken = { ...d, posePacks: [{ ...d.posePacks[0], format: 'x' }, d.posePacks[1], { ...d.posePacks[0], id: 'pk2' }, 'x'] };
    const lb = await api('project', { action: 'load', data: J(broken) });
    const lbp = (await api('figure', { action: 'packs' })).packs;
    check(lb.ok !== false && lbp.length === 2 && lbp[0].packId === d.posePacks[1].id && lbp[1].packId !== lbp[0].packId, '壊れたパックは捨て、重なった id は付け直して開く（作品は開ける）', J(lbp.map(k => k.packId)));
    await api('project', { action: 'load', data: saved });
    const spec = (await api('state', { format: 'spec' })).spec;
    check(J(spec.posePacks) === J(d.posePacks), 'spec（state format:"spec"）にパックが入る');
    const a1 = await api('applySpec', spec);
    check(a1.ok && (await api('figure', { action: 'packs' })).packs.length === before.packs.length, 'spec を applySpec に渡すとパックが残る', J(a1).slice(0, 200));
    const { posePacks: _, ...noPacks } = spec;
    await api('applySpec', noPacks);
    check((await api('figure', { action: 'packs' })).packs.length === 0, 'posePacks の無い spec を渡すと外れる（宣言的）');
    await api('project', { action: 'load', data: saved });
  }

  console.log('--- D. 画面 ---');
  {
    // パックを全部外して、人形を選んだ状態から始める
    for (const k of (await api('figure', { action: 'packs' })).packs) await api('figure', { action: 'packs', op: 'remove', packId: k.packId });
    const st = await api('state');
    const f = await api('figure', { action: 'add', panelId: st.panels[2].id, preset: 'stand' });
    await page.evaluate(id => { state.sel = { kind: 'panel', i: 2 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, f.layerId);
    await nextFrames(page);
    check(await page.locator('#fig-packs').isHidden() && await page.locator('#fig-pack-read').isVisible(), 'パックが無いときは区切りを出さない・「ポーズパックを読む」がある');
    await page.setInputFiles('#fig-pack-file', SAMPLE);
    await page.waitForFunction(() => state.posePacks.length === 1);
    await nextFrames(page);
    const ui1 = await page.evaluate(() => ({ chip: [...document.querySelectorAll('#fig-packs [data-fig-pack]')].map(b => [b.textContent, b.classList.contains('on')]),
      shelf: [...document.querySelectorAll('#fig-shelf [data-pose]')].map(b => b.textContent), info: $('fig-pack-info').innerText, infoHidden: $('fig-pack-info').hidden,
      del: !$('fig-pack-del').hidden, daily: document.querySelector('[data-fig-group="daily"]').classList.contains('on'), msg: $('msg')?.textContent || document.body.innerText.match(/✅[^\n]*/)?.[0] }));
    check(J(ui1.chip) === J([[sample.title, true]]) && J(ui1.shelf) === J(sample.poses.map(q => q.name)) && !ui1.daily && ui1.del,
      '画面：ファイルを選ぶと、パックの名前の区切りができ、棚にそのパックのポーズが並ぶ', J(ui1));
    check(!ui1.infoHidden && /出典：Komacut の見本のポーズ \/ Komacut/.test(ui1.info) && /ライセンス：CC0-1\.0/.test(ui1.info) && !/クレジット/.test(ui1.info), '区切りの見出しに出典とライセンスを出す（CC0 なのでクレジットの文は出さない）', ui1.info);
    const thumbs = await page.evaluate(() => [...document.querySelectorAll('#fig-shelf canvas')].map(c => { const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 0) n++; return n; }));
    check(thumbs.length === 6 && thumbs.every(n => n > 200), '棚の見本の絵を、パックのポーズで描く', J(thumbs));
    await page.click('#fig-shelf [data-pose="banzai"]');
    await page.waitForFunction(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id).preset === 'custom', f.layerId);
    const L = await page.evaluate(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id), f.layerId);
    check(J(L.pose.bones) === J(sample.poses.find(q => q.id === 'banzai').pose.bones), '棚のパックのポーズを押すと、人形に当たる', J(L.pose.bones));
    // 表示が要るパック（出典の URL つき）
    const byFile = path.join(TMP, 'by.json'); fs.writeFileSync(byFile, J(BY));
    await page.setInputFiles('#fig-pack-file', byFile);
    await page.waitForFunction(() => state.posePacks.length === 2);
    await nextFrames(page);
    const ui2 = await page.evaluate(() => { const a = $('fig-pack-info').querySelector('a'); return { info: $('fig-pack-info').innerText, href: a?.getAttribute('href'), target: a?.target, rel: a?.rel,
      chips: [...document.querySelectorAll('#fig-packs [data-fig-pack]')].map(b => b.classList.contains('on')) }; });
    check(ui2.href === 'https://example.com/poses' && ui2.target === '_blank' && /noopener/.test(ui2.rel) && /ライセンス：CC-BY-4\.0/.test(ui2.info)
      && /クレジットに足す文の案：表示が要るパック \/ 作者さん \/ CC-BY-4\.0/.test(ui2.info) && J(ui2.chips) === J([false, true]),
      '表示が要るパック：出典はリンク（別のタブ・noopener）、クレジットに足す文の案を見出しに出す', J(ui2));
    // 名前に HTML が入っていても、文字として出す
    const xss = path.join(TMP, 'xss.json'); fs.writeFileSync(xss, J(packOf({ title: '<img src=x onerror="window.__x=1">' }, [{ id: 'a', name: '<b>太字</b>', pose: { bones: {} } }])));
    await page.setInputFiles('#fig-pack-file', xss);
    await page.waitForFunction(() => state.posePacks.length === 3);
    await nextFrames(page);
    const ui3 = await page.evaluate(() => ({ x: window.__x, img: !!document.querySelector('#fig-packs img, #fig-pack-info img, #fig-shelf b'), name: document.querySelector('#fig-shelf [data-pose] span').textContent }));
    check(!ui3.x && !ui3.img && ui3.name === '<b>太字</b>', 'パックの名前・ポーズの名前は文字として出す（HTML として読まない）', J(ui3));
    // ライセンスの無いパック：知らせて、確かめてからもう一度押すと読む
    const nl = path.join(TMP, 'nolicense.json'); fs.writeFileSync(nl, J(packOf({ title: 'ライセンス無し', license: '' })));
    await page.setInputFiles('#fig-pack-file', nl);
    await page.waitForFunction(() => $('fig-pack-read').textContent === '確かめて読む');
    const ui4 = await page.evaluate(() => ({ n: state.posePacks.length, body: document.body.innerText.includes('ライセンスが書かれていません。出典を確かめて') }));
    check(ui4.n === 3 && ui4.body, 'ライセンスの無いパックは、まず知らせて読まない（ボタンが「確かめて読む」になる）', J(ui4));
    const g0 = await page.evaluate(() => FIGUI.group);
    await page.click('[data-fig-group="fight"]');
    const cancel = await page.evaluate(() => ({ btn: $('fig-pack-read').textContent, pending: FIGUI.pending, n: state.posePacks.length }));
    check(cancel.btn === 'ポーズパックを読む' && cancel.pending === null && cancel.n === 3, '棚の区切りを押し替えると「確かめて読む」をやめる（読まない）', J(cancel));
    await page.click(`#fig-packs [data-fig-pack="${g0}"]`);
    await page.evaluate(() => { $('fig-pack-file').value = ''; });   // 同じファイルを選び直す（画面ではボタンを押すと空になる）
    await page.setInputFiles('#fig-pack-file', nl);
    await page.waitForFunction(() => $('fig-pack-read').textContent === '確かめて読む');
    await page.click('#fig-pack-read');
    await page.waitForFunction(() => state.posePacks.length === 4);
    await nextFrames(page);
    const ui5 = await page.evaluate(() => ({ btn: $('fig-pack-read').textContent, info: $('fig-pack-info').innerText }));
    check(ui5.btn === 'ポーズパックを読む' && /ライセンス：書かれていません/.test(ui5.info), '「確かめて読む」を押すと読む。見出しに「ライセンス：書かれていません」', J(ui5));
    // 大きすぎるファイルは読む前に断る
    const huge = path.join(TMP, 'huge.json'); fs.writeFileSync(huge, ''); fs.truncateSync(huge, POSE_PACK_LIMITS.bytes + 1);
    await page.setInputFiles('#fig-pack-file', huge);
    await page.waitForFunction(() => document.body.innerText.includes('ポーズパックが大きすぎます'));
    check(await page.evaluate(() => state.posePacks.length === 4), '512KiB を超えるファイルは読む前に断る');
    // 日常に戻す・外す
    await page.click('[data-fig-group="daily"]');
    const ui6 = await page.evaluate(() => ({ n: document.querySelectorAll('#fig-shelf [data-pose]').length, info: $('fig-pack-info').hidden, del: $('fig-pack-del').hidden }));
    check(ui6.n === FIG_POSES.filter(p => p.group === 'daily').length && ui6.info && ui6.del, '「日常」を押すと、元の棚に戻る（見出しと「外す」は隠れる）', J(ui6));
    await page.click('#fig-packs [data-fig-pack="pk3"]');
    await page.click('#fig-pack-del');
    await page.waitForFunction(() => state.posePacks.length === 3);
    const ui7 = await page.evaluate(() => ({ ids: state.posePacks.map(k => k.id), daily: document.querySelector('[data-fig-group="daily"]').classList.contains('on') }));
    await api('undo');
    const u7 = await page.evaluate(() => state.posePacks.map(k => k.id));
    await api('undo', { redo: true });
    await page.evaluate(id => { state.sel = { kind: 'panel', i: 2 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, f.layerId);   // 戻すと選択が外れる
    check(J(ui7.ids) === J(['pk1', 'pk2', 'pk4']) && ui7.daily && J(u7) === J(['pk1', 'pk2', 'pk3', 'pk4']) && (await page.evaluate(() => state.posePacks.length)) === 3,
      '「このパックを外す」で外れる（undo 1回で戻る）・棚は日常に戻る', J({ ui7, u7 }));
    // ポーズ編集の棚にも出る
    await page.click('#fig-pose-edit');
    await page.waitForFunction(() => FIGEDIT.open);
    const fe = await page.evaluate(() => ({ all: document.querySelectorAll('#fe-shelf [data-pose]').length, pack: [...document.querySelectorAll('#fe-shelf [data-pack]')].map(b => b.dataset.pack + ':' + b.dataset.pose) }));
    check(fe.pack.length === 6 + 1 + 1 && fe.pack[0] === 'pk1:wave' && fe.all === 19 + fe.pack.length, 'ポーズ編集の棚にも、棚のポーズのあとにパックのポーズが並ぶ', J(fe));
    await page.click('#fe-shelf [data-pack="pk1"][data-pose="bow"]');
    await page.click('#figedit-done');
    await page.waitForFunction(() => !FIGEDIT.open);
    const L2 = await page.evaluate(id => state.panels.flatMap(p => p.layers || []).find(x => x.id === id), f.layerId);
    check(J(L2.pose.bones) === J(sample.poses.find(q => q.id === 'bow').pose.bones) && L2.preset === 'custom', 'ポーズ編集の棚でパックのポーズを選んで完了すると、人形に当たる', J(L2.pose.bones));
    // ポーズ編集の「この骨を戻す」も、完了で人形に効く（前からの不具合。消した骨を API に渡していなかった）
    await api('figure', { action: 'set', layerId: f.layerId, pose: { bones: { head: Q(30, [0, 1, 0]) } } });
    await page.evaluate(id => { state.sel = { kind: 'panel', i: 2 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, f.layerId);
    await page.click('#fig-pose-edit');
    await page.waitForFunction(() => FIGEDIT.open);
    await page.evaluate(() => { figeditSetMode('detailed'); figeditSelectBone('head'); });
    await page.click('#figedit-reset-bone');
    await page.click('#figedit-done');
    await page.waitForFunction(() => !FIGEDIT.open);
    check(await page.evaluate(id => !('head' in state.panels.flatMap(p => p.layers || []).find(x => x.id === id).pose.bones), f.layerId), 'ポーズ編集で「この骨を戻す」→完了で、その骨が回転なしに戻る');
    // 英語の画面
    await page.evaluate(() => setLang('en'));
    await page.click('#fig-packs [data-fig-pack="pk1"]');
    await nextFrames(page);
    const en = await page.evaluate(() => ({ read: $('fig-pack-read').textContent, del: $('fig-pack-del').textContent, info: $('fig-pack-info').innerText, shelf: [...document.querySelectorAll('#fig-shelf [data-pose] span')].map(s => s.textContent) }));
    check(en.read === 'Load pose pack' && en.del === 'Remove this pack' && /^Source: /.test(en.info) && /License: CC0-1\.0/.test(en.info) && J(en.shelf) === J(sample.poses.map(q => q.names.en)),
      '英語の画面：ボタン・見出し、ポーズの名前はパックの英語の名前', J(en));
    await page.click('#fig-packs [data-fig-pack="pk2"]');
    check(/Suggested credit line: /.test(await page.evaluate(() => $('fig-pack-info').innerText)), '英語の画面：クレジットの文の案の見出し');
    await page.evaluate(() => setLang('ja'));
    check(errs.length === 0, 'ページのエラーが出ていない', J(errs));
  }
} finally {
  await browser.close();
}

console.log('--- E. CLI と MCP ---');
{
  check(isMutating('figure', { action: 'packs' }) === false && isMutating('figure', { action: 'packs', op: 'list' }) === false && isMutating('figure', { action: 'packs', op: 'add' }) === true,
    'ドライバ：パックの一覧は読むだけ（作業を保存しない）、読む・外すは変える');
  const CLI = path.join(root, 'tools', 'src', 'cli.mjs');
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-session.json') };
  const cli = (...a) => { try { return JSON.parse(execFileSync('node', [CLI, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)[0]); } catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : { raw: String(e.stdout || '') }; } };
  const c1 = cli('call', 'figure', '--json', J({ action: 'packs', op: 'add', packPath: SAMPLE }));
  const c2 = cli('call', 'figure', '--json', J({ action: 'packs' }));
  check(c1.ok && c1.packId === 'pk1' && c2.ok && c2.packs?.length === 1 && c2.packs[0].poses.length === 6, 'CLI：koma call figure で packPath のファイルを読み、作業に残る', J({ c1, c2 }).slice(0, 300));

  const big = path.join(TMP, 'big.json'); fs.writeFileSync(big, ''); fs.truncateSync(big, POSE_PACK_LIMITS.bytes + 1);
  const txt = path.join(TMP, 'not.json'); fs.writeFileSync(txt, 'これは JSON ではない');
  const env2 = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
  for (const k of Object.keys(env2)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env2[k];
  const client = new Client({ name: 'posepack', version: '1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env: env2 }));
  try {
    const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); const t = r.content.find(x => x.type === 'text').text; try { return JSON.parse(t); } catch (_) { return { raw: t, isError: r.isError }; } };
    const m1 = await call('figure', { action: 'packs', op: 'add', packPath: SAMPLE });
    check(m1.ok && m1.packId === 'pk1' && m1.poses.length === 6, 'MCP：figure の packPath でパックのファイルを読む', J(m1).slice(0, 200));
    const m2 = await call('figure', { action: 'packs', op: 'add', pack: BY_PACK() });
    check(m2.ok && m2.credit, 'MCP：pack にオブジェクトで渡しても読む', J(m2));
    const mr = { gone: await call('figure', { action: 'packs', op: 'add', packPath: path.join(TMP, 'none.json') }), big: await call('figure', { action: 'packs', op: 'add', packPath: big }),
      txt: await call('figure', { action: 'packs', op: 'add', packPath: txt }) };
    check(mr.gone.error?.code === 'FILE_NOT_FOUND' && mr.big.error?.code === 'POSE_PACK_TOO_LARGE' && mr.txt.error?.code === 'BAD_POSE_PACK', 'MCP：無いファイル・大きすぎるファイル（読む前）・JSON でないファイルは断る', J(mr));
    const st = await call('state', {});
    const f = await call('figure', { action: 'add', panelId: st.panels[0].id, packPose: { packId: 'pk1', poseId: 'wave' } });
    const l = (await call('state', { detail: true })).panels[0].layers.find(x => x.id === f.layerId);
    check(f.ok && l.preset === 'custom' && J(l.pose.bones) === J(sample.poses[0].pose.bones), 'MCP：packPose が引数の形で落ちずに届き、人形に当たる', J(f));
    const spec = (await call('state', { format: 'spec' })).spec;
    const a = await call('applySpec', spec);
    const after = await call('figure', { action: 'packs' });
    check(a.ok && after.packs?.length === 2, 'MCP：applySpec の posePacks が引数の形で落ちない', J({ a: J(a).slice(0, 200), n: after.packs?.length }));
  } finally { await client.close(); }
}

function BY_PACK() { return packOf({ title: 'MCP の表示が要るパック', license: 'CC-BY-4.0' }); }
fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
