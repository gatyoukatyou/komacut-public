/** 作品ファイルの先の版との互換（1.2.0 から）。
 * 1.0.0・1.1.0 は配置しておらず、利用者の手元にあるのは 0.1.0-beta.27 だけ。次の版で作品の項目が増えたときの守りとして、
 * 1.2.0 からは、作品の一番上の段にある知らない項目を消さずに残し、自分より新しい版で保存された作品を開いたら知らせる。
 * A. 版の番号の比べ方（compareAppVersion）
 * B. 保存した作品に、保存した版（appVersion）と形式（v）が入る
 * C. 一番上の段の知らない項目は、開く→編集→保存・元に戻すのあとも、そのまま残る。__proto__ という名前の項目も普通の項目として残し、
 *    ほかのオブジェクトに影響しない。項目の中の文字は画面に出さない（HTML として動かない）。別の作品を開くと残さない
 * D. 古い形の一番上の項目（tpl・panels・objects）は、知らない項目として残さない（今の形に移して保存する）
 * E. 新しい版（appVersion が新しい・形式 v が新しい）で保存された作品を開くと、操作層の結果に NEWER_VERSION と savedWith、
 *    画面の「作業ファイルを開く」に知らせ（日本語・英語）。同じ版・古い版・版の無い作品・読めない版では知らせない
 * F. 配布サイト版の起動時の復元でも、新しい版で保存された作品なら知らせる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/work-forward-compat.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';
import { nextFrames } from './lib/wait.mjs';
import { compareAppVersion, APP_VERSION, WORK_FORMAT_VERSION } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 1200)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);
const NEWER = /この版より新しい Komacut（9\.0\.0）で保存されています。この版で上書きすると、一部が消えるかもしれません。/;

console.log('--- A. 版の番号の比べ方 ---');
{
  const table = [['1.2.0', '1.1.2', 1], ['1.1.2', '1.2.0', -1], ['1.2.0', '1.2.0', 0], ['1.2.0', '1.2.0-beta.3', 1], ['1.2.0-beta.3', '1.2.0', -1],
    ['0.1.0-beta.27', '1.2.0', -1], ['1.10.0', '1.9.9', 1], ['9.0.0', '1.2.0', 1], ['abc', '1.2.0', null], [undefined, '1.2.0', null], ['1.2', '1.2.0', null], [3, '1.2.0', null]];
  const bad = table.filter(([a, b, w]) => compareAppVersion(a, b) !== w).map(([a, b, w]) => `${a} vs ${b}: ${compareAppVersion(a, b)}（期待 ${w}）`);
  check(!bad.length, '新しい・同じ・古い・読めないを見分ける（1.10.0 ＞ 1.9.9、-beta の付いた版は付かない同じ番号より古い）', J(bad));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);
  const save = () => page.evaluate(async () => JSON.parse((await KomaAPI.call('project', { action: 'save' })).data));
  const load = d => page.evaluate(async s => KomaAPI.call('project', { action: 'load', data: s }), typeof d === 'string' ? d : JSON.stringify(d));
  await page.evaluate(() => KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: '元の作品' }));
  const base = await save();

  console.log('--- B. 保存した版と形式 ---');
  check(base.appVersion === APP_VERSION && base.v === WORK_FORMAT_VERSION, `保存した作品に appVersion（${APP_VERSION}）と v（${WORK_FORMAT_VERSION}）が入る`, J({ appVersion: base.appVersion, v: base.v }));

  console.log('--- C. 一番上の段の知らない項目を残す ---');
  {
    const extra = { futureFeature: { kind: 'x', list: [1, 2, { deep: true }] }, futureText: '<img src=x onerror="window.__pwned=1">', futureNull: null };
    // __proto__ は JSON の文字のまま足す（JS のオブジェクトに書くと、その場で項目にならない）
    const json = JSON.stringify({ ...base, ...extra }).replace(/}$/, ',"__proto__":{"polluted":"yes"}}');
    const r = await load(json);
    check(r.ok && !(r.warnings || []).some(w => w.code === 'NEWER_VERSION') && !r.savedWith, '知らない項目のある同じ版の作品は、知らせずに開く', J(r));
    await page.evaluate(() => KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: '足した台詞' }));
    const raw = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    const s1 = JSON.parse(raw);
    const own = Object.prototype.hasOwnProperty.call(s1, '__proto__');
    check(J(s1.futureFeature) === J(extra.futureFeature) && s1.futureText === extra.futureText && s1.futureNull === null && own && J(s1['__proto__']) === J({ polluted: 'yes' }),
      '編集して保存しても、知らない項目（オブジェクト・文字・null・__proto__ という名前の項目）がそのまま残る', raw.slice(-300));
    check(s1.pages[0].objects.some(o => o.text === '足した台詞') && s1.appVersion === APP_VERSION, '編集した中身も保存され、保存した版は今の版になる');
    const safe = await page.evaluate(() => ({ polluted: ({}).polluted, pwned: window.__pwned, img: !!document.querySelector('img[src="x"]') }));
    check(safe.polluted === undefined && safe.pwned === undefined && !safe.img, '__proto__ の項目はほかのオブジェクトに影響せず、項目の中の文字は画面で HTML として動かない', J(safe));
    await page.evaluate(() => KomaAPI.call('undo'));
    const s2 = await save();
    check(!s2.pages[0].objects.some(o => o.text === '足した台詞') && J(s2.futureFeature) === J(extra.futureFeature), '元に戻したあとも、知らない項目は残る', J(Object.keys(s2)));
    await load(base);
    const s3 = await save();
    check(!('futureFeature' in s3) && !('futureText' in s3) && !Object.prototype.hasOwnProperty.call(s3, '__proto__'), '知らない項目の無い別の作品を開くと、前の作品の項目は残さない', J(Object.keys(s3)));
  }

  console.log('--- D. 古い形の一番上の項目は残さない ---');
  {
    const old = { ...base, tpl: base.pages[0].tpl, panels: base.pages[0].panels, objects: base.pages[0].objects };
    delete old.pages; delete old.appVersion; old.v = 2;
    const r = await load(old);
    const s = await save();
    check(r.ok && s.pages.length === 1 && !('tpl' in s) && !('panels' in s) && !('objects' in s) && s.pages[0].objects.some(o => o.text === '元の作品'),
      '1ページだけの古い形（tpl・panels・objects）は今の形に移し、古い項目は残さない', J({ ok: r.ok, keys: Object.keys(s) }));
  }

  console.log('--- E. 新しい版で保存された作品を開いたら知らせる ---');
  {
    const cases = [['新しい版（9.0.0）', { appVersion: '9.0.0' }, '9.0.0'], ['新しい形式（v7・版なし）', { v: WORK_FORMAT_VERSION + 1, appVersion: undefined }, 'v7'],
      ['同じ版', { appVersion: APP_VERSION }, null], ['古い版（1.1.2）', { appVersion: '1.1.2' }, null], ['-beta の付いた同じ番号', { appVersion: APP_VERSION + '-beta.1' }, null],
      ['版の無い作品（beta.27 まで）', { appVersion: undefined }, null], ['読めない版', { appVersion: 'abc' }, null]];
    const got = [];
    for (const [label, patch, want] of cases) {
      const d = { ...base, ...patch }; if (patch.appVersion === undefined) delete d.appVersion;
      const r = await load(d);
      const w = (r.warnings || []).find(x => x.code === 'NEWER_VERSION');
      const ok = r.ok && (want ? !!w && w.message.includes(`Komacut（${want}）`) && r.savedWith && (r.savedWith.appVersion || 'v' + r.savedWith.v) === want : !w && !r.savedWith);
      if (!ok) got.push({ label, r });
    }
    check(!got.length, '操作層：新しい版・新しい形式なら warnings に NEWER_VERSION と savedWith。同じ版・古い版・-beta・版なし・読めない版では知らせない', J(got));
    // 画面の「作業ファイルを開く」（ダウンロード版では選ぶ画面の代わりに入力欄から開く）
    const openFile = async d => {
      await page.evaluate(() => { document.getElementById('msg').textContent = ''; });
      await page.setInputFiles('#work-file-input', { name: 'newer.koma.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(d)) });
      // 出た文は、待つのと同時に受け取る。あとから読むと、遅い実行機では初回の案内（iconModeHint）に上書きされていることがある
      const shown = await page.waitForFunction(() => {
        const s = document.getElementById('msg').textContent;
        return /作業ファイルを開きました|Opened the work file|work file/i.test(s) && s;
      });
      return shown.jsonValue();
    };
    const m1 = await openFile({ ...base, appVersion: '9.0.0' });
    check(NEWER.test(m1), '画面：新しい版の作品を開くと「上書きすると一部が消えるかもしれません」と知らせる', m1);
    const m2 = await openFile({ ...base });
    check(!/この版より新しい/.test(m2), '画面：同じ版の作品では知らせない', m2);
    await page.evaluate(() => setLang('en')); await nextFrames(page, 2);
    const m3 = await openFile({ ...base, appVersion: '9.0.0' });
    check(/saved with a newer Komacut \(9\.0\.0\)\. Saving over it with this version may lose some content\./.test(m3), '画面：英語の画面では英語で知らせる', m3);
    await page.evaluate(() => setLang('ja')); await nextFrames(page, 2);
  }
  check(errs.length === 0, 'ページの例外・アプリの警告が無い', J(errs));
  await ctx.close();

  console.log('--- F. 配布サイト版の起動時の復元 ---');
  {
    const c = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
    const p = await c.newPage();
    const e2 = collectPageErrors(p);
    await openHosted(p, studio);
    await p.evaluate(d => localStorage.setItem('koma-studio', d), JSON.stringify({ ...base, appVersion: '9.0.0' }));
    await p.reload(); await p.evaluate(() => window.KOMA_READY);
    await p.waitForFunction(() => document.getElementById('msg').textContent.includes('この版より新しい'));
    const m = await p.evaluate(() => ({ msg: document.getElementById('msg').textContent, texts: state.objects.map(o => o.text) }));
    check(NEWER.test(m.msg) && m.texts.includes('元の作品'), '起動時に前回の作品を戻したとき、新しい版で保存されていれば知らせる', J(m));
    check(e2.length === 0, '配布サイト版：ページの例外・アプリの警告が無い', J(e2));
    await c.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
