/** 手順書（docs/workflow/recipes/ の agents.md・backgrounds.md・poses.md）に載せた命令が、書いたとおりに動くことの試験（W4）。
 * 手順書には「試して確かめたものだけを書く」（docs/workflow/design.md §3 ④）。アプリが変わって手順書が古くなったら、ここで落ちる。
 * 本物の MCP のクライアント（stdio）と CLI で、手順書の順番どおりに流す。
 * A. agents.md：シナリオ → ページ割り → 台詞と演出意図 → 背景 → ポーズ → 彩色 → 書き出し・保存
 * B. backgrounds.md：ストックに入れる（縮め方の指定）・層の順番（人形のあとに入れるとかぶさる→奥へ）・assetId:null・1枚だけ外す
 * C. poses.md：パックを読む・一覧・ライセンスの無いパック（licenseChecked）・表示が要るパックのクレジットの文の案・外す・断る場合
 * D. CLI：koma image・koma call（assets・setPanel・figure）
 * E. direction.md：テンプレートを当てる・ショットの大きさ（scale・y）・見上げる/見下ろす/体ごと傾ける・手前と奥・棚のポーズの名前
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/workflow-recipes.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-recipes-'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);
const recipe = name => fs.readFileSync(path.join(root, 'docs', 'workflow', 'recipes', name), 'utf8');
const py = (script, ...args) => execFileSync('python3', ['-I', '-c', script, ...args], { encoding: 'utf8' });
// 背景の絵（空色の地に地面・1200×800）
const bgPng = path.join(TMP, 'bg.png');
py(`import sys\nfrom PIL import Image, ImageDraw\nim=Image.new('RGB',(1200,800),(180,215,240)); ImageDraw.Draw(im).rectangle([0,560,1200,800],fill=(120,170,110)); im.save(sys.argv[1])`, bgPng);

const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-mcp.json') };
for (const k of Object.keys(env)) if (k.startsWith('KOMA_') && !['KOMA_CHROMIUM', 'KOMA_SESSION'].includes(k)) delete env[k];
const client = new Client({ name: 'workflow-recipes', version: '1.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools', 'src', 'mcp.mjs')], env, cwd: root }));
const call = async (name, args) => { const t = (await client.callTool({ name, arguments: args })).content.find(x => x.type === 'text').text; try { return JSON.parse(t); } catch (_) { return { raw: t }; } };
const layersOf = async i => (await call('state', { detail: true })).panels[i].layers.map(L => L.kind);
try {
  console.log('--- A. agents.md ---');
  {
    const doc = recipe('agents.md');
    check(['applyPlan {action:"scenario"', 'applyPlan {action:"layout"}', 'applyPlan {action:"apply"', 'setPanel {panelId:"p1", imagePath:"bg.png"}', 'figure {action:"packs", op:"add", packPath:', 'export {what:"colorkit"', 'export {what:"notesmd"'].every(s => doc.includes(s)), 'agents.md に、ここで流す命令が載っている');
    const sc = await call('applyPlan', { action: 'scenario', story: '# 第1話 はじめまして\n## 朝\n駅で転校生と出会う。\n## 放課後\n帰り道でもう一度会う。', pages: [{ summary: '朝、駅で転校生と出会う', panels: 4 }, { summary: '放課後、帰り道でもう一度会う', panels: 3 }] });
    const lay = await call('applyPlan', { action: 'layout' });
    const st = await call('state', { detail: true });
    check(sc.ok && sc.scenario?.rows === 2 && lay.ok && lay.pages === 2 && st.template === 'v4' && J(st.panels.map(p => p.id)) === J(['p1', 'p2', 'p3', 'p4']),
      '1. scenario → layout で2ページ。state で今のページのコマ（p1〜p4）とテンプレート（v4）', J({ sc, lay, t: st.template }));
    const ap = await call('applyPlan', { action: 'apply', template: st.template, panels: [
      { prompt: '朝の駅のホーム', lines: [{ kind: 'narration', text: '春。今日から二年生。' }], intent: { kind: 'establish', size: 'wide' } },
      { prompt: '', lines: [{ kind: 'bubble', text: 'おはよう！', speaker: 'ミナ' }], intent: { kind: 'talk', size: 'waist-up', who: ['ミナ'] } },
      { prompt: '', lines: [{ kind: 'bubble', text: '……だれ？', speaker: 'ソラ' }], intent: { kind: 'feel', size: 'face', who: ['ソラ'] } },
      { prompt: '', lines: [{ kind: 'bubble', text: '転校生のミナです', speaker: 'ミナ' }], intent: { kind: 'punch' } }] });
    const st2 = await call('state', { detail: true });
    check(ap.ok && ap.balloons === 4 && st2.panels[1].intent?.kind === 'talk' && J(st2.panels[1].intent.who) === J(['ミナ']), '2. apply で台詞（吹き出し4つ）と演出意図が入る', J(ap));
    const s1 = await call('setPanel', { panelId: 'p1', imagePath: bgPng });
    const a1 = await call('assets', { action: 'add', panelId: 'p1' });
    const s2 = await call('setPanel', { panelId: 'p2', assetId: a1.id });
    check(s1.ok && s1.hasImage && a1.ok && /^a\d+$/.test(a1.id) && s2.ok && s2.hasImage, '3. 背景：imagePath でコマ1 → assets add でストック（id）→ assetId でコマ2', J({ s1, a1, s2 }));
    const pk = await call('figure', { action: 'packs', op: 'add', packPath: 'docs/workflow/recipes/sample-pose-pack.json' });
    const f1 = await call('figure', { action: 'add', panelId: 'p2', packPose: { packId: 'pk1', poseId: 'wave' } });
    const f2 = await call('figure', { action: 'add', panelId: 'p1', preset: 'stand', scale: 60 });
    const f3 = await call('figure', { action: 'set', layerId: f1.layerId, pose: { camera: { preset: 'threeQuarter' } } });
    check(pk.ok && pk.packId === 'pk1' && f1.ok && f1.preset === 'custom' && f2.ok && f2.scale === 60 && f3.ok, '4. ポーズ：パックを読み（packPath は作業の場所からの相対パス）、パックのポーズ・棚のポーズで置き、斜めから見る', J({ pk: pk.packId, f1, f2, f3 }));
    check(J(await layersOf(0)) === J(['image', 'figure']) && J(await layersOf(1)) === J(['image', 'figure']), '背景を先に入れると、人形は背景の上に入る');
    const kit = path.join(TMP, 'kit.zip');
    const ck = await call('export', { what: 'colorkit', panelId: 'p2', aspect: '1:1', outPath: kit });
    const painted = path.join(TMP, 'painted.png');
    py(`import sys, zipfile, io\nfrom PIL import Image\nz=zipfile.ZipFile(sys.argv[1]); Image.open(io.BytesIO(z.read('line.png'))).convert('RGB').save(sys.argv[2])`, kit, painted);
    const back = await call('setPanel', { colorKit: { guide: ck.guide, imagePath: painted, blend: 'multiply' } });
    check(ck.ok && fs.existsSync(kit) && back.ok && back.panels?.[0]?.panelId === 'p2' && back.blend === 'multiply', '5. 彩色：export colorkit（outPath）→ 塗った絵のパスで setPanel colorKit', J({ ck: ck.ok, back }));
    const png = path.join(TMP, 'page1.png'), pdf = path.join(TMP, 'all.pdf'), md = path.join(TMP, 'notes.md');
    const e1 = await call('export', { what: 'png', outPath: png }), e2 = await call('export', { what: 'pdf', outPath: pdf }), e3 = await call('export', { what: 'notesmd', outPath: md });
    const cr = await call('setPage', { credit: '@作者　ポーズ：Komacut の見本のポーズ（CC0）' });
    check(e1.ok && e2.ok && e2.count === 2 && e3.ok && /ミナ/.test(fs.readFileSync(md, 'utf8')) && cr.ok, '6. 書き出し：PNG・全ページの PDF・打ち合わせのメモ（Markdown）・クレジット', J({ e1: e1.ok, e2, e3: e3.ok, cr: cr.ok }));
    const again = await call('export', { what: 'png', outPath: png }), over = await call('export', { what: 'png', outPath: png, overwrite: true });
    check(again.ok === false && over.ok, '同じ名前のファイルがあると断り、overwrite:true で上書きする', J(again));
    const work = path.join(TMP, 'work.json');
    const sv = await call('project', { action: 'save', outPath: work });
    const u1 = await call('undo', {}), r1 = await call('undo', { redo: true });
    const ld = await call('project', { action: 'load', imagePath: work });
    check(sv.ok && fs.existsSync(work) && u1.ok && r1.ok && ld.ok, 'undo・undo {redo:true}・project save（outPath）・load（imagePath）', J({ sv: sv.ok, u1, r1, ld: ld.ok }));
    const gt = await call('pages', { action: 'goto', index: 2 });
    check(gt.ok && (await call('state', {})).current === 2, 'pages {action:"goto", index:2} でほかのページを開く', J(gt));
    await call('pages', { action: 'goto', index: 1 });
  }

  console.log('--- B. backgrounds.md ---');
  {
    const doc = recipe('backgrounds.md');
    check(['assets {action:"add", panelId, maxDim:2048, format:"png"}', 'setPanel {panelId:"p3", layerAction:"move", layerId:"l20", to:0}', 'assetId:null'].every(s => doc.includes(s)), 'backgrounds.md に、ここで流す命令が載っている');
    const list = await call('assets', { action: 'list' });
    check(list.ok && list.assets?.[0]?.w === 1024 && list.assets[0].h === 683 && !('src' in list.assets[0]), 'ストックに入るとき長い辺が 1024px に縮む（既定）。一覧は中身を返さない', J(list.assets?.[0]));
    const big = await call('assets', { action: 'add', panelId: 'p1', maxDim: 2048, format: 'png' });
    check(big.ok && big.w === 1200 && big.fmt === 'png', 'maxDim:2048・format:"png" で縮めずに PNG で入る', J(big));
    const f = await call('figure', { action: 'add', panelId: 'p3', preset: 'point' });
    await call('setPanel', { panelId: 'p3', assetId: list.assets[0].id });
    const L1 = (await call('state', { detail: true })).panels[2].layers;
    check(J(L1.map(L => L.kind)) === J(['figure', 'image']), '人形のあとに入れた背景は、人形の上に入る', J(L1.map(L => L.kind)));
    const img = L1.find(L => L.kind === 'image');
    const mv = await call('setPanel', { panelId: 'p3', layerAction: 'move', layerId: img.id, to: 0 });
    check(mv.ok && J(await layersOf(2)) === J(['image', 'figure']), 'layerAction:"move"・to:0 で、背景をいちばん奥へ動かせる');
    await call('setPanel', { panelId: 'p3', assetId: list.assets[0].id });
    check(J(await layersOf(2)) === J(['image', 'figure', 'image']), 'assetId は呼ぶたびに画像の層を1枚足す（入れ替えではない）');
    const one = (await call('state', { detail: true })).panels[2].layers.filter(L => L.kind === 'image').pop();
    const del = await call('setPanel', { panelId: 'p3', layerAction: 'delete', layerId: one.id });
    check(del.ok && J(await layersOf(2)) === J(['image', 'figure']), 'layerAction:"delete" で1枚だけ外す');
    await call('setPanel', { panelId: 'p3', assetId: list.assets[0].id });
    const nul = await call('setPanel', { panelId: 'p3', assetId: null });
    check(nul.ok && J(await layersOf(2)) === J(['figure']), 'assetId:null はそのコマの画像の層を全部外す（人形は残る）');
    const sc = await call('setPanel', { panelId: 'p2', scale: 130, offsetX: -40 });
    const p2 = (await call('state', { detail: true })).panels[1];
    check(sc.ok && p2.scale === 130 && p2.offsetX === -40, 'scale（%）・offsetX（px）で大きさと位置を変える', J({ scale: p2.scale, offsetX: p2.offsetX }));
  }

  console.log('--- C. poses.md ---');
  {
    const doc = recipe('poses.md');
    const m = doc.match(/```json\n([\s\S]*?)\n```/);
    const ex = JSON.parse(m[1]);
    const r = await call('figure', { action: 'packs', op: 'add', pack: ex });
    check(r.ok && r.credit === 'ポーズ：作った人（CC BY 4.0）' && r.source === 'https://example.com/poses' && r.poses?.[0]?.poseId === 'lean-wall', 'poses.md の §1 の例のパックがそのまま読める（credit・source）', J(r));
    const st = await call('state', { detail: true });
    const fig = st.panels.flatMap(p => p.layers || []).find(L => L.kind === 'figure');
    const mine = await call('figure', { action: 'packs', op: 'add', pack: { format: 'komacut-pose-pack', version: 1, title: '自分のポーズ', license: 'CC0-1.0', poses: [{ id: 'mine', name: '今のポーズ', pose: fig.pose }] } });
    check(mine.ok && mine.skipped === 0, 'state {detail:true} の人形の pose を、そのまま poses の pose に入れて読める', J(mine));
    const set = await call('figure', { action: 'set', layerId: fig.id, packPose: { packId: r.packId, poseId: 'lean-wall' } });
    check(set.ok && set.preset === 'custom' && set.credit === 'ポーズ：作った人（CC BY 4.0）', 'packPose で当てると preset は custom、表示が要るパックは credit を返す', J(set));
    const nl = await call('figure', { action: 'packs', op: 'add', pack: { ...ex, title: 'ライセンス無し', license: undefined, credit: undefined } });
    const ok2 = await call('figure', { action: 'packs', op: 'add', pack: { ...ex, title: 'ライセンス無し', license: undefined, credit: undefined }, licenseChecked: true });
    check(nl.error?.code === 'POSE_PACK_NO_LICENSE' && ok2.ok, 'license の無いパックは POSE_PACK_NO_LICENSE、licenseChecked:true で読む', J(nl));
    const ls = await call('figure', { action: 'packs' }), rm = await call('figure', { action: 'packs', op: 'remove', packId: ok2.packId });
    check(ls.ok && ls.packs.length === 4 && rm.ok, 'packs（op を省くと list）・packs remove', J({ n: ls.packs?.length, rm }));
    const codes = {
      bad: (await call('figure', { action: 'packs', op: 'add', pack: { format: 'x' } })).error?.code,
      file: (await call('figure', { action: 'packs', op: 'add', packPath: path.join(TMP, 'none.json') })).error?.code,
      pose: (await call('figure', { action: 'set', layerId: fig.id, packPose: { packId: 'pk1', poseId: 'none' } })).error?.code,
      pack: (await call('figure', { action: 'packs', op: 'remove', packId: 'pk9' })).error?.code,
    };
    check(J(codes) === J({ bad: 'BAD_POSE_PACK', file: 'FILE_NOT_FOUND', pose: 'POSE_NOT_FOUND', pack: 'POSE_PACK_NOT_FOUND' }) && ['BAD_POSE_PACK', 'POSE_PACK_TOO_LARGE', 'POSE_PACK_LIMIT', 'POSE_PACK_NO_LICENSE', 'POSE_PACK_NOT_FOUND', 'POSE_NOT_FOUND', 'FILE_NOT_FOUND'].every(c => doc.includes('`' + c + '`')),
      '§5 の断られるときのコードが実際に返り、表に載っている', J(codes));
  }
  console.log('--- E. direction.md ---');
  {
    const doc = recipe('direction.md');
    const cmds = ['applyTemplate {templateId:"v4ochi"}',
      'figure {action:"add", panelId:"p2", preset:"stand", scale:230, y:178}',
      'figure {action:"add", panelId:"p3", preset:"stand", scale:400, y:468}',
      'figure {action:"add", panelId:"p1", preset:"stand", pose:{camera:{preset:"below", fov:60}}}',
      'figure {action:"add", panelId:"p2", preset:"stand", scale:80, pose:{camera:{preset:"above", fov:60}}}',
      'figure {action:"set", layerId:"l6", y:40}',
      'figure {action:"add", panelId:"p3", preset:"stand", pose:{bones:{hips:[0,0,0.1305,0.9914]}}}',
      'figure {action:"add", panelId:"p4", preset:"run"}',
      'figure {action:"add", panelId:"p3", preset:"point", scale:300, x:-260, y:420}',
      'figure {action:"add", panelId:"p3", preset:"shock", scale:60, x:250}',
      'export {what:"png", outPath:"page1.png"}', 'export {what:"notesmd", outPath:"notes.md"}'];
    check(cmds.every(s => doc.includes(s)), 'direction.md に、ここで流す命令が載っている', J(cmds.filter(s => !doc.includes(s))));
    const tpl = (await call('templates', {})).templates?.map(t => t.id) || [];
    const named = ['v4', 'v4ochi', 'v3big', 'hero3', 'bleed3', 'tachiB'];
    check(named.every(id => tpl.includes(id) && doc.includes('`' + id + '`')), '§2・冒頭に書いたテンプレートが templates にある', J({ tpl, named }));
    // 新しいページで、テンプレートを当ててから4コマ均等（目安を確かめた形）に戻す
    const pg = await call('pages', { action: 'add' });
    const t1 = await call('applyTemplate', { templateId: 'v4ochi' }), t2 = await call('applyTemplate', { templateId: 'v4' });
    const st = await call('state', { detail: true });
    const [p1, p2, p3, p4] = st.panels.map(p => p.id);
    const h = (st.panels[0].poly[2][1] - st.panels[0].poly[0][1]) * (st.page.h - st.page.margin * 2);
    check(pg.ok && t1.ok && t1.template === 'v4ochi' && t2.ok && st.template === 'v4' && st.panels.length === 4 && st.page.w === 1080 && st.page.h === 1920 && h > 430 && h < 470,
      'applyTemplate で大きいコマの形を当てられる。目安を確かめた形（1080×1920・v4）で、§3.1 の式の h が約 450px', J({ t1, t2, h, page: st.page }));
    const add = a => call('figure', { action: 'add', ...a });
    const waist = await add({ panelId: p2, preset: 'stand', scale: 230, y: 178 });
    const bust = await add({ panelId: p3, preset: 'stand', scale: 400, y: 468 });
    const full = await add({ panelId: p4, preset: 'stand' });
    check(waist.ok && waist.scale === 230 && waist.y === 178 && bust.ok && bust.scale === 400 && bust.y === 468 && full.ok && full.scale === 100 && Math.abs(full.y) < 40,
      '§3.1：y を渡すとその値のまま、省くと足元に合わせた値（0 の近く）になる', J({ waist, bust, full }));
    const top = await add({ panelId: p4, preset: 'stand', scale: 400 }), over = await add({ panelId: p4, preset: 'stand', scale: 401 });
    check(top.ok && top.scale === 400 && !over.ok && /400/.test(J(over)), '§6：scale の上限は 400（401 は断られる）', J({ top, over }));
    const low = await add({ panelId: p1, preset: 'stand', pose: { camera: { preset: 'below', fov: 60 } } });
    const high = await add({ panelId: p2, preset: 'stand', scale: 80, pose: { camera: { preset: 'above', fov: 60 } } });
    const fix = await call('figure', { action: 'set', layerId: high.layerId, y: 40 });
    const tilt = await add({ panelId: p3, preset: 'stand', pose: { bones: { hips: [0, 0, 0.1305, 0.9914] } } });
    const run = await add({ panelId: p4, preset: 'run' });
    const front = await add({ panelId: p3, preset: 'point', scale: 300, x: -260, y: 420 });
    const back = await add({ panelId: p3, preset: 'shock', scale: 60, x: 250 });
    const layer = id => (async () => (await call('state', { detail: true })).panels.flatMap(p => p.layers || []).find(L => L.id === id))();
    const [lowL, highL, tiltL] = [await layer(low.layerId), await layer(high.layerId), await layer(tilt.layerId)];
    const hip = tiltL?.pose?.bones?.hips || [];
    check(low.ok && J(lowL.pose.camera) === J({ preset: 'below', yaw: 0, pitch: -30, fov: 60 }) && high.ok && J(highL.pose.camera) === J({ preset: 'above', yaw: 0, pitch: 45, fov: 60 }),
      '§3.2：見上げる・見下ろすのカメラ（下から pitch -30・上から pitch 45・fov 60）', J({ low: lowL?.pose?.camera, high: highL?.pose?.camera }));
    check(high.y > 40 && fix.ok && highL.y === 40, '§3.2：見下ろしは足元に合わせた y が大きく出るので、set で y を小さくできる', J({ auto: high.y, fix }));
    check(tilt.ok && hip.length === 4 && Math.abs(hip[2] - 0.1305) < 1e-3 && Math.abs(hip[3] - 0.9914) < 1e-3, '§3.2：体ごと傾ける（腰の回転）がそのまま入る', J(hip));
    check(run.ok && front.ok && front.scale === 300 && front.x === -260 && front.y === 420 && back.ok && back.scale === 60 && back.x === 250,
      '§4：動きの途中のポーズ・手前に大きく奥に小さく（同じコマに2人）', J({ run, front, back }));
    const ids = ['run', 'jump', 'throw', 'slash', 'punch', 'kick', 'shock', 'look', 'point', 'stand'];
    const tried = [];
    for (const id of ids) tried.push((await call('figure', { action: 'add', panelId: p1, preset: id })).ok);
    check(tried.every(Boolean) && ids.every(id => doc.includes('`' + id + '`') || doc.includes(`preset:"${id}"`)), '§2・§3.3・§4 に書いた棚のポーズがどれも置ける', J(Object.fromEntries(ids.map((id, i) => [id, tried[i]]))));
    const png = path.join(TMP, 'direction.png'), md = path.join(TMP, 'direction.md');
    const e1 = await call('export', { what: 'png', outPath: png }), e2 = await call('export', { what: 'notesmd', outPath: md });
    check(e1.ok && fs.statSync(png).size > 0 && e2.ok && fs.statSync(md).size > 0, '§5：PNG と演出意図の一覧（notesmd）を書き出せる', J({ e1, e2 }));
  }
} finally { await client.close(); }

console.log('--- D. CLI ---');
{
  const CLI = path.join(root, 'tools', 'src', 'cli.mjs');
  const cenv = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-cli.json') };
  const cli = (...a) => { try { return JSON.parse(execFileSync('node', [CLI, ...a], { encoding: 'utf8', env: cenv, cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)[0]); } catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : { raw: String(e.stdout || '') }; } };
  const c1 = cli('image', '--panel', 'p1', '--file', bgPng);
  const c2 = cli('call', 'assets', '--json', J({ action: 'add', panelId: 'p1' }));
  const c3 = cli('call', 'setPanel', '--json', J({ panelId: 'p2', assetId: c2.id }));
  const c4 = cli('call', 'figure', '--json', J({ action: 'packs', op: 'add', packPath: 'docs/workflow/recipes/sample-pose-pack.json' }));
  check(c1.ok && c2.ok && /^a\d+$/.test(c2.id) && c3.ok && c3.hasImage && c4.ok && c4.packId === 'pk1', 'CLI：koma image --panel・koma call assets add・setPanel assetId・figure packs add（backgrounds.md・poses.md の例）', J({ c1: c1.ok, c2, c3: c3.ok, c4: c4.ok }));
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
