// ノンブル（ページ番号）の描画 (#75):
// PDF束の余白下端に元のページ番号（1始まり）を描く。
// 有無（既定ON）と位置（br/bl/bc）の選択、範囲指定時の番号維持、
// PNGへのnomble拒否、pypdfでページ数・Pillowで各ページ下端の画素独立検証、
// 10ページ通読PDFの生成確認、GUI・CLI・MCPの同期検証。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

try { execFileSync('python3', ['-c', 'import PIL; import pypdf'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowまたはpypdfなし)'); process.exit(0); }

const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { nombleFontSize, resolveNomble, NOMBLE_POSITIONS } = core;
const out = process.env.KOMA_EXPORT_NOMBLE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-export-nomble-'));
fs.mkdirSync(out, { recursive: true });

let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
  if (!ok) failures++;
};

const py = (code, args = []) => execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' }).trim();

// PythonスクリプトでPDFの各ページ画像を取得し、指定領域のダーク画素数を判定
const inspectPdfNomble = (pdfPath) => {
  const pyCode = `
import sys, json
from pypdf import PdfReader
from PIL import Image

r = PdfReader(sys.argv[1])
pages_info = []

for idx, page in enumerate(r.pages):
    img = page.images[0].image
    w, h = img.size
    # 下端余白領域（1920基準で y in [1875, 1920]）
    y0 = int(h - 45)
    y1 = h
    # br: 右下 [w - 130, w - 30]
    # bl: 左下 [30, 130]
    # bc: 中央下 [w//2 - 50, w//2 + 50]
    boxes = {
        'br': (w - 130, y0, w - 30, y1),
        'bl': (30, y0, 130, y1),
        'bc': (w // 2 - 50, y0, w // 2 + 50, y1)
    }
    counts = {}
    for pos, box in boxes.items():
        crop = img.crop(box)
        pixels = crop.load()
        dark = 0
        cw, ch = crop.size
        for x in range(cw):
            for y in range(ch):
                p = pixels[x, y]
                if p[0] < 150 and p[1] < 150 and p[2] < 150:
                    dark += 1
        counts[pos] = dark
    pages_info.append(counts)

print(json.dumps({'count': len(r.pages), 'pages': pages_info}))
`;
  return JSON.parse(py(pyCode, [pdfPath]));
};

// 2つのPDFの指定ページのnomble領域（br）の画素データが一致するか
const compareNombleCrops = (pdf1, pageIdx1, pdf2, pageIdx2) => {
  const pyCode = `
import sys
from pypdf import PdfReader

r1 = PdfReader(sys.argv[1])
r2 = PdfReader(sys.argv[2])
idx1 = int(sys.argv[3])
idx2 = int(sys.argv[4])

img1 = r1.pages[idx1].images[0].image
img2 = r2.pages[idx2].images[0].image

w1, h1 = img1.size
w2, h2 = img2.size

box1 = (w1 - 130, int(h1 - 45), w1 - 30, h1)
box2 = (w2 - 130, int(h2 - 45), w2 - 30, h2)

bytes1 = img1.crop(box1).tobytes()
bytes2 = img2.crop(box2).tobytes()

print('EQUAL' if bytes1 == bytes2 else 'DIFFERENT')
`;
  return py(pyCode, [pdf1, pdf2, String(pageIdx1), String(pageIdx2)]) === 'EQUAL';
};

// ---- A. core: nombleFontSize & resolveNomble ----
{
  check(nombleFontSize(1920) === 38, 'nombleFontSize(1920) is 38px (~2%)');
  check(nombleFontSize(100) === 10, 'nombleFontSize clamps to min 10px');
  check(JSON.stringify(NOMBLE_POSITIONS) === '["br","bl","bc"]', 'supported positions: br, bl, bc');

  check(resolveNomble(undefined).ok && resolveNomble(undefined).nomble.on === true && resolveNomble(undefined).nomble.pos === 'br',
    'resolveNomble(undefined) defaults to on:true, pos:br');
  check(resolveNomble(false).ok && resolveNomble(false).nomble.on === false, 'resolveNomble(false)');
  check(resolveNomble(true).ok && resolveNomble(true).nomble.on === true, 'resolveNomble(true)');
  check(resolveNomble('bl').ok && resolveNomble('bl').nomble.pos === 'bl', 'resolveNomble("bl")');
  check(resolveNomble({ on: false, pos: 'bc' }).ok && resolveNomble({ on: false, pos: 'bc' }).nomble.pos === 'bc' &&
        resolveNomble({ on: false, pos: 'bc' }).nomble.on === false, 'resolveNomble({on:false, pos:"bc"})');
  check(!resolveNomble('invalid').ok && resolveNomble('invalid').code === 'BAD_PAGES', 'resolveNomble rejects invalid string');
  check(!resolveNomble({ pos: 'top' }).ok && resolveNomble({ pos: 'top' }).code === 'BAD_PAGES', 'resolveNomble rejects invalid pos');
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // 4ページ準備
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    for (let i = 0; i < 3; i++) await KomaAPI.call('pages', { action: 'add' });
    state.cur = 0;
  });

  // ---- B. 1. 番号ON（既定）: 4ページPDFで右下にink画素あり ----
  const resPdfDef = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', inline: true }));
  check(resPdfDef.ok && resPdfDef.count === 4, 'export default pdf ok with 4 pages');
  const pdfDefFile = path.join(out, 'nomble-default.pdf');
  fs.writeFileSync(pdfDefFile, Buffer.from(String(resPdfDef.dataUrl).split(',')[1], 'base64'));
  const defInfo = inspectPdfNomble(pdfDefFile);
  check(defInfo.count === 4, 'pypdf reads 4 pages');
  const all4PagesHaveBr = defInfo.pages.every(p => p.br > 15 && p.bl === 0 && p.bc === 0);
  check(all4PagesHaveBr, 'all 4 pages have ink in bottom-right (br) and none in bl/bc', JSON.stringify(defInfo.pages));

  // ---- C. 2. 番号OFF: 右下にink画素なし ----
  const resPdfOff = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', nomble: { on: false }, inline: true }));
  check(resPdfOff.ok && resPdfOff.count === 4, 'export pdf with nomble:{on:false} ok');
  const pdfOffFile = path.join(out, 'nomble-off.pdf');
  fs.writeFileSync(pdfOffFile, Buffer.from(String(resPdfOff.dataUrl).split(',')[1], 'base64'));
  const offInfo = inspectPdfNomble(pdfOffFile);
  const all4PagesHaveNoInk = offInfo.pages.every(p => p.br === 0 && p.bl === 0 && p.bc === 0);
  check(all4PagesHaveNoInk, 'nomble off: zero ink in br/bl/bc on all pages', JSON.stringify(offInfo.pages));

  // ---- D. 3. 位置の切替: bl / bc ----
  const resPdfBl = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', nomble: { on: true, pos: 'bl' }, inline: true }));
  const pdfBlFile = path.join(out, 'nomble-bl.pdf');
  fs.writeFileSync(pdfBlFile, Buffer.from(String(resPdfBl.dataUrl).split(',')[1], 'base64'));
  const blInfo = inspectPdfNomble(pdfBlFile);
  const blMatches = blInfo.pages.every(p => p.bl > 15 && p.br === 0 && p.bc === 0);
  check(blMatches, 'nomble pos:"bl": ink in bottom-left and none in br/bc', JSON.stringify(blInfo.pages[0]));

  const resPdfBc = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', nomble: { on: true, pos: 'bc' }, inline: true }));
  const pdfBcFile = path.join(out, 'nomble-bc.pdf');
  fs.writeFileSync(pdfBcFile, Buffer.from(String(resPdfBc.dataUrl).split(',')[1], 'base64'));
  const bcInfo = inspectPdfNomble(pdfBcFile);
  const bcMatches = bcInfo.pages.every(p => p.bc > 15 && p.br === 0 && p.bl === 0);
  check(bcMatches, 'nomble pos:"bc": ink in bottom-center and none in br/bl', JSON.stringify(bcInfo.pages[0]));

  // ---- E. 4. 範囲指定（例 pages:[1,3]）: 元の番号のまま描画（1と3） ----
  const resPdf13 = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', pages: [1, 3], inline: true }));
  const resPdfP3 = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', pages: [3], inline: true }));
  const resPdfP2 = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', pages: [2], inline: true }));

  const pdf13File = path.join(out, 'nomble-p1-3.pdf');
  const pdfP3File = path.join(out, 'nomble-p3.pdf');
  const pdfP2File = path.join(out, 'nomble-p2.pdf');

  fs.writeFileSync(pdf13File, Buffer.from(String(resPdf13.dataUrl).split(',')[1], 'base64'));
  fs.writeFileSync(pdfP3File, Buffer.from(String(resPdfP3.dataUrl).split(',')[1], 'base64'));
  fs.writeFileSync(pdfP2File, Buffer.from(String(resPdfP2.dataUrl).split(',')[1], 'base64'));

  // pdf13 の 2ページ目 (index 1) は元の3ページ目
  const eqWithPage3 = compareNombleCrops(pdf13File, 1, pdfP3File, 0);
  check(eqWithPage3, 'range [1,3] page 2 nomble matches single-page 3 nomble');

  const diffFromPage2 = !compareNombleCrops(pdf13File, 1, pdfP2File, 0);
  check(diffFromPage2, 'range [1,3] page 2 nomble is NOT renumbered to 2');

  // ---- F. 5. 他の what への nomble 付与は BAD_PAGES で拒否 ----
  const badPng = await page.evaluate(() => KomaAPI.call('export', { what: 'png', nomble: { on: true } }));
  check(!badPng.ok && badPng.error.code === 'BAD_PAGES', 'nomble on png rejected with BAD_PAGES', badPng.error && badPng.error.code);

  const badZip = await page.evaluate(() => KomaAPI.call('export', { what: 'zip', nomble: { on: true } }));
  check(!badZip.ok && badZip.error.code === 'BAD_PAGES', 'nomble on zip rejected with BAD_PAGES', badZip.error && badZip.error.code);

  const badPos = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', nomble: { pos: 'top' } }));
  check(!badPos.ok && badPos.error.code === 'BAD_PAGES', 'invalid nomble pos rejected with BAD_PAGES');

  // PNG/ZIP にはノンブルを描かないことの確認（PNG書き出し画像の下端余白に ink 画素がないこと）
  const pngDef = await page.evaluate(() => KomaAPI.call('export', { what: 'png', inline: true }));
  const pngFile = path.join(out, 'check-png.png');
  fs.writeFileSync(pngFile, Buffer.from(String(pngDef.dataUrl).split(',')[1], 'base64'));
  const pngDark = +py(`
import sys
from PIL import Image
im = Image.open(sys.argv[1])
w, h = im.size
crop = im.crop((w - 130, int(h - 45), w - 30, h))
pixels = crop.load()
dark = 0
for x in range(crop.size[0]):
    for y in range(crop.size[1]):
        p = pixels[x, y]
        if p[0] < 150 and p[1] < 150 and p[2] < 150 and p[3] > 0:
            dark += 1
print(dark)
`, [pngFile]);
  check(pngDark === 0, 'png export never has nomble pixels', `dark=${pngDark}`);

  // ---- G. 受け入れ条件: 10ページ作品の通読PDF書き出し ----
  await page.evaluate(async () => {
    // 現在4ページ。6ページ追加して10ページにする
    for (let i = 0; i < 6; i++) await KomaAPI.call('pages', { action: 'add' });
    state.cur = 0;
  });
  const resPdf10 = await page.evaluate(() => KomaAPI.call('export', { what: 'pdf', inline: true }));
  check(resPdf10.ok && resPdf10.count === 10, '10-page document exports to 10-page PDF', `count=${resPdf10.count}`);
  const pdf10File = path.join(out, 'nomble-10pages.pdf');
  fs.writeFileSync(pdf10File, Buffer.from(String(resPdf10.dataUrl).split(',')[1], 'base64'));
  const info10 = inspectPdfNomble(pdf10File);
  check(info10.count === 10, 'pypdf confirms exactly 10 pages');
  const all10PagesNomble = info10.pages.every((p, idx) => p.br > 15 && p.bl === 0 && p.bc === 0);
  check(all10PagesNomble, 'all 10 pages have nomble ink in bottom-right (including page 10)',
    `page1=${info10.pages[0].br}, page10=${info10.pages[9].br}`);

  // ---- H. GUI: ノンブル行UI（表示・切替・UIPREF同期） ----
  const guiCheck = await page.evaluate(() => {
    const row = document.getElementById('ex-nomble-row');
    const onEl = document.getElementById('ex-nomble-on');
    const posEl = document.getElementById('ex-nomble-pos');
    const initial = {
      rowExists: !!row,
      checked: onEl.checked,
      pos: posEl.value,
      posDisabled: posEl.disabled
    };
    // OFF に切り替える
    onEl.checked = false;
    onEl.dispatchEvent(new Event('change', { bubbles: true }));
    const afterOff = {
      prefOn: UIPREF.nomble.on,
      posDisabled: posEl.disabled
    };
    // 位置を bl に変更し、ON に戻す
    posEl.value = 'bl';
    posEl.dispatchEvent(new Event('change', { bubbles: true }));
    onEl.checked = true;
    onEl.dispatchEvent(new Event('change', { bubbles: true }));
    const afterBl = {
      prefPos: UIPREF.nomble.pos,
      prefOn: UIPREF.nomble.on,
      posDisabled: posEl.disabled
    };
    // 元の既定 (ON, br) に戻す
    posEl.value = 'br';
    posEl.dispatchEvent(new Event('change', { bubbles: true }));
    return { initial, afterOff, afterBl };
  });
  check(guiCheck.initial.rowExists && guiCheck.initial.checked && guiCheck.initial.pos === 'br' && !guiCheck.initial.posDisabled,
    'GUI: initial nomble controls state (checked: true, pos: br)', JSON.stringify(guiCheck.initial));
  check(guiCheck.afterOff.prefOn === false && guiCheck.afterOff.posDisabled === true,
    'GUI: unchecking nomble disables pos select and saves to UIPREF', JSON.stringify(guiCheck.afterOff));
  check(guiCheck.afterBl.prefPos === 'bl' && guiCheck.afterBl.prefOn === true && guiCheck.afterBl.posDisabled === false,
    'GUI: setting pos to bl saves to UIPREF', JSON.stringify(guiCheck.afterBl));

  // ---- I. CLI: --nomble / --nomble-pos ----
  const cliPdf = path.join(out, 'cli-nomble.pdf');
  const cliSession = path.join(out, '.koma-cli-nomble.json');
  const cli = (args) => execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), ...args],
    { encoding: 'utf8', env: { ...process.env, KOMA_SESSION: cliSession,
      KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html') } });

  // 1ページ追加して2ページにする
  cli(['call', 'pages', '--json', '{"action":"add"}']);
  cli(['export', '--what', 'pdf', '--nomble', 'off', '--out', cliPdf, '--overwrite']);   // 同じファイルに書き直す（M-17：上書きは明示する）
  const cliOffInfo = inspectPdfNomble(cliPdf);
  check(cliOffInfo.count === 2 && cliOffInfo.pages.every(p => p.br === 0 && p.bl === 0),
    'CLI: export --what pdf --nomble off writes PDF without nomble');

  cli(['export', '--what', 'pdf', '--nomble', 'on', '--nomble-pos', 'bl', '--out', cliPdf, '--overwrite']);
  const cliBlInfo = inspectPdfNomble(cliPdf);
  check(cliBlInfo.count === 2 && cliBlInfo.pages.every(p => p.bl > 15 && p.br === 0),
    'CLI: export --what pdf --nomble on --nomble-pos bl writes PDF with bottom-left nomble');

  let cliBadRejected = false;
  try {
    cli(['export', '--what', 'png', '--nomble', 'on', '--out', path.join(out, 'cli-bad.png')]);
  } catch (e) {
    cliBadRejected = ((e.stdout || '') + (e.stderr || '')).includes('BAD_PAGES');
  }
  check(cliBadRejected, 'CLI: export --what png with --nomble rejected as BAD_PAGES');

  // ---- J. MCP schema check ----
  const mcpFile = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
  check(mcpFile.includes('nomble: z.union'), 'MCP tools schema includes nomble parameter');

  // ---- K. describe doc check ----
  const desc = await page.evaluate(() => KomaAPI.call('describe'));
  const exCmd = desc.ok && desc.commands.find(c => c.name === 'export');
  check(!!exCmd && exCmd.args && exCmd.args.nomble !== undefined,
    'describe command has export.args.nomble documented');

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_EXPORT_NOMBLE_OUT) fs.rmSync(out, { recursive: true, force: true });
}

console.log(`Export nomble: ${failures} failures`);
process.exitCode = failures ? 1 : 0;
