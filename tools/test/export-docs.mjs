// #20 item 7: purpose explanations per export group + save confusion guard.
// Static hints JA/EN, all export buttons execute (filenames kept), screenshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(path.join(root, 'src/core.mjs')).href);
const out = process.env.KOMA_EXPORT_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-export-docs-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
// tiny 2-frame GIF for the anim section (independent of gif-large.mjs big cases)
const gifPath = path.join(out, 'anim-src.gif');
{
  const w = 16, h = 16;
  const frame = (r, g, b) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; }
    return { data: d };
  };
  const blob = core.encodeGIF([frame(255, 0, 0), frame(0, 0, 255)], w, h, 7, null);
  fs.writeFileSync(gifPath, Buffer.from(await blob.arrayBuffer()));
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
  await page.evaluate(() => showTab('page'));

  // ---- A. purpose hints present (JA) ----
  const hints = await page.evaluate(() => {
    const t = (s) => document.getElementById('export-modal').textContent.includes(s);
    return {
      finished: t('ここから編集には戻れません'),
      anim: t('動く素材と、コマ撮りの人形のコマ用です'),   // #76 第3段階でコマ撮りも書き出せるようになった
      mask: t('コマの内側が透明なマスク'),
      saveApart: t('完成画像の保存とは別です'),
      noCanva: !t('Canva'),
      pdf: t('PDFで保存'),
      scope: !!document.getElementById('ex-scope'),
    };
  });
  for (const [k, v] of Object.entries(hints)) check(v, `JA hint: ${k}`);
  for (const id of ['ex-png', 'ex-all', 'ex-gif', 'ex-video', 'ex-mask', 'ex-plan',
                    'ex-save', 'ex-resume', 'ex-file-save', 'ex-file-open']) {
    const ok = await page.evaluate((x) => !!document.getElementById(x), id);
    check(ok, `button kept: ${id}`);
  }
  // 廃止したGUIボタンがDOMから消えている（関数とAPIは温存）
  for (const id of ['ex-frames', 'ex-svg']) {
    const gone = await page.evaluate((x) => !document.getElementById(x), id);
    check(gone, `removed GUI button: ${id}`);
  }

  // ---- B. each export executes (filenames + messages unchanged) ----
  const dlName = async (clickId) => {
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.evaluate((x) => document.getElementById(x).click(), clickId),
    ]);
    const name = dl.suggestedFilename();
    try { await dl.delete(); } catch (_) {}
    return name;
  };
  check(/^komacut-p\d+-.*\.png$/.test(await dlName('ex-png')), 'ex-png downloads komacut page PNG');
  check(/^komacut-\d+p-.*\.zip$/.test(await dlName('ex-all')), 'ex-all downloads komacut ZIP');
  check(/^komacut-mask-.*\.png$/.test(await dlName('ex-mask')), 'ex-mask downloads mask PNG');
  // ex-plan は PNG と座標JSONのペアを1クリックで書き出す（#54 第4⑦ 案1）
  const planNames = [];
  {
    const done = new Promise((res) => {
      const h = (d) => { planNames.push(d.suggestedFilename()); d.delete().catch(() => {}); if (planNames.length >= 2) { page.off('download', h); res(); } };
      page.on('download', h);
    });
    await page.evaluate(() => document.getElementById('ex-plan').click());
    await done;
  }
  check(planNames.some((n) => /^komacut-layout-.*\.png$/.test(n)) && planNames.some((n) => /^komacut-layout-.*\.json$/.test(n)),
        'ex-plan downloads PNG + JSON pair', planNames.join(','));
  // API 経路は温存（GUIから外しただけ）。svg は inline で中身、
  // frames は枠PNG群を1つのZIPに束ねて返す（Round 2: headless/outPath 対応のため単一ファイル化）
  const svgApi = await page.evaluate(() => KomaAPI.call('export', { what: 'svg', inline: true }));
  check(svgApi.ok && svgApi.mime === 'image/svg+xml' && svgApi.bytes > 0,
        'API kept: export what:"svg" が動く', JSON.stringify({ ok: svgApi.ok, bytes: svgApi.bytes }));
  const svgMarkup = await page.evaluate((d) => atob(String(d).split(',')[1] || ''), svgApi.dataUrl || '');
  check(/<polygon/.test(svgMarkup), 'API kept: svg にコマのポリゴンが入る', svgMarkup.slice(0, 60));
  const framesCount = await page.evaluate(() => state.panels.length);
  const dlNames = [];
  const onFramesDl = (d) => { dlNames.push(d.suggestedFilename()); d.delete().catch(() => {}); };
  page.on('download', onFramesDl);
  const framesApi = await page.evaluate(() => KomaAPI.call('export', { what: 'frames', save: true }));
  await page.waitForTimeout(500);
  page.off('download', onFramesDl);
  check(framesApi.ok && framesApi.saved === true && framesApi.count === framesCount,
        'API kept: export what:"frames" が動く', JSON.stringify(framesApi));
  check(dlNames.length === 1 && /^komacut-frames-.*\.zip$/.test(dlNames[0]),
        'API kept: frames はZIP 1つで保存される', dlNames.join(','));
  const framesInline = await page.evaluate(() => KomaAPI.call('export', { what: 'frames', inline: true }));
  const fbuf = Buffer.from(String((framesInline.dataUrl || '').split(',')[1] || ''), 'base64');
  const fnames = [];
  { let off = 0; // ZIPのローカルヘッダを辿って名前だけ数える（stdlibのみ）
    while (off + 30 <= fbuf.length && fbuf.readUInt32LE(off) === 0x04034b50) {
      const nl = fbuf.readUInt16LE(off + 26), el = fbuf.readUInt16LE(off + 28);
      fnames.push(fbuf.slice(off + 30, off + 30 + nl).toString());
      off += 30 + nl + el + fbuf.readUInt32LE(off + 18);
    } }
  check(fnames.length === framesCount && fnames.every((n) => /^frame-.*-koma\d+\.png$/.test(n)),
        'API kept: frames のZIPにコマ数ぶん入る', fnames.join(','));
  // CLI 経路でも svg が動く（KomaAPI と同じ操作層）
  const cliOut = path.join(out, 'cli-frames.svg');
  execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'export', '--what', 'svg', '--out', cliOut], {
    encoding: 'utf8', env: { ...process.env, KOMA_SESSION: path.join(out, '.koma-cli-session.json'),
      KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html') } });
  check(fs.existsSync(cliOut) && /<polygon/.test(fs.readFileSync(cliOut, 'utf8')),
        'CLI kept: export --what svg がファイルを書く');
  // anim section appears after a real GIF intake; GIF hint visible; GIF exports
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    showTab('page');
  });
  await page.setInputFiles('#file-input', gifPath);
  await page.waitForFunction(() => document.getElementById('anim-export').style.display !== 'none',
    null, { timeout: 30000 });
  // Phase 3-B: 書き出しは #export-modal-body（hidden modal）へ移設。可視チェック前に開く
  await page.evaluate(() => {
    if (typeof openExportModal === 'function') openExportModal();
    else if (typeof openSection === 'function') openSection('書き出し');
  });
  const animHint = await page.evaluate(() => {
    const box = document.getElementById('anim-export');
    const r = box.getBoundingClientRect();
    return box.textContent.includes('動く素材と、コマ撮りの人形のコマ用です') && r.width > 0;
  });
  check(animHint, 'GIF purpose hint visible with anim content');
  check(/^komacut-p\d+-.*\.gif$/.test(await dlName('ex-gif')), 'ex-gif downloads GIF');
  await page.evaluate(() => {
    document.getElementById('anim-export').scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'export-wide.png') });
  console.log('PASS screenshot export-wide', path.join(out, 'export-wide.png'));

  // ---- C. EN ----
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enHints = await page.evaluate(() => {
    const t = (s) => document.getElementById('export-modal').textContent.includes(s);
    return {
      finished: t('You cannot return to editing from these') || t('Finished images'),
      anim: t('For panels with animated assets or stop-motion mannequins'),
      mask: t('transparent panel interiors'),
      saveApart: t('continue editing'),
      noCanva: !t('Canva'),
      pdf: t('Save this page as PDF'),
      scope: !!document.getElementById('ex-scope'),
      plan: document.getElementById('ex-plan').textContent,
      maskEntry: document.getElementById('ex-mask').textContent,
    };
  });
  for (const [k, v] of Object.entries(enHints)) check(!!v && v !== '', `EN hint: ${k}`, String(v).slice(0, 50));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);

  // ---- D. narrow ----
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(() => showTab('page'));
    // Phase 3-B: 書き出しボタンは #export-modal-body（hidden modal）内。開いてから可視判定
    await narrow.evaluate(() => {
      if (typeof openExportModal === 'function') openExportModal();
      else if (typeof openSection === 'function') openSection('書き出し');
    });
    const nv = await narrow.evaluate(() => {
      // file:// は作品をブラウザに保存しないので、保存は「作業ファイルを保存」（#258）
      const ids = ['ex-png', 'ex-mask', 'ex-plan', 'ex-file-save'];
      const gone = !document.getElementById('ex-frames') && !document.getElementById('ex-svg');
      return gone && ids.every((x) => {
        const r = document.getElementById(x).getBoundingClientRect();
        return r.width > 0;
      });
    });
    check(nv, 'narrow shows export buttons (廃止ボタンは無い)');
    await narrow.screenshot({ path: path.join(out, 'export-narrow.png') });
    console.log('PASS screenshot export-narrow', path.join(out, 'export-narrow.png'));
  } finally { await narrow.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_EXPORT_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Export docs: ${failures} failures`); process.exitCode = failures ? 1 : 0;
