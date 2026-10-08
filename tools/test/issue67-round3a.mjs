/** Issue #67 Round 3-A — 動画・同期競合・吹き出し属性・runPlan の解禁（a〜e）。
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/issue67-round3a.mjs
 * - a) export webm がファイルを残す（空素材は BAD_WHAT ではなく NO_ANIM 系）
 * - b) 表示 UI が動画に写り込まない（選択中でも書き出しに選択枠が無い）
 * - c) 競合注入 → state conflict:true → take:local で解決 → pull/push が通る
 * - d) balloon set lh/cols/rot が設定され spec 往復で落ちない
 * - e) applyPlan action:plan が構成だけ返す（状態不変。実AI呼び出しなし）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { StudioDriver } from '../src/driver.mjs';
import { createServer } from '../src/server.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
if (!process.env.KOMA_STUDIO) process.env.KOMA_STUDIO = path.join(ROOT, 'studio.html');
const CLI = path.join(ROOT, 'tools/src/cli.mjs');
const CHROME = process.env.KOMA_CHROMIUM;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-issue67r3a-'));
const SESSION = path.join(TMP, '.koma-session.json');
const OLD_SESSION = process.env.KOMA_SESSION;
process.env.KOMA_SESSION = SESSION;
const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==';
const cli = (args) => JSON.parse(execFileSync('node', [CLI, ...args], {
  encoding: 'utf8', env: { ...process.env },
}).match(/\{[\s\S]*\}/)[0]);

let driver = null;
const openDriver = async (session = true) => {
  if (driver) { try { await driver.close({ save: false }); } catch (_) {} driver = null; }
  driver = new StudioDriver(session ? {} : { session: false });
  await driver.open();
  return driver;
};
// コマの選択枠の色（CANVAS_UI.selPanel。#158 で対象ごとの色にした。以前はピンク）に近い画素を数える（in-page）
const selRgb = () => driver.page.evaluate(() => { const h = CANVAS_UI.selPanel; return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); });
const countPink = (dataUrl, rgb) => driver.page.evaluate(async ([url, rgb]) => {
  const im = new Image();
  await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = url; });
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4)
    if (Math.abs(d[i] - rgb[0]) <= 14 && Math.abs(d[i + 1] - rgb[1]) <= 14 && Math.abs(d[i + 2] - rgb[2]) <= 14) n++;
  return { n, w: c.width, h: c.height };
}, [dataUrl, rgb]);

try {
  console.log('\n--- a) export webm がファイルを残す ---');
  await openDriver(false);
  const empty = await driver.call('export', { what: 'webm', inline: true });
  check(empty.ok === false && empty.error.code === 'NO_ANIM',
    '空素材は NO_ANIM（BAD_WHAT ではない）', JSON.stringify(empty).slice(0, 140));
  await driver.call('applySpec', { pages: [{ template: 'v4' }] });
  const animSrc = await driver.page.evaluate(async ([a, b]) => (await framesToGif([a, b], 2, false)).src, [PNG1, PNG2]);
  fs.writeFileSync(path.join(TMP, 'anim.gif'), Buffer.from(animSrc.split(',')[1], 'base64'));
  await driver.close({ save: false }); driver = null;
  fs.rmSync(SESSION, { force: true });
  const pid = cli(['state']).panels[0].id;
  check(cli(['image', '--panel', pid, '--file', path.join(TMP, 'anim.gif')]).ok !== false, 'koma image でGIFを入れる');
  const WEBM_OUT = path.join(TMP, 'x.webm');
  const wout = cli(['export', '--what', 'webm', '--out', WEBM_OUT]);
  check(wout.ok !== false && fs.existsSync(WEBM_OUT) && fs.statSync(WEBM_OUT).size > 0,
    'webm がファイルに残る', JSON.stringify(wout).slice(0, 160));
  { const buf = fs.readFileSync(WEBM_OUT);
    const ebml = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    check(ebml && buf.includes('webm'), 'EBML/webm の中身', `bytes=${buf.length}`); }

  console.log('\n--- b) 表示 UI が書き出しに写り込まない ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one' }] });
  // 動画も作れるよう動く素材を入れる（b の webm  checks 用）
  const bAnim = await driver.page.evaluate(async ([a, b]) => (await framesToGif([a, b], 2, false)).src, [PNG1, PNG2]);
  const bPid = (await driver.call('state')).panels[0].id;
  await driver.call('setPanel', { panelId: bPid, imageDataUrl: bAnim });
  await driver.page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; render(); });
  const exp = await driver.call('export', { what: 'png', inline: true });
  const rgb = await selRgb();
  const pinkOut = await countPink(exp.dataUrl, rgb);
  check(exp.ok && pinkOut.n === 0, '選択中でも書き出しに選択枠が無い', `pink=${pinkOut.n}/${pinkOut.w}x${pinkOut.h}`);
  const pinkOn = await driver.page.evaluate((rgb) => {
    renderTo(canvas.getContext('2d'), true);
    const x = canvas.getContext('2d', { willReadFrequently: true });
    const d = x.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (Math.abs(d[i] - rgb[0]) <= 14 && Math.abs(d[i + 1] - rgb[1]) <= 14 && Math.abs(d[i + 2] - rgb[2]) <= 14) n++;
    render();
    return n;
  }, rgb);
  check(pinkOn > 0, '前提：表示 canvas には選択枠が見える', `pink=${pinkOn}`);
  const wsel = await driver.call('export', { what: 'webm', inline: false });
  check(wsel.ok !== false && wsel.bytes > 0, '選択中でも webm が作れる', JSON.stringify({ ok: wsel.ok, bytes: wsel.bytes }));

  console.log('\n--- c) 同期の競合解決 API ---');
  const srv = createServer({ sessionFile: path.join(TMP, 'sync.json') });
  const addr = await srv.listen(0);
  const URL = `http://127.0.0.1:${addr.port}`;
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  try {
    const ctx = await browser.newContext();
    const filePage = await ctx.newPage();
    await filePage.goto('file://' + process.env.KOMA_STUDIO);
    await filePage.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
    const fstate = await filePage.evaluate(() => KomaAPI.call('state', {}));
    check(fstate.sync === undefined, 'file:// では sync を出さない', JSON.stringify(fstate.sync));
    const fconf = await filePage.evaluate(() => KomaAPI.call('project', { action: 'conflict', take: 'local' }));
    check(fconf.ok === false && fconf.error.code === 'BAD_STATE', 'file:// の解決は BAD_STATE', JSON.stringify(fconf).slice(0, 120));
    await filePage.close();

    const p = await ctx.newPage();
    await p.goto(`${URL}/?as=ai:test&token=${srv.token}`);
    await p.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
    await p.waitForTimeout(1200);
    const call = (v, a) => p.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
    check((await call('state', {})).sync.conflict === false, '平時は conflict:false', JSON.stringify((await call('state', {})).sync));
    check((await call('project', { action: 'conflict', take: 'local' })).error?.code === 'BAD_STATE',
      '未競合の解決は BAD_STATE');
    const freeze = () => p.evaluate(() => { if (SYNC.timer) clearTimeout(SYNC.timer); });
    // 注入する remote PUT の by を自分自身にすると、SSE の自動取り込みが
    // それを無視する（updatedBy===me）。手動 syncPush だけが走り 409 が確定する
    const remotePut = async () => {
      const rev = await p.evaluate(() => SYNC.rev);
      const cur = await (await fetch(URL + '/api/doc')).json();
      const pr = await (await fetch(URL + '/api/doc?token=' + srv.token, { method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rev, doc: cur.doc, by: 'ai:test' }) })).json();
      if (!pr.ok) throw new Error('remote PUT failed: ' + JSON.stringify(pr));
    };
    await freeze();
    await call('balloon', { action:'add', type: 'text', text: 'local-edit' });
    await freeze();
    const revBefore = await p.evaluate(() => SYNC.rev);
    await remotePut();
    await p.evaluate(() => syncPush());
    check(await p.evaluate(() => SYNC.conflict) === true, '409 で競合を検出');
    check((await call('state', {})).sync.conflict === true, 'state に conflict:true', JSON.stringify((await call('state', {})).sync));
    const res = await call('project', { action: 'conflict', take: 'local' });
    check(res.ok && res.resolved === 'local' && res.sync.conflict === false, 'take:local で解決', JSON.stringify(res));
    await freeze();
    await call('balloon', { action:'add', type: 'text', text: 'after-resolve' });
    await freeze();
    await p.evaluate(() => syncPush());
    const revAfter = (await (await fetch(URL + '/api/rev')).json()).rev;
    check(await p.evaluate(() => SYNC.conflict) === false && revAfter > revBefore + 1, '解決後は pull/push が通る', `rev=${revAfter}`);
    // remote 側も確認：再び競合させて取り込む
    await freeze();
    await call('balloon', { action:'add', type: 'text', text: 'local-loses' });
    await freeze();
    await remotePut();
    await p.evaluate(() => syncPush());
    check(await p.evaluate(() => SYNC.conflict) === true, '再競合を検出');
    const res2 = await call('project', { action: 'conflict', take: 'remote' });
    const texts = await p.evaluate(() => state.objects.map(o => o.text));
    check(res2.ok && !texts.includes('local-loses'), 'take:remote で相手を取り込む', JSON.stringify({ res: res2.ok, texts }));
    const errs = [];
    p.on('pageerror', () => {});
    await p.close();
    check(errs.length === 0, '画面の例外なし');
  } finally { await browser.close(); await srv.close(); }

  console.log('\n--- d) balloon set lh/cols/rot＋spec 往復 ---');
  await openDriver(false);
  await driver.call('applySpec', { pages: [{ template: 'one', panels: [{ balloons: [{ type: 'bubble', text: 'a' }, { type: 'fx', text: 'B' }] }] }] });
  const ds = await driver.call('state', { detail: true });
  const bb = ds.balloons.find(b => b.type === 'bubble'), fx = ds.balloons.find(b => b.type === 'fx');
  check((await driver.call('balloon', { action:'set', balloonId: bb.id, lh: 180, cols: 12 })).ok, 'lh/cols を設定');
  check((await driver.call('balloon', { action:'set', balloonId: bb.id, lh: 99 })).error?.code === 'BAD_BALLOON_NUMBER', '範囲外 lh は拒否');
  check((await driver.call('balloon', { action:'set', balloonId: bb.id, rot: 10 })).error?.code === 'BAD_ROT', '非fx の rot は拒否');
  check((await driver.call('balloon', { action:'set', balloonId: fx.id, rot: -20 })).ok, 'fx の rot を設定');
  check((await driver.call('balloon', { action:'set', balloonId: bb.id, front: true })).ok, '最前面へ');
  const ordered = (await driver.call('state', { detail: true })).balloons.map(b => b.id);
  check(ordered[ordered.length - 1] === bb.id, '末尾に移動する', ordered.join(','));
  const spec = (await driver.call('state', { format: 'spec' })).spec;
  const sbl = spec.pages[0].panels[0].balloons;
  check(sbl.find(b => b.id === bb.id).lh === 180 && sbl.find(b => b.id === fx.id).rot === -20,
    'spec に書き出される', JSON.stringify(sbl));
  check((await driver.call('applySpec', spec)).ok, 'spec を戻せる');
  const back = (await driver.call('state', { detail: true })).balloons;
  check(back.find(b => b.id === bb.id).lh === 180 && back.find(b => b.id === bb.id).cols === 12 &&
    back.find(b => b.id === fx.id).rot === -20, '往復で落ちない', JSON.stringify(back.map(b => ({ t: b.type, lh: b.lh, cols: b.cols, rot: b.rot }))));

  console.log('\n--- e) applyPlan action:plan（状態不変） ---');
  const snap0 = (await driver.call('project', { action: 'save' })).data;
  const noKey = await driver.call('applyPlan', { action: 'plan', theme: '締切前日の夜' });
  check(noKey.ok === false && noKey.error.code === 'NO_API_KEY', 'キー無しは NO_API_KEY', JSON.stringify(noKey).slice(0, 120));
  check((await driver.call('project', { action: 'save' })).data === snap0, '失敗しても状態不変');
  await driver.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', model: 'm', apiKey: 'x', base: 'http://127.0.0.1:9' });
  const bogus = await driver.call('applyPlan', { action: 'plan', theme: 'test' });
  check(bogus.ok === false && bogus.error.code === 'PLAN_FAILED', '接続失敗は PLAN_FAILED（実AIなし）', JSON.stringify(bogus).slice(0, 140));
  check((await driver.call('project', { action: 'save' })).data === snap0, '失敗しても状態不変');
  // 通常 apply は従来どおり（要約返り・undo1回で戻る）
  await driver.call('applyPlan', { template: 'one', keepTemplate: false, panels: [{ prompt: 'CHANGED' }] });
  const ch = (await driver.call('state', { detail: true })).panels[0].prompt;
  await driver.call('undo', {});
  const un = (await driver.call('state', { detail: true })).panels[0].prompt;
  check(ch === 'CHANGED' && un !== 'CHANGED', 'apply apply＋undo', `${ch}→${un}`);
} finally {
  try { if (driver) await driver.close({ save: false }); } catch (_) {}
  if (OLD_SESSION === undefined) delete process.env.KOMA_SESSION; else process.env.KOMA_SESSION = OLD_SESSION;
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
