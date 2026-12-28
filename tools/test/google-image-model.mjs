/** Google 画像の既定モデル（gemini-nano-banana-3）と画像用モデル名の見分け・thinking 画像のスキップ・参照画像要求の試験。
 * A. 既定モデルと設定の保持：Google 画像だけ gemini-nano-banana-3 に替わり、他社と Google 文章は変わらない。利用者が入れたモデル名は消えない
 * B. 画像用モデル名の判定（isImageModelName・listModels）：nano-banana を画像用と扱い、google-img の一覧で前の方に並ぶ
 * C. モデル名入力欄の警告（8言語）：gemini-nano-banana-3 では警告が出ず、文章用モデル名では8言語とも案内が出る
 * D. callImage の応答選択と案内（8言語）：thought: true の途中画像を飛ばして完成画像を選び、完成画像が無いときはエラー・8言語の案内になる
 * E. 参照画像つきの要求：既定モデル（gemini-nano-banana-3）へ generateContent で参照画像の inlineData を並べて送れる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/google-image-model.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { AI_DEFAULTS, IMAGE_ALLOW, isImageModelName, listModels, googleImageBody } from '../../src/core.mjs';
import { checkModels } from '../check-models.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = path.join(root, 'studio.html');
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : '  → ' + String(detail).slice(0, 600)}`);
  if (!ok) failures++;
};
const J = v => JSON.stringify(v);

// 1x1 PNG（赤と青）の base64。実際に画像として復号できる最小の PNG
const RED_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const BLUE_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';
const LANGS = ['ja', 'en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt'];

console.log('--- A. 既定モデルと checkModels ---');
{
  check(AI_DEFAULTS.image.google.model === 'gemini-nano-banana-3', 'Google 画像の既定が gemini-nano-banana-3', AI_DEFAULTS.image.google.model);
  check(
    AI_DEFAULTS.image.openai.model === 'gpt-image-2.5-flare' &&
    AI_DEFAULTS.image.xai.model === 'grok-imagine-image' &&
    AI_DEFAULTS.text.anthropic.model === 'claude-sonnet-5' &&
    AI_DEFAULTS.text.openai.model === 'gpt-6-astra' &&
    AI_DEFAULTS.text.google.model === 'gemini-flash-latest' &&
    AI_DEFAULTS.text.xai.model === 'grok-latest',
    'OpenAI・xAI・Anthropic の既定と Google の文章の既定は変わらない',
    J(AI_DEFAULTS)
  );
  const logs = [];
  const res = await checkModels({
    env: { GEMINI_API_KEY: 'FAKE-GEMINI-KEY' },
    log: s => logs.push(s),
    fetchImpl: async () => new Response(JSON.stringify({
      models: [
        { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-nano-banana-3', supportedGenerationMethods: ['generateContent'] },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  check(res.pass === 2 && res.fail === 0, 'checkModels で Google の文章・画像の既定モデルが両方通る', J({ res, logs }));
}

console.log('--- B. 画像用モデル名の判定（isImageModelName・listModels） ---');
{
  const imgYes = ['gemini-nano-banana-3', 'google/gemini-nano-banana-3', 'gemini-3.1-flash-image', 'imagen-4.0-generate-001', 'gpt-image-2.5-flare', 'grok-imagine-image', 'flux-pro'];
  const imgNo = ['gemini-2.5-pro', 'gemini-flash-latest', 'gpt-6-astra', 'claude-sonnet-5', 'grok-latest', ''];
  check(imgYes.every(m => isImageModelName(m) && IMAGE_ALLOW.test(m)), '画像用モデル名をすべて画像用と判定する', J(imgYes.filter(m => !isImageModelName(m))));
  check(imgNo.every(m => !isImageModelName(m)), '文章用モデル名や空文字は画像用と判定しない', J(imgNo.filter(m => isImageModelName(m))));

  const fakeGoogleModels = {
    models: [
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-nano-banana-3', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/imagen-3.0-generate-002', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/aqa', supportedGenerationMethods: ['generateAnswer'] },
    ],
  };
  const gImg = await listModels(
    { kind: 'google-img', base: 'https://generativelanguage.googleapis.com/v1beta', key: 'TEST-KEY' },
    async () => new Response(JSON.stringify(fakeGoogleModels), { status: 200, headers: { 'content-type': 'application/json' } })
  );
  check(
    gImg.ok && J(gImg.models) === J([
      'gemini-3.1-flash-image',
      'gemini-nano-banana-3',
      'imagen-3.0-generate-002',
      'gemini-2.5-pro',
      'gemini-flash-latest',
    ]),
    'google-img の一覧で gemini-nano-banana-3 が画像用として前の方に並ぶ',
    J(gImg)
  );

  const oaiImg = await listModels(
    { kind: 'oai-img', base: 'https://openrouter.ai/api/v1', key: 'TEST-KEY' },
    async () => new Response(JSON.stringify({
      data: [
        { id: 'anthropic/claude-sonnet-5' },
        { id: 'google/gemini-nano-banana-3' },
        { id: 'openai/gpt-image-2.5-flare' },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  );
  check(
    oaiImg.ok && oaiImg.filtered && J(oaiImg.models) === J(['google/gemini-nano-banana-3', 'openai/gpt-image-2.5-flare']),
    'oai-img の絞り込みでも nano-banana を画像用モデルとして残す',
    J(oaiImg)
  );
}

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);

  console.log('--- C. モデル名入力欄の警告と利用者の設定保持（8言語） ---');
  {
    const cfgCheck = await page.evaluate(() => {
      AI.cfg.image = { prov: 'google', model: '', key: 'TEST-KEY', base: '' };
      syncAIForm();
      const emptyPlaceholder = document.getElementById('ai-i-model').placeholder;
      const resolvedEmpty = resolve(IMAGE_PROVIDERS, AI.cfg.image).model;
      AI.cfg.image = { prov: 'google', model: 'my-custom-image-model', key: 'TEST-KEY', base: '' };
      syncAIForm();
      const keptValue = document.getElementById('ai-i-model').value;
      const resolvedCustom = resolve(IMAGE_PROVIDERS, AI.cfg.image).model;
      return { emptyPlaceholder, resolvedEmpty, keptValue, resolvedCustom };
    });
    check(
      cfgCheck.emptyPlaceholder === 'gemini-nano-banana-3' && cfgCheck.resolvedEmpty === 'gemini-nano-banana-3',
      'モデル名が空欄のときだけ既定の gemini-nano-banana-3 が使われる',
      J(cfgCheck)
    );
    check(
      cfgCheck.keptValue === 'my-custom-image-model' && cfgCheck.resolvedCustom === 'my-custom-image-model',
      '利用者が自分でモデル名を入れている設定はそのまま使われる',
      J(cfgCheck)
    );

    const warnByLang = await page.evaluate(langs => {
      const out = {};
      for (const l of langs) {
        setLang(l);
        const input = document.getElementById('ai-i-model');
        const msg = document.getElementById('ai-i-msg');
        input.value = 'gemini-nano-banana-3';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const okMsg = msg.textContent;
        input.value = 'gemini-2.5-pro';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const badMsg = msg.textContent;
        out[l] = { okMsg, badMsg };
      }
      setLang('ja');
      return out;
    }, LANGS);

    check(
      LANGS.every(l => warnByLang[l].okMsg === ''),
      '8言語とも gemini-nano-banana-3 を入力しても警告が出ない',
      J(warnByLang)
    );
    check(
      LANGS.every(l => {
        const b = warnByLang[l].badMsg;
        return b.includes('gemini-2.5-pro') && b.includes('image / imagen / nano-banana') &&
          (l === 'ja' ? /名前に見えません/.test(b) : !/[ぁ-ゖァ-ヺ]/.test(b));
      }),
      '8言語とも文章用モデル名には image / imagen / nano-banana の案内が出る（非日本語に仮名が混ざらない）',
      J(warnByLang)
    );
    check(
      new Set(LANGS.map(l => warnByLang[l].badMsg)).size === LANGS.length,
      '8言語それぞれ固有の訳文で警告が出る',
      J(Object.fromEntries(LANGS.map(l => [l, warnByLang[l].badMsg.slice(0, 40)])))
    );
  }

  console.log('--- D. callImage の thought: true スキップと8言語エラー案内 ---');
  {
    let mode = 'thought-then-final';
    const seenUrls = [];
    const seenBodies = [];
    await page.unroute(/^https?:/);
    await page.route('https://generativelanguage.googleapis.com/**', async r => {
      seenUrls.push(r.request().url());
      seenBodies.push(JSON.parse(r.request().postData() || '{}'));
      let payload;
      if (mode === 'thought-then-final') {
        payload = {
          candidates: [{
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'thinking layout...' },
                { thought: true, inlineData: { mimeType: 'image/png', data: RED_B64 } },
                { text: 'final render ready' },
                { inlineData: { mimeType: 'image/png', data: BLUE_B64 } },
              ],
            },
          }],
        };
      } else if (mode === 'snake-case-final') {
        payload = {
          candidates: [{
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, inline_data: { mime_type: 'image/png', data: RED_B64 } },
                { inline_data: { mime_type: 'image/png', data: BLUE_B64 } },
              ],
            },
          }],
        };
      } else if (mode === 'only-thought') {
        payload = {
          candidates: [{
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'secret internal thought' },
                { thought: true, inlineData: { mimeType: 'image/png', data: RED_B64 } },
              ],
            },
          }],
        };
      } else if (mode === 'text-only-cjk') {
        payload = {
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ text: '<svg>図</svg>' }] },
          }],
        };
      } else {
        payload = { candidates: [{ content: { parts: [] } }] };
      }
      await r.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(payload),
      });
    });

    await page.evaluate(() => {
      AI.cfg.image = { prov: 'google', model: '', key: 'TEST-NOT-A-REAL-KEY', base: '' };
    });

    // 1. thought: true の画像を飛ばし、完成した画像を選ぶ
    const got1 = await page.evaluate(() => callImage('a hero standing'));
    check(
      got1 === `data:image/png;base64,${BLUE_B64}` && seenUrls[0].includes('/models/gemini-nano-banana-3:generateContent?'),
      'thought: true の途中画像を飛ばし、完成した画像（BLUE）を選んで返す（送信先も gemini-nano-banana-3）',
      J({ got1: got1.slice(0, 60), url: seenUrls[0] })
    );

    // 2. inline_data（snake_case）でも thought: true を飛ばす
    mode = 'snake-case-final';
    const got2 = await page.evaluate(() => callImage('a hero standing'));
    check(got2 === `data:image/png;base64,${BLUE_B64}`, 'inline_data 形式でも thought: true を飛ばして完成画像を選ぶ');

    // 3. thought: true の画像しか無いときはエラーにし、思考テキストも漏らさない
    mode = 'only-thought';
    const onlyThought = await page.evaluate(async () => {
      try { return { ok: true, src: await callImage('a hero standing') }; }
      catch (e) { return { ok: false, msg: e.message }; }
    });
    check(
      !onlyThought.ok &&
      onlyThought.msg.includes('画像が返ってきませんでした') &&
      onlyThought.msg.includes('image / imagen / nano-banana') &&
      !onlyThought.msg.includes('secret internal thought'),
      '完成した画像が無い（thought: true のみ）ときは従来どおりエラーにし、思考中の文も出さない',
      J(onlyThought)
    );

    // 4. callImage の案内文2か所（モデルの応答あり／なし）が 8言語すべてで aifail を通して正しく表示される
    const callErrByLang = {};
    for (const m of ['text-only-cjk', 'empty-no-reason']) {
      mode = m;
      callErrByLang[m] = await page.evaluate(async langs => {
        const out = {};
        for (const l of langs) {
          setLang(l);
          try { await callImage('a cat'); out[l] = 'UNEXPECTED_OK'; }
          catch (e) { aifail('ai-i-msg', e); out[l] = document.getElementById('ai-i-msg').textContent; }
        }
        setLang('ja');
        return out;
      }, LANGS);
    }

    check(
      LANGS.every(l => {
        const s = callErrByLang['text-only-cjk'][l];
        return s.includes('image / imagen / nano-banana') && s.includes('<svg>図</svg>') &&
          !/操作できませんでした|Couldn’t complete|無法完成操作|无法完成操作|작업을 완료할 수 없습니다|Opération impossible|No se pudo completar|Não foi possível concluir/.test(s) &&
          (l === 'ja' || !/[ぁ-ゖァ-ヺ]/.test(s));
      }),
      '8言語とも callImage の案内文（応答あり・漢字入り応答）がフォールバックに潰されず訳される',
      J(callErrByLang['text-only-cjk'])
    );
    check(
      LANGS.every(l => {
        const s = callErrByLang['empty-no-reason'][l];
        return s.includes('image / imagen / nano-banana') && !s.includes('<svg>') &&
          (l === 'ja' || !/[ぁ-ゖァ-ヺ]/.test(s));
      }),
      '8言語とも callImage の案内文（応答なし）が訳される',
      J(callErrByLang['empty-no-reason'])
    );

    console.log('--- E. 参照画像つきの要求 ---');
    mode = 'thought-then-final';
    seenUrls.length = 0;
    seenBodies.length = 0;
    const ref1 = `data:image/png;base64,${RED_B64}`;
    const ref2 = `data:image/jpeg;base64,${BLUE_B64}`;
    const bodyDirect = googleImageBody('two friends talking', [ref1, ref2]);
    check(
      bodyDirect.contents?.[0]?.role === 'user' &&
      bodyDirect.contents[0].parts.length === 3 &&
      /same character|same art style/i.test(bodyDirect.contents[0].parts[0].text) &&
      bodyDirect.contents[0].parts[1].inlineData.mimeType === 'image/png' &&
      bodyDirect.contents[0].parts[1].inlineData.data === RED_B64 &&
      bodyDirect.contents[0].parts[2].inlineData.mimeType === 'image/jpeg' &&
      bodyDirect.contents[0].parts[2].inlineData.data === BLUE_B64,
      'googleImageBody がプロンプト＋参照指示＋複数 inlineData を正しい形で組む',
      J(bodyDirect)
    );

    const gotWithRefs = await page.evaluate(
      ([r1, r2]) => callImage('two friends talking', [r1, r2]),
      [ref1, ref2]
    );
    const sent = seenBodies[0];
    check(
      gotWithRefs === `data:image/png;base64,${BLUE_B64}` &&
      seenUrls[0].includes('/models/gemini-nano-banana-3:generateContent?') &&
      sent?.contents?.[0]?.parts?.length === 3 &&
      sent.contents[0].parts[1]?.inlineData?.data === RED_B64 &&
      sent.contents[0].parts[2]?.inlineData?.data === BLUE_B64,
      'callImage に参照画像を渡すと gemini-nano-banana-3 の generateContent へ inlineData 付きで送り、完成画像を受け取る',
      J({ url: seenUrls[0], partsCount: sent?.contents?.[0]?.parts?.length })
    );
  }

  check(errs.length === 0, 'ページエラー・アプリ警告なし', errs.join(' / '));
  await ctx.close();
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
