/** HTML を直接開いた版（file://）では、作品を共有の保存場所に置かず、利用者のファイルに保存する（Komacut#258。#234 の残り）。
 * Chromium の file:// の保存場所（localStorage・IndexedDB）は、同じブラウザで開いたほかのローカルの HTML と共有になる。
 * ほかの HTML は、そこにある作品を読めて、書き換えられる（書き換えは次の起動で読み込まれていた）。
 * A. file:// で編集しても localStorage・IndexedDB に作品が入らない（ほかの HTML から読めない）。未保存の表示（状態の帯・ヘッダの点・status）。
 *    閉じるときの確認（beforeunload）。saveBrowser は BAD_STATE（作業ファイルを案内）
 * B. ファイルを選べるブラウザ（showSaveFilePicker・showOpenFilePicker を、書いた中身を記録する模擬に差し替える）：
 *    最初の保存で選ぶ・以後の自動保存はそのファイルへ・中身は作品として開ける・書けなくなったら知らせて未保存に戻る・選び直せる・
 *    名前を付けて保存・開いたファイルへの自動保存（許可を求める・断られたら手動）・選ぶのをやめても何も変わらない
 * C. 選べないブラウザ（API を消す）：「作業ファイルを保存」はダウンロード。ブラウザ保存の部品と「名前を付けて保存」は出ない
 * D. 自動で上書きしていないまま未保存が続いたら、5分おきに1回だけ案内する
 * E. 前の版のデータ（ほかの HTML が置いた形で入れる）：自動では開かない。3つの選択（ファイルに保存して消す・開いて続ける・消す）と、あとで決める。
 *    作品・共有の場所・Undo を見る。壊れた・検査に通らないデータは消さずに知らせる。目印つきの IndexedDB・IndexedDB だけに残った本文も見つける
 * F. 手描きの下書き：file:// では保存場所に書かない。前の版の下書きは記憶に移して保存場所から消し、1回だけ知らせる。手描きの画面に一言
 * G. 操作層（status・loadBrowser・clearBrowser）と英語の画面。画面の写真（日本語・英語・スマホ幅）
 * H. 配布サイト版（https）と koma serve は今までどおり（自動保存・起動時の復元・ブラウザ保存・下書きの保存）
 * 写真は KOMA_WORKSAVE_OUT（無ければ一時フォルダ）に書く。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/file-work-save-258.mjs（KOMA_STUDIO で別の studio.html を指せる）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';
import { createServer } from '../src/server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const out = process.env.KOMA_WORKSAVE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-worksave-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const JP = /[぀-ヿ一-龯]/;

// 別のローカル HTML（ほかの人が配った見本・道具の役）。同じブラウザで開くと、file:// の保存場所を読めて、書き換えられる。
// #<JSON> で { ls:{キー:値|null}, idb:{キー:本文} } を書き、そのあと見えたものを window.seen に置く
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-258-'));
const other = path.join(tmp, 'other.html');
fs.writeFileSync(other, `<!doctype html><meta charset="utf-8"><title>other</title><script>
window.done = (async () => {
  const q = JSON.parse(decodeURIComponent(location.hash.slice(1) || '{}'));
  for (const [k, v] of Object.entries(q.ls || {})) v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
  if (q.idb) await new Promise((res, rej) => { const r = indexedDB.open('koma-work', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('work');
    r.onsuccess = () => { const db = r.result, tx = db.transaction('work', 'readwrite');
      for (const [k, v] of Object.entries(q.idb)) tx.objectStore('work').put({ json: v, savedAt: 1700000000000, bytes: v.length }, k);
      tx.oncomplete = () => { db.close(); res(); }; tx.onerror = () => rej(tx.error); };
    r.onerror = () => rej(r.error); });
  const dbs = (await indexedDB.databases()).map(d => d.name);
  const idbKeys = dbs.includes('koma-work') ? await new Promise(res => { const r = indexedDB.open('koma-work');
    r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('work')) { db.close(); return res([]); }
      const g = db.transaction('work').objectStore('work').getAllKeys(); g.onsuccess = () => { db.close(); res(g.result); }; };
    r.onerror = () => res(['ERR']); }) : [];
  window.seen = { keys: Object.keys(localStorage), studio: localStorage.getItem('koma-studio'), drafts: localStorage.getItem('koma-paint-drafts'), dbs, idbKeys,
    all: Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)).join('\\n') };
  return true;
})();
</script>`);

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });

/** 新しい利用者（空のプロフィール）。fsa: 'mock'＝ファイルを選ぶ API を模擬に差し替える、'none'＝API を消す（Safari・Firefox の役） */
async function newContext({ fsa = 'mock', locale = 'ja-JP', viewport = { width: 1440, height: 900 }, mobile = false } = {}) {
  const ctx = await browser.newContext({ locale, viewport, acceptDownloads: true, ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.route(/^https?:/, r => r.abort());
  await ctx.addInitScript(mode => {
    // お知らせ（#toast）に出た文を、起動の前から集める
    window.__toasts = [];
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('toast'); if (!el) return;
      new MutationObserver(() => { if (!el.hidden && el.textContent) window.__toasts.push(el.textContent); })
        .observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
    if (mode === 'none') { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; return; }
    if (mode !== 'mock') return;
    // 書いた中身を記録する模擬のファイル。query/request は許可の答え、fail は書けなくなった状態、cancel は選ぶのをやめた状態
    const fsm = window.__fs = { files: {}, picks: [], opens: 0, writes: 0, requests: 0, fail: null, cancel: false, query: 'granted', request: 'granted', nextName: null, openName: null };
    const mk = name => ({ kind: 'file', name,
      async createWritable() {
        if (fsm.fail) throw new DOMException('模擬：書けない', fsm.fail);
        let buf = '';
        return { async write(d) { buf += typeof d === 'string' ? d : await new Blob([d]).text(); },
          async close() { fsm.files[name] = buf; fsm.writes++; }, async abort() { buf = ''; } };
      },
      async getFile() { return new File([fsm.files[name] || ''], name, { type: 'application/json' }); },
      async queryPermission() { return fsm.query; },
      async requestPermission() { fsm.requests++; return fsm.request; } });
    window.showSaveFilePicker = async o => { fsm.picks.push(o); if (fsm.cancel) throw new DOMException('模擬：やめた', 'AbortError'); return mk(fsm.nextName || o.suggestedName); };
    window.showOpenFilePicker = async () => { fsm.opens++; if (fsm.cancel) throw new DOMException('模擬：やめた', 'AbortError'); return [mk(fsm.openName)]; };
  }, fsa);
  return ctx;
}
async function openApp(ctx) {
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);
  return { page, errs };
}
const reload = async page => { await page.reload(); await page.evaluate(() => window.KOMA_READY); };
/** ほかの HTML として、保存場所を書き換えてから、見えたものを返す */
async function byOther(ctx, q = {}) {
  const p = await ctx.newPage();
  await p.goto(pathToFileURL(other).href + '#' + encodeURIComponent(JSON.stringify(q)));
  await p.evaluate(() => window.done);
  const seen = await p.evaluate(() => window.seen); await p.close(); return seen;
}
const ui = page => page.evaluate(async () => {
  const st = await KomaAPI.call('project', { action: 'status' });
  const sb = document.getElementById('sb-save');   // 直す前の版には無い（そのときは空として比べる）
  return { st, sb: sb && !sb.hidden ? sb.textContent : '', sbWarn: !!(sb && sb.classList.contains('unsaved')),
    dot: document.getElementById('hd-save').classList.contains('unsaved'), msg: document.getElementById('msg').textContent,
    undo: undoStack.length, doc: snapshot() };
});
const addText = (page, text) => page.evaluate(t => KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: t }), text);
const sinceMs = async (page, ms) => { const t0 = await page.evaluate(() => performance.now()); await page.waitForFunction(([t, m]) => performance.now() > t + m, [t0, ms]); };
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 });
/** 閉じようとしたとき、確認が出たか（出たら「やめる」で残す） */
async function closeAsks(page) {
  const r = await Promise.all([
    Promise.race([page.waitForEvent('dialog').then(async d => { const ty = d.type(); await d.dismiss(); return ty; }),
      page.waitForEvent('close').then(() => 'closed')]),
    page.close({ runBeforeUnload: true })]);
  return r[0];
}
/** 中身を確かめるための作品の JSON（file:// の別のページで作る。保存場所には何も書かない） */
async function makeWork(ctx, text) {
  const { page } = await openApp(ctx);
  const json = await page.evaluate(async t => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: t });
    return (await KomaAPI.call('project', { action: 'save' })).data;
  }, text);
  await page.close(); return json;
}
const shot = async (page, name) => { const f = path.join(out, name); await page.screenshot({ path: f }); return f; };
async function section(name, fn) {
  console.log(`--- ${name} ---`);
  try { await fn(); } catch (e) { check(false, `${name}：途中で止まった`, String(e && e.message || e).slice(0, 300)); }
}

