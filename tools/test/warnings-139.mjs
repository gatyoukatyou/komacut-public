/** 試験と文書（#139 の 7）の回帰試験。
 * A. 例外を黙って捨てない：製品のコード（画面・core・ツール）に空の catch と、何もしない .catch(()=>{}) が無い。
 *    捨てるときは理由を書く。起きるはずのない例外は softWarn（画面）・warnStderr（ツール）に流す
 * B. 試験の側：「例外0」を確かめる試験は、アプリの警告も同じ入れ物に集める（lib/page-errors.mjs）。
 *    何も確かめない check(true, …) が無い
 * C. 文書：AGENTS.md に古い記述（右カラムは3タブ・同梱の Chromium）が無い
 * D. 実画面：softWarn は console.warn に出して KOMA_WARNINGS に残す。
 *    AI のネーム一覧で、入力中の台詞欄が残ったまま並びが変わっても、台詞は同じコマに入り、警告も出ない
 *    （以前は古い番号で読んで例外になり、空の catch が黙って捨てていた。台詞も失われた）
 * E. 同期サーバー：作業ファイルがあるのに読めないとき、黙って空の作品から始めず、標準エラーに出す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/warnings-139.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { createServer } from '../src/server.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

console.log('--- A. 例外を黙って捨てない ---');
{
  const files = ['src/studio.template.html', 'src/core.mjs', 'tools/build.mjs',
    ...fs.readdirSync(path.join(root, 'tools/src')).filter(f => f.endsWith('.mjs')).map(f => 'tools/src/' + f),
    ...fs.readdirSync(path.join(root, 'tools')).filter(f => f.endsWith('.mjs')).map(f => 'tools/' + f)];
  const empty = [], swallow = [];
  for (const f of new Set(files)) {
    const src = read(f);
    for (const m of src.matchAll(/catch\s*(?:\(\s*\w*\s*\))?\s*\{\s*\}/g)) empty.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    for (const m of src.matchAll(/\.catch\(\s*\(?\w*\)?\s*=>\s*\{\s*\}\s*\)/g)) swallow.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
  }
  check(empty.length === 0, '製品のコードに空の catch が無い（捨てるなら理由を書く）', empty.slice(0, 5).join(' '));
  check(swallow.length === 0, '製品のコードに何もしない .catch(()=>{}) が無い', swallow.slice(0, 5).join(' '));
  const tpl = read('src/studio.template.html');
  const warns = (tpl.match(/softWarn\('/g) || []).length;
  check(/^function softWarn\(where, e\)\{/m.test(tpl) && warns >= 100, '起きるはずのない例外は softWarn に流す', `${warns} か所`);
  const driver = read('tools/src/driver.mjs');
  check(/export const warnStderr/.test(driver) && /warnStderr\('終了時の作業の保存'/.test(driver), 'ツールは標準エラーに出す（MCP では標準出力が通信路）');
}

console.log('--- B. 試験の側 ---');
{
  const tests = fs.readdirSync(path.join(root, 'tools/test')).filter(f => f.endsWith('.mjs'));
  const trivial = tests.filter(f => f !== 'warnings-139.mjs' && /check\(true\s*,/.test(read('tools/test/' + f)));   // この試験の説明文は除く
  check(trivial.length === 0, '何も確かめない check(true, …) が無い', trivial.join(','));
  // pageerror を入れ物に集めて「例外0」を確かめる試験は、警告も集める
  const raw = tests.filter(f => /\.on\('pageerror',\s*\(?\w+\)?\s*=>\s*\w+\.push\(/.test(read('tools/test/' + f)) &&
    !/collectAppWarnings\(|collectPageErrors\(/.test(read('tools/test/' + f)));
  const users = tests.filter(f => /collectPageErrors\(|collectAppWarnings\(/.test(read('tools/test/' + f)));
  check(raw.length === 0 && users.length >= 60, '「例外0」を確かめる試験は、アプリの警告も同じ入れ物に集める', `${users.length} 本` + (raw.length ? ' 漏れ: ' + raw.join(',') : ''));
}

console.log('--- C. 文書 ---');
{
  const agents = read('AGENTS.md');
  check(!/3タブ/.test(agents) && /openPalette/.test(agents), 'AGENTS.md：右カラムの3タブではなく、パレットの開き方を書く');
  check(!/ブラウザは同梱済み/.test(agents) && /KOMA_CHROMIUM/.test(agents), 'AGENTS.md：Chromium は KOMA_CHROMIUM で指定する（クラウドのパスだけを書かない）');
}

console.log('--- E. 同期サーバー ---');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-warn-'));   // 「ある」が読めない作業ファイル（ディレクトリ）
  const orig = process.stderr.write.bind(process.stderr);
  let err = '';
  process.stderr.write = (s, ...rest) => { err += String(s); return true; };
  try { createServer({ sessionFile: dir }); } finally { process.stderr.write = orig; fs.rmSync(dir, { recursive: true, force: true }); }
  check(/\[Komacut\] 作業ファイルを読めないため、空の作品から始めます/.test(err), '作業ファイルを読めないときは、黙って空の作品から始めない（標準エラーに出す）', err.trim().slice(0, 120));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- D. 実画面 ---');
  const d = await page.evaluate(() => {
    const before = KOMA_WARNINGS.length;
    softWarn('試験', new Error('わざと'));
    const got = KOMA_WARNINGS.slice(before);
    KOMA_WARNINGS.length = 0;
    return got;
  });
  await page.waitForTimeout(50);   // console のイベントが Node 側に届くのを待つ
  check(d.length === 1 && d[0].where === '試験' && d[0].message === 'わざと', 'softWarn は KOMA_WARNINGS に場所と内容を残す', JSON.stringify(d));
  check(errs.some(x => /^\[Komacut\] 試験: わざと/.test(x)), 'softWarn は console.warn にも出し、試験の入れ物に入る', errs.join(' / '));
  errs.length = 0;

  // AI のネーム一覧：2ページ目のコマの台詞欄に入力中（change の前）に、1ページ目を消す
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    await KomaAPI.call('pages', { action: 'add' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    await KomaAPI.call('project', { action: 'ui', mode: 'ai' });
  });
  const target = await page.evaluate(() => {
    const card = [...document.querySelectorAll('#ai-cards .aicard')].find(c => c.dataset.page === '1' && c.dataset.panel === '1');
    const ta = card.querySelector('textarea[data-field="line"]:not([data-balloon])') || card.querySelector('textarea[data-field="line"]');
    ta.focus();
    return { id: card.dataset.id, empty: !ta.dataset.balloon };
  });
  await page.keyboard.type('消えない台詞');
  await page.evaluate(() => KomaAPI.call('pages', { action: 'delete', index: 1 }));
  await page.waitForFunction(() => state.pages.some(pg => (pg.objects || []).some(o => o.text === '消えない台詞')), null, { timeout: 5000 }).catch(() => {});
  const r = await page.evaluate(id => {
    for (const pg of state.pages) for (const o of (pg.objects || []))
      if (o.text === '消えない台詞') return { panelId: pg.panels[o.panel] && pg.panels[o.panel].id, pages: state.pages.length, warnings: KOMA_WARNINGS.slice() };
    return { panelId: null, pages: state.pages.length, warnings: KOMA_WARNINGS.slice() };
  }, target.id);
  check(target.empty && r.pages === 1, '前提：台詞の無い欄に入力中に、前のページを消した', JSON.stringify({ target, pages: r.pages }));
  check(r.panelId === target.id, '入力中の台詞は、番号がずれても同じコマに入る（以前は失われた）', JSON.stringify({ want: target.id, got: r.panelId }));
  check(r.warnings.length === 0 && errs.length === 0, 'ネーム一覧の作り直しで警告も例外も出ない', JSON.stringify(r.warnings).slice(0, 200) + ' ' + errs.join(' / ').slice(0, 200));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
