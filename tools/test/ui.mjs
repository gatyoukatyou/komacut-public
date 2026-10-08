/**
 * 画面の好み（左右の入れ替え・節の折りたたみ・説明の出し入れ）の検証。
 *
 * これらは作品の内容ではなく画面の好みなので、保存データにも仕様にも入らない。
 * 代わりに「見た目が実際に変わること」「再読み込みしても覚えていること」
 * 「畳んでも中身が失われないこと」を見る。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ui.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({locale:'ja-JP'});
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // 左右入れ替え・節の畳みは、ネーム列を閉じた状態で見る
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', names:false }));

// 左右の列の実際の位置（画面上のx座標）
// Phase 3-B: .col は廃止し #dock-left/#dock-right＋パレットへ。入れ替えの意図は不変
const sides = () => page.evaluate(() => ({
  left:  document.querySelector('#dock-left').getBoundingClientRect().left,
  right: document.querySelector('#dock-right').getBoundingClientRect().left
}));

console.log('\n--- 1. 左右の入れ替え ---');
{
  const before = await sides();
  check(before.left < before.right, '既定はコマ割りが左、パレットが右', JSON.stringify(before));
  await page.evaluate(() => document.getElementById('btn-swap').click());
  const after = await sides();
  check(after.left > after.right, '押すと本当に入れ替わる（位置で確認）', JSON.stringify(after));
  check(await page.evaluate(() => document.querySelector('main').classList.contains('swap')), 'main に swap が付く');
  check(await page.evaluate(() => document.getElementById('btn-swap').classList.contains('on')), 'ボタンも押された見た目になる');
  // 画布が潰れていないこと（列幅が変わるので作り直しが要る）
  const stage = await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) }; });
  check(stage.w > 50 && stage.h > 50, '入れ替えても画布が潰れない', JSON.stringify(stage));
}

console.log('\n--- 2. 再読み込みしても覚えている ---');
{
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  const after = await sides();
  check(after.left > after.right, '入れ替えたまま開く', JSON.stringify(after));
  await page.evaluate(() => document.getElementById('btn-swap').click());
  const back = await sides();
  check(back.left < back.right, 'もう一度押すと戻る', JSON.stringify(back));
}

console.log('\n--- 3. 節の折りたたみ ---');
{
  // 「ストック」の節を畳む（Phase 3-B: パレット常設のためタブ切替は不要。パレットを開いて畳む）
  await page.evaluate(() => openPalette('pal-stock'));
  const r = await page.evaluate(() => {
    const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3')].find(x => x.dataset.sec === 'ストック');
    if (!h) return { fail: '見出しが見つからない' };
    const body = h.nextElementSibling;
    const openH = body.getBoundingClientRect().height;
    h.click();
    const shutH = body.getBoundingClientRect().height;
    return { hasSec: h.classList.contains('sec'), isBody: body.classList.contains('sec-body'), openH, shutH };
  });
  check(!r.fail, '「ストック」の見出しがある', r.fail || '');
  check(r.hasSec && r.isBody, '見出しと中身が節として組み立てられている', JSON.stringify(r));
  check(r.openH > 0 && r.shutH === 0, '押すと中身が畳まれる', JSON.stringify({ open: r.openH, shut: r.shutH }));
  // 畳んでも中身は消えていない（要素は残る）
  check(await page.evaluate(() => !!document.getElementById('stock-grid') || !!document.querySelector('.stock-grid')),
        '畳んでも中身の要素は残っている（消していない）');
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  const stillShut = await page.evaluate(() => {
    openPalette('pal-stock');
    const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3')].find(x => x.dataset.sec === 'ストック');
    return h.nextElementSibling.getBoundingClientRect().height;
  });
  check(stillShut === 0, '再読み込みしても畳んだまま', String(stillShut));
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3')].find(x => x.dataset.sec === 'ストック');
    h.click();
    showTab('sel');
  });
}

console.log('\n--- 4. 長い説明は「?」に隠れる。限界の説明（keep）は常に出る ---');
{
  // 画風の節（#158 でネーム列の上の欄へ移した）で同じ仕組みを見る。ネーム列と欄を開く
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', names: true }); document.getElementById('ai-style-fold').open = true; });
  await page.evaluate(() => { window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
  const r = await page.evaluate(() => {
    const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3, #ai-namelist h3')].find(x => x.dataset.sec === '画風（作品全体の雰囲気）');
    const body = h.nextElementSibling;
    const hidden = [...body.querySelectorAll('p.hint:not(.keep)')].map(p => p.style.display);
    const keep   = [...body.querySelectorAll('p.hint.keep')].map(p => p.style.display);
    const why = h.querySelector('.why');
    why.click();
    const shown = [...body.querySelectorAll('p.hint:not(.keep)')].map(p => p.style.display);
    return { hidden, keep, shown, whyOn: why.classList.contains('on'), hasWhy: !!why };
  });
  check(r.hasWhy, '説明のある節には ? が付く');
  check(r.hidden.length > 0 && r.hidden.every(d => d === 'none'), '長い説明は既定で隠れている', JSON.stringify(r.hidden));
  check(r.keep.length > 0 && r.keep.every(d => d !== 'none'), 'keep の注意書き（限界の説明）は隠れない', JSON.stringify(r.keep));
  check(r.shown.every(d => d !== 'none') && r.whyOn, '? を押すと出る', JSON.stringify(r));

  // ? を押しても節は畳まれない（押し込みが親に伝わっていないこと）
  const notFolded = await page.evaluate(() => {
    const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3, #ai-namelist h3')].find(x => x.dataset.sec === '画風（作品全体の雰囲気）');
    return h.nextElementSibling.getBoundingClientRect().height > 0;
  });
  check(notFolded, '? を押しても節は畳まれない');
}

console.log('\n--- 5. 組み立て直しても画面が壊れていない ---');
{
  const ids = ['p-prompt', 'p-gen', 'p-ref-list', 'p-redraw-box', 'g-title', 'g-showtitle',
               'g-gutter', 'ex-png', 'ex-all', 'ai-theme', 'ai-run', 'layers'];
  const missing = await page.evaluate(list => list.filter(id => !document.getElementById(id)), ids);
  check(missing.length === 0, '主な部品がすべて残っている', JSON.stringify(missing));
  // 実際に操作できる
  const works = await page.evaluate(async () => {
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const e = document.getElementById('p-prompt');
    e.value = 'a cat'; e.dispatchEvent(new Event('input'));
    return (await KomaAPI.call('state')).panels[0].prompt;
  });
  check(works === 'a cat', '畳める形にしてもコマの操作は効く', String(works));
  const t = await page.evaluate(async () => {
    const e = document.getElementById('g-title'); e.value = '見出し'; e.dispatchEvent(new Event('input'));
    return (await KomaAPI.call('state')).title;
  });
  check(t === '見出し', '見出しの入力も効く', String(t));
}

console.log('\n--- 6. 好みは作品に混ざらない ---');
{
  const r = await page.evaluate(async () => {
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    // Phase 3-B: パレットの位置・畳み（pal:・palFree）も画面の好みであり、作品・仕様に入らない
    return { inSave: /swap|fold:|why:|pal:|palFree/.test(saved), inSpec: /swap|fold:|why:|pal:|palFree/.test(JSON.stringify(spec)) };
  });
  check(!r.inSave, '画面の好みは保存データに入らない', JSON.stringify(r));
  check(!r.inSpec, '画面の好みは仕様に入らない', JSON.stringify(r));
}

await browser.close();
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
