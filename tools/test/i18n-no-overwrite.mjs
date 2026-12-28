/** 訳の辞書の見出しが重ならない（あとから足した訳が、前からある訳を上書きしない）ことの試験。
 * W2（ワークフローの2本目）で、i18nRows に足した「ライセンス：」が「このアプリについて」の同じ見出しの訳を上書きし、英語の画面が崩れた。
 * PRA3 の試験（panel-intent-ui の「ほかの辞書と見出しが重ならない」）は i18nRows の行だけが対象だったので、どの書き方で足しても捕まえる。
 * A. 実行中：studio.html の写しで辞書を見張り（Proxy）に包んで開き、既にある見出しへの書き込みを記録する。
 *    宣言のあとの Object.assign（I18N.xx・I18N[lang]）・i18nRows・あとから作る辞書（I18N.enHtml など）を全部通る。言語を切り替えた後も見る
 * B. 字句：1つのオブジェクトの書き込みの中で同じ見出しが2回出るもの（実行時には見えない）を、文字列とコメントを読み分けて数える
 * C. 試験が空振りしていない：わざと重ねた写し（W2 と同じ i18nRows の行・Object.assign・1つの書き込みの中の重なり）で、全部見つかる
 * 前からあった重なり（2026-12-03 時点の 53 件）は 2026-12-04 に片付けた。今は重なりが1つでもあれば落ちる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/i18n-no-overwrite.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-i18n-over-'));
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 1200)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);


/* ---- B. 字句：オブジェクトの書き込みの見出し ---- */
const strAt = (s, j) => { const q = s[j]; let k = j + 1; while (s[k] !== q) { if (s[k] === '\\') k++; k++; } return { raw: s.slice(j, k + 1), end: k + 1 }; };
/** s[i] の { から、深さ1の見出しを順に返す（文字列・コメントの中は読まない。値の中の ? : も見出しにしない） */
function objectKeys(s, i) {
  const keys = []; let depth = 0, j = i, expectKey = true;
  while (j < s.length) {
    const c = s[j];
    if (c === '/' && s[j + 1] === '/') { j = s.indexOf('\n', j); continue; }
    if (c === '/' && s[j + 1] === '*') { j = s.indexOf('*/', j) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const t = strAt(s, j); j = t.end;
      if (depth === 1 && expectKey) { let k = j; while (/\s/.test(s[k])) k++; if (s[k] === ':') keys.push(new Function('return ' + t.raw)()); }
      continue;
    }
    if (depth === 1 && expectKey && /[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(j, j + 80)); let k = j + m[0].length; while (/\s/.test(s[k])) k++;
      if (s[k] === ':') keys.push(m[0]); j += m[0].length; continue;
    }
    if ('{[('.includes(c)) depth++;
    else if ('}])'.includes(c)) { depth--; if (depth === 0) return keys; }
    else if (depth === 1 && c === ',') expectKey = true;
    else if (depth === 1 && c === ':') expectKey = false;
    j++;
  }
  throw new Error('閉じていない { があります');
}
/** 辞書のオブジェクトの書き込みを全部探し、1つの書き込みの中で重なる見出しを返す */
function literalDups(src) {
  const regions = [];
  const decl = src.indexOf('\nconst I18N = {\n'), declEnd = src.indexOf('\n};\n', decl);
  for (const l of ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt']) { const at = src.indexOf(`\n  ${l}: {`, decl); if (at > 0 && at < declEnd) regions.push([l, src.indexOf('{', at)]); }
  for (const m of src.matchAll(/I18N\.(\w+) = \{/g)) regions.push([m[1], m.index + m[0].length - 1]);
  for (const m of src.matchAll(/Object\.assign\(\s*I18N(?:\.(\w+)|\[([^\]]+)\])\s*,\s*/g)) { const at = m.index + m[0].length; if (src[at] === '{') regions.push([m[1] || m[2], at]); }
  let keys = 0; const dups = [];
  for (const [dict, at] of regions) {
    const ks = objectKeys(src, at), seen = new Set(); keys += ks.length;
    for (const k of ks) { if (seen.has(k)) dups.push(`${dict}|${k}`); seen.add(k); }
  }
  return { regions: regions.length, keys, dups };
}

/* ---- A. 実行中：辞書を見張りに包んだ写しを開く ---- */
const WATCH = `function __i18nWatch(root){
  const log = window.__i18nOver = [];
  const isDict = v => !!v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v));   // ふつうのオブジェクトだけ（MutationObserver などは包まない）
  const dict = (name, o) => new Proxy(o, { set(t, k, v){ if (Object.prototype.hasOwnProperty.call(t, k)) log.push([name, k, t[k], v]); t[k] = v; return true; } });
  for (const k of Object.keys(root)) if (isDict(root[k])) root[k] = dict(k, root[k]);
  window.__i18nDicts = () => Object.keys(root).filter(k => isDict(root[k]));
  return new Proxy(root, { set(t, k, v){ t[k] = isDict(v) ? dict(k, v) : v; return true; } });
}
`;
function watched(html) {
  const m = html.match(/\nconst I18N = \{\n[\s\S]*?\n\};\n/);
  if (!m) throw new Error('studio.html に const I18N = { … }; が見つかりません');
  return html.replace(m[0], '\n' + WATCH + 'const I18N = __i18nWatch({\n' + m[0].slice('\nconst I18N = {\n'.length, -'\n};\n'.length) + '\n});\n');
}
async function runtimeOverwrites(browser, html, name) {
  const file = path.join(TMP, name); fs.writeFileSync(file, watched(html));
  const page = await (await browser.newContext({ locale: 'ja-JP' })).newPage();
  const errs = collectPageErrors(page);   // ページの例外とアプリの警告（warnings-139 の決まり）
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => window.KOMA_READY);
  // 言語を切り替えたときに足す訳があっても捕まえる
  const r = await page.evaluate(() => { for (const l of [...I18N_LANGS, 'ja']) setLang(l); return { log: window.__i18nOver, dicts: window.__i18nDicts(), en: Object.keys(I18N.en).length }; });
  await page.context().close();
  const cnt = {};
  for (const [d, k] of r.log) cnt[`${d}|${k}`] = (cnt[`${d}|${k}`] || 0) + 1;
  return { cnt, log: r.log, dicts: r.dicts, en: r.en, errs };
}
/** 上書きした「辞書|見出し（回数）」の一覧 */
const overwrites = cnt => Object.entries(cnt).map(([k, n]) => `${k}（${n}回）`);

const html = fs.readFileSync(studio, 'utf8');
console.log('--- B. 字句（1つの書き込みの中の重なり） ---');
{
  const r = literalDups(html);
  check(r.regions > 300 && r.keys > 4000, `辞書の書き込みを読めている（${r.regions} か所・${r.keys} 語）`, J(r).slice(0, 200));
  check(!r.dups.length, '1つの書き込みの中で、同じ見出しを2回書いていない', J(r.dups));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  console.log('--- A. 実行中（あとから足した訳が、前からある見出しに書き込まない） ---');
  {
    const r = await runtimeOverwrites(browser, html, 'watched.html');
    check(r.errs.length === 0 && r.en > 1000 && ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt', 'enHtml', 'zhTWHtml', 'ptHtml'].every(d => r.dicts.includes(d)), `見張りに包んだ写しが開き、辞書を全部見張っている（英語 ${r.en} 語）`, J({ errs: r.errs, dicts: r.dicts }));
    check(!r.log.length, 'どの書き方（Object.assign・i18nRows・あとから作る辞書）で足した訳も、前からある見出しを上書きしていない',
      J(overwrites(r.cnt)) + ' ' + J(r.log));
  }

  console.log('--- C. わざと重ねた写しで見つかる（試験が空振りしていない） ---');
  {
    const at = html.indexOf('\nI18N.htmlTouched = [];');
    check(at > 0, '差し込む場所（I18N.htmlTouched の前）がある');
    const bad = html.slice(0, at) + `
i18nRows(\`ライセンス：|License:|授權：|许可：|라이선스:|Licence :|Licencia:|Licença:\`);
Object.assign(I18N.ko, { "保存": "저장" , "重なりの試験の新しい見出し": "x" });
Object.assign(I18N.en, { "重なりの試験": "a", "重なりの試験": "b" });` + html.slice(at);
    const lit = literalDups(bad);
    check(J(lit.dups) === J(['en|重なりの試験']), '字句：1つの書き込みの中の重なりを見つける', J(lit.dups));
    const r = await runtimeOverwrites(browser, bad, 'bad.html');
    const want = ['en|ライセンス：', 'zhTW|ライセンス：', 'zhCN|ライセンス：', 'ko|ライセンス：', 'fr|ライセンス：', 'es|ライセンス：', 'pt|ライセンス：', 'ko|保存'];
    check(J(Object.keys(r.cnt).sort()) === J([...want].sort()),
      '実行中：W2 と同じ i18nRows の行（7言語）と、Object.assign で前からの見出しに書いたものを全部見つける（新しい見出しは見つけない）', J(overwrites(r.cnt)));
  }
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
