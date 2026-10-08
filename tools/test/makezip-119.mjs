/** makeZip の名前・重複・UTF-8・ZIP32 の上限（#119・#26 H-5）の回帰試験。
 * A. 安全でない名前（空・フォルダの区切り・親フォルダ・ドライブ名・制御文字・前後の空白・長すぎる）を、何も作らずに断る
 * B. 重複した名前（大文字小文字の違いだけも）を断る。中身が Uint8Array でなければ断る
 * C. 件数・大きさが ZIP32 に収まらなければ、大きなメモリを確保する前に断る
 * D. 作った ZIP を、別の読み手（Python の zipfile）で開ける：日本語の名前が正しく読め、UTF-8 の印が立ち、CRC が合う
 * E. 画面が作る ZIP（ページ・素材）も、今までどおりの名前で作れて、別の読み手で開ける
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/makezip-119.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { makeZip, zipNameProblem, ZIP_MAX_ENTRIES, ZIP_NAME_MAX_BYTES } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const bytes = s => new TextEncoder().encode(s);
const codeOf = fn => { try { fn(); return 'OK'; } catch (e) { return e.code || 'NO_CODE:' + e.message; } };

console.log('--- A. 安全でない名前 ---');
for (const name of ['', '../escape.txt', 'a/b.png', 'a\\b.png', 'C:evil.png', '.', '..', ' a.png', 'a.png ', 'a\u0000.png', 'x'.repeat(ZIP_NAME_MAX_BYTES + 1), null, 3])
  check(codeOf(() => makeZip([{ name, data: bytes('x') }])) === 'BAD_ZIP_NAME', `断る: ${JSON.stringify(typeof name === 'string' ? name.slice(0, 20) : name)}`);
check(zipNameProblem('page-01.png') === null && zipNameProblem('komacut-stock-a1.png') === null && zipNameProblem('frame-v4-1080x1920-koma1.png') === null
  && zipNameProblem('日本語の名前.png') === null && zipNameProblem('あ'.repeat(85)) === null, '画面が作る名前・日本語の名前は通す');

console.log('--- B. 重複・中身 ---');
check(codeOf(() => makeZip([{ name: '../escape.txt', data: bytes('1') }, { name: '../escape.txt', data: bytes('2') }])) === 'BAD_ZIP_NAME', 'Issue の再現（../escape.txt を2件）は名前で断る');
check(codeOf(() => makeZip([{ name: 'a.png', data: bytes('1') }, { name: 'a.png', data: bytes('2') }])) === 'DUP_ZIP_NAME', '同じ名前を断る');
check(codeOf(() => makeZip([{ name: 'A.png', data: bytes('1') }, { name: 'a.png', data: bytes('2') }])) === 'DUP_ZIP_NAME', '大文字小文字の違いだけの名前も重複として断る');
check(codeOf(() => makeZip([{ name: 'a.png', data: 'text' }])) === 'BAD_ZIP_DATA' && codeOf(() => makeZip('x')) === 'BAD_ZIP_DATA', '中身が Uint8Array でなければ断る');
check(codeOf(() => makeZip([])) === 'OK', '空の配列は空の ZIP を作れる');

console.log('--- C. ZIP32 の上限 ---');
{
  const tiny = new Uint8Array(0);
  const many = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({ name: `f${i}.txt`, data: tiny }));
  const t0 = Date.now();
  check(codeOf(() => makeZip(many)) === 'ZIP_TOO_LARGE' && Date.now() - t0 < 2000, '件数が 65535 を超えれば、作り始める前に断る');
  // 大きな配列を実際に確保せず、長さだけを大きく見せて上限の判定を確かめる
  const fake = new Uint8Array(1);
  Object.defineProperty(fake, 'length', { value: 0xFFFFFFFF + 1 });
  check(codeOf(() => makeZip([{ name: 'big.bin', data: fake }])) === 'ZIP_TOO_LARGE', '1件が 4GiB を超えれば断る（大きなメモリは確保しない）');
  const half = new Uint8Array(1);
  Object.defineProperty(half, 'length', { value: 0x80000000 });
  check(codeOf(() => makeZip([{ name: 'a.bin', data: half }, { name: 'b.bin', data: half }])) === 'ZIP_TOO_LARGE', '合計が 4GiB を超えれば断る');
}

console.log('--- D. 別の読み手で開ける ---');
const py = (() => { try { execFileSync('python3', ['-c', 'import zipfile']); return true; } catch (_) { return false; } })();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-makezip-'));
async function readZip(blobOrBytes) {
  const buf = Buffer.from(blobOrBytes instanceof Uint8Array ? blobOrBytes : new Uint8Array(await blobOrBytes.arrayBuffer()));
  const f = path.join(TMP, `z${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(f, buf);
  return JSON.parse(execFileSync('python3', ['-c', `
import zipfile, json, sys
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({ "bad": z.testzip(), "items": [{"name": i.filename, "utf8": bool(i.flag_bits & 0x800), "size": i.file_size, "data": z.read(i.filename).decode("utf-8", "replace")} for i in z.infolist()] }, ensure_ascii=False))
`, f], { encoding: 'utf8' }));
}
if (!py) console.log('SKIP python3 が無いため、別の読み手での確認を飛ばします');
else {
  const z = await readZip(makeZip([{ name: '日本語のページ.txt', data: bytes('こんにちは') }, { name: 'page-01.png', data: bytes('png') }]));
  check(z.bad === null, 'CRC が合う（testzip）');
  check(z.items.map(i => i.name).join(',') === '日本語のページ.txt,page-01.png', '日本語の名前が正しく読める', JSON.stringify(z.items.map(i => i.name)));
  check(z.items.every(i => i.utf8), 'UTF-8 の印（bit 11）が立っている');
  check(z.items[0].data === 'こんにちは' && z.items[0].size === bytes('こんにちは').length, '中身と大きさが合う');
}

console.log('--- E. 画面が作る ZIP ---');
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await (await browser.newContext({ locale: 'ja-JP' })).newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    await KomaAPI.call('pages', { action: 'add' });
    const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
    await KomaAPI.call('assets', { action: 'add', src: c.toDataURL('image/png') });
    const zip = await KomaAPI.call('export', { what: 'zip', inline: true });
    const stock = await KomaAPI.call('assets', { action: 'zip', inline: true });
    const frames = await KomaAPI.call('export', { what: 'frames', inline: true });
    return { zip: zip.dataUrl, stock: stock.dataUrl, frames: frames.dataUrl, codes: [zip.ok, stock.ok, frames.ok] };
  });
  check(r.codes.every(Boolean), 'ページ・素材・枠の ZIP を今までどおり作れる', JSON.stringify(r.codes));
  if (py) {
    const dec = u => Uint8Array.from(Buffer.from(u.split(',')[1], 'base64'));
    const zp = await readZip(dec(r.zip)), zs = await readZip(dec(r.stock)), zf = await readZip(dec(r.frames));
    check(zp.bad === null && zp.items.map(i => i.name).join(',') === 'page-01.png,page-02.png', 'ページの ZIP を別の読み手で開ける', JSON.stringify(zp.items.map(i => i.name)));
    check(zs.bad === null && zs.items.length === 1 && /^komacut-stock-.+\.png$/.test(zs.items[0].name), '素材の ZIP を別の読み手で開ける', JSON.stringify(zs.items.map(i => i.name)));
    check(zf.bad === null && zf.items.length === 4 && zf.items.every(i => /^frame-.+-koma\d\.png$/.test(i.name)), '枠の ZIP を別の読み手で開ける', JSON.stringify(zf.items.map(i => i.name)));
  }
  check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
