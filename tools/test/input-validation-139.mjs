/** 入力の検証・安全（#139 の 5）の回帰試験。
 * A. checkInputSize（core）：大きすぎる入力（合計・文字列・data URL・配列・深さ）を断る。ふつうの入力は通す
 * B. ドライバー（MCP・CLI の共通の入口）が、大きすぎる入力をブラウザへ渡す前に断る
 * C. listModels は、接続先が HTTPS（ローカル開発の localhost を除く）でなければ鍵を送らずに断る（#26 H-3）
 * D. setPage・applySpec は、ミゾ・余白・枠線・角丸を画面のスライダーと同じ範囲（RANGES）で確かめる
 * E. 読めない画像（壊れた data URL）は素材に入れない（IMAGE_DECODE_FAILED。undo も積まない）
 * F. CLI の --nomble は、知らない値（打ち間違い）を黙って「番号なし」にしない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/input-validation-139.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkInputSize, INPUT_LIMITS, listModels, validatePageNumbers, RANGES } from '../../src/core.mjs';
import { StudioDriver } from '../src/driver.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(root, 'tools/src/cli.mjs');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const code = r => r && r.ok === false ? (r.error ? r.error.code : r.code) : 'OK';   // core の検査は {ok,code} の形、API は {ok,error:{code}}

console.log('--- A. checkInputSize ---');
{
  const lim = { totalChars: 1000, dataChars: 500, strChars: 50, arrayLen: 5, depth: 4 };
  check(checkInputSize({ text: 'ふつうの台詞', n: 3, list: [1, 2] }, lim).ok, 'ふつうの入力は通す');
  check(code(checkInputSize({ text: 'x'.repeat(51) }, lim)) === 'INPUT_TOO_LARGE', '長すぎる文字列を断る');
  check(checkInputSize({ src: 'data:image/png;base64,' + 'A'.repeat(300) }, lim).ok, 'data URL は長い上限（dataChars）まで通す');
  check(code(checkInputSize({ src: 'data:image/png;base64,' + 'A'.repeat(600) }, lim)) === 'INPUT_TOO_LARGE', 'data URL も上限を超えれば断る');
  check(checkInputSize({ data: '{"v":4}' + ' '.repeat(300) }, lim).ok, '作業ファイルの本文（data）は長い上限まで通す');
  check(code(checkInputSize({ list: [1, 2, 3, 4, 5, 6] }, lim)) === 'INPUT_TOO_LARGE', '長すぎる配列を断る');
  check(code(checkInputSize({ a: { b: { c: { d: { e: 1 } } } } }, lim)) === 'INPUT_TOO_LARGE', '深すぎる入れ子を断る');
  check(code(checkInputSize({ a: 'x'.repeat(40), b: 'x'.repeat(40), c: Array(5).fill('y'.repeat(40)) }, { ...lim, totalChars: 200 })) === 'INPUT_TOO_LARGE', '合計が大きすぎれば断る');
  const loop = {}; loop.self = loop;
  check(code(checkInputSize(loop, lim)) === 'INPUT_TOO_LARGE', '循環した入力も落ちずに断る');
  const r = checkInputSize({ panels: [{ balloons: [{ text: 'x'.repeat(51) }] }] }, lim);
  check(/panels\[0\]\.balloons\[0\]\.text/.test(r.error && r.error.message), 'どこが大きすぎるかを示す', r.error && r.error.message);
  check(INPUT_LIMITS.arrayLen >= 2000 && INPUT_LIMITS.strChars >= 20000 && INPUT_LIMITS.dataChars > INPUT_LIMITS.strChars, '既定の上限は、ふつうの作業（手描きの点列・長い台詞・画像）を断らない');
}

console.log('--- C. listModels の接続先 ---');
{
  let fetched = [];
  const fetchImpl = async (u, init) => { fetched.push({ u: String(u), auth: init && init.headers && (init.headers.authorization || init.headers['x-api-key']) }); return new Response(JSON.stringify({ data: [{ id: 'm1' }] }), { status: 200 }); };
  for (const base of ['http://169.254.169.254/latest', 'http://example.com/v1', 'https://user:pw@example.com/v1', 'ftp://example.com']) {
    fetched = [];
    const r = await listModels({ kind: 'oai', base, key: 'SECRET' }, fetchImpl);
    check(code(r) === 'BAD_BASE' && fetched.length === 0, `断って鍵を送らない: ${base}`, JSON.stringify({ code: code(r), fetched: fetched.length }));
  }
  for (const base of ['https://api.example.com/v1', 'http://127.0.0.1:9999/v1', 'http://localhost:8080/v1']) {
    fetched = [];
    const r = await listModels({ kind: 'oai', base, key: 'SECRET' }, fetchImpl);
    check(r.ok && fetched.length === 1, `HTTPS と手元の開発は通す: ${base}`, JSON.stringify({ code: code(r), fetched: fetched.length }));
  }
}

console.log('--- D. ページの数値の範囲 ---');
{
  for (const k of ['gutter', 'margin', 'stroke', 'radius']) {
    const R = RANGES[k];
    check(validatePageNumbers({ [k]: R.min }).ok && validatePageNumbers({ [k]: R.max }).ok, `${k}: 範囲の端は通す`);
    check(code(validatePageNumbers({ [k]: R.max + 1 })) === 'BAD_PAGE_NUMBER' && code(validatePageNumbers({ [k]: -1 })) === 'BAD_PAGE_NUMBER'
      && code(validatePageNumbers({ [k]: NaN })) === 'BAD_PAGE_NUMBER' && code(validatePageNumbers({ [k]: '10' })) === 'BAD_PAGE_NUMBER', `${k}: 範囲外・数でないものは断る`);
  }
}

console.log('--- B. ドライバーの入口 ---');
let d;
try {
  d = await new StudioDriver({ session: false, actor: 'test:input-validation' }).open();
  await d.call('applyTemplate', { templateId: 'v4' });
  const st = await d.call('state', {});
  d.dirty = false;   // 前の applyTemplate で立った印を下ろして、断った呼び出しだけを見る
  let r = await d.call('balloon', { action: 'add', panelId: st.panels[0].id, type: 'bubble', text: 'x'.repeat(INPUT_LIMITS.strChars + 1) });
  const after = await d.call('state', { detail: true });
  check(code(r) === 'INPUT_TOO_LARGE' && after.balloons.length === 0, '長すぎる台詞はブラウザへ渡す前に断る（吹き出しは増えない）', code(r));
  check(d.dirty === false, '断った呼び出しでは作業ファイルに保存しない');
  r = await d.call('balloon', { action: 'add', panelId: st.panels[0].id, type: 'bubble', text: 'ふつうの台詞' });
  check(r.ok, 'ふつうの呼び出しは通す', code(r));
  r = await d.batch(Array.from({ length: INPUT_LIMITS.arrayLen + 1 }, () => ({ verb: 'state', args: {} })));
  check(code(r) === 'INPUT_TOO_LARGE', 'batch も同じ上限で断る', code(r));

  console.log('--- D. setPage・applySpec（実物） ---');
  r = await d.call('setPage', { gutter: RANGES.gutter.max + 1 });
  const st2 = await d.call('state', { format: 'spec' });
  check(code(r) === 'BAD_PAGE_NUMBER' && st2.spec.page.gutter === RANGES.gutter.def, 'setPage は範囲外のミゾを断り、作品を変えない', JSON.stringify({ code: code(r), gutter: st2.spec.page.gutter }));
  r = await d.call('setPage', { gutter: RANGES.gutter.max, margin: RANGES.margin.max });
  check(r.ok, '範囲の端は通す', code(r));
  r = await d.call('applySpec', { page: { shape: 'v', margin: RANGES.margin.max + 1 }, pages: [{ template: 'v4' }] });
  check(code(r) === 'BAD_PAGE_NUMBER', 'applySpec の page も同じ範囲で断る', code(r));

  console.log('--- E. 読めない画像は素材に入れない ---');
  const before = await d.call('assets', { action: 'list' });
  r = await d.call('assets', { action: 'add', src: 'data:image/png;base64,AAAA' });
  const after2 = await d.call('assets', { action: 'list' });
  check(code(r) === 'IMAGE_DECODE_FAILED', '読めない画像は IMAGE_DECODE_FAILED で断る', JSON.stringify(r).slice(0, 160));
  check((after2.items || after2.assets || []).length === (before.items || before.assets || []).length, '素材は増えない');
  const uBefore = await d.page.evaluate(() => undoStack.length);
  await d.call('assets', { action: 'add', src: 'data:image/png;base64,AAAA' });
  check(await d.page.evaluate(() => undoStack.length) === uBefore, '断るときは undo を積まない');
  r = await d.call('assets', { action: 'add', src: await d.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 4; c.height = 4; c.getContext('2d').fillRect(0, 0, 4, 4); return c.toDataURL('image/png'); }) });
  check(r.ok && !r.deduped, '読める画像は今までどおり入る', code(r));
} finally {
  if (d) await d.close({ save: false });
}

console.log('--- F. CLI の --nomble ---');
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-input-validation-'));
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-session.json') };
  delete env.KOMA_SERVER;
  const cli = (...args) => {
    try { return { exit: 0, out: JSON.parse(execFileSync('node', [CLI, ...args], { encoding: 'utf8', env }).match(/\{[\s\S]*\}/)[0]) }; }
    catch (e) { return { exit: e.status, out: JSON.parse(String(e.stdout).match(/\{[\s\S]*\}/)[0]) }; }
  };
  const typo = cli('export', '--what', 'pdf', '--out', path.join(TMP, 'a.pdf'), '--nomble', 'onn');
  check(typo.exit === 1 && code(typo.out) === 'BAD_NOMBLE' && !fs.existsSync(path.join(TMP, 'a.pdf')), '打ち間違いは断り、書き出さない', JSON.stringify({ exit: typo.exit, code: code(typo.out) }));
  const yes = cli('export', '--what', 'pdf', '--out', path.join(TMP, 'b.pdf'), '--nomble', 'yes');
  const no = cli('export', '--what', 'pdf', '--out', path.join(TMP, 'c.pdf'), '--nomble', 'no');
  check(yes.exit === 0 && no.exit === 0 && fs.existsSync(path.join(TMP, 'b.pdf')) && fs.existsSync(path.join(TMP, 'c.pdf')), 'yes・no も受け付ける', JSON.stringify({ yes: yes.exit, no: no.exit }));
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
