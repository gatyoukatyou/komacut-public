/**
 * 決まった値から選ぶ引数（action・layerAction）の案内漏れを防ぐ試験。
 *
 * 一覧は src/studio.template.html の各コマンドの args に oneOf で1か所だけ書き、
 * describe の引数説明と BAD_ACTION の案内はそこから作る。この試験は外から見える3つが揃っていることを確かめる。
 *
 *   1. 一覧にない値を渡すと BAD_ACTION になり、案内に挙がる値が describe の一覧と同じ（順序も）
 *   2. そのとき作品・Undo は変わらない
 *   3. MCP に登録した引数の enum も同じ一覧
 *
 * 以前は、一覧に値を足してもエラー文の案内が手書きのまま取り残されていた
 * （pages の liftLayer/returnLayer、assets の generate ほか6つ、project の conflict）。
 *
 * 使い方: node tools/test/action-choices.mjs（要 Chromium）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StudioDriver } from '../src/driver.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const KEYS = ['action', 'layerAction'];
// 一覧の検査より前に弾かれないよう、コマを指す引数を添える。
// reshapePanel は、頂点の編集として通ってしまう形（有効なコマと points）を渡して、それでも断ることを確かめる（#120）
const CONTEXT = { setPanel: { panelId: 'p1' },
                  reshapePanel: { panelId: 'p1', points: [[0, 0], [1, 0], [1, 0.3], [0, 0.3]], link: false } };

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** describe の引数説明 "'a'|'b'（注記）" から一覧を取り出す */
const listOf = s => (String(s).match(/^'[^']+'(?:\|'[^']+')*/) || [''])[0].split('|').filter(Boolean).map(x => x.slice(1, -1));
/** 案内 "a / b のいずれかを指定してください…" から値を取り出す */
const hinted = h => String(h).split('のいずれか')[0].split(' / ').map(x => x.trim()).filter(Boolean);

async function mcpTools() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-action-choices-'));
  const env = { ...process.env, KOMA_SESSION: path.join(tmp, 'work.json') };
  delete env.KOMA_SERVER;
  const client = new Client({ name: 'koma-action-choices', version: '1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'tools/src/mcp.mjs')], env });
  try {
    await client.connect(transport);
    return (await client.listTools()).tools;   // ツール一覧だけならブラウザは起動しない
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

delete process.env.KOMA_SERVER;
let d = null;
try {
  d = await new StudioDriver({ session: false, actor: 'test:action-choices' }).open();
  const desc = (await d.call('describe', {})).commands;
  const targets = [];
  for (const c of desc) for (const key of KEYS) {
    const list = listOf(c.args && c.args[key]);
    if (list.length) targets.push({ verb: c.name, key, list });
  }
  // 数は書かない（足したときに試験を直さずに済むように）。少なくとも従来の8か所は拾えていること
  const found = targets.map(t => `${t.verb}.${t.key}`);
  check(['pages.action', 'setPanel.layerAction', 'reshapePanel.action', 'balloon.action', 'applyPlan.action',
         'project.action', 'aiStatus.action', 'assets.action'].every(x => found.includes(x)),
        'describe から選択肢のある引数を拾える', found.join(' '));

  console.log('\n--- 1・2. 一覧にない値は BAD_ACTION。案内は一覧と同じで、作品は変わらない ---');
  for (const { verb, key, list } of targets) {
    for (const bad of ['noSuchAction', 'toString']) {
      const before = await d.call('state', { format: 'spec' });
      const undoBefore = (await d.call('state', {})).undo;
      const r = await d.call(verb, { ...(CONTEXT[verb] || {}), [key]: bad });
      const e = r.error || {};
      check(r.ok === false && e.code === 'BAD_ACTION', `${verb} {${key}:"${bad}"} は BAD_ACTION`, JSON.stringify(r));
      check(same(hinted(e.hint), list), `${verb}.${key} の案内が定義の一覧と同じ`,
            `案内=[${hinted(e.hint)}] 定義=[${list}]`);
      check(String(e.message).includes(bad), `${verb}.${key} のエラー文に渡した値が出る`, e.message);
      check(same(await d.call('state', { format: 'spec' }), before) && same((await d.call('state', {})).undo, undoBefore),
            `${verb} {${key}:"${bad}"} で作品・Undo が変わらない`);
    }
  }

  console.log('\n--- 3. MCP の enum も同じ一覧 ---');
  const tools = Object.fromEntries((await mcpTools()).map(t => [t.name, t]));
  for (const { verb, key, list } of targets) {
    const en = tools[verb] && tools[verb].inputSchema && tools[verb].inputSchema.properties
      && tools[verb].inputSchema.properties[key] && tools[verb].inputSchema.properties[key].enum;
    check(Array.isArray(en) && same([...en].sort(), [...list].sort()), `MCP の ${verb}.${key} の enum が定義と同じ`,
          `MCP=[${en}] 定義=[${list}]`);
  }
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
} finally {
  if (d) await d.close();
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
