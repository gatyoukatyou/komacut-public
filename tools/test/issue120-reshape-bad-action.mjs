/**
 * Issue #120（旧監査 #26 M-25）の回帰試験：reshapePanel が一覧にない action を頂点の編集として実行しない。
 *
 * 以前は action:"nonsense" に有効な panelId・points を添えると、BAD_ACTION ではなく ok:true が返り、
 * コマの形が変わって Undo も1段増えた（省いたときの頂点編集へ落ちていた）。
 *
 *   1. API：一覧にない値（文字列・空文字・null・数値・継承プロパティ名・'edit'）は BAD_ACTION。作品と Undo は変わらない
 *   2. API：action を省けば従来どおり頂点を編集する。一覧の action（move/scale/rotate/lock/add/delete）も通る
 *   3. CLI：別プロセスの作業ファイルでも、一覧にない値は断り、作業ファイルを変えない
 *   4. MCP：一覧にない値は断られ、作品は変わらない。省いたときの編集は通る
 *
 * 使い方: node tools/test/issue120-reshape-bad-action.mjs（要 Chromium）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StudioDriver } from '../src/driver.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CLI = path.join(ROOT, 'tools/src/cli.mjs');
const ACTIONS = ['add', 'delete', 'move', 'scale', 'rotate', 'lock'];
// 縦4コマ均等の1コマ目（上端から0.25）を 0.3 まで伸ばす形。省略時なら通ってしまう有効な編集
const POINTS = [[0, 0], [1, 0], [1, 0.3], [0, 0.3]];
const BAD = ['nonsense', 'remove', '', null, 1, 'toString', 'edit'];

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hinted = h => String(h).split('のいずれか')[0].split(' / ').map(x => x.trim());

delete process.env.KOMA_SERVER;
let d = null;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-issue120-'));
try {
  console.log('\n--- 1. API：一覧にない action は断る ---');
  d = await new StudioDriver({ session: false, actor: 'test:issue120' }).open();
  // Undo の段数は取れないので、「1回の Undo で戻る先」で確かめる。大オチ型 → 縦4コマ均等 の順に当てておけば、
  // 断った操作が Undo を積んでいなければ、1回の Undo で大オチ型へ戻る（積んでいれば縦4コマ均等に留まる）
  check((await d.call('applyTemplate', { templateId: 'v4ochi' })).ok === true, '前提：大オチ型を当てる');
  const specBase = await d.call('state', { format: 'spec' });
  check((await d.call('applyTemplate', { templateId: 'v4' })).ok === true, '前提：縦4コマ均等を当てる');
  const spec0 = await d.call('state', { format: 'spec' });
  for (const bad of BAD) {
    const r = await d.call('reshapePanel', { action: bad, panelId: 'p1', points: POINTS, link: false });
    const e = r.error || {};
    check(r.ok === false && e.code === 'BAD_ACTION', `action=${JSON.stringify(bad)} は BAD_ACTION`, JSON.stringify(r));
    check(same(hinted(e.hint), ACTIONS), `action=${JSON.stringify(bad)} の案内に一覧が出る`, e.hint);
  }
  check(same(await d.call('state', { format: 'spec' }), spec0), '断ったあと作品は変わらない');
  const undo1 = await d.call('undo', {});
  check(undo1.ok === true && same(await d.call('state', { format: 'spec' }), specBase),
        '断った操作は Undo を積まない（1回の Undo で大オチ型へ戻る）', JSON.stringify(undo1));
  await d.call('undo', { redo: true });
  check(same(await d.call('state', { format: 'spec' }), spec0), '前提：やり直して縦4コマ均等に戻る');

  console.log('\n--- 2. API：省けば従来どおり編集。一覧の action も通る ---');
  const edit = await d.call('reshapePanel', { panelId: 'p1', points: POINTS, link: false });
  const polyEdited = (await d.call('state', { detail: true })).panels[0].poly;
  check(edit.ok === true && same(polyEdited, POINTS), 'action を省くと頂点を編集する', JSON.stringify({ edit, polyEdited }));
  const moved = await d.call('reshapePanel', { action: 'move', panelId: 'p2', dx: 0, dy: 0.01 });
  check(moved.ok === true, 'move が通る', JSON.stringify(moved));
  check((await d.call('reshapePanel', { action: 'scale', panelId: 'p2', factor: 0.9 })).ok === true, 'scale が通る');
  check((await d.call('reshapePanel', { action: 'rotate', panelId: 'p2', angle: 3 })).ok === true, 'rotate が通る');
  check((await d.call('reshapePanel', { action: 'lock', panelId: 'p2', locked: false })).ok === true, 'lock が通る');
  const del = await d.call('reshapePanel', { action: 'delete', panelId: 'p4' });
  check(del.ok === true, 'delete が通る', JSON.stringify(del));
  const add = await d.call('reshapePanel', { action: 'add', shape: 'rect' });
  check(add.ok === true && typeof add.added === 'string', 'add が通る（消した跡の空きに足す）', JSON.stringify(add));
  await d.close(); d = null;

  console.log('\n--- 3. CLI：作業ファイルを変えない ---');
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, 'cli.json') };
  delete env.KOMA_SERVER;
  const cli = (...args) => {
    try { return JSON.parse(execFileSync('node', [CLI, ...args], { encoding: 'utf8', env }).match(/\{[\s\S]*\}/)[0]); }
    catch (e) { return JSON.parse(String(e.stdout).match(/\{[\s\S]*\}/)[0]); }
  };
  check(cli('call', 'applyTemplate', '--json', JSON.stringify({ templateId: 'v4' })).ok === true, '前提：CLI で縦4コマ均等を当てる');
  const saved0 = fs.readFileSync(env.KOMA_SESSION, 'utf8');
  const rc = cli('call', 'reshapePanel', '--json', JSON.stringify({ action: 'nonsense', panelId: 'p1', points: POINTS, link: false }));
  check(rc.ok === false && rc.error && rc.error.code === 'BAD_ACTION', 'CLI: 一覧にない action は BAD_ACTION', JSON.stringify(rc));
  check(fs.readFileSync(env.KOMA_SESSION, 'utf8') === saved0, 'CLI: 作業ファイルは変わらない');
  const ec = cli('call', 'reshapePanel', '--json', JSON.stringify({ panelId: 'p1', points: POINTS, link: false }));
  check(ec.ok === true && same(cli('state', '--detail').panels[0].poly, POINTS), 'CLI: action を省けば編集され、次のプロセスに残る', JSON.stringify(ec));

  console.log('\n--- 4. MCP：一覧にない action は断られ、作品は変わらない ---');
  const menv = { ...process.env, KOMA_SESSION: path.join(TMP, 'mcp.json') };
  for (const k of Object.keys(menv)) if (k.startsWith('KOMA_') && !['KOMA_SESSION', 'KOMA_CHROMIUM'].includes(k)) delete menv[k];
  const client = new Client({ name: 'koma-issue120', version: '1.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'tools/src/mcp.mjs')], env: menv }));
  const mcp = async (name, args = {}) => {
    try {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content || []).find(x => x.type === 'text');
      try { return { isError: !!res.isError, value: JSON.parse(text.text) }; }
      catch { return { isError: !!res.isError, value: null, text: text && text.text }; }
    } catch (e) { return { isError: true, thrown: String(e.message || e) }; }
  };
  try {
    check((await mcp('applyTemplate', { templateId: 'v4' })).value.ok === true, '前提：MCP で縦4コマ均等を当てる');
    const specM = (await mcp('state', { format: 'spec' })).value;
    const rm = await mcp('reshapePanel', { action: 'nonsense', panelId: 'p1', points: POINTS, link: false });
    check(rm.isError === true || (rm.value && rm.value.ok === false), 'MCP: 一覧にない action は断られる', JSON.stringify(rm));
    check(same((await mcp('state', { format: 'spec' })).value, specM), 'MCP: 作品は変わらない');
    const em = await mcp('reshapePanel', { panelId: 'p1', points: POINTS, link: false });
    check(em.value && em.value.ok === true, 'MCP: action を省けば編集できる', JSON.stringify(em));
  } finally {
    await client.close();
  }
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
} finally {
  if (d) await d.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
