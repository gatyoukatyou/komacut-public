/**
 * シナリオの AI（docs/scenario/design.md §9・§10。S3）。偽の構成 AI（OpenAI の chat/completions）を page.route で返し、外への通信は止める。
 *
 *   1. 表の案（outline）：範囲の文と背景を分けて渡す・あらすじを保存する（undo は積まない）・表は変えない・指示文は英語で出力の言語を指定する
 *   2. 形が違う案は、理由を添えて1回だけ作り直す。それでもだめなら OUTLINE_BAD（あらすじも保存しない）
 *   3. AI を呼ぶ前に断る：シナリオが無い・範囲が見つからない・範囲が長すぎる。背景が長ければ、かたまりごとに要約してから渡す
 *   4. ページの案（plan の row）：あらすじ・前後の要約・コマ数・演出意図の選択肢を渡す。演出意図は項目ごと外す。コマ数が違えば1回だけ作り直す。あらすじは使い回す
 *   5. まとめて組み立てる（build）：開始だけ受けて返す・進み具合・ページの無い行と手で書いたページは飛ばす・全部で undo 1段・見ているページは変えない
 *      ・だめなページは飛ばして続ける・組み立て済みは既定で飛ばす・rows と force・実行中の BUSY・buildStop・NOT_RUNNING
 *   6. 中継の無い配布形態と、キーが無いとき：AI を呼ぶ前に断る
 *   7. 画面：シナリオ画面の「ストーリーから表を作る」（表が空ならそのまま入れる・行があれば1行で確かめて2回目で入れ替える）、
 *      「まとめて組み立てる」と「停止」、帯の「このページを組み立てる／作り直す」（中身があれば2回目で作り直す）、配布サイト版では出さない、7言語
 *   8. describe と MCP の説明
 *
 * KOMA_SCENARIO_EVIDENCE=<フォルダ> を渡すと、画面写真を書き出す（docs/scenario/evidence/ 用。s3-*.png）
 *
 * 使い方: KOMA_CHROMIUM=... node tools/test/scenario-ai.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const outDir = process.env.KOMA_SCENARIO_EVIDENCE || '';
if (outDir) fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM });
const J = JSON.stringify;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 600) : ''}`); if (!ok) failures++; };

// 偽の構成 AI。依頼の種類は指示文で見分ける。返す中身は試験ごとに差し替える
const AIQ = { outline:[], page:null, delay:0 };
let sent = [];
const goodOutline = { pages:[{ summary:'朝、寝坊する', panels:4 }, { summary:'会社へ走る', panels:3 }], synopsis:'寝坊した主人公が会社へ急ぐ話。' };
const panelsOf = (n, extra = {}) => ({ panels:Array.from({ length:n }, (_, i) => ({ prompt:'BG ' + i, lines:[{ kind:'bubble', text:'台詞' + i }], ...extra })) });
async function fakeAI(r){
  const u = new URL(r.request().url());
  if (u.hostname !== 'api.openai.com' || !u.pathname.endsWith('/chat/completions')) return r.abort();
  const body = JSON.parse(r.request().postData() || '{}'), sys = body.messages[0].content, user = body.messages[1].content;
  let kind, content;
  if (sys.includes('splits one episode')){ kind = 'outline'; const q = AIQ.outline.shift(); content = typeof q === 'string' ? q : J(q || goodOutline); }
  else if (sys.includes('synopsis of the episode')){ kind = 'synopsis'; content = '保存したあらすじ'; }
  else if (sys.includes('summarize part')){ kind = 'summary'; content = '背景の要約'; }
  else { kind = 'page'; const n = +(/exactly (\d+) panels for this page/.exec(user) || [])[1]; content = J(AIQ.page ? AIQ.page(n, user) : panelsOf(n)); }
  sent.push({ kind, sys, user });
  if (AIQ.delay) await new Promise(res => setTimeout(res, AIQ.delay));
  return r.fulfill({ status:200, contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:J({ choices:[{ message:{ content }, finish_reason:'stop' }] }) });
}
const kinds = () => sent.map(x => x.kind).join(' ');

try {
  const page = await browser.newPage({ viewport:{ width:1440, height:900 }, locale:'ja-JP' });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, fakeAI);
  await page.goto(url.pathToFileURL(studio).href);
  await page.evaluate(() => KOMA_READY);
  const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
  const scn = async () => (await call('state', { detail:true })).scenario;
  const waitBuild = () => page.waitForFunction(() => !SCN_BUILD.running, null, { timeout:15000 });
  const fresh = () => page.evaluate(async () => {   // 白紙の作品（1ページ）。AI のキーは偽物
    await KomaAPI.call('project', { action:'clear' });
    while (state.pages.length > 1) await KomaAPI.call('pages', { action:'delete', index:state.pages.length });
    await KomaAPI.call('applyTemplate', { templateId:'v4', keepContent:false });
    await KomaAPI.call('applyPlan', { action:'scenario', story:'', pages:[] });
    await KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:'sk-dummy-s3', model:'m' });
    Object.assign(SCN_BUILD, { total:0, done:[], failed:[], skipped:[], error:null, stopped:false });   // 前の節の組み立ての結果を消す（起動した直後と同じ）
  });
  const shot = async name => { if (outDir){ await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.screenshot({ path:path.join(outDir, `s3-${name}-1440x900.png`) }); } };
  const STORY = '前書き：主人公は会社員\n# 第1話\n主人公が寝坊して会社へ走る。\n# 第2話\n夜の話';

  console.log('--- 1. 表の案 ---');
  {
    await fresh();
    await call('applyPlan', { action:'scenario', story:STORY, pages:[{ summary:'手で書いた行', panels:4 }] });
    await call('applyPlan', { action:'scenario', scope:1 });
    const before = await scn(), undo0 = await page.evaluate(() => undoStack.length);
    sent = [];
    const r = await call('applyPlan', { action:'outline' });
    const after = await scn(), undo1 = await page.evaluate(() => undoStack.length);
    check(r.ok && J(r.pages) === J(goodOutline.pages) && r.synopsis === goodOutline.synopsis && !r.retried, '表の案とあらすじを返す', J(r));
    check(J(after.pages) === J(before.pages) && undo1 === undo0, '表は変えず、undo も積まない', J([after.pages, undo0, undo1]));
    check(after.synopsis === goodOutline.synopsis && (await page.evaluate(() => state.scenario.synopsis.from)) === (await page.evaluate(() => scenarioSynopsisKey(state.scenario))), 'あらすじを、今のストーリーと範囲の指紋つきで保存する');
    const q = sent[0] || {};
    check(kinds() === 'outline' && /Episode:\n<<<\n# 第1話\n主人公が寝坊して会社へ走る。\n\n?>>>/.test(q.user) && q.user.includes('[Before the episode]\n前書き') && q.user.includes('[After the episode]\n# 第2話'),
      '範囲の文をページに割らせ、範囲の外は背景として渡す', q.user);
    check(!/[ぁ-ん]/.test(q.sys) && q.sys.includes('in Japanese') && q.sys.includes('choose from'), '指示文は英語で、出力は日本語と指定する（R1）', q.sys);
  }

  console.log('--- 2. 形が違う案 ---');
  {
    sent = [];
    AIQ.outline = [{ pages:[{ summary:'あ'.repeat(401), panels:4 }], synopsis:'s' }];
    const r = await call('applyPlan', { action:'outline' });
    check(r.ok && r.retried === true && kinds() === 'outline outline', '形が違えば、1回だけ作り直す', J([r, kinds()]));
    check(sent[1] && sent[1].user.includes('Your previous answer had these problems') && sent[1].user.includes('row 1 summary is longer than 400 characters'), '作り直しの依頼に、断った理由を添える', sent[1] && sent[1].user.slice(-300));
    const syn0 = (await scn()).synopsis;
    await call('applyPlan', { action:'scenario', story:STORY + '\n追記' });
    sent = [];
    AIQ.outline = ['これは JSON ではありません', { pages:[{ summary:'x', panels:12 }], synopsis:'' }];
    const bad = await call('applyPlan', { action:'outline' });
    check(!bad.ok && bad.error.code === 'OUTLINE_BAD' && kinds() === 'outline outline' && bad.error.message.includes('1行目の panels') && bad.error.hint && J(bad.problems) === J([{ row:1, field:'panels', why:'range' }, { field:'synopsis', why:'type' }]),
      '作り直してもだめなら OUTLINE_BAD。理由（どの行の何か）を見せて止まる', J([bad, kinds()]));
    check((await page.evaluate(() => state.scenario.synopsis.text)) === syn0, '断ったときは、あらすじも書かない');
    AIQ.outline = [];
  }

  console.log('--- 3. AI を呼ぶ前に断る・長い背景 ---');
  {
    await fresh(); sent = [];
    const none = await call('applyPlan', { action:'outline' });
    await call('applyPlan', { action:'scenario', pages:[{ summary:'', panels:4 }] });
    const noStory = await call('applyPlan', { action:'outline' });
    await call('applyPlan', { action:'scenario', story:'# A\nx\n# B\n' + 'あ'.repeat(20001) });
    await call('applyPlan', { action:'scenario', scope:2 });
    const long = await call('applyPlan', { action:'outline' });
    await call('applyPlan', { action:'scenario', story:'# 別の話\ny' });
    const miss = (await scn()).scope;
    const notFound = await call('applyPlan', { action:'outline' });
    check(none.error?.code === 'NO_SCENARIO' && noStory.error?.code === 'NO_SCENARIO' && long.error?.code === 'SCOPE_TOO_LONG' && notFound.error?.code === 'SCOPE_NOT_FOUND' && miss?.missing && sent.length === 0,
      'シナリオ・ストーリーが無い／範囲が長すぎる／範囲が見つからないときは、AI を呼ばずに断る', J([none.error, noStory.error, long.error, notFound.error, kinds()]));
    // 背景が長いとき：範囲（第2話）は全文、範囲の外（約 45,000 文字）は 20,000 文字以内のかたまりに分けて要約してから渡す
    const big = '# 大筋\n' + ('世界の設定。'.repeat(500) + '\n').repeat(15) + '# 第2話\n本編の文。\n';
    await call('applyPlan', { action:'scenario', story:big, scope:null });
    await call('applyPlan', { action:'scenario', scope:2 });
    sent = [];
    const r = await call('applyPlan', { action:'outline' });
    const sums = sent.filter(x => x.kind === 'summary');
    check(r.ok && sums.length === 3 && sums.every(x => x.user.length <= 20000) && kinds() === 'summary summary summary outline' && sent[3].user.includes('# 第2話\n本編の文。') && sent[3].user.split('背景の要約').length === 4 && !sent[3].user.includes('世界の設定。'),
      '範囲と背景で 20,000 文字を超えるときは、背景をかたまりごとに要約してから渡す（範囲は全文）', J([r.ok, kinds(), sums.map(x => x.user.length)]));
  }

  console.log('--- 4. ページの案 ---');
  {
    await fresh();
    await call('applyPlan', { action:'scenario', story:STORY, pages:[{ summary:'朝、寝坊する', panels:4 }, { summary:'会社へ走る', panels:3 }, { summary:'怒られる', panels:4 }] });
    await call('applyPlan', { action:'layout', rows:[1, 2] });
    sent = [];
    AIQ.page = n => panelsOf(n, { intent:{ kind:'talk', size:'face', who:Array.from({ length:9 }, (_, k) => 'n' + k), note:'あ'.repeat(201) } });
    const undo0 = await page.evaluate(() => undoStack.length), cur0 = await page.evaluate(() => state.cur);
    const r = await call('applyPlan', { action:'plan', row:2 });
    const pg2 = await page.evaluate(() => ({ tpl:state.pages[1].tpl, n:state.pages[1].panels.length, id:state.pages[1].id }));
    check(r.ok && r.row === 2 && r.page === 2 && r.pageId === pg2.id && r.plan.template === pg2.tpl && r.plan.panels.length === pg2.n, 'その行のページのコマ割りとコマ数で案を作る（apply にそのまま渡せる形）', J(r));
    check(J(r.plan.panels[0].intent) === J({ kind:'talk', size:'face' }) && r.warnings.filter(w => w.code === 'INTENT_VALUE_REJECTED').length === 2 * pg2.n,
      '演出意図は、形の違う項目（9人・201文字）を途中で切らずに項目ごと外す', J([r.plan.panels[0].intent, r.warnings && r.warnings.slice(0, 2)]));
    check(kinds() === 'synopsis page' && (await page.evaluate(() => undoStack.length)) === undo0 && (await page.evaluate(() => state.cur)) === cur0 && (await page.evaluate(() => state.pages[1].panels[0].prompt)) === '',
      'あらすじが無ければ先に作る。案を返すだけで作品は変えない', J([kinds()]));
    const u = sent[1].user;
    check(u.includes('Synopsis of the episode: 保存したあらすじ') && u.includes('Previous page: 朝、寝坊する') && u.includes('THIS PAGE (write this one): 会社へ走る') && u.includes('Next page: 怒られる') && u.includes(`exactly ${pg2.n} panels`) && u.includes('face (Face'),
      'あらすじ・前後の行の要約・コマ数・演出意図の選択肢を渡す', u);
    sent = [];
    let first = true;
    AIQ.page = n => { const k = first ? n + 1 : n; first = false; return panelsOf(k); };
    const retry = await call('applyPlan', { action:'plan', row:1 });
    check(retry.ok && kinds() === 'page page' && sent[1].user.includes(`"panels" had 5 items, but this page has exactly 4 panels`), 'あらすじは使い回す。コマ数が違えば、理由を添えて1回だけ作り直す', J([retry.ok, kinds(), sent[1] && sent[1].user.slice(-200)]));
    sent = [];
    AIQ.page = n => panelsOf(n + 1);
    const bad = await call('applyPlan', { action:'plan', row:1 });
    check(!bad.ok && bad.error.code === 'PLAN_BAD' && bad.error.message.startsWith('1行目') && bad.error.hint && kinds() === 'page page', '作り直してもだめなら PLAN_BAD で止まる', J([bad, kinds()]));
    AIQ.page = null;
    const noPage = await call('applyPlan', { action:'plan', row:3 });
    check(noPage.ok && noPage.page === null && noPage.pageId === null && noPage.plan.panels.length === 4, 'ページの無い行は、行のコマ数に合うコマ割りで案を作る', J(noPage));
    const badRows = [await call('applyPlan', { action:'plan', row:0 }), await call('applyPlan', { action:'plan', row:4 }), await call('applyPlan', { action:'plan', row:'1' })];
    check(badRows.every(x => x.error?.code === 'BAD_ROWS'), 'row が表の外・数でなければ BAD_ROWS', J(badRows.map(x => x.error)));
    await call('applyPlan', { action:'scenario', story:STORY + '\n直した' });
    sent = [];
    await call('applyPlan', { action:'plan', row:1 });
    check(kinds() === 'synopsis page', 'ストーリーを直すと、あらすじを作り直してから組み立てる', kinds());
  }

  console.log('--- 5. まとめて組み立てる ---');
  {
    await fresh();
    await call('applyPlan', { action:'scenario', story:STORY, pages:[{ summary:'朝', panels:4 }, { summary:'昼', panels:3 }, { summary:'夕', panels:4 }, { summary:'夜', panels:4 }] });
    await call('applyPlan', { action:'layout', rows:[1, 2, 3] });
    // 3行目のページは手で書いた。4行目はページが無い
    await call('pages', { action:'goto', index:3 });
    await page.evaluate(() => KomaAPI.call('setPanel', { panelId:state.panels[0].id, prompt:'手で書いたト書き' }));
    await call('pages', { action:'goto', index:2 });
    // あらすじは AI の控えなので undo の対象にしない（§10）。比べるときは外す
    const work = () => page.evaluate(() => { const o = JSON.parse(snapshot()); if (o.scenario) delete o.scenario.synopsis; return JSON.stringify(o); });
    const cur0 = await page.evaluate(() => state.cur), undo0 = await page.evaluate(() => undoStack.length), before = await work();
    sent = [];
    AIQ.delay = 150;
    const r = await call('applyPlan', { action:'build' });
    const mid = await scn();
    check(r.ok && r.started === true && J(r.rows) === J([1, 2]) && J(r.skipped) === J([{ row:3, reason:'HAND' }, { row:4, reason:'NO_PAGE' }]), '開始だけ受けて返す。ページの無い行・手で書いたページは飛ばす', J(r));
    check(mid.build && mid.build.running === true && mid.build.total === 2, '進み具合は state の scenario.build', J(mid.build));
    const busy = await call('applyPlan', { action:'build' });
    check(busy.error?.code === 'BUSY', '組み立て中にもう一度呼ぶと BUSY', J(busy));
    await waitBuild();
    AIQ.delay = 0;
    const end = await scn(), st = end.pages.map(p => p.status).join(',');
    check(J(end.build) === J({ running:false, total:2, done:[1, 2], failed:[], skipped:[{ row:3, reason:'HAND' }, { row:4, reason:'NO_PAGE' }], current:null, stopped:false }), '終わったら、できた行・飛ばした行を返す', J(end.build));
    check(st === 'made,made,hand,none' && (await page.evaluate(() => state.pages[0].panels[0].prompt)) === 'BG 0' && (await page.evaluate(() => state.pages[1].objects.length)) === 3, '組み立てたページは「組み立て済み」。ト書きと台詞が入る', st);
    check((await page.evaluate(() => undoStack.length)) - undo0 === 1 && (await page.evaluate(() => state.cur)) === cur0 && kinds() === 'synopsis page page', '全部で undo 1段。見ているページは変えない', J([kinds()]));
    await call('undo');
    const undone = await work();
    await call('undo', { redo:true });
    check(undone === before && (await scn()).pages.map(p => p.status).join() === 'made,made,hand,none', 'undo 1回で組み立ての前に戻り、進めると組み立てたあとに戻る');
    sent = [];
    const again = await call('applyPlan', { action:'build' });
    check(again.ok && again.started === false && J(again.rows) === J([]) && sent.length === 0, '組み立て済みの行は既定で飛ばす（呼ぶものが無ければ始めない）', J(again));
    await call('applyPlan', { action:'scenario', pages:[{ summary:'朝（直した）', panels:4, pageId:end.pages[0].pageId }, ...end.pages.slice(1).map(p => ({ summary:p.summary, panels:p.panels, pageId:p.pageId }))] });
    const edited = await call('applyPlan', { action:'build' });
    await waitBuild();
    check(edited.ok && J(edited.rows) === J([1]) && (await scn()).pages[0].status === 'made', '「表を直した」行は既定で作り直す', J(edited));
    const sel = await call('applyPlan', { action:'build', rows:[2, 3] });
    await waitBuild();
    check(J(sel.rows) === J([2]) && J(sel.skipped) === J([{ row:3, reason:'HAND' }]), 'rows を渡すと組み立て済みも作り直す。手で書いたページは force が無ければ飛ばす', J(sel));
    const forced = await call('applyPlan', { action:'build', rows:[3], force:true });
    await waitBuild();
    check(J(forced.rows) === J([3]) && (await scn()).pages[2].status === 'made' && (await page.evaluate(() => state.pages[2].panels[0].prompt)) === 'BG 0', 'force:true で手で書いたページも作り直す', J(forced));
    const badArgs = [await call('applyPlan', { action:'build', rows:[0] }), await call('applyPlan', { action:'build', rows:[1, 1] }), await call('applyPlan', { action:'build', rows:[] }), await call('applyPlan', { action:'build', force:'yes' })];
    check(badArgs.map(x => x.error?.code).join() === 'BAD_ROWS,BAD_ROWS,BAD_ROWS,BAD_ARG', '行番号・force の形が違えば断る', J(badArgs.map(x => x.error)));
    // だめなページは飛ばして続ける
    AIQ.page = (n, user) => user.includes('THIS PAGE (write this one): 昼') ? panelsOf(n + 2) : panelsOf(n);
    const f = await call('applyPlan', { action:'build', rows:[1, 2, 3] });
    await waitBuild();
    const fb = (await scn()).build;
    check(f.ok && J(fb.done) === J([1, 3]) && fb.failed.length === 1 && fb.failed[0].row === 2 && fb.failed[0].code === 'PLAN_BAD', 'だめなページは理由を残して飛ばし、ほかは続ける', J(fb));
    AIQ.page = null;
    // 止める
    AIQ.delay = 300;
    const s = await call('applyPlan', { action:'build', rows:[1, 2, 3] });
    await page.waitForFunction(() => SCN_BUILD.current === 1);
    const stop = await call('applyPlan', { action:'buildStop' });
    await waitBuild();
    AIQ.delay = 0;
    const sb = (await scn()).build;
    check(s.ok && stop.ok && stop.stopping === true && sb.stopped === true && J(sb.done) === J([1]), 'buildStop：いま組み立て中のページが終わったところで止まる', J([stop, sb]));
    const idle = await call('applyPlan', { action:'buildStop' });
    check(idle.error?.code === 'NOT_RUNNING', '組み立てていないのに止めると NOT_RUNNING', J(idle));
    const st0 = await call('state');
    check(st0.scenario.build && st0.scenario.build.done !== undefined, 'state（detail なし）にも進み具合を出す', J(st0.scenario));
    const other = await page.evaluate(async () => { const data = snapshot(); await KomaAPI.call('project', { action:'load', data }); return { st:(await KomaAPI.call('state')).scenario, line:scnBuildLine() }; });
    check(other.st && !('build' in other.st) && other.line === '', '作品を開き直したら、前の組み立ての結果は出さない', J(other));
  }

  console.log('--- 6. 中継が無い・キーが無い ---');
  {
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:'', model:'m' }));
    sent = [];
    const nokey = [await call('applyPlan', { action:'outline' }), await call('applyPlan', { action:'build' }), await call('applyPlan', { action:'plan', row:1 })];
    check(nokey.every(x => x.error?.code === 'NO_API_KEY') && sent.length === 0, 'キーが無ければ AI を呼ばずに NO_API_KEY', J(nokey.map(x => x.error)));
    const hosted = await browser.newPage({ locale:'ja-JP' });
    const herr = []; collectPageErrors(hosted, herr);
    await openHosted(hosted, studio);
    const h = await hosted.evaluate(async () => {
      await KomaAPI.call('applyPlan', { action:'scenario', story:'# 第1話\nx', pages:[{ summary:'a', panels:4 }] });
      return { codes:[await KomaAPI.call('applyPlan', { action:'outline' }), await KomaAPI.call('applyPlan', { action:'build' }), await KomaAPI.call('applyPlan', { action:'plan', row:1 })].map(x => x.error && x.error.code),
        layout:(await KomaAPI.call('applyPlan', { action:'layout' })).ok,
        shown:['scn-outline', 'scn-build', 'scn-make'].map(id => getComputedStyle(document.getElementById(id)).display !== 'none' && document.getElementById(id).offsetParent !== null) };
    });
    check(h.codes.join() === 'NO_RELAY,NO_RELAY,NO_RELAY' && h.layout, '中継の無い配布形態では AI を使う命令だけ NO_RELAY（AI を使わない layout は動く）', J(h));
    check(h.shown.every(x => !x), '配布サイト版では AI のボタンを出さない', J(h.shown));
    check(herr.length === 0, '配布サイト版で例外・警告が無い', herr.join(' / '));
    await hosted.close();
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:'sk-dummy-s3', model:'m' }));
  }

  console.log('--- 7. 画面 ---');
  {
    await fresh();
    await call('applyPlan', { action:'scenario', story:STORY });
    await page.click('#btn-scn');
    const ui = () => page.evaluate(() => ({ msg:document.getElementById('scn-msg').textContent, bmsg:document.getElementById('scn-bmsg').textContent, rows:state.scenario ? state.scenario.pages.length : 0,
      build:document.getElementById('scn-build').textContent, outline:document.getElementById('scn-outline').disabled, outlineOn:document.getElementById('scn-outline').classList.contains('on') }));
    sent = [];
    await page.click('#scn-outline');
    await page.waitForFunction(() => state.scenario.pages.length === 2);
    let u = await ui();
    check(u.rows === 2 && u.msg === '' && kinds() === 'outline', '表が空なら、案をそのまま入れる', J([u, kinds()]));
    await call('applyPlan', { action:'layout' });
    AIQ.outline = [{ pages:[{ summary:'新しい1', panels:4 }, { summary:'新しい2', panels:4 }, { summary:'新しい3', panels:3 }], synopsis:'新しいあらすじ' }];
    await page.click('#scn-outline');
    await page.waitForFunction(() => document.getElementById('scn-outline').classList.contains('on'));
    u = await ui();
    check(u.rows === 2 && u.msg === '今の表（2 行）を、新しい案（3 行）で丸ごと入れ替えます。もう一度押すと入れ替えます', '行があれば、丸ごと入れ替えることを1行で確かめる（表はまだ変えない）', J(u));
    await shot('1-replace');
    sent = [];
    await page.click('#scn-outline');
    await page.waitForFunction(() => state.scenario.pages.length === 3);
    u = await ui();
    check(u.rows === 3 && !u.outlineOn && sent.length === 0 && (await scn()).pages[0].summary === '新しい1' && (await scn()).pages[0].page === null, '2回目で入れ替える（AI は呼ばない。ページとの結びも外れる）', J([u, kinds()]));
    await page.evaluate(() => KomaAPI.call('undo'));
    check((await scn()).pages.length === 2, '入れ替えは undo 1回で戻る');
    // 確かめのあいだに表を直したら、確かめを外す
    AIQ.outline = [{ pages:[{ summary:'x', panels:4 }], synopsis:'s' }];
    await page.click('#scn-outline');
    await page.waitForFunction(() => document.getElementById('scn-outline').classList.contains('on'));
    await page.click('#scn-add');
    await page.waitForFunction(() => state.scenario.pages.length === 3);
    u = await ui();
    check(!u.outlineOn && u.msg === '', '確かめのあいだに表を直したら、確かめを外す', J(u));

    // まとめて組み立てる・停止
    await call('applyPlan', { action:'layout' });
    AIQ.delay = 300;
    await page.click('#scn-build');
    await page.waitForFunction(() => SCN_BUILD.running && document.getElementById('scn-build').textContent === '停止');
    u = await ui();
    await page.waitForFunction(() => SCN_BUILD.current === 1 && document.querySelector('.scnrow.busy'));
    check(/^⏳ 組み立て 0\/3（だめ 0・飛ばした 0）$/.test(u.bmsg) && u.outline && (await page.evaluate(() => [...document.querySelectorAll('.scnrow')].map(r => r.classList.contains('busy') ? 1 : 0).join(''))) === '100',
      '組み立て中は「停止」になり、進み具合を数で出し、いま組み立てている行に枠を付ける。表の案は作れない', J(u));
    await shot('2-building');
    await page.click('#scn-build');
    await waitBuild();
    AIQ.delay = 0;
    u = await ui();
    check(u.build === 'まとめて組み立てる' && /^⏹ 組み立て 1\/3/.test(u.bmsg), '「停止」で止まる', J(u));
    await page.click('#scn-build');
    await waitBuild();
    u = await ui();
    check(u.bmsg === '✅ 組み立て 2/2（だめ 0・飛ばした 0）', 'もう一度押すと、残りを組み立てる', J(u));
    await page.click('#scn-close');

    // 帯の「このページを組み立てる／作り直す」
    await call('applyPlan', { action:'scenario', pages:[...(await scn()).pages.map(p => ({ summary:p.summary, panels:p.panels, pageId:p.pageId })), { summary:'夜', panels:4 }] });
    await call('applyPlan', { action:'layout' });
    await call('project', { action:'ui', names:true });
    const night = await page.evaluate(() => scenarioPage(state.scenario.pages[3]) + 1), other = await page.evaluate(() => scenarioPage(state.scenario.pages[0]) + 1);
    await call('pages', { action:'goto', index:night });
    const band = () => page.evaluate(() => ({ shown:!document.getElementById('scn-strip-ai').hidden, label:document.getElementById('scn-make').textContent, msg:document.getElementById('scn-strip-msg').textContent, st:document.getElementById('scn-strip-st').textContent }));
    let b = await band();
    check(b.shown && b.label === 'このページを組み立てる' && b.msg === '', 'ト書き・台詞がまだのページは「このページを組み立てる」', J(b));
    const undo0 = await page.evaluate(() => { undoStack.length = 0; return 0; });   // 履歴は30段で頭打ち。段数を数えるので空から（§14）
    await page.click('#scn-make');
    await waitBuild();
    await page.waitForFunction(() => document.getElementById('scn-make').textContent === 'このページを作り直す');
    b = await band();
    check(b.st === '組み立て済み' && b.msg === '✅ 組み立て 1/1（だめ 0・飛ばした 0）' && (await page.evaluate(() => undoStack.length)) - undo0 === 1, '押すとそのページだけ組み立てる（undo 1段）', J(b));
    await page.evaluate(() => KomaAPI.call('setPanel', { panelId:state.panels[1].id, prompt:'手で直した' }));
    sent = [];
    await page.click('#scn-make');
    b = await band();
    check(b.msg === 'ト書き 4 コマと吹き出し 4 個を上書きします。もう一度押すと作り直します' && sent.length === 0 && b.st === '手で書いた', '中身があれば、1回目は上書きするものを1行で見せるだけ', J(b));
    await shot('3-band-confirm');
    await call('pages', { action:'goto', index:other });
    await call('pages', { action:'goto', index:night });
    b = await band();
    check(b.msg === '', 'ページを替えたら、確かめを外す', J(b));
    await page.click('#scn-make');
    await page.click('#scn-make');
    await waitBuild();
    await page.waitForFunction(() => document.getElementById('scn-strip-st').textContent === '組み立て済み');
    check((await page.evaluate(() => state.panels[1].prompt)) === 'BG 1' && kinds() === 'page', '2回目で作り直す（手で書いたページも）', kinds());
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:'', model:'m' }));
    await page.click('#scn-make'); await page.click('#scn-make');
    await page.waitForFunction(() => document.getElementById('scn-strip-msg').textContent.startsWith('⚠'));
    b = await band();
    check(b.msg.startsWith('⚠ 構成AIのAPIキーが設定されていません'), '断られたら、帯に理由を出す', J(b));
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:'sk-dummy-s3', model:'m' }));

    // 7言語
    await page.click('#btn-scn');
    for (const lang of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){
      await page.evaluate(l => setLang(l), lang);
      await page.evaluate(() => { scnArm = state.pages[state.cur].id; syncScenario(); });
      const tx = await page.evaluate(() => [document.getElementById('scn-outline').textContent, document.getElementById('scn-build').textContent, document.getElementById('scn-make').textContent,
        document.getElementById('scn-strip-msg').textContent, document.getElementById('scn-bmsg').textContent]);
      const re = lang.startsWith('zh') ? /[぀-ヿ]/ : /[぀-ヿ一-鿿]/;
      check(tx.every(x => x && !re.test(x)), `${lang}: 新しい文言に日本語が残らない`, J(tx));
    }
    await page.evaluate(() => { scnArm = null; setLang('ja'); });
    await page.click('#scn-close');
  }

  console.log('--- 8. describe と MCP ---');
  {
    const d = await call('describe');
    const ap = d.verbs ? d.verbs.applyPlan : (d.commands || []).find(x => x.name === 'applyPlan');
    const s = J(ap);
    check(['outline', 'build', 'buildStop'].every(x => s.includes(x)) && s.includes('row') && s.includes('force'), 'describe の applyPlan に outline・build・buildStop・row・force がある', s.slice(0, 300));
    const mcp = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
    check(/scope: z\.object\(\{\}\)\.passthrough\(\)\.nullable\(\)\.optional\(\)/.test(mcp) && /synopsis: z\.object\(\{ text: z\.string\(\), from: z\.string\(\) \}\)/.test(mcp), 'MCP の applySpec の scenario に、描く範囲とあらすじがある（落とさない）');
  }

  check(errors.length === 0, 'ページの例外・警告が無い', errors.join(' / '));
} finally {
  await browser.close();
}
console.log(failures ? `\nFAIL: ${failures} 件` : '\nPASS: シナリオの AI');
process.exit(failures ? 1 : 0);
