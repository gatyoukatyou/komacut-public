/** 動画（WebM）の書き出しで、中身の無い動画を「保存しました」にしない。
 * 1コマを描く時間がコマの間隔より長いと、描画が休みなく続いて録画の側がコマを受け取れず、先頭の情報だけの動画（110 バイトほど）ができていた。
 * それでも成功として返していたので、利用者は開くまで気づけなかった。
 * A. 描くのが間隔より遅いとき（描く関数に待ちを足して作る）も、コマの入った動画ができる：ふつうの動画・動くコマの動画
 * B. 別のタブに移ったとき（requestAnimationFrame が止まる）も、最後まで書き出せる
 * C. コマが1枚も届かなかったとき（録画の側にコマを渡さない）は失敗にする：操作層（ふつう・動くコマ）は NO_FRAMES、
 *    画面（動画・動くコマの動画）は保存せずに知らせる。文は8言語。そのあとの書き出しは、いつもどおりできる
 * コマの数は、試験の側で WebM の入れ物（EBML）を読んで数える（アプリの判定とは別の実装）。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/webm-frames.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const J = JSON.stringify;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + String(detail).slice(0, 500) : ''}`); if (!ok) failures++; };

// WebM のコマ（Segment > Cluster の中の SimpleBlock・BlockGroup）を数える
function webmFrames(b) {
  const vint = (o, keep) => {
    let len = 1, mask = 0x80;
    while (len <= 8 && !(b[o] & mask)) { mask >>= 1; len++; }
    let v = keep ? b[o] : b[o] & (mask - 1), unknown = !keep && v === mask - 1;
    for (let i = 1; i < len; i++) { v = v * 256 + b[o + i]; if (b[o + i] !== 0xff) unknown = false; }
    return { len, v, unknown };
  };
  let n = 0;
  const walk = (o, end) => {
    while (o < end - 1) {
      const id = vint(o, true), size = vint(o + id.len, false), body = o + id.len + size.len;
      const next = size.unknown ? end : Math.min(end, body + size.v);
      if (id.v === 0x18538067 || id.v === 0x1f43b675) walk(body, next);
      else if (id.v === 0xa3 || id.v === 0xa0) n++;
      o = next;
    }
  };
  walk(0, b.length);
  return n;
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage(), errs = collectPageErrors(page), downloads = [];
  page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id, preset: 'stand', mode: 'line' });
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, motion: { keys: [{ preset: 'stand' }, { preset: 'run' }], smooth: true, step: 400 } });
    // 毎コマ絵が変わる動き（smooth）にする。絵の変わらないコマは、録画の側が省くことがある
    window.__make = async moving => {
      const t0 = performance.now(), r = await KomaAPI.call('export', { what: 'webm', inline: true, ...(moving ? { moving } : {}) });
      return { ok: r.ok, url: r.dataUrl, code: r.error && r.error.code, message: r.error && r.error.message, ms: Math.round(performance.now() - t0) };
    };
    // 描く関数を遅くする（どの端末でも、間隔より遅い状態を作る）
    window.__slow = (ms, on) => {
      if (!window.__orig) window.__orig = { renderTo, movingRender };
      const late = f => function (...a) { const r = f.apply(this, a), t = performance.now(); while (performance.now() - t < ms) { /* 描くのに時間がかかる端末のかわり */ } return r; };
      renderTo = on ? late(window.__orig.renderTo) : window.__orig.renderTo;
      movingRender = on ? late(window.__orig.movingRender) : window.__orig.movingRender;
    };
  });
  const bytes = r => r.url ? Buffer.from(r.url.split(',')[1], 'base64') : Buffer.alloc(0);
  const seen = r => ({ ok: r.ok, code: r.code, bytes: bytes(r).length, frames: webmFrames(bytes(r)), ms: r.ms });

  console.log('--- A. 描くのが間隔より遅いとき ---');
  {
    await page.evaluate(() => { document.getElementById('an-fps').value = '12'; __slow(130, true); });   // 間隔 83ms・描画 130ms 以上
    const r = seen(await page.evaluate(() => __make()));
    check(r.ok && r.frames >= 6, 'ふつうの動画：遅くても、コマの入った動画ができる（10コマのうち6コマ以上）', J(r));
    await page.evaluate(() => { document.getElementById('an-fps').value = '8'; __slow(170, true); });   // 間隔 125ms・描画 170ms 以上
    const m = seen(await page.evaluate(() => __make('normal')));
    check(m.ok && m.frames >= 13, '動くコマの動画：遅くても、コマの入った動画ができる（26コマのうち13コマ以上）', J(m));
    await page.evaluate(() => { __slow(0, false); document.getElementById('an-fps').value = '12'; });
  }

  console.log('--- B. 別のタブに移ったとき ---');
  {
    const r = seen(await page.evaluate(async () => {
      const raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
      try { return await Promise.race([__make(), new Promise(ok => setTimeout(() => ok({ ok: false, code: '止まった' }), 15000))]); }
      finally { window.requestAnimationFrame = raf; }
    }));
    check(r.ok && r.frames >= 3, 'requestAnimationFrame が止まっていても、最後まで書き出せる', J(r));
  }

  console.log('--- C. コマが1枚も届かなかったとき ---');
  {
    await page.evaluate(() => {
      const proto = HTMLCanvasElement.prototype; window.__capture = proto.captureStream;
      // 何も描かれない別の紙の録画にする（録画は動くが、コマは1枚も届かない）
      proto.captureStream = function () { const c = document.createElement('canvas'); c.width = this.width; c.height = this.height; return window.__capture.call(c, 0); };
    });
    const a = await page.evaluate(() => __make()), b = await page.evaluate(() => __make('normal'));
    check(!a.ok && a.code === 'NO_FRAMES' && !b.ok && b.code === 'NO_FRAMES', '操作層：ふつうの動画も動くコマの動画も NO_FRAMES で失敗にする', J([seen(a), seen(b)]));
    const ui = async (lang, fn) => page.evaluate(async ([lang, fn]) => {
      setLang(lang); document.getElementById('toast').textContent = '';
      await (fn === 'video' ? exportWebM() : exportMovingAnim('webm'));
      return document.getElementById('toast').textContent;
    }, [lang, fn]);
    const langs = await page.evaluate(() => I18N_LANGS), texts = {};
    for (const l of langs) texts[l] = await ui(l, 'video');
    const mv = await ui('ja', 'moving');
    await page.waitForTimeout(300);
    check(/^動画にコマが入りませんでした/.test(texts.ja) && mv === texts.ja && !downloads.length, '画面：動画も動くコマの動画も、保存せずに知らせる', J({ ja: texts.ja, mv, downloads }));
    check(langs.length === 8 && new Set(Object.values(texts)).size === 8 && langs.every(l => l === 'ja' || l === 'zh-TW' || l === 'zh-CN' || !/[ぁ-んァ-ヶ一-龠]/.test(texts[l])), '文は8言語', J(texts));
    await page.evaluate(() => { HTMLCanvasElement.prototype.captureStream = window.__capture; });
    const r = seen(await page.evaluate(() => __make()));
    check(r.ok && r.frames >= 3, '失敗のあとの書き出しは、いつもどおりできる', J(r));
  }
  check(!errs.length, '画面の例外・アプリの警告0', J(errs));
} finally { await browser.close(); }
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
