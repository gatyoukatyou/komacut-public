/** 演出意図（docs/intent/design.md §7）の試験。PRA4：注記つきの書き出し（export の what:'notes'・'notesmd'）。
 * A. 作品の書き出し（png・pdf・zip・plan・mask・svg・html）は、演出意図を入れても1バイトも変わらない
 * B. 注記つきの画像（notes）：Pillow で開いて確かめる（アプリの描き方で確かめない）。
 *    左の W×H は png の書き出しと同じ画素・右の余白に番号の図と注記・演出意図の無いコマは書かない・入りきらなければ下へ伸ばす・1ページずつ
 * C. 注記の Markdown（notesmd）：ページ順・コマ順、番号・ト書き・台詞・演出意図、空の項目は出さない、改行、範囲、英語
 * D. 画面：書き出しの窓のボタン2つ（保存されるファイル名）と説明、7言語
 * E. CLI：notesmd を .md に書き出す・拡張子が違えば断る
 * F. 注記つきの PDF（notespdf。公開前の直し④）：各ページは notes の画像と同じ画素・範囲・名前。
 *    多すぎるときは、この判型で1回に入るページ数と範囲の分け方の例を出す（注記で伸びたページがあると減る）。普通の pdf も同じ案内。画面のボタンは上の範囲に従う
 * G. 作品の文字（題・コマの名前・ト書き・台詞・話し手・演出意図）は、Markdown の中でも文字のまま（HTML のタグ・リンク・画像・強調・見出し・箇条として読まれない）
 * KOMA_INTENT_EVIDENCE=<フォルダ> を渡すと、証跡（pra4-*.png・pra4-notes.md）を書き出す（docs/intent/evidence/ 用）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/panel-intent-export.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const outDir = process.env.KOMA_INTENT_EVIDENCE || '';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pra4-'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = JSON.stringify;
const LANGS = ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt'];   // setLang の符号（辞書の名前は zhTW・zhCN）
const NOTE200 = '港に朝の光が差しこむ。手前に係留ロープ、奥に漁船を三隻並べて、空を広く取る。人物はまだ出さず、静かな始まりにする。'.repeat(4).slice(0, 200);   // 200 文字
const EN_NOTE = 'Backlit from the left window, long shadows across the floor. Keep the background quiet so the face reads first, then let the hands carry the beat.';   // 約 150 文字（4コマで入りきらない）
// 画像を Python（Pillow）で調べる。結果は JSON
const py = (script, ...args) => JSON.parse(execFileSync('python3', ['-I', '-c', script, ...args], { encoding: 'utf8' }));
const save = (name, dataUrl) => { const f = path.join(TMP, name); fs.writeFileSync(f, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')); return f; };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP', acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => KOMA_READY);

  // 3ページ（どれも4コマ）。ト書きと台詞を入れる。演出意図はまだ入れない
  const W = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    while (state.pages.length > 1) await KomaAPI.call('pages', { action: 'delete', index: state.pages.length });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    await KomaAPI.call('pages', { action: 'add' });
    await KomaAPI.call('pages', { action: 'add' });
    for (let n = 1; n <= 3; n++) {
      await KomaAPI.call('pages', { action: 'goto', index: n });
      for (const [i, p] of state.panels.entries()) {
        await KomaAPI.call('setPanel', { panelId: p.id, prompt: `${n}-${i + 1} のト書き`, intent: null });
        await KomaAPI.call('balloon', { action: 'add', panelId: p.id, type: 'bubble', text: `${n}-${i + 1} の台詞` });
      }
    }
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    await KomaAPI.call('balloon', { action: 'set', balloonId: state.objects.find(o => o.panel === 0).id, text: '一行目\n二行目' });
    await KomaAPI.call('setPanel', { panelId: state.panels[1].id, name: '港の朝' });   // 呼び名は「コマ割りのみ」の PNG に出るので、演出意図より前に付ける
    return { W: PW(), H: PH(), pages: state.pages.length, panels: state.pages.map(pg => pg.panels.length) };
  });
  check(W.pages === 3 && W.panels.every(n => n === 4), '作品の用意（3ページ・4コマずつ）', J(W));

  const WORKS = [['png', { pages: [1] }], ['png', { pages: [2] }], ['pdf', {}], ['zip', {}], ['plan', {}], ['mask', {}], ['svg', {}], ['html', {}]];
  const exportAll = () => page.evaluate(async list => {
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const out = [];
    for (const [what, a] of list) { const r = await KomaAPI.call('export', { what, inline: true, ...a }); out.push(r.ok ? r.dataUrl : 'ERR ' + JSON.stringify(r.error)); }
    return out;
  }, WORKS);
  const before = await exportAll();

  // 演出意図を入れる。1ページ目：コマ1（全部の項目・改行のある注記）・コマ2（呼び名と 200 文字の注記）・コマ3（無し）・コマ4（登場人物だけ）
  // 2ページ目：4コマとも英語の長い注記（下へ伸ばす）。3ページ目：無し
  await page.evaluate(async ([NOTE200, EN_NOTE]) => {
    const set = async (n, i, a) => { await KomaAPI.call('pages', { action: 'goto', index: n }); const r = await KomaAPI.call('setPanel', { panelId: state.panels[i].id, ...a }); if (!r.ok) throw new Error(JSON.stringify(r)); };
    await set(1, 0, { intent: { kind: 'talk', size: 'face', angle: 'high', who: ['ミナト', 'ハル'], note: '逆光で\n影を強く' } });
    await set(1, 1, { intent: { kind: 'establish', size: 'wide', note: NOTE200 } });
    await set(1, 3, { intent: { who: ['ハル'] } });
    for (let i = 0; i < 4; i++) await set(2, i, { intent: { kind: 'feel', angle: 'low', who: ['Minato'], note: EN_NOTE } });
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
  }, [NOTE200, EN_NOTE]);

  console.log('--- A. 作品の書き出しは、演出意図を入れても変わらない ---');
  {
    const after = await exportAll();
    WORKS.forEach(([what, a], k) => check(!before[k].startsWith('ERR') && before[k] === after[k], `${what}${a.pages ? ' ' + J(a.pages) : ''}：演出意図の有無で同じ（${before[k].length} 文字）`, before[k].slice(0, 80) + ' / ' + after[k].slice(0, 80)));
    const pj = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'planjson', inline: true })).dataUrl);
    const plan = JSON.parse(Buffer.from(pj.slice(pj.indexOf(',') + 1), 'base64').toString('utf8'));
    check(plan.panels && plan.panels[0].intent && plan.panels[0].intent.kind === 'talk', '構成の JSON（planjson）には intent が入る（機械が読む用）', J(plan.panels && plan.panels[0]));
  }

  console.log('--- B. 注記つきの画像（notes） ---');
  const notes = await page.evaluate(async () => {
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const r = {};
    for (const [k, a] of [['p1', {}], ['p2', { pages: [2] }], ['p3', { pages: '3' }], ['png1', { what: 'png' }], ['png2', { what: 'png', pages: [2] }], ['png3', { what: 'png', pages: [3] }]])
      r[k] = await KomaAPI.call('export', { what: 'notes', inline: true, ...a });
    r.multi = await KomaAPI.call('export', { what: 'notes', pages: '1-2' });
    r.moving = await KomaAPI.call('export', { what: 'notes', moving: true });
    r.cur = state.cur;
    return r;
  });
  check(notes.p1.ok && notes.p1.name === 'komacut-notes-p1.png' && notes.p1.mime === 'image/png' && notes.p1.count === 1, '既定は今のページ・PNG・名前に notes', J({ ...notes.p1, dataUrl: undefined }));
  check(notes.p2.ok && notes.p2.name === 'komacut-notes-p2.png' && notes.p3.ok && notes.p3.name === 'komacut-notes-p3.png' && notes.cur === 0, 'pages で1ページを選べる（今のページは動かない）', J([notes.p2.name, notes.p3.name, notes.cur]));
  check(notes.multi.ok === false && notes.multi.error.code === 'BAD_PAGES', '2ページ以上は断る（png と同じ）', J(notes.multi));
  check(notes.moving.ok === false && notes.moving.error.code === 'BAD_MOVING', 'moving は受け付けない', J(notes.moving));
  const f = Object.fromEntries(['p1', 'p2', 'p3', 'png1', 'png2', 'png3'].map(k => [k, save(`${k}.png`, notes[k].dataUrl)]));
  const PIL = `
import json, sys
from PIL import Image, ImageChops
W, H = int(sys.argv[1]), int(sys.argv[2])
def dark(im, box):
    return sum(im.crop(box).convert('L').histogram()[:128])
out = {}
maps = []
for k, n, p in zip(['p1', 'p2', 'p3'], sys.argv[3:6], sys.argv[6:9]):
    a, b = Image.open(n).convert('RGB'), Image.open(p).convert('RGB')
    M = W // 2
    pad = round(M / 18)
    top = int(2 * pad + H * min((M - 2 * pad) / W, .3))
    out[k] = {
        'size': a.size, 'png': b.size,
        'same': ImageChops.difference(a.crop((0, 0, W, H)), b).getbbox() is None,
        'below': a.size[1] > H and ImageChops.difference(a.crop((0, H, W, a.size[1])), Image.new('RGB', (W, a.size[1] - H), 'white')).getbbox() is None,
        'map': dark(a, (W, 0, a.size[0], top)),
        'list': dark(a, (W, top, a.size[0], a.size[1])),
        'edge': dark(a, (a.size[0] - pad // 2, 0, a.size[0], a.size[1])),
    }
    maps.append(a.crop((W, 0, a.size[0], top)))
out['mapSame'] = all(ImageChops.difference(maps[0], m).getbbox() is None for m in maps[1:])
print(json.dumps(out))`;
  const im = py(PIL, W.W, W.H, f.p1, f.p2, f.p3, f.png1, f.png2, f.png3);
  const M = Math.floor(W.W / 2);
  check(['p1', 'p2', 'p3'].every(k => im[k].size[0] === W.W + M && im[k].png[0] === W.W && im[k].png[1] === W.H), `幅はページの幅＋余白（${W.W}＋${M}）`, J(im));
  check(['p1', 'p2', 'p3'].every(k => im[k].same), '左の W×H は png の書き出しと同じ画素（Pillow で比べる）', J(['p1', 'p2', 'p3'].map(k => im[k].same)));
  check(im.p1.size[1] === W.H && im.p3.size[1] === W.H, '注記が入りきるページは、高さを変えない', J([im.p1.size, im.p3.size]));
  check(im.p2.size[1] > W.H && im.p2.below, '入りきらないページは下へ伸ばす（伸ばしたところの左は白）', J(im.p2));
  check(['p1', 'p2', 'p3'].every(k => im[k].map > 200), '右上に番号の図（コマの形と番号）', J(['p1', 'p2', 'p3'].map(k => im[k].map)));
  // 3ページとも同じコマ割り。演出意図のコマが 3つ・4つ・0 でも図が同じ＝図は全部のコマの番号を出す（打ち合わせで「3コマ目」と指せる）
  check(im.mapSame, '番号の図は、演出意図の有無にかかわらず全部のコマの番号を出す（3ページの図が同じ画素）', J(im.mapSame));
  check(im.p1.list > 500 && im.p2.list > im.p1.list && im.p3.list === 0, '注記は演出意図のあるコマだけ（3ページ目は何も書かない）', J(['p1', 'p2', 'p3'].map(k => im[k].list)));
  check(['p1', 'p2', 'p3'].every(k => im[k].edge === 0), '注記は右の端からはみ出さない（折り返す）', J(['p1', 'p2', 'p3'].map(k => im[k].edge)));
  if (outDir) { fs.copyFileSync(f.p1, path.join(outDir, 'pra4-1-notes-p1.png')); fs.copyFileSync(f.p2, path.join(outDir, 'pra4-2-notes-p2.png')); }

  console.log('--- C. 注記の Markdown（notesmd） ---');
  const md = await page.evaluate(async () => {
    const dec = r => r.ok ? new TextDecoder().decode(Uint8Array.from(atob(r.dataUrl.slice(r.dataUrl.indexOf(',') + 1)), c => c.charCodeAt(0))) : JSON.stringify(r.error);
    const all = await KomaAPI.call('export', { what: 'notesmd', inline: true });
    const p2 = await KomaAPI.call('export', { what: 'notesmd', inline: true, pages: [2] });
    setLang('en');
    const en = await KomaAPI.call('export', { what: 'notesmd', inline: true, pages: [1] });
    setLang('ja');
    return { all: dec(all), p2: dec(p2), en: dec(en), mime: all.mime, name: all.name, cur: state.cur };
  });
  const L = md.all.split('\n');
  const heads = L.filter(l => /^#/.test(l));
  check(md.mime === 'text/markdown' && /^komacut-notes-.*\.md$/.test(md.name), 'Markdown（text/markdown・.md）', J([md.mime, md.name]));
  check(J(heads) === J(['# Komacut', ...[1, 2, 3].flatMap(n => [`## ページ ${n}`, '### コマ 1', '### コマ 2 — 港の朝', '### コマ 3', '### コマ 4'].map(h => n === 1 || !h.includes('港') ? h : '### コマ 2'))]),
    'ページ順・コマ順の見出し（呼び名のあるコマは「コマ 2 — 港の朝」）', J(heads));
  const sec = (n, i) => { const s = L.indexOf(`## ページ ${n}`); const a = L.findIndex((l, k) => k > s && l.startsWith(`### コマ ${i}`)); const b = L.findIndex((l, k) => k > a && l.startsWith('#')); return L.slice(a + 1, b < 0 ? L.length : b).filter(Boolean); };
  check(J(sec(1, 1)) === J(['- ト書き：1-1 のト書き', '- 台詞：一行目  ', '  二行目', '- 種別：会話', '- ショットの大きさ：顔', '- アングル：見下ろす', '- 登場人物：ミナト、ハル', '- 注記：逆光で  ', '  影を強く']),
    'コマ1：ト書き・台詞・演出意図の5項目（改行は Markdown の改行）', J(sec(1, 1)));
  check(J(sec(1, 2)) === J(['- ト書き：1-2 のト書き', '- 台詞：1-2 の台詞', '- 種別：状況', '- ショットの大きさ：引き', '- 注記：' + NOTE200]), 'コマ2：空の項目（アングル・登場人物）は出さない・200 文字の注記は切らない', J(sec(1, 2)));
  check(J(sec(1, 3)) === J(['- ト書き：1-3 のト書き', '- 台詞：1-3 の台詞']) && J(sec(3, 1)) === J(['- ト書き：3-1 のト書き', '- 台詞：3-1 の台詞']), '演出意図の無いコマは、ト書きと台詞だけ', J([sec(1, 3), sec(3, 1)]));
  check(J(sec(1, 4)).includes('登場人物：ハル') && !J(sec(1, 4)).includes('種別'), 'コマ4：登場人物だけ', J(sec(1, 4)));
  check(md.p2.split('\n').filter(l => l.startsWith('## ')).join() === '## ページ 2' && md.p2.includes('- 注記：' + EN_NOTE), 'pages で範囲を選べる', md.p2.slice(0, 200));
  check(md.en.includes('## Page 1') && md.en.includes('### Panel 2 — 港の朝') && md.en.includes('- Type: Dialogue') && md.en.includes('- Shot size: Face') && md.en.includes('- Characters: ミナト, ハル') && md.en.includes('- Stage direction: 1-1 のト書き'),
    '画面の言語（英語）で書く', md.en.slice(0, 400));
  check(md.cur === 0, '書き出しても今のページは動かない', md.cur);
  if (outDir) fs.writeFileSync(path.join(outDir, 'pra4-notes.md'), md.all);

  console.log('--- D. 画面（書き出しの窓） ---');
  {
    await page.evaluate(() => openExportModal());
    const vis = await page.evaluate(() => ['ex-notes', 'ex-notesmd'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.height > 0; }));
    check(vis.every(Boolean), 'ボタン2つが見える', J(vis));
    for (const [id, re] of [['ex-notes', /^komacut-notes-p1\.png$/], ['ex-notesmd', /^komacut-notes-.*\.md$/]]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#' + id)]);
      check(re.test(dl.suggestedFilename()), `${id}：保存される（${dl.suggestedFilename()}）`);
    }
    const toast = await page.waitForFunction(() => document.getElementById('msg').textContent.includes('注記をMarkdownで保存しました'), null, { timeout: 5000 }).then(() => 'ok', () => page.evaluate(() => document.getElementById('msg').textContent));
    check(toast === 'ok', '保存したお知らせ', toast);
    if (outDir) {
      await page.evaluate(() => { document.getElementById('toast').hidden = true; document.getElementById('ex-notes').scrollIntoView({ block: 'center' }); });
      await page.screenshot({ path: path.join(outDir, 'pra4-3-export-1440x900.png') });
    }
    const tr = await page.evaluate(L => L.map(l => { setLang(l); const n = document.getElementById('ex-notes'); return [l, n.textContent, document.getElementById('ex-notesmd').textContent, n.closest('.bgrid').nextElementSibling.textContent.trim()]; }), LANGS);
    await page.evaluate(() => setLang('ja'));
    const rows = await page.evaluate(() => I18N_ROWS.filter(r => /注記つきPNG|注記をMarkdown|作画の打ち合わせ/.test(r)).map(r => r.split('|')));
    check(rows.length === 5, '新しい文言は見出しを1回だけ書く形（5行）', rows.length);
    check(tr.every(([l, a, b, c], k) => a === rows.find(r => r[0] === 'このページを注記つきPNGで保存')[k + 1] && b === rows.find(r => r[0] === '全ページの注記をMarkdownで保存')[k + 1] && c === rows.find(r => r[0].startsWith('コマの番号と演出意図'))[k + 1]),
      '7言語でボタンと説明が訳される', J(tr.map(x => x.slice(0, 2))));
    await page.evaluate(() => closeExportModal());
  }

  console.log('--- E. CLI ---');
  {
    const CLI = path.join(root, 'tools', 'src', 'cli.mjs');
    const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-session.json') };
    const cli = (...a) => { try { return JSON.parse(execFileSync('node', [CLI, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)[0]); } catch (e) { const m = String(e.stdout || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : { raw: String(e.stdout || '') }; } };
    const mdOut = path.join(TMP, 'notes.md');
    const r1 = cli('export', '--what', 'notesmd', '--out', mdOut);
    check(r1.ok && fs.existsSync(mdOut) && /^# .+\n\n## /.test(fs.readFileSync(mdOut, 'utf8')), 'koma export --what notesmd --out *.md', J(r1));
    const r2 = cli('export', '--what', 'notes', '--out', path.join(TMP, 'notes.md'));
    check(r2.ok === false && r2.error.code === 'BAD_OUT_EXT', 'notes を .md に書こうとすると断る（BAD_OUT_EXT）', J(r2));
    const r3 = cli('export', '--what', 'notes', '--out', path.join(TMP, 'notes.png'));
    check(r3.ok && fs.readFileSync(path.join(TMP, 'notes.png')).subarray(1, 4).toString() === 'PNG', 'koma export --what notes --out *.png', J(r3));
  }

  console.log('--- F. 注記つきの PDF（notespdf） ---');
  {
    const r = await page.evaluate(async () => {
      await KomaAPI.call('pages', { action: 'goto', index: 1 });
      const o = { all: await KomaAPI.call('export', { what: 'notespdf', inline: true }), part: await KomaAPI.call('export', { what: 'notespdf', pages: '2-3' }),
        nomble: await KomaAPI.call('export', { what: 'notespdf', nomble: true }), cur: state.cur, png: [] };
      for (const n of [1, 2, 3]) o.png.push((await KomaAPI.call('export', { what: 'notes', inline: true, pages: [n] })).dataUrl);
      return o;
    });
    check(r.all.ok && r.all.name === 'komacut-notes.pdf' && r.all.mime === 'application/pdf' && r.all.count === 3 && r.cur === 0, '既定は全部・PDF・名前に notes（今のページは動かない）', J({ ...r.all, dataUrl: undefined }));
    check(r.part.ok && r.part.name === 'komacut-notes-p2-3.pdf' && r.part.count === 2, 'pages で範囲を選べる', J(r.part));
    check(r.nomble.ok === false && r.nomble.error.code === 'BAD_PAGES', 'ノンブルは受け付けない（pdf だけ）', J(r.nomble));
    const pdf = save('notes.pdf', r.all.dataUrl), pngs = r.png.map((u, k) => save(`n${k + 1}.png`, u));
    const cmp = py(`
import json, re, sys, zlib
from PIL import Image
b = open(sys.argv[1], 'rb').read()
out = []
for m, f in zip(re.finditer(rb'/Width (\\d+) /Height (\\d+) [^>]*/Length (\\d+) >>\\nstream\\n', b), sys.argv[2:]):
    w, h, n = map(int, m.groups())
    im = Image.open(f).convert('RGB')
    out.append([w, h, list(im.size), zlib.decompress(b[m.end():m.end() + n]) == im.tobytes()])
