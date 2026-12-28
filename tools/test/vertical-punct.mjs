/** 縦書きの約物。吹き出しの縦書き（drawText）と、縦に並ぶ描き文字（drawFx）で、
 * 括弧・音引き・波・三点リーダ・ダッシュを回し、句読点を右上へ、小書きの仮名を少し右上へ置く。
 * A. 文字ごとの置き方の表（core の verticalForm）
 * B. 画素（Pillow）：1文字ずつ縦書きで描き、同じ字を横書きで描いて Pillow で回す・返す・動かしたものと同じか。
 *    どう変えるかは、この試験の表（WANT）で決める。書体に左右されないので CI でも回す
 * C. 画素（Pillow・KOMACUT_STRICT=1 のときだけ）：ブラウザの縦書き（CSS の writing-mode: vertical-rl）と墨の範囲・形が同じか。
 *    ブラウザは書体の縦書き用の字形で並べるので、置き方の決まりそのものの答え合わせになる。
 *    OS や書体の違いで字の位置が少し変わり、Linux ではブラウザの縦書きの描き方自体がずれて答えにできないので、ふだんは SKIP
 * D. 描き文字：縦に並ぶもの（不穏）は約物を回し、横に並ぶものは今のまま
 * E. 横書きは今のまま。保存の中身も変わらない（読み込み→保存で吹き出しの項目が同じ）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/vertical-punct.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { verticalForm, FONTMAP } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';
import { STRICT } from './lib/env.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

// 置き方：r＝字の枠の中心で右へ90度／c＝右へ90度回して墨の中心を字の枠の中心へ／w＝c と同じで左右も返す（対角線で折り返す）
//         p＝字の枠の中心について点対称の位置へ／s＝字の大きさの 0.12 倍だけ右上へ／''＝そのまま
const WANT = { r: '「」『』（）【】〔〕［］〈〉《》', w: 'ーｰ〜～', c: '…‥―—－-：()', p: '、。，．', s: 'ぁっゃゅょァッャュョ', '': 'あア漢字！？!?AZ09' };
const formOf = ch => Object.keys(WANT).find(k => WANT[k].includes(ch)) ?? '';

console.log('--- A. 文字ごとの置き方の表 ---');
{
  for (const [k, chars] of Object.entries(WANT)) {
    const bad = [...chars].filter(ch => verticalForm(ch) !== k);
    check(!bad.length, `「${chars}」の置き方は '${k}'`, bad.length ? `違う字: ${bad.join(' ')}` : '');
  }
  check(verticalForm('「」') === '' && verticalForm('') === '' && verticalForm(undefined) === '', '2文字以上・空・無しは、そのまま');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 4000, height: 1000 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

const S = 100, GAP = 150;   // 字の大きさ・マスの間隔（字の枠の中心はマスの中心）
const CHARS = [...'「」『』（）【】ー〜～…‥―—-()：、。，．っゃッァあ漢'];   // B で見る字（置き方ごとに数字ずつ・何もしない字も）
// C でブラウザの縦書きと比べる字。ダッシュ・半角の括弧・コロンは、ブラウザが欧文として横に倒して寄せるので外す。
// 半角の「ｰ」は、ブラウザが字の枠の半分で扱うので A だけで見る
const ORACLE = [...'「」『』（）【】ー〜～…‥、。，．っゃッァあ漢'];
const FONTS = ['sans', 'mincho'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpunct-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
// マスごとの墨の範囲（字の大きさを1とし、字の枠の中心から）と墨の形
const MEASURE = `
import json, sys
from PIL import Image, ImageFilter
S, GAP = ${S}, ${GAP}
def cells(path, n, rows):
    im = Image.open(path).convert('L')
    out = []
    for r in range(rows):
        for i in range(n):
            cx, cy = GAP * i + GAP // 2, GAP * r + GAP // 2
            m = im.crop((cx - GAP // 2, cy - GAP // 2, cx + GAP // 2, cy + GAP // 2)).point(lambda p: 255 if p < 128 else 0)
            out.append(m)
    return out
def bbox(m):
    b = m.getbbox()
    return None if not b else [round((b[0] - GAP // 2) / S, 3), round((b[1] - GAP // 2) / S, 3), round((b[2] - GAP // 2) / S, 3), round((b[3] - GAP // 2) / S, 3)]
def inside(a, b):   # a の墨のうち、b の墨を少し太らせた所に入る割合
    na = a.histogram()[255]
    if not na: return 0
    from PIL import ImageChops
    return ImageChops.multiply(a, b.filter(ImageFilter.MaxFilter(7))).histogram()[255] / na
`;
// 1文字ずつ、字の枠の中心をマスの中心にして drawText で描いた画像（行＝書体）
async function drawCells(chars, vertical, file) {
  const url = await page.evaluate(({ chars, fonts, S, GAP, vertical }) => {
    const cv = document.createElement('canvas'); cv.width = GAP * chars.length; cv.height = GAP * fonts.length; const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    fonts.forEach((font, r) => chars.forEach((ch, i) => drawText(c, { type: 'text', text: ch, vertical, size: S, lh: 100, font, color: '#000000', x: GAP * i, y: GAP * r, w: GAP, h: GAP })));
    return cv.toDataURL('image/png');
  }, { chars, fonts: FONTS, S, GAP, vertical });
  fs.writeFileSync(path.join(tmp, file), Buffer.from(url.split(',')[1], 'base64'));
  return path.join(tmp, file);
}

console.log('--- B. 横書きの字を回す・返す・動かしたものと同じ ---');
if (!havePillow) check(false, 'Pillow が無いので画素の試験を回せません（pip install pillow）');
else {
  const n = CHARS.length;
  const v = await drawCells(CHARS, true, 'vertical.png'), h = await drawCells(CHARS, false, 'horizontal.png');
  const r = py(MEASURE + `
from PIL import ImageChops
SMALL = 0.12
def paste_at(m, dx, dy):   # 墨を (dx, dy) だけ動かす（はみ出した所は捨てる）
    out = Image.new('L', m.size, 0); out.paste(m, (round(dx), round(dy))); return out
def centered(m):   # 墨の中心をマスの中心（字の枠の中心）へ
    b = m.getbbox(); return paste_at(m, GAP / 2 - (b[0] + b[2]) / 2, GAP / 2 - (b[1] + b[3]) / 2) if b else m
def expect(m, form):
    if form == 'r': return m.transpose(Image.Transpose.ROTATE_270)   # 右へ90度（マスの中心＝字の枠の中心で）
    if form == 'c': return centered(m.transpose(Image.Transpose.ROTATE_270))
    if form == 'w': return centered(m.transpose(Image.Transpose.TRANSPOSE))   # 対角線で折り返す
    if form == 'p':
        b = m.getbbox(); return paste_at(m, GAP - (b[0] + b[2]), GAP - (b[1] + b[3])) if b else m   # 墨の中心をマスの中心について反対側へ
    if form == 's': return paste_at(m, S * SMALL, -S * SMALL)
    return m
forms = json.loads(sys.argv[3])
vs, hs = cells(sys.argv[1], ${n}, ${FONTS.length}), cells(sys.argv[2], ${n}, ${FONTS.length})
out = []
for k, (a, hm) in enumerate(zip(vs, hs)):
    e = expect(hm, forms[k % ${n}])
    out.append({ 'e': bbox(e), 'a': bbox(a), 'h': bbox(hm), 'ae': round(inside(a, e), 3), 'ea': round(inside(e, a), 3) })
print(json.dumps(out))
`, [v, h, JSON.stringify(CHARS.map(formOf))]);
  FONTS.forEach((font, fr) => CHARS.forEach((ch, i) => {
    const x = r[fr * n + i], f = formOf(ch), tag = `${font}「${ch}」`;
    const d = x.e && x.a ? Math.max(...x.e.map((v, k) => Math.abs(v - x.a[k]))) : 9;
    const what = { r: '右へ90度回した', c: '回して真ん中に置いた', w: '対角線で折り返して真ん中に置いた', p: '点対称の位置（右上）へ動かした', s: '少し右上へ動かした', '': 'そのままの' }[f];
    check(d <= 0.03 && x.ae >= 0.95 && x.ea >= 0.95, `${tag}：横書きの字を${what}形と同じ`, `範囲の差 ${d.toFixed(3)}（0.03 まで）・形の重なり ${x.ae}/${x.ea}（0.95 から） 答え ${JSON.stringify(x.e)} アプリ ${JSON.stringify(x.a)}`);
  }));
}

console.log('--- C. ブラウザの縦書きと同じ置き方（KOMACUT_STRICT=1 のときだけ） ---');
if (!havePillow) { /* B で Pillow が無いことを報告済み */ }
else if (!STRICT) console.log('SKIP C. ブラウザの縦書きとの比べ合わせは KOMACUT_STRICT=1 のときだけ回す（OS や書体の違いで字の位置が少し変わり、Linux ではブラウザの縦書きが何もしない字まで字の枠からずれ答えにできない。B は回している）');
else {
  const n = ORACLE.length;
  // ブラウザの縦書き：字の枠＝幅・高さ S の箱（行の高さ S）
  await page.evaluate(({ chars, fonts, S, GAP }) => {
    const wrap = document.createElement('div'); wrap.id = 'vp-oracle';
    wrap.style.cssText = `position:fixed;left:0;top:0;width:${GAP * chars.length}px;height:${GAP * fonts.length}px;background:#fff;z-index:2147483647`;
    fonts.forEach((font, r) => chars.forEach((ch, i) => {
      const d = document.createElement('div');
      d.style.cssText = `position:absolute;left:${GAP * i + (GAP - S) / 2}px;top:${GAP * r + (GAP - S) / 2}px;width:${S}px;height:${S}px;writing-mode:vertical-rl;font:500 ${S}px/${S}px ${FONTMAP[font]};color:#000`;
      d.textContent = ch; wrap.appendChild(d);
    }));
    document.body.appendChild(wrap);
  }, { chars: ORACLE, fonts: FONTS, S, GAP });
  if (await page.evaluate(() => document.fonts ? document.fonts.ready.then(() => true) : true))
    await page.screenshot({ path: path.join(tmp, 'oracle.png'), clip: { x: 0, y: 0, width: GAP * n, height: GAP * FONTS.length } });
  await page.evaluate(() => document.getElementById('vp-oracle').remove());
  const app = await drawCells(ORACLE, true, 'app-oracle.png');
  const r = py(MEASURE + `
o = cells(sys.argv[1], ${n}, ${FONTS.length}); a = cells(sys.argv[2], ${n}, ${FONTS.length})
print(json.dumps([{ 'o': bbox(x), 'a': bbox(y), 'ao': round(inside(y, x), 3), 'oa': round(inside(x, y), 3) } for x, y in zip(o, a)]))
`, [path.join(tmp, 'oracle.png'), app]);
  FONTS.forEach((font, fr) => ORACLE.forEach((ch, i) => {
    const x = r[fr * n + i], tag = `${font}「${ch}」`;
    const d = x.o && x.a ? Math.max(...x.o.map((v, k) => Math.abs(v - x.a[k]))) : 9;
    // 回す・返す字は向きが要なので形の重なりまで見る。動かすだけの字（句読点・小書きの仮名）は形が同じなので範囲で見る
    // （書体の縦書き用の字形は字ごとに少しずつ位置が違い、アプリは決まった置き方で近づけるため、差は字の大きさの 0.08 まで）
    const turn = 'rwc'.includes(verticalForm(ch) || '-');
    check(d <= 0.08 && (!turn || (x.ao >= 0.9 && x.oa >= 0.9)), `${tag}：${turn ? '墨の範囲と形' : '墨の範囲'}がブラウザの縦書きと同じ`, `範囲の差 ${d.toFixed(3)}（0.08 まで）${turn ? `・形の重なり ${x.ao}/${x.oa}（0.9 から）` : ''} ブラウザ ${JSON.stringify(x.o)} アプリ ${JSON.stringify(x.a)}`);
  }));
}

