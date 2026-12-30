/** Karada Pose（hanageruge さん作・CC0）との行き来の試験。
 * A. core：一覧 karada-poses.js の全件が読める・実際に保存したファイルと同じ姿勢・さがし方・Karada Pose の形へ戻しても同じ姿勢
 * B. 命令：figure の poses・karadaPose・karadaView・poseFile（読むだけ・undo・断る場合）
 * C. 画面：さがす・分類・もっと見る・当てる・向き・英語・一覧のファイルが無いとき・外への通信が無い
 * D. 紙面に落とす：コマなら人形ごと置く・人形ならその人形に当てる・コマの外と壊れたファイルは何も変えない
 * E. koma serve・CLI・MCP
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/karada-library.mjs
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
import { readPoseFile, normalizeFigure, karadaLibraryFrame, karadaFrame, searchKaradaPoses, KARADA_LIBRARY_FORMAT, KARADA_JOINTS } from '../../src/core.mjs';
import '../../karada-poses.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-karada-'));
const lib = globalThis.KOMACUT_KARADA_POSES, saved = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'test', 'fixtures', 'karada-pose.json'), 'utf8')).poses;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = JSON.stringify, SMASH = 'lib/2987';
const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs((a || [0, 0, 0, 1]).reduce((s, v, i) => s + v * (b || [0, 0, 0, 1])[i], 0)))) * 180 / Math.PI;
const apart = (a, b) => Math.max(...[...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => angle(a[k], b[k])));
const bonesOf = pose => normalizeFigure({ pose }).layer.pose;

console.log('--- A. core ---');
{
  const frames = lib.poses.map(karadaLibraryFrame), ids = new Set(lib.poses.map(r => r[0]));
  check(lib.format === KARADA_LIBRARY_FORMAT && lib.license === 'CC0-1.0' && /^[0-9a-f]{40}$/.test(lib.commit) && lib.poses.length === 1824 && ids.size === 1824, '一覧に1,824ポーズと、出典・ライセンス・もとのコミットがある', J({ ...lib, poses: lib.poses.length }));
  const bad = lib.poses.filter((r, i) => !frames[i] || !readPoseFile(frames[i]).ok || !r[1] || !r[2]);
  check(!bad.length, '全部のポーズが読め、日本語と英語の名前がある', bad.map(r => r[0]));
  for (const p of saved) {
    const row = lib.poses.find(r => r[1] === p.ja);
    if (row) check(apart(bonesOf(karadaLibraryFrame(row)).bones, bonesOf(p.saved).bones) < .5, `「${p.ja}」：Karada Pose で保存したファイルと同じ姿勢（0.5 度未満）`);
  }
  check(saved.some(p => lib.poses.some(r => r[1] === p.ja)), '見本のファイルと照らし合わせたポーズが1つ以上ある');
  const n = q => searchKaradaPoses(lib.poses, q).length;
  check(n('スマッシュ') === 3 && n('すまっしゅ') === 3 && n('ＳＭＡＳＨ') === n('smash') && n('smash') >= 3 && n('スマッシュ 卓球') === 1 && n('椅子') === n('いす') && n('いす') > 0 && n('ありえない言葉') === 0 && n('') === 1824, 'さがす：かな・カナ、全角・半角、大文字・小文字を区別せず、空白で絞れる', J(['スマッシュ', 'ＳＭＡＳＨ', '椅子'].map(n)));
  check(searchKaradaPoses(lib.poses, '', 'yoga').every(r => r[3] === 'yoga') && searchKaradaPoses(lib.poses, SMASH)[0][0] === SMASH, 'さがす：分類と id でも絞れる');
  let worst = 0, shape = true;
  for (let i = 0; i < frames.length; i += 25) {
    const pose = bonesOf(frames[i]), f = karadaFrame(pose), back = bonesOf(f);
    worst = Math.max(worst, apart(pose.bones, back.bones));
    shape &&= f.format === 'pose-frame/1' && J(Object.keys(f.q).sort()) === J([...KARADA_JOINTS, 'toesL', 'toesR'].sort()) && Object.values(f.q).every(q => Math.abs(Math.hypot(...q) - 1) < 1e-4) && f.root.every(Number.isFinite)
      && typeof f.contacts.footL === 'boolean' && typeof f.contacts.footR === 'boolean' && f.grip.L >= 0 && /^(pose|lib)\/[a-z0-9]+$/.test(f.source[0]) && f.source.length === 1;
  }
  check(worst < .5, 'Karada Pose の形へ書き出して読み直しても、同じ姿勢（0.5 度未満）', worst);
  check(shape, '書き出す形が、Karada Pose の読み取りの決まり（関節17個・回転の長さ1・足の接地・握り・出典）に合う');
  check(!karadaLibraryFrame([...lib.poses[0].slice(0, 6), 'AAAA']) && !karadaLibraryFrame([...lib.poses[0].slice(0, 6), '!']) && !karadaLibraryFrame([]), '壊れた1件は null');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const open = async (url, locale = 'ja-JP') => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale })).newPage(), errs = collectPageErrors(page), ext = [];
  await page.route(/^https?:/, r => { const u = new URL(r.request().url()); if (u.hostname === '127.0.0.1') return r.continue(); ext.push(u.href); return r.abort(); });
  await page.goto(url); await page.evaluate(() => window.KOMA_READY);
  return { page, errs, ext, api: (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]) };
};
let srv;
try {
  const { page, errs, ext, api } = await open(pathToFileURL(path.join(root, 'studio.html')).href);
  const depth = () => page.evaluate(() => undoStack.length), figures = () => page.evaluate(() => state.panels.map(p => (p.layers || []).filter(l => l.kind === 'figure').length).join());
  const layer = id => page.evaluate(x => state.panels.flatMap(p => p.layers || []).find(l => l.id === x), id), said = () => page.evaluate(() => $('msg').textContent);
  const P = (await api('state')).panels.map(p => p.id), want = bonesOf(karadaLibraryFrame(lib.poses.find(r => r[0] === SMASH))).bones, count = () => page.evaluate(() => $('fig-karada-n').textContent);
  const wait = (re, get = 'fig-karada-n') => page.waitForFunction(([s, id]) => new RegExp(s).test($(id).textContent), [re.source, get], { timeout: 8000 }).then(() => true, () => false);

  console.log('--- B. 命令 ---');
  check(await page.evaluate(() => !globalThis.KOMACUT_KARADA_POSES), '起動しただけでは、一覧を読まない');
  const s = await api('figure', { action: 'poses', query: 'スマッシュ' });
  check(s.ok && s.total === 3 && s.poses.some(p => p.id === SMASH && p.yaw === 60 && /ジャンピング/.test(p.name) && /jump/.test(p.nameEn)) && s.license === 'CC0-1.0' && await depth() === 0, 'poses：さがすと id・名前・向き・出典が返る（履歴は積まない）', J(s));
  const lim = await api('figure', { action: 'poses', category: 'yoga', limit: 5 });
  check(lim.ok && lim.poses.length === 5 && lim.total > 100 && lim.poses.every(p => p.category === 'yoga'), 'poses：分類と件数', J(lim));
  const a = await api('figure', { action: 'add', panelId: P[0], karadaPose: SMASH }), A = await layer(a.layerId);
  check(a.ok && J(A.pose.bones) === J(want) && A.preset === 'custom' && A.pose.camera.yaw === 60 && await depth() === 1, 'add：見本の向きで置く（undo 1段）', J({ a, A }));
  await api('figure', { action: 'set', layerId: a.layerId, preset: 'stand', pose: { camera: { yaw: 20 } } });
  const d = await depth(); await api('figure', { action: 'set', layerId: a.layerId, karadaPose: SMASH });
  check(J((await layer(a.layerId)).pose.bones) === J(want) && (await layer(a.layerId)).pose.camera.yaw === 20 && await depth() === d + 1, 'set：全身に当たり、カメラは保つ');
  await api('figure', { action: 'set', layerId: a.layerId, karadaPose: SMASH, karadaView: true });
  check((await layer(a.layerId)).pose.camera.yaw === 60, 'set：karadaView:true なら見本の向き');
  const d2 = await depth(), before = J(await layer(a.layerId)), f = await api('figure', { action: 'poseFile', layerId: a.layerId });
  check(f.ok && apart(bonesOf(f.poseFile).bones, want) < .5 && await depth() === d2, 'poseFile：Karada Pose の形で返す（読むだけ）', J(f));
  await api('figure', { action: 'set', layerId: a.layerId, facing: 'left' });
  const m = (await api('figure', { action: 'poseFile', layerId: a.layerId })).poseFile;
  check(['x', 'y', 'z', 'w'].every((_, i) => Math.abs(m.q.thighL[i] - [1, -1, -1, 1][i] * f.poseFile.q.thighR[i]) < 1e-4), 'poseFile：左右反転した人形は、見えているとおりに入れ替えて返す', J([m.q.thighL, f.poseFile.q.thighR]));
  await api('figure', { action: 'set', layerId: a.layerId, facing: 'right' });
  const d3 = await depth(), no = {};
  for (const [k, v] of Object.entries({ gone: { karadaPose: 'lib/0' }, both: { karadaPose: SMASH, preset: 'stand' }, view: { karadaPose: SMASH, karadaView: 'yes' } })) no[k] = (await api('figure', { action: 'set', layerId: a.layerId, ...v })).error?.code;
  for (const [k, v] of Object.entries({ query: { query: 5 }, cat: { category: 'x' }, limit: { limit: 0 } })) no[k] = (await api('figure', { action: 'poses', ...v })).error?.code;
  check(J(no) === J({ gone: 'POSE_NOT_FOUND', both: 'BAD_FIGURE', view: 'BAD_FIGURE', query: 'BAD_ARG', cat: 'BAD_ARG', limit: 'BAD_ARG' }) && await depth() === d3 && J(await layer(a.layerId)) === before, '違う id・一緒に渡せない項目・形の違う引数は断り、何も変えない', J(no));

  console.log('--- C. 画面 ---');
  await page.evaluate(id => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, a.layerId);
  await page.click('#fig-karada-open');
  check(await wait(/^1824件 · Karada Pose \(hanageruge \/ CC0-1\.0\)$/) && await page.locator('#fig-karada-n a').isVisible(), '「Karada Pose からさがす」で一覧が開き、件数と出典が見える', await count());
  check(await page.locator('#fig-karada-shelf [data-karada]').count() === 24, 'はじめは24件だけ並べる');
  await page.click('#fig-karada-shelf [data-karada-more]'); await nextFrames(page);
  check(await page.waitForFunction(() => document.querySelectorAll('#fig-karada-shelf [data-karada]').length === 48, null, { timeout: 5000 }).then(() => true, () => false), '「もっと見る」で続きが出る');
  await page.fill('#fig-karada-q', 'スマッシュ');
  check(await wait(/^3件/) && await page.locator('#fig-karada-shelf [data-karada-more]').count() === 0, '言葉でさがせる', await count());
  const drawn = await page.waitForFunction(() => [...document.querySelectorAll('#fig-karada-shelf canvas')].every(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; }), null, { timeout: 5000 }).then(() => true, () => false);
  check(drawn, '見本の絵が描かれる');
  await api('figure', { action: 'set', layerId: a.layerId, preset: 'stand', pose: { camera: { yaw: 0 } } });
  await page.click(`[data-karada="${SMASH}"]`); await page.waitForFunction(id => state.panels[0].layers.find(l => l.id === id).pose.camera.yaw === 60, a.layerId);
  check(J((await layer(a.layerId)).pose.bones) === J(want), '見本を押すと、選んでいる人形に見本の向きで当たる');
  await api('figure', { action: 'set', layerId: a.layerId, preset: 'stand', pose: { camera: { yaw: 0 } } });
  await page.uncheck('#fig-karada-view'); await page.click(`[data-karada="${SMASH}"]`); await page.waitForFunction(id => state.panels[0].layers.find(l => l.id === id).preset === 'custom', a.layerId);
  check((await layer(a.layerId)).pose.camera.yaw === 0, '「見本と同じ向きにする」を外すと、カメラは今のまま');
  await page.fill('#fig-karada-q', ''); await page.selectOption('#fig-karada-cat', 'dance');
  check(await wait(/^31件/), '分類で絞れる', await count());
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#fig-pose-save')]), out = path.join(TMP, 'back.json'); await file.saveAs(out);
  check(readPoseFile(fs.readFileSync(out, 'utf8')).ok && /保存しました/.test(await said()), '「Karada Pose 用に保存」でファイルができる', await said());

  console.log('--- D. 紙面に落とす ---');
  const drop = async (text, id, at) => {
    await page.evaluate(([t, id, at]) => {
      const c = $('stage'), i = state.panels.findIndex(p => p.id === id), b = i < 0 ? { x: 1, y: 1, w: 0, h: 0 } : bbox(panelShape(i)), r = c.getBoundingClientRect(), k = r.width / 1080;
      const d = new DataTransfer(); d.items.add(new File([t], 'pose.json', { type: 'application/json' })); $('msg').textContent = '';
      c.dispatchEvent(new DragEvent('drop', { dataTransfer: d, clientX: r.left + (b.x + b.w * at) * k, clientY: r.top + (b.y + b.h * .6) * k, bubbles: true, cancelable: true }));
    }, [text, id, at]);
    await page.waitForFunction(() => $('msg').textContent, null, { timeout: 5000 }).catch(() => {});
    await nextFrames(page);
  };
  const c0 = await figures(); await drop(J(saved[0].saved), P[1], .5);
  const now = await page.evaluate(() => state.panels[1].layers.find(l => l.kind === 'figure'));
  check((await figures()) === c0.replace(/^(\d+),0/, '$1,1') && now && apart(now.pose.bones, bonesOf(saved[0].saved).bones) < .5 && await page.evaluate(id => state.sel.i === 1 && state.selLayer === id, now?.id), 'コマに落とすと、そのポーズの人形が置かれて選ばれる', J([c0, await figures(), await said()]));
  const c1 = await figures(), d4 = await depth(); await drop(J(saved[1].saved), P[1], .5);
  check((await figures()) === c1 && apart((await layer(now.id)).pose.bones, bonesOf(saved[1].saved).bones) < .5 && await depth() === d4 + 1, '人形の上に落とすと、その人形に当たる（増えない・undo 1段）', J([c1, await figures(), await said()]));
  const d5 = await depth(); await drop(J(saved[0].saved), 'none', 0); const m1 = await said(); await drop('{x', P[2], .5); const m2 = await said();
  check(/コマの上に/.test(m1) && /読めません/.test(m2) && await depth() === d5 && (await figures()) === c1, 'コマの外・壊れたファイルは、理由を出して何も変えない', J([m1, m2]));
  await page.evaluate(() => I18N.set ? I18N.set('en') : setLang('en')); await page.click('#fig-karada-open').catch(() => {}); await nextFrames(page);
  const en = await page.evaluate(() => [$('fig-karada-open').textContent, $('fig-pose-save').textContent, $('fig-pose-save').title, $('fig-karada-q').placeholder, $('fig-karada-cat').textContent].join('|'));
  check(!/[ぁ-んァ-ヶ一-龠]/.test(en), '英語の画面では、足した文字も英語', en);
  check(!ext.length, 'よそのサイトへ通信しない', J(ext)); check(errs.length === 0, '画面の例外と警告が0件', J(errs));

  fs.copyFileSync(path.join(root, 'studio.html'), path.join(TMP, 'studio.html'));
  const alone = await open(pathToFileURL(path.join(TMP, 'studio.html')).href);
  const g = await alone.api('figure', { action: 'poses', query: 'x' });
  check(g.error?.code === 'POSE_LIBRARY_NOT_FOUND' && /karada-poses\.js/.test(g.error.hint), '一覧のファイルが無いときは、置き場所を案内して断る', J(g));

  console.log('--- E. koma serve・CLI・MCP ---');
  srv = createServer({ studio: path.join(root, 'studio.html') }); const http = srv.server || srv;
  await new Promise(r => http.listen(0, '127.0.0.1', r));
  const served = await open(`http://127.0.0.1:${http.address().port}/`), sr = await served.api('figure', { action: 'poses', query: 'スマッシュ' });
  check(sr.ok && sr.total === 3, 'koma serve の画面でもさがせる', J(sr));
} finally { await browser.close(); (srv?.server || srv)?.closeAllConnections?.(); (srv?.server || srv)?.close?.(); }
{
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-cli.json') };
  const cli = args => { try { return JSON.parse(execFileSync('node', [path.join(root, 'tools', 'src', 'cli.mjs'), 'call', 'figure', '--json', J(args)], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return JSON.parse(String(e.stdout) || '{}'); } };
  const c = cli({ action: 'add', panelId: 'p1', karadaPose: SMASH });
  check(c.ok && c.preset === 'custom', 'CLI：karadaPose で人形を置く', J(c));
  const env2 = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
  for (const k of Object.keys(env2)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env2[k];
  const client = new Client({ name: 'karada', version: '1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env: env2 }));
  try {
    const call = async args => JSON.parse((await client.callTool({ name: 'figure', arguments: args })).content.find(x => x.type === 'text').text);
    const s = await call({ action: 'poses', query: 'smash badminton', category: 'sports', limit: 3 }), a = await call({ action: 'add', panelId: 'p1', karadaPose: s.poses?.[0]?.id }), f = await call({ action: 'poseFile', layerId: a.layerId });
    check(s.ok && a.ok && f.ok && f.poseFile.format === 'pose-frame/1', 'MCP：さがす → 置く → Karada Pose の形で受け取る', J({ s, a, f }));
  } finally { await client.close(); }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
