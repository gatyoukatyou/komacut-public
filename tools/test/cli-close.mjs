/** cli.mjs: 引数エラー時も 作品を保存し直さずブラウザ終了を通すこと。
 * 使い方: node tools/test/cli-close.mjs（要 Chromium）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CLI = path.join(ROOT, 'tools/src/cli.mjs');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-cli-close-'));
const SESSION = path.join(TMP, '.koma-session.json');
const env = { ...process.env, KOMA_SESSION: SESSION };
const run = (args) => {
  try {
    const out = execFileSync('node', [CLI, ...args], { encoding: 'utf8', env });
    return { status: 0, json: JSON.parse(out.match(/\{[\s\S]*\}/)[0]) };
  } catch (e) { return { status: e.status, json: JSON.parse(String(e.stdout).match(/\{[\s\S]*\}/)[0]) }; }
};

try {
  const ok = run(['call', 'applySpec', '--json', JSON.stringify({ pages: [{ template: 'one' }] })]);
  check(ok.status === 0 && fs.existsSync(SESSION), '前提：セッションが作られる');
  await new Promise(r => setTimeout(r, 300));
  const m0 = fs.statSync(SESSION).mtimeMs;
  await new Promise(r => setTimeout(r, 300));
  const bad = run(['call', 'state', '--json', '{oops']);
  check(bad.status === 1 && bad.json.error.code === 'BAD_JSON', '壊れた --json は BAD_JSON で exit 1', JSON.stringify(bad.json).slice(0, 120));
  check(fs.statSync(SESSION).mtimeMs === m0, '引数エラーでは作品ファイルを変更しない', `${m0}→${fs.statSync(SESSION).mtimeMs}`);
  const m1 = fs.statSync(SESSION).mtimeMs;
  await new Promise(r => setTimeout(r, 300));
  const unk = run(['frobnicates']);
  check(unk.status === 1 && unk.json.error.code === 'UNKNOWN_COMMAND', '不明コマンドは exit 1', JSON.stringify(unk.json).slice(0, 120));
  check(fs.statSync(SESSION).mtimeMs === m1, '不明コマンドでも作品ファイルを変更しない');

  console.log('\n--- state --json が通る ---');
  const spec = run(['state', '--json', JSON.stringify({ format: 'spec' })]);
  check(spec.status === 0 && spec.json.spec && Array.isArray(spec.json.spec.pages),
    'state --json format:spec が仕様を返す', JSON.stringify(spec.json).slice(0, 120));

  console.log('\n--- serve 関連（M-37） ---');
  const badPort = run(['serve', '--port', 'abc']);
  check(badPort.status === 1 && badPort.json.error.code === 'BAD_PORT', 'port 非数値は BAD_PORT', JSON.stringify(badPort.json).slice(0, 120));
  const net = await import('node:net');
  const holder = net.createServer();
  await new Promise(r => holder.listen(0, '127.0.0.1', r));
  const P = holder.address().port;
  const inuse = run(['serve', '--port', String(P)]);
  check(inuse.status === 1 && inuse.json.error.code === 'EADDRINUSE', '使用中ポートは EADDRINUSE', JSON.stringify(inuse.json).slice(0, 120));
  await new Promise(r => holder.close(r));
  const specFile = path.join(TMP, 's.json');
  fs.writeFileSync(specFile, JSON.stringify({ pages: [{ template: 'one' }] }));
  const svgBare = run(['spec', specFile, '--svg']);
  check(svgBare.status === 1 && svgBare.json.error.code === 'MISSING_ARG', '--svg 単独は保存先を要求', JSON.stringify(svgBare.json).slice(0, 120));
  // --open はスタブ opener で起動まで確認（実ブラウザは開かない）
  {
    const { spawn } = await import('node:child_process');
    const child = spawn('node', [CLI, 'serve', '--port', '0'], {
      env: { ...process.env, KOMA_SESSION: path.join(TMP, 'serve.json'), KOMA_OPEN_CMD: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let so = '';
    const started = await new Promise((resolve) => {
      const to = setTimeout(() => resolve(null), 10000);
      child.stdout.on('data', (c) => {
        so += c;
        try { resolve(JSON.parse(so.match(/\{[\s\S]*\}/)[0])); } catch (_) {}
      });
      child.on('exit', () => { clearTimeout(to); resolve(null); });
    });
    child.kill('SIGKILL');
    check(started && started.ok && /^http:\/\/127\.0\.0\.1:\d+$/.test(started.url) && started.token,
      '--open 付きで起動する', JSON.stringify(started).slice(0, 160));
  }
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
