// アイコンモード（左右メニューをレール化して原稿を全面に）の回帰試験。
// 表示のみの変更であること（KomaAPI/保存/出力/既存ショートカット不変）を含む。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.env.KOMA_ICON_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-icon-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 1440, height = 1000, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  return { ctx, page, errs };
}
const snap = page => page.evaluate(() => {
  const main = document.querySelector('main');
  const sw = document.querySelector('.stagewrap').getBoundingClientRect();
  return {
    icon: document.body.classList.contains('icon-mode'),
    cols: getComputedStyle(main).gridTemplateColumns,
    railLeft: getComputedStyle(document.querySelector('.rail-left')).display,
    railRight: getComputedStyle(document.querySelector('.rail-right')).display,
    open: [...document.querySelectorAll('[data-railtarget].rail-open')].map(e => e.dataset.railtarget),
    stageW: Math.round(sw.width), stageH: Math.round(sw.height),
    btnDisabled: document.getElementById('vw-icons').disabled,
    railBtn: (() => { const b = document.querySelector('.railbtn'); const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
  };
});

console.log('\n--- 1. トグル（ボタン）でレール化・紙面の領域拡大 ---');
{
  const { ctx, page, errs } = await open();
  const before = await snap(page);
  await page.click('#vw-icons');
  const after = await snap(page);
  check(!before.icon && after.icon, 'ボタンでアイコンモードに入る', `${before.icon}→${after.icon}`);
  check(/^56px .+ 56px$/.test(after.cols), 'gridが 56px/1fr/56px になる', after.cols);
  check(after.railLeft === 'flex' && after.railRight === 'flex', '左右レールが出る');
  check(after.stageW > before.stageW + 50, '紙面の領域（stagewrap）が広がる', `${before.stageW}→${after.stageW}`);
  check(errs.length === 0, 'JS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 2. ショートカット（\\）と入力中の無効 ---');
{
  const { ctx, page } = await open();
  await page.keyboard.press('\\');
  check((await snap(page)).icon, '\\ でアイコンモードに入る');
  await page.keyboard.press('\\');
  check(!(await snap(page)).icon, '\\ でもう一度で戻る');
  // 入力中は発動しない（textareaにフォーカスして \ を打つ）
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'ai' }); showTab('sel'); });
  await page.focus('#ai-theme');
  await page.keyboard.type('\\');
  check(!(await snap(page)).icon && (await page.inputValue('#ai-theme')).includes('\\'), '入力中はショートカットが発動しない');
  await ctx.close();
}

console.log('\n--- 3. レール→フローティング節→閉じる ---');
{
  const { ctx, page } = await open();
  await page.click('#vw-icons');
  await page.click('.railbtn[data-rail="pal-koma"]');
  let s = await snap(page);
  check(s.open.join(',') === 'pal-koma', 'テンプレート節が開く', s.open.join(','));
  const geo = await page.evaluate(() => {
    const e = document.querySelector('[data-railtarget="pal-koma"]');
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return { pos: cs.position, left: Math.round(r.left), w: Math.round(r.width), hasList: !!e.querySelector('.tpl, canvas, button') };
  });
  check(geo.pos === 'fixed' && geo.w > 150 && geo.left >= 56 && geo.left < 120, '節がレール横に固定表示される', JSON.stringify(geo));
  check(geo.hasList, '中身（テンプレート一覧）が入っている', String(geo.hasList));
  // 別の節へ切替
  await page.click('.railbtn[data-rail="pal-tool"]');
  s = await snap(page);
  check(s.open.join(',') === 'pal-tool', '別のアイコンで切替', s.open.join(','));
  // 同じアイコンで閉じる
  await page.click('.railbtn[data-rail="pal-tool"]');
  check((await snap(page)).open.length === 0, '同じアイコンで閉じる');
  // Escで閉じる
  await page.click('.railbtn[data-rail="pal-stock"]');
  await page.keyboard.press('Escape');
  check((await snap(page)).open.length === 0, 'Escで閉じる');
  await ctx.close();
}

