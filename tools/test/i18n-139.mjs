/** 多言語の漏れ（#139 の 3）の回帰試験。
 * A. ページのレイヤー一覧・はみ出しの選択肢・レイヤー欄の見出し・選択中の表示・コマ割りの選択・枠の固定の一覧が、
 *    日本語・英語以外の画面でもその言語になる（「ja でなければ英語」の直書きをやめた）
 * B. 手描きのエラー：画面から起きうるものは画面の言語、API 向けのものは英語で代用
 * C. 「コマ割りのみPNG」のコマ番号が画面の言語（決定⑤）
 * D. 構成AIに、台詞を画面の言語で書かせる（決定③）。テーマの前置きは画面と API で同じ
 * E. ページの層から「コマの中へ」は元のコマへ戻す（決定⑥）
 * F. 書き出しのファイル名は komacut- で始まる（決定⑦）
 * G. AI の既定モデル（決定②）：core の AI_DEFAULTS が正本。見つからないと返ったら、その場で一覧を取って候補を出す
 * H. 公開前の確認スクリプト tools/check-models.mjs（鍵は伏せる・別名は注意・鍵の無い提供元は飛ばす）
 * I. ネーム列（見出しのコマ数とページ数・カードの絵の有無・ページの区切り・まとめて生成の一覧）が画面の言語になる。
 *    途中で言語を変えても、コマ割りの選択肢とまとめて生成の一覧が組み直される（Komacut #88 の公開前の直し③）
 * J. ツールチップ（title）が7言語で訳される（ネーム列・コマの形の調整・層の一覧・素材の窓・書き出しの窓。層の不透明度は数入り）。
 *    文言は見出しを1回だけ書く形・短い訳（2026-11-26 決定）。日本語に戻すと日本語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/i18n-139.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { AI_DEFAULTS } from '../../src/core.mjs';
import { checkModels } from '../check-models.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- H. 公開前の確認スクリプト ---');
{
  const lists = {
    'https://api.anthropic.com/v1/models': { data: [{ id: 'claude-sonnet-5' }, { id: 'claude-opus-5-5' }] },
    'https://api.openai.com/v1/models': { data: [{ id: 'gpt-6-sol' }, { id: 'gpt-image-2.5-sunburst' }] },
    'https://api.x.ai/v1/models': { data: [{ id: 'grok-4.7' }, { id: 'grok-imagine-image-2.0' }] },
  };
  const fetchImpl = async (url) => {
    const u = String(url).split('?')[0];
    if (lists[u]) return new Response(JSON.stringify(lists[u]), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ error: { message: 'bad key SECRET-XAI-KEY-123' } }), { status: 401 });
  };
  const logs = [];
  const r = await checkModels({ env: { ANTHROPIC_API_KEY: 'SECRET-ANT', OPENAI_API_KEY: 'SECRET-OAI', XAI_API_KEY: 'SECRET-XAI-KEY-123' }, fetchImpl, log: s => logs.push(s) });
  const line = k => logs.find(l => l.includes(k)) || '';
  check(/^PASS text\/anthropic: claude-sonnet-5/.test(line('text/anthropic')), '一覧にある固定の名前は PASS', line('text/anthropic'));
  check(/^FAIL text\/openai: gpt-6-astra/.test(line('text/openai')) && /候補: gpt-6-sol/.test(line('text/openai')), '一覧に無い固定の名前は FAIL で候補を出す', line('text/openai'));
  check(/^WARN text\/xai: grok-latest（別名）/.test(line('text/xai')), '一覧に無い別名は WARN', line('text/xai'));
  check(/^SKIP text\/google/.test(line('text/google')) && /GEMINI_API_KEY/.test(line('text/google')), '鍵の無い提供元は飛ばす', line('text/google'));
  check(!logs.join('\n').includes('SECRET'), '鍵は出力に出ない', logs.filter(l => l.includes('SECRET')).join(' / '));
  check(r.fail === 2 && r.pass === 1 && r.warn === 2 && r.skip === 2, '集計', JSON.stringify(r));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const STUDIO = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'ja-JP', acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));
  return { ctx, page, errs };
}
const tiny = page => page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 6; c.height = 6;
  const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 6, 6); return c.toDataURL('image/png');
});

try {
  console.log('--- A. 画面の表示が各言語になる ---');
  {
    const { ctx, page, errs } = await open();
    // ページの層に吹き出しを1つ置き、レイヤー一覧を出す
    await page.evaluate(async () => {
      const st = await KomaAPI.call('state', {});
      const r = await KomaAPI.call('balloon', { action: 'add', panelId: st.panels[0].id, type: 'bubble', text: 'A' });
      await KomaAPI.call('balloon', { action: 'set', balloonId: r.balloonId, clip: 'free' });
    });
    const expect = {
      en: { panel: 'Panel 1', clip: ['Anywhere (can go outside the page)', 'Keep inside the page', 'Keep inside panel 1'], back: 'Backward', sel: 'Panel 1 selected', keep: /^Keep the current layout \(.+ \/ 4 panels\)$/, lock: 'Panel 1 🔒 Locked' },
      ko: { panel: '칸 1', clip: ['어디든 자유(페이지 밖도 가능)', '페이지 안에 두기', '칸 1 안에 두기'], back: '뒤로', sel: '칸 1 선택 중', keep: /^지금 칸 나누기 유지\(.+ \/ 4칸\)$/, lock: '칸 1 🔒 확정' },
      'zh-CN': { panel: '分格 1', clip: ['任意位置（可超出页面）', '保持在页面内', '保持在分格 1 内'], back: '往后', sel: '已选中 分格 1', keep: /^保留当前的分格（.+ \/ 4 格）$/, lock: '分格 1 🔒 已确定' },
      fr: { panel: 'Case 1', clip: ['N’importe où (peut sortir de la page)', 'Garder dans la page', 'Garder dans la case 1'], back: 'Reculer', sel: 'Case 1 sélectionnée', keep: /^Garder la mise en page actuelle \(.+ \/ 4 cases\)$/, lock: 'Case 1 🔒 Verrouillée' },
    };
    for (const [lang, e] of Object.entries(expect)) {
      const r = await page.evaluate(lang => {
        setLang(lang);
        state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
        syncPageLayersUI(); syncKeepTpl();
        const rows = [...document.querySelectorAll('#page-layers-list > div')].map(d => d.textContent);
        const o = state.objects[0]; const opts = CLIP_OPTS();
        const tmp = document.createElement('select'); tmp.innerHTML = opts;
        return { rows, aux: document.getElementById('pal-pagelayers-aux')?.textContent || '',
          clip: [...tmp.options].slice(0, 3).map(x => x.textContent), layersFor: document.getElementById('layers-for').textContent,
          sel: document.getElementById('sel-info').textContent, keep: document.getElementById('ai-keeptpl').textContent,
          lock: (syncFrameUI(), document.querySelector('#fix-list span')?.textContent || '') };
      }, lang);
      check(r.rows.some(x => x.startsWith(e.panel)) && r.rows.some(x => x.includes(e.back)), `${lang}: ページのレイヤー一覧がその言語`, JSON.stringify(r.rows.slice(0, 2)));
      check(!/[ぁ-ん]|ページの層|奥へ|要素/.test(r.rows.join('') + r.aux), `${lang}: 一覧に日本語が残らない`, JSON.stringify([r.rows, r.aux]));
      check(JSON.stringify(r.clip) === JSON.stringify(e.clip), `${lang}: はみ出しの選択肢がその言語`, JSON.stringify(r.clip));
      check(r.layersFor === e.panel, `${lang}: レイヤー欄の見出しがその言語`, r.layersFor);
      check(r.sel.startsWith(e.sel), `${lang}: 選択中の表示がその言語`, r.sel);
      check(e.keep.test(r.keep), `${lang}: コマ割りの選択がその言語`, r.keep);
      check(r.lock === e.lock, `${lang}: 枠の固定の表示がその言語`, r.lock);
    }
    await page.evaluate(() => setLang('ja'));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- B. 手描きのエラー ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => {
      const out = {};
      for (const l of ['ja', 'en', 'ko', 'es']) {
        setLang(l);
        out[l] = { vol: paintErrText({ code: 'BAD_PAINT_VOLUME', message: '描画量が上限を超えています' }),
                   api: paintErrText({ code: 'BAD_REQUEST_ID', message: 'requestId が不正です' }) };
      }
      setLang('ja'); return out;
    });
    check(r.ja.vol === '⚠ 描画量が上限を超えています', '日本語は原文');
    check(/^⚠ Too much drawing/.test(r.en.vol) && /^⚠ 한 번에 그린 양/.test(r.ko.vol) && /^⚠ Demasiado dibujo/.test(r.es.vol), '画面から起きうるエラーは画面の言語', JSON.stringify(r));
    check(/^⚠ requestId must be/.test(r.ko.api) && /^⚠ requestId must be/.test(r.es.api), 'API 向けのエラーは英語で代用', JSON.stringify([r.ko.api, r.es.api]));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- C. コマ割りのみPNG のコマ番号 ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => {
      const out = {};
      const orig = CanvasRenderingContext2D.prototype.fillText;
      for (const l of ['ja', 'en', 'ko']) {
        setLang(l);
        const got = [];
        CanvasRenderingContext2D.prototype.fillText = function (s) { got.push(s); return orig.apply(this, arguments); };
        try { const c = document.createElement('canvas'); c.width = PW(); c.height = PH(); renderLayoutOnly(c.getContext('2d')); }
        finally { CanvasRenderingContext2D.prototype.fillText = orig; }
        out[l] = got;
      }
      setLang('ja'); return out;
    });
    check(r.ja[0] === 'コマ 1' && r.en[0] === 'Panel 1' && r.ko[0] === '칸 1' && r.en.length === 4, '番号は画面の言語', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- D. 構成AIの言語 ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => {
      const out = {};
      for (const l of ['ja', 'en', 'ko', 'fr']) { setLang(l); out[l] = { sys: planSystemPrompt(), user: planUserMessage('猫') }; }
      AI.cfg.keepTpl = false;
      for (const l of ['en', 'pt']) { setLang(l); out[l + '-free'] = planSystemPrompt(); }
      AI.cfg.keepTpl = true; setLang('ja'); return out;
    });
    check(/あなたは/.test(r.ja.sys) && r.ja.user === 'テーマ: 猫', '日本語の画面は日本語で書かせる');
    check(/dialogue in English/.test(r.en.sys) && r.en.user === 'Theme: 猫', '英語の画面は英語で書かせる');
    check(/dialogue in Korean/.test(r.ko.sys) && /Write all dialogue and fx text in Korean/.test(r.ko.sys), '韓国語の画面は台詞も擬音も韓国語で書かせる');
    check(/dialogue in French/.test(r.fr.sys) && !/like "BAM"/.test(r.fr.sys), 'フランス語の画面はフランス語（英語の擬音の例を出さない）');
    check(/dialogue in Portuguese/.test(r['pt-free']) && /panels\)/.test(r['pt-free']) && !/コマ\)/.test(r['pt-free']), 'テンプレートを選ばせるときも画面の言語。一覧に日本語の単位を混ぜない', r['pt-free'].slice(0, 80));
    // 台詞に話し手の名前を書かせない・吹き出し1つに1人。コマ割りを保つ型・選ばせる型・シナリオのページの組み立て（fix）の全部に入る
    const rule = await page.evaluate(() => {
      const o = [];
      for (const l of ['ja', 'en', 'ko']) for (const keep of [true, false]) { setLang(l); AI.cfg.keepTpl = keep; o.push([l, keep, planSystemPrompt().includes(PLAN_LINE_RULE[l === 'ja' ? 'ja' : 'en'])]); }
      for (const l of ['ja', 'en']) { setLang(l); o.push([l, 'fix', planSystemPrompt({ tpl: state.tpl, n: state.panels.length }).includes(PLAN_LINE_RULE[l])]); }
      AI.cfg.keepTpl = true; setLang('ja');
      return { o, ja: /話し手の名前を書かず/.test(PLAN_LINE_RULE.ja) && /1人のセリフだけ/.test(PLAN_LINE_RULE.ja), en: /speaker's name/.test(PLAN_LINE_RULE.en) && /one speaker's words only/.test(PLAN_LINE_RULE.en) && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(PLAN_LINE_RULE.en) };
    });
    check(rule.o.every(x => x[2]) && rule.ja && rule.en, '構成AIの指示に「台詞に話し手の名前を書かない（話し手は speaker）・吹き出し1つに1人」（全部の型。英語の型に日本語を混ぜない）', JSON.stringify(rule));
    // API の action:plan も画面と同じ前置きを使う
    let sent = null;
    await page.route('https://ai.test/v1/chat/completions', async route => {
      sent = JSON.parse(route.request().postData() || '{}');
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ panels: [{ prompt: 'p', lines: [] }] }) }, finish_reason: 'stop' }] }) });
    });
    const res = await page.evaluate(async () => {
      setLang('en');
      AI.cfg.text = { prov: 'compatible', base: 'https://ai.test/v1', key: 'TEST-NOT-A-REAL-KEY', model: 'm' };
      const out = await KomaAPI.call('applyPlan', { action: 'plan', theme: 'cats' });
      setLang('ja'); return out;
    });
    const user = sent && (sent.messages || []).find(m => m.role === 'user');
    check(user && user.content === 'Theme: cats', 'API の action:plan も画面と同じ前置き（英語の画面なら Theme:）', JSON.stringify({ user, ok: res.ok }));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- E. 「コマの中へ」は元のコマへ ---');
  {
    const { ctx, page, errs } = await open();
    const src = await tiny(page);
    const r = await page.evaluate(async src => {
      const st = await KomaAPI.call('state', {});
      const pid = st.panels[2].id;
      await KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: src });
      const L = state.panels[2].layers.find(x => x.kind === 'image');
      const lift = await KomaAPI.call('pages', { action: 'liftLayer', panelId: pid, layerId: L.id });
      const lifted = pageLayers().find(x => x.id === L.id);
      const from = lifted && lifted.liftFrom;   // 戻すと消えるので、ここで読む
      const saved = JSON.parse(snapshot()).pages[0].pageLayers.find(x => x.id === L.id);
      syncPageLayersUI();
      const row = [...document.querySelectorAll('#page-layers-list > div')].find(d => d.textContent.includes('画像'));
      [...row.querySelectorAll('button')].find(b => b.textContent === 'コマの中へ').click();
      await new Promise(res => setTimeout(res, 150));
      const back = state.panels.findIndex(p => (p.layers || []).some(x => x.id === L.id));
      const Lb = state.panels[back] && state.panels[back].layers.find(x => x.id === L.id);
      return { lift: lift.ok, from, pid, saved: saved && saved.liftFrom, back, left: 'liftFrom' in (Lb || {}) };
    }, src);
    check(r.lift && r.from === r.pid && r.saved === r.pid, '引き上げたコマを覚えて保存する', JSON.stringify(r));
    check(r.back === 2 && !r.left, '「コマの中へ」で元のコマ（3コマ目）へ戻る（以前は1コマ目）', JSON.stringify(r));
    // 覚えていない古いデータは、引き上げたときの形の中心を含むコマへ
    const r2 = await page.evaluate(async () => {
      const L = state.panels[2].layers.find(x => x.kind === 'image');
      await KomaAPI.call('pages', { action: 'liftLayer', panelId: state.panels[2].id, layerId: L.id });
      const Lp = pageLayers().find(x => x.id === L.id); delete Lp.liftFrom;
      return liftOriginPanel(Lp);
    });
    check(r2 === 2, '覚えていない古いデータは、形の中心を含むコマへ', String(r2));
    check(await page.evaluate(() => liftOriginPanel({ kind: 'image' })) === 0, '手がかりが無ければ1コマ目');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- F. 書き出しのファイル名 ---');
  {
    const { ctx, page, errs } = await open();
    await page.evaluate(() => KomaAPI.call('pages', { action: 'add' }));
    const names = await page.evaluate(async () => {
      const out = {};
      for (const what of ['png', 'plan', 'planjson', 'svg', 'zip', 'mask', 'frames', 'pdf']) {
        const r = await KomaAPI.call('export', { what }); out[what] = r.ok ? r.name : 'ERR ' + (r.error && r.error.code);
      }
      out.pdf1 = (await KomaAPI.call('export', { what: 'pdf', pages: [2] })).name;
      out.asset = assetFileName({ id: 'a1', fmt: 'png', ext: 'png', src: 'data:image/png;base64,AA' });
      return out;
    });
    check(Object.values(names).every(n => /^komacut[-.]/.test(n)), 'API の書き出しはどれも komacut で始まる', JSON.stringify(names));
    check(names.png === 'komacut-p2.png' && names.pdf1 === 'komacut-p2.pdf' && names.svg === 'komacut-frames.svg', 'ページ番号などの形は保つ', JSON.stringify(names));
    // HTML を直接開いた版では、ファイルを選べるブラウザは保存先を選ぶ画面に名前の候補を出し、選べないブラウザはダウンロードする（#258）
    const suggested = await page.evaluate(async () => {
      const keep = window.showSaveFilePicker; let name = null;
      window.showSaveFilePicker = async o => { name = o.suggestedName; throw new DOMException('選ぶのをやめた', 'AbortError'); };
      try { await saveWorkFile(); } finally { window.showSaveFilePicker = keep; }
      return name;
    });
    check(/^komacut-work-.*\.koma\.json$/.test(suggested || ''), '保存先を選ぶ画面の名前の候補も komacut-work-*.koma.json', String(suggested));
    await page.evaluate(() => { window.showSaveFilePicker = undefined; });   // 選べないブラウザ（Safari・Firefox）の役
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('ex-file-save').click())]);
    check(/^komacut-work-.*\.koma\.json$/.test(dl.suggestedFilename()), '作業ファイルは komacut-work-*.koma.json（拡張子は変えない）', dl.suggestedFilename());
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- G. AI の既定モデル ---');
  {
    const { ctx, page, errs } = await open();
    const d = await page.evaluate(() => ({
      text: Object.fromEntries(['anthropic', 'openai', 'google', 'xai'].map(k => [k, TEXT_PROVIDERS[k].model])),
      image: Object.fromEntries(['openai', 'xai', 'google'].map(k => [k, IMAGE_PROVIDERS[k].model])),
      base: TEXT_PROVIDERS.google.base,
    }));
    const want = { text: Object.fromEntries(Object.entries(AI_DEFAULTS.text).map(([k, v]) => [k, v.model])),
                   image: Object.fromEntries(Object.entries(AI_DEFAULTS.image).map(([k, v]) => [k, v.model])) };
    check(JSON.stringify({ text: d.text, image: d.image }) === JSON.stringify(want), '画面の既定モデルは core の AI_DEFAULTS', JSON.stringify(d));
    check(want.text.xai === 'grok-latest' && want.text.google === 'gemini-flash-latest' && want.image.xai === 'grok-imagine-image', '別名のあるところは別名');
    check(want.text.anthropic === 'claude-sonnet-5' && want.text.openai === 'gpt-6-astra' && want.image.openai === 'gpt-image-2.5-flare' && want.image.google === 'gemini-nano-banana-3', '別名の無いところは決めた固定の名前');

    // 見つからないと返ったら、その場で一覧を取り、候補を出す
    let listCalls = 0;
    await page.route('https://ai.test/v1/chat/completions', r => r.fulfill({ status: 404, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'The model `old-model` does not exist or you do not have access to it.', code: 'model_not_found' } }) }));
    await page.route('https://ai.test/v1/models', r => { listCalls++; return r.fulfill({ status: 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ data: [{ id: 'new-model-a' }, { id: 'new-model-b' }] }) }); });
    const r = await page.evaluate(async () => {
      AI.cfg.text = { prov: 'compatible', base: 'https://ai.test/v1', key: 'TEST-NOT-A-REAL-KEY', model: 'old-model' };
      let msg = ''; try { await callText('s', 'u'); } catch (e) { msg = e.message; }
      return { msg, list: [...document.querySelectorAll('#ai-t-models option')].map(o => o.value) };
    });
    check(/モデル「old-model」が見つかりませんでした/.test(r.msg) && /new-model-a, new-model-b/.test(r.msg) && /does not exist/.test(r.msg), '見つからないときは候補を添える（元の理由も残す）', r.msg);
    check(JSON.stringify(r.list) === JSON.stringify(['new-model-a', 'new-model-b']) && listCalls === 1, '取った候補はモデル欄の▼にも入る', JSON.stringify(r.list));
    // 一覧にそのモデルがある 404（別の理由）は、候補を出さず元の理由のまま
    const r2 = await page.evaluate(async () => {
      AI.cfg.text.model = 'new-model-a';
      let msg = ''; try { await callText('s', 'u'); } catch (e) { msg = e.message; }
      return msg;
    });
    check(!/見つかりませんでした/.test(r2) && /^404/.test(r2), 'モデルが一覧にあるなら元の理由のまま', r2);
    // 見つからない以外の失敗（401 など）では一覧を取りに行かない
    await page.unroute('https://ai.test/v1/chat/completions');
    await page.route('https://ai.test/v1/chat/completions', r => r.fulfill({ status: 401, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'Incorrect API key' } }) }));
    const before = listCalls;
    const r3 = await page.evaluate(async () => { let msg = ''; try { await callText('s', 'u'); } catch (e) { msg = e.message; } return msg; });
    check(/^401/.test(r3) && listCalls === before, '鍵の誤りなどでは一覧を取りに行かない', r3);
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }
  console.log('--- I. ネーム列の文言 ---');
  {
    const { ctx, page, errs } = await open();
    const look = () => page.evaluate(() => {
      const sec = document.getElementById('ai-namelist'), jp = [];
      const w = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { const v = n.nodeValue.trim(); if (v && /[ぁ-ゖァ-ヺ一-龠]/.test(v) && !n.parentElement.closest('textarea')) jp.push(v); }
      return { count: document.getElementById('ai-name-count').textContent, status: [...document.querySelectorAll('#ai-cards .ai-status')].map(e => e.textContent),
        pages: [...document.querySelectorAll('#ai-cards .aipagediv > span:first-child')].map(e => e.textContent),
        batch: [...document.querySelectorAll('#batch-list div')].map(e => e.textContent), keep: document.getElementById('ai-keeptpl').textContent, jp };
    });
    const png = await tiny(page);
    await page.evaluate(async png => {
      await KomaAPI.call('project', { action: 'ui', names: true });
      await KomaAPI.call('pages', { action: 'add' });
      await KomaAPI.call('pages', { action: 'goto', index: 1 });
      await KomaAPI.call('setPanel', { panelId: state.panels[0].id, imageDataUrl: png });
      await KomaAPI.call('setPanel', { panelId: state.panels[1].id, prompt: 'a cat' });
      render();
    }, png);
    await page.waitForTimeout(200);
    await page.evaluate(() => setLang('en'));   // カードを日本語で組んだあとに変える（組み直されること）
    await page.waitForTimeout(200);
    const en = await look();
    check(en.count === 'Panels 8 / Pages 2', '見出しのコマ数とページ数', en.count);
    check(en.status[0] === 'Has art' && en.status.slice(1).every(x => x === 'No art'), 'カードの絵の有無', en.status.join(','));
    check(en.pages.join(',') === 'Page 1,Page 2', 'ページの区切り', en.pages.join(','));
    check(en.batch.join(',') === 'Panel 1 (has art),Panel 2,Panel 3 (no prompt),Panel 4 (no prompt)', 'まとめて生成の一覧', en.batch.join(','));
    check(/^Keep the current layout \(4-panel vertical, even \/ 4 panels\)$/.test(en.keep), '途中で変えても、コマ割りの選択肢は組み直す', en.keep);
    check(en.jp.length === 0, 'ネーム列に日本語の文字が残らない', en.jp.join(' / '));
    const gen = await page.evaluate(() => {
      const g = [GEN.panel, GEN.panelId], b = { ...batchGen }, out = [];
      GEN.panel = true; GEN.panelId = 1; out.push(aiStatusText(0, 1).txt); GEN.panel = g[0]; GEN.panelId = g[1];
      Object.assign(batchGen, { running: true, currentId: state.panels[2].id, pageId: state.pages[0].id, current: 2, total: 3 }); out.push(aiStatusText(0, 2).txt); Object.assign(batchGen, b);
      setLang('fr'); out.push(aiStatusText(0, 1).txt, document.getElementById('ai-name-count').textContent); return out;
    });
    check(gen.join(',') === 'Generating…,Generating 2/3,Sans image,Cases 8 / Pages 2', '生成中の表示とほかの言語', gen.join(','));
    await page.evaluate(() => setLang('ja'));
    const ja = await look();
    check(ja.count === '8コマ / 2ページ' && ja.status[0] === '絵あり' && ja.status[1] === '絵なし' && ja.pages[0] === 'ページ 1' && ja.batch[0] === 'コマ 1（画像あり）', '日本語に戻すと日本語', JSON.stringify([ja.count, ja.status[1], ja.pages[0], ja.batch[0]]));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }
  console.log('--- J. ツールチップ ---');
  {
    const J = JSON.stringify;
    const { ctx, page, errs } = await open();
    const png = await tiny(page);
    // ツールチップの出る状態を作る：ネーム列・コマの絵の層・素材ストック・素材の選び窓・書き出しの窓
    await page.evaluate(async png => {
      await KomaAPI.call('project', { action: 'ui', names: true });
      await KomaAPI.call('setPanel', { panelId: state.panels[0].id, imageDataUrl: png });
      await KomaAPI.call('assets', { action: 'add', src: png });
      state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); renderStock(); openStockPicker(); openExportModal();
    }, png);
    const titles = re => page.evaluate(re => [...new Set([...document.querySelectorAll('[title]')].map(e => e.getAttribute('title')).filter(v => new RegExp(re).test(v)))], re);
    const ja = await titles('[ぁ-ゖァ-ヺ一-龠]');
    const keys = ['書き出しを開きます', '戻す (Esc)', '読み順を自動／手動で切り替える（§9-1）', '下へ', '表示/非表示', '不透明度 100%', '1%上げる', 'このコマに足します', '選択中のコマに入れます'];
    check(keys.every(k => ja.includes(k)), '日本語の画面：ツールチップの出る状態を作れた', J(keys.filter(k => !ja.includes(k))));
    const left = {};
    for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) {
      await page.evaluate(l => setLang(l), l);
      await page.waitForTimeout(150);   // 動的に描いた所は、DOM の見張りが次の描画で訳す
      left[l] = await titles(l.startsWith('zh') ? '[ぁ-ゖァ-ヺ]' : '[ぁ-ゖァ-ヺ一-龠]');
    }
    check(Object.values(left).every(a => !a.length), '7言語で、日本語のまま残るツールチップが無い', J(left));
    const en = await page.evaluate(() => { setLang('en'); return [...document.querySelectorAll('[title]')].map(e => e.getAttribute('title')); });
    check(en.includes('Opacity 100%') && en.includes('Open export') && en.includes('Snap on/off'), '英語の例（数入りの不透明度も）', J(en.filter(v => /Opacity|export|Snap/.test(v))));
    await page.evaluate(() => setLang('ja'));
    await page.waitForTimeout(150);
    const back = await titles('[ぁ-ゖァ-ヺ一-龠]');
    check(keys.every(k => back.includes(k)), '日本語に戻すと日本語', J(keys.filter(k => !back.includes(k))));
    const rows = await page.evaluate(ks => I18N_ROWS.filter(r => ks.includes(r.split('|')[0])).map(r => r.split('|').length), [...keys.filter(k => k !== '不透明度 100%'), '不透明度 {n}%']);
    check(rows.length === keys.length && rows.every(n => n === 8), '文言は見出しを1回だけ書く形（8つに分かれる）', J(rows));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
