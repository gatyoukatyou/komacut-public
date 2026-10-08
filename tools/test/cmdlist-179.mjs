/** ヘルプの「操作コマンド一覧（AI用）」（#179）の試験。
 * 要望：「アプリ側に操作コマンド一覧（AI用）を設けてください。ショートカット一覧の下ぐらいにあればいいと思います」
 * A. 置き場所：ヘルプ・ショートカットの中で、ショートカット一覧の下・「閉じる」の上
 * B. 中身：describe と同じ（命令の並び・説明・引数・既定・消す条件）。手で書いた一覧ではない
 * C. 画面で一覧を作っても、操作の記録（log）に残らない。写しを返す
 * D. 「AI に渡す用にコピー」：Markdown。コピーできないときは欄に出して選ぶ。開き直すと元に戻る
 * E. 7言語：見出し・決まり文句だけ訳し、命令名・引数名・説明は原文のまま
 * F. 見た目：横にはみ出さない（広い画面・スマホ幅）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/cmdlist-179.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
import { VERBS, VERB_COUNT } from './lib/verbs.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

// 画面の一覧を読む（命令ごとに、名前・説明・消す印・消す条件・引数）
const readList = () => [...document.querySelectorAll('#cmd-list details.cmd')].map(d => {
  const s = d.querySelector('summary');
  return {
    verb: d.dataset.verb, name: s.querySelector('code').textContent, mark: !!s.querySelector('.cmd-mark'),
    summary: s.textContent,
    danger: [...d.querySelectorAll('p.cmd-danger:not(.cmd-none)')].map(p => p.textContent),
    none: [...d.querySelectorAll('p.cmd-none')].map(p => p.textContent),
    args: [...d.querySelectorAll('.cmd-args dt')].map(dt => dt.textContent),
    argText: [...d.querySelectorAll('.cmd-args dd')].map(dd => dd.textContent),
  };
});

try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- A. 置き場所 ---');
  await page.click('#help-open'); await nextFrames(page, 2);
  // 開いた直後の操作の記録（試験が describe を呼ぶ前）。開き直しでも残らないことを C で見る
  const logOpen = await page.evaluate(async () => (await KomaAPI.call('log', { limit: 200 })).entries.map(e => e.verb));
  const where = await page.evaluate(() => {
    const dlg = document.getElementById('help-dialog'), sec = document.getElementById('cmd-section');
    const kids = [...dlg.children], table = dlg.querySelector('table'), form = dlg.querySelector('form[method="dialog"]');
    const tb = table.getBoundingClientRect(), sb = sec.getBoundingClientRect();
    return { open: dlg.open, inDlg: dlg.contains(sec), after: kids.indexOf(sec) > kids.indexOf(table), before: kids.indexOf(sec) < kids.indexOf(form),
      below: sb.top >= tb.bottom - 1, title: document.getElementById('cmd-title').textContent,
      label: sec.getAttribute('aria-labelledby'), copy: document.getElementById('cmd-copy').textContent,
      howRows: [...document.querySelectorAll('#cmd-how dt')].map(x => x.textContent) };
  });
  check(where.open && where.inDlg && where.after && where.before && where.below, 'ヘルプの中で、ショートカット一覧の下・「閉じる」の上にある', JSON.stringify(where));
  check(where.title === '操作コマンド一覧（AI用）' && where.label === 'cmd-title' && where.copy === 'AI に渡す用にコピー', '見出し・コピーのボタン', JSON.stringify(where));
  check(JSON.stringify(where.howRows) === JSON.stringify(['アプリの中', 'MCP', 'CLI', '確かめるだけ', 'describe', '⚠']), '呼び方（アプリの中・MCP・CLI）・確かめ方・印の意味を書く', JSON.stringify(where.howRows));
  const how = await page.evaluate(() => document.getElementById('cmd-how').textContent);
  check(/KomaAPI\.call\('<verb>'/.test(how) && /ツール名は命令名と同じ/.test(how) && /koma call <verb>/.test(how) && /dryRun: true/.test(how) && /--dry-run/.test(how),
    '呼び方の中身：KomaAPI.call・MCP のツール名＝命令名・koma call・dryRun', how.slice(0, 200));

  console.log('--- B. 中身は describe と同じ ---');
  await page.evaluate(src => { window.__readList = eval('(' + src + ')'); }, readList.toString());
  const r = await page.evaluate(async () => ({ list: __readList(), desc: (await KomaAPI.call('describe')).commands, verbs: KomaAPI.verbs,
    fromApi: KomaAPI.commands() }));
  const names = r.list.map(x => x.name);
  check(JSON.stringify(names) === JSON.stringify(VERBS) && JSON.stringify(names) === JSON.stringify(r.verbs) && names.length === VERB_COUNT,
    `命令の並びは describe・KomaAPI.verbs・試験の正本（${VERB_COUNT}個）と同じ`, JSON.stringify(names));
  check(r.list.every(x => x.verb === x.name), '各行に命令名の印（data-verb）');
  check(JSON.stringify(r.fromApi) === JSON.stringify(r.desc), 'KomaAPI.commands() は describe の commands と同じ中身');
  const bad = [];
  for (const c of r.desc) {
    const row = r.list.find(x => x.name === c.name); if (!row) { bad.push(c.name + ':無い'); continue; }
    if (!row.summary.includes(c.doc)) bad.push(c.name + ':説明');
    if (JSON.stringify(row.args) !== JSON.stringify(Object.keys(c.args))) bad.push(c.name + ':引数名');
    Object.entries(c.args).forEach(([k, v], i) => { if (typeof v !== 'string' || !(row.argText[i] || '').startsWith(v)) bad.push(c.name + '.' + k + ':引数の説明'); });
    if (row.mark !== c.destructive || (row.danger.length === 1) !== c.destructive) bad.push(c.name + ':消す印');
    if (!Object.keys(c.args).length && row.none.join('') !== '引数なし') bad.push(c.name + ':引数なし');
  }
  check(bad.length === 0, '命令ごとに、説明・引数（順も）・消す印が describe のとおり。引数が無い命令は「引数なし」', JSON.stringify(bad));
  const row = n => r.list.find(x => x.name === n);
  check(row('pages').danger[0] === '⚠ 消す・置き換えることがある：action が "delete" / "deleteElement" のとき', '消す条件（値）：pages は action が delete / deleteElement のとき', row('pages').danger[0]);
  check(row('setPanel').danger[0] === '⚠ 消す・置き換えることがある：layers を渡したとき', '消す条件（渡したら）：setPanel は layers を渡したとき', row('setPanel').danger[0]);
  check(row('applyTemplate').danger[0] === '⚠ 消す・置き換えることがある：keepContent が false のとき'
    && row('applyTemplate').argText[row('applyTemplate').args.indexOf('keepContent')].endsWith('（既定：true）'),
    '真偽の値と既定：applyTemplate は keepContent が false のとき・既定 true', JSON.stringify(row('applyTemplate')));
  check(row('undo').danger[0] === '⚠ 消す・置き換えることがある' && row('applySpec').danger[0] === '⚠ 消す・置き換えることがある', '条件の無い命令（undo・applySpec）は印と一言だけ', JSON.stringify([row('undo').danger, row('applySpec').danger]));
  check(row('assets').argText[row('assets').args.indexOf('action')].endsWith('（既定："list"）'), '既定の値（文字）：assets の action は "list"', row('assets').argText[0]);
  check(!row('state').mark && !row('log').mark && !row('describe').mark, '消さない命令には印を付けない');
  // 条件の組み合わせ（配列の要素どうしは「または」、要素の中は「かつ」。AGENTS.md の destructiveIf の約束）。今の命令には無いが、足したときに読める形
  const multi = await page.evaluate(() => cmdWhenText({ destructive: true, destructiveIf: [{ a: ['x'], b: ['*'] }, { c: [1] }] }));
  check(multi === '消す・置き換えることがある：a が "x" のとき、かつ b を渡したとき、または c が 1 のとき', '条件の組み合わせ：要素の中は「かつ」、要素どうしは「または」', multi);
  // 選択肢（oneOf）の引数も、describe では "'add'|'set'（注記）" の文字になっている。その文字のまま出す
  check(row('balloon').argText[0] === "'add'|'set'|'delete'（必須）", "選択肢の引数は describe の文字のまま（balloon の action）", row('balloon').argText[0]);

  console.log('--- C. 記録に残さない・写し ---');
  const c = await page.evaluate(async () => {
    const n0 = (await KomaAPI.call('log', { limit: 200 })).entries.length;
    document.querySelector('#help-dialog form button').click(); document.getElementById('help-open').click();
    const l = (await KomaAPI.call('log', { limit: 200 })).entries;
    const a = KomaAPI.commands(); a[0].doc = '書き換え'; a.find(x => x.name === 'state').args.detail = 'x';
    const d = (await KomaAPI.call('describe')).commands;
    return { n0, n: l.length, last: l.at(-1).verb, doc: d[0].doc, arg: d.find(x => x.name === 'state').args.detail };
  });
  check(JSON.stringify(logOpen) === '[]' && c.n === c.n0 + 1 && c.last === 'log', 'ヘルプを開いて一覧を作っても、操作の記録（log）に残らない（開き直しても）', JSON.stringify({ logOpen, c }));
  check(c.doc !== '書き換え' && c.arg !== 'x', 'KomaAPI.commands() は写しを返す（書き換えても describe は変わらない）', JSON.stringify(c));

  console.log('--- D. コピー ---');
  await page.evaluate(() => { window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = t; } } }); });
  await page.click('#cmd-copy'); await nextFrames(page, 2);
  const d1 = await page.evaluate(() => ({ md: window.__copied, msg: document.getElementById('cmd-msg').textContent, hidden: document.getElementById('cmd-text').hidden,
    ver: APP_VERSION }));
  const desc = r.desc;
  const lines = (d1.md || '').split('\n');
  const miss = [];
  for (const cm of desc) {
    const h = lines.indexOf(`## ${cm.name}${cm.destructive ? ' ⚠' : ''}`); if (h < 0) { miss.push(cm.name); continue; }
    if (lines[h + 2] !== cm.doc) miss.push(cm.name + ':説明');
    for (const k of Object.keys(cm.args)) if (!lines.some(x => x.startsWith('- `' + k + '`: '))) miss.push(cm.name + '.' + k);
  }
  check(!!d1.md && lines[0] === '# Komacut: 操作コマンド一覧（AI用）' && lines.includes('- アプリの版: ' + d1.ver), 'コピーの中身：Markdown の見出しとアプリの版', lines.slice(0, 3).join(' / '));
  check(miss.length === 0, 'コピーの中身：すべての命令（見出し・説明）と引数', JSON.stringify(miss));
  check(lines.includes('- MCP: ツール名は命令名と同じ。引数も同じ形で渡す') && lines.includes("- アプリの中: `await KomaAPI.call('<verb>', { … })`")
    && lines.includes('- ⚠ 消す・置き換えることがある：action が "delete" のとき') && lines.some(x => x.startsWith('- `keepContent`: ') && x.endsWith('（既定：true）')),
    'コピーの中身：呼び方（MCP のツール名）・消す条件・既定', JSON.stringify(lines.filter(x => /MCP|アプリの中|"delete" のとき/.test(x)).slice(0, 4)));
  check(!lines.some(x => /説明はアプリが持つ日本語のまま/.test(x)), '日本語の画面では「説明は日本語のまま」の注記を出さない');
  check(d1.msg === 'コピーしました。AI との会話に貼り付けてください' && d1.hidden, 'コピーできたら知らせ、欄は出さない', JSON.stringify([d1.msg, d1.hidden]));
  // コピーできない環境（権限なし・古いブラウザ）
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } }); });
  await page.click('#cmd-copy'); await nextFrames(page, 2);
  const d2 = await page.evaluate(() => { const t = document.getElementById('cmd-text');
    return { hidden: t.hidden, same: t.value === commandMarkdown(), sel: [t.selectionStart, t.selectionEnd, t.value.length], focus: document.activeElement === t,
      msg: document.getElementById('cmd-msg').textContent, h: t.getBoundingClientRect().height }; });
  check(!d2.hidden && d2.same && d2.sel[0] === 0 && d2.sel[1] === d2.sel[2] && d2.focus && d2.h > 50, 'コピーできないときは、同じ中身を欄に出して選んだ状態にする', JSON.stringify(d2));
  check(d2.msg === 'コピーできませんでした。下の欄を選んでコピーしてください', 'コピーできないと知らせる', d2.msg);
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }); });
  await page.click('#cmd-copy'); await nextFrames(page, 2);
  check(await page.evaluate(() => !document.getElementById('cmd-text').hidden), 'クリップボードの仕組みが無いブラウザでも、欄に出す');
  await page.evaluate(() => document.querySelector('#help-dialog form button').click()); await nextFrames(page, 2);
  await page.click('#help-open'); await nextFrames(page, 2);
  const d3 = await page.evaluate(() => ({ hidden: document.getElementById('cmd-text').hidden, msg: document.getElementById('cmd-msg').textContent,
    n: document.querySelectorAll('#cmd-list details.cmd').length }));
  check(d3.hidden && d3.msg === '' && d3.n === VERB_COUNT, '開き直すと、欄と知らせは消え、一覧は作り直しても1組だけ', JSON.stringify(d3));
  await page.evaluate(() => document.querySelector('#help-dialog form button').click());

  console.log('--- E. 7言語 ---');
  const KANA = /[ぁ-んァ-ヶー]/;
  // 決まり文句（t で訳すもの）。英語以外は、英語と違う＝その言語の訳がある（英語に落ちていない）ことも見る
  const phrases = () => { const list = __readList(), how = [...document.querySelectorAll('#cmd-how dt,#cmd-how dd')].map(x => x.textContent),
      at = (n, i) => list.find(x => x.name === n), argOf = (n, k) => at(n).argText[at(n).args.indexOf(k)];
    return { title: document.getElementById('cmd-title').textContent, copy: document.getElementById('cmd-copy').textContent,
      intro: document.getElementById('cmd-section').querySelector('p').textContent, note: document.querySelector('#cmd-how p.hint')?.textContent || '',
      aria: document.getElementById('cmd-text').getAttribute('aria-label'), app: how[0], mcp: how[3], check: how[6], checkHow: how[7], desc: how[9], mark: how[11],
      pages: at('pages').danger[0], setPanel: at('setPanel').danger[0], undo: at('undo').danger[0], none: at('describe').none[0],
      def: argOf('applyTemplate', 'keepContent').replace('boolean（既定 true）', ''), ver: commandMarkdown().split('\n')[2].split(':')[0],
      multi: cmdWhenText({ destructive: true, destructiveIf: [{ a: ['x'], b: ['*'] }, { c: [1] }] }) }; };
  // コピーの知らせ（できた・できない）
  const copyMsgs = async () => { const msg = () => document.getElementById('cmd-msg').textContent, tick = () => new Promise(r => setTimeout(r, 0));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
    document.getElementById('cmd-copy').click(); await tick(); const ok = msg();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } });
    document.getElementById('cmd-copy').click(); await tick(); await tick(); return { copied: ok, notCopied: msg() }; };
  await page.evaluate(src => { window.__phrases = eval('(' + src + ')'); }, phrases.toString());
  let enPh = null;
  // 訳のキーの単位でも見る：この機能が使う決まり文句（t('…') と、節の見出し・説明・ボタン）が、7言語どの辞書にもある
  const tpl = fs.readFileSync(path.join(root, 'src', 'studio.template.html'), 'utf8');
  const code = tpl.slice(tpl.indexOf('/* 操作コマンド一覧（AI用・#179）。KomaAPI'), tpl.indexOf('function initUsability(){'));
  const html = tpl.slice(tpl.indexOf('<section id="cmd-section"'), tpl.indexOf('</section>', tpl.indexOf('<section id="cmd-section"')));
  const keys = [...new Set([...code.matchAll(/\bt\('((?:[^'\\]|\\.)*)'\)/g)].map(m => m[1])
    .concat([...html.matchAll(/<(?:h3|p|button)[^>]*>([^<]+)</g)].map(m => m[1].trim())))];
  check(keys.length >= 20 && keys.includes('{arg} が {vals} のとき') && keys.includes('AI に渡す用にコピー'), '決まり文句のキーを実装から拾えている', String(keys.length));
  const missing = await page.evaluate(ks => { const out = {};
    for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) { setLang(l); const d = I18N.dict(); const m = ks.filter(k => d[k] == null); if (m.length) out[l] = m; }
    setLang('ja'); return out; }, keys);
  check(Object.keys(missing).length === 0, '決まり文句のキーは、7言語どの辞書にもある（英語に落ちない）', JSON.stringify(missing));
  for (const lang of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) {
    await page.evaluate(l => setLang(l), lang);
    await page.click('#help-open'); await nextFrames(page, 3);
    const e = await page.evaluate(() => { const list = __readList(), sec = document.getElementById('cmd-section');
      return { title: document.getElementById('cmd-title').textContent, copy: document.getElementById('cmd-copy').textContent,
        intro: sec.querySelector('p').textContent, how: [...document.querySelectorAll('#cmd-how dt,#cmd-how dd')].map(x => x.textContent),
        note: document.querySelector('#cmd-how p.hint')?.textContent || '', aria: document.getElementById('cmd-text').getAttribute('aria-label'),
        names: list.map(x => x.name), args: list.flatMap(x => x.args), danger: list.flatMap(x => x.danger.concat(x.none)),
        pages: list.find(x => x.name === 'pages').danger[0], md: commandMarkdown().split('\n').slice(0, 12) }; });
    const fixed = [e.title, e.copy, e.intro, e.note, e.aria, ...e.how, ...e.danger, ...e.md.filter(x => !/^## |^- `/.test(x))];
    const leak = fixed.filter(x => KANA.test(x));
    check(leak.length === 0 && e.note !== '', `${lang}: 見出し・説明・呼び方・消す条件・コピーの決まり文句が訳され、「説明は日本語のまま」の注記が出る`, JSON.stringify(leak.slice(0, 3)));
    check(JSON.stringify(e.names) === JSON.stringify(VERBS) && JSON.stringify(e.args) === JSON.stringify(r.list.flatMap(x => x.args)),
      `${lang}: 命令名・引数名は英字のまま`);
    check(/"delete" \/ "deleteElement"/.test(e.pages) && /\baction\b/.test(e.pages), `${lang}: 消す条件の引数名・値は原文のまま`, e.pages);
    const ph = { ...(await page.evaluate(() => __phrases())), ...(await page.evaluate(`(${copyMsgs.toString()})()`)) };
    check(!KANA.test(ph.copied + ph.notCopied + ph.multi) && ph.copied && ph.notCopied, `${lang}: コピーの知らせ・条件の組み合わせも訳される`, JSON.stringify([ph.copied, ph.notCopied, ph.multi]));
    if (lang === 'en') enPh = ph;
    else { const same = Object.keys(ph).filter(k => !ph[k] || ph[k] === enPh[k]);
      check(same.length === 0, `${lang}: 決まり文句はどれもその言語の訳（英語に落ちていない）`, JSON.stringify(same.map(k => [k, ph[k]]))); }
    const docs = await page.evaluate(() => __readList().map(x => x.summary));
    check(r.desc.every((cm, i) => docs[i].includes(cm.doc)), `${lang}: 命令の説明は原文のまま（途中で訳されて崩れない）`);
    if (lang === 'en') check(e.title === 'Command list for AI' && e.copy === 'Copy for AI' && e.md[0] === '# Komacut: Command list for AI'
      && e.pages === '⚠ May delete or replace content: when action is "delete" / "deleteElement"', 'en: 見出し・ボタン・コピーの見出し・消す条件の文', JSON.stringify([e.title, e.copy, e.md[0], e.pages]));
    await page.evaluate(() => document.querySelector('#help-dialog form button').click());
  }
  await page.evaluate(() => setLang('ja'));
  await page.click('#help-open'); await nextFrames(page, 2);
  const back = await page.evaluate(() => ({ title: document.getElementById('cmd-title').textContent, copy: document.getElementById('cmd-copy').textContent,
    note: !!document.querySelector('#cmd-how p.hint'), how: document.querySelector('#cmd-how dt').textContent }));
  check(back.title === '操作コマンド一覧（AI用）' && back.copy === 'AI に渡す用にコピー' && !back.note && back.how === 'アプリの中', '日本語に戻すと元の文に戻る', JSON.stringify(back));

  console.log('--- F. 見た目 ---');
  const wide = await page.evaluate(() => { document.querySelectorAll('#cmd-list details.cmd').forEach(d => { d.open = true; });
    const dlg = document.getElementById('help-dialog'); return { sw: dlg.scrollWidth, cw: dlg.clientWidth }; });
  check(wide.sw <= wide.cw, '広い画面：すべて開いても横にはみ出さない', JSON.stringify(wide));
  await page.setViewportSize({ width: 390, height: 800 }); await nextFrames(page, 3);
  const narrow = await page.evaluate(() => { const dlg = document.getElementById('help-dialog'), b = dlg.getBoundingClientRect();
    return { sw: dlg.scrollWidth, cw: dlg.clientWidth, left: b.left, right: b.right, vw: innerWidth }; });
  check(narrow.sw <= narrow.cw && narrow.left >= 0 && narrow.right <= narrow.vw, 'スマホ幅：すべて開いても横にはみ出さない（長いコードも折り返す）', JSON.stringify(narrow));

  console.log('--- G. 命令は増やしていない ---');
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check(/server\.registerTool\(verb,/.test(mcp), 'MCP のツール名は命令名そのもの（一覧の「ツール名は命令名と同じ」の根拠）');
  check(r.verbs.length === VERB_COUNT, '命令の数は変えていない（一覧は describe を画面に出すだけ）', String(r.verbs.length));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
