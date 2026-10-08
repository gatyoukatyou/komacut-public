/** 12書体の描画とオフライン書き出し（Issue #86 4b′）。
 * - 12書体すべてで文字を描き、書き出した PNG に実際にインクがあること
 *   （Pillow があれば別実装で開いて画素を見る。無ければ stdlib で署名・寸法を確認し、
 *     ブラウザ復号でインクを数える。どちらを使ったかを出力する＝黙って減らさない）
 * - ネットワーク遮断下でも書体を選んで書き出せ、例外が出ず PNG が壊れないこと
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/webfont-render.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const { FONTS } = await import(pathToFileURL(path.join(root, 'src/core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
console.log(`画素の検証: ${havePillow ? 'Pillow（別実装）' : 'stdlib（署名・寸法）＋ブラウザ復号'}`);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-webfont-'));
const inkInPillow = (file) => {
  const out = execFileSync('python3', ['-c',
    'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGB")\n' +
    'px=im.load(); w,h=im.size; n=0\n' +
    'for y in range(0,h,2):\n' +
    '  for x in range(0,w,2):\n' +
    '    r,g,b=px[x,y]\n' +
    '    if r<245 or g<245 or b<245: n+=1\n' +
    'print(json.dumps({"w":w,"h":h,"ink":n}))', file], { encoding: 'utf8' });
  return JSON.parse(out);
};
const pngHeader = (buf) => {
  const sig = buf.slice(0, 8).toString('hex');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return { sig, w, h, ok: sig === '89504e470d0a1a0a' };
};

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  // 1枚のページに1つの吹き出しを置き、書体を変えて書き出す
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'ja-JP' })).newPage();
  const errs = [];
  collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(500);

  const setup = async (fontId) => page.evaluate(async (f) => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st = await KomaAPI.call('state');
    const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'あ漢字' });
    await KomaAPI.call('balloon', { action:'set', balloonId: r.balloonId, font: f, size: 90, x: 300, y: 700, w: 400, h: 200 });
    const ex = await KomaAPI.call('export', { what: 'png', inline: true });
    return ex.dataUrl;
  }, fontId);

  console.log('\n--- 12書体すべてで描画 → PNG にインクがある ---');
  for (const f of FONTS) {
    const id = f[0];
    const dataUrl = await setup(id);
    const file = path.join(TMP, `font-${id}.png`);
    const buf = Buffer.from(String(dataUrl).split(',')[1], 'base64');
    fs.writeFileSync(file, buf);
    if (havePillow) {
      const r = inkInPillow(file);
      check(r.ok !== false && r.ink > 0, `${id}（${f[1]}）が描かれている`, `ink=${r.ink} ${r.w}x${r.h}`);
    } else {
      const h = pngHeader(buf);
      const ink = await page.evaluate(async (u) => {
        const im = new Image(); await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = u; });
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 8) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) n++;
        return n;
      }, dataUrl);
      check(h.ok && h.w > 0 && h.h > 0 && ink > 0, `${id}（${f[1]}）が描かれている`, `ink=${ink} ${h.w}x${h.h}`);
    }
  }

  console.log('\n--- オフラインでも書体を選んで書き出せる ---');
  const off = await (await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'ja-JP' })).newPage();
  const offErrs = [];
  collectPageErrors(off, offErrs);
  await off.context().setOffline(true);
  await off.route(/^https?:/, r => r.abort());
  await off.goto(pathToFileURL(STUDIO).href);
  await off.evaluate(() => window.KOMA_READY);
  await off.waitForTimeout(400);
  const dataUrl = await off.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st = await KomaAPI.call('state');
    const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'あ漢字' });
    await KomaAPI.call('balloon', { action:'set', balloonId: r.balloonId, font: 'brush', size: 90 });   // Web フォントを選ぶ
    return (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  });
  const offFile = path.join(TMP, 'offline.png');
  fs.writeFileSync(offFile, Buffer.from(String(dataUrl).split(',')[1], 'base64'));
  check(offErrs.length === 0, 'オフラインでも例外なし', offErrs.join(';'));
  if (havePillow) {
    const r = inkInPillow(offFile);
    check(r.ok !== false && r.ink > 0, 'オフラインの PNG が Pillow で開け、文字が描かれている', `ink=${r.ink}`);
  } else {
    const h = pngHeader(fs.readFileSync(offFile));
    check(h.ok && h.w > 0, 'オフラインの PNG が壊れていない（署名・寸法）', JSON.stringify(h));
  }
  check(errs.length === 0, 'file:// で画面の例外なし', errs.join(';'));
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
