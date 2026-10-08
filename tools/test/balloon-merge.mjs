/**
 * KomaAPI の命令統合（上限20の維持）の受け入れ試験。
 *
 *   1. 動詞は lib/verbs.mjs の一覧どおりで、旧名は一覧にない
 *   2. 統合前と同じ手順を統合後の名前で流すと、各結果と作品JSONが統合前と一致する
 *      （統合前の結果は fixtures/balloon-ops.expected.json。作り方は fixtures/balloon-ops.gen.mjs）
 *      作品JSON・吹き出しの比較では、書体で変わる項目だけを完全一致から外す（下記）。他の項目はすべて完全一致
 *   3. 旧名で呼ぶと RENAMED_COMMAND が返り、新しい名前と渡し方を案内する（dryRun・batch でも同じ）
 *   4. balloon は action が必須
 *   5. describe の destructiveIf：形の約束（destructive:false に付けない・引数定義に存在する値だけ）と、
 *      dryRun の destructive が describe の条件と一致すること（判定は試験側で別に実装して比べる）
 *   6. CLI で balloon を使うと作業ファイルに保存される（driver の MUTATING の退行防止）
 *
 * 書体で変わるため完全一致から外す項目（比較用データは Linux＋Noto CJK で作ったので、書体の違う環境では値が変わる）
 *   対象の吹き出し：自動の大きさ合わせが有効（autoFit が false でない）・横書き・描き文字（fx）でないもの
 *     この条件のときだけ、横幅を Canvas の measureText で測る（src/studio.template.html の autoFitSize / measureText）
 *   外す項目：
 *     w … 測った文字の横幅から決まる
 *     x … 中心を保って w を変えるので、w に連動して変わる
 *   外さない項目：h（行数×行間で決まる）、y、縦書き・描き文字・autoFit:false の吹き出しの全項目、その他の全項目
 *   外した項目の代わりに確かめること（書体に依存しない条件）：
 *     w が有限で、自動合わせの下限 40 以上
 *     横の中心 x + w/2 が統合前と同じ（誤差 1 以内。state detail は x と w を別々に整数へ丸めるため）
 *     対象の吹き出しの組が統合前と同じで、1つ以上ある（外す対象が黙って空にならない）
 *
 * 使い方: node tools/test/balloon-merge.mjs（要 Chromium）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { StudioDriver } from '../src/driver.mjs';
import { VERBS, VERB_COUNT } from './lib/verbs.mjs';
import { runScenario, NEW } from './lib/balloon-scenario.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CLI = path.join(ROOT, 'tools/src/cli.mjs');
const OLD_NAMES = { addBalloon: ['balloon', 'add'], setBalloon: ['balloon', 'set'],
                    deleteBalloon: ['balloon', 'delete'], aiModels: ['aiStatus', 'models'] };

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 書体で変わる項目（冒頭のコメント参照）を除いて、作品JSON・吹き出しを比べる。
// measuredIds は統合前の作品JSONから規則で選んだ id（state detail には autoFit が無いため、作品JSONで決める）
const MIN_AUTOFIT_W = 40;
const isMeasured = b => b.autoFit !== false && b.type !== 'fx' && !b.vertical;
function collectBalloons(node, out = []) {
  if (Array.isArray(node)) node.forEach(n => collectBalloons(n, out));
  else if (node && typeof node === 'object') {
    if (typeof node.id === 'string' && typeof node.type === 'string' && 'text' in node) out.push(node);
    Object.values(node).forEach(v => collectBalloons(v, out));
  }
  return out;
}
const measuredIdsOf = spec => collectBalloons(spec).filter(isMeasured).map(b => b.id).sort();
/** 書体で変わる項目を除いて比べる。{ ok, reason } を返す */
function sameExceptFontMeasured(actual, expected, measuredIds) {
  if (!measuredIds.length) return { ok: false, reason: '書体で変わる吹き出しが1つも無い（外す対象が空）' };
  const got = structuredClone(actual);
  const exp = collectBalloons(expected);
  const byId = new Map(exp.map(b => [b.id, b]));
  const seen = [];
  for (const g of collectBalloons(got)) {
    if (!measuredIds.includes(g.id)) continue;
    const e = byId.get(g.id);
    if (!e) return { ok: false, reason: `統合前に無い吹き出し: ${g.id}` };
    if (!(Number.isFinite(g.w) && g.w >= MIN_AUTOFIT_W))
      return { ok: false, reason: `${g.id}: w が有限で ${MIN_AUTOFIT_W} 以上でない（${g.w}）` };
    const cg = g.x + g.w / 2, ce = e.x + e.w / 2;
    if (!(Number.isFinite(cg) && Math.abs(cg - ce) <= 1))
      return { ok: false, reason: `${g.id}: 横の中心が統合前と違う（${cg} と ${ce}）` };
    g.x = e.x; g.w = e.w;   // 条件を満たしたので、残りの完全一致の比較から外す
    seen.push(g.id);
  }
  if (!same(seen.sort(), measuredIds)) return { ok: false, reason: `書体で変わる吹き出しの組が違う（${seen} と ${measuredIds}）` };
  if (!same(got, expected)) return { ok: false, reason: '書体に依存しない項目が統合前と違う' };
  return { ok: true };
}

