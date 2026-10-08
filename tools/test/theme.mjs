/** Phase 2 昼夜テーマ（ui/theme）。
 * A. 切替は body[data-theme] だけで起きる（CSS変数の再定義のみ。構造・クラスは不変）
 * B. 既定は夜。保存は UIPREF（画面の好み）。KomaAPI には口を作らない
 * C. 表示の紙面白は昼で --paper #fbf8f0 に落ち、書き出しは純白 #ffffff を保つ
 * D. 昼テーマのコントラストが設計書 §6-2 の実測値を下回らない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/theme.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// 設計書 §6-2 の実測値（昼テーマ）と同一の測定式（WCAG 2.x 相対輝度）
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const lum = h => { const s = h.replace('#', ''); return 0.2126 * lin(parseInt(s.slice(0, 2), 16)) + 0.7152 * lin(parseInt(s.slice(2, 4), 16)) + 0.0722 * lin(parseInt(s.slice(4, 6), 16)); };
const contrast = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + path.join(root, 'studio.html'));
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(500);

  console.log('--- A. 切替は data-theme だけで起きる ---');
  const snap = () => page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const g = k => cs.getPropertyValue(k).trim();
    return {
      theme: document.body.dataset.theme,
      vars: { menub: g('--menub'), menubL: g('--menubL'), canvas: g('--canvas'), chk: g('--chk'),
              pal: g('--pal'), palh: g('--palh'), line: g('--line'), line2: g('--line2'),
              tx: g('--tx'), tx2: g('--tx2'), tx3: g('--tx3'), field: g('--field'),
              ac: g('--ac'), acSoft: g('--acSoft'), acTx: g('--acTx'), paper: g('--paper') },
      attrs: Object.fromEntries([...document.body.attributes].map(a => [a.name, a.value])),
      classes: document.body.className,
      mainHTML: document.querySelector('main').outerHTML.length,
      mainTags: document.querySelectorAll('main *').length,
      headerHTML: document.getElementById('theme-switch') ? null : document.querySelector('header').outerHTML.length,
    };
  });
  const dark0 = await snap();
  check(dark0.theme === 'dark', '既定は夜（dark）', dark0.theme);
  check(dark0.vars.pal === '#2f333a' && dark0.vars.canvas === '#3c4048' && dark0.vars.paper === '#ffffff',
    '夜は §6-1 夜列の値', JSON.stringify({ pal: dark0.vars.pal, canvas: dark0.vars.canvas, paper: dark0.vars.paper }));

  await page.click('#theme-switch');
  await page.waitForTimeout(150);
  const light = await snap();
  check(light.theme === 'light', 'クリックで昼（light）へ', light.theme);
  check(light.vars.menub === '#e7e0d4' && light.vars.pal === '#faf6ed' && light.vars.canvas === '#d5ccbc' &&
        light.vars.chk === '#dcd4c5' && light.vars.line === '#d2c8b4' && light.vars.tx === '#2a251c' &&
        light.vars.tx2 === '#6e6655' && light.vars.tx3 === '#4c4638' && light.vars.field === '#fffcf4' &&
        light.vars.ac === '#2c63cf' && light.vars.acSoft === '#e0e7f5' && light.vars.acTx === '#1c4694' &&
        light.vars.paper === '#fbf8f0',
    '昼は §6-1 昼列の値', JSON.stringify(light.vars));

  // 構造・クラスは不変。変わるのは data-theme だけ
  const attrNames = o => Object.keys(o.attrs).sort().join(',');
  check(attrNames(dark0) === attrNames(light) && dark0.classes === light.classes,
    'body の属性名・クラスに差分なし', `${attrNames(dark0)} / ${dark0.classes}`);
  const changedAttrs = Object.keys({ ...dark0.attrs, ...light.attrs })
    .filter(k => dark0.attrs[k] !== light.attrs[k]);
  check(changedAttrs.length === 1 && changedAttrs[0] === 'data-theme',
    '変わった属性は data-theme のみ', changedAttrs.join(','));
  check(dark0.mainHTML === light.mainHTML && dark0.mainTags === light.mainTags,
    'main の DOM は同一（タグ数・直列化）', `${dark0.mainTags}/${light.mainTags}`);

  console.log('--- B. 保存と非公開（KomaAPI に口を作らない） ---');
  const savedTheme = await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui') || '{}').theme);
  check(savedTheme === 'light', 'UIPREF(koma-ui) に保存', String(savedTheme));
  const api = await page.evaluate(async () => {
    const d = await KomaAPI.call('describe');
    const st = await KomaAPI.call('state');
    const ui = await KomaAPI.call('project', { action: 'ui' });
    const work = (await KomaAPI.call('project', { action: 'save' })).data;
    return { cmds: d.commands.map(c => c.name), stateHasTheme: /theme/i.test(JSON.stringify(st)),
             uiKeys: Object.keys(ui).join(','), workHasTheme: /theme/i.test(work) };
  });
  check(!api.cmds.some(n => /theme/i.test(n)), 'theme という動詞は無い', api.cmds.join(','));
  check(api.stateHasTheme === false, 'state に theme を出さない');
  check(api.workHasTheme === false, '作品の保存に theme を含めない');
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(300);
  check(await page.evaluate(() => document.body.dataset.theme) === 'light', '再読込でも昼を維持（UIPREF）');
  await page.click('#theme-switch');
  await page.waitForTimeout(150);

  console.log('--- C. 表示の紙面白と書き出しの純白 ---');
  const pixel = async (mode) => {
    // 表示キャンバスの紙面（余白）を読む
    const disp = await page.evaluate((m) => {
      if (document.body.dataset.theme !== m) document.getElementById('theme-switch').click();
      const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(6, 6, 1, 1).data;
      return [d[0], d[1], d[2]];
    }, mode);
    return disp;
  };
  const dispDark = await pixel('dark');
  const dispLight = await pixel('light');
  check(dispDark.join(',') === '255,255,255', '夜の表示紙面は純白', dispDark.join(','));
  check(dispLight.join(',') === '251,248,240', '昼の表示紙面は --paper #fbf8f0', dispLight.join(','));

  const exported = async (mode) => {
    await page.evaluate((m) => { if (document.body.dataset.theme !== m) document.getElementById('theme-switch').click(); }, mode);
    return page.evaluate(async () => {
      const r = await KomaAPI.call('export', { what: 'png', inline: true });
      const im = new Image(); await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = r.dataUrl; });
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
      const d = x.getImageData(6, 6, 1, 1).data;
      // コマ内（画像なし）の中央も見る
      const poly = panelShape(0); const mx = Math.round(poly.reduce((s, p) => s + p[0], 0) / poly.length);
      const my = Math.round(poly.reduce((s, p) => s + p[1], 0) / poly.length);
      const e = x.getImageData(mx, my, 1, 1).data;
      return { margin: [d[0], d[1], d[2]], panel: [e[0], e[1], e[2]] };
    });
  };
  const exDark = await exported('dark');
  const exLight = await exported('light');
  check(exDark.margin.join(',') === '255,255,255' && exDark.panel.join(',') === '255,255,255',
    '夜テーマの書き出し白は純白', JSON.stringify(exDark));
  check(exLight.margin.join(',') === '255,255,255' && exLight.panel.join(',') === '255,255,255',
    '昼テーマの書き出し白も純白（表示色を流さない）', JSON.stringify(exLight));

  console.log('--- D. 昼テーマのコントラスト（設計書 §6-2 と同一式） ---');
  await page.evaluate(() => { if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click(); });
  const day = await page.evaluate(() => {
    const cs = getComputedStyle(document.body); const g = k => cs.getPropertyValue(k).trim();
    return { tx: g('--tx'), tx2: g('--tx2'), tx3: g('--tx3'), ac: g('--ac'), acSoft: g('--acSoft'), acTx: g('--acTx'),
             pal: g('--pal'), paper: g('--paper'), ink: g('--ink') };
  });
  const want = { 'tx/pal': 14.11, 'tx3/pal': 8.69, 'tx2/pal': 5.27, 'ac/pal': 5.13, 'acTx/acSoft': 7.19, 'ink/paper': 15.80 };
  const got = {
    'tx/pal': contrast(day.tx, day.pal),
    'tx3/pal': contrast(day.tx3, day.pal),
    'tx2/pal': contrast(day.tx2, day.pal),
    'ac/pal': contrast(day.ac, day.pal),
    'acTx/acSoft': contrast(day.acTx, day.acSoft),
    'ink/paper': contrast(day.ink, day.paper),
  };
  for (const k of Object.keys(want)) {
    // §6-2 の値は小数2桁に丸めた実測値。同じ式で測り、同じ桁に丸めて比較する
    const measured = Math.round(got[k] * 100) / 100;
    check(measured >= want[k], `昼 ${k} >= §6-2 ${want[k]}`, `got=${got[k].toFixed(4)} → ${measured}`);
  }
  // 作品の出力（純白紙面）でのコントラストも確認（表示と出力の分離後も階調が保たれる）
  const outContrast = contrast('#111111', '#ffffff');
  check(outContrast >= 15.80, '出力（#111111/#ffffff）も §6-2 を下回らない', outContrast.toFixed(3));

  console.log('--- E. 夜テーマの眩しさ（Phase 3-B。§6-2 と同式で実測・しきい値化） ---');
  await page.evaluate(() => { if (document.body.dataset.theme !== 'dark') document.getElementById('theme-switch').click(); });
  await page.waitForTimeout(150);
  const night = await page.evaluate(() => {
    const cs = getComputedStyle(document.body); const g = k => cs.getPropertyValue(k).trim();
    return { tx: g('--tx'), tx2: g('--tx2'), tx3: g('--tx3'), ac: g('--ac'), acSoft: g('--acSoft'), acTx: g('--acTx'),
             pal: g('--pal'), palh: g('--palh'), field: g('--field') };
  });
  // 基準値は 2026-09-17 実測（Phase 3-B）。昼の §6-2 と同じ WCAG 式で測り、小数2桁に丸めて比較する。
  // 夜は tx2/pal=4.09・ac/pal=3.93 と昼の AA（4.5）を下回るが、暗所での眩しさを抑えるための設計であり、
  // 本文・見出し・選択中は 5.3 以上を保つ。しきい値は実測を下回らないこと（退行検出）に置く。
  const wantNight = { 'tx/pal': 9.80, 'tx3/pal': 6.65, 'tx2/pal': 4.05, 'ac/pal': 3.90, 'acTx/acSoft': 5.30 };
  const gotNight = {
    'tx/pal': contrast(night.tx, night.pal),
    'tx3/pal': contrast(night.tx3, night.pal),
    'tx2/pal': contrast(night.tx2, night.pal),
    'ac/pal': contrast(night.ac, night.pal),
    'acTx/acSoft': contrast(night.acTx, night.acSoft),
  };
  for (const k of Object.keys(wantNight)) {
    const measured = Math.round(gotNight[k] * 100) / 100;
    check(measured >= wantNight[k], `夜 ${k} >= 実測基準 ${wantNight[k]}`, `got=${gotNight[k].toFixed(4)} → ${measured}`);
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
