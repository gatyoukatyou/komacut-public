/*
 * 書体「アンチゴチ」（仮名は明朝・漢字や英数字・約物はゴシック）の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/antigothic-font.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 表と宣言：書体の表にあり、漢字の側は既定のゴシックと同じ候補。仮名の書体は端末の書体だけ（url を持たない）で、
 *      範囲は平仮名・片仮名だけ（漢字・英数字・約物・空白を含まない）
 * - B. 字の割り当て（Pillow）：アプリの文字の描き方（drawText）で、字ごとに描いたものと、1行に混ぜて描いたもの（横書き・縦書き）を、
 *      同じ字を端末の明朝・既定のゴシックで描いたものと升目ごとに比べる。仮名は明朝と同じ・ゴシックと違う、ほかの字はその逆。ふだんと太字の両方。
 *      明朝は、端末にある明朝の名前（Hiragino Mincho ProN・Yu Mincho・Noto Serif CJK JP）で描く。既定の明朝（mincho）の候補の名前は、
 *      CI の Linux の Chrome では別名の設定が効かず、ゴシックと同じ代わりの書体で描かれるため
 * - C. 作品を開いてすぐ書き出しても、仮名は明朝（描き直しを待たない）：すぐの書き出しと、待って描き直した後の書き出しが同じで、仮名はゴシックと違う
 * - D. 通信しない：アンチゴチを吹き出し・見出し・作者名に使って書き出しても、外への要求は0件
 * - E. 選べる・保存・名前：吹き出し・見出し・作者名・作品の仕様で選べる。保存して開き直しても残る。名前は7言語、英語の画面の一覧に訳が出る
 *
 * 外部には接続しない（要求はすべて止めて数える）。比べる相手は同じブラウザで描くので、端末の書体の違いは打ち消し合う。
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
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'antigothic-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const ID = 'antigo';
// 仮名（明朝で描く字）。それ以外はゴシック
const isKana = ch => /^[ぁ-ヿㇰ-ㇿｦ-ﾟ]$/u.test(ch);

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
let requests = 0;
await ctx.route(/^https?:/, r => { requests++; return r.abort(); });
const errs = [];
const open = async () => {
  const page = await ctx.newPage(); collectPageErrors(page, errs);
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  return page;
};
const page = await open();

// 升目ごとの違い（0〜1。同じ書体なら 0）。b と c は a と同じ大きさの画像。
// 升目の5つ目の数があれば、比べる相手を上下左右にその画素までずらして一番合う所で比べる。字の位置は書体で少し変わるため：
// 1つの書体だけの横書きの行は字詰めで字が寄る。アンチゴチの行の上下の基準は、仮名の書体が空白を持たないので次の候補のゴシックで決まる
// （ヒラギノは明朝とゴシックで基準が同じだが、Linux の Noto CJK は違う）
const CELL_DIFF = `
import json, sys
from PIL import Image, ImageChops
ims = [Image.open(f).convert('L') for f in sys.argv[1:4]]; cells = json.loads(sys.argv[4])
def d(x, y):
    return sum(i * v for i, v in enumerate(ImageChops.difference(x, y).histogram())) / (x.size[0] * x.size[1] * 255)
out = []
for c in cells:
    b, k = c[:4], (c[4] if len(c) > 4 else 0)
    a = ims[0].crop(tuple(b))
    best = lambda im: min(d(a, im.crop((b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy))) for dx in range(-k, k + 1) for dy in range(-k, k + 1))
    ink = a.histogram()[:128]
    out.append({ 'mincho': round(best(ims[1]), 4), 'sans': round(best(ims[2]), 4), 'ink': sum(ink) })
print(json.dumps(out))
`;
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64')); return f; };

console.log('--- A. 表と宣言 ---');
{
  const r = await page.evaluate((ID) => {
    const f = FONTS.find(x => x[0] === ID);
    const faces = [...document.fonts].filter(x => x.family.replace(/"/g, '') === 'Komacut Kana');
    const css = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules]; } catch (_) { return []; } })
      .filter(x => x.type === CSSRule.FONT_FACE_RULE && /Komacut Kana/.test(x.cssText)).map(x => x.cssText);
    const covers = (range, cp) => range.split(',').some(p => { const m = p.trim().replace(/^U\+/i, '').split('-').map(h => parseInt(h, 16)); return cp >= m[0] && cp <= (m[1] ?? m[0]); });
    return { label: f && f[1], stack: FONTMAP[ID] || '', sans: FONTMAP.sans, webfont: typeof FONT_CSS === 'object' && !!FONT_CSS[ID],
      others: FONTS.filter(x => x[0] !== ID).map(x => x[2]).filter(s => /Komacut Kana/.test(s)).length,
      faces: faces.map(x => ({ weight: x.weight, range: x.unicodeRange })), css,
      cover: faces.map(x => ['あ', 'ん', 'ア', 'ヶ', 'ー', 'ゃ', 'ｱ', '漢', '一', 'A', '1', '、', '。', '！', ' ', '〜'].filter(ch => covers(x.unicodeRange, ch.codePointAt(0))).join('')) };
  }, ID);
  check(r.label === 'アンチゴチ', '書体の表に「アンチゴチ」がある', String(r.label));
  check(r.stack.startsWith('"Komacut Kana",') && r.stack.endsWith(r.sans), '仮名の書体のあとは、既定のゴシックと同じ候補（漢字・英数字・約物はゴシック）', r.stack);
  check(!r.webfont, 'Web 書体として読みに行かない（Google Fonts の一覧に無い）');
  check(r.others === 0, 'ほかの書体は仮名の書体を使わない（今の作品の見た目は変わらない）', String(r.others));
  const w = r.faces.map(x => x.weight).sort().join(' / ');
  check(r.faces.length === 2 && w === '100 649 / 650 900', '仮名の書体は2つ（ふだんの太さと太字）', w || 'なし');
  check(r.cover.length === 2 && r.cover.every(c => c === 'あんアヶーゃｱ'), '範囲は平仮名・片仮名だけ（漢字・英数字・約物・空白を含まない）', r.cover.join(' | '));
  check(r.css.length === 2 && r.css.every(t => /src:\s*local\(/.test(t) && !/url\(/.test(t)), '仮名の書体は端末の書体だけ（local。url を持たない）', r.css.map(t => t.length + '字').join(','));
}

console.log('--- B. 字の割り当て（Pillow） ---');
if (!havePillow) check(false, 'Pillow がある', 'pip install Pillow');
else for (const bold of [false, true]) {
  const tag = bold ? '太字' : 'ふだん';
  // 1字ずつ（英数字は字の幅が書体で違うので、1字ずつ升目の真ん中に描く）
  const SINGLE = ['あ', 'を', 'ア', 'ヲ', 'ゃ', 'ッ', 'ー', 'ｶ', '漢', '語', '一', 'A', 'g', '7', '！', '？', '、', '「'];
  // 1行に混ぜる（全角だけなので、升目は字の大きさで決まる）
  const LINE = 'ひらがな漢字カタカナ、ゃッー！';
  const r = await page.evaluate(({ ID, SINGLE, LINE, bold }) => {
    FONTMAP['test-mincho'] = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif';   // 比べる相手の端末の明朝（試験の間だけ）
    const S = 64, cell = 100, cells = [];
    const W = Math.max(SINGLE.length * cell, LINE.length * S + 40), H = cell + S + 40 + LINE.length * S + 40;
    const draw = (font) => {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
      const put = (text, x, y, w, h, vertical) => drawText(c, { id: 'o-t', type: 'text', text, font, size: S, bold, lh: 100, cols: 40, vertical, x, y, w, h, color: '#111111' });
      SINGLE.forEach((ch, i) => put(ch, i * cell, 0, cell, cell, false));
      put(LINE, 20, cell, LINE.length * S, S + 40, false);                       // 横書き（真ん中の揃え）
      put(LINE, 20, cell + S + 40, S + 40, LINE.length * S + 40, true);          // 縦書き（1列）
      return cv.toDataURL('image/png');
    };
    const ins = 3;
    SINGLE.forEach((ch, i) => cells.push({ ch, kind: '1字', box: [i * cell + 8, 8, i * cell + cell - 8, cell - 8, 8] }));
    const hx = 20 + LINE.length * S / 2 - LINE.length * S / 2, hy = cell + (S + 40) / 2 - S / 2;
    [...LINE].forEach((ch, k) => cells.push({ ch, kind: '横', box: [hx + k * S + ins, hy + ins, hx + (k + 1) * S - ins, hy + S - ins, 10] }));
    const vx = 20 + (S + 40) / 2 - S / 2, vy = cell + S + 40 + 20;
    [...LINE].forEach((ch, k) => cells.push({ ch, kind: '縦', box: [vx + ins, vy + k * S + ins, vx + S - ins, vy + (k + 1) * S - ins, 8] }));
    const out = { a: draw(ID), m: draw('test-mincho'), s: draw('sans'), cells };
    delete FONTMAP['test-mincho'];
    return out;
  }, { ID, SINGLE, LINE, bold });
  const files = [save(`b-${tag}-antigo.png`, r.a), save(`b-${tag}-mincho.png`, r.m), save(`b-${tag}-sans.png`, r.s)];
  const res = py(CELL_DIFF, [...files, JSON.stringify(r.cells.map(c => c.box.map(Math.round)))]);
  for (const kind of ['1字', '横', '縦']) {
    const bad = [], seen = [];
    r.cells.forEach((c, i) => {
      if (c.kind !== kind) return;
      const d = res[i], kana = isKana(c.ch), same = kana ? d.mincho : d.sans, other = kana ? d.sans : d.mincho;
      // ずらして合わせても1画素未満の端数が残ることがあるので、求める書体の方がはっきり近いこと（1.5倍以上）で見る
      const ok = d.ink > 20 && same * 1.5 < other;
      seen.push(`${c.ch}${kana ? '明' : 'ゴ'}(${same}/${other})`);
      if (!ok) bad.push(`${c.ch}：明朝との差 ${d.mincho}・ゴシックとの差 ${d.sans}・墨 ${d.ink}`);
    });
    check(bad.length === 0, `${tag}・${kind}：仮名は明朝、ほかの字はゴシックで描く`, bad.length ? bad.join(' / ') : seen.join(' '));
  }
}

console.log('--- C. 作品を開いてすぐ書き出しても、仮名は明朝 ---');
{
  const make = await open();
  const data = await make.evaluate(async (ID) => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const out = {};
    for (const font of [ID, 'sans']) {
      const b = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'text', text: 'あア漢' });
      await KomaAPI.call('balloon', { action: 'set', balloonId: b.balloonId, font, size: 96, x: 200, y: 300, w: 480, h: 200, autoFit: false });
      out[font] = (await KomaAPI.call('project', { action: 'save' })).data;
      await KomaAPI.call('balloon', { action: 'delete', balloonId: b.balloonId });
    }
    return out;
  }, ID);
  await make.close();
  const shots = {};
  for (const font of [ID, 'sans']) {
    const p = await open();   // 新しく開いた画面で、読み込んですぐ書き出す（書体を前もって読まない）
    shots[font] = await p.evaluate(async (data) => {
      await KomaAPI.call('project', { action: 'load', data });
      const first = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
      await new Promise(res => setTimeout(res, 600)); render();
      const later = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
      const o = state.objects[0];
      return { first, later, font: o.font, box: [o.x, o.y, o.w, o.h, o.size], pw: PW() };
    }, data[font]);
    await p.close();
  }
  // 比べる2つの作品は、書体のほかは同じ（吹き出しの位置と大きさも同じ）
  const same = shots[ID].font === ID && shots.sans.font === 'sans' && JSON.stringify(shots[ID].box) === JSON.stringify(shots.sans.box);
  check(same, '開いた作品の書体がアンチゴチ（比べるゴシックの作品と、書体のほかは同じ）', JSON.stringify({ antigo: [shots[ID].font, shots[ID].box], sans: [shots.sans.font, shots.sans.box] }));
  check(same && shots[ID].first === shots[ID].later, '開いてすぐの書き出しと、待って描き直した後の書き出しが同じ（描き直しを待たない）');
  if (havePillow) {
    const files = [save('c-antigo.png', shots[ID].first), save('c-later.png', shots[ID].later), save('c-sans.png', shots.sans.first)];
    const size = py(`import json,sys\nfrom PIL import Image\nprint(json.dumps(Image.open(sys.argv[1]).size))`, [files[0]]);
    // 書き出しの画素と作品の座標の比（ページの幅で割る）。「漢」は字詰めで位置が寄ることがあるので、仮名の2字を見る
    const k = size[0] / shots[ID].pw, [x, y, w, h, s] = shots[ID].box, cx = (x + w / 2) * k, cy = (y + h / 2) * k, S = s * k, ins = 4 * k;
    const cells = [0, 1].map(i => [cx - 1.5 * S + i * S + ins, cy - S / 2 + ins, cx - 1.5 * S + (i + 1) * S - ins, cy + S / 2 - ins].map(Math.round));
    const res = py(CELL_DIFF, [...files, JSON.stringify(cells)]);
    check(same && res.every(d => d.ink > 50 && d.sans >= 0.01), '開いてすぐの書き出しで、「あ」「ア」はゴシックと違う（仮名の書体で描いている）', res.map((d, i) => `${'あア'[i]}(ゴシックとの差 ${d.sans}・墨 ${d.ink})`).join(' '));
  }
}

console.log('--- D. 通信しない ---');
{
  const before = requests;
  const p = await open();
  const r = await p.evaluate(async (ID) => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const b = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'あのね、漢字もカナも' });
    const set = await KomaAPI.call('balloon', { action: 'set', balloonId: b.balloonId, font: ID });
    const pg = await KomaAPI.call('setPage', { title: 'ひらがなの見出し', author: 'さくしゃ', showTitle: true, titleFont: ID, authorFont: ID });
    render();
    const png = await KomaAPI.call('export', { what: 'png', inline: true });
    await new Promise(res => setTimeout(res, 800));
    return { set: set.ok, pg: pg.ok, png: !!(png && png.dataUrl), missing: png.fontsMissing || [],
      links: [...document.querySelectorAll('link[rel="stylesheet"]')].filter(l => /fonts\.googleapis/.test(l.href)).length };
  }, ID);
  await p.close();
  check(r.set && r.pg && r.png, '吹き出し・見出し・作者名をアンチゴチにして書き出せる', JSON.stringify(r));
  check(requests - before === 0 && r.links === 0, '外への要求は0件（Google Fonts の読み込みを足さない）', `要求 ${requests - before}件・読み込み ${r.links}件`);
  check(r.missing.length === 0, '書き出しで「書体を読み込めなかった」にならない', r.missing.join(','));
}

console.log('--- E. 選べる・保存・名前 ---');
{
  const r = await page.evaluate(async (ID) => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const b = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'それは本当？' });
    const set = await KomaAPI.call('balloon', { action: 'set', balloonId: b.balloonId, font: ID });
    const pg = await KomaAPI.call('setPage', { title: 'みだし', showTitle: true, titleFont: ID, author: 'さくしゃ', authorFont: ID });
    const s1 = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: s1 });
    const back = (await KomaAPI.call('state', { detail: true }));
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const sp = await KomaAPI.call('applySpec', spec);
    const after = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const opts = ['o-font', 'g-titlefont', 'g-authorfont'].map(id => [...document.getElementById(id).options].some(o => o.value === ID));
    const names = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].map(l => (I18N[l] || {})['アンチゴチ'] || '');
    const json = JSON.stringify(after);
    return { set: set.ok, pg: pg.ok, obj: (state.objects.find(o => o.text === 'それは本当？') || {}).font,
      title: state.pages[state.cur].titleFont, author: state.pages[state.cur].authorFont, back: !!back, sp: sp.ok,
      specKeeps: (json.match(new RegExp('"' + ID + '"', 'g')) || []).length, opts, names };
  }, ID);
  check(r.set && r.pg, '吹き出し・見出し・作者名でアンチゴチを選べる（命令）', JSON.stringify({ set: r.set, pg: r.pg }));
  check(r.obj === ID && r.title === ID && r.author === ID, '保存して開き直しても書体が残る', JSON.stringify({ obj: r.obj, title: r.title, author: r.author }));
  check(r.sp && r.specKeeps >= 3, '作品の仕様（spec）で読み書きできる', `applySpec ${r.sp}・書体 ${r.specKeeps}か所`);
  check(r.opts.every(Boolean), '書体の一覧（吹き出し・見出し・作者名）に出る', JSON.stringify(r.opts));
  check(r.names.every(n => n && n !== 'アンチゴチ'), '名前の訳が7言語にある', r.names.join(' / '));
  const label = await page.evaluate((ID) => {
    setLang('en');
    const o = [...document.getElementById('o-font').options].find(x => x.value === ID);
    const text = o ? o.textContent : '';
    setLang('ja');
    return text;
  }, ID);
  check(label === 'Manga dialogue', '英語の画面で、書体の一覧に訳が出る', label);
}

check(errs.length === 0, '画面の例外なし', errs.slice(0, 3).join(' / '));
await browser.close();
if (!process.env.KOMA_KEEP_TMP) fs.rmSync(tmp, { recursive: true, force: true });   // KOMA_KEEP_TMP=1 で比べた画像を残す
else console.log(`比べた画像: ${tmp}`);
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
