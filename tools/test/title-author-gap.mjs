/*
 * 見出しと作者名の最小すき間・帯内配分・大文字時の比率縮小の試験（KC-TITLE-GAP・#355）。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/title-author-gap.mjs
 *
 * すき間と帯の端は、描いた字の画素（不透明度 50% 以上の行）で数える。許容は 0px。
 * - A. core の純粋関数と幾何不変性：
 *      titleMinGap（max(6, round(aS * 0.12))）・fitTitleRows（すき間が足りていれば不変・足りなければ先に見出しを帯の上の空きへ上げ、
 *      足りない分だけ作者名を下げる・動かすのは整数の行・収まらなければ fits=false）。
 *      全5判型 × 1,152通り（合計 5,760通り）で titleBandLayout の band と layoutFromSpec のコマ座標が直す前と 1px も変わらないこと。
 * - B. 書き出しの画素（通常 v4 ＋ 断ち切り bleed3・tachiT、Pillow でも別に確かめる）：
 *      揃え（left・center・right）× titleGap（50・75・100・150・200）× 書体（mincho・sans・antigo）の 135通り＋
 *      グレー塗りの断ち切りコマ上（縁取り描画 over 経路）で、2行が重ならず空白行が minGap 以上・帯からはみ出さないこと。
 *      Pillow では、見出しの上に空きがある設定で作者名の位置が直す前と同じ（コマの枠との間が狭くならない）ことも見る。
 * - C. アプリの drawTitleAndCredit をそのまま動かす 5判型 × 書体の組4（明朝・ゴシック・アンチゴチ・明朝＋ゴシック）× 文2 × 大きさ16 × 間24
 *      （15,360通り）：描いた fillText を記録し、試験の側で別に画素を測る。
 *      すき間 >= minGap・動かした設定と縮めた設定は2行とも帯の中・すき間が足りていた設定は位置も大きさも不変
 *      （書体によっては、もとの位置で字が帯の端から少し出る。そのまま残す）・作者名が下がるのは見出しが帯の上端に着いたときだけ・
 *      縮めは直す前の大きさで収まらないときだけ・縮めすぎない・横幅の縮め（fitText）との併用。
 * - D. 遅れて届く書体：アプリと同じ経路（Google Fonts の CSS → 書体ファイル）で、どちらも届く前に一度描き、CSS だけ届けて描き、
 *      書体も届けて描き直す。どの時点でも、すき間 >= minGap・帯の中になること（測った結果の覚えが古いまま使われないこと）。
 *      要求には試験の側で答え、外へはつながない。書体ファイルは端末にあるもの（KOMA_TEST_FONT で指定できる）。
 *      見つからない端末ではこの項目だけ SKIP。
 *
 * 外部には接続しない（要求はすべて止める）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`);
  if (!ok) failures++;
};

try {
  execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' });
} catch (_) {
  console.log('SKIP (Pillowなし)');
  process.exit(0);
}

const core = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
const {
  PAGES, templatesForShape, panelShapeOf, titleBandHeight, titleBandLayout, titleMinGap, fitTitleRows,
  clampTitleSize, clampAuthorSize, clampRange, layoutFromSpec
} = core;

// D で「遅れて届く書体」に使う書体ファイル（端末にあるもの。記号だけの書体は外す）
function findFontFile() {
  const known = [process.env.KOMA_TEST_FONT,
    '/System/Library/Fonts/Supplemental/Arial Black.ttf', '/System/Library/Fonts/Supplemental/Georgia.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf'
  ];
  for (const f of known.filter(Boolean)) if (fs.existsSync(f)) return f;
  const skip = /symbol|emoji|webding|wingding|dingbat|icon|braille|music|math/i;
  const walk = (d, depth) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return null; } // 読めないフォルダは飛ばす（無い・権限なし）
    for (const e of list) {
      const f = path.join(d, e.name);
      if (e.isFile() && /\.(ttf|otf)$/i.test(e.name) && !skip.test(e.name)) return f;
      if (e.isDirectory() && depth > 0) { const r = walk(f, depth - 1); if (r) return r; }
    }
    return null;
  };
  for (const d of ['/System/Library/Fonts', '/usr/share/fonts', '/usr/local/share/fonts']) { const r = walk(d, 3); if (r) return r; }
  return null;
}

const SHAPES = ['v', 'v45', 'sq', 'wide', 'blog'];
const FONTS = ['mincho', 'sans', 'antigo'];
const TSIZES = [30, 60, 80, 100];
const ASIZES = [30, 55, 80, 100];
const GAPS = [50, 75, 95, 100, 150, 200];
const SPACES = [0, 35, 100, 200];

// 直す前の帯の高さの基準式（1px も変わっていないことを独立に照合する）
function legacyBandAndPos(H, margin, pg) {
  const bandL = titleBandHeight(H, 2), rowH = bandL / 2;
  const tS = Math.round(rowH * clampTitleSize(pg.titleSize) / 100);
  const aS = Math.round(rowH * clampAuthorSize(pg.authorSize) / 100);
  const gapK = clampRange('titleGap', pg.titleGap) / 100;
  const spaceK = clampRange('titleSpace', pg.titleSpace) / 100;
  const cy = margin + bandL / 2;
  const gapL = Math.min(rowH, Math.max(rowH / 2, tS * 0.25 + aS * 0.75));
  const tY = cy - gapL / 2, aY = tY + gapL * gapK;
  const textBottom = aY + aS / 2;
  const below = Math.max(0, margin + bandL - (cy + gapL / 2 + aS / 2));
  const band = (gapK === 1 && spaceK === 1) ? bandL : Math.max(0, Math.round(textBottom + below * spaceK - margin));
  return { band, tY, aY, tS, aS };
}

console.log('--- A. core（最小すき間・帯内配分・全5,760通りの帯とコマ座標の不変性） ---');
{
  check(
    titleMinGap(30) === 6 && titleMinGap(50) === 6 && titleMinGap(54) === 6 &&
    titleMinGap(55) === 7 && titleMinGap(63) === 8 && titleMinGap(92) === 11 && titleMinGap(115) === 14,
    'titleMinGap：max(6, round(aS * 0.12))'
  );

  // 行は字の画素がかかる行（{top, bot}・両端を含む）。帯の中の行は [margin, margin+band-1]
  // すき間（空白の行）がすでに足りている場合は tY・aY を 1px も動かさない
  const widePos = { tY: 120, aY: 200, tS: 69, aS: 63 };
  const wideFit = fitTitleRows(230, 40, widePos, { top: 90, bot: 150 }, { top: 170, bot: 225 });
  check(
    wideFit.fits && wideFit.minGap === 8 && wideFit.tY === 120 && wideFit.aY === 200,
    'fitTitleRows：すき間が最小値以上なら元の位置のまま変えない',
    JSON.stringify(wideFit)
  );

  // 足りない分は、見出しの上に空きがあれば見出しだけを上げる（作者名とコマの間を残す）。動かすのは整数の行
  const roomPos = { tY: 122.75, aY: 187.25, tS: 69, aS: 63 };
  const roomFit = fitTitleRows(197, 40, roomPos, { top: 90, bot: 153 }, { top: 156, bot: 215 });
  const roomGap = 156 - (153 - (roomPos.tY - roomFit.tY)) - 1;
  check(
    roomFit.fits && roomFit.aY === roomPos.aY && roomFit.tY === 116.75 && roomGap === roomFit.minGap,
    'fitTitleRows：見出しの上に空きがあれば見出しだけを整数の行で上げて minGap を確保する（作者名は動かさない）',
    JSON.stringify({ tY: roomFit.tY, aY: roomFit.aY, gap: roomGap })
  );

  // 見出しの上の空きで足りないときは、見出しを帯の上端まで上げ、残りだけ作者名を下げる
  const tightPos = { tY: 75.5, aY: 130.5, tS: 69, aS: 63 };
  const tightFit = fitTitleRows(164, 40, tightPos, { top: 44, bot: 107 }, { top: 100, bot: 159 });
  const up = tightPos.tY - tightFit.tY, down = tightFit.aY - tightPos.aY;
  check(
    tightFit.fits && up === 4 && down === 12 && 44 - up === 40 && (100 + down) - (107 - up) - 1 === 8 && 159 + down <= 203,
    'fitTitleRows：見出しの上の空きで足りないときは、見出しを帯の上端まで上げ、残りだけ作者名を下げる',
    JSON.stringify({ up, down })
  );

  // 書体によっては、もとの位置で見出しが帯の上に出ている（Noto Serif CJK など）。動かすときは2行とも帯の中へ下げ、足りているときは触らない
  const highPos = { tY: 97.5, aY: 160, tS: 115, aS: 92 };
  const highFit = fitTitleRows(230, 40, highPos, { top: 38, bot: 149 }, { top: 150, bot: 236 });
  const highKeep = fitTitleRows(230, 40, highPos, { top: 38, bot: 149 }, { top: 170, bot: 256 });
  check(
    highFit.fits && 38 + highFit.tY - highPos.tY === 40 && (150 + highFit.aY - highPos.aY) - (149 + highFit.tY - highPos.tY) - 1 === highFit.minGap &&
      highKeep.tY === highPos.tY && highKeep.aY === highPos.aY,
    'fitTitleRows：もとの位置で見出しが帯の上に出ている書体では、動かすときだけ2行とも帯の中へ下げる（すき間が足りていれば触らない）',
    JSON.stringify({ highFit, highKeep })
  );

  // 2行の字と最小のすき間が帯の行に収まらない場合は fits: false を返す
  const overFit = fitTitleRows(173, 40, { tY: 97.5, aY: 155, tS: 115, aS: 115 }, { top: 43, bot: 149 }, { top: 102, bot: 208 });
  check(overFit.fits === false && overFit.minGap === 14, 'fitTitleRows：2行の字＋minGap が帯の行を超えるときは fits=false');

  // 全5判型 × 3書体 × 4×4サイズ × 6×4間隔 = 5,760通り（1判型あたり 1,152通り）の帯・コマ座標不変チェック
  let checked = 0, bandDiff = 0, panelDiff = 0;
  for (const sh of SHAPES) {
    const H = PAGES[sh].H, M = 40;
    const tpl = templatesForShape(sh).find(t => !t.panels.some(p => p.bleed))?.id || templatesForShape(sh)[0].id;
    for (const f of FONTS) for (const ts of TSIZES) for (const as of ASIZES) for (const g of GAPS) for (const sp of SPACES) {
      checked++;
      const pg = { title: '地元のLLM', author: '作：ガチョウ課長', showTitle: true, titleFont: f, authorFont: f, titleSize: ts, authorSize: as, titleGap: g, titleSpace: sp };
      const cur = titleBandLayout(H, M, pg);
      const want = legacyBandAndPos(H, M, pg);
      if (cur.band !== want.band || cur.tY !== want.tY || cur.aY !== want.aY) bandDiff++;
      const lay = layoutFromSpec({ page: { shape: sh, margin: M }, pages: [{ template: tpl, ...pg }] }, 0);
      const wantShapes = lay.panels.map(p => panelShapeOf(p, { ...lay.page, top: want.band }, lay.gutter));
      if (lay.page.top !== want.band || JSON.stringify(lay.shapes) !== JSON.stringify(wantShapes)) panelDiff++;
    }
  }
  check(
    checked === 5760 && bandDiff === 0 && panelDiff === 0,
    '全5判型 × 1,152通り（5,760通り）で帯の高さと layoutFromSpec のコマ座標が直す前と完全一致',
    JSON.stringify({ checked, bandDiff, panelDiff })
  );
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'title-gap-'));
const browser = await chromium.launch({ executablePath: CHROME || undefined });

try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  await ctx.route(/^https?:/, r => r.abort());
  const errs = [];
  const page = await ctx.newPage();
  collectPageErrors(page, errs);
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. 画素検証（揃え×titleGap×書体×通常/断ち切りテンプレート＋Pillow照合） ---');
  const pix = await page.evaluate(async () => {
    const aligns = ['left', 'center', 'right'];
    const gaps = [50, 75, 100, 150, 200];
    const fonts = ['mincho', 'sans', 'antigo'];
    const tpls = ['v4', 'bleed3', 'tachiT'];
    const c = document.createElement('canvas');

    const measureBandInk = (threshold) => {
      c.width = PW(); c.height = PH();
      const x = c.getContext('2d', { willReadFrequently: true });
      renderTo(x, false, state.paper);
      const band = titleTop(), M = state.margin, W = c.width;
      const yEnd = Math.min(c.height, M + band);
      const data = x.getImageData(0, 0, W, yEnd).data;
      const darkRows = [];
      for (let y = 0; y < yEnd; y++) {
        const off = y * W * 4;
        for (let col = M - 4; col < W - M + 4; col++) {
          const i = off + col * 4;
          if (data[i] < threshold && data[i + 1] < threshold && data[i + 2] < threshold) {
            darkRows.push(y);
            break;
          }
        }
      }
      const runs = [];
      for (const y of darkRows) {
        if (!runs.length || y > runs[runs.length - 1][1] + 4) runs.push([y, y]);
        else runs[runs.length - 1][1] = y;
      }
      return { band, M, runs };
    };

    let count = 0;
    const fails = [];
    for (const tpl of tpls) {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: tpl, keepContent: false });
      for (const f of fonts) for (const al of aligns) for (const g of gaps) {
        count++;
        await KomaAPI.call('setPage', {
          title: '地元のLLM', author: '作：ガチョウ課長', showTitle: true,
          titleFont: f, authorFont: f, titleAlign: al,
          titleSize: 60, authorSize: 55, titleGap: g, titleSpace: 35, showCredit: false
        });
        const L = titleBandLayout(PH(), state.margin, P());
        const minGap = titleMinGap(L.aS);
        // 文字色 #111 (17) と紙色 #fff (255) の 50% 被覆境界（136）で実字形の空白行 >= minGap を確かめる
        const m136 = measureBandInk(136);
        const gap136 = m136.runs.length === 2 ? (m136.runs[1][0] - m136.runs[0][1] - 1) : -1;
        // 帯の行は [M, M+band-1]。見出しが帯の上（紙の余白）にはみ出さないこと（作者名の下端は走査の範囲で見ている）
        if (m136.runs.length !== 2 || gap136 < minGap || m136.runs[0][0] < m136.M) {
          fails.push({ tpl, f, al, g, minGap, gap136, runs: m136.runs });
        }
      }
    }

    // 断ち切りコマにグレートーンを敷き、縁取り（over 経路）でも2行の字が欠けず minGap 以上のすき間があることを確かめる
    let grayCount = 0;
    const grayFails = [];
    for (const tpl of ['bleed3', 'tachiT']) {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: tpl, keepContent: false });
      const topPanel = state.panels.find(p => p.bleed) || state.panels[0];
      await KomaAPI.call('setPanel', { panelId: topPanel.id, bg: 'gray' });
      for (const al of aligns) for (const g of [50, 75, 100]) {
        grayCount++;
        await KomaAPI.call('setPage', {
          title: '地元のLLM', author: '作：ガチョウ課長', showTitle: true,
          titleFont: 'sans', authorFont: 'sans', titleAlign: al,
          titleSize: 60, authorSize: 55, titleGap: g, titleSpace: 35, showCredit: false
        });
        const L = titleBandLayout(PH(), state.margin, P());
        const minGap = titleMinGap(L.aS);
        // グレー背景（約180）と白縁取り（255）の上の黒字（<100）を走査
        const m100 = measureBandInk(100);
        const gap100 = m100.runs.length === 2 ? (m100.runs[1][0] - m100.runs[0][1] - 1) : -1;
        if (m100.runs.length !== 2 || gap100 < minGap || m100.runs[0][0] < m100.M) {
          grayFails.push({ tpl, al, g, minGap, gap100, runs: m100.runs });
        }
      }
    }

    // Pillow 独立検証用に代表的な書き出し PNG（左揃え・gap 50 / 中央揃え・gap 100 / 断ち切り bleed3・gap 50）を返す
    // 直す前の作者名の画素の下端：横幅の縮めだけの大きさで、titleBandLayout の位置に描いたとき（試験の側で描いて測る）
    const oldAuthorBot = () => {
      const pg = P(), H = PH(), M = state.margin, inner = PW() - M * 2, rowH = titleBandHeight(H, 2) / 2;
      const ck = document.createElement('canvas').getContext('2d');
      const tf = s => `700 ${s}px ${FONTMAP[resolveTitleFont(pg.titleFont)]}`, af = s => `500 ${s}px ${FONTMAP[resolveAuthorFont(pg.authorFont)]}`;
      const tFit = fitText(ck, pg.title, tf, Math.round(rowH * clampTitleSize(pg.titleSize) / 100), inner, 10);
      const aFit = fitText(ck, pg.author, af, Math.round(rowH * clampAuthorSize(pg.authorSize) / 100), inner, 10);
      const pos = titleBandLayout(H, M, pg, { t: tFit.size, a: aFit.size });
      const al = (pg.titleAlign || 'center') === 'left' ? 'left' : 'right', x = al === 'left' ? M : PW() - M;
      const h = aFit.size * 3, y0 = Math.floor(pos.aY - aFit.size * 1.5), cv = document.createElement('canvas'); cv.width = PW(); cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.font = af(aFit.size); cx.textAlign = al; cx.textBaseline = 'middle'; cx.fillStyle = '#000'; cx.fillText(aFit.text, x, pos.aY - y0);
      const d = cx.getImageData(0, 0, cv.width, h).data;
      for (let r = h - 1; r >= 0; r--) for (let i = r * cv.width * 4 + 3, e = i + cv.width * 4; i < e; i += 4) if (d[i] >= 128) return y0 + r;
      return -1;
    };
    const shots = [];
    for (const [name, tpl, al, g, ts, as] of [
      ['v4-left-75.png', 'v4', 'left', 75, 60, 55],
      ['v4-left-50.png', 'v4', 'left', 50, 60, 55],
      ['v4-center-100.png', 'v4', 'center', 100, 60, 55],
      ['bleed3-left-50.png', 'bleed3', 'left', 50, 60, 55],
      ['v4-shrunk-100-50.png', 'v4', 'left', 50, 100, 100]
    ]) {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: tpl, keepContent: false });
      await KomaAPI.call('setPage', {
        title: '地元のLLM', author: '作：ガチョウ課長', showTitle: true,
        titleFont: 'mincho', authorFont: 'sans', titleAlign: al,
        titleSize: ts, authorSize: as, titleGap: g, titleSpace: 35, showCredit: false
      });
      const url = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
      const band = titleTop(), M = state.margin;
      const L = titleBandLayout(PH(), M, P());
      shots.push({ name, url, band, M, rawMinGap: titleMinGap(L.aS), oldAuthorBot: ts === 60 ? oldAuthorBot() : null });
    }

    return { count, fails, grayCount, grayFails, shots };
  });

  check(
    pix.count === 135 && pix.fails.length === 0,
    '揃え(3)×titleGap(5)×書体(明朝・ゴシック・アンチゴチ)×テンプレート(v4・bleed3・tachiT) 135通りすべてで字が重ならず画素すき間 >= minGap・見出しが帯の上にはみ出さない',
    pix.fails.length ? JSON.stringify(pix.fails.slice(0, 5)) : `count=${pix.count}`
  );
  check(
    pix.grayCount === 18 && pix.grayFails.length === 0,
    '断ち切りコマ（bleed3・tachiT）のグレー地＋白縁取り上でも2行の字が欠けず画素すき間 >= minGap',
    pix.grayFails.length ? JSON.stringify(pix.grayFails) : `count=${pix.grayCount}`
  );

  // 別実装（Python Pillow）で書き出し PNG の画素行を独立検査
  const pyMeta = [];
  for (const s of pix.shots) {
    const f = path.join(tmp, s.name);
    fs.writeFileSync(f, Buffer.from(s.url.split(',')[1], 'base64'));
    pyMeta.push({ file: f, name: s.name, band: s.band, M: s.M, oldAuthorBot: s.oldAuthorBot });
  }
  const pySrc = `
import json, sys
from PIL import Image
out = []
for item in json.loads(sys.argv[1]):
    im = Image.open(item['file']).convert('L')
    w, h = im.size
    px = im.load()
    m, band = item['M'], item['band']
    rows = []
    for y in range(0, min(h, m + band)):
        if any(px[x, y] < 136 for x in range(m - 4, w - m + 4)):
            rows.append(y)
    runs = []
    for y in rows:
        if not runs or y > runs[-1][1] + 4:
            runs.append([y, y])
        else:
            runs[-1][1] = y
    gap = (runs[1][0] - runs[0][1] - 1) if len(runs) == 2 else -1
    # コマの枠の上端：帯の下端より下で、左の余白の内側に横に長く暗い行
    frame = next((y for y in range(m + band - 2, h) if sum(1 for x in range(m + 60, m + 400) if px[x, y] < 136) > 300), -1)
    out.append({'name': item['name'], 'runs': runs, 'gap': gap, 'frame': frame, 'oldAuthorBot': item['oldAuthorBot']})
print(json.dumps(out))
`;
  const pilRes = JSON.parse(execFileSync('python3', ['-I', '-c', pySrc, JSON.stringify(pyMeta)], { encoding: 'utf8' }));
  // 縮小ケース（100/100/gap50）では縮小後の aS（約90px → minGap 11px）以上、既定サイズ（60/55）では 8px 以上
  const pilOk = pilRes.every(r => r.runs.length === 2 && r.gap >= (r.name.includes('shrunk') ? 10 : 8) && r.runs[0][0] >= 40);
  check(pilOk, '別実装（Pillow）で書き出し PNG を開いても2行が分離し最小すき間以上ある・見出しが帯の上にはみ出さない', JSON.stringify(pilRes));
  // 見出しの上に空きがある設定（60/55・titleGap 50〜100・コマとの間 35）では、作者名は直す前の位置のまま（コマの枠との間が狭くならない）
  const keep = pilRes.filter(r => r.oldAuthorBot != null);
  check(
    keep.length === 4 && keep.every(r => r.runs.length === 2 && r.runs[1][1] === r.oldAuthorBot && r.frame > r.runs[1][1]),
    '見出しの上に空きがある設定では作者名が直す前の位置のまま（Pillow で書き出し PNG の作者名の下端とコマの枠を見る）',
    JSON.stringify(keep.map(r => ({ name: r.name, authorBot: r.runs[1] && r.runs[1][1], old: r.oldAuthorBot, frame: r.frame, space: r.frame - (r.runs[1] ? r.runs[1][1] : 0) - 1 }))));

  console.log('--- C. アプリの drawTitleAndCredit で 5判型 × 書体の組4 × 文2 × 大きさ16 × 間24（15,360通り） ---');
  const grid = await page.evaluate(async () => {
    const shapes = ['v', 'v45', 'sq', 'wide', 'blog'];
    const fonts = [['mincho', 'mincho'], ['sans', 'sans'], ['antigo', 'antigo'], ['mincho', 'sans']];
    const texts = [['地元のLLM', '作：ガチョウ課長'], ['週末の山歩きとお弁当日記', '作・絵：ガチョウ課長とその仲間たち']];
    const tSizes = [30, 60, 80, 100], aSizes = [30, 55, 80, 100], gaps = [50, 75, 95, 100, 150, 200], spaces = [0, 35, 100, 200];
    // 字の画素は試験の側で測る（アプリの inkRows とは別に書く）：記録した fillText を透明な紙に同じ位置で描き、不透明度 128 以上の行
    const sc = document.createElement('canvas'), sx = sc.getContext('2d', { willReadFrequently: true }), memo = new Map();
    const inkOf = (k, W) => {
      const key = [k.font, k.align, k.x, k.y, k.s].join('\n');
      if (memo.has(key)) return memo.get(key);
      const h = Math.ceil(k.px * 3) + 4, y0 = Math.floor(k.y - k.px * 1.5);
      sc.width = W; sc.height = h;
      sx.font = k.font; sx.textAlign = k.align; sx.textBaseline = 'middle'; sx.fillStyle = '#000';
      sx.fillText(k.s, k.x, k.y - y0);
      const d = sx.getImageData(0, 0, W, h).data;
      const has = r => { for (let i = r * W * 4 + 3, e = i + W * 4; i < e; i += 4) if (d[i] >= 128) return true; return false; };
      let top = 0, bot = h - 1;
      while (top <= bot && !has(top)) top++;
      while (bot >= top && !has(bot)) bot--;
      const r = top > bot || top === 0 || bot === h - 1 ? null : { top: y0 + top, bot: y0 + bot };
      memo.set(key, r);
      return r;
    };
    const out = { total: 0, missing: 0, gapFails: [], bandFails: [], kept: 0, keptOut: 0, keptChanged: [], authorDownWithRoom: [], unneeded: [], tooMuch: [], shrunk: 0, minRatio: 1, minCase: null, authorDown: 0 };
    const showCredit = state.showCredit;
    state.showCredit = false;
    for (const sh of shapes) {
      await KomaAPI.call('setPage', { shape: sh });
      const W = PW(), H = PH(), M = state.margin, inner = W - M * 2, rowH = titleBandHeight(H, 2) / 2;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c = cv.getContext('2d'); let calls = [];
      c.fillText = function (s, x, y) { calls.push({ s, x, y, font: this.font, align: this.textAlign, px: +/(\d+(?:\.\d+)?)px/.exec(this.font)[1] }); };
      const ck = document.createElement('canvas').getContext('2d');
      for (const [title, author] of texts) for (const [tf, af] of fonts) for (const ts of tSizes) for (const as of aSizes) for (const g of gaps) for (const sp of spaces) {
        out.total++;
        const pg = Object.assign(P(), { showTitle: true, title, author, titleFont: tf, authorFont: af, titleSize: ts, authorSize: as, titleGap: g, titleSpace: sp, titleAlign: 'left' });
        calls = [];
        drawTitleAndCredit(c, W, H);
        const [tk, ak] = calls, band = titleTop(), top = M, bot = M + band - 1, id = `${sh}|${tf}+${af}|${title.length}|${ts}/${as}|${g}|${sp}`;
        const tI = tk && inkOf(tk, W), aI = ak && inkOf(ak, W);
        if (!tI || !aI) { out.missing++; continue; }
        const minGap = titleMinGap(ak.px), gap = aI.top - tI.bot - 1;
        if (gap < minGap) out.gapFails.push([id, gap, minGap]);
        // 直す前：横幅の縮めだけの大きさで、titleBandLayout の位置に描いたとき
        const tFont = z => `700 ${z}px ${FONTMAP[resolveTitleFont(tf)]}`, aFont = z => `500 ${z}px ${FONTMAP[resolveAuthorFont(af)]}`;
        const baseSize = Math.round(rowH * clampTitleSize(ts) / 100), authorBase = Math.round(rowH * clampAuthorSize(as) / 100);
        const tFit0 = fitText(ck, title, tFont, baseSize, inner, 10), aFit0 = fitText(ck, author, aFont, authorBase, inner, 10);
        const pos0 = titleBandLayout(H, M, pg, { t: tFit0.size, a: aFit0.size });
        const tO = inkOf({ s: tFit0.text, x: M, y: pos0.tY, font: tFont(tFit0.size), align: 'left', px: tFit0.size }, W);
        const aO = inkOf({ s: aFit0.text, x: M, y: pos0.aY, font: aFont(aFit0.size), align: 'left', px: aFit0.size }, W);
        const oldMin = titleMinGap(aFit0.size), out0 = tI.top < top || aI.bot > bot;
        const moved = tk.px !== tFit0.size || ak.px !== aFit0.size || tk.y !== pos0.tY || ak.y !== pos0.aY;
        if (aO.top - tO.bot - 1 >= oldMin) {
          // すき間が足りていた設定（画素で minGap 以上）は、位置も大きさも 1px も変えない。
          // 書体によっては、もとの位置で字が帯の端から少し出る（前の版と同じ見た目のまま残す）ので、数だけ数える
          out.kept++;
          if (moved) out.keptChanged.push([id, tk.y - pos0.tY, ak.y - pos0.aY, tk.px - tFit0.size, ak.px - aFit0.size]);
          else if (out0) out.keptOut++;
        }
        // 動かした設定・縮めた設定は、2行とも帯の行の中（許容 0px）。すき間が足りなかった設定は必ずどちらかになる
        if (out0 && (moved || aO.top - tO.bot - 1 < oldMin)) out.bandFails.push([id, tI.top, aI.bot, top, bot]);
        if (tk.px === tFit0.size && ak.px === aFit0.size) {
          // 作者名が下がるのは、見出しが帯の上端まで上がったあとだけ（作者名とコマの間を残す）
          if (ak.y > pos0.aY) { out.authorDown++; if (tI.top !== top) out.authorDownWithRoom.push([id, tI.top, ak.y - pos0.aY]); }
        } else {
          out.shrunk++;
          // 縮めるのは、直す前の大きさで「見出しの画素の高さ＋minGap＋作者名の画素の高さ」が帯の行に収まらないときだけ
          if ((tO.bot - tO.top + 1) + oldMin + (aO.bot - aO.top + 1) <= band) out.unneeded.push([id, tFit0.size, tk.px, aFit0.size, ak.px]);
          // 縮めすぎない：倍率を 0.05（刻みは 0.01。初めの見積もりは 1〜2px 小さめに出る）大きくした2行は、帯の行に収まらない。どこまで縮むかは書体の字の高さで変わるので、決まった倍率では見ない
          if (tk.px < tFit0.size && ak.px < aFit0.size) {
            const k = Math.max(tk.px / baseSize, ak.px / authorBase) + .05;
            const tz = Math.min(tFit0.size, Math.floor(baseSize * k)), az = Math.min(aFit0.size, Math.floor(authorBase * k)), p = titleBandLayout(H, M, pg, { t: tz, a: az });
            const tB = inkOf({ s: title, x: M, y: p.tY, font: tFont(tz), align: 'left', px: tz }, W), aB = inkOf({ s: author, x: M, y: p.aY, font: aFont(az), align: 'left', px: az }, W);
            if ((tB.bot - tB.top + 1) + titleMinGap(az) + (aB.bot - aB.top + 1) <= band) out.tooMuch.push([id, tk.px, ak.px, tz, az]);
          }
          // 倍率は、直す前に描いていた大きさ（横幅の縮めのあと）に対して。利用者から見える縮み方
          const r = Math.min(tk.px / tFit0.size, ak.px / aFit0.size);
          if (r < out.minRatio) { out.minRatio = +r.toFixed(4); out.minCase = { id, band, before: [tFit0.size, aFit0.size], drawn: [tk.px, ak.px] }; }
        }
      }
    }
    state.showCredit = showCredit;

    // 横幅の縮め（長い見出し）と縦の縮め（大文字×狭間隔）が同時に起きるとき、小さいほうの倍率で帯の中に収まること
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('setPage', { shape: 'sq' });
    await KomaAPI.call('applyTemplate', { templateId: (await KomaAPI.call('templates')).templates[0].id, keepContent: false });
    await KomaAPI.call('setPage', {
      title: 'とても長い見出しで横幅縮小と縦縮小の両方が関わる境界確認テスト',
      author: '作：ガチョウ課長', showTitle: true,
      titleFont: 'sans', authorFont: 'sans', titleAlign: 'left',
      titleSize: 100, authorSize: 100, titleGap: 50, titleSpace: 0, showCredit: false
    });
    const W = PW(), H = PH(), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d'); const calls = [];
    c.fillText = function (s, x, y) { calls.push({ s, x, y, font: this.font, align: this.textAlign, px: +/(\d+(?:\.\d+)?)px/.exec(this.font)[1] }); };
    drawTitleAndCredit(c, W, H);
    const band = titleTop(), M = state.margin, tI = inkOf(calls[0], W), aI = inkOf(calls[1], W);
    const rowH = titleBandHeight(H, 2) / 2, tBase = Math.round(rowH), aBase = Math.round(rowH);
    const ck = document.createElement('canvas').getContext('2d');
    const tWide = fitText(ck, calls[0].s.endsWith('…') ? 'とても長い見出しで横幅縮小と縦縮小の両方が関わる境界確認テスト' : calls[0].s, z => `700 ${z}px ${FONTMAP.sans}`, tBase, W - M * 2, 10).size;
    out.longCheck = {
      band, M, title: [tI.top, tI.bot], author: [aI.top, aI.bot], gap: aI.top - tI.bot - 1, minGap: titleMinGap(calls[1].px),
      px: [calls[0].px, calls[1].px], widthFit: tWide, vertical: +(calls[1].px / aBase).toFixed(3)
    };
    return out;
  });

  check(
    grid.total === 15360 && grid.missing === 0 && grid.gapFails.length === 0 && grid.bandFails.length === 0,
    'アプリの描き方で 15,360通り（アンチゴチを含む）：画素のすき間 >= minGap・動かした設定と縮めた設定は2行とも帯の行の中（許容 0px）',
    JSON.stringify({ total: grid.total, missing: grid.missing, gap: grid.gapFails.slice(0, 3), bandN: grid.bandFails.length, band: grid.bandFails.slice(0, 3) })
  );
  check(
    grid.keptChanged.length === 0,
    'すき間が足りていた設定（画素で minGap 以上）は、位置も大きさも直す前と同じ',
    JSON.stringify({ kept: grid.kept, keptOut: grid.keptOut, n: grid.keptChanged.length, changed: grid.keptChanged.slice(0, 3) })
  );
  check(
    grid.authorDown > 0 && grid.authorDownWithRoom.length === 0,
    '作者名が下がるのは見出しが帯の上端まで上がったあとだけ（見出しの上に空きがあれば作者名とコマの間は狭くならない）',
    JSON.stringify({ authorDown: grid.authorDown, withRoom: grid.authorDownWithRoom.slice(0, 3) })
  );
  check(
    grid.shrunk > 0 && grid.unneeded.length === 0 && grid.tooMuch.length === 0,
    '字を縮めるのは直す前の大きさで帯に収まらない設定だけ・縮めすぎない（少し大きくすると帯に収まらない）',
    JSON.stringify({ shrunk: grid.shrunk, unneeded: grid.unneeded.slice(0, 3), tooMuchN: grid.tooMuch.length, tooMuch: grid.tooMuch.slice(0, 3), minRatio: grid.minRatio, minCase: grid.minCase })
  );
  const L = grid.longCheck;
  check(
    L.gap >= L.minGap && L.title[0] >= L.M && L.author[1] <= L.M + L.band - 1 && L.px[0] <= L.widthFit,
    '横幅の縮め（fitText）と縦の縮めの併用でも、小さいほうの倍率で帯の中に収まり最小すき間を空ける',
    JSON.stringify(L)
  );

  console.log('--- D. 遅れて届く書体（届く前に描いたあと、届いてから描き直す） ---');
  const fontFile = findFontFile();
  if (!fontFile) {
    console.log('SKIP 遅れて届く書体：この端末に書体ファイル（.ttf・.otf）が見つからない');
  } else {
    // アプリの ensureFont と同じ経路：stylesheet（Google Fonts の CSS）→ 書体ファイル。どちらも止めておき、描いてから順に届ける
    const gate = () => { let open; const wait = new Promise(ok => { open = ok; }); return { open, wait }; };
    const css = gate(), file = gate(), cors = { 'access-control-allow-origin': '*' };
    let fileAsked; const asked = new Promise(ok => { fileAsked = ok; });
    await ctx.route('https://fonts.googleapis.com/css2**', async r => {
      await css.wait;
      // 字は 1.7 倍の大きさで描かれる（代わりの書体との違いを大きくする）
      const fams = new URL(r.request().url()).searchParams.getAll('family').map(f => f.split(':')[0]);
      await r.fulfill({ status: 200, contentType: 'text/css', headers: cors,
        body: fams.map(f => `@font-face{font-family:'${f}';font-weight:100 900;size-adjust:170%;src:url(https://fonts.gstatic.com/t/late.ttf) format('truetype');}`).join('\n') });
    });
    await ctx.route('https://fonts.gstatic.com/**', async r => {
      fileAsked();
      await file.wait;
      await r.fulfill({ status: 200, contentType: 'font/ttf', headers: cors, body: fs.readFileSync(fontFile) });
    });
    const noCss = await page.evaluate(async () => {
      // 描いた2行の位置と画素（字の画素は試験の側で測る：±1.5em の紙に描き、不透明度 128 以上の行）
      window.__lateProbe = () => {
        const W = PW(), H = PH(), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const c = cv.getContext('2d'), calls = [];
        c.fillText = function (s, x, y) { calls.push({ s, x, y, font: this.font, align: this.textAlign, px: +/(\d+(?:\.\d+)?)px/.exec(this.font)[1] }); };
        drawTitleAndCredit(c, W, H);
        const ink = k => {
          const h = Math.ceil(k.px * 3) + 4, y0 = Math.floor(k.y - k.px * 1.5), sc = document.createElement('canvas'); sc.width = W; sc.height = h;
          const x = sc.getContext('2d', { willReadFrequently: true });
          x.font = k.font; x.textAlign = k.align; x.textBaseline = 'middle'; x.fillStyle = '#000'; x.fillText(k.s, k.x, k.y - y0);
          const d = x.getImageData(0, 0, W, h).data, has = r => { for (let i = r * W * 4 + 3, e = i + W * 4; i < e; i += 4) if (d[i] >= 128) return true; return false; };
          let t = 0, b = h - 1; while (t <= b && !has(t)) t++; while (b >= t && !has(b)) b--;
          return [y0 + t, y0 + b];
        };
        const t = ink(calls[0]), a = ink(calls[1]), M = state.margin;
        return { faces: [...document.fonts].filter(f => f.family.includes('Dela')).map(f => f.status), check: document.fonts.check(calls[0].font, calls[0].s), y: [calls[0].y, calls[1].y], px: [calls[0].px, calls[1].px],
          title: t, author: a, gap: a[0] - t[1] - 1, minGap: titleMinGap(calls[1].px), band: [M, M + titleTop() - 1] };
      };
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('setPage', { shape: 'v' });
      await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
      await KomaAPI.call('setPage', { title: 'Jumpy Quiz', author: '作：ガチョウ課長', showTitle: true, titleFont: 'heavy', authorFont: 'sans',
        titleAlign: 'left', titleSize: 60, authorSize: 55, titleGap: 50, titleSpace: 35, showCredit: false });
      return window.__lateProbe();
    });
    css.open();
    const cssOk = await page.evaluate(() => fontLinks.get('heavy'));
    await page.evaluate(() => { render(); });   // 書体ファイルの要求が出る
    await Promise.race([asked, page.waitForTimeout(10000)]);
    const noFile = await page.evaluate(() => window.__lateProbe());
    file.open();
    const arrived = await page.evaluate(async () => {
      await document.fonts.load('700 40px ' + FONTMAP.heavy, P().title).catch(() => { /* 届かないときは faces で FAIL にする */ });
      return window.__lateProbe();
    });
    const fine = r => r.gap >= r.minGap && r.title[0] >= r.band[0] && r.author[1] <= r.band[1];
    check(
      noCss.faces.length === 0 && noCss.check === true && cssOk === true && noFile.faces.includes('loading') && noFile.check === false && arrived.faces.includes('loaded') && arrived.check === true,
      '前提：CSS が届く前（check は true と答える）→ CSS だけ届いた → 書体も届いた、の3つの時点で描いている',
      JSON.stringify({ font: path.basename(fontFile), noCss: [noCss.faces, noCss.check], cssOk, noFile: [noFile.faces, noFile.check], arrived: [arrived.faces, arrived.check] })
    );
    check(
      fine(noCss) && fine(noFile) && fine(arrived) && arrived.title[1] - arrived.title[0] > noCss.title[1] - noCss.title[0],
      '遅れて届く書体：CSS も書体も届く前に代わりの書体で描いたあとでも、届いた書体の画素ですき間 >= minGap・2行とも帯の中（覚えを測り直す）',
      JSON.stringify({ noCss, noFile, arrived })
    );
  }

  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
