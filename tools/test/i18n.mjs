/**
 * 表示言語（JA/EN）の検証。
 *   ・初回はブラウザ言語で判定（ja 以外は英語）
 *   ・右上のトグルで切り替わり、選択が保存される
 *   ・切り替えても元の日本語へ戻せる（原文を保持）
 *   ・AIへ送る構成プロンプトが言語に追随する
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/i18n.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const open = async (locale) => {
  const ctx = await browser.newContext({ locale, viewportSize:{ width:1400, height:900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  PAGEERROR', e.message));
  await page.goto('file://' + STUDIO);
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout:30000 });
  return { ctx, page };
};
// Phase 3-B: #ins-tabs .tab removed. Palettes (.palette) always visible, no tab switching.
// #col.left/.col.right removed -> #dock-left/#dock-right. #entry abolished -> #mode-seg -> #158 で「ネーム」ボタン（#btn-names）。
// Language is verified via palette / dock strings that have EN dictionary entries
// (most palette titles are structure-only checks).
// 右の列の先頭のパレット（#158 の 2 で「レイヤー」から「コマ」に。英語は Panel）
const palTitle = p => p.evaluate(() => document.querySelector('#pal-layer .pal-title').textContent.trim());
const undoLabel = p => p.evaluate(() => document.querySelector('#btn-undo').textContent.trim());
const namesLabel = p => p.evaluate(() => document.getElementById('btn-names').textContent.trim());
const dockHas = (p, t) => p.evaluate(t => [...document.querySelectorAll('#dock-left h3, #dock-right h3')]
  .some(e => e.textContent.trim().replace(/[?？]$/,'') === t), t);
const docLang  = p => p.evaluate(() => document.documentElement.lang);
const prompt   = p => p.evaluate(() => planSystemPrompt());

console.log('\n--- 1. 初回はブラウザ言語で決まる ---');
{
  const en = await open('en-US');
  check(await docLang(en.page) === 'en', '英語ブラウザでは英語で開始する', await docLang(en.page));
  check(await palTitle(en.page) === 'Panel', 'パレット名が英語になっている', await palTitle(en.page));
  check(await undoLabel(en.page) === 'Undo', 'ヘッダーボタンが英語になっている', await undoLabel(en.page));
  check(await dockHas(en.page, 'Reading direction'), 'ドック見出しが英語になっている', 'Reading direction missing');
  check(await namesLabel(en.page) === 'Storyboard' && !(await en.page.locator('#mode-seg').count()),
    '「ネーム」ボタンが英語（Storyboard）になり、モード切替はない', await namesLabel(en.page));
  const pe = await prompt(en.page);
  check(/You are an editor/.test(pe) && !/あなたは/.test(pe), 'AIの構成プロンプトが英語になる', pe.slice(0,60));
  await en.ctx.close();

  const ja = await open('ja-JP');
  check(await docLang(ja.page) === 'ja', '日本語ブラウザでは日本語で開始する', await docLang(ja.page));
  check(await palTitle(ja.page) === 'コマ', 'パレット名が日本語になっている', await palTitle(ja.page));
  check(await undoLabel(ja.page) === '元に戻す', 'ヘッダーボタンが日本語になっている', await undoLabel(ja.page));
  check(await dockHas(ja.page, '読む向き'), 'ドック見出しが日本語になっている', '読む向き missing');
  const pj = await prompt(ja.page);
  check(/あなたは/.test(pj), 'AIの構成プロンプトが日本語になる', pj.slice(0,30));
  await ja.ctx.close();
}

console.log('\n--- 2. 右上のトグルで切り替わり、保存される ---');
{
  const { ctx, page } = await open('ja-JP');
  const before = await palTitle(page);
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  const after = await palTitle(page);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui')||'{}').lang);
  check(before === 'コマ' && after === 'Panel', 'トグルで英語へ切り替わる', JSON.stringify({ before, after }));
  check(await undoLabel(page) === 'Undo', 'トグルでヘッダーも英語へ切り替わる', await undoLabel(page));
  check(stored === 'en', '選択が保存される', String(stored));
  check(await page.evaluate(() => document.querySelector('#lang-switch').value==='en'),
        'ENボタンが選択状態になる');

  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  check(await palTitle(page) === 'Panel', '再読み込み後も英語のまま', await palTitle(page));

  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  check(await palTitle(page) === 'コマ', '日本語へ戻せる（原文を保持）', await palTitle(page));
  const pj = await prompt(page);
  check(/あなたは/.test(pj), '日本語に戻すとプロンプトも日本語に戻る');
  await ctx.close();
}

console.log('\n--- 3. 主な見出しも切り替わる ---');
{
  const { ctx, page } = await open('ja-JP');
  const has = t => page.evaluate(t => [...document.querySelectorAll('#dock-left h3, #dock-right h3')]
    .some(e => e.textContent.trim().replace(/[?？]$/,'') === t), t);
  const jaSel = await has('AIで描く・描き直す');   // #158 の2本目で「AIで絵を作る」から改名
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  const enSel = await has('Draw or redraw with AI');
  check(jaSel && enSel, '節の見出しが英語へ切り替わる', JSON.stringify({ jaSel, enSel }));
  await ctx.close();
}

console.log('\n--- 4. 動的に描かれた要素にも翻訳が届く ---');
{
  const { ctx, page } = await open('ja-JP');
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  const red = await page.evaluate(() => {
    const cv=document.createElement('canvas'); cv.width=cv.height=16;
    const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16);
    return cv.toDataURL('image/png');
  });
  await page.evaluate(async (red) => {
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: red });
    window.Studio.state.sel = { kind:'panel', i:0 };
    syncInspector();
  }, red);
  await page.waitForTimeout(400);   // 監視（MutationObserver）の反映待ち
  const labels = await page.evaluate(() => [...document.querySelectorAll('#layers .lay em')].map(e => e.textContent));
  check(labels.includes('Image'), '動的に作られたレイヤー名も英語になる', JSON.stringify(labels));
  const forText = await page.evaluate(() => document.getElementById('layers-for').textContent.trim());
  check(/^Panel 1$/.test(forText), 'コマ番号の表示も英語になる', forText);

  // インラインタグ段落・モーダル・セレクトも英語になる
  const warn = await page.evaluate(() => {
    const w = [...document.querySelectorAll('.warn')].find(e => /only in your browser|キーは/.test(e.textContent));
    return w ? w.textContent : '';
  });
  check(/only in your browser/.test(warn), 'インラインタグを含む段落も英語になる', warn.slice(0, 40));

  const clip = await page.evaluate(async () => {
    const st = window.Studio.state;
    const r = await KomaAPI.call('balloon', { action:'add', type:'bubble', text:'hi' });
    st.sel = { kind:'obj', i: st.objects.length-1 }; syncInspector();
    return document.querySelector('#o-clip option').textContent;
  });
  check(/Anywhere|inside the page/.test(clip), '選択肢（はみ出し）も英語になる', clip);
  await ctx.close();
}

console.log('\n--- 5. 多言語（zh-TW / zh-CN / ko）とキー欠落 ---');
{
  const { ctx, page } = await open('ja-JP');
  const LANGS = ['ja','en','zh-TW','zh-CN','ko','fr','es','pt'];
  const expect = {
    // #137：ボタンの記号はアイコン（SVG）になった。文字だけを確かめる
    'en':   { undo:'Undo', save:'Save' },
    'zh-TW':{ undo:'復原', save:'儲存' },
    'zh-CN':{ undo:'撤销', save:'保存' },
    'ko':   { undo:'실행 취소', save:'저장' },
    'fr':   { undo:'Annuler', save:'Enregistrer' },
    'es':   { undo:'Deshacer', save:'Guardar' },
    'pt':   { undo:'Desfazer', save:'Salvar' },
  };
  for (const lang of LANGS) {
    await page.evaluate(l => setLang(l), lang);
    const r = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      undo: document.getElementById('btn-undo').textContent.trim(),
      save: t('保存'),
      on: document.querySelector('#lang-switch').value===I18N.lang,
    }));
    check(r.lang === lang, `${lang}: lang 属性が切り替わる`, r.lang);
    if (lang !== 'ja') check(r.undo === expect[lang].undo && r.save === expect[lang].save, `${lang}: 代表キーが訳される`, JSON.stringify({ undo: r.undo, save: r.save }));
    check(r.on, `${lang}: 選択ボタンが on になる`);
  }
  // キー欠落：どのキーも「生の日本語キー」に落ちない（辞書 → en → キー の順で解決）。
  // 直接訳の数は判断待ちの目安として数える（残りは英語フォールバック）
  const cov = await page.evaluate(() => {
    const keys = Object.keys(I18N.en); const out = {};
    for (const l of ['en','zh-TW','zh-CN','ko','fr','es','pt']) {
      setLang(l);
      const d = I18N.dict();
      let direct = 0, leak = [];
      for (const k of keys){
        if (d[k] != null) direct++;
        const v = t(k);
        if (v === k && d[k] !== k && I18N.en[k] !== k) leak.push(k);   // 訳も英語も無く日本語キーが露出
      }
      out[l] = { keys: keys.length, direct, leak: leak.length, sample: leak.slice(0,3) };
    }
    setLang('ja');
    return out;
  });
  for (const l of ['en','zh-TW','zh-CN','ko','fr','es','pt']) check(cov[l].leak === 0, `${l}: キー欠落なし（日本語キーの露出ゼロ）`, JSON.stringify(cov[l]));
  check(cov['en'].direct === cov['en'].keys, 'en: 全キーを直接訳', JSON.stringify(cov['en']));
  check(['zh-TW','zh-CN','ko','fr','es','pt'].every(l => cov[l].direct >= 90),
    'zh-TW/zh-CN/ko/fr/es/pt: 主要UI（90件以上）を直接訳（残りは英語フォールバック。判断待ち）', JSON.stringify(cov));
  const stray = await page.evaluate(() => {
    const en = Object.keys(I18N.en); const out = {};
    for (const id of ['zhTW','zhCN','ko','fr','es','pt']) out[id] = Object.keys(I18N[id]).filter(k => !en.includes(k));
    return out;
  });
  check(Object.values(stray).every(a => a.length === 0), '辞書に en に無いキーが無い（綴り間違い検出）', JSON.stringify(stray));
  // 保存される（UIPREF）／再読込で復元
  await page.evaluate(() => setLang('ko'));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui')||'{}').lang);
  check(stored === 'ko', '選択が UIPREF に保存される', String(stored));
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  check(await page.evaluate(() => I18N.lang) === 'ko' && await docLang(page) === 'ko', '再読み込み後も選択言語のまま');
  await ctx.close();
}

console.log('\n--- 6. 既定言語はブラウザ言語に従う（明示設定を優先） ---');
{
  const cases = [['fr-FR','fr'],['es-ES','es'],['pt-BR','pt'],['ko-KR','ko'],['zh-TW','zh-TW'],['zh-CN','zh-CN'],['de-DE','en'],['ja-JP','ja']];
  for (const [loc, want] of cases) {
    const { ctx, page } = await open(loc);
    const got = await page.evaluate(() => I18N.lang);
    check(got === want, `${loc} → ${want}（ブラウザ言語に従う）`, got);
    await ctx.close();
  }
  // 明示設定（UIPREF.lang）があればそちらを優先（旧データの挙動）
  const { ctx, page } = await open('ja-JP');
  await page.evaluate(() => { localStorage.setItem('koma-ui', JSON.stringify({ lang: 'es' })); });
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  check(await page.evaluate(() => I18N.lang) === 'es', '明示設定(UIPREF.lang)がブラウザ言語より優先される', await page.evaluate(() => I18N.lang));
  await ctx.close();
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
