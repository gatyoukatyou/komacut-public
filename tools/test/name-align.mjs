/** 名前を揃える（台詞の話し手の直しの続き）の試験。AI があらすじの「ミナト」を「Minato」と書いたとき、あらすじや作品にある名前の書き方に揃える。
 * 正しい答え（照らし合わせる名前）があるときだけ置き換える。ローマ字の名前を推測でかなに直すことはしない。
 * A. 読みの鍵（core の nameKey）：書き方の揺れ（sh/sy・ch/ty・j/zy・tsu/tu・fu/hu・長音・ō・ん'）を畳んで、かなとローマ字が同じ鍵になる。漢字は比べない
 * B. 揃える（core の alignName）：読みが同じ候補がちょうど1つのときだけ置き換える。候補にそのままあれば触らない。2つ以上なら決めない
 * C. AI の案の受け取り（planIntentFromAI）：話し手と登場人物を揃えて NAME_ALIGNED で知らせる。候補はかなを含む名前だけ（ローマ字の名前は揃える先にしない）
 * D. テーマから組み立てる（applyPlan action:"plan"。偽の AI）：テーマの名前に揃える。名前の無いテーマは触らない
 * E. シナリオのページの組み立て（偽の AI）：ストーリー・あらすじの名前に揃えて吹き出しとコマに入る
 * F. 台詞の頭の話し手の名前を外す：話し手の欄と完全に同じ名前で、後ろが「 ： : 改行のときだけ。「名前「…」」は外側の「」も外す。
 *    外さない：読点で続く・話し手と違う名前・話し手の欄が空・頭以外・名前の続き（ハルカ）・絵の中の文字（kind text）・外すと空になる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/name-align.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = JSON.stringify;

console.log('--- A. 読みの鍵 ---');
{
  const same = [['Minato', 'ミナト'], ['Haru', 'ハル'], ['Shou', 'ショウ'], ['Sho', 'ショウ'], ['Syo', 'ショー'], ['Shō', 'ショウ'], ['Yuuki', 'ユウキ'], ['Yūki', 'ユウキ'],
    ['Kenji', 'ケンジ'], ['Jun', 'ジュン'], ['Chika', 'チカ'], ['Tsubasa', 'ツバサ'], ['Fuyu', 'フユ'], ['Ohno', 'オオノ'], ["Shin'ya", 'シンヤ'], ['Itchi', 'イッチ'],
    ['Kyouko', 'キョウコ'], ['Ryo', 'リョウ'], ['MINATO', 'みなと'], ['みなと', 'ミナト'], ['Tyika', 'チカ'], ['Zyun', 'ジュン']];
  const bad = same.filter(([a, b]) => !core.nameKey(a) || core.nameKey(a) !== core.nameKey(b));
  check(!bad.length, `かなとローマ字（揺れを含む ${same.length} 組）が同じ鍵になる`, J(bad.map(([a, b]) => [a, core.nameKey(a), b, core.nameKey(b)])));
  check(core.nameKey('湊') === '' && core.nameKey('田中') === '' && core.nameKey('ミナト湊') === '', '漢字を含む名前は比べない（鍵が空）', J(['湊', '田中', 'ミナト湊'].map(core.nameKey)));
  check(core.nameKey('Haru') !== core.nameKey('ハルカ') && core.nameKey('Minato') !== core.nameKey('ミナミ'), '読みの違う名前は別の鍵', J([core.nameKey('ハルカ'), core.nameKey('ミナミ')]));
}

console.log('--- B. 揃える ---');
{
  const r = [core.alignName('Minato', ['ミナト', 'ハル']), core.alignName('ミナト', ['ミナト']), core.alignName('Kenta', ['ミナト']), core.alignName('Yuki', ['ユキ', 'ユウキ']),
    core.alignName('Minato', []), core.alignName('湊', ['ミナト']), core.alignName('みなと', ['ミナト'])];
  check(J(r) === J(['ミナト', 'ミナト', 'Kenta', 'Yuki', 'Minato', '湊', 'ミナト']), '読みが同じ候補が1つのときだけ置き換える（無い・2つ以上・漢字は触らない）', J(r));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
// 偽の構成 AI。依頼の種類は指示文で見分ける。返す中身は節ごとに差し替える
const AIQ = { page: null, outline: null };
async function fakeAI(r) {
  const u = new URL(r.request().url());
  if (u.hostname !== 'api.openai.com' || !u.pathname.endsWith('/chat/completions')) return r.abort();
  const body = JSON.parse(r.request().postData() || '{}'), sys = body.messages[0].content, user = body.messages[1].content;
  let content;
  if (sys.includes('splits one episode')) content = J(AIQ.outline);
  else if (sys.includes('synopsis of the episode')) content = AIQ.outline.synopsis;
  else if (sys.includes('summarize part')) content = '背景の要約';
  else { const n = +(/exactly (\d+) panels for this page/.exec(user) || /ちょうど (\d+) コマ/.exec(sys) || [, 4])[1]; content = J(AIQ.page(n)); }
  return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: J({ choices: [{ message: { content }, finish_reason: 'stop' }] }) });
}
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, fakeAI);
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => KOMA_READY);
  const fresh = () => page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    while (state.pages.length > 1) await KomaAPI.call('pages', { action: 'delete', index: state.pages.length });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    await KomaAPI.call('applyPlan', { action: 'scenario', story: '', pages: [] });
    await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: 'sk-dummy-names', model: 'm' });
  });

  console.log('--- C. AI の案の受け取り ---');
  await fresh();
  const c = await page.evaluate(async () => {
    const plan = { panels: [{ prompt: 'p', intent: { who: ['Minato', 'ハル', 'Haru'] }, lines: [{ kind: 'bubble', text: 'おはよう', speaker: 'Minato' }, { kind: 'bubble', text: 'やあ', speaker: 'ハル' }, { kind: 'narration', text: '朝' }] }] };
    const f = planIntentFromAI(plan, 'ミナトとハルの朝の話');
    const g = planIntentFromAI({ panels: [{ prompt: 'p', lines: [{ kind: 'bubble', text: 'x', speaker: 'Kenta' }] }] }, '締切前夜の会社員の話');
    await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: '前から', speaker: 'ハル' });
    await KomaAPI.call('setPanel', { panelId: state.panels[1].id, intent: { who: ['Minato'] } });
    const h = planIntentFromAI({ panels: [{ prompt: 'p', lines: [{ kind: 'bubble', text: 'x', speaker: 'Haru' }, { kind: 'bubble', text: 'y', speaker: 'Minato' }] }] }, '');
    const k = planIntentFromAI({ panels: [{ prompt: 'p', lines: [{ kind: 'bubble', text: 'x', speaker: 'Yuki' }] }] }, 'ユキとユウキの話');
    return { f: { who: f.plan.panels[0].intent.who, sp: f.plan.panels[0].lines.map(l => l.speaker || null), warn: f.warnings.map(w => [w.code, w.path, w.value, w.to]) },
      g: { sp: g.plan.panels[0].lines[0].speaker, warn: g.warnings.length }, h: h.plan.panels[0].lines.map(l => l.speaker), k: { sp: k.plan.panels[0].lines[0].speaker, warn: k.warnings.length },
      orig: plan.panels[0].lines[0].speaker };
  });
  check(J(c.f.sp) === J(['ミナト', 'ハル', null]) && J(c.f.who) === J(['ミナト', 'ハル']), '話し手と登場人物を、元の文の名前に揃える（登場人物の重なりは1つに）', J(c.f));
  check(J(c.f.warn) === J([['NAME_ALIGNED', 'panels[0].intent.who[0]', 'Minato', 'ミナト'], ['NAME_ALIGNED', 'panels[0].intent.who[2]', 'Haru', 'ハル'], ['NAME_ALIGNED', 'panels[0].lines[0].speaker', 'Minato', 'ミナト']]) && c.orig === 'Minato',
    '揃えたら NAME_ALIGNED（どこを・何から何へ）で知らせる。受け取った案そのものは書き換えない', J(c.f.warn));
  check(c.g.sp === 'Kenta' && c.g.warn === 0, '照らし合わせる名前が無ければ触らない（ローマ字を推測でかなに直さない）', J(c.g));
  check(J(c.h) === J(['ハル', 'Minato']), '作品にある名前（かなを含むもの）にも揃える。作品のローマ字の名前は揃える先にしない', J(c.h));
  check(c.k.sp === 'Yuki' && c.k.warn === 0, '読みが同じ候補が2つ（ユキ・ユウキ）なら決めない', J(c.k));

  console.log('--- D. テーマから組み立てる ---');
  await fresh();
  AIQ.page = n => ({ panels: Array.from({ length: n }, (_, i) => ({ prompt: 'BG', intent: { who: ['Minato'] }, lines: [{ kind: 'bubble', text: '台詞' + i, speaker: i % 2 ? 'Haru' : 'Minato' }] })) });
  const d = await page.evaluate(async () => {
    const r = await KomaAPI.call('applyPlan', { action: 'plan', theme: 'ミナトとハルの締切前夜' });
    const q = await KomaAPI.call('applyPlan', { action: 'plan', theme: '締切前夜の会社員の話' });
    return { sp: r.plan.panels.map(p => p.lines[0].speaker), who: r.plan.panels[0].intent.who, warn: (r.warnings || []).filter(w => w.code === 'NAME_ALIGNED').length,
      sp2: q.plan.panels.map(p => p.lines[0].speaker), warn2: (q.warnings || []).length };
  });
  check(J(d.sp) === J(['ミナト', 'ハル', 'ミナト', 'ハル']) && J(d.who) === J(['ミナト']) && d.warn === 8, 'テーマの名前に揃えて返す（警告つき）', J(d));
  check(J(d.sp2) === J(['Minato', 'Haru', 'Minato', 'Haru']) && d.warn2 === 0, '名前の無いテーマでは、AI の名前をそのまま返す', J(d));

  console.log('--- E. シナリオのページの組み立て ---');
  await fresh();
  AIQ.outline = { pages: [{ summary: 'ミナトが寝坊し、ハルが電話する', panels: 4 }], synopsis: 'ミナトとハルの朝の話。' };
  const e = await page.evaluate(async () => {
    await KomaAPI.call('applyPlan', { action: 'scenario', story: '# 登場人物\nミナト：会社員\nハル：同僚\n# 第1話\n寝坊する朝。', pages: [] });
    await KomaAPI.call('applyPlan', { action: 'scenario', scope: 2 });
    const o = await KomaAPI.call('applyPlan', { action: 'outline' });
    await KomaAPI.call('applyPlan', { action: 'scenario', pages: o.pages });
    await KomaAPI.call('applyPlan', { action: 'layout' });
    const b = await KomaAPI.call('applyPlan', { action: 'build', rows: [1] });
    while (SCN_BUILD.running) await new Promise(r => setTimeout(r, 100));
    const k = state.pages.findIndex(pg => pg.id === state.scenario.pages[0].pageId), pg = state.pages[k];
    return { outline: o.ok, build: b.ok, failed: SCN_BUILD.failed, sp: pg ? pg.objects.map(x => x.speaker || null) : null, who: pg ? pg.panels.map(p => (p.intent && p.intent.who) || []) : null };
  });
  check(e.outline && e.build && !e.failed.length && J(e.sp) === J(['ミナト', 'ハル', 'ミナト', 'ハル']) && e.who.every(w => J(w) === J(['ミナト'])), 'ストーリー・あらすじの名前に揃えて、吹き出しの話し手とコマの登場人物に入る', J(e));
  console.log('--- F. 台詞の頭の話し手の名前を外す ---');
  const f = await page.evaluate(() => {
    const run = (lines, src = '') => { const r = planIntentFromAI({ panels: [{ prompt: 'p', lines }] }, src); return { t: r.plan.panels[0].lines.map(l => l.text), w: r.warnings.filter(w => w.code === 'SPEAKER_NAME_REMOVED').map(w => w.path) }; };
    const B = (text, speaker, kind = 'bubble') => ({ kind, text, ...(speaker === undefined ? {} : { speaker }) });
    return {
      cut: run([B('ハル「進捗どう？」', 'ハル'), B('ハル「\nどこまで進んだ？」', 'ハル'), B('ハル：了解です', 'ハル'), B('ハル:\nまだ', 'ハル'), B('ハル\nそろそろ寝た？\nまだ8割', 'ハル'), B('ハル「起きて」「早く」', 'ハル'), B('ハル 「来たよ」', 'ハル')]),
      keep: run([B('ハル、がんばる！', 'ハル'), B('ミナト「8割…」', 'ハル'), B('ハル「進捗どう？」'), B('……ハル「進捗どう？」', 'ハル'), B('ハルカ「おはよう」', 'ハル'), B('ハル：了解！明日確認します', 'ハル', 'text'), B('ハル「」', 'ハル'), B('ハル', 'ハル')]),
      aligned: run([B('Minato「8割…完了！」', 'Minato')], 'ミナトとハル'),
    };
  });
  check(J(f.cut.t) === J(['進捗どう？', 'どこまで進んだ？', '了解です', 'まだ', 'そろそろ寝た？\nまだ8割', '「起きて」「早く」', '来たよ']) && f.cut.w.length === 7,
    '話し手と同じ名前＋「 ： : 改行なら外す（「名前「…」」は外側の「」も。「」が2組なら名前だけ）', J(f.cut));
  check(J(f.keep.t) === J(['ハル、がんばる！', 'ミナト「8割…」', 'ハル「進捗どう？」', '……ハル「進捗どう？」', 'ハルカ「おはよう」', 'ハル：了解！明日確認します', 'ハル「」', 'ハル']) && f.keep.w.length === 0,
    '外さない：読点で続く・話し手と違う名前・話し手の欄が空・頭以外・名前の続き・絵の中の文字（kind text）・外すと空になる', J(f.keep));
  check(J(f.aligned.t) === J(['8割…完了！']), 'AI が書いた話し手（揃える前）と同じ名前でも外す', J(f.aligned));

  check(errs.length === 0, 'ページのエラーが無い', errs.join(' / '));
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
