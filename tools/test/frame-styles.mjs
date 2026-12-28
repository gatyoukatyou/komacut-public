/** コマの枠線の種類（1.1.0）と、ページの地の黒。
 * 1. 全種類 × 長方形のコマ・変形（台形）したコマで PNG 書き出しが通る
 * 2. 書き出した PNG を Pillow で開き、枠線が実際に描かれていることを画素で確かめる（none は描かれない）
 * 3. もくもく・手書き風・Gペンの旧作品が読め、雲形・実線で描かれる
 * 4. 旧作品を読み込んで保存せずに閉じても、保存してある作品が1バイトも変わらない（自動保存を通しても）
 * 5. 同じ作品から2回書き出した PNG がバイト単位で一致する（保存→読み込みのあとも）
 * 6. KomaAPI に旧い値を渡すと置き換え、応答にその旨が入る。知らない値は断る
 * 7. 表示名と用途が日本語と英語で出る（英語は決めた表を正とし、実装の一覧から取らない）
 * 8. ページの地を黒にできる（コマの外が黒・コマの中は白・ほかのページと旧作品は白のまま・仕様で往復する）
 * 9. 動くコマの HTML でも同じ枠とページの地で描く（画面側の描画関数の入れ漏れがない）
 * 10. 画面で：コマの欄で変えるとそのコマだけ、作品全体の欄で変えても個別に指定したコマは変わらない。欄の名前と個別指定の数（日英）
 * 証跡：KOMA_FRAME_EVIDENCE=<フォルダ> のときだけ書く（既定は一時フォルダ。全試験で docs を書き換えない）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/frame-styles.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { HOSTED_URL, routeHosted } from './lib/hosted.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// 種類の表（並び順もこのとおり）。回想（コマ外を黒）はページの地の黒と重なるので入れない（2026-10-17 の決定）
const SPEC = [
  ['straight', '実線', 'Solid', '通常のコマ', 'Regular panels'],
  ['double', '二重線', 'Double', '短い回想、思い出す場面', 'Brief flashbacks'],
  ['dashed', '破線', 'Dashed', '回想、想像、仮の場面', 'Flashbacks, imagination'],
  ['dotted', '点線', 'Dotted', '回想、夢、ぼんやりした記憶', 'Dreams, hazy memories'],
  ['wavy', '波線', 'Wavy', '回想、夢、弱った気持ち', 'Flashbacks, dreams'],
  ['jagged', 'ギザギザ', 'Jagged', '衝撃、怒り、爆発', 'Shock, anger, impact'],
  ['rounded', '角丸', 'Rounded', 'やわらかい記憶、夢', 'Soft memories, dreams'],
  ['fade', 'ぼかし', 'Soft fade', 'ぼんやりした記憶、夢の入り口', 'Fading memories'],
  ['cloud', '雲形', 'Cloud', '想像、考えごと、夢', 'Thoughts, imagination'],
  ['none', '枠なし', 'None', '開放感、余韻', 'Open, lingering moments'],
];
const KEYS = SPEC.map(s => s[0]);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-frame-styles-'));
const EVID = process.env.KOMA_FRAME_EVIDENCE || path.join(TMP, 'evidence');
fs.mkdirSync(EVID, { recursive: true });
const writePng = (file, dataUrl) => { fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1] || '', 'base64')); return file; };
const py = (code, args) => JSON.parse(execFileSync('python3', ['-I', '-c', code, ...args], { encoding: 'utf8' }));
// 別実装（Pillow）：基準の画像と比べて、明るさが 40 を超えて違う画素の数。基準の暗い画素の数も返す
const DIFF_PY = `
import sys, json
from PIL import Image, ImageChops
base = Image.open(sys.argv[1]).convert('L')
out = { 'size': list(base.size), 'baseDark': base.point(lambda v: 255 if v < 100 else 0).histogram()[255], 'diff': {} }
for p in sys.argv[2:]:
    im = Image.open(p).convert('L')
    out['diff'][p] = ImageChops.difference(base, im).point(lambda v: 255 if v > 40 else 0).histogram()[255]
print(json.dumps(out))
`;
// 別実装（Pillow）：割合で指定した点の明るさ
const PIXELS_PY = `
import sys, json
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
W, H = im.size
pts = json.loads(sys.argv[2])
print(json.dumps([im.getpixel((min(W - 1, int(x * W)), min(H - 1, int(y * H)))) for x, y in pts]))
`;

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
  // 上下2コマ。下のコマは紙面の中で台形に変形させる（隣と重ならない）。見出し・クレジットは出さない（画素の検査を枠だけにする）
  const setup = () => page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
    await KomaAPI.call('setPage', { showCredit: false, showTitle: false, frameStyle: 'straight', stroke: 7, radius: 0 });
    const ids = (await KomaAPI.call('state', { detail: true })).panels.map(p => p.id);
    const r = await KomaAPI.call('reshapePanel', { panelId: ids[1], points: [[0.06, 0.535], [0.94, 0.515], [0.88, 0.97], [0.12, 0.99]], link: false });
    return { ids, rotated: r.ok !== false };
  });
  const setAll = (ids, frameStyle, extra = {}) => page.evaluate(async ({ ids, frameStyle, extra }) => {
    const out = [];
    for (const id of ids) out.push(await KomaAPI.call('setPanel', { panelId: id, frameStyle, ...extra }));
    return out;
  }, { ids, frameStyle, extra });
  const shot = async (file) => {
    const box = await page.evaluate(() => { const r = ctx.canvas.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    await page.screenshot({ path: path.join(EVID, file), clip: box });
  };

  let { ids, rotated } = await setup();
  check(ids.length === 2 && rotated, '準備：長方形のコマと台形のコマ', JSON.stringify({ n: ids.length, rotated }));

  console.log('--- 1. 全種類 × 長方形・変形したコマで PNG 書き出しが通る ---');
  const files = {};
  for (const k of KEYS) {
    const res = await setAll(ids, k);
    const url = await png();
    const ok = res.every(r => r && r.ok !== false) && /^data:image\/png;base64,/.test(url || '');
    check(ok, `${k}：設定と PNG 書き出し`, ok ? '' : JSON.stringify(res.map(r => r && r.error)));
    files[k] = writePng(path.join(EVID, `export-${k}.png`), url);
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; render(); });
    await shot(`editor-${k}.png`);
  }

  console.log('--- 2. 枠線が画素で描かれている（Pillow） ---');
  {
    const r = py(DIFF_PY, [files.none, ...KEYS.filter(k => k !== 'none' && k !== 'fade').map(k => files[k])]);
    check(r.baseDark === 0, 'none：暗い画素が無い（枠を描かない）', String(r.baseDark));
    for (const k of KEYS.filter(k => k !== 'none' && k !== 'fade')) {
      const n = r.diff[files[k]];
      check(n > 800, `${k}：枠なしと違う画素がある（枠が描かれている）`, String(n));
    }
    // ぼかしは紙の色を重ねるので、白いコマでは見えない。ベタのトーンを敷いたコマで確かめる
    await setAll(ids, 'none', { bg: 'black' });
    const noneBlack = writePng(path.join(TMP, 'none-black.png'), await png());
    await setAll(ids, 'fade');
    const fadeBlack = writePng(path.join(EVID, 'export-fade-on-black-tone.png'), await png());
    const f = py(DIFF_PY, [noneBlack, fadeBlack]);
    check(f.diff[fadeBlack] > 800, 'fade：ベタのコマで縁が明るくなる', String(f.diff[fadeBlack]));
    await setAll(ids, null, { bg: 'none' });
  }

  console.log('--- 3. 旧作品（もくもく・手書き風・Gペン）が雲形・実線で描かれる ---');
  {
    ({ ids } = await setup());
    const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    const variant = v => { const d = JSON.parse(saved); d.frameStyle = v; return JSON.stringify(d); };
    const urls = {}, loaded = {};
    for (const v of ['straight', 'hand', 'gpen', 'cloud']) {
      loaded[v] = await page.evaluate(async (data) => {
        const r = await KomaAPI.call('project', { action: 'load', data });
        return { ok: r.ok !== false, frameStyle: (await KomaAPI.call('state')).page.frameStyle };
      }, variant(v));
      urls[v] = await png();
      if (v === 'hand' || v === 'cloud') { await page.evaluate(() => render()); await shot(`legacy-${v}.png`); }
    }
    check(Object.values(loaded).every(x => x.ok), '旧作品が読める', JSON.stringify(loaded));
    check(loaded.hand.frameStyle === 'hand' && loaded.gpen.frameStyle === 'gpen', '読み込んだだけでは保存の値を書き換えない', JSON.stringify(loaded));
    check(urls.hand === urls.straight, '手書き風は実線として描く');
    check(urls.gpen === urls.straight, 'Gペンは実線として描く');
    await page.evaluate(async (data) => { await KomaAPI.call('project', { action: 'load', data }); }, variant('straight'));
    await setAll(ids, 'cloud');
    const newCloud = await png();
    check(urls.cloud === newCloud && urls.cloud !== urls.straight, 'もくもくは新しい雲形として描く');
    writePng(path.join(EVID, 'export-legacy-hand.png'), urls.hand);
    writePng(path.join(EVID, 'export-legacy-cloud.png'), urls.cloud);
  }

  console.log('--- 4. 旧作品を開いて閉じても、保存してある作品が変わらない ---');
  {
    const hp = await ctx.newPage();
    collectPageErrors(hp, errs);
    await routeHosted(hp, STUDIO);
    await hp.goto(HOSTED_URL);
    await hp.evaluate(() => window.KOMA_READY);
    await hp.evaluate(() => localStorage.clear());
    await hp.reload();
    await hp.evaluate(() => window.KOMA_READY);
    for (const v of ['straight', 'hand', 'cloud', 'gpen']) {
      const old = await hp.evaluate(async (v) => {
        await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
        await KomaAPI.call('setPage', { showCredit: false });
        clearTimeout(autosaveTimer);   // 自動保存の予約を消してから、旧作品を保存場所に置く
        const d = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
        d.frameStyle = v;
        const json = JSON.stringify(d);
        await WorkStore.saveLast(json);
        return json;
      }, v);
      await hp.reload();
      await hp.evaluate(() => window.KOMA_READY);
      const after = await hp.evaluate(async () => {
        render();
        await KomaAPI.call('export', { what: 'png', inline: true });
        const fs = (await KomaAPI.call('state')).page.frameStyle;
        await saveToBrowser();   // 自動保存と同じ道を、時間を待たずに通す
        return { fs, json: (await WorkStore.loadLast()).json };
      });
      check(after.fs === v, `${v}：開いた作品の値が保存の値のまま`, after.fs);
      check(after.json === old, `${v}：開いて描いて自動保存しても、保存の中身が1バイトも変わらない`,
        after.json === old ? '' : `${old.length}→${after.json.length}`);
    }
    await hp.close();
  }

  console.log('--- 5. 同じ作品から2回書き出した PNG が一致する ---');
  {
    ({ ids } = await setup());
    await page.evaluate(async (ids) => {
      await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'jagged' });
      await KomaAPI.call('setPanel', { panelId: ids[1], frameStyle: 'cloud' });
    }, ids);
    const a = await png(), b = await png();
    check(a === b, '続けて2回書き出すと同じバイト列');
    const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
    await page.evaluate(async (data) => { await KomaAPI.call('project', { action: 'load', data }); }, saved);
    const c = await png();
    check(a === c, '保存→読み込みのあとも同じバイト列（形が変わらない）');
  }

  console.log('--- 6. KomaAPI：旧い値は置き換えて知らせる・知らない値は断る ---');
  {
    ({ ids } = await setup());
    const r = await page.evaluate(async (ids) => {
      const replacedOk = (res, from) => Array.isArray(res.replaced) && res.replaced.some(x => x.from === from && x.to === 'straight');
      const p1 = await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'hand' });
      const p2 = await KomaAPI.call('setPage', { frameStyle: 'gpen' });
      const st = await KomaAPI.call('state', { detail: true });
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      spec.page.frameStyle = 'hand';
      spec.pages[0].panels[1].frameStyle = 'gpen';
      const p3 = await KomaAPI.call('applySpec', spec);
      const st3 = await KomaAPI.call('state', { detail: true });
      const bad1 = await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'zigzag' });
      const bad2 = await KomaAPI.call('setPage', { frameStyle: 'flashback' });
      return {
        p1: p1.ok !== false && replacedOk(p1, 'hand'), p1v: st.panels[0].frameStyle,
        p2: p2.ok !== false && replacedOk(p2, 'gpen'), p2v: st.page.frameStyle,
        p3: p3.ok !== false && replacedOk(p3, 'hand') && replacedOk(p3, 'gpen'),
        p3v: [st3.page.frameStyle, st3.panels[1].frameStyle],
        bad: [bad1.ok === false && bad1.error.code, bad2.ok === false && bad2.error.code],
        raw: { p1: p1.replaced, p2: p2.replaced, p3: p3.replaced },
      };
    }, ids);
    check(r.p1 && r.p1v === 'straight', 'setPanel の手書き風は実線に置き換え、応答に入る', JSON.stringify({ v: r.p1v, replaced: r.raw.p1 }));
    check(r.p2 && r.p2v === 'straight', 'setPage の Gペンは実線に置き換え、応答に入る', JSON.stringify({ v: r.p2v, replaced: r.raw.p2 }));
    check(r.p3 && r.p3v.join() === 'straight,straight', 'applySpec の旧い値も置き換え、応答に入る', JSON.stringify({ v: r.p3v, replaced: r.raw.p3 }));
    check(r.bad.every(c => c === 'BAD_FRAME_STYLE'), '知らない値（回想を含む）は BAD_FRAME_STYLE で断る', JSON.stringify(r.bad));
  }

  {
    // 中身を残してテンプレートを当て直すと、枠の種類も中身と一緒に移る（回想のコマなど）
    ({ ids } = await setup());
    const keep = await page.evaluate(async (ids) => {
      await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'dashed' });
      await KomaAPI.call('applyTemplate', { templateId: 'lr', keepContent: true });
      return (await KomaAPI.call('state', { detail: true })).panels.map(p => p.frameStyle);
    }, ids);
    check(keep.includes('dashed'), '中身を残してテンプレートを当て直すと、枠の種類も移る', JSON.stringify(keep));
  }

  console.log('--- 7. 表示名と用途が日本語と英語で出る ---');
  {
    await page.evaluate((id) => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); }, ids[0]);
    const read = () => page.evaluate(() => ({
      work: [...document.querySelectorAll('#g-framestyle option')].map(o => [o.value, o.textContent.trim()]),
      panel: [...document.querySelectorAll('#panel-frame option')].map(o => [o.value, o.textContent.trim()]),
    }));
    const ja = await read();
    const expJa = SPEC.map(s => [s[0], `${s[1]}（${s[3]}）`]);
    const panelJa = ja.panel.filter(o => o[0]);
    check(JSON.stringify(ja.work) === JSON.stringify(expJa), '日本語：作品の既定の選択肢（並び・表示名・用途）', JSON.stringify(ja.work));
    check(JSON.stringify(panelJa) === JSON.stringify(expJa) && ja.panel.length === KEYS.length + 1, '日本語：コマの選択肢（＋作品の既定に従う）', JSON.stringify(ja.panel));
    await page.evaluate(() => setLang('en'));
    await page.waitForFunction(() => document.querySelector('#g-framestyle option').textContent.trim() !== '実線（通常のコマ）');
    const en = await read();
    const expEn = SPEC.map(s => [s[0], `${s[2]} (${s[4]})`]);
    check(JSON.stringify(en.work) === JSON.stringify(expEn), '英語：作品の既定の選択肢', JSON.stringify(en.work));
    check(JSON.stringify(en.panel.filter(o => o[0])) === JSON.stringify(expEn) && !/[ぁ-んァ-ン一-龥]/.test(en.panel[0][1]), '英語：コマの選択肢', JSON.stringify(en.panel));
    await page.evaluate(() => setLang('ja'));
  }

  console.log('--- 8. ページの地を黒にできる ---');
  {
    ({ ids } = await setup());
    const r = await page.evaluate(async () => {
      const set = await KomaAPI.call('setPage', { background: 'black', showCredit: true });
      const st = await KomaAPI.call('state');
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      const sh = panelShape(0), xs = sh.map(p => p[0]), ys = sh.map(p => p[1]);
      const center = [(Math.min(...xs) + Math.max(...xs)) / 2 / PW(), (Math.min(...ys) + Math.max(...ys)) / 2 / PH()];
      const bad = await KomaAPI.call('setPage', { background: 'red' });
      return { ok: set.ok !== false, bg: st.background, specBg: spec.pages[0].background, center, bad: bad.ok === false && bad.error.code };
    });
    check(r.ok && r.bg === 'black' && r.specBg === 'black', 'setPage で黒にでき、state と仕様に出る', JSON.stringify(r));
    check(r.bad === 'BAD_BACKGROUND', '知らない地の色は断る', String(r.bad));
    const black = writePng(path.join(EVID, 'export-page-black.png'), await png());
    const px = py(PIXELS_PY, [black, JSON.stringify([[0.01, 0.01], r.center, [0.5, 0.995]])]);
    check(px[0] < 10 && px[1] > 245, 'コマの外は黒・コマの中は白（Pillow）', JSON.stringify(px));
    await page.evaluate(() => render());
    await shot('editor-page-black.png');
    // 仕様で往復する・新しいページは白・旧作品（項目なし）は白
    const r2 = await page.evaluate(async () => {
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      await KomaAPI.call('setPage', { background: 'white' });
      const back = await KomaAPI.call('applySpec', spec);
      const st = await KomaAPI.call('state');
      await KomaAPI.call('pages', { action: 'add' });
      const st2 = await KomaAPI.call('state');
      const saved = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      return { back: back.ok !== false && st.background, added: st2.background, savedFirst: saved.pages[0].background, savedAdded: saved.pages[1].background ?? null };
    });
    check(r2.back === 'black' && r2.savedFirst === 'black', 'applySpec と保存で黒が往復する', JSON.stringify(r2));
    check(r2.added === 'white' && r2.savedAdded === null, '足したページは白（項目を持たない）', JSON.stringify(r2));
  }

  console.log('--- 9. 動くコマの HTML でも同じ枠とページの地で描く ---');
  {
    // HTML は画面側の描画関数を文字列にして入れる。入れ漏れがあると、開いたときに初めて壊れる
    ({ ids } = await setup());
    await page.evaluate(async (ids) => {
      await KomaAPI.call('setPanel', { panelId: ids[0], frameStyle: 'jagged' });
      await KomaAPI.call('setPanel', { panelId: ids[1], frameStyle: 'cloud' });
      await KomaAPI.call('setPage', { background: 'black' });
    }, ids);
    const pngUrl = await png();
    const r = await page.evaluate(async () => { const x = await KomaAPI.call('export', { what: 'html', inline: true, pages: 'cur' }); /* 検査8でページが増えているので、今のページだけ */ return { ok: x.ok !== false, dataUrl: x.dataUrl, error: x.error }; });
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
    check(ve.length === 0, 'HTML を開いても例外なし（描画関数の入れ漏れなし）', ve.join(';'));
    check(d.mean < 1.5 && d.big < .01 && d.corner < 10, 'HTML の見た目が PNG の書き出しと同じ（ギザギザ・雲形・黒い地）', JSON.stringify(d));
    await v.close();
  }

  console.log('--- 10. 画面で：コマの欄はそのコマだけ、作品全体の欄は個別に指定したコマを変えない ---');
  {
    // 人と同じ手順で確かめる：紙面のコマをクリックして選び、欄の選択肢を選ぶ。変わったかはコマごとの範囲を Pillow で比べる
    const boxes = await page.evaluate(async () => {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
      await KomaAPI.call('setPage', { showCredit: false, frameStyle: 'straight' });
      state.sel = null; syncInspector(); render();
      return [0, 1, 2, 3].map(i => { const s = panelShape(i), xs = s.map(q => q[0]), ys = s.map(q => q[1]);
        return [Math.ceil(Math.min(...xs)), Math.ceil(Math.min(...ys)), Math.floor(Math.max(...xs)), Math.floor(Math.max(...ys))]; });
    });
    const clickPanel = async (i) => {
      const [x, y] = await page.evaluate(i => { const s = panelShape(i), xs = s.map(q => q[0]), ys = s.map(q => q[1]);
        return pageToScreen((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2); }, i);
      await page.mouse.click(x, y);
      await page.waitForFunction(i => state.sel && state.sel.kind === 'panel' && state.sel.i === i, i);
    };
    const frames = () => page.evaluate(async () => ({ work: (await KomaAPI.call('state')).page.frameStyle,
      panels: (await KomaAPI.call('state', { detail: true })).panels.map(p => p.frameStyle) }));
    const note = () => page.evaluate(() => { const el = document.getElementById('g-framestyle-note'); return { shown: !el.hidden && getComputedStyle(el).display !== 'none', text: el.textContent }; });
    // コマごとの範囲で、明るさが 40 を超えて違う画素の数（別実装：Pillow）
    const REGION_PY = `
import sys, json
from PIL import Image, ImageChops
a = Image.open(sys.argv[1]).convert('L'); b = Image.open(sys.argv[2]).convert('L')
d = ImageChops.difference(a, b).point(lambda v: 255 if v > 40 else 0)
print(json.dumps([d.crop(tuple(bx)).histogram()[255] for bx in json.loads(sys.argv[3])]))
`;
    const regionDiff = (f1, f2) => py(REGION_PY, [f1, f2, JSON.stringify(boxes)]);
    const before = writePng(path.join(TMP, 'gui-0.png'), await png());

    // コマの欄：2コマ目だけをギザギザに
    await clickPanel(1);
    await page.selectOption('#panel-frame', 'jagged');
    await page.waitForFunction(() => state.panels[1].frameStyle === 'jagged');
    const f1 = await frames();
    const after1 = writePng(path.join(TMP, 'gui-1.png'), await png());
    const d1 = regionDiff(before, after1);
    check(JSON.stringify(f1.panels) === JSON.stringify([null, 'jagged', null, null]) && f1.work === 'straight',
      'コマの欄で変えると、そのコマにだけ指定が入る（作品の既定は変わらない）', JSON.stringify(f1));
    check(d1[1] > 500 && d1[0] === 0 && d1[2] === 0 && d1[3] === 0, 'コマの欄で変えると、そのコマの見た目だけが変わる（Pillow）', JSON.stringify(d1));
    const n1 = await note();
    check(n1.shown && n1.text.startsWith('1 コマは個別に指定しています'), '作品全体の欄の下に「1 コマは個別に指定しています」', JSON.stringify(n1));

    // 作品全体の欄：既定を破線に。個別に指定した2コマ目は変わらない
    await page.selectOption('#g-framestyle', 'dashed');
    await page.waitForFunction(() => state.frameStyle === 'dashed');
    const f2 = await frames();
    const after2 = writePng(path.join(TMP, 'gui-2.png'), await png());
    const d2 = regionDiff(after1, after2);
    check(JSON.stringify(f2.panels) === JSON.stringify([null, 'jagged', null, null]) && f2.work === 'dashed',
      '作品全体の既定を変えても、個別の指定は残る', JSON.stringify(f2));
    check(d2[1] === 0 && d2[0] > 500 && d2[2] > 500 && d2[3] > 500, '作品全体の既定を変えると、個別に指定したコマの見た目は変わらず、ほかのコマだけが変わる（Pillow）', JSON.stringify(d2));

    // 欄の名前・先頭の選択肢・英語
    const labels = await page.evaluate(() => ({
      work: document.querySelector('label[for="g-framestyle"]').textContent.trim(),
      panel: document.querySelector('label[for="panel-frame"]').textContent.trim(),
      first: [document.querySelector('#panel-frame option').value, document.querySelector('#panel-frame option').textContent.trim()],
    }));
    check(labels.work === '作品全体の枠の線種（既定）' && labels.panel === 'このコマの枠の線種' && labels.first.join() === ',作品の既定に従う',
      '欄の名前で効く範囲が分かる・コマの欄の先頭は「作品の既定に従う」', JSON.stringify(labels));
    await page.evaluate(() => setLang('en'));
    await page.waitForFunction(() => document.querySelector('label[for="g-framestyle"]').textContent.trim() !== '作品全体の枠の線種（既定）');
    const en = await page.evaluate(() => ({ work: document.querySelector('label[for="g-framestyle"]').textContent.trim(),
      panel: document.querySelector('label[for="panel-frame"]').textContent.trim(), note: document.getElementById('g-framestyle-note').textContent }));
    check(en.work === 'Frame line style for the whole work (default)' && en.panel === 'Frame line style of this panel' && en.note.startsWith('1 panel(s) have their own frame line style'),
      '英語：欄の名前と個別指定の数', JSON.stringify(en));
    await page.evaluate(() => setLang('ja'));

    // コマの欄で「作品の既定に従う」に戻すと、指定が外れて数の表示も消える
    await clickPanel(1);
    await page.selectOption('#panel-frame', '');
    await page.waitForFunction(() => state.panels[1].frameStyle == null);
    const n2 = await note();
    check(!n2.shown, '「作品の既定に従う」に戻すと指定が外れ、数の表示も消える', JSON.stringify(n2));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(`証跡: ${EVID}`);
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