console.log('\n--- 4. ネーム列を開いても、素材ストックとページの情報は左の列で使える（#158 で画面は1つ） ---');
{
  const { ctx, page } = await open();
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', names: true }); });
  // 以前の AIモードでは素材・ページの情報を右ドックへ移していた。今は左の列のまま（左の列｜ネーム｜連結帯｜紙面｜右の列）。
  // アイコンモードは「レールで開いた節だけ見せる」ため、ここでは通常表示で確認する
  const inside = await page.evaluate(() => {
    const pane = document.querySelector('#pal-stock');
    const h = [...pane.querySelectorAll('h3.sec')][0];
    if (h && h.nextElementSibling && h.nextElementSibling.classList.contains('shut')) h.click();
    const r = pane.getBoundingClientRect();
    const prompt = pane.querySelector('#asset-prompt') || pane.querySelector('input,select,button,textarea');
    const pi = document.querySelector('#pal-pageinfo');
    return { inLeft: !!pane.closest('#dock-left'), visible: r.width > 200,
             hasPrompt: !!prompt, promptVisible: !!(prompt && prompt.getBoundingClientRect().width > 0),
             pageinfoLeft: !!pi.closest('#dock-left'), pageinfoVisible: pi.getBoundingClientRect().width > 0,
             names: document.body.classList.contains('names-open') };
  });
  check(inside.names && inside.inLeft && inside.visible && inside.hasPrompt && inside.promptVisible,
        'ネーム列を開いても、素材ストック（AI での素材づくりを含む）が左の列で使える', JSON.stringify(inside));
  check(inside.pageinfoLeft && inside.pageinfoVisible, 'ネーム列を開いても、ページの情報は左の列に出る', JSON.stringify(inside));
  await ctx.close();
}

console.log('\n--- 5. UIPREF 保存と復元 ---');
{
  const { ctx, page } = await open();
  await page.click('#vw-icons');
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  check((await snap(page)).icon, '再読込後もアイコンモードが復元される');
  await page.click('#vw-icons');
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  check(!(await snap(page)).icon, '戻した状態も復元される');
  await ctx.close();
}

console.log('\n--- 6. 760px以下は無効（縦積み） ---');
{
  const { ctx, page } = await open({ width: 360, height: 780 });
  const s = await snap(page);
  check(s.btnDisabled, '狭い画面ではトグルボタンが無効', JSON.stringify({ d: s.btnDisabled }));
  await page.evaluate(() => { UIPREF.iconMode = true; });   // 保存値が true でも
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForTimeout(80);
  check(!(await snap(page)).icon, '狭い画面では適用されない');
  // 広げると適用される
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForTimeout(120);
  check((await snap(page)).icon, '広げると適用される（保存値に追随）');
  await ctx.close();
}

console.log('\n--- 7. coarse でターゲット拡大 ---');
{
  const { ctx, page } = await open({ width: 1024, height: 900, touch: true });
  await page.click('#vw-icons');
  const s = await snap(page);
  check(s.railBtn.h >= 56 && s.railBtn.w >= 52, 'coarseで44px以上のターゲット（実測 56/52）', JSON.stringify(s.railBtn));
  await ctx.close();
}

console.log('\n--- 8. 既存ショートカット・出力の不変 ---');
{
  const { ctx, page } = await open();
  // Ctrl+Z（undo）が効く
  const u = await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false }); const n = undoStack.length; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); return { n, after: undoStack.length }; });
  await page.waitForTimeout(50);
  const u2 = await page.evaluate(() => undoStack.length);
  check(u2 < u.n, 'Ctrl+Z が従来どおり効く', `${u.n}→${u2}`);
  // Shift+→（回転）
  const rot0 = await page.evaluate(() => VIEW.rot);
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
  check((await page.evaluate(() => VIEW.rot)) !== rot0, 'Shift+→ が従来どおり効く');
  // 書き出しPNGがアイコンモードで変わらない
  const png = async () => page.evaluate(() => { const c = offscreen(); renderTo(c.getContext('2d'), false); return c.toDataURL(); });
  const p1 = await png();
  await page.click('#vw-icons');
  const p2 = await png();
  check(p1 === p2, 'アイコンモードでも書き出し画素が変わらない');
  await page.click('#vw-icons');
  await ctx.close();
}

console.log('\n--- 9. EN ---');
{
  const { ctx, page } = await open();
  await page.click('#vw-icons');
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const en = await page.evaluate(() => ({
    titles: [...document.querySelectorAll('.railbtn')].map(b => b.getAttribute('title')),
    labels: [...document.querySelectorAll('.railbtn em')].map(e => e.textContent),
  }));
  check([...en.titles, ...en.labels].some(t => /Tool|Layer|Tone|Style|Asset|Adjust|Create|Reading|Shape|Template|Select|Page|Compact|Restore/.test(t || '')),
        'EN: レールのtitle/labelが英語', JSON.stringify(en.titles.slice(0, 6)));
  await ctx.close();
}

await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
