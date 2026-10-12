/**
 * コマや画像を選んでも、メニューバー（ヘッダー）の段数と紙面の位置・倍率が変わらない。
 *
 * 選ぶと現在地（ページ › コマ › 画像）が伸びる。1280px 未満では現在地の入れ物の幅を中身から決めていたため、
 * メニューバーが1段に収まる幅では、選んだ瞬間に保存・書き出しが2段目へ押し出され、紙面が下がって縮んでいた。
 * 指やマウスを画像に置いた瞬間に選ばれるので、そのまま少し動かすと、画像が配置のずれの分だけ跳んだ
 * （1.0.0 の版の文字が短くなり、1180px で1段に収まるようになって表に出た）。
 *
 * 幅・言語・版の文字の長さ（正式版の短い番号と β の長い番号）を変えて、
 * 選ぶ前・コマを選んだ後・名前の長いコマの画像を選んだ後で、ヘッダーの高さと紙面の上端・倍率が同じことを確かめる。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/header-select-stable.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : '  → ' + detail}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.log('SKIP（Chromium が無い）'); process.exit(0); }

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const WIDTHS = [1024, 1100, 1140, 1180, 1220, 1260, 1279, 1280, 1366, 1440, 1600, 1750, 1920];
const VERSIONS = ['v1.0.0', 'v0.1.0-beta.33'];   // 正式版の短い番号と、β の長い番号（版の文字の長さで段数が変わらないか）
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))));
const measure = page => page.evaluate(() => {
  const h = document.querySelector('header').getBoundingClientRect(), c = document.getElementById('stage').getBoundingClientRect();
  return { header: Math.round(h.height), stageTop: Math.round(c.top), k: +(VIEW.k || 1).toFixed(4) };
});

const browser = await chromium.launch({ executablePath: CHROME });
const errs = [];
try {
  for (const lang of ['ja', 'en']) for (const ver of VERSIONS) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: lang === 'ja' ? 'ja-JP' : 'en-US' });
    const page = await ctx.newPage(); collectPageErrors(page, errs);
    await page.goto('file://' + STUDIO); await page.evaluate(() => window.KOMA_READY);
    // 名前の長いコマに画像を置いておく（「ページ 1 › コマ 1（…） › 画像」まで伸ばすため）
    await page.evaluate(async ([IMG, lang, ver]) => {
      setLang(lang);
      document.getElementById('app-version').textContent = ver;
      const st = await KomaAPI.call('state');
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, name: 'オチの大ゴマで全員が振り向く', layerAction: 'add', layer: { kind: 'image', src: IMG } });
      state.sel = null; syncInspector(); render();
    }, [IMG, lang, ver]);
    const bad = [];
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.evaluate(() => { state.sel = null; state.selLayer = null; syncInspector(); render(); });
      await settle(page);
      const a = await measure(page);
      await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
      await settle(page);
      const b = await measure(page);
      await page.evaluate(() => { const L = panelTopImage(state.panels[0]); state.sel = { kind: 'panel', i: 0 }; state.selLayer = L && L.id; syncInspector(); render(); });
      await settle(page);
      const c = await measure(page);
      const where = await page.evaluate(() => document.getElementById('where-list').textContent.replace(/\s+/g, ' ').trim());
      if (JSON.stringify(a) !== JSON.stringify(b) || JSON.stringify(a) !== JSON.stringify(c))
        bad.push(`${w}px 選ぶ前${JSON.stringify(a)} コマ${JSON.stringify(b)} 画像${JSON.stringify(c)}（現在地「${where}」）`);
    }
    check(bad.length === 0, `${lang}・${ver}：どの幅でも、選んでもヘッダーの高さと紙面の位置・倍率が変わらない`, bad.slice(0, 3).join(' / '));
    await ctx.close();
  }
  check(errs.length === 0, 'ページの例外なし', JSON.stringify(errs.slice(0, 3)));
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