delete process.env.KOMA_SERVER;
let d = null;
try {
  console.log('\n--- 1. 動詞の一覧 ---');
  d = await new StudioDriver({ session: false, actor: 'test:balloon-merge' }).open();
  const verbs = await d.page.evaluate(() => KomaAPI.verbs);
  check(verbs.length === VERB_COUNT, `KomaAPI.verbs は ${VERB_COUNT} 個`, String(verbs.length));
  check(same(verbs, VERBS), 'KomaAPI.verbs は lib/verbs.mjs の一覧・順序どおり', verbs.join(' '));
  check(Object.keys(OLD_NAMES).every(n => !verbs.includes(n)), '旧名は一覧にない', verbs.join(' '));

  console.log('\n--- 2. 統合前と同じ結果になる（作品JSONで比較） ---');
  const expected = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures/balloon-ops.expected.json'), 'utf8'));
  // 統合のあとで意図して変えた振る舞い。比較用データ（統合前の版の出力）は作り直さず、ここで同じ変更を当ててから比べる
  //   #139-1: ページ直置きの吹き出しの front:true は、ページの要素の並びでも末尾（最前面）へ移す。
  //           統合前は実体の並びだけを変えていたので、直置きの吹き出しでは見た目が変わらなかった
  //   #139-2: コマに収めた吹き出しは、ページの要素の並びに入れない（コマの層で描く）。
  //           統合前は「自由配置→コマへ」で並びに残り、切り取らない絵がもう1枚描かれていた
  {
    const front = expected.steps.find(s => s.label === 'set: 最前面へ');
    const id = front && front.result && front.result.balloonId;
    const pg = expected.spec.pages[0];
    const at = pg.elements.findIndex(el => el.t === 'object' && el.id === id);
    if (at < 0) throw new Error('比較用データに、最前面へ移した直置きの吹き出しが見つかりません');
    pg.elements.push(pg.elements.splice(at, 1)[0]);
    const inPanel = new Set(expected.balloons.filter(b => b.clip === 'panel').map(b => b.id));
    const before = pg.elements.length;
    pg.elements = pg.elements.filter(el => !(el.t === 'object' && inPanel.has(el.id)));
    if (pg.elements.length !== before - 1) throw new Error('比較用データで、並びに残ったコマ内の吹き出しが1つではありません');
  }
  // この試験は「命令をまとめ直しても結果が同じ」を確かめる。#159 で吹き出しを足すときの文字の大きさを小さくしたので、
  // 統合前の結果（期待値）と比べるこの手順の間だけ、足すときの大きさを以前の式に戻す（新しい大きさは balloon-size-159.mjs が確かめる）
  await d.page.evaluate(() => {
    addBalloonSize = w => Math.round(Math.min(44, w / 7));
    planBalloonSize = bw => Math.round(Math.min(38, bw / 11));
  });
  const got = await runScenario(d, NEW);
  check(got.steps.length === expected.steps.length, `手順の数が同じ（${expected.steps.length}）`, got.steps.length);
  expected.steps.forEach((e, i) => {
    const g = got.steps[i];
    check(g && g.label === e.label && same(g.result, e.result), `同じ結果: ${e.label}`,
          JSON.stringify({ expected: e.result, got: g && g.result }));
  });
  const measuredIds = measuredIdsOf(expected.spec);
  check(same(measuredIdsOf(got.spec), measuredIds), `書体で変わる吹き出しの組が統合前と同じ（${measuredIds.join(', ')}）`,
        JSON.stringify(measuredIdsOf(got.spec)));
  const cmpSpec = sameExceptFontMeasured(got.spec, expected.spec, measuredIds);
  check(cmpSpec.ok, '最後の作品JSON（state format:spec）が統合前と一致（書体で変わる x・w は条件で確認）',
        cmpSpec.reason + ' ' + JSON.stringify(got.spec).slice(0, 300));
  const cmpDetail = sameExceptFontMeasured(got.balloons, expected.balloons, measuredIds);
  check(cmpDetail.ok, '吹き出しの全項目（state detail）が統合前と一致（書体で変わる x・w は条件で確認）',
        cmpDetail.reason + ' ' + JSON.stringify(got.balloons).slice(0, 300));

  console.log('\n--- 3. 旧名は新しい名前を案内する ---');
  for (const [old, [verb, action]] of Object.entries(OLD_NAMES)) {
    const before = (await d.call('state', { detail: true })).balloons.length;
    const r = await d.call(old, { balloonId: 'o10', panelId: 'p6', type: 'bubble', text: 'old' });
    const e = r.error || {};
    check(r.ok === false && e.code === 'RENAMED_COMMAND', `${old} は RENAMED_COMMAND`, JSON.stringify(r));
    check(e.renamedTo && e.renamedTo.verb === verb && e.renamedTo.args && e.renamedTo.args.action === action,
          `${old} → ${verb} {action:"${action}"} を機械可読で返す`, JSON.stringify(e.renamedTo));
    check(String(e.message).includes(verb) && String(e.hint).includes(action), `${old} の文面に新しい名前と action がある`, JSON.stringify(e));
    const dry = await d.call(old, {}, { dryRun: true });
    check(dry.ok === false && dry.error.code === 'RENAMED_COMMAND', `${old} の dryRun も RENAMED_COMMAND`, JSON.stringify(dry));
    check((await d.call('state', { detail: true })).balloons.length === before, `${old} は何も変えない`);
  }
  const b = await d.page.evaluate(() => KomaAPI.batch([{ verb: 'addBalloon', args: { type: 'text', text: 'x' } }]));
  check(b.ok === false && b.error.code === 'RENAMED_COMMAND', 'batch の中の旧名も RENAMED_COMMAND', JSON.stringify(b));
  const unk = await d.call('noSuchVerb', {});
  check(unk.ok === false && unk.error.code === 'UNKNOWN_COMMAND', '本当に無い名前は従来どおり UNKNOWN_COMMAND', JSON.stringify(unk));

  console.log('\n--- 4. balloon の action は必須 ---');
  const n0 = (await d.call('state', { detail: true })).balloons.length;
  for (const a of [{ type: 'bubble', text: 'x' }, { action: 'remove', balloonId: 'o10' }, { action: 'toString' }]) {
    const r = await d.call('balloon', a);
    check(r.ok === false && r.error.code === 'BAD_ACTION', `action=${a.action} は BAD_ACTION`, JSON.stringify(r));
  }
  check((await d.call('state', { detail: true })).balloons.length === n0, 'BAD_ACTION では吹き出しは増減しない');

  console.log('\n--- 5. describe の destructiveIf ---');
  const desc = (await d.call('describe', {})).commands;
  check(same(desc.map(c => c.name), VERBS), 'describe の順序は lib/verbs.mjs どおり', desc.map(c => c.name).join(' '));
  const byName = Object.fromEntries(desc.map(c => [c.name, c]));
  check(byName.balloon.destructive === true && same(byName.balloon.destructiveIf, [{ action: ['delete'] }]),
        'balloon は delete のときだけ破壊的', JSON.stringify(byName.balloon.destructiveIf));
  // 形の約束
  for (const c of desc) {
    if (c.destructiveIf === undefined) continue;
    check(c.destructive === true, `${c.name}: destructiveIf があるなら destructive:true`, JSON.stringify(c));
    check(Array.isArray(c.destructiveIf) && c.destructiveIf.length > 0, `${c.name}: destructiveIf は空でない配列`, JSON.stringify(c.destructiveIf));
    for (const cond of c.destructiveIf) for (const [k, vals] of Object.entries(cond)) {
      const spec = c.args && c.args[k];
      check(typeof spec === 'string', `${c.name}: 条件の引数 ${k} が args にある`, JSON.stringify(Object.keys(c.args || {})));
      check(Array.isArray(vals) && vals.length > 0, `${c.name}.${k}: 値は空でない配列`, JSON.stringify(vals));
      for (const v of vals) {
        const okv = v === '*' || (typeof v === 'boolean' ? /boolean/.test(spec) : String(spec).includes(`'${v}'`));
        check(okv, `${c.name}.${k}: 値 ${JSON.stringify(v)} が引数定義にある`, spec);
      }
    }
    if (c.defaults) for (const k of Object.keys(c.defaults))
      check(c.args && typeof c.args[k] === 'string', `${c.name}: defaults の ${k} が args にある`);
  }
  // dryRun と describe の一致。条件の読み方は試験側で別に実装する
  const expectDestructive = (c, args) => {
    if (!c.destructive) return false;
    if (!c.destructiveIf) return true;
    const a = { ...(c.defaults || {}), ...args };
    return c.destructiveIf.some(cond => Object.keys(cond).every(k =>
      cond[k].includes('*') ? (k in a && a[k] !== undefined) : cond[k].includes(a[k])));
  };
  const actionsOf = spec => (String(spec || '').match(/'([A-Za-z]+)'/g) || []).map(s => s.slice(1, -1));
  let compared = 0;
  for (const c of desc) {
    const cases = [{}];
    if (c.args && c.args.action) for (const act of actionsOf(c.args.action)) cases.push({ action: act });
    if (c.destructiveIf) for (const cond of c.destructiveIf) {
      const hit = {}, miss = {};
      for (const [k, vals] of Object.entries(cond)) { hit[k] = vals[0] === '*' ? [] : vals[0]; }
      cases.push(hit);
      for (const k of Object.keys(cond)) if (typeof cond[k][0] === 'boolean') { miss[k] = !cond[k][0]; cases.push(miss); }
    }
    for (const args of cases) {
      const r = await d.call(c.name, args, { dryRun: true });
      compared++;
      check(r.ok === true && r.destructive === expectDestructive(c, args),
            `dryRun ${c.name} ${JSON.stringify(args)} → destructive=${expectDestructive(c, args)}`, JSON.stringify(r));
    }
  }
  check(compared >= 40, `dryRun と describe を ${compared} 通り比べた`, compared);
  // 代表値（仕様として固定）
  const dry = async (v, a) => (await d.call(v, a, { dryRun: true })).destructive;
  check(await dry('balloon', { action: 'add' }) === false && await dry('balloon', { action: 'set' }) === false
        && await dry('balloon', { action: 'delete' }) === true, 'balloon: add/set は非破壊、delete は破壊的');
  check(await dry('applyTemplate', {}) === false && await dry('applyTemplate', { keepContent: false }) === true,
        'applyTemplate: keepContent の既定(true)では非破壊、false で破壊的');
  check(await dry('assets', {}) === false && await dry('assets', { action: 'clear' }) === true, 'assets: 既定(list)は非破壊、clear は破壊的');
  check(await dry('applySpec', {}) === true && await dry('undo', {}) === true, 'applySpec / undo は常に破壊的');
  check(await dry('aiStatus', { action: 'models' }) === false, 'aiStatus models は非破壊');
  await d.close({ save: false }); d = null;

  console.log('\n--- 6. CLI の balloon は作業ファイルに保存される ---');
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-balloon-merge-'));
  const env = { ...process.env, KOMA_SESSION: path.join(TMP, '.koma-session.json') };
  delete env.KOMA_SERVER;
  const cli = (...args) => {
    try { return JSON.parse(execFileSync('node', [CLI, ...args], { encoding: 'utf8', env }).match(/\{[\s\S]*\}/)[0]); }
    catch (e) { return JSON.parse(String(e.stdout).match(/\{[\s\S]*\}/)[0]); }
  };
  const balloonsInSession = () => {
    const s = cli('state', '--detail');
    return s.balloons || [];
  };
  try {
    check(cli('call', 'applySpec', '--json', JSON.stringify({ pages: [{ template: 'v4ochi' }] })).ok === true, '前提：作品を作る');
    const pid = cli('state', '--detail').panels[0].id;
    const add = cli('call', 'balloon', '--json', JSON.stringify({ action: 'add', panelId: pid, type: 'bubble', text: 'CLIで追加' }));
    check(add.ok === true, 'CLI: balloon add が通る', JSON.stringify(add));
    let bl = balloonsInSession();
    check(bl.length === 1 && bl[0].text === 'CLIで追加', 'CLI: add が次のプロセスに残る（保存された）', JSON.stringify(bl));
    cli('call', 'balloon', '--json', JSON.stringify({ action: 'set', balloonId: add.balloonId, text: 'CLIで変更' }));
    bl = balloonsInSession();
    check(bl.length === 1 && bl[0].text === 'CLIで変更', 'CLI: set が次のプロセスに残る', JSON.stringify(bl));
    cli('call', 'balloon', '--json', JSON.stringify({ action: 'delete', balloonId: add.balloonId }));
    check(balloonsInSession().length === 0, 'CLI: delete が次のプロセスに残る');
    const old = cli('call', 'addBalloon', '--json', JSON.stringify({ panelId: pid, type: 'bubble', text: 'x' }));
    check(old.ok === false && old.error.code === 'RENAMED_COMMAND', 'CLI: 旧名は RENAMED_COMMAND', JSON.stringify(old));
    check(balloonsInSession().length === 0, 'CLI: 旧名では作品が変わらない');
  } finally { fs.rmSync(TMP, { recursive: true, force: true }); }
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
} finally {
  if (d) await d.close({ save: false });
}

console.log(failures ? `\n${failures} 件失敗` : '\nすべて成功');
process.exit(failures ? 1 : 0);
