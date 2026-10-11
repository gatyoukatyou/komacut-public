/** Issue #67 Round 2 — GUI専用機能の解禁・トークン効率（a〜e）。
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/issue67-round2.mjs
 * - a) aiStatus set → get に反映。apiKey は返り値に出ない（mask のみ）
 * - b) KOMA_AI_* 注入で assets generate が NO_API_KEY 以外の失敗（接続エラー）に変わる
 * - c) koma export --what gif --out がファイルを残す（Pillowあればフレーム数、無ければ stdlib）
 * - d) setPanel assetId で画像層が付き、data URL が返り値に出ない
 * - e) project save outPath がファイルを残し、返り値に画像が含まれない
 * ついで: log の args 要約、6動詞の要約返り値
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { StudioDriver } from '../src/driver.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
if (!process.env.KOMA_STUDIO) process.env.KOMA_STUDIO = path.join(ROOT, 'studio.html');
const CLI = path.join(ROOT, 'tools/src/cli.mjs');
const MCP = path.join(ROOT, 'tools/src/mcp.mjs');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-issue67r2-'));
const SESSION = path.join(TMP, '.koma-session.json');
const OLD_SESSION = process.env.KOMA_SESSION;
process.env.KOMA_SESSION = SESSION;
const OLD_AI = {};
for (const k of ['KOMA_AI_PROVIDER', 'KOMA_AI_MODEL', 'KOMA_AI_API_KEY', 'KOMA_AI_BASE']) {
  OLD_AI[k] = process.env[k];
  delete process.env[k];
}

const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==';
const cli = (args, env = {}) => JSON.parse(execFileSync('node', [CLI, ...args], {
  encoding: 'utf8', env: { ...process.env, ...env },
}).slice(0, 10000000).match(/\{[\s\S]*\}/)[0]);

let driver = null;
const openDriver = async (session = true) => {
  if (driver) { try { await driver.close({ save: false }); } catch (_) {} driver = null; }
  driver = new StudioDriver(session ? {} : { session: false });
  await driver.open();
  return driver;
};

try {
  console.log('\n--- a) aiStatus set/get（キーは mask のみ） ---');
  await openDriver(false);
  const g0 = await driver.call('aiStatus', {});
  check(g0.ok && g0.image && g0.image.configured === false, '初期は画像AI未設定', JSON.stringify(g0).slice(0, 160));
  const noWhich = await driver.call('aiStatus', { action: 'set', provider: 'google' });
  check(noWhich.ok === false && noWhich.error.code === 'MISSING_ARG', '接続項目に which 必須', JSON.stringify(noWhich).slice(0, 120));
  const badProv = await driver.call('aiStatus', { action: 'set', which: 'image', provider: 'nope' });
  check(badProv.ok === false && badProv.error.code === 'BAD_PROVIDER', '不明な提供元は拒否', JSON.stringify(badProv).slice(0, 120));
  const KEY = 'sk-test-key-9Z99';
  const s = await driver.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', model: 'dummy-m',
    apiKey: KEY, base: 'http://127.0.0.1:9', noText: false });
  check(s.ok && s.image.provider === 'compatible' && s.image.configured === true, 'set が反映される', JSON.stringify(s).slice(0, 200));
  check(!JSON.stringify(s).includes(KEY), 'set の返り値に生キーが出ない', JSON.stringify(s).slice(0, 200));
  check(typeof s.image.keyMask === 'string' && s.image.keyMask.endsWith('9Z99') && !s.image.keyMask.includes(KEY.slice(0, 8)),
    'mask だけ返す（末尾4文字）', JSON.stringify(s.image));
  const g1 = await driver.call('aiStatus', {});
  check(g1.image.provider === 'compatible' && g1.image.configured === true && !JSON.stringify(g1).includes(KEY),
    'get にも反映・生キーは出ない', JSON.stringify(g1.image));
  // 規則だけの set（which 不要）
  const sr = await driver.call('aiStatus', { action: 'set', keepTpl: false });
  check(sr.ok && sr.rules.keepLayout === false, '規則だけの set', JSON.stringify(sr.rules));
  // GUI と同じ保存先・同じ決まり。ドライバーは file:// で開くので、キーと接続先は記憶だけに持ち、保存しない（#234・#255）
  const stored = await driver.page.evaluate(() => localStorage.getItem('koma-ai') || '');
  check(stored.includes('compatible') && !stored.includes(KEY) && !stored.includes('127.0.0.1:9'), 'localStorage[koma-ai] に保存（GUIと同一。file:// ではキーと接続先を除く）', stored.slice(0, 120));

  console.log('\n--- b) KOMA_AI_* 注入（NO_API_KEY 以外の失敗に変わる） ---');
  process.env.KOMA_AI_PROVIDER = 'compatible';
  process.env.KOMA_AI_MODEL = 'dummy-m';
  process.env.KOMA_AI_API_KEY = 'env-injected-key';
  process.env.KOMA_AI_BASE = 'http://127.0.0.1:9';
  await openDriver(false);
  const gi = await driver.call('aiStatus', {});
  check(gi.image.configured === true && gi.image.provider === 'compatible', '環境変数から注入される', JSON.stringify(gi.image));
  const gen = await driver.call('assets', { action: 'generate', prompt: 'a cat' });
  check(gen.ok === false && gen.error.code !== 'NO_API_KEY' && gen.error.code !== 'NO_IMAGE_AI',
    'generate は接続エラー系（実呼び出しはしない）', JSON.stringify(gen).slice(0, 160));
  for (const k of Object.keys(OLD_AI)) {
    if (OLD_AI[k] === undefined) delete process.env[k]; else process.env[k] = OLD_AI[k];
  }

  console.log('\n--- c) koma export --what gif --out（実ファイル＋検証） ---');
  // 動く素材をブラウザ自作GIFで用意（framesToGif。Pillow不要の作成路）
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'v4' }] });
  const animSrc = await driver.page.evaluate(async ([a, b]) => (await framesToGif([a, b], 2, false)).src, [PNG1, PNG2]);
  check(typeof animSrc === 'string' && animSrc.startsWith('data:image/gif'), '自作アニメGIF', String(animSrc).slice(0, 40));
  fs.writeFileSync(path.join(TMP, 'anim.gif'), Buffer.from(animSrc.split(',')[1], 'base64'));
  await driver.close({ save: false }); driver = null;
  // CLI 経路で入れて出す（KOMA_SESSION を共有）
  fs.rmSync(SESSION, { force: true });
  const stInit = cli(['state']);
  const pid = stInit.panels[0].id;
  const put = cli(['image', '--panel', pid, '--file', path.join(TMP, 'anim.gif')]);
  check(put.ok !== false, 'koma image でGIFを入れる', JSON.stringify(put).slice(0, 120));
  const GIF_OUT = path.join(TMP, 'x.gif');
  const gout = cli(['export', '--what', 'gif', '--out', GIF_OUT]);
  check(gout.ok !== false && fs.existsSync(GIF_OUT) && fs.statSync(GIF_OUT).size > 0,
    'gif がファイルに残る', JSON.stringify(gout).slice(0, 160));
  // 検証：Pillow があればフレーム数、無ければ stdlib で最低限
  let verified = false, vDetail = '';
  try {
    const py = execFileSync('python3', ['-c',
      'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1])\nprint(json.dumps({"frames":getattr(im,"n_frames",1),"size":im.size}))',
      GIF_OUT], { encoding: 'utf8' });
    const pj = JSON.parse(py);
    verified = pj.frames >= 2; vDetail = py.trim();
  } catch (e) {
    const buf = fs.readFileSync(GIF_OUT);
    const magic = buf.slice(0, 6).toString();
    let frames = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 0x2c) frames++;
    verified = (magic === 'GIF89a' || magic === 'GIF87a') && buf[buf.length - 1] === 0x3b && frames >= 2;
    vDetail = `stdlib magic=${magic} frames~${frames} bytes=${buf.length}`;
  }
  check(verified, 'GIFに2コマ以上入っている', vDetail);
  // zip/mask/frames も CLI で出ること
  for (const w of ['zip', 'mask', 'frames', 'png', 'svg']) {
    // 形式ごとに別の名前にする（M-17：同じ名前には上書きの指定なしで書かない）
    const o = path.join(TMP, `x-${w}.${w === 'frames' ? 'zip' : w === 'svg' ? 'svg' : w === 'png' ? 'png' : w === 'mask' ? 'png' : 'zip'}`);
    const rr = cli(['export', '--what', w, '--out', o]);
    check(rr.ok !== false && fs.existsSync(o) && fs.statSync(o).size > 0, `export ${w} が出る`, `${o} ${fs.existsSync(o) ? fs.statSync(o).size : 0}B`);
  }

  console.log('\n--- d) setPanel assetId（data URLなし） ---');
  await openDriver();
  await driver.call('applySpec', { pages: [{ template: 'v4' }] });
  const add = await driver.call('assets', { action: 'add', src: PNG1, prompt: 'r2d' });
  check(add.ok && add.id, 'assets add', JSON.stringify(add).slice(0, 120));
  const dpid = (await driver.call('state')).panels[0].id;
  const sp = await driver.call('setPanel', { panelId: dpid, assetId: add.id });
  check(sp.ok && sp.hasImage === true, 'assetId で画像層が付く', JSON.stringify(sp));
  check(!JSON.stringify(sp).includes('base64'), '返り値に data URL が出ない', JSON.stringify(sp).slice(0, 160));
  const dst = await driver.call('state', { detail: true });
  const kinds = dst.panels[0].layers.map(L => L.kind).join(',');
  check(kinds.includes('image'), '画像層がある', kinds);
  const badA = await driver.call('setPanel', { panelId: dpid, assetId: 'nope' });
  check(badA.ok === false && badA.error.code === 'ASSET_NOT_FOUND', '無い素材は拒否', JSON.stringify(badA).slice(0, 120));

  console.log('\n--- e) project save outPath / load imagePath ---');
  await driver.call('setPanel', { panelId: dpid, imageDataUrl: PNG1, prompt: 'r2e' });
  const PROJ = path.join(TMP, 'work.koma.json');
  const psv = await driver.saveProjectTo(PROJ);
  check(psv.ok && fs.existsSync(PROJ), 'save outPath がファイルを残す', JSON.stringify(psv));
  // 返り値に画像が含まれない（driver 直呼びの戻り値を直接見る）
  const direct = await driver.call('project', { action: 'save' });
  check(typeof direct.data === 'string' && direct.data.includes('base64'), '前提：save 本文には画像が入る');
  check(!JSON.stringify(psv).includes('base64'), 'save outPath の返り値に画像が出ない');
  const parsed = JSON.parse(fs.readFileSync(PROJ, 'utf8'));
  check(parsed.pages && parsed.pages.length === 1, 'ファイルに作品が入る', `pages=${parsed.pages?.length}`);
  // 別ドライバで読み戻す
  await openDriver();
  const pld = await driver.loadProjectFrom(PROJ);
  check(pld.ok && pld.pages === 1, 'load imagePath で戻る', JSON.stringify(pld).slice(0, 160));
  const back = await driver.call('state', { detail: true });
  check(back.panels[0].prompt === 'r2e' && back.panels[0].hasImage === true, '内容が一致する');

  console.log('\n--- ついで: log 要約・6動詞の要約 ---');
  await driver.call('pages', { action: 'add' });
  await driver.call('assets', { action: 'list' });
  const lg = await driver.call('log', { limit: 5 });
  const padd = lg.entries.find(e => e.verb === 'pages');
  check(padd && padd.args && padd.args.action === 'add', 'log に args 要約', JSON.stringify(padd));
  const sSet = await driver.call('setPage', { gutter: 21 });
  check(sSet.ok && sSet.panels === undefined && sSet.balloons === undefined, 'setPage は要約', JSON.stringify(sSet).slice(0, 160));
  const sTpl = await driver.call('applyTemplate', { templateId: 'v4' });
  check(sTpl.ok && sTpl.template === 'v4' && typeof sTpl.panels === 'number', 'applyTemplate は要約', JSON.stringify(sTpl));
  const sPlan = await driver.call('applyPlan', { template: 'one', keepTemplate: false, panels: [{ prompt: 'a' }] });
  check(sPlan.ok && sPlan.panels === 1 && sPlan.balloons === 0, 'applyPlan は要約', JSON.stringify(sPlan));
  const sSpec = await driver.call('applySpec', { pages: [{ template: 'v4' }] });
  check(sSpec.ok && sSpec.pages === 1 && sSpec.panels === undefined, 'applySpec は要約', JSON.stringify(sSpec));

  console.log('\n--- MCP 経路: aiStatus set・project save/load ファイル経由 ---');
  const mSession = path.join(TMP, '.koma-mcp.json');
  fs.rmSync(mSession, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [MCP],
    env: { ...process.env, KOMA_SESSION: mSession } });
  const client = new Client({ name: 'issue67r2', version: '1.0.0' });
  await client.connect(transport);
  try {
    const j = r => JSON.parse(r.content[0].text);
    const ms = j(await client.callTool({ name: 'aiStatus', arguments: { action: 'set', which: 'text',
      provider: 'openai', model: 'gpt-x', apiKey: 'sk-mcp-ABCD' } }));
    check(ms.ok && ms.text.provider === 'openai' && !JSON.stringify(ms).includes('sk-mcp-ABCD'),
      'MCP aiStatus set（キー秘匿）', JSON.stringify(ms.text));
    await client.callTool({ name: 'applySpec', arguments: { pages: [{ template: 'v4' }] } });
    const mFile = path.join(TMP, 'mcp.koma.json');
    const msv = j(await client.callTool({ name: 'project', arguments: { action: 'save', outPath: mFile } }));
    check(msv.ok && msv.file === mFile && fs.existsSync(mFile) && !JSON.stringify(msv).includes('base64'),
      'MCP project save outPath', JSON.stringify(msv).slice(0, 160));
    const mld = j(await client.callTool({ name: 'project', arguments: { action: 'load', imagePath: mFile } }));
    check(mld.ok && mld.pages === 1, 'MCP project load imagePath', JSON.stringify(mld).slice(0, 120));
  } finally { await client.close(); }
} finally {
  try { if (driver) await driver.close({ save: false }); } catch (_) {}
  if (OLD_SESSION === undefined) delete process.env.KOMA_SESSION; else process.env.KOMA_SESSION = OLD_SESSION;
  for (const k of Object.keys(OLD_AI)) {
    if (OLD_AI[k] === undefined) delete process.env[k]; else process.env[k] = OLD_AI[k];
  }
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
