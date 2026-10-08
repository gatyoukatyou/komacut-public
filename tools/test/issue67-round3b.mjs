/** Issue #67 Round 3-B — #26 未修正群の回帰試験（M-10/M-18/M-19/M-21/M-22/M-36/M-38 他）。
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/issue67-round3b.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { StudioDriver } from '../src/driver.mjs';
import { createServer } from '../src/server.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
if (!process.env.KOMA_STUDIO) process.env.KOMA_STUDIO = path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-issue67r3b-'));
const SESSION = path.join(TMP, '.koma-session.json');
const OLD_SESSION = process.env.KOMA_SESSION;
process.env.KOMA_SESSION = SESSION;

let driver = null;
const openDriver = async (session = true) => {
  if (driver) { try { await driver.close({ save: false }); } catch (_) {} driver = null; }
  driver = new StudioDriver(session ? {} : { session: false });
  await driver.open();
  return driver;
};

try {
  console.log('\n--- M-10: 復元で外部URL画像を拒否 ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }] });
  const snap0 = (await driver.call('project', { action: 'save' })).data;
  const evil = JSON.parse(snap0);
  evil.pages[0].panels[0].layers.push({ id: 'lx', kind: 'image', src: 'https://evil.example/x.png' });
  const bad = await driver.call('project', { action: 'load', data: JSON.stringify(evil) });
  check(bad.ok === false && /外部URL/.test(bad.error.message), '外部URLは読みに行かず拒否', JSON.stringify(bad).slice(0, 200));
  const snap1 = (await driver.call('project', { action: 'save' })).data;
  check(snap1 === snap0, '拒否しても作品不変', `${snap0.length} vs ${snap1.length}`);
  console.log('\n--- M-18/M-19: 失敗で積まない・成功で1段だけ ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }] });
  const depth = () => driver.page.evaluate(() => ({ u: undoStack.length, r: redoStack.length }));
  const pid18 = (await driver.call('state')).panels[0].id;
  // 成功は1段だけ
  let d0 = await depth();
  await driver.call('balloon', { action:'add', panelId: pid18, type: 'bubble', text: 'm18' });
  let d1 = await depth();
  check(d1.u === d0.u + 1 && d1.r === 0, 'balloon add 成功で+1段', JSON.stringify({ d0, d1 }));
  await driver.call('undo', {});
  const gone = (await driver.call('state', { detail: true })).balloons.length;
  check(gone === 0, 'undo 1回で戻る（二重なし）', String(gone));
  // redo がある状態で失敗しても redo と深さが保たれる
  await driver.call('balloon', { action:'add', panelId: pid18, type: 'bubble', text: 'm18b' });
  await driver.call('undo', {});
  d0 = await depth();
  check(d0.r === 1, '前提：redo 1件', JSON.stringify(d0));
  const bad18 = await driver.call('setPage', { title: 123 });
  d1 = await depth();
  check(bad18.ok === false && d1.u === d0.u && d1.r === 1, '失敗で深さ・redo 不変', JSON.stringify({ bad: bad18.error?.code, d0, d1 }));
  const badT = await driver.call('applyTemplate', { templateId: 'nope' });
  const d2 = await depth();
  check(badT.ok === false && d2.u === d0.u && d2.r === 1, 'applyTemplate 失敗でも不変', JSON.stringify({ d0, d2 }));
  // pages add/delete も1段ずつ
  d0 = await depth();
  await driver.call('pages', { action: 'add' });
  d1 = await depth();
  check(d1.u === d0.u + 1, 'pages add で+1段', JSON.stringify({ d0, d1 }));
  await driver.call('pages', { action: 'delete', index: 2 });
  const d3 = await depth();
  check(d3.u === d1.u + 1, 'pages delete で+1段', JSON.stringify({ d1, d3 }));
  const badP = await driver.call('pages', { action: 'nonsense' });
  const d4 = await depth();
  check(badP.ok === false && d4.u === d3.u, 'pages 不正 action で不変', JSON.stringify({ d3, d4 }));
  // setPanel の部分反映なし（参照＋不正層の組み合わせ）
  const refBefore = (await driver.call('state')).panels[0].refAssets;
  const badS = await driver.call('setPanel', { panelId: pid18, refAssets: [], layers: [{ kind: 'image' }] });
  const refAfter = (await driver.call('state')).panels[0].refAssets;
  const d5 = await depth();
  check(badS.ok === false && JSON.stringify(refAfter) === JSON.stringify(refBefore) && d5.u === d4.u,
    'setPanel 失敗で参照・履歴とも不変', JSON.stringify({ code: badS.error?.code, d4, d5 }));
  console.log('\n--- M-21: setPage 数値の NaN/Infinity/負を拒否 ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }] });
  const g0 = (await driver.call('state')).page.gutter;
  const du0 = await driver.page.evaluate(() => undoStack.length);
  for (const [name, v] of [['NaN', NaN], ['Infinity', Infinity], ['負', -1], ['文字', 'x']]) {
    const r = await driver.call('setPage', { gutter: v });
    check(r.ok === false && r.error.code === 'BAD_PAGE_NUMBER', `gutter ${name} は拒否`, JSON.stringify(r).slice(0, 120));
  }
  const g1 = (await driver.call('state')).page.gutter;
  const du1 = await driver.page.evaluate(() => undoStack.length);
  check(g1 === g0 && du1 === du0, '拒否で値・履歴とも不変', `gutter ${g0}→${g1}`);
  check((await driver.call('setPage', { gutter: 0 })).ok, 'gutter 0 は有効');
  check((await driver.call('state')).page.gutter === 0, 'gutter 0 が反映される');
  const badSpec = await driver.call('applySpec', { page: { gutter: NaN }, pages: [{ template: 'one' }] });
  check(badSpec.ok === false && badSpec.error.code === 'BAD_PAGE_NUMBER', '仕様の NaN も拒否', JSON.stringify(badSpec).slice(0, 120));
  const flatSpec = await driver.call('applySpec', { page: { margin: 1000 }, pages: [{ template: 'one' }] });
  // #139 の 5 から、余白は画面のスライダーと同じ範囲（RANGES.margin）で先に確かめるので、範囲外として断られる
  check(flatSpec.ok === false && flatSpec.error.code === 'BAD_PAGE_NUMBER', '潰れる margin の仕様は拒否', JSON.stringify(flatSpec).slice(0, 140));
  console.log('\n--- M-22: pages index/to の非整数・範囲外は BAD_INDEX ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }, { template: 'one' }] });
  const cur0 = (await driver.call('state')).current;
  for (const [name, args] of [
    ['index 文字', { action: 'goto', index: 'x' }], ['index 小数', { action: 'goto', index: 1.5 }],
    ['index 0', { action: 'goto', index: 0 }], ['index NaN', { action: 'goto', index: NaN }],
    ['to 0', { action: 'move', index: 1, to: 0 }], ['to 小数', { action: 'move', index: 1, to: 1.5 }],
    ['delete 範囲外', { action: 'delete', index: 99 }],
  ]) {
    const r = await driver.call('pages', args);
    check(r.ok === false && r.error.code === 'BAD_INDEX', `${name} は BAD_INDEX`, JSON.stringify(r).slice(0, 120));
  }
  const st22 = await driver.call('state');
  check(st22.pages === 2 && st22.current === cur0 && Number.isInteger(st22.current),
    '拒否でページ数・現在位置不変（cur=NaN なし）', JSON.stringify({ pages: st22.pages, current: st22.current }));
  check((await driver.call('pages', { action: 'move', index: 1, to: 2 })).ok, '正常 move は通る');
  check((await driver.call('state')).current === 2, '移動が反映される');

  console.log('\n--- M-33: GUI テキスト入力も履歴に載る ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }] });
  const t33 = await driver.page.evaluate(() => {
    const out = {};
    const u0 = undoStack.length;
    state.sel = { kind: 'panel', i: 0 };
    const el = document.getElementById('p-prompt');
    el.value = 'a'; el.dispatchEvent(new Event('input', { bubbles: true }));
    el.value = 'ab'; el.dispatchEvent(new Event('input', { bubbles: true }));
    out.afterType = undoStack.length - u0;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.value = 'abc'; el.dispatchEvent(new Event('input', { bubbles: true }));
    out.afterRetype = undoStack.length - u0;
    return out;
  });
  check(t33.afterType === 1, '連打でも1段だけ', JSON.stringify(t33));
  check(t33.afterRetype === 2, '区切り直後はまた1段', JSON.stringify(t33));
  await driver.call('undo', {});
  const p33 = (await driver.call('state', { detail: true })).panels[0].prompt;
  check(p33 === 'ab', 'undo で区切り前に戻る', JSON.stringify(p33));

  console.log('\n--- M-32: 候補の読順は live と同じ帯込み判定 ---');
  await openDriver(false);
  // 帯の有無で読順が変わる幾何（帯なし: A,B,C / 帯あり: B,A,C）。見出し付きで組む
  const polys32 = [
    [[0.0008, 0.3204], [0.57, 0.3204], [0.57, 0.6533], [0.0008, 0.6533]],
    [[0.3223, 0.325], [0.84, 0.325], [0.84, 0.5832], [0.3223, 0.5832]],
    [[0.1939, 0.6392], [0.7033, 0.6392], [0.7033, 0.9416], [0.1939, 0.9416]],
  ];
  // この幾何は以前の帯の高さに合わせてある。#164 でこれから作るページは帯が低くなったので、以前の見た目（コマとの間 100）で組む
  await driver.call('applySpec', { pages: [{ template: 'v4', title: 'M32', showTitle: true, titleSpace: 100,
    panels: polys32.map((poly, k) => ({ poly, prompt: 'ABC'[k] })) }] });
  const order32 = (await driver.call('state', { detail: true })).panels.map(p => p.prompt).join(',');
  check(order32 === 'B,A,C', '帯込み判定の順で採用される', order32);
  const livePerm = await driver.page.evaluate(() => {
    const perm = readingPermutation(state.panels, pageBox(), state.rtl !== false);
    return perm.join(',');
  });
  check(livePerm === '0,1,2', '採用順は live の読順と一致する', livePerm);

  console.log('\n--- M-35: 書き出しの二重起動は BUSY ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }, { template: 'one' }] });
  const busy = await driver.page.evaluate(async () => {
    const [r1, r2] = await Promise.all([
      KomaAPI.call('export', { what: 'zip', inline: true }),
      KomaAPI.call('export', { what: 'zip', inline: true }),
    ]);
    return { r1ok: r1.ok, r2code: r2.ok === false ? r2.error.code : 'ok',
             cur: state.cur, pages: state.pages.length };
  });
  check(busy.r1ok === true && busy.r2code === 'BUSY', '2件目は BUSY で断る', JSON.stringify(busy));
  check(busy.cur === 0 && busy.pages === 2, '連打でも現在位置・ページ数不変', JSON.stringify({ cur: busy.cur, pages: busy.pages }));
  await openDriver(false);
  const sseErrs = await driver.page.evaluate(() => {
    const errs = [];
    try {
      syncOnMessage({ data: '{broken' });
      syncOnMessage({ data: '{"rev":"x"}' });
      syncOnMessage(null);
      syncOnMessage({ data: '{"rev":0}' });
    } catch (e) { errs.push(String((e && e.message) || e)); }
    return errs;
  });
  check(sseErrs.length === 0, '壊れた SSE 通知でも例外なし', sseErrs.join(';'));
  await driver.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', model: 'm', apiKey: 'x', base: 'http://127.0.0.1:9' });
  await driver.call('applySpec', { pages: [{ template: 'v4',
    panels: [{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }, { prompt: 'd' }] }] });
  await driver.page.evaluate(() => {
    // genOnePanel 自体を投げる化（内部catchの外＝loop側catchの試験）
    window.__origGenOne = genOnePanel;
    window.__n34 = 0;
    genOnePanel = async () => { window.__n34++; throw new Error('boom34'); };
  });
  const bs34 = await driver.call('assets', { action: 'batchStart' });
  check(bs34.ok && bs34.started === true, 'batch 開始', JSON.stringify(bs34).slice(0, 100));
  await driver.page.waitForFunction(() => !batchGen.running, null, { timeout: 60000, polling: 500 });
  const b34 = await driver.page.evaluate(() => ({ failed: batchGen.failed.length, done: batchGen.done.length,
    running: batchGen.running, genActive: GEN.active, panel: GEN.panel }));
  check(b34.failed === 4 && b34.done === 0, '例外は失敗記録（残りも続く）', JSON.stringify(b34));
  check(b34.running === false && b34.genActive === 0 && b34.panel === false, '旗は全部戻る', JSON.stringify(b34));
  const n34 = await driver.page.evaluate(() => window.__n34);
  check(n34 === 4, '全コマ試行した（途中で止まらない）', String(n34));
  await driver.page.evaluate(() => { genOnePanel = window.__origGenOne; });
  console.log('\n--- M-38: 固定sleepなし・dirty ずれなし ---');
  await openDriver();
  driver.dirty = false;
  await driver.call('setPage', { title: 123 });
  check(driver.dirty === false, '失敗した操作では dirty を立てない', String(driver.dirty));
  await driver.call('setPage', { title: 'm38' });
  check(driver.dirty === true, '成功したら dirty', String(driver.dirty));
  {
    const srv = createServer({ sessionFile: path.join(TMP, 'm38.json') });
    const addr = await srv.listen(0);
    process.env.KOMA_SERVER = `http://127.0.0.1:${addr.port}`;
    process.env.KOMA_SYNC_TOKEN = srv.token;
    try {
      const t0 = Date.now();
      const d = new StudioDriver();
      await d.open();
      check(Date.now() - t0 < 15000, '同期モードで開ける（固定待ちでも詰まらない）', `${Date.now() - t0}ms`);
      const sv0 = await d.saveSession();
      check(sv0.ok && sv0.skipped === true, '無変更の保存は待たずに skip', JSON.stringify(sv0));
      await d.call('setPage', { title: 'm38sync' });
      const sv1 = await d.saveSession();
      const srvRev = (await (await fetch(process.env.KOMA_SERVER + '/api/rev')).json()).rev;
      check(sv1.ok && d.dirty === false && srvRev >= 1, '変更は到達を待って保存', JSON.stringify({ sv1, srvRev }));
      await d.close({ save: false });
    } finally {
      delete process.env.KOMA_SERVER; delete process.env.KOMA_SYNC_TOKEN;
      await srv.close();
    }
  }
  {
    // 存在しない studio.html で起動失敗させ、後から実物を置く。
    // 恒久キャッシュがあると2回目も同じ失敗になる
    const missingStudio = path.join(TMP, 'missing-studio.html');
    const transport = new StdioClientTransport({ command: 'node',
      args: [path.join(ROOT, 'tools/src/mcp.mjs')],
      env: { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-m36.json'), KOMA_STUDIO: missingStudio } });
    const client = new Client({ name: 'm36-test', version: '1.0.0' });
    await client.connect(transport);
    try {
      const j = r => JSON.parse(r.content[0].text);
      const first = j(await client.callTool({ name: 'describe', arguments: {} }));
      check(first.ok === false, '初回 open 失敗はエラーを返す', JSON.stringify(first).slice(0, 120));
      fs.copyFileSync(path.join(ROOT, 'studio.html'), missingStudio);
      const second = j(await client.callTool({ name: 'describe', arguments: {} }));
      check(second.commands?.length === VERB_COUNT, '次は再接続して通る（恒久キャッシュなし）', `commands=${second.commands?.length}`);
    } finally { await client.close(); }
  }

  console.log('\n--- 小口: 生成既定値・ストックZIP ---');
  await openDriver(false);
  const gset = await driver.call('aiStatus', { action: 'set', stockDim: 2048, stockFmt: 'png', cutout: false });
  const gget = await driver.call('aiStatus', {});
  check(gset.ok && gget.gen.stockDim === 2048 && gget.gen.stockFmt === 'png' && gget.gen.cutout === false,
    '生成既定値を API で変えられる', JSON.stringify(gget.gen));
  check((await driver.call('aiStatus', { action: 'set', imageSize: 'xx' })).error?.code === 'BAD_IMAGE_SIZE',
    '不明な生成サイズは拒否');
  const PNGZ = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
  await driver.call('assets', { action: 'add', src: PNGZ, prompt: 'zz' });
  driver.dirty = false;
  const zip = await driver.call('assets', { action: 'zip', inline: true });
  check(zip.ok && zip.count === 1 && zip.fmt === 'zip' && typeof zip.dataUrl === 'string'
    && zip.dataUrl.startsWith('data:application/zip'),
    'zip は dataUrl 付き・他は小さく', `count=${zip.count} bytes=${zip.bytes}`);
  check(driver.dirty === false, 'zip は dirty にしない');
  const zipFile = path.join(TMP, 'stock.zip');
  const sz = await driver.saveAssetsZip(zipFile);
  check(sz.ok && fs.existsSync(zipFile) && fs.statSync(zipFile).size > 0, 'stock ZIP を保存', JSON.stringify({ ok: sz.ok, bytes: sz.bytes }));
} finally {
  try { if (driver) await driver.close({ save: false }); } catch (_) {}
  if (OLD_SESSION === undefined) delete process.env.KOMA_SESSION; else process.env.KOMA_SESSION = OLD_SESSION;
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
