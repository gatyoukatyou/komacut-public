/** 厳しい確かめの切り替え（test/lib/env.mjs：KOMACUT_STRICT と GITHUB_STEP_SUMMARY）の試験。ブラウザ不要。
 * 1. 既定（KOMACUT_STRICT 未指定・空・0・true）：STRICT は false。timingCheck は成否にかかわらず check を呼ばず NOTE を出し、
 *    GITHUB_STEP_SUMMARY があればそのファイルにも時間の NOTE を書き足す。
 * 2. KOMACUT_STRICT=1：STRICT は true。timingCheck は check を呼び（外れれば失敗になり）、GITHUB_STEP_SUMMARY に NOTE を書かない。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const envModUrl = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'env.mjs')).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-strict-env-'));
let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ' → ' + detail}`);
  if (!ok) failures++;
};

const PROBE = `
const { STRICT, timingCheck } = await import(process.env.ENV_MOD_URL);
const calls = [];
const logs = [];
const origLog = console.log;
console.log = (...a) => logs.push(a.join(' '));
const fakeCheck = (ok, name, detail = '') => { calls.push({ ok, name, detail }); };
timingCheck(fakeCheck, true, '速い描画', '{"ms":4.2}');
timingCheck(fakeCheck, false, '遅い描画', '{"ms":65.0}\\n2行目');
origLog(JSON.stringify({ STRICT, calls, logs }));
`;

function runProbe(extraEnv) {
  const env = { ...process.env };
  delete env.KOMACUT_STRICT;
  delete env.GITHUB_STEP_SUMMARY;
  Object.assign(env, extraEnv, { ENV_MOD_URL: envModUrl });
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', PROBE], { env, encoding: 'utf8' });
  return JSON.parse(out.trim());
}

try {
  // 1. 既定（未指定）＋ GITHUB_STEP_SUMMARY あり
  const sumDefault = path.join(tmp, 'summary-default.md');
  const rDefault = runProbe({ GITHUB_STEP_SUMMARY: sumDefault });
  check(rDefault.STRICT === false && rDefault.calls.length === 0,
    '既定（KOMACUT_STRICT 未指定）：STRICT は false で、timingCheck は check を呼ばない', JSON.stringify(rDefault));
  check(rDefault.logs.length === 2 && /^NOTE 速い描画（目安内）：/.test(rDefault.logs[0]) && /^NOTE 遅い描画（目安超え）：/.test(rDefault.logs[1]),
    '既定：目安内・目安超えの両方を NOTE の行として標準出力に出す', JSON.stringify(rDefault.logs));
  const sumText = fs.existsSync(sumDefault) ? fs.readFileSync(sumDefault, 'utf8') : '';
  const sumLines = sumText.trim().split('\n').filter(Boolean);
  check(sumLines.length === 2 && sumLines.every(l => l.startsWith('- `') && l.includes('NOTE ')) && !sumLines[1].includes('2行目\n'),
    '既定＋GITHUB_STEP_SUMMARY：時間の NOTE を1件1行の箇条書きで書き足す', sumText);

  // 2. 境界値（'1' 以外の値はすべて STRICT=false）
  for (const val of ['', '0', 'true', 'yes', '2']) {
    const r = runProbe({ KOMACUT_STRICT: val });
    check(r.STRICT === false && r.calls.length === 0, `KOMACUT_STRICT=${JSON.stringify(val)} は STRICT=false`, JSON.stringify(r));
  }

  // 3. KOMACUT_STRICT=1：check で合否を判定し、GITHUB_STEP_SUMMARY に NOTE は出さない
  const sumStrict = path.join(tmp, 'summary-strict.md');
  const rStrict = runProbe({ KOMACUT_STRICT: '1', GITHUB_STEP_SUMMARY: sumStrict });
  check(rStrict.STRICT === true && rStrict.calls.length === 2 && rStrict.calls[0].ok === true && rStrict.calls[1].ok === false && rStrict.logs.length === 0,
    'KOMACUT_STRICT=1：STRICT は true で、timingCheck は check に合否を渡す（NOTE は出さない）', JSON.stringify(rStrict));
  check(!fs.existsSync(sumStrict), 'KOMACUT_STRICT=1：GITHUB_STEP_SUMMARY に NOTE を書かない');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\nFAIL ${failures}` : '\nALL PASS');
process.exit(failures ? 1 : 0);