console.log('--- D. 描き文字 ---');
if (havePillow) {
  // 1文字ずつ、傾けずに描く。縦に並ぶ「不穏」と、横に並ぶ「衝撃」
  const cases = [['gogo', 'ー', 'tall'], ['gogo', '…', 'tall'], ['gogo', '〜', 'tall'], ['gogo', 'ゴ', 'any'], ['impact', 'ー', 'wide'], ['impact', '…', 'wide'], ['quiet', 'ー', 'wide']];
  const drawn = await page.evaluate(({ cases, GAP }) => {
    const cv = document.createElement('canvas'); cv.width = GAP * cases.length; cv.height = GAP; const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    cases.forEach(([fx, ch], i) => drawFx(c, { type: 'fx', fx, text: ch, size: 60, rot: 0, x: GAP * i, y: 0, w: GAP, h: GAP }));
    return cv.toDataURL('image/png');
  }, { cases, GAP });
  fs.writeFileSync(path.join(tmp, 'fx.png'), Buffer.from(drawn.split(',')[1], 'base64'));
  // 白フチ・色フチがあるので、濃い所（墨と、衝撃の外側の黒フチ）の外形で見る
  const r = py(MEASURE + `print(json.dumps([bbox(m) for m in cells(sys.argv[1], ${cases.length}, 1)]))`, [path.join(tmp, 'fx.png')]);
  cases.forEach(([fx, ch, want], i) => {
    const b = r[i]; if (!b) { check(false, `${fx}「${ch}」：描かれている`); return; }
    const w = b[2] - b[0], h = b[3] - b[1];
    const ok = want === 'tall' ? h > w * 1.6 : want === 'wide' ? w > h * 1.6 : true;
    check(ok, `${fx}「${ch}」：${want === 'tall' ? '縦に並ぶ描き文字では縦になる' : want === 'wide' ? '横に並ぶ描き文字では横のまま' : '描かれている'}`, JSON.stringify(b));
  });
}

