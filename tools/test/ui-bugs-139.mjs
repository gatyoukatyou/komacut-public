/** 画面の不具合（#139 の 2）の回帰試験。
 * A. 畳んだパレットが勝手に開かない（コマを選ぶ・起動し直す・素材管理・手描きを開く）
 * B. 左レールのボタンは、そのモードで開けるパレットだけを指す（手動モードの「生成の順番」を消した）
 * C. 左端の背骨は、メニューバー・ページ帯・状態バーに重ならない（メニューバーの高さが変わっても）
 * D. 昼の配色で、選んだ参照素材の文字が読める（白くない）
 * E. 同期の表示の色は配色の変数から決まる（昼の配色で夜用の色を当てない）
 * F. OpenAI 互換の画像生成が URL で返ったら、data URL に取り込んでから返す（取り込めなければ断る）
 * G. core の templatesForShape を画面側が上書きしない（仕様の判型でテンプレートを探す）
 * H. 空白で区切る言語の台詞は単語の切れ目で折り返す（日本語・中国語は従来どおり文字数）
 * I. 空の AI カードの台詞欄の案内が、実際（枠なしの文字が入る）と合う
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ui-bugs-139.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

// 1×1 の赤い PNG（外部に頼らず作る）
function redPng() {
  const crc = buf => { let c, n, t = []; for (n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const raw = Buffer.from([0, 255, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const browser = await chromium.launch({ executablePath: CHROME });
const STUDIO = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
async function open({ width = 1600, height = 900, locale = 'ja-JP' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));
  return { ctx, page, errs };
}
const folded = (page, id) => page.evaluate(id => document.getElementById(id).classList.contains('folded'), id);

try {
  console.log('--- A. 畳んだパレットが勝手に開かない ---');
  {
    const { ctx, page, errs } = await open();
    // 右の列は #158 の 2 で「選んだものに合わせて自動で開け閉めする」に決め直した（dock-158.mjs）。
    // 自動で動かさない左の列で、選び直し・起動し直しで勝手に開かないことを確かめる
    await page.click('#pal-pageinfo .pal-fold');
    check(await folded(page, 'pal-pageinfo'), '（準備）ページの情報を畳める');
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 1 }; syncInspector(); render(); });
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 2 }; syncInspector(); render(); });
    check(await folded(page, 'pal-pageinfo'), 'コマを選び直しても、畳んだ左のパレットは開かない');
    await page.reload(); await page.evaluate(() => window.KOMA_READY);
    check(await folded(page, 'pal-pageinfo'), '起動し直しても、畳んだ左のパレットは開かない');
    check(await folded(page, 'pal-tool'), '（準備）ツールは既定で畳んである');
    await page.evaluate(() => { openStockWindow(); closeStockWindow(); });
    check(await folded(page, 'pal-tool'), '素材管理を開いても、ツールは開かない');
    await page.evaluate(() => { openPaint(); });
    check(await folded(page, 'pal-tool'), '手描きを開いても、ツールは開かない');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- B. 左レールのボタン ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => [...document.querySelectorAll('.rail-left .railbtn')].map(b => {
      const pal = document.getElementById(b.dataset.rail);
      return { rail: b.dataset.rail, exists: !!pal, aiOnly: !!(pal && pal.hasAttribute('data-ai-only')) };
    }));
    check(r.length > 0 && r.every(x => x.exists && !x.aiOnly), '手動モードの左レールは、手動で開けるパレットだけを指す', JSON.stringify(r));
    check(!r.some(x => x.rail === 'pal-order'), '「生成の順番」は左レールに無い');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- C. 畳んだパレットは、その場の見出しの行だけになる（左端の背骨は #158 で無くした） ---');
  for (const width of [1905, 1280, 1000]) {
    const { ctx, page, errs } = await open({ width });
    await page.click('#pal-pageinfo .pal-fold');   // 右の列は選んでいないと最初から畳んであるので（#158 の 2）、左で確かめる
    const r = await page.evaluate(() => {
      const R = e => e.getBoundingClientRect();
      const pal = document.getElementById('pal-pageinfo');
      return { backbone: !!document.getElementById('backbone'), folded: pal.classList.contains('folded'),
               body: getComputedStyle(pal.querySelector('.pal-body')).display, h: Math.round(R(pal).height),
               mainLeft: Math.round(R(document.querySelector('main')).left) };
    });
    check(!r.backbone && r.folded && r.body === 'none' && r.h <= 32 && r.mainLeft === 0,
      `${width}px: 畳むと見出しの行だけが残り、背骨は出ない（本体は左端のまま）`, JSON.stringify(r));
    check(errs.length === 0, `${width}px: ページエラーなし`, errs.join(' / '));
    await ctx.close();
  }

  console.log('--- D. 昼の配色の参照素材 ---');
  {
    const { ctx, page, errs } = await open();
    await page.evaluate(() => setTheme('light'));
    const r = await page.evaluate(() => {
      const d = document.createElement('div'); d.className = 'ref-item on'; d.textContent = '参照';
      document.body.appendChild(d);
      const probe = document.createElement('span'); probe.style.color = 'var(--tx)'; document.body.appendChild(probe);
      const out = { color: getComputedStyle(d).color, tx: getComputedStyle(probe).color };
      d.remove(); probe.remove(); return out;
    });
    check(r.color === r.tx && r.color !== 'rgb(255, 255, 255)', '選んだ参照素材の文字は本文の色（白ではない）', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- E. 同期の表示の色 ---');
  {
    const { ctx, page, errs } = await open();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => setTheme(t), theme);
      const r = await page.evaluate(() => {
        const token = v => { const s = document.createElement('span'); s.style.color = `var(${v})`; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; };
        const out = {};
        for (const [kind, v] of [['ok', '--okLt'], ['busy', '--acTx'], ['warn', '--warnLt'], ['bad', '--errLt']]) {
          syncPill('x', kind);
          const el = document.getElementById('sync-pill');
          out[kind] = { got: getComputedStyle(el).color, want: token(v), inline: el.getAttribute('style') || '' };
        }
        syncPill('');
        return out;
      });
      check(Object.values(r).every(x => x.got === x.want && !/color/.test(x.inline)),
        `${theme}: 同期の表示は配色の変数の色（直書きの色を当てない）`, JSON.stringify(r));
    }
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- F. OpenAI 互換の画像が URL で返ったとき ---');
  {
    const { ctx, page, errs } = await open();
    const png = redPng();
    let cdnHit = 0, cdnAuth = null;
    await page.route('https://img.test/v1/images/generations', r => r.fulfill({ status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ data: [{ url: 'https://cdn.test/a.png' }] }) }));
    await page.route('https://cdn.test/a.png', r => { cdnHit++; cdnAuth = r.request().headers().authorization || null;
      return r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png }); });
    await page.evaluate(() => { AI.cfg.image = { prov: 'compatible', base: 'https://img.test/v1', key: 'TEST-NOT-A-REAL-KEY', model: 'm' }; });
    let r = await page.evaluate(async () => { try { return { ok: true, src: await callImage('a red dot') }; } catch (e) { return { ok: false, msg: e.message }; } });
    check(r.ok && /^data:image\/png;base64,/.test(r.src), 'URL で返った画像を data URL にして返す', JSON.stringify(r).slice(0, 120));
    check(cdnHit === 1 && !cdnAuth, '画像の置き場所へは鍵を付けずに1回だけ取りに行く', JSON.stringify({ cdnHit, cdnAuth }));
    // 取り込めないときは、URL を返さずに理由を出して断る
    await page.unroute('https://cdn.test/a.png');
    await page.route('https://cdn.test/a.png', r => r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'gone' }));
    r = await page.evaluate(async () => { try { return { ok: true, src: await callImage('a red dot') }; } catch (e) { return { ok: false, msg: e.message }; } });
    check(!r.ok && /URL で返ってきましたが、取り込めませんでした/.test(r.msg), '取り込めなければ URL を返さずに断る', JSON.stringify(r));
    await page.unroute('https://cdn.test/a.png');
    await page.route('https://cdn.test/a.png', r => r.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html></html>' }));
    r = await page.evaluate(async () => { try { return { ok: true, src: await callImage('a red dot') }; } catch (e) { return { ok: false, msg: e.message }; } });
    check(!r.ok && /画像ではないもの/.test(r.msg), '画像でないものが返ったら断る', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- G. core の templatesForShape を上書きしない ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => {
      const cur = state.page;
      const shape = Object.keys(PAGES).find(k => k !== cur && TEMPLATES.some(t => t.shapes.includes(k) && !t.shapes.includes(cur)));
      const tpl = TEMPLATES.find(t => t.shapes.includes(shape) && !t.shapes.includes(cur));
      const v = validateSpec({ page: { shape }, pages: [{ template: tpl.id }] });
      let layout = null;
      try { layout = layoutFromSpec({ page: { shape }, pages: [{ template: tpl.id }] }).panels.length; } catch (e) { layout = 'ERR ' + e.message; }
      return { cur, shape, tpl: tpl.id, valid: Array.isArray(v) && v.length === 0, v: JSON.stringify(v).slice(0, 160), layout,
               same: templatesForShape(cur).length === TEMPLATES.filter(t => t.shapes.includes(cur)).length };
    });
    check(r.valid, '今のページと違う判型の仕様でも、その判型のテンプレートを受け付ける', JSON.stringify(r));
    check(typeof r.layout === 'number' && r.layout > 0, 'layoutFromSpec も仕様の判型で組める', JSON.stringify(r));
    check(r.same, '画面から呼ぶ templatesForShape(state.page) は今の判型の一覧を返す');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- H. 台詞の折り返し ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => ({
      en: wrapText('Hello there, my friend.', 9),
      long: wrapText('Supercalifragilistic is', 9),
      ko: wrapText('안녕하세요 반갑습니다', 6),
      ja: wrapText('こんにちは世界', 3),
      jaSpace: wrapText('OK です よろしく', 4),
      zh: wrapText('你好世界朋友', 4),
      blank: wrapText('a\n\nb', 5),
      spaces: wrapText('   ', 5),
      none: wrapText('Hello there', undefined),
    }));
    check(JSON.stringify(r.en) === JSON.stringify(['Hello', 'there, my', 'friend.']), '英語は単語の切れ目で折り返す', JSON.stringify(r.en));
    check(JSON.stringify(r.long) === JSON.stringify(['Supercali', 'fragilist', 'ic is']), '長すぎる1語だけは途中で切る', JSON.stringify(r.long));
    check(JSON.stringify(r.ko) === JSON.stringify(['안녕하세요', '반갑습니다']), '韓国語も単語の切れ目で折り返す', JSON.stringify(r.ko));
    check(JSON.stringify(r.ja) === JSON.stringify(['こんに', 'ちは世', '界']), '日本語は従来どおり文字数で切る', JSON.stringify(r.ja));
    check(JSON.stringify(r.jaSpace) === JSON.stringify(['OK で', 'す よろ', 'しく']),
      'かなを含む行は、空白があっても文字数で切る（従来どおり）', JSON.stringify(r.jaSpace));
    check(JSON.stringify(r.zh) === JSON.stringify(['你好世界', '朋友']), '中国語は文字数で切る', JSON.stringify(r.zh));
    check(JSON.stringify(r.blank) === JSON.stringify(['a', '', 'b']) && JSON.stringify(r.spaces) === JSON.stringify(['']), '空行・空白だけの行は1行として残す', JSON.stringify([r.blank, r.spaces]));
    check(JSON.stringify(r.none) === JSON.stringify(['Hello there']), '字数の指定が無ければ折り返さない', JSON.stringify(r.none));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- I. 空の AI カードの台詞欄の案内 ---');
  for (const [locale, re] of [['ja-JP', /枠なしの文字/], ['en-US', /plain text/]]) {
    const { ctx, page, errs } = await open({ locale });
    await page.evaluate(() => KomaAPI.call('project', { action: 'ui', mode: 'ai' }));
    await page.waitForTimeout(300);
    const ph = await page.evaluate(() => {
      const ta = [...document.querySelectorAll('#ai-cards textarea[data-field="line"]')].find(x => !x.dataset.balloon);
      return ta ? ta.placeholder : null;
    });
    check(ph && re.test(ph) && !/吹き出しが1つ/.test(ph), `${locale}: 空の台詞欄の案内が実際（枠なしの文字）と合う`, String(ph));
    // 実際に入るのは枠なしの文字
    const type = await page.evaluate(async () => {
      const ta = [...document.querySelectorAll('#ai-cards textarea[data-field="line"]')].find(x => !x.dataset.balloon);
      ta.value = 'やあ'; ta.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 200));
      const o = state.objects.find(x => x.text === 'やあ');
      return o && o.type;
    });
    check(type === 'text', `${locale}: 空の台詞欄に書くと枠なしの文字が入る`, String(type));
    check(errs.length === 0, `${locale}: ページエラーなし`, errs.join(' / '));
    await ctx.close();
  }
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
