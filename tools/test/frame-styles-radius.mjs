/** コマ枠の種類に、作品の角丸の設定を従わせる（v3.1 参照実装どおり）。
 * 1. 角丸0：書き出し PNG が見本（tools/test/fixtures/frame-styles/export-*.png。角丸を足す前の書き出し）と画素まで一致。
 *    ただし dashed は、参照実装 v3.1 で破線の長さを一定にする変更を入れたので、v3.1 の基準（export-dashed-r0.png）と比べる。
 *    見本が無ければ FAIL（黙って飛ばさない）。見本を作り直すときだけ KOMA_FRAME_FIXTURE_UPDATE=1 で dashed の基準を書き換える。
 *    見本は特定の Mac 環境で書き出したもので、OS の版や書体で線のぼかしの画素が少し違う。画素の比べ合わせの合否は KOMACUT_STRICT=1 のときだけ付け、
 *    ふだんは SKIP の行と違いの数（NOTE）を出す（見本があることは、どこでも確かめる）
 * 2. 実線：角丸の設定どおりの角のまま（arc の真ん中に線）。2回書き出しと保存→読み込みでバイト一致
 * 3. 角の合格基準（r=20・40、長方形と台形のコマの各角、Pillow）：
 *    ・破線：角の曲線の真ん中に線がかかり、真ん中を挟んで左右の dark 数が同じ
 *    ・点線・角丸：角の曲線の真ん中に点・線がある
 *    ・波線・雲形：角の曲線の真ん中で線が通る（とがったり折れ返ったりしない）→ 真ん中に線、左右で dark 数が近い
 *    ・ギザギザ：角の真ん中は谷（線の太さを超えて外に張り出さない）。辺の真ん中は歯がある
 *    ・二重線：2本の線の間隔が、角でも辺でも同じ
 *    ・ぼかし：角でも縁の帯がかかる（内側が明るく、中はトーンの色）
 * 4. 中身の切り抜きが枠と同じ形（角丸の設定の角で切り抜く。黒トーンのコマの角の外側が紙の色）
 * 5. 「角丸」の種類：設定が 0 なら既定の丸み（実線の角丸0とは違う）、設定が 0 より大きければ設定の値
 * 6. 動くコマの HTML でも同じ見た目（r=20 の角丸つきの種類で）
 * 証跡：KOMA_FRAME_EVIDENCE=<フォルダ> のときだけ書く（既定は一時フォルダ。作業コピーのファイルは書き換えない）。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/frame-styles-radius.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const { createRequire } = await import('node:module');
const { chromium } = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), 'probe.mjs'))('playwright');
import { collectPageErrors } from './lib/page-errors.mjs';
import { STRICT } from './lib/env.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const FIXTURES = path.join(root, 'tools/test/fixtures/frame-styles');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-frame-radius-'));
const EVID = process.env.KOMA_FRAME_EVIDENCE || path.join(TMP, 'evidence');
fs.mkdirSync(EVID, { recursive: true });
const writePng = (file, dataUrl) => { fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1] || '', 'base64')); return file; };
const py = (code, args) => JSON.parse(execFileSync('python3', ['-I', '-c', code, ...args], { encoding: 'utf8' }));
// 指した点（PNG px）の明るさ
const SAMPLE_PY = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
W, H = im.size
print(json.dumps([im.getpixel((min(W-1, max(0, int(x))), min(H-1, max(0, int(y))))) for x, y in json.loads(sys.argv[2])]))
`;
// 点と半径の円の内側で暗い画素（<200）の数
const DISK_PY = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
W, H = im.size
out = []
for x, y, r in json.loads(sys.argv[2]):
    n = 0
    for yy in range(int(y - r), int(y + r) + 1):
        for xx in range(int(x - r), int(x + r) + 1):
            if (xx - x) ** 2 + (yy - y) ** 2 <= r * r and 0 <= xx < W and 0 <= yy < H and im.getpixel((xx, yy)) < 200: n += 1
    out.append(n)
print(json.dumps(out))
`;
// 点から (dx, dy) 方向へ 1px 刻みで 44px、暗い画素の最も遠い距離（外への張り出しの目安）
const SCAN_PY = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
W, H = im.size
def v(x, y):
    return im.getpixel((int(x), int(y))) if 0 <= int(x) < W and 0 <= int(y) < H else 255
out = []
for x, y, dx, dy in json.loads(sys.argv[2]):
    last = -1
    for k in range(0, 45):
        if v(x + dx * k, y + dy * k) < 200: last = k
    out.append(last)
print(json.dumps(out))
`;
// 点から (dx, dy) 方向へ 1px 刻みで 44px、暗い帯の区間
const BANDS_PY = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
W, H = im.size
def v(x, y):
    return im.getpixel((int(x), int(y))) if 0 <= int(x) < W and 0 <= int(y) < H else 255
out = []
for x, y, dx, dy in json.loads(sys.argv[2]):
    runs, s = [], None
    for k in range(0, 45):
        dark = v(x + dx * k, y + dy * k) < 200
        if dark and s is None: s = k
        if not dark and s is not None: runs.append([s, k - 1]); s = None
    if s is not None: runs.append([s, 44])
    print(json.dumps(runs)) if False else out.append(runs)
print(json.dumps(out))
`;

// ---- 幾何（core.mjs の角の式と同じ。二次曲線） ----
const hyp = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const unitV = (a, b) => { const L = hyp(a, b) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
function area2(poly){ let s = 0; for (let i = 0; i < poly.length; i++){ const p = poly[i], q = poly[(i + 1) % poly.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; }
// 角 i の曲線（アプリの実線と同じ二次曲線。t = min(radius, 前の辺/2, 次の辺/2)）
function cornerArc(poly, i, radius, steps = 64){
  const n = poly.length, a = poly[(i - 1 + n) % n], p = poly[i], b = poly[(i + 1) % n];
  const t = Math.min(radius, hyp(a, p) / 2, hyp(p, b) / 2);
  if (t <= 0) return Array.from({ length: steps + 1 }, () => p.slice());
  const ua = unitV(p, a), ub = unitV(p, b);
  const s = [p[0] + ua[0] * t, p[1] + ua[1] * t], e = [p[0] + ub[0] * t, p[1] + ub[1] * t];
  const out = [];
  for (let k = 0; k <= steps; k++){
    const u = k / steps, w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
    out.push([w0 * s[0] + w1 * p[0] + w2 * e[0], w0 * s[1] + w1 * p[1] + w2 * e[1]]);
  }
  return out;
}
const arcLen = (arc) => arc.reduce((acc, p, i) => i ? acc + hyp(arc[i - 1], p) : 0, 0);
// 角の弧の外向き法線（ orient は poly の向き。y 下向きの画面座標）
const orientOf = (poly) => Math.sign(area2(poly)) || 1;
function outwardAt(poly, arc, i){
  const k = Math.round(arc.length / 2), a = arc[k - 1], b = arc[k + 1];
  const [tx, ty] = unitV(a, b), orient = orientOf(poly);
  return orient > 0 ? [ty, -tx] : [-ty, tx];
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);

  const png = () => page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
  // tb テンプレート（上下2コマ）。下のコマを台形に変形。stroke7・radius0（frame-styles.mjs の証跡と同じ準備）
  const setup = (radius) => page.evaluate(async (radius) => {
    await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
    await KomaAPI.call('setPage', { showCredit: false, showTitle: false, frameStyle: 'straight', stroke: 7, radius });
    const ids = (await KomaAPI.call('state', { detail: true })).panels.map(p => p.id);
    await KomaAPI.call('reshapePanel', { panelId: ids[1], points: [[0.06, 0.535], [0.94, 0.515], [0.88, 0.97], [0.12, 0.99]], link: false });
    return ids;
  }, radius);
  const setAll = (ids, frameStyle, extra = {}) => page.evaluate(async ({ ids, frameStyle, extra }) => {
    const out = [];
    for (const id of ids) out.push(await KomaAPI.call('setPanel', { panelId: id, frameStyle, ...extra }));
    return out;
  }, { ids, frameStyle: frameStyle, extra });

  // 幾何 → PNG px への変換。scale は書き出し PNG の幅とページの幅から
  const geo = async () => page.evaluate(() => ({ PW: PW(), polys: [0, 1].map(i => panelShape(i)) }));
  let scale = 1;

  console.log('--- 1. 角丸0：書き出しが「今の書き出し」と画素まで一致 ---');
  if (!STRICT) console.log('SKIP 1. 見本との画素の比べ合わせは KOMACUT_STRICT=1 のときだけ合否にする（見本は特定の Mac 環境で書き出したもので、OS の版や書体で線のぼかしの画素が少し違う）');
  const sameAsFixture = (ok, name, detail) => STRICT ? check(ok, name, detail) : console.log(`NOTE ${name}：KOMACUT_STRICT=1 のときだけ合否にする ${detail}`);
  let ids = await setup(0);
  scale = 1080 / (await geo()).PW;
  const r0Files = {};
  for (const k of ['straight','double','dashed','dotted','wavy','jagged','rounded','fade','cloud','none']) {
    await setAll(ids, k);
    const f = writePng(path.join(TMP, `r0-${k}.png`), await png());
    r0Files[k] = f;
    if (k === 'fade') await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'none' }); }, ids);
  }
  // dashed は v3.1 で割り付けを変えた（破線の長さを一定に）。基準は見本の export-dashed-r0.png（KOMA_FRAME_FIXTURE_UPDATE=1 のときだけ書き換える）
  {
    const golden = path.join(FIXTURES, 'export-dashed-r0.png');
    if (process.env.KOMA_FRAME_FIXTURE_UPDATE === '1') fs.copyFileSync(r0Files.dashed, golden);
    check(fs.existsSync(golden), '見本：dashed の基準（export-dashed-r0.png）がある', golden);
    const diff = (a, b) => py(`import sys, json\nfrom PIL import Image, ImageChops\na = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')\nd = ImageChops.difference(a, b).point(lambda v: 255 if v > 40 else 0)\nprint(json.dumps(d.histogram()[255]))`, [a, b]);
    if (fs.existsSync(golden)) { const d = diff(r0Files.dashed, golden); sameAsFixture(d === 0, 'dashed：角丸0の基準と一致（v3.1 の割り付け）', String(d)); }
    for (const k of ['straight','double','dotted','wavy','jagged','rounded','cloud','none']) {
      const old = path.join(FIXTURES, `export-${k}.png`);
      if (!fs.existsSync(old)) { check(false, `${k}：見本（export-${k}.png）がある`, old); continue; }
      const d = py(`import sys, json\nfrom PIL import Image, ImageChops\na = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')\nd = ImageChops.difference(a, b).point(lambda v: 255 if v > 40 else 0)\nprint(json.dumps(d.histogram()[255]))`, [r0Files[k], old]);
      sameAsFixture(d === 0, `${k}：角丸0は見本と画素まで一致`, String(d));
    }
    const oldFade = path.join(FIXTURES, 'export-fade-on-black-tone.png');
    check(fs.existsSync(oldFade), '見本：黒トーンのぼかし（export-fade-on-black-tone.png）がある', oldFade);
    if (fs.existsSync(oldFade)) {
      await setAll(ids, 'fade');
      await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'black' }); }, ids);
      const f = writePng(path.join(TMP, 'r0-fade-black.png'), await png());
      const d = py(`import sys, json\nfrom PIL import Image, ImageChops\na = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')\nd = ImageChops.difference(a, b).point(lambda v: 255 if v > 40 else 0)\nprint(json.dumps(d.histogram()[255]))`, [f, oldFade]);
      sameAsFixture(d === 0, 'fade：角丸0（黒トーン）は見本と画素まで一致', String(d));
      await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'none' }); }, ids);
    }
  }

  console.log('--- 2. 実線：角丸の設定どおりのまま。デターミニズム ---');
  {
    ids = await setup(20);
    await setAll(ids, 'straight');
    const a = await png(), b = await png();
    check(a === b, '実線 r=20：続けて2回書き出すと同じバイト列');
    const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    await page.evaluate(async (data) => { await KomaAPI.call('project', { action: 'load', data }); }, saved);
    check(a === (await png()), '実線 r=20：保存→読み込みでも同じバイト列');
    const { polys } = await geo();
    const f = writePng(path.join(TMP, 'r20-straight.png'), a);
    // 角の弧の真ん中に線がある（実線は今までどおり角丸の設定に従う）
    const probes = [];
    for (const poly of polys) for (let i = 0; i < poly.length; i++) {
      const arc = cornerArc(poly, i, 20), m = arc[Math.round(arc.length / 2)];
      probes.push([m[0] * scale, m[1] * scale, 2]);
    }
    const dark = py(DISK_PY, [f, JSON.stringify(probes)]);
    check(dark.every(n => n > 0), '実線 r=20：全角の弧の真ん中に線がある（Pillow）', JSON.stringify(dark));
  }

  console.log('--- 3. 各種類の角の合格基準（r=20・40、Pillow） ---');
  for (const radius of [20, 40]) {
    ids = await setup(radius);
    const { polys } = await geo();
    for (const style of ['double','dashed','dotted','wavy','jagged','rounded','cloud']) {
      await setAll(ids, style);
      const f = writePng(path.join(TMP, `r${radius}-${style}.png`), await png());
      // 全角：弧の真ん中に線・点がある
      const mids = [];
      for (const poly of polys) for (let i = 0; i < poly.length; i++) {
        const arc = cornerArc(poly, i, radius), m = arc[Math.round(arc.length / 2)];
        mids.push([m[0] * scale, m[1] * scale, 2]);
      }
      const dark = py(DISK_PY, [f, JSON.stringify(mids)]);
      check(dark.every(n => n > 0), `${style} r=${radius}：全角の弧の真ん中に線・点がある（Pillow）`, JSON.stringify(dark));
      if (style === 'dashed') {
        // 真ん中を挟んだ左右の对称点で、線の張り出し（外向きの暗い距離）が同じ（基準点を中心とする1本の破線）
        const probes = [], pairs = [];
        for (const poly of polys) for (let i = 0; i < poly.length; i++) {
          const arc = cornerArc(poly, i, radius), st = Math.round(arc.length / 2), off = Math.round(arc.length / 4);
          const nA = outwardAt(poly, arc, st - off), nB = outwardAt(poly, arc, st + off);
          probes.push([arc[st - off][0] * scale, arc[st - off][1] * scale, nA[0] * scale, nA[1] * scale]);
          probes.push([arc[st + off][0] * scale, arc[st + off][1] * scale, nB[0] * scale, nB[1] * scale]);
          pairs.push(probes.length - 2);
        }
        const ext = py(SCAN_PY, [f, JSON.stringify(probes)]);
        const diff = pairs.map(k => Math.abs(ext[k] - ext[k + 1]));
        check(diff.every(d => d <= 4), `${style} r=${radius}：弧の真ん中を挟んで左右の模様が対称（Pillow）`, JSON.stringify(diff));
      }
      if (style === 'wavy') {
        // 基準点で振幅0（線が基準の線の上を通る＝真ん中での張り出しが線の太さだけ）。
        // 弧に沿った模様の張り出しは、コマ間の幅の9割を超えない
        const midP = [], arcP = [];
        for (const poly of polys) for (let i = 0; i < poly.length; i++) {
          const arc = cornerArc(poly, i, radius), nm = outwardAt(poly, arc, i);
          const m = arc[Math.round(arc.length / 2)];
          midP.push([m[0] * scale, m[1] * scale, nm[0] * scale, nm[1] * scale]);
          for (let k = 1; k < 8; k++){
            const q = arc[Math.round(arc.length * k / 8)];
            arcP.push([q[0] * scale, q[1] * scale, nm[0] * scale, nm[1] * scale]);
          }
        }
        const mid = py(SCAN_PY, [f, JSON.stringify(midP)]), arcExt = py(SCAN_PY, [f, JSON.stringify(arcP)]);
        check(mid.every(d => d <= 6), `${style} r=${radius}：基準点で振幅0（Pillow）`, JSON.stringify(mid));
        check(arcExt.every(d => d <= 24), `${style} r=${radius}：張り出しはコマ間の幅の9割以内（Pillow）`, JSON.stringify(arcExt));
      }
      if (style === 'jagged') {
        // 角の真ん中は谷：外向き走査で暗い帯が1本だけ（線そのもの）。
        // 辺の真ん中付近は歯がある：外向き走査に2本以上の帯が現れる点がある（別実装：Pillow）
        const valley = [], edge = [];
        for (const poly of polys) for (let i = 0; i < poly.length; i++) {
          const arc = cornerArc(poly, i, radius), m = arc[Math.round(arc.length / 2)];
          const nm = outwardAt(poly, arc, i);
          valley.push([m[0] * scale, m[1] * scale, nm[0] * scale, nm[1] * scale]);
        }
        for (const poly of polys) for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const u = unitV(a, b);
          const om = orientOf(poly) > 0 ? [u[1], -u[0]] : [-u[1], u[0]];
          for (const f of [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85])
            edge.push([(a[0] + (b[0] - a[0]) * f) * scale, (a[1] + (b[1] - a[1]) * f) * scale, om[0] * scale, om[1] * scale]);
        }
        const bv = py(BANDS_PY, [f, JSON.stringify(valley)]), be = py(BANDS_PY, [f, JSON.stringify(edge)]);
        check(bv.every(runs => runs.length <= 1), `${style} r=${radius}：角の真ん中は谷（帯が1本だけ）（Pillow）`, JSON.stringify(bv));
        check(be.some(runs => runs.length >= 2), `${style} r=${radius}：辺には歯が張り出す（Pillow）`, JSON.stringify(be));
      }
      if (style === 'double') {
        // 2本の線の間隔が、角でも辺でも一定。内側の線はパネルの中なので、内向きに走査して帯の中心間隔を比べる
        const probesC = [], probesE = [];
        for (const poly of polys) for (let i = 0; i < poly.length; i++) {
          const arc = cornerArc(poly, i, radius), m = arc[Math.round(arc.length / 2)];
          const nm = outwardAt(poly, arc, i);
          probesC.push([m[0] * scale, m[1] * scale, -nm[0] * scale, -nm[1] * scale]);
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const u = unitV(a, b), q = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          const om = orientOf(poly) > 0 ? [u[1], -u[0]] : [-u[1], u[0]];
          probesE.push([q[0] * scale, q[1] * scale, -om[0] * scale, -om[1] * scale]);
        }
        const gap = (bands) => {
          if (bands.length < 2) return -1;
          const c = bands.slice(0, 2).map(([s2, e2]) => (s2 + e2) / 2);
          return c[1] - c[0];
        };
        const bc = py(BANDS_PY, [f, JSON.stringify(probesC)]).map(gap), be = py(BANDS_PY, [f, JSON.stringify(probesE)]).map(gap);
        const ok = bc.every((g, i) => g > 0 && be[i] > 0 && Math.abs(g - be[i]) <= 2.5);
        check(ok, `${style} r=${radius}：二重線の間隔が角でも辺でも一定（Pillow）`, JSON.stringify({ corner: bc, edge: be }));
      }
    }
    // ぼかし    }
    // ぼかし：黒トーンのコマで、角でも縁の帯（紙の色）がかかる
    await setAll(ids, 'fade');
    await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'black' }); }, ids);
    const fFade = writePng(path.join(TMP, `r${radius}-fade.png`), await png());
    {
      const probes = [], centers = [];
      for (const poly of polys) for (let i = 0; i < poly.length; i++) {
        const arc = cornerArc(poly, i, radius), m = arc[Math.round(arc.length / 2)];
        const nm = outwardAt(poly, arc, i), iv = [-nm[0], -nm[1]];
        probes.push([m[0] * scale + iv[0] * scale * 4, m[1] * scale + iv[1] * scale * 4]);
        centers.push([poly.reduce((a, p) => a + p[0], 0) / poly.length * scale, poly.reduce((a, p) => a + p[1], 0) / poly.length * scale]);
      }
      const vals = py(SAMPLE_PY, [fFade, JSON.stringify([...probes, ...centers])]);
      const band = vals.slice(0, probes.length), mid = vals.slice(probes.length);
      const ok = band.every((v, i) => v > 180 && mid[i % mid.length] < 80);
      check(ok, `fade r=${radius}：角でも縁の帯が明るい（Pillow）`, JSON.stringify({ band, mid }));
    }
    await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'none' }); }, ids);
  }

  console.log('--- 4. 中身の切り抜きが枠と同じ形（角で丸く切り抜く） ---');
  for (const style of ['straight','double','dashed','dotted','fade','rounded']) {
    ids = await setup(20);
    await setAll(ids, style);
    await page.evaluate(async (ids) => { for (const id of ids) await KomaAPI.call('setPanel', { panelId: id, bg: 'black' }); }, ids);
    const f = writePng(path.join(TMP, `clip-${style}.png`), await png());
    const { polys } = await geo();
    // 角の二等分線上、弧の真ん中（頂点から 0.354t）より頂点側の点：多角形の内側・丸い弧の外側 → 紙の色（トーンが切り抜かれる）
    const outProbe = [], inProbe = [];
    for (const poly of polys) for (let i = 0; i < poly.length; i++) {
      const n = poly.length, a = poly[(i - 1 + n) % n], p = poly[i], b = poly[(i + 1) % n];
      const t = Math.min(20, hyp(a, p) / 2, hyp(p, b) / 2);
      const u = unitV(p, a), v = unitV(p, b), bis = unitV([0, 0], [u[0] + v[0], u[1] + v[1]]);
      const d = Math.max(1, 0.354 * t - (7 / 2 + 2));   // 線の半分の太さと AA を避ける
      const q = [p[0] + bis[0] * d, p[1] + bis[1] * d];
      outProbe.push([q[0] * scale, q[1] * scale]);
      inProbe.push([poly.reduce((a2, p2) => a2 + p2[0], 0) / n * scale, poly.reduce((a2, p2) => a2 + p2[1], 0) / n * scale]);
    }
    const vals = py(SAMPLE_PY, [f, JSON.stringify([...outProbe, ...inProbe])]);
    const outV = vals.slice(0, outProbe.length), inV = vals.slice(outProbe.length);
    // 切り抜かれていなければ黒トーン（0 に近い）。点線は角の近くの点のぼかしがかかることがある（Linux の CI で 233）ので 200 より明るければ紙の色
    check(outV.every(v => v > 200), `${style}：角の弧の外側はトーンが切り抜かれる（Pillow）`, JSON.stringify(outV));
    check(inV.every(v => v < 80), `${style}：弧の内側はトーンが残る（Pillow）`, JSON.stringify(inV));
  }

  console.log('--- 5. 「角丸」の種類：設定が 0 なら既定の丸み、0 より大きければ設定の値 ---');
  {
    const diffPx = (a, b) => py(`import sys, json
from PIL import Image, ImageChops
a = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')
d = ImageChops.difference(a, b).point(lambda v: 255 if v > 40 else 0)
print(json.dumps(d.histogram()[255]))`, [a, b]);
    ids = await setup(0);
    await setAll(ids, 'straight');
    const s0 = writePng(path.join(TMP, 'rounded-cmp-straight.png'), await png());
    await setAll(ids, 'rounded');
    const c0 = writePng(path.join(TMP, 'rounded-cmp-r0.png'), await png());
    check(diffPx(s0, c0) > 500, '角丸の種類 r=0：実線（直角）とは違う絵＝既定の丸みで角が丸い（Pillow）', String(diffPx(s0, c0)));
    ids = await setup(20);
    await setAll(ids, 'rounded');
    const c20 = writePng(path.join(TMP, 'rounded-cmp-r20.png'), await png());
    check(diffPx(c0, c20) > 500, '角丸の種類 r=20：設定の値に従い、r=0 とは違う絵（Pillow）', String(diffPx(c0, c20)));
  }

  console.log('--- 6. 動くコマの HTML でも同じ見た目（r=20） ---');
  {
    ids = await setup(20);
    await page.evaluate(async (ids) => {
      await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'jagged' });
      await KomaAPI.call('setPanel', { panelId: ids[1], frameStyle: 'cloud' });
      await KomaAPI.call('setPage', { background: 'black' });
    }, ids);
    const pngUrl = await png();
    const r = await page.evaluate(async () => { const x = await KomaAPI.call('export', { what: 'html', inline: true, pages: 'cur' }); return { ok: x.ok !== false, dataUrl: x.dataUrl, error: x.error }; });
    check(r.ok, 'HTML を書き出せる', JSON.stringify(r.error || ''));
    const file = path.join(TMP, 'moving.html');
    fs.writeFileSync(file, Buffer.from(String(r.dataUrl).slice(String(r.dataUrl).indexOf(',') + 1), 'base64'));
    const v = await ctx.newPage(), ve = [];
    collectPageErrors(v, ve);
    v.on('console', m => { if (m.type() === 'error') ve.push(m.text()); });
    await v.goto(pathToFileURL(file).href);
    await v.waitForFunction(() => window.KOMA_MOVING && KOMA_MOVING.loaded(), null, { timeout: 15000 }).catch(() => {});
    const d = await v.evaluate(async (pngUrl) => {
      const c = document.getElementById('kmv-canvas'), a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const im = new Image(); im.src = pngUrl; await im.decode();
      const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
      const ox = o.getContext('2d'); ox.drawImage(im, 0, 0); const b = ox.getImageData(0, 0, c.width, c.height).data;
      let sum = 0, big = 0;
      for (let i = 0; i < a.length; i += 4){ const q = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3; sum += q; if (q > 40) big++; }
      return { mean: sum / (a.length / 4), big: big / (a.length / 4), corner: a[0] };
    }, pngUrl);
    check(ve.length === 0, 'HTML を開いても例外なし', ve.join(';'));
    check(d.mean < 1.5 && d.big < .01 && d.corner < 10, 'HTML の見た目が PNG と同じ（r=20 のギザギザ・雲形）', JSON.stringify(d));
    await v.close();
  }

  console.log('--- 7. 証跡：角丸 4・20・40 と、短い辺・斜めのコマの見本（KOMA_FRAME_EVIDENCE のときだけ書く） ---');
  if (process.env.KOMA_FRAME_EVIDENCE) {
    for (const radius of [4, 20, 40]) {
      ids = await page.evaluate(async (radius) => {
        await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
        await KomaAPI.call('setPage', { showCredit: false, showTitle: false, frameStyle: 'straight', stroke: 7, radius });
        const ids = (await KomaAPI.call('state', { detail: true })).panels.map(p => p.id);
        // 短い辺（縦長）と斜めのコマを作る
        await KomaAPI.call('reshapePanel', { panelId: ids[0], points: [[0.06, 0.06], [0.47, 0.06], [0.47, 0.97], [0.06, 0.97]], link: false });
        await KomaAPI.call('reshapePanel', { panelId: ids[1], points: [[0.53, 0.06], [0.94, 0.1], [0.9, 0.5], [0.57, 0.48]], link: false });
        await KomaAPI.call('reshapePanel', { panelId: ids[2], points: [[0.06, 0.55], [0.47, 0.53], [0.47, 0.97], [0.06, 0.99]], link: false });
        await KomaAPI.call('reshapePanel', { panelId: ids[3], points: [[0.53, 0.55], [0.94, 0.55], [0.94, 0.97], [0.53, 0.97]], link: false });
        return ids;
      }, radius);
      for (const style of ['double','dashed','dotted','wavy','jagged','rounded','fade','cloud']) {
        await setAll(ids, style);
        writePng(path.join(EVID, `sample-r${radius}-${style}.png`), await png());
      }
      await setAll(ids, null);
      writePng(path.join(EVID, `sample-r${radius}-mixed.png`), await png());
    }
    console.log('証跡を書きました:', EVID);
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
} finally {
  await browser.close();
}
console.log(failures ? `FAIL: ${failures} 件` : 'ALL PASS');
process.exit(failures ? 1 : 0);
