/** 演出意図（docs/intent/design.md §7）の試験。PRA3：画面。
 * A. 文言：見出しを1回だけ書く形（I18N_ROWS）。どの行も | でちょうど8つ（日本語＋7言語）に分かれる・文言の中に区切りの文字が無い・
 *    ほかの辞書と見出しが重ならない・7つの辞書に入る・英語は core の表と同じ・中国語に仮名が無い・画面で使う文言がそろっている
 * B. ネームカード：空のコマのカードの高さが PRA3 の前（f7d15ea）と同じ。ボタンは選んだカードだけ
 * C. 欄：開く・畳む、選択肢を押して書く／もう一度押して消す（undo 1段ずつ）、ツールチップ、登場人物を足す・候補から選ぶ、注記、9人目は断る
 * D. 要約：値のあるカードは1行の要約。選んだカードだけ欄を出す
 * E. 「コマ」パレット：同じ値が見える・パレットから書いてもカードに出る（ネーム列を閉じていても）
 * F. 並べ替え：話（ト書き・台詞）と一緒に演出意図も動く
 * G. 7言語：選択肢・ツールチップ・欄の名前・入力前の薄い字
 * H. AI が使えない配布形態（静的ホスト）でも手で入れられる
 * I. スマホの画面：右のパレット列は出さない（コマの呼び名と同じ）。開いても壊れない
 * KOMA_INTENT_EVIDENCE=<フォルダ> を渡すと、画面写真を書き出す（docs/intent/evidence/ 用。pra3-*.png）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/panel-intent-ui.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const outDir = process.env.KOMA_INTENT_EVIDENCE || '';
const BASE = 'f7d15ea';   // PRA3 を作り始めた時点の feature/figure3d（カードの高さを比べる）
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = JSON.stringify;
const LANGS = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'];

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
async function open(file, viewport = { width: 1440, height: 900 }, extra = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'ja-JP', ...extra });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.goto(file.startsWith('http') ? file : pathToFileURL(file).href);
  await page.evaluate(() => KOMA_READY);
  return { ctx, page, errs };
}
// 白紙の作品（1ページ・4コマ）。ト書きと台詞を少し入れ、ネーム列を開く
const fresh = page => page.evaluate(async () => {
  await KomaAPI.call('project', { action: 'clear' });
  while (state.pages.length > 1) await KomaAPI.call('pages', { action: 'delete', index: state.pages.length });
  await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
  for (const [i, p] of state.panels.entries()) await KomaAPI.call('setPanel', { panelId: p.id, prompt: `コマ${i + 1}のト書き`, intent: null });
  await KomaAPI.call('project', { action: 'ui', names: true });
  undoStack.length = 0;
});
const heights = page => page.evaluate(() => [...document.querySelectorAll('#ai-cards .aicard')].map(c => Math.round(c.getBoundingClientRect().height)));
const selectCard = (page, i) => page.click(`#ai-cards .aicard[data-panel="${i}"] .ai-status`);
const intentOf = (page, i) => page.evaluate(i => state.panels[i].intent || null, i);
const shot = async (page, name) => { if (outDir) { await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.screenshot({ path: path.join(outDir, `pra3-${name}.png`) }); } };
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

try {
  const { ctx, page, errs } = await open(studio);

  console.log('--- A. 文言（見出しを1回だけ書く形） ---');
  {
    const html = fs.readFileSync(studio, 'utf8');
    const a = await page.evaluate(L => ({
      rows: I18N_ROWS,
      dict: I18N_ROWS.map(r => { const k = r.split('|')[0]; return [k, L.map(l => I18N[l][k])]; }),
      choices: Object.fromEntries(['kind', 'size', 'angle'].map(f => [f, INTENT_CHOICES[f].map(c => [c[1], c[2], c[3]])])),
      names: Object.values(INTENT_NAMES),
    }), LANGS);
    check(a.rows.length >= 38 && a.rows.every(r => r.split('|').length === 8), 'どの行も | でちょうど8つ（日本語＋7言語）に分かれる', J(a.rows.filter(r => r.split('|').length !== 8)));
    check(a.rows.every(r => (r.match(/\|/g) || []).length === 7 && !/[\n\r\t]/.test(r) && r.split('|').every(x => x && x === x.trim())),
      '文言の中に区切りの文字（| と改行）が無く、空や前後の空白も無い', J(a.rows.filter(r => !r.split('|').every(x => x && x === x.trim()))));
    const keys = a.rows.map(r => r.split('|')[0]);
    check(new Set(keys).size === keys.length, '見出し（日本語）が重ならない');
    const clash = keys.filter(k => html.includes(`'${k}':`) || html.includes(`"${k}":`) || html.includes(`'${k}' :`) || html.includes(`"${k}" :`));
    check(!clash.length, 'ほかの辞書と見出しが重ならない（既存の訳を上書きしない）', J(clash));
    check(a.dict.every(([k, vals], i) => vals.every((v, j) => v === a.rows[i].split('|')[j + 1])), '7つの辞書に行のとおり入る');
    check(a.rows.every(r => { const v = r.split('|'); return !/[぀-ヿ]/.test(v[2] + v[3]); }), '中国語（繁体・簡体）に仮名と「・」が無い', J(a.rows.map(r => r.split('|').slice(2, 4)).filter(v => /[぀-ヿ]/.test(v.join('')))));
    const en = Object.fromEntries(a.rows.map(r => [r.split('|')[0], r.split('|')[1]]));
    const allChoices = Object.values(a.choices).flat();
    check(allChoices.every(([ja, e]) => en[ja] === e), '選択肢の英語は core の表（INTENT_CHOICES）と同じ', J(allChoices.filter(([ja, e]) => en[ja] !== e)));
    const need = [...allChoices.flatMap(([ja, , term]) => term ? [ja, term] : [ja]), ...a.names, '演出意図', '登場人物', '注記', '名前を足す', 'どう見せるかのメモ（絵を作る AI には渡しません）'];
    check(need.every(k => k in en), '画面で使う文言（選択肢17・専門用語13・欄の名前・入力前の薄い字）がそろっている', J(need.filter(k => !(k in en))));
  }

  console.log('--- B. 空のコマのカードの高さ ---');
  await fresh(page);
  await selectCard(page, 1);
  await settle(page);
  const hNow = await heights(page);
  const b = await page.evaluate(() => ({
    hidden: [...document.querySelectorAll('#ai-cards .ai-int')].every(e => e.hidden && e.getClientRects().length === 0),
    fold: [...document.querySelectorAll('#ai-cards .aicard')].map(c => getComputedStyle(c.querySelector('.ai-ifold')).display !== 'none'),
    foldH: Math.round(document.querySelector('#ai-cards .aicard.on .ai-ifold').getBoundingClientRect().height),
    rowH: Math.round(document.querySelector('#ai-cards .aicard.on .ai-num').getBoundingClientRect().height),
  }));
  check(b.hidden, '空のコマは、要約も欄も出さない（場所を取らない）');
  check(J(b.fold) === J([false, true, false, false]) && b.foldH <= b.rowH, '「演出意図」のボタンは選んだカードだけ。見出しの行より高くならない', J(b));
  let base = null;
  try { base = execFileSync('git', ['-C', root, 'show', `${BASE}:studio.html`], { maxBuffer: 1 << 26 }); } catch { /* 取り出せなければ比べない */ }
  if (base) {
    const f = path.join(os.tmpdir(), `komacut-pra3-base-${process.pid}.html`);
    fs.writeFileSync(f, base);
    const o = await open(f);
    await fresh(o.page); await selectCard(o.page, 1); await settle(o.page);
    const hBase = await heights(o.page);
    check(J(hNow) === J(hBase), `空のコマのカードの高さが PRA3 の前（${BASE}）と同じ（選んだカードも）`, J({ hNow, hBase }));
    await o.ctx.close(); fs.rmSync(f, { force: true });
  } else console.log(`SKIP ${BASE} の studio.html を取り出せないので、高さは比べない`);

  console.log('--- C. 欄 ---');
  await selectCard(page, 0);
  await page.click('#ai-cards .aicard.on .ai-ifold');
  let c = await page.evaluate(() => {
    const box = document.querySelector('#ai-cards .aicard.on .ai-int');
    return { open: box.classList.contains('open') && !box.hidden, rows: box.querySelectorAll('.if-row').length, note: !!box.querySelector('textarea[data-if=note]'),
      exp: document.querySelector('#ai-cards .aicard.on .ai-ifold').getAttribute('aria-expanded'),
      chips: ['kind', 'size', 'angle'].map(f => box.querySelectorAll(`button[data-if=${f}]`).length),
      ph: box.querySelector('textarea[data-if=note]').placeholder, others: [...document.querySelectorAll('#ai-cards .aicard:not(.on) .ai-int')].every(e => e.hidden) };
  });
  check(c.open && c.exp === 'true' && c.rows === 4 && c.note && J(c.chips) === J([5, 8, 4]), '「演出意図」で選んだカードの欄が開く（種別5・大きさ8・アングル4・登場人物・注記）', J(c));
  check(c.ph === 'どう見せるかのメモ（絵を作る AI には渡しません）', '注記の入力前の薄い字に、絵を作る AI には渡さないことを書く', c.ph);
  check(c.others, 'ほかのカードは開かない（空なら何も出さない）');
  const tips = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#ai-cards .aicard.on .ai-int button[data-if]')].map(b => [b.dataset.v, b.title])));
  check(tips.establish === '状況提示' && tips.face === 'クローズアップ' && tips.low === 'アオリ・ローアングル' && tips.talk === '', 'ツールチップに専門用語（無い選択肢は出さない）', J(tips));
  const chip = (v, sel = '#ai-cards .aicard.on .ai-int') => page.click(`${sel} button[data-v="${v}"]`);
  await chip('talk');
  check(J(await intentOf(page, 0)) === J({ kind: 'talk' }) && await page.evaluate(() => undoStack.length) === 1, '選択肢を押すと書く（undo 1段）');
  await chip('talk');
  check(await intentOf(page, 0) === null && await page.evaluate(() => undoStack.length) === 2, 'もう一度押すと消す（全部空なら intent を持たない）');
  await chip('talk'); await chip('face'); await chip('low'); await chip('high');
  check(J(await intentOf(page, 0)) === J({ kind: 'talk', size: 'face', angle: 'high' }), '別の選択肢を押すと置き換える', J(await intentOf(page, 0)));
  check(await page.evaluate(() => [...document.querySelectorAll('#ai-cards .aicard.on .ai-int .chip.on')].map(b => b.dataset.v).join()) === 'talk,face,high', '選んだ選択肢が押された見た目になる');
  const who = '#ai-cards .aicard.on .ai-int input[data-if=who]';
  await page.fill(who, ' ミナト '); await page.press(who, 'Enter');
  await page.waitForFunction(() => state.panels[0].intent?.who?.length === 1);
  check(await page.evaluate(() => document.activeElement?.dataset.if === 'who'), '名前を足しても、続けて打てる（入力欄から出ない）');
  await page.keyboard.type('ハル'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => state.panels[0].intent?.who?.length === 2);
  check(J((await intentOf(page, 0)).who) === J(['ミナト', 'ハル']), '登場人物を Enter で足す（前後の空白は除く）', J(await intentOf(page, 0)));
  await page.fill(who, 'ハル'); await page.press(who, 'Enter'); await settle(page);
  check(J((await intentOf(page, 0)).who) === J(['ミナト', 'ハル']), '同じ名前は足さない');
  await page.fill(who, '上司'); await page.click('#ai-cards .aicard.on .ai-int textarea[data-if=note]');
  await page.waitForFunction(() => state.panels[0].intent?.who?.length === 3);
  check(J((await intentOf(page, 0)).who) === J(['ミナト', 'ハル', '上司']), '名前を打って欄から出ても足す', J(await intentOf(page, 0)));
  await chip('上司');
  check(J((await intentOf(page, 0)).who) === J(['ミナト', 'ハル']), '名前のチップを押すと外す');
  const u0 = await page.evaluate(() => undoStack.length);
  await page.fill('#ai-cards .aicard.on .ai-int textarea[data-if=note]', '逆光\n手前に机'); await page.click('#ai-cards .aicard.on .ai-status');
  await page.waitForFunction(() => state.panels[0].intent?.note);
  check((await intentOf(page, 0)).note === '逆光\n手前に机' && await page.evaluate(() => undoStack.length) === u0 + 1, '注記は欄から出たときに書く（改行できる・undo 1段）');
  await page.evaluate(() => KomaAPI.call('undo', {}));
  check((await intentOf(page, 0)).note === undefined && J((await intentOf(page, 0)).who) === J(['ミナト', 'ハル']), 'undo で1つ前に戻る');
  await page.evaluate(() => KomaAPI.call('undo', { redo: true }));
  await page.evaluate(() => KomaAPI.call('setPanel', { panelId: state.panels[0].id, intent: { who: Array.from({ length: 8 }, (_, i) => `人${i + 1}`) } }));
  await selectCard(page, 0); await settle(page);   // undo で選択が外れるので選び直す
  await page.fill(who, '九人目'); await page.press(who, 'Enter');
  await page.waitForFunction(() => /8 人まで/.test(document.getElementById('toast').textContent));
  check((await intentOf(page, 0)).who.length === 8, '9人目は断って、理由を見せる（何も変えない）', await page.evaluate(() => document.getElementById('toast').textContent));
  await page.evaluate(() => KomaAPI.call('setPanel', { panelId: state.panels[0].id, intent: { who: ['ミナト', 'ハル'] } }));

  console.log('--- D. 要約 ---');
  await selectCard(page, 1);
  await settle(page);
  const d = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('#ai-cards .aicard')];
    return { sum: cs[0].querySelector('.ai-int').textContent, sumOpen: cs[0].querySelector('.ai-int').classList.contains('open'),
      open2: cs[1].querySelector('.ai-int').classList.contains('open'), names2: [...cs[1].querySelectorAll('button[data-if=who]')].map(b => b.dataset.v + (b.classList.contains('on') ? '*' : '')) };
  });
  check(d.sum === '会話・顔・見下ろす・ミナト、ハル・逆光 手前に机' || d.sum === '会話・顔・見下ろす・ミナト、ハル・逆光\n手前に机', '値のあるカードは1行の要約（例：会話・顔・見下ろす）', J(d.sum));
  check(!d.sumOpen && d.open2, '開いたまま別のカードを選ぶと、そのカードだけ欄を出す');
  check(J(d.names2) === J(['ミナト', 'ハル']), '名前の候補：作品のほかのコマで使った名前を出す', J(d.names2));
  await chip('ハル');
  check(J((await intentOf(page, 1)).who) === J(['ハル']), '候補を押すと、そのコマの登場人物になる');
  await shot(page, '1-card-1440x900');
  await page.click('#ai-cards .aicard.on .ai-ifold');
  await settle(page);
  const d2 = await page.evaluate(() => [...document.querySelectorAll('#ai-cards .ai-int')].map(e => e.hidden ? '' : e.classList.contains('open') ? 'open' : e.textContent));
  check(d2[0].startsWith('会話') && d2[1] === 'ハル' && !d2[2] && !d2[3], '畳むと欄を閉じ、値のあるカードは要約、空のカードは何も出さない', J(d2));
  await page.click('#ai-cards .aicard[data-panel="0"] .ai-int');
  await settle(page);
  check(await page.evaluate(() => state.sel?.i === 0 && document.querySelector('#ai-cards .aicard.on .ai-int').classList.contains('open')), '要約を押すと、そのカードを選んで欄を開く');
  for (const [w, h] of [[1160, 880], [768, 1024]]) {
    await page.setViewportSize({ width: w, height: h }); await settle(page);
    const ok = await page.evaluate(() => { const box = document.querySelector('#ai-cards .aicard.on .ai-int'), c = box.closest('.aicard').getBoundingClientRect();
      return [...box.querySelectorAll('button,input,textarea')].every(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= c.left - 1 && r.right <= c.right + 1; }); });
    check(ok, `${w}×${h}：欄の部品がカードの幅に収まる`);
    await shot(page, `2-card-${w}x${h}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  console.log('--- E. 「コマ」パレット ---');
  await page.evaluate(() => KomaAPI.call('project', { action: 'ui', names: false }));
  await page.evaluate(() => { aiSelectPanel(state.cur, 0); document.getElementById('panel-intent-row').open = true; });
  await settle(page);
  const e = await page.evaluate(() => ({ shown: getComputedStyle(document.getElementById('panel-intent-row')).display !== 'none', sum: document.getElementById('pi-sum').textContent,
    on: [...document.querySelectorAll('#pi-fields .chip.on')].map(b => b.dataset.v).join() }));
  check(e.shown && e.sum.startsWith('会話・顔・見下ろす') && e.on === 'talk,face,high,ミナト,ハル', 'ネーム列を閉じていても、パレットに同じ値が見える', J(e));
  await chip('dutch', '#pi-fields');
  check((await intentOf(page, 0)).angle === 'dutch', 'パレットから書ける');
  await shot(page, '3-palette-1440x900');
  await page.evaluate(() => { aiSelectPanel(state.cur, 2); });
  await settle(page);
  check(await page.evaluate(() => document.getElementById('pi-sum').textContent === '' && !document.querySelector('#pi-fields .chip.on')), '空のコマを選ぶと、パレットの欄も空になる');
  await page.evaluate(() => { aiSelectPanel(state.cur, 0); KomaAPI.call('project', { action: 'ui', names: true }); });
  await settle(page);
  check(await page.evaluate(() => document.querySelector('#ai-cards .aicard[data-panel="0"] .ai-int.open .chip.on[data-v=dutch]') !== null), 'パレットで書いた値がカードにも出る');

  console.log('--- F. 並べ替え ---');
  const before = await page.evaluate(() => state.panels.map(p => [p.prompt, p.intent || null]));
  const mv = await page.evaluate(() => KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 3 }));
  await settle(page);
  const after = await page.evaluate(() => ({ data: state.panels.map(p => [p.prompt, p.intent || null]), sums: [...document.querySelectorAll('#ai-cards .ai-int')].map(e => e.hidden ? '' : e.classList.contains('open') ? 'open' : e.textContent) }));
  check(mv.ok && J(after.data[2]) === J(before[0]) && J(after.data[0]) === J(before[1]), '話を並べ替えると、演出意図もト書きと一緒に動く', J({ mv, after }));
  check(after.sums[2].startsWith('会話') || after.sums[2] === 'open', '動かした先のカードに要約が出る', J(after.sums));

  console.log('--- G. 7言語 ---');
  await page.evaluate(() => KomaAPI.call('pages', { action: 'moveContent', from: 3, to: 1 }));
  await selectCard(page, 0);
  await page.evaluate(() => { intentOpen = true; syncAINamelist(); document.getElementById('panel-intent-row').open = true; });
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) {
    await page.evaluate(l => setLang(l), lang);
    await settle(page);
    const g = await page.evaluate(() => {
      const box = document.querySelector('#ai-cards .aicard.on .ai-int');
      return { labels: [...box.querySelectorAll('.chip[data-if=kind],.chip[data-if=size],.chip[data-if=angle]')].map(b => b.textContent),
        tips: [...box.querySelectorAll('.chip[title]')].map(b => b.title), heads: [...box.querySelectorAll('.ai-lab')].map(x => x.textContent),
        ph: [...box.querySelectorAll('[placeholder]')].map(x => x.placeholder), fold: document.querySelector('#ai-cards .aicard.on .ai-ifold').textContent,
        sum: document.getElementById('pi-sum').textContent, pal: document.querySelector('#panel-intent-row summary').firstChild.textContent };
    });
    const all = [...g.labels, ...g.tips, ...g.heads, ...g.ph, g.fold, ...g.sum.split(/ · |・/).slice(0, 3), g.pal];   // 要約の名前と注記は利用者が書いた文なので見ない
    const re = lang.startsWith('zh') ? /[぀-ヿ]/ : /[぀-ヿ一-鿿]/;
    check(g.labels.length === 17 && g.tips.length === 13 && all.every(x => x && !re.test(x)), `${lang}: 選択肢・ツールチップ・欄の名前・入力前の薄い字・要約に日本語が残らない`, J(all.filter(x => !x || re.test(x))));
    if (lang === 'en') {
      check(g.labels[1] === 'Dialogue' && g.tips.includes('Close-up') && g.ph[1] === 'How to show it (not sent to the image AI)' && g.sum.startsWith('Dialogue · Face · '), 'en: 例（Dialogue・Close-up・注記の薄い字・要約の区切り）', J(g));
      await shot(page, '4-card-en-1440x900');
    }
  }
  await page.evaluate(() => setLang('ja'));
  check(!errs.length, 'ページエラーなし', errs.join(' / '));
  await ctx.close();

  console.log('--- H. AI が使えない配布形態 ---');
  {
    const html = fs.readFileSync(studio);
    const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const o = await open(`http://127.0.0.1:${srv.address().port}/studio.html`);
    await fresh(o.page); await selectCard(o.page, 0);
    await o.page.click('#ai-cards .aicard.on .ai-ifold');
    await o.page.click('#ai-cards .aicard.on .ai-int button[data-v="establish"]');
    const h = await o.page.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay'), kind: state.panels[0].intent?.kind }));
    check(h.noRelay && h.kind === 'establish', '静的ホスト（AI の機能が出ない形）でも、ネームカードから手で入れられる', J(h));
    check(!o.errs.length, 'ページエラーなし', o.errs.join(' / '));
    await o.ctx.close(); srv.close();
  }

  console.log('--- I. スマホの画面 ---');
  {
    const o = await open(studio, { width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await o.page.evaluate(() => KomaAPI.call('setPanel', { panelId: state.panels[0].id, intent: { kind: 'talk' } }));
    await o.page.tap('#phone-tabs [data-ptab="image"]');
    const i = await o.page.evaluate(() => ({ phone: document.body.classList.contains('phone'),
      shown: [...document.querySelectorAll('#panel-intent-row, #ai-namelist')].some(e => e.getClientRects().length > 0), overflow: document.documentElement.scrollWidth > innerWidth }));
    check(i.phone && !i.shown && !i.overflow, 'スマホの画面では、演出意図の欄は出さない（「コマ」パレットと同じ）。横にはみ出さない', J(i));
    check(!o.errs.length, 'ページエラーなし', o.errs.join(' / '));
    await o.ctx.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて成功');
process.exit(failures ? 1 : 0);
