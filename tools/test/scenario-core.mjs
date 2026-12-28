/**
 * シナリオ（docs/scenario/design.md）の core 部分の試験。ブラウザを使わない。
 *
 *   1. normalizeScenario：正しい入力はそのまま通る。入力は書き換えない。文章も行も無ければ null
 *   2. 不正な入力は理由つきで断る（文章の長さ・行数・コマ数・要約・コマ割り・ページ・重複・知らない項目・指紋）
 *   3. 保存データ用（lenient）：長すぎる文章は切り、壊れた行は捨て、無いページへの結びは外す。断らない
 *   4. 指紋の引き継ぎ：命令で表を入れ替えるとき、同じページに結んだ行は作ったときの指紋を引き継ぐ。入力からは受け取らない
 *   5. 状態：none（ト書き・台詞はまだ）／made（組み立て済み）／edited（表を直した）／hand（手で書いた）
 *   6. 「表からページを作る」の段取り：空のページに順に結ぶ・足りない分を足す・中身のあるページは変えない・行を選べる・コマ割りが無ければ断る
 *   7. 見出し（scenarioToc）：印の決まり・範囲・同じ名前の番目。描く範囲の検査
 *   8. ストーリーを書き換えたときの描く範囲（scenarioScopeFollow）：そのまま／名前だけ変えた／消した／同じ名前が2つ
 *   9. 行を動かす段取り（scenarioMovePlan）
 *  10. ページの並び（scenarioLayoutPlan の order）：足すページ・結ぶ空のページを、行の並びに合う位置に置く
 *  11. シナリオの AI（S3）の core：描く範囲の文と背景（scenarioScopeText）、かたまりへの分け方（scenarioChunks）、
 *      表の案の検査（途中で切らずに案ごと断る）と理由の文、あらすじの保存の検査、演出意図も「手で書いた」の指紋に入る、指示文の中身
 *
 * 使い方: node tools/test/scenario-core.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const J = JSON.stringify;
const L = C.SCENARIO_LIMITS;
const tplOf = id => C.TEMPLATES.find(t => t.id === id);
const page = (id, tpl, fill = {}) => ({ id, tpl, panels:tplOf(tpl).panels.map((_, i) => ({ id:`${id}p${i}`, layers:[], prompt:'', ...(fill.panels || {}) })), objects:fill.objects || [], pageLayers:fill.pageLayers || [] });
const opt = { shape:'v', pageIds:['pg1', 'pg2'] };

console.log('--- 1. 正しい入力 ---');
{
  const input = { story:'朝の話', pages:[{ pageId:'pg1', summary:'二度寝', panels:4, template:'v4ochi' }, { summary:'会社', panels:5 }, { panels:3 }] };
  const before = J(input), r = C.normalizeScenario(input, opt);
  check(r.ok && J(r.scenario) === J({ story:'朝の話', pages:[{ pageId:'pg1', summary:'二度寝', panels:4, template:'v4ochi' }, { pageId:null, summary:'会社', panels:5 }, { pageId:null, summary:'', panels:3 }] }), '行は pageId・summary・panels（・template）にそろう', J(r));
  check(J(input) === before, '入力は書き換えない');
  check(C.normalizeScenario(undefined, opt).scenario === null && C.normalizeScenario(null, opt).scenario === null, '無ければシナリオなし（null）');
  check(C.normalizeScenario({ story:'', pages:[] }, opt).scenario === null, '文章も行も空ならシナリオなし（null）');
  check(C.normalizeScenario({ story:'x' }, opt).scenario.pages.length === 0 && C.normalizeScenario({ pages:[{ panels:1 }] }, opt).scenario.story === '', '文章だけ・表だけでも持てる');
  check(C.normalizeScenario({ story:'あ'.repeat(L.story), pages:Array.from({ length:L.rows }, () => ({ panels:L.panels, summary:'あ'.repeat(L.summary) })) }, opt).ok, '上限ちょうどは通る');
  const view = C.normalizeScenario({ pages:[{ row:1, page:1, status:'none', pageId:'pg1', summary:'a', panels:4 }] }, opt);
  check(view.ok && J(view.scenario.pages[0]) === J({ pageId:'pg1', summary:'a', panels:4 }), 'state が返す読み取り専用の項目（row・page・status）は受け取って捨てる', J(view));
}

console.log('--- 2. 不正な入力は断る ---');
{
  const cases = [
    ['BAD_SCENARIO', 'text'], ['BAD_SCENARIO', []], ['BAD_SCENARIO', { pages:'x' }],
    ['BAD_SCENARIO', { pages:Array.from({ length:L.rows + 1 }, () => ({ panels:4 })) }],
    ['BAD_STORY', { story:42 }], ['BAD_STORY', { story:'あ'.repeat(L.story + 1) }],
    ['BAD_SCENARIO', { pages:[null] }], ['BAD_SCENARIO', { pages:[{ panels:4, title:'x' }] }],
    ['BAD_PANELS', { pages:[{ summary:'a' }] }], ['BAD_PANELS', { pages:[{ panels:0 }] }], ['BAD_PANELS', { pages:[{ panels:L.panels + 1 }] }], ['BAD_PANELS', { pages:[{ panels:2.5 }] }], ['BAD_PANELS', { pages:[{ panels:'4' }] }],
    ['BAD_SUMMARY', { pages:[{ panels:4, summary:1 }] }], ['BAD_SUMMARY', { pages:[{ panels:4, summary:'あ'.repeat(L.summary + 1) }] }],
    ['BAD_TEMPLATE', { pages:[{ panels:4, template:'nope' }] }], ['BAD_TEMPLATE', { pages:[{ panels:3, template:'v4' }] }], ['BAD_TEMPLATE', { pages:[{ panels:4, template:'sp4' }] }], ['BAD_TEMPLATE', { pages:[{ panels:4, template:7 }] }],
    ['PAGE_NOT_FOUND', { pages:[{ panels:4, pageId:'pg9' }] }], ['PAGE_NOT_FOUND', { pages:[{ panels:4, pageId:5 }] }],
    ['DUP_PAGE', { pages:[{ panels:4, pageId:'pg1' }, { panels:4, pageId:'pg1' }] }],
    ['BAD_SCENARIO', { pages:[{ panels:4, pageId:'pg1', madeFrom:'0123abcd', madeContent:'0123abcd' }] }],
  ];
  const got = cases.map(([, input]) => C.normalizeScenario(input, opt));
  check(got.every((r, i) => !r.ok && r.code === cases[i][0] && typeof r.message === 'string' && r.message), '理由つきで断る', J(got.map((r, i) => [cases[i][0], r.code])));
  const marks = [{ madeFrom:'xyz', madeContent:'0123abcd' }, { madeFrom:'0123abcd' }, { madeContent:'0123abcd' }, { madeFrom:'0123ABCD', madeContent:'0123abcd' }]
    .map(m => C.normalizeScenario({ pages:[{ panels:4, pageId:'pg1', ...m }] }, { ...opt, marks:true }));
  check(marks.every(r => !r.ok && r.code === 'BAD_SCENARIO'), '指紋は8桁の組でなければ断る（仕様・保存データから受け取るとき）', J(marks));
}

console.log('--- 3. 保存データ用（lenient）は断らずに直す ---');
{
  const soft = { ...opt, lenient:true, marks:true };
  const r = C.normalizeScenario({ story:'あ'.repeat(L.story + 5), pages:[
    { pageId:'pg1', summary:'a', panels:4, madeFrom:'0123abcd', madeContent:'89abcdef' },
    null, { panels:99 }, { panels:4, summary:7 },
    { pageId:'gone', summary:'b', panels:3, madeFrom:'0123abcd', madeContent:'89abcdef' },
    { pageId:'pg1', summary:'c', panels:5 },
    { pageId:'pg2', summary:'d', panels:4, madeFrom:'bad', madeContent:'89abcdef' },
    { summary:'e', panels:4, template:'nope' } ] }, soft);
  check(r.ok && r.scenario.story.length === L.story, '長すぎる文章は上限で切る');
  check(J(r.scenario.pages) === J([
    { pageId:'pg1', summary:'a', panels:4, madeFrom:'0123abcd', madeContent:'89abcdef' },
    { pageId:null, summary:'b', panels:3 }, { pageId:null, summary:'c', panels:5 }, { pageId:null, summary:'d', panels:4 } ]),
    '壊れた行は捨て、無いページ・重複・壊れた指紋の結びは外す（行は残す）', J(r.scenario.pages));
  check(['x', [], 3, { pages:'x', story:9 }].every(v => { const q = C.normalizeScenario(v, soft); return q.ok && q.scenario === null; }), '形が違うものは「シナリオなし」として開く');
}

console.log('--- 4. 指紋の引き継ぎ ---');
{
  const prev = { story:'', pages:[{ pageId:'pg1', summary:'a', panels:4, madeFrom:'0123abcd', madeContent:'89abcdef' }, { pageId:null, summary:'b', panels:3 }] };
  const r = C.normalizeScenario({ pages:[{ summary:'新しい行', panels:2 }, { pageId:'pg1', summary:'直した', panels:4 }, { pageId:'pg2', summary:'b', panels:3 }] }, { ...opt, prev });
  check(r.ok && r.scenario.pages[1].madeFrom === '0123abcd' && r.scenario.pages[1].madeContent === '89abcdef', '同じページに結んだ行は、並べ替えても指紋を引き継ぐ', J(r));
  check(r.ok && !('madeFrom' in r.scenario.pages[0]) && !('madeFrom' in r.scenario.pages[2]), '新しい行・新しく結んだ行には指紋が無い');
  const off = C.normalizeScenario({ pages:[{ summary:'a', panels:4 }] }, { ...opt, prev });
  check(off.ok && !('madeFrom' in off.scenario.pages[0]), '結びを外した行には指紋が残らない');
}

console.log('--- 5. 状態 ---');
{
  const empty = page('pg1', 'v4'), row = { pageId:'pg1', summary:'二度寝', panels:4 };
  check(C.scenarioPageEmpty(empty), 'コマだけのページは空');
  check(!C.scenarioPageEmpty(page('a', 'v4', { objects:[{ text:'x' }] })) && !C.scenarioPageEmpty(page('a', 'v4', { pageLayers:[{ kind:'image' }] })) &&
        !C.scenarioPageEmpty(page('a', 'v4', { panels:{ prompt:'朝' } })) && !C.scenarioPageEmpty(page('a', 'v4', { panels:{ layers:[{ kind:'figure' }] } })) &&
        !C.scenarioPageEmpty(page('a', 'v4', { panels:{ cast:[{ prompt:'x' }] } })), '吹き出し・ページの層・ト書き・コマの層・人物のどれかがあれば空ではない');
  check(C.scenarioPageEmpty(page('a', 'v4', { panels:{ prompt:'  \n' } })), '空白だけのト書きは空の扱い');
  check(C.scenarioRowStatus({ ...row, pageId:null }, null) === 'none' && C.scenarioRowStatus(row, undefined) === 'none', 'ページが無い行は未作成');
  check(C.scenarioRowStatus(row, empty) === 'none', '空のページに結んだだけの行は未作成');
  const made = page('pg1', 'v4', { panels:{ prompt:'朝の部屋' }, objects:[{ panel:0, type:'bubble', text:'ねむい' }, { panel:1, type:'text', text:'翌朝' }] });
  check(C.scenarioRowStatus(row, made) === 'hand', '中身のあるページを結んだだけの行は「手で直した」');
  const done = { ...row, madeFrom:C.scenarioRowKey(row), madeContent:C.scenarioContentKey(made) };
  check(C.scenarioRowStatus(done, made) === 'made', '作ったときのままなら作成済み');
  check(['summary', 'panels', 'template'].every(k => C.scenarioRowStatus({ ...done, [k]:k === 'panels' ? 5 : 'v4ochi' }, made) === 'edited'), '要約・コマ数・コマ割りのどれかを変えたら「表を直した」');
  const swapped = { ...made, objects:[made.objects[1], made.objects[0]] };
  check(C.scenarioRowStatus(done, swapped) === 'made', '吹き出しの並び順が変わっただけでは変わらない');
  const edits = [
    { ...made, panels:made.panels.map((p, i) => i ? p : { ...p, prompt:'夜の部屋' }) },
    { ...made, objects:[{ ...made.objects[0], text:'おきた' }, made.objects[1]] },
    { ...made, objects:[made.objects[0]] },
    { ...made, objects:[{ ...made.objects[0], panel:2 }, made.objects[1]] },
    { ...made, tpl:'v4ochi' }, { ...made, panels:made.panels.slice(0, 3) } ];
  check(edits.every(pg => C.scenarioRowStatus(done, pg) === 'hand'), 'ト書き・台詞・台詞のコマ・コマ割りを変えたら「手で直した」', J(edits.map(pg => C.scenarioRowStatus(done, pg))));
  check(C.scenarioRowStatus({ ...done, summary:'別の要約' }, edits[0]) === 'hand', '表もページも変えたら「手で直した」が勝つ（断りなく上書きしない側）');
}

console.log('--- 6. 表からページを作る段取り ---');
{
  const rows = n => ({ story:'', pages:n.map(x => (typeof x === 'number' ? { pageId:null, summary:'', panels:x } : x)) });
  const kinds = r => r.ops.map(o => [o.row, o.kind, o.pageId || null, o.template || null]);
  const blank = C.scenarioLayoutPlan(rows([4, 3, 5]), [page('pg1', 'v4')], 'v');
  check(blank.ok && J(kinds(blank)) === J([[0, 'bind', 'pg1', null], [1, 'add', null, 'v3'], [2, 'add', null, 'v5']]) && J(blank.kept) === '[]',
    '空の1ページは1行目に結び（コマ数が合うのでコマ割りは変えない）、残りは足す', J(blank));
  const retpl = C.scenarioLayoutPlan(rows([3]), [page('pg1', 'v4')], 'v');
  check(retpl.ok && J(kinds(retpl)) === J([[0, 'bind', 'pg1', 'v3']]), 'コマ数が違う空のページにはコマ割りを当てる', J(retpl));
  const full = page('pg1', 'v4', { objects:[{ text:'x' }] });
  const mixed = C.scenarioLayoutPlan(rows([4, 4]), [full, page('pg2', 'v3'), page('pg3', 'v4', { panels:{ prompt:'朝' } })], 'v');
  check(mixed.ok && J(kinds(mixed)) === J([[0, 'bind', 'pg2', 'v4'], [1, 'add', null, 'v4']]) && J(mixed.kept) === J(['pg1', 'pg3']),
    '中身のあるページは飛ばして残し、空のページだけ結ぶ', J(mixed));
  const again = C.scenarioLayoutPlan(rows([{ pageId:'pg1', summary:'', panels:4 }, { pageId:'pg2', summary:'', panels:5 }, { pageId:'pg3', summary:'', panels:3, template:'v3big' }, 4]),
    [full, page('pg2', 'v3'), page('pg3', 'v3'), page('pg4', 'v4')], 'v');
  check(again.ok && J(kinds(again)) === J([[0, 'keep', 'pg1', null], [1, 'retpl', 'pg2', 'v5'], [2, 'retpl', 'pg3', 'v3big'], [3, 'bind', 'pg4', null]]) && J(again.kept) === '[]',
    '結んである行：中身があれば変えない・空で行と違えば当て直す（コマ割りの指定も見る）', J(again));
  const same = C.scenarioLayoutPlan(rows([{ pageId:'pg2', summary:'', panels:3 }]), [full, page('pg2', 'v3')], 'v');
  check(same.ok && J(kinds(same)) === J([[0, 'same', 'pg2', null]]) && J(same.kept) === J(['pg1']), '結んであって行と同じ空のページは何もしない', J(same));
  const pick = C.scenarioLayoutPlan(rows([4, 3, 5]), [page('pg1', 'v4')], 'v', [3]);
  check(pick.ok && J(kinds(pick)) === J([[2, 'bind', 'pg1', 'v5']]), 'rows で行を選べる（選んだ行だけ結ぶ）', J(pick));
  const reserved = C.scenarioLayoutPlan(rows([4, { pageId:'pg1', summary:'', panels:4 }]), [page('pg1', 'v4')], 'v', [1]);
  check(reserved.ok && J(kinds(reserved)) === J([[0, 'add', null, 'v4']]), 'ほかの行が結んでいる空のページは取らない', J(reserved));
  check(C.scenarioLayoutPlan(null, [page('pg1', 'v4')], 'v').code === 'NO_SCENARIO' && C.scenarioLayoutPlan({ story:'x', pages:[] }, [], 'v').code === 'NO_SCENARIO', '表が無ければ NO_SCENARIO');
  check([[], 'x', [0], [4], [1, 1], [1.5]].every(v => C.scenarioLayoutPlan(rows([4, 3, 5]), [page('pg1', 'v4')], 'v', v).code === 'BAD_ROWS'), 'rows が不正なら BAD_ROWS');
  const none = C.scenarioLayoutPlan(rows([4, 9, 8]), [page('pg1', 'v4')], 'v');
  check(!none.ok && none.code === 'NO_TEMPLATE' && /行 2, 3/.test(none.message) && /1 \/ 2 \/ 3/.test(none.hint), 'そのコマ数のコマ割りが無い行は、行番号と使えるコマ数を添えて断る', J(none));
  const shapes = Object.keys(C.PAGES).map(s => [s, [1, 2, 3, 4].every(n => C.scenarioTemplate(s, n))]);
  check(shapes.every(x => x[1]), 'どのページ形式にも 1〜4 コマのコマ割りがある', J(shapes));
}

console.log('--- 7. 見出し ---');
{
  const text = ['まえがきの文', '# 大筋', '全体の話', '##　第1章', '### 第1話  ', 'あ', '＃＃＃ 第2話', 'い', '## 第2章', '### 第1話', 'う',
    '#### 4つは文', '#空白が無い', '# ', '文の途中の # は文', ' # 行頭が空白', '###\t第3話'].join('\n');
  const toc = C.scenarioToc(text), at = t => text.indexOf(t);
  check(J(toc.map(h => [h.level, h.title, h.line, h.nth, h.under.join('>')])) === J([[1, '大筋', 2, 0, ''], [2, '第1章', 4, 0, '大筋'], [3, '第1話', 5, 0, '大筋>第1章'], [3, '第2話', 7, 0, '大筋>第1章'], [2, '第2章', 9, 0, '大筋'], [3, '第1話', 10, 0, '大筋>第2章']]),
    '# 1〜3個＋空白＋名前が見出し。全角の ＃ と全角の空白も同じ。名前の後ろの空白は除く。4つ以上・空白なし・名前なし・行の途中・行頭の空白・タブは文', J(toc));
  check(J(toc.map(h => [h.start, h.end])) === J([[at('# 大筋'), text.length], [at('##　第1章'), at('## 第2章')], [at('### 第1話  '), at('＃＃＃ 第2話')],
    [at('＃＃＃ 第2話'), at('## 第2章')], [at('## 第2章'), text.length], [at('### 第1話\nう'), text.length]]),
    '範囲は、その行から、同じ段か上の段の次の見出しの直前まで（下の段を含む。無ければ文書の終わり）', J(toc.map(h => [h.start, h.end])));
  check(J(C.scenarioToc('')) === '[]' && J(C.scenarioToc(null)) === '[]' && J(C.scenarioToc('見出しの無い文\n続き')) === '[]', '見出しの無い文書は、空の目次');
  check(J(C.scenarioToc('### 話\r\n文\r\n# 大筋\r\n### 話\n### 話\n## 章\n### 話').map(h => [h.level, h.title, h.line, h.under.join('>'), h.nth])) === J([[3, '話', 1, '', 0], [1, '大筋', 3, '', 0], [3, '話', 4, '大筋', 0], [3, '話', 5, '大筋', 1], [2, '章', 6, '大筋', 0], [3, '話', 7, '大筋>章', 0]]),
    '段を飛ばしてもよい（上の見出しは、ある段だけ）。行末が CRLF でも名前に混ざらない。番目は、同じ上の見出しの中で数える');
  const u1 = ['大筋', '第1章'], u2 = ['大筋', '第2章'];
  check(C.scenarioScopeAt(toc, { level:3, title:'第1話', under:u2, nth:0 }) === 5 && C.scenarioScopeAt(toc, { level:3, title:'第1話', under:u1, nth:0 }) === 2 && C.scenarioScopeAt(toc, { level:3, title:'第1話', under:u2, nth:1 }) === -1 &&
    C.scenarioScopeAt(toc, { level:3, title:'第1話', under:['大筋'], nth:0 }) === -1 && C.scenarioScopeAt(toc, { level:2, title:'第1話', under:['大筋'], nth:0 }) === -1, '描く範囲は「段・名前・上の見出しの名前・番目」で探す');
  const many = Array.from({ length:12000 }, (_, i) => '# ' + (i % 7)).join('\n'), t0 = Date.now(), big = C.scenarioToc(many);
  check(big.length === 12000 && big[11999].nth === Math.floor(11999 / 7) && big[11999].under.length === 0 && Date.now() - t0 < 500, '見出しが多くても遅くならない（上限いっぱいの文書）', Date.now() - t0);
  const sc = v => C.normalizeScenario({ story:'x', scope:v }, opt);
  check(J(sc({ level:2, title:'第1章', under:['大筋'], nth:0, extra:1 }).scenario.scope) === J({ level:2, title:'第1章', under:['大筋'], nth:0 }) && !('scope' in sc(null).scenario) && !('scope' in sc(undefined).scenario), '描く範囲を持てる（余計な項目は捨てる）。無ければ項目を持たない');
  const bads = [{ level:0, title:'a', nth:0 }, { level:4, title:'a', nth:0 }, { level:1, title:'', nth:0 }, { level:1, title:5, nth:0 }, { level:1, title:'a', nth:-1 }, { level:1, title:'a', nth:1.5 }, { level:1, title:'a' }]
    .map(v => ({ under:[], ...v })).concat([{ level:1, title:'a', nth:0 }, { level:1, title:'a', nth:0, under:['上'] }, { level:3, title:'a', nth:0, under:['上', ''] }, { level:3, title:'a', nth:0, under:'上' }, 'x', 3]);
  check(bads.every(v => sc(v).code === 'BAD_SCOPE'), '形のおかしい描く範囲は断る', J(bads.map(v => sc(v).code)));
  check(bads.every(v => { const r = C.normalizeScenario({ story:'x', scope:v }, { ...opt, lenient:true }); return r.ok && !('scope' in r.scenario); }), '保存データなら、範囲だけ外して開く');
  check(C.normalizeScenario({ story:'', pages:[], scope:{ level:1, title:'a', under:[], nth:0 } }, opt).scenario === null, '文章も表も無ければ、範囲があってもシナリオなし');
}

console.log('--- 8. 書き換えたときの描く範囲 ---');
{
  const base = '# 大筋\n## 第1章\n### 第1話\nあ\n### 第2話\nい\n## 第2章\n### 第1話\nう', F = C.scenarioScopeFollow;
  const s1 = { level:3, title:'第1話', under:['大筋', '第1章'], nth:0 }, s2 = { level:3, title:'第1話', under:['大筋', '第2章'], nth:0 };
  const at = (text, sc) => C.scenarioScopeAt(C.scenarioToc(text), sc);
  check(F(null, base, base + '\n# 追加') === null, '範囲が無ければ無いまま');
  check(J(F(s1, base, base.replace('あ', 'あああ'))) === J(s1), '文だけ変えたら、そのまま');
  check(J(F(s1, base, base.replace('### 第1話\nあ', '### 前日\nあ'))) === J({ ...s1, title:'前日' }), '名前だけ変えたら、付いていく');
  check(J(F(s1, base, base.replace('## 第1章', '## 第一章'))) === J({ ...s1, under:['大筋', '第一章'] }), '上の見出しの名前を変えても、付いていく');
  check(J(F(s2, base, base.replace('### 第1話\nあ', '### 前日\nあ'))) === J(s2), '別の章の同じ名前の見出しを変えても、動かない');
  check(J(F(s1, base, base.replace('### 第1話\nあ', '### 第2話\nあ'))) === J({ ...s1, title:'第2話' }) && at(base.replace('### 第1話\nあ', '### 第2話\nあ'), { ...s1, title:'第2話' }) === 2,
    '書き換えて同じ名前が2つ並んでも、書き換えたほう（1つ目）を指す');
  const added = '# まえがき\n' + base;
  check(J(F(s1, base, added)) === J(s1) && at(added, s1) === 3, '見出しを足したら元の値のまま（同じ見出しが見つかる）');
  const gone = base.replace('### 第1話\nあ', 'あ');
  check(J(F(s1, base, gone)) === J(s1) && at(gone, s1) === -1, '見出しを消したら、元の値のまま持ち、見つからない（別の章の同じ名前の見出しを指さない）');
  check(at(base.replace('## 第1章\n', ''), F(s1, base, base.replace('## 第1章\n', ''))) === -1, '上の見出しを消したら、見つからない');
  check(at(base.replace('### 第1話\nあ', '## 第1話\nあ'), F(s1, base, base.replace('### 第1話\nあ', '## 第1話\nあ'))) === -1, '段を変えたら、見つからない（段の並びが変わった）');
  check(J(F(s1, gone, base)) === J(s1) && at(base, s1) === 2, '見つからなかった範囲は、同じ見出しをまた書けば戻る');
}

console.log('--- 9. 行を動かす段取り ---');
{
  const scn = { story:'', pages:[{ pageId:'pg1', summary:'A', panels:4 }, { pageId:'pg2', summary:'B', panels:3 }, { pageId:null, summary:'C', panels:5 }, { pageId:'gone', summary:'D', panels:2 }] };
  const before = J(scn), ids = ['pg1', 'pg2'], names = r => r.pages.map(x => x.summary).join('');
  const up = C.scenarioMovePlan(scn, ids, { row:2, by:-1 }), down = C.scenarioMovePlan(scn, ids, { row:1, by:1 });
  check(up.ok && names(up) === 'BACD' && J(up.swap) === J(['pg2', 'pg1']) && down.ok && names(down) === 'BACD' && J(down.swap) === J(['pg1', 'pg2']), '両方にページがあれば、行を入れ替え、ページの入れ替えも返す', J([up, down]));
  const one = C.scenarioMovePlan(scn, ids, { row:3, by:-1 }), none = C.scenarioMovePlan(scn, ids, { row:3, by:1 });
  check(one.ok && names(one) === 'ACBD' && one.swap === null && none.ok && names(none) === 'ABDC' && none.swap === null, '片方にしかページが無い・もう無いページを指す行は、行だけ動かす', J([one, none]));
  check(J(scn) === before, '入力は書き換えない');
  const bad = [{ row:1, by:-1 }, { row:4, by:1 }, { row:0, by:1 }, { row:5, by:-1 }, { row:2, by:0 }, { row:2, by:2 }, { row:1.5, by:1 }, { row:'1', by:1 }, {}, null, 'up'];
  check(bad.every(m => C.scenarioMovePlan(scn, ids, m).code === 'BAD_MOVE') && C.scenarioMovePlan(null, ids, { row:1, by:1 }).code === 'BAD_MOVE', '表の外へ・形のおかしい指定は BAD_MOVE', J(bad.map(m => C.scenarioMovePlan(scn, ids, m).code)));
}

console.log('--- 10. ページの並び ---');
{
  const rows = n => ({ story:'', pages:n.map(x => (typeof x === 'number' ? { pageId:null, summary:'', panels:x } : { pageId:x, summary:'', panels:4 })) });
  const full = id => page(id, 'v4', { objects:[{ text:'x' }] }), order = (scn, pages, sel) => J(C.scenarioLayoutPlan(scn, pages, 'v', sel).order);
  check(order(rows([4, 3, 5]), [page('pg1', 'v4')]) === J(['pg1', '+1', '+2']), '初めて使う：空のページは動かさず、足すページを順に後ろへ');
  check(order(rows([4, 4]), [full('pg1'), page('pg2', 'v3'), full('pg3')]) === J(['pg1', 'pg2', '+1', 'pg3']), '足すページは、前の行のページのすぐ後ろ（結んでいない中身のあるページより前）');
  check(order(rows(['pg1', 4, 'pg2']), [full('pg1'), full('pg2')]) === J(['pg1', '+1', 'pg2']), '途中の行のページは、その位置に入る');
  check(order(rows([4, 'pg1', 'pg2']), [full('pg1'), full('pg2')]) === J(['+0', 'pg1', 'pg2']), '前に行が無ければ、後ろの行のページのすぐ前');
  check(order(rows(['pg1', 4, 4, 'pg2']), [full('pg1'), full('pg2')]) === J(['pg1', '+1', '+2', 'pg2']), '続けて足す行は、順に並ぶ');
  check(order(rows(['pg1', 4, 'pg2']), [full('pg1'), full('pg2'), page('pg3', 'v4')]) === J(['pg1', 'pg3', 'pg2']), '結ぶ空のページが後ろの行のページより後ろにあれば、間へ動かす');
  check(order(rows([4, 'pg2']), [page('pg1', 'v4'), full('pg2')]) === J(['pg1', 'pg2']) && order(rows(['pg1', 4]), [full('pg1'), full('pgX'), page('pg3', 'v4')]) === J(['pg1', 'pgX', 'pg3']),
    '結ぶ空のページが行の並びと食い違っていなければ、動かさない');
  check(order(rows(['pg2', 4]), [page('pg1', 'v4'), full('pg2')]) === J(['pg2', 'pg1']), '結ぶ空のページが前の行のページより前にあれば、すぐ後ろへ動かす');
  check(order(rows(['pg1', 4, 'pg2', 4]), [full('pg1'), full('pg2')], [4]) === J(['pg1', 'pg2', '+3']) && order(rows(['pg1', 4, 'pg2', 4]), [full('pg1'), full('pg2')], [2]) === J(['pg1', '+1', 'pg2']), '行を選んだときも、選んだ行のページを並びに合う位置へ');
  check(order(rows(['pg2', 'pg1']), [page('pg1', 'v4'), page('pg2', 'v4')]) === J(['pg1', 'pg2']), 'もう結んであるページは、並びが表と逆でも動かさない');
  const p = C.scenarioLayoutPlan(rows(['pg1', 4, 'pg2']), [full('pg1'), full('pg2'), page('pg3', 'v4')], 'v');
  check([...p.order].sort().join() === ['pg1', 'pg2', 'pg3'].join() && p.kept.length === 0, 'ページは増えも減りもしない（足す分を除く）', J(p));
}

console.log('--- 11. シナリオの AI（S3） ---');
{
  const A = C.SCENARIO_AI, story = '前書き\n# 第1話\n朝の話\n## 場面\n会社\n# 第2話\n夜の話';
  check(A.chunk === 20000 && A.synopsis === 2000, '1回で渡す上限 20,000 文字・あらすじ 2,000 文字');
  const all = C.scenarioScopeText({ story });
  check(all.ok && all.text === story && all.before === '' && all.after === '', '範囲が無ければ文書全体が範囲で、背景は無い', J(all));
  const ep1 = C.normalizeScenario({ story, scope:{ level:1, title:'第1話', under:[], nth:0 } }, { shape:'v', pageIds:[] });
  const s1 = ep1.ok && ep1.scenario.scope ? C.scenarioScopeText(ep1.scenario) : null;
  check(!!s1 && s1.ok && s1.text.startsWith('# 第1話') && s1.text.includes('会社') && !s1.text.includes('第2話') && s1.before === '前書き\n' && s1.after.startsWith('# 第2話'), '範囲の見出しの下（下の見出しを含む）が範囲、前と後ろが背景', J([ep1, s1]));
  const miss = C.scenarioScopeText({ story, scope:{ level:1, title:'第9話', nth:0, under:[] } });
  check(!miss.ok && miss.code === 'SCOPE_NOT_FOUND' && miss.message.includes('第9話') && miss.hint, '範囲の見出しが無ければ SCOPE_NOT_FOUND（黙って全体に広げない）', J(miss));
  const edge = C.scenarioScopeText({ story:'あ'.repeat(A.chunk) }), long = C.scenarioScopeText({ story:'あ'.repeat(A.chunk + 1) });
  check(edge.ok && !long.ok && long.code === 'SCOPE_TOO_LONG' && long.message.includes(String(A.chunk + 1)), '範囲は 20,000 文字まで。超えたら SCOPE_TOO_LONG（縮めて渡さない）', J([edge.ok, long]));

  const text = ['# A\n' + 'a'.repeat(30) + '\n', '# B\n' + 'b'.repeat(30) + '\n', '# C\n' + 'c\n'.repeat(40) + 'd'.repeat(70)].join('');
  const ch = C.scenarioChunks(text, 50);
  check(ch.join('') === text && ch.every(x => x.length <= 50), 'かたまりは上限以内で、つなぐと元の文に戻る', J(ch.map(x => x.length)));
  check(ch[0].startsWith('# A') && ch[1].startsWith('# B'), '見出しの区切りでまとめる（見出しの途中で切らない）', J(ch.slice(0, 2)));
  check(ch.some(x => /^d+$/.test(x)) && C.scenarioChunks('x'.repeat(120), 50).length === 3, '1つの見出しの中が長ければ行で、1行が長ければ文字で分ける', J(ch.map(x => x.slice(0, 6))));
  check(C.scenarioChunks('').length === 0 && C.scenarioChunks('  \n').length === 0, '空・空白だけならかたまりは無い');

  const k0 = C.scenarioSynopsisKey({ story:'a' });
  check(/^[0-9a-f]{8}$/.test(k0) && k0 !== C.scenarioSynopsisKey({ story:'b' }) && k0 !== C.scenarioSynopsisKey({ story:'a', scope:{ level:1, title:'x', nth:0, under:[] } }) && k0 === C.scenarioSynopsisKey({ story:'a', pages:[{ panels:1 }] }),
    'あらすじの指紋はストーリーと範囲で変わり、表では変わらない');

  const L2 = C.SCENARIO_LIMITS, good = { pages:[{ summary:'朝', panels:4 }, { summary:'', panels:L2.panels }], synopsis:' あらすじ ' };
  const g = C.scenarioOutlineCheck(good);
  check(g.ok && J(g.pages) === J([{ summary:'朝', panels:4 }, { summary:'', panels:L2.panels }]) && g.synopsis === 'あらすじ', '正しい案は通る（あらすじの前後の空白は外す）', J(g));
  check(C.scenarioOutlineCheck({ pages:[{ summary:'x', panels:7, extra:1 }], synopsis:'s' }).ok, 'そのページ形式で使えないコマ数・知らない項目は形の違いにしない（取り込んで表で目立たせる）');
  const probs = raw => { const r = C.scenarioOutlineCheck(raw); return r.ok ? 'ok' : r.problems.map(p => `${p.row || ''}${p.field}:${p.why}`).join(','); };
  check(probs({ pages:[{ summary:'あ'.repeat(L2.summary), panels:1 }], synopsis:'あ'.repeat(A.synopsis) }) === 'ok', '要約・あらすじは上限ちょうどまで通る');
  check(probs({ pages:[{ summary:'あ'.repeat(L2.summary + 1), panels:4 }], synopsis:'s' }) === '1summary:long', '要約が長すぎれば、切らずに断る');
  check(probs({ pages:[{ summary:'a', panels:0 }, { summary:'a', panels:L2.panels + 1 }, { summary:'a', panels:2.5 }, { summary:'a', panels:'3' }], synopsis:'s' }) === '1panels:range,2panels:range,3panels:range,4panels:range', 'コマ数が 1〜9 の整数でなければ断る');
  check(probs({ pages:[null, [], { panels:2 }], synopsis:'s' }) === '1row:type,2row:type,3summary:type', '行が物でない・要約が無いのは型の違い');
  check(probs({ pages:[], synopsis:'s' }) === 'pages:count' && probs({ pages:Array.from({ length:L2.rows + 1 }, () => ({ summary:'', panels:1 })), synopsis:'s' }) === 'pages:count' && probs(null) === 'pages:count,synopsis:type' && probs('x') === 'pages:count,synopsis:type', '行が 0・上限超え・案が物でない', J([probs(null)]));
  check(probs({ pages:[{ summary:'', panels:1 }] }) === 'synopsis:type' && probs({ pages:[{ summary:'', panels:1 }], synopsis:'  ' }) === 'synopsis:type' && probs({ pages:[{ summary:'', panels:1 }], synopsis:'あ'.repeat(A.synopsis + 1) }) === 'synopsis:long', 'あらすじが無い・空・長すぎる');
  const over = { pages:Array.from({ length:L2.rows + 1 }, () => ({ summary:'', panels:1 })), synopsis:'s' }, before = J(over);
  check(!C.scenarioOutlineCheck(over).ok && J(over) === before, '断るときも案を書き換えない（途中で切らない）');
  const pr = C.scenarioOutlineCheck({ pages:[{ summary:'あ'.repeat(L2.summary + 1), panels:0 }] }).problems;
  const en = C.scenarioOutlineProblemText(pr, true), ja = C.scenarioOutlineProblemText(pr, false);
  check(en.includes(`row 1 summary is longer than ${L2.summary} characters`) && en.includes(`row 1 panels must be an integer from 1 to ${L2.panels}`) && en.includes('synopsis is missing') && en.split('\n').length === 3, '作り直しの依頼（英語）は1行に1つの理由', en);
  check(ja.includes(`1行目の summary が ${L2.summary} 文字を超えています`) && ja.includes('1行目の panels は 1〜') && ja.split('／').length === 3, '命令の理由（日本語）', ja);

  const syn = { text:'あらすじ', from:'0123abcd' }, sopt = { shape:'v', pageIds:[] };
  check(J(C.normalizeScenario({ story:'a', synopsis:syn }, { ...sopt, marks:true }).scenario.synopsis) === J(syn), '保存データ・仕様のあらすじは受け取る');
  check(C.normalizeScenario({ story:'a', synopsis:{ text:'x', from:'zz' } }, { ...sopt, marks:true }).code === 'BAD_SCENARIO' && !C.normalizeScenario({ story:'a', synopsis:{ text:'x', from:'zz' } }, { ...sopt, marks:true, lenient:true }).scenario.synopsis
    && C.normalizeScenario({ story:'a', synopsis:{ text:'あ'.repeat(A.synopsis + 1), from:'0123abcd' } }, { ...sopt, marks:true }).code === 'BAD_SCENARIO', '形の違うあらすじは、仕様なら断り、保存データなら外す');
  const cmd = C.normalizeScenario({ story:'b', synopsis:{ text:'偽', from:'ffffffff' } }, { ...sopt, prev:{ story:'a', pages:[], synopsis:syn } });
  check(J(cmd.scenario.synopsis) === J(syn), '命令からは受け取らず、今のものを引き継ぐ（古いかは使うときに指紋で見る）', J(cmd));

  const pg = page('pg1', 'v4'), base = C.scenarioContentKey(pg);
  check(base === C.fingerprintStr(J([pg.tpl, pg.panels.map(p => p.prompt || ''), []])), '演出意図の無いページの指紋は前と同じ（今ある作品の状態が変わらない）');
  const withIntent = { ...pg, panels:pg.panels.map((p, i) => i ? p : { ...p, intent:{ kind:'talk' } }) };
  check(C.scenarioContentKey(withIntent) !== base && C.scenarioContentKey({ ...withIntent, panels:withIntent.panels.map((p, i) => i ? p : { ...p, intent:{ kind:'action' } }) }) !== C.scenarioContentKey(withIntent), '演出意図を手で直しても「手で書いた」になる');

  const op = C.scenarioOutlinePrompt('Japanese', [3, 4, 6]);
  check(op.includes('choose from 3, 4, 6') && op.includes('in Japanese') && op.includes(`1 to ${L2.rows}`) && op.includes(`at most ${L2.summary} characters`) && !/[ぁ-ん]/.test(op), '表の案の指示文は英語で、使えるコマ数と出力の言語を入れる');
  check(C.scenarioSummaryPrompt('French').includes('in French') && C.scenarioSynopsisPrompt('Korean').includes('in Korean'), '要約・あらすじの指示文も出力の言語を入れる');
  const sm = C.scenarioStoryMessage('本文', '', 'row 1 summary is too long');
  check(sm.includes('<<<\n本文\n>>>') && sm.includes('(none)') && sm.includes('Fix them and answer again:\nrow 1 summary is too long') && !C.scenarioStoryMessage('a', 'b', '').includes('Fix'), '範囲と背景を分けて渡し、作り直しのときだけ理由を添える');
  const pm = C.scenarioPageMessage({ synopsis:'あらすじ', row:{ summary:'今のページ' }, prev:null, next:{ summary:'' }, panels:5, fix:'', lang:'French' });
  check(pm.includes('exactly 5 panels') && pm.includes('THIS PAGE (write this one): 今のページ') && pm.includes('(this is the first page)') && pm.includes('Next page: (no summary)')
    && C.INTENT_CHOICES.kind.every(([v]) => pm.includes(v)) && C.INTENT_CHOICES.angle.every(([v]) => pm.includes(v)) && pm.includes(`up to ${C.INTENT_WHO_MAX}`) && !pm.includes('Fix it'), 'ページの文：あらすじ・前後の要約・コマ数・演出意図の選択肢', pm);
  check(pm.includes('Show ONLY what happens on THIS PAGE') && pm.includes('Do not retell the summary as narration') && pm.includes('at least kind and size') && pm.includes('spelled as in the synopsis') && pm.includes('a short note in French')
    && C.scenarioPageMessage({ row:{ summary:'' }, panels:1 }).includes('a short note in Japanese'), 'このページだけを書く・台詞は会話・演出意図は種別と大きさを必ず・名前はあらすじどおり・注記は出力の言語（R1 の確かめで足した）', pm);
}

console.log(failures ? `\nFAIL: ${failures} 件` : '\nPASS: シナリオの core');
process.exit(failures ? 1 : 0);