console.log('--- E. 横書きと保存は今のまま ---');
if (havePillow) {
  const drawn = await page.evaluate(({ GAP }) => {
    const chars = [...'「ー…、っ'];
    const cv = document.createElement('canvas'); cv.width = GAP * chars.length; cv.height = GAP; const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    // 横書きの1文字は、textAlign=center・textBaseline=middle でマスの中心に描いたものと同じ
    chars.forEach((ch, i) => drawText(c, { type: 'text', text: ch, vertical: false, size: 100, lh: 100, font: 'sans', color: '#000000', x: GAP * i, y: 0, w: GAP, h: GAP }));
    const cv2 = document.createElement('canvas'); cv2.width = cv.width; cv2.height = GAP; const c2 = cv2.getContext('2d');
    c2.fillStyle = '#fff'; c2.fillRect(0, 0, cv2.width, cv2.height);
    c2.font = fontOf({ size: 100, font: 'sans' }); c2.textAlign = 'center'; c2.textBaseline = 'middle'; c2.fillStyle = '#000000';
    chars.forEach((ch, i) => c2.fillText(ch, GAP * i + GAP / 2, GAP / 2));
    const a = c.getImageData(0, 0, cv.width, GAP).data, b = c2.getImageData(0, 0, cv.width, GAP).data;
    let diff = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) diff++;
    return diff;
  }, { GAP });
  check(drawn === 0, '横書きの約物は、回さず・動かさず、今までどおり描く', `違う画素 ${drawn}`);
}
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const b = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: '「えっ…」\nちょっと、待ってー。' });
    await KomaAPI.call('balloon', { action: 'set', balloonId: b.balloonId, vertical: true });
    const s1 = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: s1 });
    const s2 = (await KomaAPI.call('project', { action: 'save' })).data;
    const obj = d => JSON.parse(d).pages.map(p => p.objects);
    const o = JSON.parse(s1).pages[0].objects.find(o => o.type === 'bubble');
    return { same: JSON.stringify(obj(s1)) === JSON.stringify(obj(s2)), vertical: !!(o && o.vertical), keys: o ? Object.keys(o).sort() : [] };
  });
  check(r.vertical && r.same, '縦書きの吹き出しは、読み込んで保存し直しても項目が同じ');
  check(!r.keys.some(k => /punct|form|glyph/i.test(k)), '約物のための項目は保存に足していない', r.keys.join(','));
}

check(errs.length === 0, 'ページのエラーが無い', errs.slice(0, 3).join(' / '));
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `FAILED ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
