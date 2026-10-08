/** 書き出し先の検査（旧監査 M-17・Komacut #26）。
 * CLI・MCP の書き出しは、利用者や AI が指定したパスに書く。MCP の指示は、読み込んだ文書に紛れた文言で
 * 書き換えられることがあるので、次を確かめる（直す前は、どれも黙って書いていた）。
 * A. 拡張子：書き出す形式に合うものだけに書く（x.plist などは BAD_OUT_EXT で断り、ファイルを作らない）
 * B. 既にあるファイル：overwrite（CLI は --overwrite）を付けたときだけ上書きする（無いと OUT_EXISTS で、中身は変わらない）
 * C. リンク：リンクには書かない（リンクの先の、拡張子の違うファイルを作らない。overwrite を付けても）
 * D. 書き出し口すべて：MCP の export・素材の ZIP・作品ファイルの保存、CLI の export --out・spec --svg・spec --out・call project save
 * E. 漏れの防止：アプリが書き出せる形式（export の what）すべてに、拡張子の決まりがある
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/m17-outpath.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, '../src/cli.mjs');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-m17-'));
const P = n => path.join(TMP, n);
const env = { ...process.env, KOMA_SESSION: P('.koma-session.json') };
const cli = (...args) => {
  try { const o = execFileSync('node', [CLI, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }); return { status: 0, json: JSON.parse(o.match(/\{[\s\S]*\}/)[0]) }; }
  catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return { status: e.status, json: m ? JSON.parse(m[0]) : { raw: String(e.stdout || '') } }; }
};
const code = r => r && r.json ? (r.json.error && r.json.error.code) || (r.json.ok ? 'ok' : r.json.ok) : r;
const mcode = r => (r.error && r.error.code) || (r.ok ? 'ok' : String(r.ok));
const keep = (f, s) => { fs.writeFileSync(f, s); return f; };          // 既にあるファイル（中身で変わったかを見る）
const same = (f, s) => fs.existsSync(f) && fs.readFileSync(f, 'utf8') === s;

const spec = P('spec.json');
fs.writeFileSync(spec, JSON.stringify({ pages: [{ template: 'one' }] }));
const spec2 = P('spec2.json');
fs.writeFileSync(spec2, JSON.stringify({ pages: [{ template: 'one' }, { template: 'one' }] }));

try {
  console.log('--- CLI：spec --svg（ブラウザ無し） ---');
  {
    const r1 = cli('spec', spec, '--svg', P('frame.plist'));
    check(code(r1) === 'BAD_OUT_EXT' && !fs.existsSync(P('frame.plist')), 'A. spec --svg：拡張子が .svg でなければ断り、作らない', code(r1));
    const ex = keep(P('frame.svg'), 'OLD');
    const r2 = cli('spec', spec, '--svg', ex);
    check(code(r2) === 'OUT_EXISTS' && same(ex, 'OLD'), 'B. spec --svg：既にあるファイルは上書きしない', code(r2));
    const r3 = cli('spec', spec, '--svg', ex, '--overwrite');
    check(code(r3) === 'ok' && fs.readFileSync(ex, 'utf8').startsWith('<?xml'), 'B. spec --svg：--overwrite で上書きする', code(r3));
    const ex2 = keep(P('pages-02.svg'), 'OLD');
    const r4 = cli('spec', spec2, '--svg', P('pages.svg'));
    check(code(r4) === 'OUT_EXISTS' && same(ex2, 'OLD') && !fs.existsSync(P('pages-01.svg')), 'B. spec --svg（複数ページ）：1つでも既にあれば、どれも書かない', code(r4));
  }

  console.log('--- CLI：export --out・spec --out・call project save ---');
  {
    const r0 = cli('call', 'applySpec', '--json', JSON.stringify({ pages: [{ template: 'one' }] }));
    check(code(r0) === 'ok', '前提：作品を作る', code(r0));
    const r1 = cli('export', '--what', 'png', '--out', P('page.plist'));
    check(code(r1) === 'BAD_OUT_EXT' && !fs.existsSync(P('page.plist')), 'A. export --out：png を .plist には書かない', code(r1));
    const r2 = cli('export', '--what', 'pdf', '--out', P('book.png'));
    check(code(r2) === 'BAD_OUT_EXT' && !fs.existsSync(P('book.png')), 'A. export --out：pdf を .png には書かない', code(r2));
    const ex = keep(P('page.png'), 'OLD');
    const r3 = cli('export', '--what', 'png', '--out', ex);
    check(code(r3) === 'OUT_EXISTS' && same(ex, 'OLD'), 'B. export --out：既にあるファイルは上書きしない', code(r3));
    const r4 = cli('export', '--what', 'png', '--out', ex, '--overwrite');
    check(code(r4) === 'ok' && fs.readFileSync(ex).subarray(1, 4).toString() === 'PNG', 'B. export --out：--overwrite で上書きする', code(r4));
    const r5 = cli('export', '--what', 'png', '--out', P('PAGE2.PNG'));
    check(code(r5) === 'ok', 'A. 拡張子の大文字小文字は問わない', code(r5));
    const r6 = cli('spec', spec, '--out', P('spec-out.txt'));
    check(code(r6) === 'BAD_OUT_EXT' && !fs.existsSync(P('spec-out.txt')), 'A. spec --out：PNG を .txt には書かない', code(r6));
    const r7 = cli('call', 'project', '--json', JSON.stringify({ action: 'save', outPath: P('work.plist') }));
    check(code(r7) === 'BAD_OUT_EXT' && !fs.existsSync(P('work.plist')), 'A. call project save：作品ファイルは .json だけ', code(r7));
    const wj = keep(P('work.json'), 'OLD');
    const r8 = cli('call', 'project', '--json', JSON.stringify({ action: 'save', outPath: wj }));
    check(code(r8) === 'OUT_EXISTS' && same(wj, 'OLD'), 'B. call project save：既にあるファイルは上書きしない', code(r8));
    const r9 = cli('call', 'project', '--json', JSON.stringify({ action: 'save', outPath: wj, overwrite: true }));
    check(code(r9) === 'ok' && JSON.parse(fs.readFileSync(wj, 'utf8')).pages, 'B. call project save：overwrite:true で上書きする', code(r9));
  }

  console.log('--- MCP：export・assets zip・project save ---');
  const transport = new StdioClientTransport({ command: 'node', args: [path.resolve(HERE, '../src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: P('.koma-mcp.json') }, stderr: 'ignore' });
  const client = new Client({ name: 'm17-test', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
  try {
    await call('applySpec', { pages: [{ template: 'one' }] });
    const r1 = await call('export', { what: 'png', outPath: P('LaunchAgent.plist') });
    check(mcode(r1) === 'BAD_OUT_EXT' && !fs.existsSync(P('LaunchAgent.plist')), 'A. MCP export：png を .plist には書かない', mcode(r1));
    const r1d = await call('export', { what: 'png', outPath: P('dry.plist'), dryRun: true });
    check(mcode(r1d) === 'BAD_OUT_EXT', 'A. MCP export：dryRun でも拡張子を確かめる', mcode(r1d));
    const ex = keep(P('mcp.png'), 'OLD');
    const r2 = await call('export', { what: 'png', outPath: ex });
    check(mcode(r2) === 'OUT_EXISTS' && same(ex, 'OLD'), 'B. MCP export：既にあるファイルは上書きしない', mcode(r2));
    const r2d = await call('export', { what: 'png', outPath: ex, dryRun: true });
    check(mcode(r2d) === 'OUT_EXISTS', 'B. MCP export：dryRun でも既にあるファイルを知らせる', mcode(r2d));
    const r3 = await call('export', { what: 'png', outPath: ex, overwrite: true });
    check(mcode(r3) === 'ok' && fs.readFileSync(ex).subarray(1, 4).toString() === 'PNG', 'B. MCP export：overwrite:true で上書きする', mcode(r3));
    const r4 = await call('export', { what: 'png', inline: true, overwrite: true });
    check(mcode(r4) === 'ok', 'MCP export：outPath 無しの overwrite は無視する（断らない）', mcode(r4));
    // C. リンク：リンクの先（拡張子の違うファイル）を作らない
    const target = P('target.plist'), link = P('link.png');
    fs.symlinkSync(target, link);
    const r5 = await call('export', { what: 'png', outPath: link, overwrite: true });
    check(mcode(r5) === 'BAD_OUT_PATH' && !fs.existsSync(target), 'C. MCP export：リンクには書かない（overwrite を付けても）', mcode(r5));
    const r6 = await call('assets', { action: 'zip', outPath: P('stock.txt') });
    check(mcode(r6) === 'BAD_OUT_EXT' && !fs.existsSync(P('stock.txt')), 'A. MCP assets zip：.zip だけ', mcode(r6));
    const zx = keep(P('stock.zip'), 'OLD');
    const r7 = await call('assets', { action: 'zip', outPath: zx });
    check(mcode(r7) === 'OUT_EXISTS' && same(zx, 'OLD'), 'B. MCP assets zip：既にあるファイルは上書きしない', mcode(r7));
    const r8 = await call('project', { action: 'save', outPath: P('work.sh') });
    check(mcode(r8) === 'BAD_OUT_EXT' && !fs.existsSync(P('work.sh')), 'A. MCP project save：.json だけ', mcode(r8));
    const pj = keep(P('mcp-work.json'), 'OLD');
    const r9 = await call('project', { action: 'save', outPath: pj });
    check(mcode(r9) === 'OUT_EXISTS' && same(pj, 'OLD'), 'B. MCP project save：既にあるファイルは上書きしない', mcode(r9));
    const r10 = await call('project', { action: 'save', outPath: pj, overwrite: true });
    check(mcode(r10) === 'ok' && JSON.parse(fs.readFileSync(pj, 'utf8')).pages, 'B. MCP project save：overwrite:true で上書きする', mcode(r10));
  } finally { await client.close(); }

  console.log('--- E. 書き出せる形式すべてに、拡張子の決まりがある ---');
  {
    const d = cli('describe');
    const ex = (d.json.commands || []).find(c => c.name === 'export');
    const whats = [...String(ex && ex.args && ex.args.what || '').matchAll(/'([a-z0-9]+)'/g)].map(m => m[1]);
    const { OUT_EXT } = await import(path.resolve(HERE, '../src/outpath.mjs'));
    const missing = whats.filter(w => !OUT_EXT[w]);
    check(whats.length >= 10 && missing.length === 0, 'E. export の what すべてに拡張子の決まりがある', JSON.stringify({ whats: whats.length, missing }));
  }
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
