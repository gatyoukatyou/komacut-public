/** ポーズのファイル（1ファイルに1ポーズ）を人形に当てる機能の試験。
 * A. core：Karada Pose の保存ファイルを読み、腕と脚の向きが、Karada Pose 自身のモデルが出した関節の位置と合う・床に着く・壊れたファイルを断る
 * B. 命令：figure の pose にそのまま渡す（add・set・コマ撮り）・カメラは保つ・undo 1段・断る場合は履歴を積まない
 * C. 画面：「ポーズファイルを当てる」（当てる・パックを選んだとき・壊れたファイル・大きすぎるファイル・英語）
 * D. CLI と MCP：posePath
 * 見本 fixtures/karada-pose.json は Karada Pose（CC0-1.0）で作った実物。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/posefile.mjs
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
import { readPoseFile, normalizeFigure, normalizePose, poseJoints, fig3dSkeleton, FIG3D_BONES, POSE_FILE_BYTES } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-posefile-'));
const PACK = path.join(root, 'docs', 'workflow', 'recipes', 'sample-pose-pack.json');
const { poses } = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'test', 'fixtures', 'karada-pose.json'), 'utf8'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = JSON.stringify;
const write = (name, v) => { const f = path.join(TMP, name); fs.writeFileSync(f, typeof v === 'string' ? v : J(v)); return f; };
const saved = poses[0].saved, over = (k, v) => ({ ...saved, q: { ...saved.q, [k]: v } });
const wantBones = J(normalizeFigure({ pose: saved }).layer.pose.bones);

console.log('--- A. core ---');
{
  const PAIRS = [['upperarm01.', 'lowerarm01.', 'UpperArm', 'LowerArm'], ['lowerarm01.', 'wrist.', 'LowerArm', 'Hand'], ['upperleg01.', 'lowerleg01.', 'UpperLeg', 'LowerLeg'], ['lowerleg01.', 'foot.', 'LowerLeg', 'Foot']];
  const dir = (a, b) => { const d = b.map((v, i) => v - a[i]), n = Math.hypot(...d); return d.map(v => v / n); };
  for (const p of poses) {
    const r = normalizeFigure({ pose: p.saved }), { joints, tips } = poseJoints(r.layer.pose, fig3dSkeleton());
    let worst = 0;
    for (const [a, b, c, d] of PAIRS) for (const [s, side] of [['L', 'left'], ['R', 'right']]) {
      const x = dir(p.at[a + s], p.at[b + s]), y = dir(joints[side + c], joints[side + d]);
      worst = Math.max(worst, Math.acos(Math.min(1, x[0] * y[0] + x[1] * y[1] + x[2] * y[2])) * 180 / Math.PI);
    }
    const low = Math.min(...Object.values({ ...joints, ...tips }).map(v => v[1]));
    check(r.ok && !r.warnings.length && worst < .5, `「${p.ja}」：腕と脚の向きが Karada Pose のモデルと合う（ずれ 0.5 度未満）`, J({ worst, w: r.warnings }));
    check(low > 0 && low < .12, `「${p.ja}」：いちばん低い関節が床のすぐ上にある`, low);
  }
  const id = Object.fromEntries(Object.keys(saved.q).map(k => [k, [0, 0, 0, 1]]));
  const st = readPoseFile({ ...saved, q: id, tread: undefined }), sj = poseJoints(normalizePose(st.pose.bones && { bones: Object.fromEntries(Object.entries(st.pose.bones).filter(([, v]) => v)) }).pose, fig3dSkeleton());
  check(st.ok && Math.abs(st.pose.root.position[1]) < .02 && sj.joints.leftHand[1] < sj.joints.leftUpperArm[1] - .5 && Math.abs(sj.joints.leftHand[0] - sj.joints.leftUpperArm[0]) < .001,
    '全部の関節が回転なし＝腕を下ろした立ち姿勢になる（T ポーズにならない）', J(st));
  check(J(readPoseFile(J(saved))) === J(readPoseFile(saved)), 'JSON の文字でもオブジェクトでも同じに読む');
  const own = readPoseFile({ format: 'komacut-pose', version: 1, bones: { head: [0, .258819, 0, .965926] }, camera: { yaw: 90 } });
  check(own.ok && own.pose.bones.head && own.pose.bones.hips === null && Object.keys(own.pose.bones).length === FIG3D_BONES.length && !own.pose.camera, 'Komacut の Pose JSON も読む（無い骨は回転なしに戻す・カメラは持たない）', J(own));
  const bad = { json: '{x', other: { format: 'x' }, none: {}, arr: [], nil: null, pack: fs.readFileSync(PACK, 'utf8'), noq: { ...saved, q: undefined }, miss: over('handL', undefined), len: over('head', [0, 0, 0, 2]), zero: over('head', [0, 0, 0, 0]), str: over('head', [0, 0, 0, '1']), inf: over('head', [0, 0, 0, 1e999]),
    own: { format: 'komacut-pose', bones: { LeftArm: [0, 0, 0, 1] } } };
  const res = Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, readPoseFile(v).code]));
  check(Object.values(res).every(c => c === 'BAD_POSE_FILE'), '読めないもの（JSON でない・知らない形・パック・関節が足りない・回転の長さが1でない・数でない・知らない骨）は BAD_POSE_FILE', J(res));
  check(readPoseFile(over('head', [0, 0, 0, 1.005])).ok && !readPoseFile(over('head', [0, 0, 0, 1.02])).ok, '回転の長さのずれは 1% まで直して読む');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' })).newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  const api = (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]);
  const depth = () => page.evaluate(() => undoStack.length);
  const layer = id => page.evaluate(x => state.panels.flatMap(p => p.layers || []).find(l => l.id === x), id);
  const st = await api('state');

  console.log('--- B. 命令 ---');
  const f = await api('figure', { action: 'add', panelId: st.panels[0].id, preset: 'slash' });
  {
    await api('figure', { action: 'set', layerId: f.layerId, pose: { camera: { yaw: 35, pitch: 10 } } });
    const d = await depth(), r = await api('figure', { action: 'set', layerId: f.layerId, pose: saved }), L = await layer(f.layerId);
    check(r.ok && !r.warnings && J(L.pose.bones) === wantBones && L.preset === 'custom' && L.pose.camera.yaw === 35 && L.pose.camera.pitch === 10 && (await depth()) === d + 1, 'set：保存ファイルの中身を pose にそのまま渡すと全身に当たる（カメラは保つ・undo 1段）', J({ r, L }));
    const a = await api('figure', { action: 'add', panelId: st.panels[1].id, pose: saved });
    check(a.ok && J((await layer(a.layerId)).pose.bones) === wantBones, 'add でも渡せる', J(a));
    const m = await api('figure', { action: 'set', layerId: a.layerId, motion: { keys: [{ preset: 'stand' }, { pose: saved }], smooth: true, step: 200 } });
    check(m.ok && J((await layer(a.layerId)).motion.keys[1].pose.bones) === wantBones, 'コマ撮りの1枚にも渡せる', J(m));
    const d2 = await depth(), before = J(await layer(f.layerId)), b = await api('figure', { action: 'set', layerId: f.layerId, pose: over('head', [1, 2, 3, 4]) });
    check(b.error?.code === 'BAD_POSE_FILE' && (await depth()) === d2 && J(await layer(f.layerId)) === before, '壊れたものは断り、人形も履歴も変えない', J(b));
  }

  console.log('--- C. 画面 ---');
  {
    await api('figure', { action: 'set', layerId: f.layerId, preset: 'stand' });
    await page.evaluate(id => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, f.layerId);
    await nextFrames(page);
    const said = () => page.evaluate(() => $('msg').textContent);
    check(await page.locator('#fig-pose-read').isVisible(), '人形の棚に「ポーズファイルを当てる」がある');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#fig-pose-read')]);
    await chooser.setFiles(write('pose.json', saved));
    await page.waitForFunction(() => /ポーズを人形に当てました/.test($('msg').textContent));
    check(J((await layer(f.layerId)).pose.bones) === wantBones, 'ボタンからファイルを選ぶと、選んでいる人形に当たる');
    const d = await depth();
    for (const [name, v, re] of [['bad.json', '{x', /JSON として読めません/], ['other.json', { format: 'x' }, /読めるポーズのファイルではありません/], ['big.json', J(saved) + ' '.repeat(POSE_FILE_BYTES), /大きすぎます（上限 64KiB）/]]) {
      await page.setInputFiles('#fig-pose-file', write(name, v));
      const shown = await page.waitForFunction(s => new RegExp(s).test($('msg').textContent), re.source, { timeout: 5000 }).then(() => true, () => false);
      check(shown && (await depth()) === d, `読めないファイル（${name}）は理由を出して、何も変えない`, await said());
    }
    await page.setInputFiles('#fig-pose-file', PACK);
    await page.waitForFunction(() => state.posePacks.length === 1);
    check(J((await layer(f.layerId)).pose.bones) === wantBones, 'ポーズパックを選んだときは、パックとして棚に読む（人形のポーズは変えない）');
    await page.evaluate(() => I18N.set ? I18N.set('en') : setLang('en'));
    await nextFrames(page);
    const en = await page.evaluate(() => ({ label: $('fig-pose-read').textContent, title: $('fig-pose-read').title }));
    check(en.label === 'Apply pose file' && /Karada Pose/.test(en.title) && !/[ぁ-んァ-ヶ]/.test(en.title), '英語の画面では、ボタンと説明も英語', J(en));
  }
  check(errs.length === 0, '画面の例外と警告が0件', J(errs));
} finally { await browser.close(); }

console.log('--- D. CLI と MCP ---');
{
  const file = write('cli.json', saved), big = write('huge.json', ''); fs.truncateSync(big, POSE_FILE_BYTES + 1);
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-cli.json') };
  const cli = args => { try { return JSON.parse(execFileSync('node', [path.join(root, 'tools', 'src', 'cli.mjs'), 'call', 'figure', '--json', J(args)], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return JSON.parse(String(e.stdout).match(/\{[\s\S]*\}/)?.[0] || '{}'); } };
  const c = cli({ action: 'add', panelId: 'p1', posePath: file });
  check(c.ok && c.preset === 'custom', 'CLI：posePath のファイルで人形を置く', J(c));
  const env2 = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
  for (const k of Object.keys(env2)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env2[k];
  const client = new Client({ name: 'posefile', version: '1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env: env2 }));
  try {
    const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content.find(x => x.type === 'text').text);
    const m = await call('figure', { action: 'add', panelId: 'p1', posePath: file });
    const L = (await call('state', { detail: true })).panels[0].layers.find(x => x.id === m.layerId);
    check(m.ok && J(L.pose.bones) === wantBones, 'MCP：posePath のファイルが人形に当たる', J(m));
    const m2 = await call('figure', { action: 'set', layerId: m.layerId, pose: saved });
    check(m2.ok, 'MCP：pose に中身を直接渡しても、引数の形で落ちない', J(m2));
    const no = { gone: await call('figure', { action: 'add', panelId: 'p1', posePath: path.join(TMP, 'none.json') }), big: await call('figure', { action: 'add', panelId: 'p1', posePath: big }),
      pack: await call('figure', { action: 'add', panelId: 'p1', posePath: PACK }), both: await call('figure', { action: 'add', panelId: 'p1', posePath: file, preset: 'stand' }) };
    const codes = Object.fromEntries(Object.entries(no).map(([k, v]) => [k, v.error?.code]));
    check(J(codes) === J({ gone: 'FILE_NOT_FOUND', big: 'POSE_FILE_TOO_LARGE', pack: 'BAD_POSE_FILE', both: 'BAD_FIGURE' }), 'MCP：無い・大きすぎる・パック・ほかのポーズの指定と一緒、は断る', J(no));
  } finally { await client.close(); }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