print(json.dumps(out))`, pdf, ...pngs);
    check(cmp.length === 3 && cmp.every(([w, h, s, same]) => w === s[0] && h === s[1] && same), '各ページは notes の画像と同じ大きさ・同じ画素（下へ伸びたページも）', J(cmp));
    check(cmp[1][1] > W.H && cmp[0][1] === W.H, '注記の長いページは下へ伸びたまま入る', J(cmp.map(c => c.slice(0, 2))));

    // 多すぎるとき。縦 9:16 の注記つきは (1080＋540)×1920 で、総画素 4,000 万の上限に 12 ページ（普通の pdf は 1080×1920 で 19 ページ）
    const lim = await page.evaluate(async NOTE200 => {
      await KomaAPI.call('pages', { action: 'goto', index: 3 });
      while (state.pages.length < 20) await KomaAPI.call('pages', { action: 'duplicate' });   // 演出意図の無いページを足して 20 ページ
      const ex = a => KomaAPI.call('export', a);
      const o = { pages: state.pages.length, label: PAGES[state.page].label,
        notes20: await ex({ what: 'notespdf' }), pdf20: await ex({ what: 'pdf' }), notes12: await ex({ what: 'notespdf', pages: '1,3-13' }), notes12b: await ex({ what: 'notespdf', pages: '9-20' }) };
      // 4コマとも 200 文字の注記のページを 12 ページにすると、上の 12 ページに入らない
      await KomaAPI.call('pages', { action: 'goto', index: 2 });
      for (const p of state.panels) await KomaAPI.call('setPanel', { panelId: p.id, intent: { ...p.intent, note: NOTE200 } });
      for (let k = 0; k < 11; k++) await KomaAPI.call('pages', { action: 'duplicate' });
      const long = state.pages.map((pg, i) => pg.panels[0].intent && pg.panels[0].intent.note === NOTE200 ? i + 1 : 0).filter(Boolean);
      o.long = long; o.longR = await ex({ what: 'notespdf', pages: long }); o.longPng = (await ex({ what: 'notes', pages: [long[0]], inline: true })).dataUrl;
      setLang('en'); o.en = await ex({ what: 'notespdf' }); setLang('ja');
      return o;
    }, NOTE200);
    check(lim.pages === 20 && lim.label === '縦 9:16', '20ページ・縦 9:16 を用意', J([lim.pages, lim.label]));
    check(!lim.notes20.ok && lim.notes20.error.code === 'PDF_LIMIT' && lim.notes20.error.message === 'この判型（縦 9:16）は1回に12ページまでです。範囲を分けてください（例：1-12 / 13-20）' && /pages/.test(lim.notes20.error.hint),
      '注記つきは 12 ページまで。入るページ数と分け方の例を出す', J(lim.notes20.error));
    check(!lim.pdf20.ok && lim.pdf20.error.message === 'この判型（縦 9:16）は1回に19ページまでです。範囲を分けてください（例：1-19 / 20）', '普通の pdf も同じ形の案内（19 ページまで）', J(lim.pdf20.error));
    check(lim.notes12.ok && lim.notes12.count === 12 && lim.notes12.name === 'komacut-notes-12p.pdf' && lim.notes12b.ok && lim.notes12b.name === 'komacut-notes-p9-20.pdf', '12 ページなら書き出せる（飛び飛びの範囲も）', J([lim.notes12, lim.notes12b]));
    const H2 = Buffer.from(lim.longPng.slice(lim.longPng.indexOf(',') + 1), 'base64').readUInt32BE(20), fit = Math.floor(40000000 / ((W.W + Math.round(W.W / 2)) * H2)), L2 = lim.long;
    check(lim.long.length === 12 && !lim.longR.ok && lim.longR.error.message === `この判型（縦 9:16）は1回に${fit}ページまでです。範囲を分けてください（例：${L2[0]}-${L2[fit - 1]} / ${L2[fit]}-${L2[11]}）`,
      `注記で下へ伸びたページ（高さ ${H2}）ばかりだと、入るページ数が減る（${fit} ページ）`, J([lim.long, lim.longR]));
    check(!lim.en.ok && lim.en.error.message === 'Portrait 9:16: up to 12 pages at a time. Split the range (e.g. 1-12 / 13-24 …).', '画面の言語（英語）で案内する', J(lim.en.error));

    // 画面：ボタンは上の「範囲」に従う
    await page.evaluate(() => openExportModal());
    const vis = await page.evaluate(() => { const r = document.getElementById('ex-notespdf').getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    check(vis, 'ボタンが見える', vis);
    await page.evaluate(() => { document.getElementById('ex-scope').value = 'range'; document.getElementById('ex-range').value = '1-2'; syncExportScope(); });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ex-notespdf')]);
    check(dl.suggestedFilename() === 'komacut-notes-p1-2.pdf', `範囲指定のときはその範囲（${dl.suggestedFilename()}）`);
    await page.evaluate(() => { document.getElementById('ex-scope').value = 'all'; syncExportScope(); });
    await page.click('#ex-notespdf');
    const shown = await page.waitForFunction(() => document.getElementById('msg').textContent.includes('1回に12ページまで'), null, { timeout: 5000 }).then(() => 'ok', () => page.evaluate(() => document.getElementById('msg').textContent));
    check(shown === 'ok', '全ページで多すぎるときは、画面にも案内を出す', shown);
    const tr = await page.evaluate(L => L.map(l => { setLang(l); return document.getElementById('ex-notespdf').textContent; }), LANGS);
    await page.evaluate(() => { setLang('ja'); closeExportModal(); });
    const row = await page.evaluate(() => I18N_ROWS.find(r => r.startsWith('注記つきPDFで保存')).split('|'));
    check(J(tr) === J(row.slice(1)), '7言語でボタンが訳される', J(tr));
  }

  console.log('--- G. 作品の文字は Markdown の中でも文字のまま ---');
  {
    // 無害なタグ風の文で確かめる（Markdown を HTML にする閲覧ソフトで、タグ・リンク・画像・強調・見出し・箇条・引用として読まれない）
    const r = await page.evaluate(async () => {
      await KomaAPI.call('pages', { action: 'add' });
      const n = state.pages.length;
      await KomaAPI.call('pages', { action: 'goto', index: n });
      const pid = state.panels[0].id;
      await KomaAPI.call('setPanel', { panelId: pid, name: '<u>港</u>', prompt: '1. 番号\n- 箇条\n> 引用', intent: { kind: 'talk', note: '<script>alert(1)</script> **強調**' } });
      await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', speaker: '<i>ハル</i>',
        text: '<img src=x onerror=alert(1)> [リンク](https://example.com) ![画像](https://example.com/x.png) # 見出し _斜め_ ~~消し~~ `コード`' });
      const e = await KomaAPI.call('export', { what: 'notesmd', inline: true, pages: [n] });
      const md = e.ok ? new TextDecoder().decode(Uint8Array.from(atob(e.dataUrl.slice(e.dataUrl.indexOf(',') + 1)), c => c.charCodeAt(0))) : JSON.stringify(e.error);
      return { md, n, pwned: window.__pwned };
    });
    const sec = r.md.slice(r.md.indexOf('## ページ ' + r.n));
    const want = ['### コマ 1 — &lt;u&gt;港&lt;/u&gt;', '- ト書き：1\\. 番号  ', '  \\- 箇条  ', '  &gt; 引用',
      '- 台詞（&lt;i&gt;ハル&lt;/i&gt;）：&lt;img src=x onerror=alert(1)&gt; \\[リンク\\](https://example.com) !\\[画像\\](https://example.com/x.png) \\# 見出し \\_斜め\\_ \\~\\~消し\\~\\~ \\`コード\\`',
      '- 注記：&lt;script&gt;alert(1)&lt;/script&gt; \\*\\*強調\\*\\*'];
    const lines = sec.split('\n');
    check(want.every(w => lines.includes(w)), 'タグ風の文は文字参照、リンク・画像・強調・見出しの記号と行の頭の番号・箇条・引用は逃がして書く', J(lines));
    check(!sec.includes('<') && r.pwned === undefined, '作品の文字から、生の < が Markdown に出ない', sec.slice(0, 300));
  }

  check(!errs.length, 'ページのエラーが無い', J(errs));
  await ctx.close();
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