try {
  await section('A. file:// では作品を共有の保存場所に置かない', async () => {
    const ctx = await newContext();
    const { page, errs } = await openApp(ctx);
    const s0 = await ui(page);
    check(s0.st.mode === 'file' && s0.st.unsaved === false && s0.sb === '' && !s0.dot, '起動したては未保存ではない（mode は file）', JSON.stringify({ st: s0.st, sb: s0.sb }));
    check(await page.evaluate(() => document.getElementById('legacy-work-modal')?.hidden !== false), '前の版のデータが無ければ、選ぶ画面は出ない');
    await addText(page, 'A-秘密の作品');
    const s1 = await ui(page);
    check(s1.st.unsaved === true && s1.sb === '未保存の変更があります' && s1.sbWarn && s1.dot, '編集すると、状態の帯に「未保存の変更があります」、ヘッダの「保存」に点、status の unsaved', JSON.stringify({ st: s1.st, sb: s1.sb, dot: s1.dot }));
    await sinceMs(page, 2200);   // 自動保存の間（1.5秒）を過ぎても書かれないことの確かめ（書かれないことは状態では待てない）
    const seen = await byOther(ctx);
    check(!seen.studio && !seen.keys.includes('koma-studio') && !seen.dbs.includes('koma-work') && !/A-秘密の作品/.test(seen.all),
      '自動保存の間を過ぎても、localStorage・IndexedDB に作品が無い（ほかの HTML から読めない）', JSON.stringify({ keys: seen.keys, dbs: seen.dbs }));
    const sb = await page.evaluate(async () => { const r = await KomaAPI.call('project', { action: 'saveBrowser' }); return { code: r.ok ? 'ok' : r.error.code, hint: r.ok ? '' : r.error.hint, ls: localStorage.getItem('koma-studio') }; });
    check(sb.code === 'BAD_STATE' && /作業ファイル/.test(sb.hint) && /project \{action:"save"\}/.test(sb.hint) && sb.ls === null, 'saveBrowser は BAD_STATE で、作業ファイルへの保存を案内する（何も書かない）', JSON.stringify(sb));
    const ex = await page.evaluate(() => { document.getElementById('hd-export').click();
      const v = id => !!document.getElementById(id)?.getClientRects().length;
      const r = { save: v('ex-save'), resume: v('ex-resume'), file: v('ex-file-save'), open: v('ex-file-open'), as: v('ex-file-save-as'), note: v('work-file-origin-note'),
        noteText: document.getElementById('work-file-origin-note').textContent, status: document.getElementById('save-status').textContent };
      closeExportModal(); return r; });
    check(!ex.save && !ex.resume && ex.file && ex.open && ex.as && ex.note, '書き出しの画面：ブラウザ保存・前回の続きは出さず、作業ファイルの保存・開く・名前を付けて保存を出す', JSON.stringify(ex));
    check(/作品をブラウザに自動保存しません/.test(ex.noteText) && /ほかの HTML ファイルから読まれたり、書き換えられたり/.test(ex.noteText) && /作業ファイルを保存/.test(ex.noteText) && /Chrome・Edge/.test(ex.noteText) && ex.status === '未保存の変更があります',
      '作品の注意は新しい決まり（自動保存しない・作業ファイルに保存・Chrome と Edge は自動で上書き）。欄にも未保存と出る', JSON.stringify(ex.noteText));
    check(await closeAsks(page) === 'beforeunload', '未保存のまま閉じようとすると、ブラウザの標準の確認（beforeunload）が出る');
    check(!page.isClosed(), '確認で「やめる」を選ぶと、閉じずに残る');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    // 編集していなければ、確認は出ない
    const { page: p2 } = await openApp(ctx);
    check(await closeAsks(p2) === 'closed', '変更が無ければ、確認を出さずに閉じる');
    await ctx.close();
  });

  await section('B. ファイルを選べるブラウザ（模擬）：選んだファイルへ自動で上書きする', async () => {
    const ctx = await newContext();
    const { page, errs } = await openApp(ctx);
    await addText(page, 'B-1回目');
    await page.click('#hd-save');
    await waitFor(page, () => __fs.writes === 1);
    const r1 = await page.evaluate(() => ({ picks: __fs.picks.map(p => ({ name: p.suggestedName, id: p.id, types: JSON.stringify(p.types) })), files: Object.keys(__fs.files) }));
    const name1 = r1.picks[0] && r1.picks[0].name;
    check(r1.picks.length === 1 && /^komacut-work-.+\.koma\.json$/.test(name1) && /application\/json/.test(r1.picks[0].types) && r1.files[0] === name1,
      '最初の「保存」で保存先を選ぶ（候補の名前は komacut-work-*.koma.json）', JSON.stringify(r1));
    const s1 = await ui(page);
    check(s1.st.unsaved === false && s1.st.file && s1.st.file.name === name1 && s1.st.file.autoSave === true && s1.st.file.via === 'file' && new RegExp('^保存済み：' + name1.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '・\\d\\d:\\d\\d$').test(s1.sb) && !s1.dot,
      '保存すると「保存済み：ファイル名・時刻」。未保存の点は消え、status に保存先と自動保存', JSON.stringify({ st: s1.st, sb: s1.sb }));
    check(/に保存しました/.test(s1.msg) && /自動で上書き/.test(s1.msg), '保存したこと・以後は自動で上書きすることを知らせる', s1.msg);
    // 中身は作品として開ける（別のページで project load）
    const f1 = await page.evaluate(n => __fs.files[n], name1);
    const { page: chk } = await openApp(ctx);
    const opened = await chk.evaluate(async d => { const r = await KomaAPI.call('project', { action: 'load', data: d }); return { ok: r.ok, texts: state.objects.map(o => o.text) }; }, f1);
    check(opened.ok && opened.texts.includes('B-1回目') && f1 === s1.doc, '書いた中身は、そのまま作品として開ける（project save と同じ）', JSON.stringify(opened));
    await chk.close();
    // 以後の変更は、そのファイルへ自動で書く（保存先は聞き直さない）
    // 変更の直後の表示は、自動保存（1.5秒後）が済むと「保存済み」に変わる。直後に1回だけ見ると、通しの途中で動きが1.5秒止まったときに落ちる。
    // 状態の帯の文字と「保存」の点の移り変わりを記録しておき、自動保存が済んでから見る
    await page.evaluate(() => { const sb = document.getElementById('sb-save'), hd = document.getElementById('hd-save'); const seen = window.__saveUI = { sb: [], dot: [] };
      window.__saveObs = new MutationObserver(rs => { for (const r of rs) { if (r.target === hd) seen.dot.push(r.oldValue || ''); else for (const n of r.addedNodes) seen.sb.push(n.textContent); } });
      window.__saveObs.observe(sb, { childList: true }); window.__saveObs.observe(hd, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }); });
    await addText(page, 'B-2回目');
    await waitFor(page, () => __fs.writes === 2);
    const mid = await page.evaluate(() => { window.__saveObs.disconnect(); const s = window.__saveUI; s.dot.push(document.getElementById('hd-save').className); return s; });
    check(mid.sb[0] === '自動保存中：' + name1 && !mid.dot.some(c => /(^|\s)unsaved(\s|$)/.test(c)), '変更の直後は「自動保存中：ファイル名」（点は出さない）', JSON.stringify(mid));
    const r2 = await page.evaluate(n => ({ picks: __fs.picks.length, has: /B-2回目/.test(__fs.files[n]) }), name1);
    await waitFor(page, () => /^保存済み/.test(document.getElementById('sb-save').textContent));
    check(r2.picks === 1 && r2.has, '以後の自動保存（1.5秒のまとめ書き）は、選んだファイルへ上書きする', JSON.stringify(r2));
    const seen = await byOther(ctx);
    check(!seen.studio && !seen.dbs.includes('koma-work') && !/B-/.test(seen.all), '共有の保存場所には何も書かない', JSON.stringify({ keys: seen.keys, dbs: seen.dbs }));
    check(await page.evaluate(() => { const s = JSON.stringify(Object.keys(sessionStorage)); return s === '[]'; }), 'ファイルの場所は sessionStorage にも置かない');
    // 書けなくなった（ファイルが動いた）：知らせて未保存に戻る
    await page.evaluate(() => { __fs.fail = 'NotFoundError'; });
    await addText(page, 'B-3回目');
    await waitFor(page, () => /保存できませんでした/.test(document.getElementById('msg').textContent));
    const s3 = await ui(page);
    check(s3.st.unsaved === true && s3.st.file.autoSave === false && s3.sb === '未保存の変更があります' && s3.dot && new RegExp(name1.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(s3.msg) && /見つかりません/.test(s3.msg) && /選び直して/.test(s3.msg),
      '書けなくなったら、黙らずに知らせて「未保存」に戻る（理由と、選び直し方）', JSON.stringify({ st: s3.st, sb: s3.sb, msg: s3.msg }));
    check(await page.evaluate(() => window.__toasts.some(x => /保存できませんでした/.test(x))), 'お知らせ（画面の下）にも出る');
    // 選び直す：もう一度「保存」で保存先を聞き、書ける
    await page.evaluate(() => { __fs.fail = null; });
    await page.click('#hd-save');
    await waitFor(page, () => __fs.picks.length === 2 && __fs.writes === 3);
    const s4 = await ui(page);
    check(s4.st.unsaved === false && s4.st.file.autoSave === true && await page.evaluate(n => /B-3回目/.test(__fs.files[n]) && __fs.picks[1].suggestedName === n, name1),
      'もう一度「保存」で保存先を選び直せる（候補は前の名前）', JSON.stringify(s4.st));
    // 名前を付けて保存：別のファイルを選び、以後の自動保存はそちらへ
    await page.evaluate(() => { __fs.nextName = 'other-work.koma.json'; document.getElementById('hd-export').click(); });
    await page.click('#ex-file-save-as');
    await waitFor(page, () => __fs.files['other-work.koma.json']);
    await page.evaluate(() => { __fs.nextName = null; closeExportModal(); });
    await addText(page, 'B-別のファイル');
    await waitFor(page, () => /B-別のファイル/.test(__fs.files['other-work.koma.json'] || ''));
    const s5 = await page.evaluate(n => ({ first: /B-別のファイル/.test(__fs.files[n]), picks: __fs.picks.length }), name1);
    check(!s5.first && s5.picks === 3 && (await ui(page)).st.file.name === 'other-work.koma.json', '「名前を付けて保存」で別のファイルを選び直せる（以後はそちらへ。前のファイルには書かない）', JSON.stringify(s5));
    // 選ぶのをやめても、何も変わらない
    await page.evaluate(() => { __fs.cancel = true; document.getElementById('hd-export').click(); });
    const before = await page.evaluate(() => __fs.writes);
    await page.click('#ex-file-save-as');
    await sinceMs(page, 300);
    const s6 = await ui(page);
    check(await page.evaluate(b => __fs.writes === b, before) && s6.st.file.name === 'other-work.koma.json' && s6.st.file.autoSave && !/できませんでした/.test(s6.msg),
      '保存先を選ぶのをやめても、保存先も作品も変わらず、エラーにもしない', JSON.stringify(s6.st));
    await page.evaluate(() => { __fs.cancel = false; closeExportModal(); });
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  });

  await section('B2. 開いたファイルへの自動保存（許可を求める・断られたら手動の保存）', async () => {
    const ctx = await newContext();
    const work = await makeWork(ctx, 'B2-開いた作品');
    const { page, errs } = await openApp(ctx);
    // 許可：確認で「許可」（query は prompt、request は granted）
    await page.evaluate(w => { __fs.files['opened.koma.json'] = w; __fs.openName = 'opened.koma.json'; __fs.query = 'prompt'; __fs.request = 'granted'; }, work);
    await page.evaluate(() => document.getElementById('hd-export').click());
    await page.click('#ex-file-open');
    await waitFor(page, () => state.objects.some(o => o.text === 'B2-開いた作品'));
    const s1 = await ui(page);
    check(s1.st.unsaved === false && s1.st.file && s1.st.file.name === 'opened.koma.json' && s1.st.file.via === 'open' && s1.st.file.autoSave === true && s1.sb === '開いたファイル：opened.koma.json'
      && await page.evaluate(() => __fs.requests === 1 && __fs.opens === 1),
      '「開く」はファイルを選んで開き、書く許可を求める（許可されたら、そのファイルへ自動で保存する）', JSON.stringify({ st: s1.st, sb: s1.sb }));
    await page.evaluate(() => closeExportModal());
    await addText(page, 'B2-追記');
    await waitFor(page, () => /B2-追記/.test(__fs.files['opened.koma.json']));
    check(await page.evaluate(() => __fs.picks.length === 0), '開いたファイルへ上書きする（保存先は聞かない）');
    // 断られた：自動では書かず、手動の保存に戻る
    await page.evaluate(w => { __fs.files['denied.koma.json'] = w; __fs.openName = 'denied.koma.json'; __fs.query = 'prompt'; __fs.request = 'denied'; }, work);
    await page.evaluate(() => document.getElementById('hd-export').click());
    await page.click('#ex-file-open');
    await waitFor(page, () => /許可されなかった/.test(document.getElementById('msg').textContent));
    await page.evaluate(() => closeExportModal());
    const w0 = await page.evaluate(() => __fs.writes);
    await addText(page, 'B2-断られたあと');
    await sinceMs(page, 2200);   // 自動保存の間を過ぎても書かないことの確かめ
    const s2 = await ui(page);
    check(await page.evaluate(b => __fs.writes === b && !/断られたあと/.test(__fs.files['denied.koma.json']), w0) && s2.st.unsaved && !s2.st.file.autoSave && s2.dot,
      '書く許可を断られたら、自動では書かず「未保存」のまま（手動の保存に戻る）', JSON.stringify(s2.st));
    await page.click('#hd-save');
    await waitFor(page, () => __fs.picks.length === 1 && Object.values(__fs.files).some(f => /断られたあと/.test(f)));
    check(!(await ui(page)).st.unsaved, '「保存」で保存先を選んで保存できる');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  });

  await section('C. ファイルを選べないブラウザ（Safari・Firefox の役）：ダウンロードで保存する', async () => {
    const ctx = await newContext({ fsa: 'none' });
    const { page, errs } = await openApp(ctx);
    await addText(page, 'C-ダウンロード');
    const ex = await page.evaluate(() => { document.getElementById('hd-export').click(); const v = id => document.getElementById(id).getClientRects().length > 0;
      return { as: v('ex-file-save-as'), save: v('ex-save'), file: v('ex-file-save'), fsa: document.body.classList.contains('work-fsa') }; });
    check(!ex.as && !ex.save && ex.file && !ex.fsa, '「名前を付けて保存」とブラウザ保存は出さず、「作業ファイルを保存」を出す', JSON.stringify(ex));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ex-file-save')]);
    const body = fs.readFileSync(await dl.path(), 'utf8');
    const s1 = await ui(page);
    check(/^komacut-work-.+\.koma\.json$/.test(dl.suggestedFilename()) && /C-ダウンロード/.test(body) && body === s1.doc, 'ダウンロードの名前は komacut-work-*.koma.json。中身は作品', dl.suggestedFilename());
    check(s1.st.unsaved === false && s1.st.file.via === 'download' && s1.st.file.autoSave === false && /^保存済み：komacut-work-/.test(s1.sb), '保存すると未保存の表示は消える（保存先はダウンロード）', JSON.stringify({ st: s1.st, sb: s1.sb }));
    await page.evaluate(() => closeExportModal());
    await addText(page, 'C-その後');
    const s2 = await ui(page);
    check(s2.st.unsaved && s2.dot && s2.sb === '未保存の変更があります', '変えると、また未保存になる（自動では書かない）', JSON.stringify(s2.st));
    // 開くはファイルの選択（input）。開いた作品は未保存ではない
    await page.setInputFiles('#work-file-input', { name: 'c.koma.json', mimeType: 'application/json', buffer: Buffer.from(body) });
    await waitFor(page, () => !state.objects.some(o => o.text === 'C-その後'));
    const s3 = await ui(page);
    check(!s3.st.unsaved && s3.st.file.name === 'c.koma.json' && s3.sb === '開いたファイル：c.koma.json', '作業ファイルを開くと、そのファイルの内容で「開いたファイル」になる', JSON.stringify({ st: s3.st, sb: s3.sb }));
    const seen = await byOther(ctx);
    check(!seen.studio && !seen.dbs.includes('koma-work'), '共有の保存場所には何も書かない', JSON.stringify(seen.keys));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  });

  await section('D. しばらく保存しないときの案内（5分おきに1回だけ）', async () => {
    const ctx = await newContext({ fsa: 'none' });
    const { page, errs } = await openApp(ctx);
    const r = await page.evaluate(async () => {
      const N = WORK_NAG_MS, out = {};
      out.clean = nagUnsavedWork(Date.now() + N * 3);
      await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'D' });
      const t0 = FILE_WORK.unsavedSince;
      out.early = nagUnsavedWork(t0 + N - 1000);
      out.at5 = nagUnsavedWork(t0 + N + 1);
      out.text = document.getElementById('msg').textContent;
      out.again = nagUnsavedWork(t0 + N + 2000);
      out.at10 = nagUnsavedWork(t0 + 2 * N + 2);
      out.N = N;
      return out;
    });
    check(r.N === 5 * 60 * 1000 && !r.clean && !r.early && r.at5 && !r.again && r.at10, '未保存が5分続いたら1回だけ案内し、次は5分後（未保存でなければ出さない）', JSON.stringify(r));
    check(/保存していない変更があります/.test(r.text) && /作業ファイルを保存/.test(r.text), '案内は「作業ファイルを保存」を勧める', r.text);
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
    // 選んだファイルへ自動で上書きしているときは、案内しない
    const c2 = await newContext();
    const { page: p2 } = await openApp(c2);
    await addText(p2, 'D-自動');
    await p2.click('#hd-save');
    await waitFor(p2, () => __fs.writes === 1);
    const auto = await p2.evaluate(async () => { await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'D2' });
      return nagUnsavedWork(Date.now() + WORK_NAG_MS * 3); });
    check(auto === false, '選んだファイルへ自動で上書きしているときは案内しない');
    await c2.close();
  });

  await section('E. 前の版がブラウザに残した作品：自動では開かず、選んでもらう', async () => {
    const ctx = await newContext();
    const legacy = await makeWork(ctx, 'E-前の版の作品');
    const { page, errs } = await openApp(ctx);
    const modal = () => page.evaluate(() => { const m = document.getElementById('legacy-work-modal'); const v = id => document.getElementById(id).getClientRects().length > 0;
      return { shown: !m.hidden && m.getClientRects().length > 0, text: m.textContent, info: document.getElementById('legacy-work-info').textContent,
        save: v('lw-save'), open: v('lw-open'), del: v('lw-delete'), later: v('lw-later') }; });
    const seedAndReload = async q => { await byOther(ctx, q); await reload(page); await waitFor(page, () => !document.getElementById('legacy-work-modal').hidden); };

    // 1. ファイルに保存して、ブラウザから消す
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    const m1 = await modal();
    const boot = await ui(page);
    check(m1.shown && m1.save && m1.open && m1.del && m1.later && /書き換えられている場合/.test(m1.text) && /大きさ：/.test(m1.info),
      '起動のあとに選ぶ画面が出る（3つの選択とあとで決める・ほかの HTML に書き換えられたかもしれない、の一言・大きさ）', JSON.stringify(m1).slice(0, 300));
    check(!/E-前の版の作品/.test(boot.doc) && boot.undo === 0, '起動しただけでは、共有の場所の作品を開かない（Undo も積まない）', JSON.stringify({ undo: boot.undo }));
    await page.click('#lw-save');
    await waitFor(page, () => __fs.writes === 1 && localStorage.getItem('koma-studio') === null);
    const e1 = await ui(page);
    const f1 = await page.evaluate(() => Object.values(__fs.files)[0]);
    const seen1 = await byOther(ctx);
    check(/E-前の版の作品/.test(e1.doc) && /E-前の版の作品/.test(f1) && !e1.st.unsaved && e1.undo === 1, '「ファイルに保存して、ブラウザから消す」：作品を開き（Undo 1段）、選んだファイルに保存する', JSON.stringify({ undo: e1.undo, st: e1.st }));
    check(!seen1.studio && !seen1.dbs.includes('koma-work') && e1.st.saved.has === false && /消しました/.test(e1.msg), '保存できたら共有の場所から消す（ほかの HTML から読めない）', JSON.stringify({ keys: seen1.keys, msg: e1.msg }));
    check(await page.evaluate(() => document.getElementById('legacy-work-modal').hidden), '選んだら画面は閉じる');

    // 2. 開いて続ける：開いて未保存。ファイルに保存できたら消す
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    await page.click('#lw-open');
    await waitFor(page, () => state.objects.some(o => o.text === 'E-前の版の作品'));
    const e2 = await ui(page);
    const seen2 = await byOther(ctx);
    check(e2.st.unsaved && e2.dot && e2.undo === 1 && !!seen2.studio && /確かめてから/.test(e2.msg), '「開いて続ける」：開いて未保存の扱い（Undo 1段）。共有の場所にはまだ残す', JSON.stringify({ st: e2.st, undo: e2.undo, msg: e2.msg }));
    const w0 = await page.evaluate(() => __fs.writes);
    await page.click('#hd-save');
    await waitFor(page, w => __fs.writes === w + 1 && localStorage.getItem('koma-studio') === null, w0);
    check(!(await byOther(ctx)).studio, '開いて続けた作品をファイルに保存できたら、共有の場所から消す');

    // 2b. 開いて続けたあと、別の作業ファイルを開いて保存しても、前の版の作品は消さない（ファイルに入っていないため）
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    await page.click('#lw-open');
    await waitFor(page, () => state.objects.some(o => o.text === 'E-前の版の作品'));
    const another = await makeWork(ctx, 'E-別の作品');
    await page.setInputFiles('#work-file-input', { name: 'another.koma.json', mimeType: 'application/json', buffer: Buffer.from(another) });
    await waitFor(page, () => state.objects.some(o => o.text === 'E-別の作品'));
    await addText(page, 'E-別の作品に追記');
    await page.click('#hd-save');
    await waitFor(page, () => Object.values(__fs.files).some(f => /E-別の作品に追記/.test(f)));
    check(!!(await byOther(ctx)).studio, '別の作品を開いてから保存しても、前の版の作品は消さない（次に開いたときにまた聞く）');

    // 2c. 開いて続けたあと、Undo で開く前まで戻してから保存しても消さない（開いた作品がファイルに入っていない）
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    await page.click('#lw-open');
    await waitFor(page, () => state.objects.some(o => o.text === 'E-前の版の作品'));
    await page.evaluate(() => KomaAPI.call('undo'));
    await addText(page, 'E-戻してから足した');
    await page.click('#hd-save');
    await waitFor(page, () => Object.values(__fs.files).some(f => /E-戻してから足した/.test(f)));
    const c2 = await page.evaluate(() => ({ legacy: state.objects.some(o => o.text === 'E-前の版の作品'), undo: undoStack.length }));
    check(!c2.legacy && !!(await byOther(ctx)).studio, 'Undo で開く前まで戻してから保存しても、前の版の作品は消さない', JSON.stringify(c2));
    await byOther(ctx, { ls: { 'koma-studio': null } });

    // 3. 消す：確かめてから消す。作品と Undo は変わらない
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    const before3 = await ui(page);
    await page.click('#lw-delete');
    const conf = await page.evaluate(() => ({ confirm: !document.getElementById('legacy-work-confirm').hidden, choices: !document.getElementById('legacy-work-choices').hidden,
      text: document.getElementById('legacy-work-confirm').textContent }));
    check(conf.confirm && !conf.choices && /元に戻せません/.test(conf.text), '「消す」は、すぐには消さずに確かめる', JSON.stringify(conf));
    await page.click('#lw-delete-cancel');
    check(await page.evaluate(() => !document.getElementById('legacy-work-choices').hidden) && !!(await byOther(ctx)).studio, '「やめる」で選択に戻り、消さない');
    await page.click('#lw-delete'); await page.click('#lw-delete-ok');
    await waitFor(page, () => localStorage.getItem('koma-studio') === null);
    const e3 = await ui(page);
    check(e3.doc === before3.doc && e3.undo === before3.undo && !(await byOther(ctx)).studio && /消しました/.test(e3.msg), '「完全に消す」で共有の場所から消す（作品・Undo は変わらない）', JSON.stringify({ undo: [before3.undo, e3.undo], msg: e3.msg }));

    // 4. あとで決める：何もせず、次の起動でまた聞く
    await seedAndReload({ ls: { 'koma-studio': legacy } });
    const before4 = await ui(page);
    await page.click('#lw-later');
    const e4 = await ui(page);
    check(await page.evaluate(() => document.getElementById('legacy-work-modal').hidden) && e4.doc === before4.doc && e4.undo === 0 && !!(await byOther(ctx)).studio, '「あとで決める」は何もしない（作品・Undo・共有の場所とも）');
    await reload(page);
    await waitFor(page, () => !document.getElementById('legacy-work-modal').hidden);
    await page.keyboard.press('Escape');
    check(await page.evaluate(() => document.getElementById('legacy-work-modal').hidden) && !!(await byOther(ctx)).studio, '次の起動でまた聞く。Esc で閉じても何もしない');
    await byOther(ctx, { ls: { 'koma-studio': null } });

    // 5. 壊れたデータ・検査に通らないデータ：開かず、消さずに知らせる（消すことはできる）
    await seedAndReload({ ls: { 'koma-studio': '{broken json' } });
    const m5 = await modal();
    check(m5.shown && !m5.save && !m5.open && m5.del && m5.later && /開けません/.test(m5.info) && /消さずに残して/.test(m5.info), '壊れたデータは、開く・保存するを出さず、理由を出す（データは残す）', JSON.stringify(m5).slice(0, 300));
    await page.click('#lw-later');
    check((await byOther(ctx)).studio === '{broken json', '壊れたデータは消さない');
    const evil = JSON.parse(legacy); evil.pages[0].panels[0].layers = [{ id: 'x', kind: 'tone', tone: '<img src=x onerror="window.__pwned=1">' }];
    await seedAndReload({ ls: { 'koma-studio': JSON.stringify(evil) } });
    const m6 = await modal();
    check(m6.shown && !m6.open && /不明なトーン/.test(m6.info) && await page.evaluate(() => window.__pwned === undefined), '検査に通らないデータ（細工したトーン名）も開かず、理由を出す。コードは動かない', m6.info);
    await page.click('#lw-delete'); await page.click('#lw-delete-ok');
    await waitFor(page, () => localStorage.getItem('koma-studio') === null);

    // 6. 大きい作品の形（目印＋IndexedDB の世代）と、IndexedDB だけに残った本文も見つける
    const gen = 'g1700000000000-abcdef';
    await seedAndReload({ ls: { 'koma-studio': JSON.stringify({ v: 2, idb: true, gen, bytes: legacy.length, savedAt: 1700000000000 }) }, idb: { [gen]: legacy } });
    const m7 = await modal();
    check(m7.shown && m7.open && /保存した時刻/.test(m7.info), '目印つきの IndexedDB の作品も見つける（保存した時刻も出す）', m7.info);
    await page.click('#lw-delete'); await page.click('#lw-delete-ok');
    await waitFor(page, () => localStorage.getItem('koma-studio') === null);
    const seen7 = await byOther(ctx);
    check(!seen7.studio && seen7.idbKeys.length === 0, '消すと、目印も IndexedDB の本文も消える', JSON.stringify(seen7.idbKeys));
    await seedAndReload({ idb: { last: legacy } });
    await page.click('#lw-open');
    await waitFor(page, () => state.objects.some(o => o.text === 'E-前の版の作品'));
    await page.click('#hd-save');
    await waitFor(page, () => document.getElementById('sb-save').textContent.startsWith('保存済み'));
    await sinceMs(page, 300);
    check((await byOther(ctx)).idbKeys.length === 0, 'IndexedDB だけに残った本文（旧方式の last）も見つけて開け、保存できたら消す');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  });

  await section('F. 手描きの下書き', async () => {
    const ctx = await newContext();
    const { page, errs } = await openApp(ctx);
    const r = await page.evaluate(() => {
      openPaint();
      PAINT_UI.ops = [{ tool: 'pen', points: [[10, 10], [200, 200]], color: '#000000', widthPx: 8, tip: 'round' }];
      document.getElementById('paint-draft-save').click();
      const note = document.getElementById('paint-draft-file-note');
      return { opts: document.getElementById('paint-drafts').options.length, msg: document.getElementById('paint-msg').textContent,
        note: note.getClientRects().length > 0 ? note.textContent : '' };
    });
    const seen = await byOther(ctx);
    check(r.opts === 1 && !seen.drafts && !seen.keys.includes('koma-paint-drafts') && /ページを閉じるまで/.test(r.msg), '下書きは保存場所に書かず、このページの記憶に持つ', JSON.stringify({ r, keys: seen.keys }));
    check(/この版では下書きを保存しません/.test(r.note) && /素材に保存/.test(r.note), '手描きの画面に「この版では下書きを保存しません」の一言', r.note);
    await reload(page);
    check(await page.evaluate(() => { openPaint(); return loadPaintDrafts().length; }) === 0, '読み込み直すと、下書きは消える（保存していないため）');
    // 前の版の下書き：記憶に読み込み、保存場所からは消し、一度だけ知らせる
    const drafts = JSON.stringify([
      { id: 'd1', at: 1700000000000, size: 1024, ops: [{ tool: 'pen', points: [[1, 1], [50, 50]], color: '#ff0000', widthPx: 8, tip: 'round' }], tool: 'pen', color: '#ff0000', width: 8, tip: 'round', opacity: 100 },
      { id: 'd2', at: 1700000001000, size: 512, ops: [], tool: 'pen', color: '#000000', width: 4, tip: 'round', opacity: 100 }]);
    await byOther(ctx, { ls: { 'koma-paint-drafts': drafts } });
    await reload(page);
    await waitFor(page, () => window.__toasts.some(x => /手描きの下書き/.test(x)));
    const moved = await page.evaluate(() => { openPaint(); return { n: loadPaintDrafts().length, opts: document.getElementById('paint-drafts').options.length,
      toast: window.__toasts.filter(x => /手描きの下書き/.test(x)) }; });
    check(moved.n === 2 && moved.opts === 2 && !(await byOther(ctx)).drafts, '前の版の下書きは、記憶に読み込んで保存場所から消す', JSON.stringify(moved));
    check(moved.toast.length === 1 && /素材に保存/.test(moved.toast[0]), '一度だけ知らせる（残すには素材に入れる）', JSON.stringify(moved.toast));
    await reload(page);
    await sinceMs(page, 1500);   // お知らせを出すはずの時刻を過ぎるまで待つ
    check(await page.evaluate(() => !window.__toasts.some(x => /手描きの下書き/.test(x))), '次に開いたときは知らせない（もう保存場所に無い）');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  });

  await section('G. 操作層と英語の画面・画面の写真', async () => {
    const ctx = await newContext();
    const legacy = await makeWork(ctx, 'G-前の版');
    const { page, errs } = await openApp(ctx);
    await byOther(ctx, { ls: { 'koma-studio': legacy } });
    await reload(page);
    await page.evaluate(() => hideLegacyWork());
    const api = await page.evaluate(async () => {
      const st = await KomaAPI.call('project', { action: 'status' });
      const lb = await KomaAPI.call('project', { action: 'loadBrowser' });
      const after = await KomaAPI.call('project', { action: 'status' });
      const cb = await KomaAPI.call('project', { action: 'clearBrowser' });
      const st2 = await KomaAPI.call('project', { action: 'status' });
      const lb2 = await KomaAPI.call('project', { action: 'loadBrowser' });
      return { st, lb: lb.ok, texts: state.objects.map(o => o.text), after, cb: cb.ok, st2, lb2: lb2.ok ? 'ok' : lb2.error.code };
    });
    check(api.st.mode === 'file' && api.st.saved.has === true && api.lb && api.texts.includes('G-前の版') && api.after.unsaved === true,
      '操作層：status は前の版の作品を saved で返し、loadBrowser で開ける（未保存の扱い）', JSON.stringify({ st: api.st, after: api.after }));
    check(api.cb && api.st2.saved.has === false && api.lb2 === 'NO_SAVED', 'clearBrowser で消せ、そのあとの loadBrowser は NO_SAVED', JSON.stringify(api.st2));
    const desc = await page.evaluate(async () => (await KomaAPI.call('describe')).commands.find(c => c.name === 'project').doc);
    check(/saveBrowser は BAD_STATE/.test(desc) && /unsaved/.test(desc), 'describe の説明に、file:// での決まりと status の項目がある', desc);
    // 英語の画面
    await page.evaluate(() => setLang('en'));
    await addText(page, 'G-英語');
    const en = await page.evaluate(() => { document.getElementById('hd-export').click();
      const r = { sb: document.getElementById('sb-save').textContent, title: document.getElementById('hd-save').title,
        note: document.getElementById('work-file-origin-note').textContent, as: document.getElementById('ex-file-save-as').textContent,
        status: document.getElementById('save-status').textContent };
      return r; });
    check(en.sb === 'Unsaved changes' && /unsaved changes/i.test(en.title) && en.as === 'Save as…' && en.status === 'Unsaved changes', '英語の画面：状態の帯・ヘッダの「保存」の説明・名前を付けて保存', JSON.stringify(en));
    check(/not autosaved in the browser/.test(en.note) && /read or changed by other HTML files/.test(en.note) && !JP.test(en.note), '英語の画面：作品の注意', en.note);
    await page.evaluate(() => document.getElementById('save-status').scrollIntoView({ block: 'end' }));
    await shot(page, 'export-en.png');
    await page.evaluate(() => { closeExportModal(); setLang('ja'); document.getElementById('hd-export').click(); document.getElementById('save-status').scrollIntoView({ block: 'end' }); });
    await shot(page, 'export-ja.png');
    await page.evaluate(() => closeExportModal());
    await shot(page, 'statusbar-ja.png');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();

    // 英語のブラウザで、前の版の作品の画面・お知らせ・手描きの一言
    for (const [locale, vp, mobile, tag] of [['en-US', { width: 1440, height: 900 }, false, 'en'], ['ja-JP', { width: 1440, height: 900 }, false, 'ja'], ['ja-JP', { width: 390, height: 844 }, true, 'phone-ja'], ['en-US', { width: 390, height: 844 }, true, 'phone-en']]) {
      const c = await newContext({ locale, viewport: vp, mobile });
      const lw = await makeWork(c, 'G-legacy');
      const { page: p, errs: e } = await openApp(c);
      await byOther(c, { ls: { 'koma-studio': lw, 'koma-paint-drafts': JSON.stringify([{ id: 'd1', at: 1, size: 1024, ops: [], tool: 'pen' }]) } });
      await reload(p);
      await waitFor(p, () => !document.getElementById('legacy-work-modal').hidden);
      const lay = await p.evaluate(() => {
        const box = document.querySelector('#legacy-work-modal .modalbox').getBoundingClientRect();
        const btns = [...document.querySelectorAll('#legacy-work-choices button')].map(b => b.getBoundingClientRect());
        return { text: document.getElementById('legacy-work-modal').textContent.replace(/\s+/g, ' '), vw: innerWidth, docW: document.documentElement.scrollWidth,
          inside: btns.every(r => r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.width > 0), boxIn: box.left >= 0 && box.right <= innerWidth + 0.5 };
      });
      await shot(p, `legacy-${tag}.png`);
      check(lay.inside && lay.boxIn && lay.docW <= lay.vw, `${tag}：前の版の作品の画面が画面の幅に収まる（ボタンがはみ出さない）`, JSON.stringify({ vw: lay.vw, docW: lay.docW }));
      if (locale === 'en-US') {
        check(!JP.test(lay.text) && /Work left in this browser/.test(lay.text) && /Save it to a file and remove it from the browser/.test(lay.text) && /Another HTML file may have changed it/.test(lay.text),
          `${tag}：前の版の作品の画面は英語`, lay.text.slice(0, 200));
      }
      await p.click('#lw-later');
      const pn = await p.evaluate(() => { if (document.body.classList.contains('phone')) return null; openPaint(); const n = document.getElementById('paint-draft-file-note'); return n.getClientRects().length ? n.textContent : ''; });
      if (locale === 'en-US' && pn !== null) check(/does not save drafts/.test(pn) && !JP.test(pn), `${tag}：手描きの一言は英語`, pn);
      if (locale === 'en-US') {
        await waitFor(p, () => window.__toasts.some(x => /Hand-drawing drafts/.test(x)));
        check(await p.evaluate(() => window.__toasts.filter(x => /Hand-drawing drafts/.test(x)).every(x => !/[぀-ヿ]/.test(x))), `${tag}：下書きを移したお知らせは英語`);
      }
      if (pn !== null) await p.evaluate(() => { document.getElementById('paint-cancel').click(); });
      await addText(p, 'G-phone');
      await p.evaluate(() => { document.getElementById('hd-export').click(); document.getElementById('save-status').scrollIntoView({ block: 'end' }); });
      await shot(p, `export-${tag}.png`);
      const ex = await p.evaluate(() => { const b = document.querySelector('#export-modal .modalbox').getBoundingClientRect();
        const ids = ['ex-file-save', 'ex-file-open', 'ex-file-save-as', 'work-file-origin-note'];
        return { vw: innerWidth, docW: document.documentElement.scrollWidth, inside: ids.every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5; }),
          dot: document.getElementById('hd-save').classList.contains('unsaved') }; });
      check(ex.inside && ex.docW <= ex.vw && ex.dot, `${tag}：書き出しの画面の保存の部品が幅に収まる。ヘッダの「保存」に未保存の点`, JSON.stringify(ex));
      await p.evaluate(() => closeExportModal());
      await shot(p, `header-${tag}.png`);
      check(e.length === 0, `${tag}：ページの例外・警告なし`, e.join(' / ').slice(0, 300));
      await c.close();
    }
  });

  await section('H. 配布サイト版（https）と koma serve は今までどおり', async () => {
    const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errs = []; collectPageErrors(page, errs);
    await openHosted(page, studio);
    await addText(page, 'H-配布サイト版');
    await waitFor(page, () => /H-配布サイト版/.test(localStorage.getItem('koma-studio') || ''));
    const h1 = await page.evaluate(async () => ({ st: await KomaAPI.call('project', { action: 'status' }), cls: document.body.classList.contains('work-file'),
      sb: document.getElementById('sb-save')?.hidden !== false, sbr: (await KomaAPI.call('project', { action: 'saveBrowser' })).ok,
      ex: (document.getElementById('hd-export').click(), document.getElementById('ex-save').getClientRects().length > 0), as: !!document.getElementById('ex-file-save-as')?.getClientRects().length }));
    check(h1.st.mode === 'browser' && h1.st.saved.has && !('unsaved' in h1.st) && !h1.cls && h1.sb && h1.sbr && h1.ex && !h1.as,
      '配布サイト版：自動保存する・saveBrowser も使える・ブラウザ保存の部品はそのまま（状態の帯・名前を付けて保存は出さない）', JSON.stringify(h1));
    await page.evaluate(() => { openPaint(); PAINT_UI.ops = [{ tool: 'pen', points: [[1, 1], [9, 9]], color: '#000000', widthPx: 4, tip: 'round' }]; document.getElementById('paint-draft-save').click(); document.getElementById('paint-cancel').click(); });
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('koma-paint-drafts') || '[]').length) === 1, '配布サイト版：手描きの下書きは今までどおり保存する');
    await page.reload(); await page.evaluate(() => window.KOMA_READY);
    const h2 = await page.evaluate(() => ({ texts: state.objects.map(o => o.text), modal: document.getElementById('legacy-work-modal')?.hidden !== false }));
    check(h2.texts.includes('H-配布サイト版') && h2.modal, '配布サイト版：開き直すと前回の作品が戻る（選ぶ画面は出さない）', JSON.stringify(h2));
    check(await closeAsks(page) === 'closed', '配布サイト版：閉じるときの確認は出さない（自動保存している）');
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();

    const srv = createServer({ studio, extraHosts: ['127.0.0.1'] });
    const port = (await srv.listen(0)).port;
    try {
      const c = await browser.newContext({ locale: 'ja-JP' });
      const p = await c.newPage();
      const e = []; collectPageErrors(p, e);
      await c.route(/^https?:/, r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
      await p.goto(`http://127.0.0.1:${port}/`); await p.evaluate(() => window.KOMA_READY);
      const k = await p.evaluate(async () => { await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'H-serve' });
        const r = await KomaAPI.call('project', { action: 'saveBrowser' }); const st = await KomaAPI.call('project', { action: 'status' });
        return { mode: typeof workSaveMode === 'function' ? workSaveMode() : null, sbr: r.ok, st, cls: document.body.classList.contains('work-file') }; });
      check(k.mode === 'browser' && k.sbr && k.st.mode === 'browser' && k.st.saved.has && !k.cls, 'koma serve：今までどおりブラウザに保存する', JSON.stringify(k));
      check(e.length === 0, 'ページの例外・警告なし', e.join(' / ').slice(0, 300));
      await c.close();
    } finally { await srv.close?.(); }
  });
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`画面の写真: ${out}`);
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
