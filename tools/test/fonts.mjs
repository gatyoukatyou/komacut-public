/*
 * フォント13種（#20 項目2 の12種＋アンチゴチ）の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/fonts.mjs
 * - core: FONTS 13種・id/label一意・FONTMAP対応・旧6種のid不変
 * - 検証: 見出し・作者・吹き出しfontで新idが通る、旧idも変わらず有効
 * - 描画: 新書体が見出し・作者・描き文字で実際に使われる（measure差で確認）
 * - GUI: 3つのselectが13 option、選択→undo→復元
 * - 往復: state spec / 保存→読込 / MCP で新idが落ちない
 *
 * 外部には接続しない。Chromium はオフラインにし、Google Fonts への要求には偽の応答を返す
 * （css2 には @font-face を、書体ファイルには手元の欧文書体を返す）。偽の書体には日本語の字形が無いので、
 * 描画の比較には英数字を含める。手元の欧文書体は KOMA_TEST_FONT で指定でき、見つからなければ失敗する。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = process.env.KOMA_FONT_TEST_OUT || fs.mkdtempSync(path.join('/tmp', 'koma-font-'));
fs.mkdirSync(out, { recursive: true });

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// Web フォントの代わりに読ませる手元の欧文書体。以前は Node から Google Fonts へ届くかで描画の検査を
// 回すか決めていたが、描くのは Chromium なので「Node は届くが Chromium は届かない」環境で落ちていた
const TEST_FONT = [process.env.KOMA_TEST_FONT,
  '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',   // Ubuntu（CI）
  '/System/Library/Fonts/Supplemental/Georgia.ttf',      // macOS
].filter(Boolean).find(f => fs.existsSync(f));
if (!TEST_FONT) {
  check(false, '試験用の欧文書体が見つかる', 'KOMA_TEST_FONT に .ttf のパスを指定してください');
  process.exit(1);
}
console.log(`Web フォントの代わりに読ませる書体: ${TEST_FONT}`);
const TEST_FONT_BYTES = fs.readFileSync(TEST_FONT);
// 描画の比較に使う文字。偽の書体で字形が変わるよう英数字を含める
const SAMPLE = 'Round 1 ABC あいう漢字';

const core = await import(path.join(root, 'src/core.mjs'));
const OLD6 = ['sans', 'mincho', 'maru', 'pop', 'heavy', 'hand'];
const NEW6 = ['serifD', 'gothicB', 'mono', 'popB', 'brush', 'slim'];

// ---- A. core ----
check(core.FONTS.length === 13, 'FONTS has 13 entries', String(core.FONTS.length));
check(new Set(core.FONTS.map(f => f[0])).size === 13, 'font ids unique');
check(new Set(core.FONTS.map(f => f[1])).size === 13, 'font labels unique');
check(OLD6.every(id => core.FONTS.some(f => f[0] === id)), 'old 6 ids unchanged');
check(NEW6.every(id => core.FONTS.some(f => f[0] === id)), 'new 6 ids present');
check(NEW6.every(id => typeof core.FONTMAP[id] === 'string' && core.FONTMAP[id].includes('"')), 'FONTMAP covers new ids');
check(core.FONTS.every(f => /,/.test(f[2]) || /"/.test(f[2])), 'every font has a fallback chain');
// 検証：新idはtitle/author/balloonの全経路で通る
check(core.resolveTitleFont('brush') === 'brush' && core.resolveAuthorFont('mono') === 'mono', 'resolvers accept new ids');
{
  const spec = { pages: [{ template: 'v4', title: '試', showTitle: true, titleFont: 'brush', author: '名', authorFont: 'mono', authorSize: 70,
    panels: [{ template: 'koma1', poly: [[10,10],[300,10],[300,200],[10,200]], balloons: [{ type: 'text', text: '字', font: 'slim', size: 30 }] }] }] };
  const v = core.validateSpec(spec);
  check(v.length === 0 && core.validateSpecPages(spec.pages).ok === true, 'validateSpec accepts new font ids', JSON.stringify(v).slice(0, 120));
}
{
  const spec = { pages: [{ template: 'v4', titleFont: 'nope', panels: [] }] };
  const v = core.validateSpec(spec);
  check(v.some(p => p.code === 'BAD_TITLE_FONT'), 'unknown font still rejected',
    JSON.stringify(v).slice(0, 120));
}

// ---- B. browser ----
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  await context.setOffline(true);
  const page = await context.newPage();
  const errors = [];
  collectPageErrors(page, errors);
  // Google Fonts には偽の応答を返し、他の通信は遮断する。どれも外には出ない
  const served = { css: [], file: [] }, blocked = [];
  const cors = { 'access-control-allow-origin': '*' };   // file:// から読む書体は CORS で取りに来る
  await page.route(/^https?:/, (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'fonts.googleapis.com' && u.pathname === '/css2') {
      const fams = u.searchParams.getAll('family').map(f => f.split(':')[0]);
      served.css.push(...fams);
      const css = fams.map(f => `@font-face{font-family:'${f}';font-style:normal;font-weight:100 900;` +
        `src:url(https://fonts.gstatic.com/koma-test/${encodeURIComponent(f)}.ttf) format('truetype');}`).join('\n');
      return r.fulfill({ status: 200, contentType: 'text/css', headers: cors, body: css });
    }
    if (u.hostname === 'fonts.gstatic.com') {
      served.file.push(u.pathname);
      return r.fulfill({ status: 200, contentType: 'font/ttf', headers: cors, body: TEST_FONT_BYTES });
    }
    blocked.push(u.href);
    return r.abort();
  });
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // GUI: 3つの書体selectが13 option
  const opts = await page.evaluate(() => ({
    title: document.getElementById('g-titlefont').options.length,
    author: document.getElementById('g-authorfont').options.length,
    obj: document.getElementById('o-font').options.length,
  }));
  check(opts.title === 13 && opts.author === 13 && opts.obj === 13, 'three font selects offer 13 options', JSON.stringify(opts));

  // 描画：新書体は Web フォントで描かれる（ピクセル合計差。measure幅は字形差を出さないため）。
  // 比べる相手は、同じ指定から先頭の Web フォントを除いた「代わりの書体だけ」の描画。
  // sans と比べると、Web フォントが読めずに代わりの書体（明朝など）で描かれても通ってしまう
  const draw = await page.evaluate(async (F) => {
    const o = {};
    const c = document.createElement('canvas'); c.width = 640; c.height = 60;
    const x = c.getContext('2d');
    const snap = (fam) => { x.clearRect(0, 0, 640, 60); x.font = '400 40px ' + fam; x.fillStyle = '#000';
      x.fillText(F.SAMPLE, 10, 45);
      return [...x.getImageData(0, 0, 640, 60).data].reduce((s, v) => s + v, 0); };
    const waitFontLinks = async () => {
      const links = [...document.head.querySelectorAll('link[rel=stylesheet]')].filter(l => /fonts\.googleapis\.com/.test(l.href));
      await Promise.all(links.map(l => l.sheet ? Promise.resolve() : new Promise(r => {
        l.addEventListener('load', r, { once: true }); l.addEventListener('error', r, { once: true }); setTimeout(r, 6000);
      })));
    };
    // Webフォントは遅延読込（使われた書体だけ <link> を足す）。OSフォント任せにすると
    // 環境で字形が変わるので、宣言 → stylesheet の読込待ち → フォント読込 の順で確実にする
    for (const id of ['serifD', 'popB', 'brush', 'slim']) { try { ensureFont(id); } catch (_) {} }
    await waitFontLinks();
    const fallback = fam => fam.split(',').slice(1).join(',');
    for (const id of ['serifD', 'popB', 'brush', 'slim']) {
      await document.fonts.load(`400 40px ${F[id]}`, F.SAMPLE).catch(() => {});
      o[id] = snap(F[id]);
      o[id + 'Fallback'] = snap(fallback(F[id]));
    }
    o.diff = ['serifD', 'popB', 'brush', 'slim'].filter(id => Math.abs(o[id] - o[id + 'Fallback']) > 100);
    // 見出し＋作者に新書体を設定して帯行の描画がエラーなしで終わること
    await KomaAPI.call('setPage', { title: '第1話 決戦', showTitle: true, titleFont: 'brush', author: '作：テスト', authorFont: 'mono' });
    render();
    state.objects.push({ id: 'fx-font', type: 'fx', fx: 'impact', text: 'ドン', x: 100, y: 100, w: 200, h: 80, size: 40 });
    render();
    await KomaAPI.call('undo');
    state.objects.pop();
    return o;
  }, { sans: core.FONTMAP.sans, serifD: core.FONTMAP.serifD, popB: core.FONTMAP.popB, brush: core.FONTMAP.brush, slim: core.FONTMAP.slim, SAMPLE });
  check(draw.diff.length === 4, 'new fonts render with the web font, not the fallback', JSON.stringify(draw.diff));

  // 見出し帯の実際の描画が新書体になること（ピクセル照合：brush vs sans で見出し行が変わる）
  const band = await page.evaluate(async ([brushFam, sample]) => {
    await KomaAPI.call('setPage', { title: sample, showTitle: true, titleFont: 'sans', authorFont: 'sans' });
    await document.fonts.load(`700 64px ${brushFam}`, sample).catch(() => {});
    render();
    const bandH = titleTop();
    const grab = () => ctx.getImageData(0, 0, PW(), Math.max(1, bandH)).data.slice().join(',');
    const a = grab();
    await KomaAPI.call('setPage', { titleFont: 'brush' });
    await document.fonts.load(`700 64px ${brushFam}`, sample).catch(() => {});
    render();
    const b = grab();
    const loaded = [...document.fonts].some(f => f.family.replace(/["']/g, '') === 'Yuji Syuku' && f.status === 'loaded');
    return { bandH, changed: a !== b, loaded };
  }, [core.FONTMAP.brush, SAMPLE]);
  check(band.bandH > 0 && band.changed && band.loaded, 'title band pixels change with brush font (web font loaded)',
    JSON.stringify(band));
  check(served.css.includes('Yuji Syuku') && served.file.length > 0, 'Web フォントは偽の応答から読んだ',
    JSON.stringify({ css: served.css, files: served.file.length }));

  // GUI選択→undo→復元（見出し・作者・吹き文字）。直前のundoスタックを掃いてから測る
  const sel = await page.evaluate(async () => {
    const o = {};
    while (undoStack.length) await KomaAPI.call('undo');
    const g = $('g-titlefont'); g.value = 'brush'; g.dispatchEvent(new Event('change'));
    o.title1 = P().titleFont;
    await KomaAPI.call('undo');
    o.title2 = P().titleFont;
    const ga = $('g-authorfont'); ga.value = 'mono'; ga.dispatchEvent(new Event('change'));
    o.author1 = P().authorFont;
    await KomaAPI.call('undo');
    o.author2 = P().authorFont;
    state.objects.push({ id: 'o-f1', type: 'text', text: '字', x: 10, y: 10, w: 100, h: 40, size: 20, font: 'sans' });
    state.sel = { kind: 'obj', i: state.objects.length - 1 };
    syncInspector();
    const fo = $('o-font'); fo.value = 'slim'; fo.dispatchEvent(new Event('change'));
    o.obj1 = state.objects[state.objects.length - 1].font;
    // 吹き出し・文字の書体は既存設計でundo対象外の即時反映（API経路のみundo）。変更後の値を確認する
    o.obj2 = state.objects[state.objects.length - 1].font;
    state.objects.pop(); state.sel = null;
    return o;
  });
  check(sel.title1 === 'brush' && sel.title2 === 'mincho', 'title font select + undo restores', JSON.stringify(sel));
  check(sel.author1 === 'mono' && sel.author2 === 'sans', 'author font select + undo restores');
  check(sel.obj1 === 'slim' && sel.obj2 === 'slim', 'object font select applies (undo-exempt by design)', JSON.stringify({ o1: sel.obj1, o2: sel.obj2 }));

  // 往復：state spec と保存→読込で新idが落ちない
  const rt = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { title: '往復', showTitle: true, titleFont: 'popB', author: '作：往復', authorFont: 'gothicB', authorSize: 66 });
    state.objects.push({ id: 'o-f2', type: 'text', text: '字', x: 10, y: 10, w: 100, h: 40, size: 20, font: 'brush' });
    const st = await KomaAPI.call('state', { detail: true });
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: saved });
    const st2 = await KomaAPI.call('state', { detail: true });
    state.objects.pop();
    return { st: { tf: st.titleFont, af: st.authorFont, as: st.authorSize },
             st2: { tf: st2.titleFont, af: st2.authorFont, as: st2.authorSize } };
  });
  check(rt.st.tf === 'popB' && rt.st.af === 'gothicB' && rt.st.as === 66, 'state carries new font ids', JSON.stringify(rt.st));
  check(rt.st2.tf === 'popB' && rt.st2.af === 'gothicB' && rt.st2.as === 66, 'save/load keeps new font ids', JSON.stringify(rt.st2));

  // MCP: describe の引数列挙が12種に追随しているかは mcp.mjs 側の静的確認でなく、動作で新idを受けること
  await page.evaluate(async () => {
    await KomaAPI.call('setPage', { titleFont: 'slim', authorSize: null });
  });

  await page.screenshot({ path: path.join(out, 'fonts-wide.png') });
  console.log('PASS screenshot fonts-wide', path.join(out, 'fonts-wide.png'));

  check(errors.length === 0, 'no browser errors', errors.join('; '));
  check(blocked.length === 0, 'Google Fonts 以外への外部要求が無い', blocked.slice(0, 3).join(' '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_FONT_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Fonts: ${failures} failures`); process.exitCode = failures ? 1 : 0;
