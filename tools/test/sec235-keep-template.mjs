/**
 * 構成AIの応答で、利用者の「コマ割りを保持する」を上書きさせない（#235）。
 *
 * 構成AIの応答（信用しないデータ）に keepTemplate が入っていても、画面の構成生成（runPlan）は
 * 利用者の設定（ai-keeptpl）で決める。一方、操作層を呼ぶ人が引数で明示した keepTemplate は
 * これまでどおり効く。偽の構成AI（OpenAI の chat/completions）を page.route で返し、外への通信は止める。
 *
 * 見るもの
 *   A. 1コマ＋画像1枚・保持 true。AI が v4ochi（4コマ）と keepTemplate:false を返す
 *      → コマは1つのまま・画像も同じ1枚・設定も true のまま。元に戻すで構成生成の前に戻る
 *   B. 対照：keepTemplate の無い応答でも同じく保持される
 *   C. 保持 false（画面のボタンで切り替え）なら、これまでどおりテンプレートが差し替わる。
 *      応答に keepTemplate:true があっても差し替わる（AI の値はどちら向きにも効かない）
 *   D. 操作層：呼ぶ人が明示した keepTemplate は効く（設定と逆向きでも）。
 *      action:"plan" が返す構成には、応答の keepTemplate を残さない（そのまま apply に渡しても保持される）
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/sec235-keep-template.mjs
 *         KOMA_STUDIO=<studio.html> で別の版を試せる（直す前の版では A・C・D の一部が落ちる）
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, locale: 'ja-JP' });
  const errs = []; collectPageErrors(page, errs);

  // 偽の構成AI。reply を差し替えて応答を変える。それ以外の外への通信は止める
  let reply = '', sent = [];
  await page.route(/^https?:/, r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'api.openai.com' && u.pathname.endsWith('/chat/completions')) {
      sent.push(JSON.parse(r.request().postData() || '{}'));
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] }) });
    }
    return r.abort();
  });

  await page.goto(url.pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);

  // 1コマ＋画像1枚。構成AIはダミーのキー（外へは出ない）
  const saved = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 8, 8);
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
    const r = await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: 'sk-dummy-235-test', model: 'm' });
    if (!r.ok) throw new Error('aiStatus set: ' + JSON.stringify(r));
    return snapshot();
  });

  const four = keepTemplate => JSON.stringify({ template: 'v4ochi', ...(keepTemplate === undefined ? {} : { keepTemplate }),
    panels: Array.from({ length: 4 }, (_, i) => ({ prompt: 'SEC235 PANEL ' + (i + 1), lines: [{ kind: 'bubble', text: 'セリフ' + (i + 1) }] })) });
  const look = () => page.evaluate(() => ({
    tpl: state.tpl, panels: state.panels.length,
    images: state.panels.flatMap(p => p.layers || []).filter(L => L.kind === 'image').map(L => L.src),
    prompt0: state.panels[0].prompt, keep: AI.cfg.keepTpl, undo: undoStack.length,
    btnOn: document.getElementById('ai-keeptpl').classList.contains('on'),
    msg: document.getElementById('ai-run-msg').textContent }));
  // 画面の「テーマから全部組み立てる」と同じ入口（ボタンの処理）を通す
  const runGui = theme => page.evaluate(async th => {
    document.getElementById('ai-theme').value = th;
    await document.getElementById('ai-run').onclick();
  }, theme);
  const restore = () => page.evaluate(async s => {
    const r = await KomaAPI.call('project', { action: 'load', data: s });
    if (!r.ok) throw new Error('load: ' + JSON.stringify(r));
  }, saved);
  const setKeep = on => page.evaluate(want => {
    // 画面のボタンで切り替える（利用者の操作と同じ）
    if (!!AI.cfg.keepTpl !== want) document.getElementById('ai-keeptpl').click();
    return AI.cfg.keepTpl;
  }, on);

  console.log('\n--- A. 保持 true・応答に keepTemplate:false → コマ割りと画像を保つ ---');
  {
    await restore();
    check(await setKeep(true) === true, '前提: 保持の設定は true');
    const before = await look();
    reply = four(false);
    await runGui('SEC235 THEME A');
    const after = await look();
    check(after.tpl === 'one' && after.panels === 1, 'コマ割りは1コマのまま（v4ochi に差し替えない）', JSON.stringify({ tpl: after.tpl, panels: after.panels }));
    check(after.images.length === 1 && after.images[0] === before.images[0], '配置済みの画像は同じ1枚のまま', String(after.images.length));
    check(after.keep === true && after.btnOn, '保持の設定は true のまま（ボタンも on）', JSON.stringify({ keep: after.keep, on: after.btnOn }));
    check(after.prompt0 === 'SEC235 PANEL 1', '構成の中身（1コマ目のト書き）は入る', after.prompt0);
    check(after.undo === before.undo + 1, '元に戻すは1段だけ積む', `${before.undo} → ${after.undo}`);
    check(/余りは捨てました/.test(after.msg), '知らせは「余りを捨てた」（今のコマ割りに合わせた）', after.msg);
    const u = await page.evaluate(() => KomaAPI.call('undo'));
    const back = await page.evaluate(s => snapshot() === s, saved);
    check(u.ok && back, '元に戻すで構成生成の前（スナップショット全体）に戻る', JSON.stringify(u));
  }

  console.log('\n--- B. 対照：応答に keepTemplate が無い → 同じく保持 ---');
  {
    await restore();
    await setKeep(true);
    const before = await look();
    reply = four(undefined);
    await runGui('SEC235 THEME B');
    const after = await look();
    check(after.tpl === 'one' && after.panels === 1 && after.images.length === 1 && after.images[0] === before.images[0],
      '1コマ・画像1枚のまま', JSON.stringify({ tpl: after.tpl, panels: after.panels, images: after.images.length }));
    const u = await page.evaluate(() => KomaAPI.call('undo'));
    check(u.ok && await page.evaluate(s => snapshot() === s, saved), '元に戻すで前に戻る');
  }

  console.log('\n--- C. 保持 false（画面のボタン）→ これまでどおり差し替わる ---');
  for (const kt of [undefined, true]) {
    await restore();
    check(await setKeep(false) === false, `前提: 保持の設定を画面のボタンで false にした（応答の keepTemplate=${kt}）`);
    const before = await look();
    reply = four(kt);
    sent = [];
    await runGui('SEC235 THEME C');
    const after = await look();
    const sys = ((sent[0] && sent[0].messages) || []).find(m => m.role === 'system');
    check(sys && /選べるテンプレート/.test(sys.content), '構成AIにはテンプレートを選ばせる指示を送る', sys ? sys.content.slice(0, 60) : 'no request');
    check(after.tpl === 'v4ochi' && after.panels === 4, `テンプレートは v4ochi に差し替わる（応答の keepTemplate=${kt}）`,
      JSON.stringify({ tpl: after.tpl, panels: after.panels }));
    check(after.images.length === 0, 'コマ割りを作り直すので画像は外れる（これまでどおり）', String(after.images.length));
    check(after.keep === false, '設定は false のまま', String(after.keep));
    const u = await page.evaluate(() => KomaAPI.call('undo'));
    check(u.ok && await page.evaluate(s => snapshot() === s, saved), '元に戻すで前に戻る');
    check(before.undo === (await look()).undo, '戻したあとの履歴の深さは前と同じ');
  }
  await setKeep(true);

  console.log('\n--- D. 操作層：呼ぶ人が明示した keepTemplate は効く ---');
  {
    const panels = Array.from({ length: 4 }, (_, i) => ({ prompt: 'API ' + (i + 1), lines: [] }));
    // 設定 true でも、呼ぶ人が false を明示すれば差し替わる
    await restore();
    const r1 = await page.evaluate(p => KomaAPI.call('applyPlan', { template: 'v4ochi', keepTemplate: false, panels: p }), panels);
    const a1 = await look();
    check(r1.ok && a1.tpl === 'v4ochi' && a1.panels === 4 && a1.keep === true, '設定 true・引数 keepTemplate:false → 差し替わる（設定は変えない）',
      JSON.stringify({ ok: r1.ok, tpl: a1.tpl, panels: a1.panels, keep: a1.keep }));
    // 設定 false でも、呼ぶ人が true を明示すれば保つ
    await restore();
    await setKeep(false);
    const r2 = await page.evaluate(p => KomaAPI.call('applyPlan', { template: 'v4ochi', keepTemplate: true, panels: p }), panels);
    const a2 = await look();
    check(r2.ok && a2.tpl === 'one' && a2.panels === 1 && a2.images.length === 1, '設定 false・引数 keepTemplate:true → 保つ',
      JSON.stringify({ ok: r2.ok, tpl: a2.tpl, panels: a2.panels, images: a2.images.length }));
    // 引数が無ければ設定に従う
    await restore();
    const r3 = await page.evaluate(p => KomaAPI.call('applyPlan', { template: 'v4ochi', panels: p }), panels);
    const a3 = await look();
    check(r3.ok && a3.tpl === 'v4ochi' && a3.panels === 4, '設定 false・引数なし → 設定に従って差し替わる', JSON.stringify({ tpl: a3.tpl, panels: a3.panels }));
    await setKeep(true);

    // action:plan は構成AIの応答を返す。その中の keepTemplate は残さない
    await restore();
    reply = four(false);
    const pl = await page.evaluate(() => KomaAPI.call('applyPlan', { action: 'plan', theme: 'SEC235 PLAN' }));
    check(pl.ok && pl.plan && !('keepTemplate' in pl.plan), 'action:plan の返す構成に、応答の keepTemplate を残さない', JSON.stringify(pl).slice(0, 200));
    const ap = await page.evaluate(p => KomaAPI.call('applyPlan', p), pl.plan || {});
    const a4 = await look();
    check(ap.ok && a4.tpl === 'one' && a4.panels === 1 && a4.images.length === 1, 'その構成をそのまま apply に渡しても保持される（設定 true）',
      JSON.stringify({ ok: ap.ok, tpl: a4.tpl, panels: a4.panels, images: a4.images.length }));
    // action:plan の引数 keepTemplate:false は効く（構成AIにテンプレートを選ばせる）。設定は戻る
    sent = [];
    reply = four(undefined);
    const pf = await page.evaluate(() => KomaAPI.call('applyPlan', { action: 'plan', theme: 'SEC235 PLAN F', keepTemplate: false }));
    const sys = ((sent[0] && sent[0].messages) || []).find(m => m.role === 'system');
    check(pf.ok && sys && /選べるテンプレート/.test(sys.content), 'action:plan の引数 keepTemplate:false → テンプレートを選ばせる指示', sys ? sys.content.slice(0, 60) : 'no request');
    check(await page.evaluate(() => AI.cfg.keepTpl) === true, 'action:plan のあと設定は true に戻る');
  }

  check(!sent.some(b => JSON.stringify(b).includes('sk-dummy-235-test')), 'キーは送信本文に入らない');
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / '));
} finally {
  await browser.close();
}

console.log(failures ? `\n❌ ${failures} 件失敗` : '\n✅ すべて合格');
process.exit(failures ? 1 : 0);
