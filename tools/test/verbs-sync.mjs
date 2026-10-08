/**
 * 動詞の一覧が、実装の3箇所と期待値（lib/verbs.mjs）で一致していることを確かめる。
 *
 *   1. src/studio.template.html の KomaAPI（const V のキー）… 定義の正本
 *   2. tools/src/mcp.mjs が MCP に登録するツール（実際にサーバーを起動して listTools で読む）
 *   3. tools/src/driver.mjs の MUTATING（作業ファイルに保存が要る動詞）
 *
 * どれか1箇所だけを変えると落ちる。動詞を足す・消す・改名するときは3箇所と lib/verbs.mjs を揃えること。
 * ブラウザは起動しない（studio.html の生成漏れは他の試験の KomaAPI.verbs 比較で見つかる）。
 *
 * 使い方: node tools/test/verbs-sync.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { MUTATING } from '../src/driver.mjs';
import { VERBS, MUTATING_VERBS, VERB_COUNT, VERB_LIMIT } from './lib/verbs.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
const sorted = a => [...a].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const diff = (a, b) => `余分=[${a.filter(x => !b.includes(x))}] 不足=[${b.filter(x => !a.includes(x))}]`;

/** テンプレートの `const V = {` の直下（4字下げ）のキーを読む */
function templateVerbs() {
  const src = fs.readFileSync(path.join(ROOT, 'src/studio.template.html'), 'utf8');
  const start = src.indexOf('\n  const V = {\n');
  if (start < 0) throw new Error('src/studio.template.html に `  const V = {` が見つかりません');
  const end = src.indexOf('\n  };\n', start);
  if (end < 0) throw new Error('const V の終わり（`  };`）が見つかりません');
  const keys = [];
  for (const line of src.slice(start, end).split('\n')) {
    const m = line.match(/^    ([A-Za-z_$][\w$]*)\s*:\s*\{/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

async function mcpTools() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-verbs-sync-'));
  const env = { ...process.env, KOMA_SESSION: path.join(tmp, 'work.json') };
  delete env.KOMA_SERVER;
  const client = new Client({ name: 'koma-verbs-sync', version: '1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'tools/src/mcp.mjs')], env });
  try {
    await client.connect(transport);
    return (await client.listTools()).tools;   // ツール一覧だけならブラウザは起動しない
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

try {
  console.log('\n--- 期待値 ---');
  check(VERB_COUNT === VERBS.length && new Set(VERBS).size === VERB_COUNT, 'lib/verbs.mjs の一覧に重複がない', VERBS.join(' '));
  check(VERB_COUNT <= VERB_LIMIT, `動詞の数 ${VERB_COUNT} は上限 ${VERB_LIMIT} 以内`, String(VERB_COUNT));
  check(MUTATING_VERBS.every(v => VERBS.includes(v)), '保存が要る動詞は、すべて動詞一覧にある', diff(MUTATING_VERBS, VERBS));

  console.log('\n--- 1. src/studio.template.html（const V） ---');
  const tv = templateVerbs();
  check(tv.length === VERB_COUNT, `定義は ${VERB_COUNT} 個`, `${tv.length}: ${tv.join(' ')}`);
  check(JSON.stringify(tv) === JSON.stringify(VERBS), '定義の名前と順序が期待値どおり', diff(tv, VERBS) + ' 順序=' + tv.join(' '));

  console.log('\n--- 2. tools/src/mcp.mjs（MCP の登録） ---');
  const tools = await mcpTools();
  const names = tools.map(t => t.name);
  check(names.length === VERB_COUNT, `登録は ${VERB_COUNT} 個`, `${names.length}: ${names.join(' ')}`);
  check(same(names, VERBS), '登録したツール名が期待値どおり', diff(names, VERBS));
  check(same(names, tv), '登録したツール名がテンプレートの定義と一致', diff(names, tv));
  const noDoc = tools.filter(t => !t.description || !String(t.description).trim()).map(t => t.name);
  check(noDoc.length === 0, 'すべてのツールに説明（DOCS）がある', noDoc.join(' '));

  console.log('\n--- 3. tools/src/driver.mjs（MUTATING） ---');
  const mut = [...MUTATING];
  check(same(mut, MUTATING_VERBS), 'MUTATING が期待値どおり', diff(mut, MUTATING_VERBS));
  check(mut.every(v => tv.includes(v)), 'MUTATING の動詞はすべてテンプレートに定義がある', diff(mut, tv));
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
}

console.log(failures ? `\n${failures} 件失敗` : '\nすべて成功');
process.exit(failures ? 1 : 0);
