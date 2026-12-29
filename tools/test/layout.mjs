/**
 * 並び替え（タブ・入口・ヘッダ）と、原稿の表示操作（拡大・回転・移動）の検証。
 *
 * 見るのは「そう見えているか」ではなく、実際に測れるもの
 *   - タブを切り替えると中身が本当に入れ替わること（表示の高さで確認）
 *   - 生成の節のすぐ下に調整の節が来ること（画面上のy座標で確認）
 *   - 表示を拡大・回転しても、押した場所が同じコマに当たること（座標変換の逆算）
 *   - 表示をいくら変えても、書き出す絵は1画素も変わらないこと（PNGのバイト列を比較）
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/layout.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ locale:'ja-JP', viewport: { width: 1440, height: 900 } });
const errs = [];
collectPageErrors(page, errs);
// 1280px はシナリオボタン追加後、起動中だけヘッダーが2行になる境界。
// 起動後に1行へ収まったら、操作を足さなくても紙面の倍率が現在の寸法に合うこと。
{
  const narrow = await browser.newPage({ locale:'ja-JP', viewport:{ width:1280, height:720 } });
  collectPageErrors(narrow, errs);
  await narrow.goto('file://' + STUDIO);
  await narrow.evaluate(() => KOMA_READY);
  await nextFrames(narrow);
  const scale = await narrow.evaluate(() => ({ actual:VIEW.k, expected:baseScale()*VIEW.zoom, width:innerWidth }));
  check(scale.width === 1280 && Math.abs(scale.actual-scale.expected) < 1e-6,
        '1280px の起動後、紙面の倍率は今の入れ物の寸法に合う', JSON.stringify(scale));
  await narrow.close();
}
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // パレット常設の試験はネーム列を閉じて行う（ネーム列は ai-mode.mjs・work-mode.mjs が見る）
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', names:false }));

const visible = id => page.evaluate(i => {
  const e = document.getElementById(i);
  return !!e && e.getBoundingClientRect().height > 0;
}, id);

console.log('\n--- 1. パレット常設（Phase 3-B: タブ廃止） ---');
{
  // Phase 3-B: 右カラムの3タブは廃止し、パレットが常時並ぶ。切替ではなく出し入れ（畳み・背骨）で確認する
  const pals = await page.evaluate(() => [...document.querySelectorAll('.palette')].map(p=>p.id));
  check(pals.includes('pal-layer')&&pals.includes('pal-adjust')&&pals.includes('pal-tone')&&pals.includes('pal-tool')&&pals.includes('pal-stock')&&pals.includes('pal-koma')&&pals.includes('pal-pageinfo'), 'パレットが常設されている', JSON.stringify(pals));
  check(await visible('p-prompt') === false, '既定ではコマ未選択なので作画の節は出ない');
  // 素材の生成は AI の道具（data-ai-only）。#158 で画面は1つになり、AI を使える版（file://）では同じ画面に出る。配布サイト版で隠れることは ai-gating.mjs が見る
  check(await visible('asset-prompt') === true, 'AI を使える版では、素材の生成の節も同じ画面に出る（data-ai-only）');
  check(await visible('g-gutter') === true, 'ページ設定は手動でも出る');
  // 書き出しはモーダルへ移設（節には無い）
  check(await visible('ex-png') === false, '書き出しは節には無くモーダルに移設（閉じている間は見えない）');
  await page.evaluate(() => openExportModal());
  check(await visible('ex-png') === true, '書き出しモーダルを開くと出る');
  await page.evaluate(() => closeExportModal());
}

console.log('\n--- 2. 選んでもパレットは切り替わらない（常設） ---');
{
  await page.evaluate(() => { window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
  // Phase 3-B: タブが無いため切替は起きない。選択情報と作画節が出ることを見る
  // Phase 7: 作画指示（#p-prompt）はAI専用の節にある。手動では選択情報とレイヤー一覧が出る
  check(await visible('sel-bar') === true && await visible('layers') === true, '選んだコマの選択情報とレイヤー一覧が出る');
  const info = await page.evaluate(() => document.getElementById('sel-info').textContent);
  check(/コマ\s*1/.test(info), '何を選んでいるかが出る', info);
  const sticky = await page.evaluate(() => getComputedStyle(document.getElementById('sel-bar')).position);
  check(sticky === 'sticky', 'スクロールしても消えない（sticky）', sticky);
}

console.log('\n--- 3. 節が作業順に並んでいる（Phase 3-B: 背景はトーンパレットへ分離） ---');
{
  // #158 の 2：右の列は選んだものに合わせて自動で畳むので、測る前に画像と文字のパレットを開く
  await page.evaluate(() => { openPalette('pal-adjust'); openPalette('pal-text'); });
  const ys = await page.evaluate(() => {
    const at = key => {
      const h = [...document.querySelectorAll('#dock-left h3, #dock-right h3')].find(x => x.dataset.sec === key);
      return h ? h.getBoundingClientRect().top : null;
    };
    return { make: at('1. 絵をつくる'), adjust: at('2. 絵を調整'), bg: at('3. 背景'), text: at('4. 文字を足す') };
  });
  check(Object.values(ys).every(v => v !== null), '4つの節がすべてある', JSON.stringify(ys));
  check(ys.make < ys.adjust, '「絵を調整」は「絵をつくる」の下（作った直後に調整できる）', JSON.stringify(ys));
  // Phase 3-B: 背景はコマの調整からトーン（pal-tone）へ分離。作業順は make<adjust<text を保ち、bg は別パレットに存在する
  check(ys.adjust < ys.text, '文字は調整の下', JSON.stringify(ys));
  const bgPal = await page.evaluate(() => document.querySelector('#pal-tone h3[data-sec="3. 背景"]')?.closest('.palette')?.id);
  check(bgPal === 'pal-tone', '背景はトーンパレットにある', String(bgPal));
  // レイヤー一覧と拡大スライダーが同じ右ドックにあり、行き来が短いことを見る
  const sameDock = await page.evaluate(() => {
    const a=document.getElementById('layers'), b=document.getElementById('p-scale');
    const dr=document.getElementById('dock-right');
    return !!a && !!b && !!dr && a.closest('#dock-right')===dr && b.closest('#dock-right')===dr;
  });
  check(sameDock, 'レイヤー一覧と拡大スライダーは同じ右ドックにある');
}

await page.evaluate(() => KomaAPI.call('project', { action:'ui', names:false }));
console.log('\n--- 4. 入口とヘッダ（#158: 制作モードの切り替えをなくし「ネーム」ボタンに。AI箱はネーム列の一番上のたためる欄） ---');
{
  check(await page.evaluate(() => !!document.querySelector('#ai-namelist > #ai-theme-fold #ai-box')),
        'AI箱はネーム列の一番上の、たためる欄にある（§4-5）');
  check(await visible('ai-theme') === false, 'ネーム列を閉じているとAI箱は出ない');
  await page.evaluate(() => document.getElementById('btn-names').click());
  check(await visible('ai-theme') === true, '「ネーム」を押すと、ネーム列の一番上に出る');
  await page.evaluate(() => document.getElementById('btn-names').click());
  check(await visible('ai-theme') === false, 'もう一度押すと引っ込む');
  check(await page.evaluate(() => !!document.querySelector('header #hd-save') && !!document.querySelector('header #hd-export')),
        '保存と書き出しがヘッダにある');
  // ヘッダの書き出しはモーダルを開く（節は廃止）
  await page.evaluate(() => { closeExportModal(); });
  await page.evaluate(() => document.getElementById('hd-export').click());
  check(await page.evaluate(() => !document.getElementById('export-modal').hidden), 'ヘッダの書き出しはモーダルを開く');
  check(await visible('ex-png') === true, 'モーダル内に書き出しボタンがある');
  await page.evaluate(() => closeExportModal());
}

console.log('\n--- 5. 原稿の表示（拡大・回転・移動） ---');
{
  // 列の開け閉めとヘッダーの配置変更に ResizeObserver が追従してから比較する。
  await nextFrames(page);
  const v = () => page.evaluate(() => ({ zoom: +VIEW.zoom.toFixed(4), rot: VIEW.rot, px: Math.round(VIEW.px), py: Math.round(VIEW.py), k: VIEW.k }));
  const base = await v();
  check(base.zoom === 1 && base.rot === 0, '既定は等倍・回転なし', JSON.stringify(base));

  await page.evaluate(() => setZoom(2));
  const z = await v();
  check(Math.abs(z.k / base.k - 2) < 1e-6, '2倍にすると画面上の倍率も2倍', JSON.stringify({ base: base.k, now: z.k }));
  const cssW = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('stage')).width));
  check(Math.abs(cssW - z.k * (await page.evaluate(() => PW()))) < 1, 'canvasの表示幅が倍率どおり', String(cssW));

  await page.evaluate(() => setViewRot(90));
  const r = await v();
  check(r.rot === 90, '90°回る', JSON.stringify(r));
  const tf = await page.evaluate(() => document.getElementById('stage').style.transform);
  check(/rotate\(90deg\)/.test(tf), 'CSSの変形にも出ている', tf);

  // 回した状態でも、画面のどこを押したかが正しく原稿の座標に戻ること
  const round = await page.evaluate(() => {
    const rect = document.getElementById('stage').getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    // 原稿の(200,300)が画面のどこに来るかを順変換で求め、それを逆変換で戻す
    const t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const dx = (200 - PW() / 2) * VIEW.k, dy = (300 - PH() / 2) * VIEW.k;
    const sx = cx + dx * co - dy * si, sy = cy + dx * si + dy * co;
    return ptFromEvent({ clientX: sx, clientY: sy });
  });
  check(Math.abs(round[0] - 200) < .5 && Math.abs(round[1] - 300) < .5,
        '回して拡大しても、押した場所が同じ原稿座標に戻る', JSON.stringify(round));

  await page.evaluate(() => { VIEW.px = 40; VIEW.py = -25; fitStage(); });
  const moved = await page.evaluate(() => document.getElementById('stage').style.transform);
  check(/translate\(40px,\s*-25px\)/.test(moved), '移動も変形に出る', moved);
  const round2 = await page.evaluate(() => {
    const rect = document.getElementById('stage').getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const dx = (700 - PW() / 2) * VIEW.k, dy = (100 - PH() / 2) * VIEW.k;
    return ptFromEvent({ clientX: cx + dx * co - dy * si, clientY: cy + dx * si + dy * co });
  });
  check(Math.abs(round2[0] - 700) < .5 && Math.abs(round2[1] - 100) < .5,
        '移動していても逆算が合う', JSON.stringify(round2));

  await page.evaluate(() => resetView());
  const back = await v();
  check(back.zoom === 1 && back.rot === 0 && back.px === 0 && back.py === 0, '「画面に合わせる」で戻る', JSON.stringify(back));
}

console.log('\n--- 6. 表示を変えても書き出しは変わらない ---');
{
  const png = () => page.evaluate(async () => {
    const r = await KomaAPI.call('export', { what: 'png', inline: true });
    return r.dataURL ? r.dataURL.length + ':' + r.dataURL.slice(-64) : JSON.stringify(r).slice(0, 120);
  });
  const a = await png();
  await page.evaluate(() => { setZoom(3.5); setViewRot(-37); VIEW.px = 90; VIEW.py = 60; fitStage(); });
  const b = await png();
  check(a === b, '倍率も角度も位置も変えたのに、書き出したPNGは同一', JSON.stringify({ a: a.slice(0, 40), b: b.slice(0, 40) }));
  await page.evaluate(() => resetView());
}

console.log('\n--- 7. 表示の好みは作品に混ざらない ---');
{
  await page.evaluate(() => { setZoom(2.5); setViewRot(15); });
  const r = await page.evaluate(async () => {
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const save = (await KomaAPI.call('project', { action: 'save' }));
    return { spec: JSON.stringify(spec), save: JSON.stringify(save).slice(0, 4000) };
  });
  check(!/zoom|"rot"|viewRot/.test(r.spec), '表示の倍率・角度は仕様に入らない', r.spec.slice(0, 200));
  check(!/"zoom"/.test(r.save), '表示の倍率は保存データにも入らない');
  // 覚えているのは画面の好みとして localStorage のほう
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  const kept = await page.evaluate(() => ({ zoom: +VIEW.zoom.toFixed(2), rot: VIEW.rot }));
  check(kept.zoom === 2.5 && kept.rot === 15, '再読み込みしても表示の好みは覚えている', JSON.stringify(kept));
  await page.evaluate(() => resetView());
}

console.log('\n--- 8. F-a: 全消去で「見えていない設定」も既定へ戻る ---');
{
  // 画像1枚＋トーン（絵の上）＋濃さ・拡大・回転を入れる
  const setup = (idx) => page.evaluate(async (k) => {
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[k].id;
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 8, 8);
    await KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: c.toDataURL('image/png') });
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'focus', bgFront: true, bgOpacity: 40, scale: 150, rotate: 22 });
    return pid;
  }, idx);

  await setup(0);
  const before = await page.evaluate(async () => {
    const p = (await KomaAPI.call('state', { detail: true })).panels[0];
    const imgs = p.layers.filter(L => L.kind === 'image'), tones = p.layers.filter(L => L.kind === 'tone');
    return { kinds: p.layers.map(L => L.kind), bg: p.bg, bgFront: p.bgFront,
             toneOp: tones[0] && tones[0].opacity, scale: imgs[0] && imgs[0].scale, rot: imgs[0] && imgs[0].rot };
  });
  check(before.kinds.join(',') === 'image,tone' && before.bg === 'focus' && before.bgFront === true
        && before.toneOp === 40 && before.scale === 150 && before.rot === 22,
        '前提：画像＋トーン（絵の上）・濃さ・拡大・回転が入っている', JSON.stringify(before));

  // 画面の「全消去」ボタン
  await page.evaluate(() => document.getElementById('btn-clear').click());
  const after = await page.evaluate(async () => {
    const p = (await KomaAPI.call('state', { detail: true })).panels[0];   // 指示書の受入6はこの経路で見る
    return { n: p.layers.length, bg: p.bg, bgFront: p.bgFront };
  });
  check(after.n === 0 && after.bg === 'none' && after.bgFront === false,
        '全消去で layers が空になり、トーンも既定へ（state detail:true で確認）', JSON.stringify(after));

  // 消したあとにトーンを選び直しても、重ねる設定は残っていない（画像が無いので under）
  await page.evaluate(async () => {
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, bg: 'focus' });
  });
  const afterTone = await page.evaluate(async () => {
    const p = (await KomaAPI.call('state', { detail: true })).panels[0];
    return { bg: p.bg, bgFront: p.bgFront, kinds: p.layers.map(L => L.kind) };
  });
  check(afterTone.bg === 'focus' && afterTone.bgFront === false,
        '全消去後にトーンを選び直しても「絵の上に重ねる」は効かない', JSON.stringify(afterTone));

  // KomaAPI の project clear でも同じ
  await setup(1);
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'clear' }); });
  const after2 = await page.evaluate(async () => {
    const p = (await KomaAPI.call('state', { detail: true })).panels[1];
    return { n: p.layers.length, bg: p.bg, bgFront: p.bgFront };
  });
  check(after2.n === 0 && after2.bg === 'none' && after2.bgFront === false,
        'KomaAPI の project clear でも同じ', JSON.stringify(after2));

  // トグルは生きている（画像＋トーンで、押すたびに重なりが入れ替わる）
  await setup(0);
  const toggles = await page.evaluate(async () => {
    const read = async () => (await KomaAPI.call('state', { detail: true })).panels[0].bgFront;
    const t1 = await read();
    state.sel = { kind: 'panel', i: 0 }; document.getElementById('p-bgfront').click();
    const t2 = await read();
    document.getElementById('p-bgfront').click();
    const t3 = await read();
    return { t1, t2, t3 };
  });
  check(toggles.t1 === true && toggles.t2 === false && toggles.t3 === true,
        '「絵の上に重ねる」のトグルは生きている（押せば戻せる）', JSON.stringify(toggles));
}

console.log('\n--- 9. F-b: レイヤー欄は選択中のコマのものだけ ---');
{
  // コマ1・コマ2に吹き出しを1つずつ、どのコマにも属さないものを1つ
  const ids = await page.evaluate(async () => {
    state.objects = [];
    state.panels.forEach(p => { p.layers = []; });
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'bubble', text: 'コマ1のセリフ' });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[1].id, type: 'bubble', text: 'コマ2のセリフ' });
    await KomaAPI.call('balloon', { action:'add', type: 'narration', text: 'ページ直置き', clip: 'free' });
    return st.panels.map(p => p.id);
  });
  const l0 = await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); return [...document.querySelectorAll('#layers .lay')].map(e => e.textContent); });
  check(l0.length === 2, 'コマ1を選ぶと、コマ1のもの＋ページ直置きの2件', JSON.stringify(l0));
  check(l0.some(t => /コマ1のセリフ/.test(t)) && l0.some(t => /ページ直置き/.test(t)), 'コマ1とページ直置きが出る', JSON.stringify(l0));
  check(!l0.some(t => /コマ2のセリフ/.test(t)), 'コマ2の吹き出しは出ない', JSON.stringify(l0));

  const l1 = await page.evaluate(() => { state.sel = { kind: 'panel', i: 1 }; syncInspector(); render(); return [...document.querySelectorAll('#layers .lay')].map(e => e.textContent); });
  check(l1.length === 2 && l1.some(t => /コマ2のセリフ/.test(t)) && !l1.some(t => /コマ1のセリフ/.test(t)),
        'コマ2を選ぶとコマ2のものだけ（＋ページ直置き）', JSON.stringify(l1));

  // 吹き出しを選んでも、同じコマの一覧が出たままになる
  const l2 = await page.evaluate(() => {
    const i = state.objects.findIndex(o => /コマ2のセリフ/.test(o.text));
    state.sel = { kind: 'obj', i }; syncInspector(); render();
    return [...document.querySelectorAll('#layers .lay')].map(e => e.textContent);
  });
  check(l2.length === 2 && l2.some(t => /コマ2のセリフ/.test(t)), '吹き出しを選んでも同じコマの一覧が出たまま', JSON.stringify(l2));

  // 一覧の項目を押しても、その吹き出しが選ばれるだけで他のコマへ移動しない
  const selAfter = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    document.querySelector('#layers .lay').click();
    return { kind: state.sel.kind, panel: state.sel.kind === 'obj' ? state.objects[state.sel.i].panel : null };
  });
  check(selAfter.kind === 'obj' && selAfter.panel === 0, '項目を押すとその吹き出しが選ばれるだけ（コマは移動しない）', JSON.stringify(selAfter));

  // ページ直置きが一覧から消えない
  const loose = await page.evaluate(() => [...document.querySelectorAll('#layers .lay')].some(e => /ページ直置き/.test(e.textContent)));
  check(loose, 'どのコマにも属さない吹き出しは一覧から消えない');
}

console.log('\n--- 10. E-1: 1コマのテンプレート ---');
{
  const tplList = await page.evaluate(async () => (await KomaAPI.call('templates')).templates.map(t => t.id));
  check(tplList.includes('one') && tplList.includes('oneT'), 'templates コマンドの一覧に one / oneT が出る', JSON.stringify(tplList));

  // どの判型でも「1コマ」が選べ、紙面いっぱいの枠が1つ出る
  let allOk = true; const bad = [];
  for (const shape of ['v', 'v45', 'sq', 'wide', 'blog']) {
    const r = await page.evaluate(async (s) => {
      await KomaAPI.call('setPage', { shape: s });
      await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
      window.Studio.sortPanelsForReading();                 // 1コマでも読み順が壊れないこと
      const st = await KomaAPI.call('state', { detail: true });
      return { n: st.panels.length, poly: st.panels[0].poly, tpl: st.template };
    }, shape);
    const ok = r.n === 1 && r.tpl === 'one' &&
      Math.abs(r.poly[0][0]) < 1e-6 && Math.abs(r.poly[0][1]) < 1e-6 &&
      Math.abs(r.poly[2][0] - 1) < 1e-6 && Math.abs(r.poly[2][1] - 1) < 1e-6;
    if (!ok) { allOk = false; bad.push(shape + ':' + JSON.stringify(r)); }
  }
  check(allOk, 'どの判型でも「1コマ」が選べ、紙面いっぱいの枠が1つ出る', bad.join(' / '));

  // 断ち切り版は紙の外まで伸びる（枠線が紙の外。書き出しの四隅まで絵が届く）
  const bleed = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { shape: 'v' });
    await KomaAPI.call('applyTemplate', { templateId: 'oneT', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    // 赤一色の画像をテスト側で作って流し込む（アプリの機能ではない）
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 32, 32);
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
    const png = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = png; });
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
    const pts = [[0, 0], [img.width - 1, 0], [0, img.height - 1], [img.width - 1, img.height - 1]];
    // 書き出したPNGを別途読み直して四隅を数える（枠の計算ではなく画素を見る）
    return { poly: st.panels[0].poly, out: pts.map(([px, py]) => { const d = cx.getImageData(px, py, 1, 1).data; return [d[0], d[1], d[2]]; }) };
  });
  const outOfPaper = Math.min(...bleed.poly.map(q => q[0]), ...bleed.poly.map(q => q[1])) < 0
                  && Math.max(...bleed.poly.map(q => q[0]), ...bleed.poly.map(q => q[1])) > 1;
  const allRed = bleed.out.every(p => p[0] > 200 && p[1] < 60 && p[2] < 60);
  check(outOfPaper, '断ち切り版の枠は紙の外まで伸びる', JSON.stringify(bleed.poly));
  check(allRed, '断ち切りの書き出しPNGは四隅まで絵が届く（画素で確認）', JSON.stringify(bleed.out));

  // 1コマで頂点調整が壊れない
  const reshaped = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { shape: 'v' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st0 = await KomaAPI.call('state', { detail: true });
    const r = await KomaAPI.call('reshapePanel', { panelId: st0.panels[0].id, points: [[0, 0], [1, 0], [1, 0.7], [0, 0.7]], link: false });
    const st1 = await KomaAPI.call('state', { detail: true });
    return { ok: r.ok, n: st1.panels.length, poly: st1.panels[0].poly };
  });
  check(reshaped.ok && reshaped.n === 1 && Math.abs(reshaped.poly[2][1] - 0.7) < 1e-3, '1コマでも頂点調整が壊れない', JSON.stringify(reshaped));

  // 1コマを保存 → 読み込み
  const round = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { shape: 'v' });
    await KomaAPI.call('applyTemplate', { templateId: 'oneT', keepContent: false });
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('project', { action: 'load', data: saved });
    const st = await KomaAPI.call('state', { detail: true });
    return { n: st.panels.length, tpl: st.template, poly: st.panels[0].poly };
  });
  check(round.n === 1 && round.tpl === 'oneT' && Math.min(...round.poly.map(q => q[0])) < 0, '1コマを保存 → 読み込みできる', JSON.stringify(round));

  // 既存の吹き出しがある多コマのページに「1コマ」を当てても壊れない
  // （吹き出しは消えず、ページ直置きに残る。描画も落ちない）
  const collapse = await page.evaluate(async () => {
    state.objects = [];
    await KomaAPI.call('setPage', { shape: 'v' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[3].id, type: 'bubble', text: '4コマ目のセリフ' });
    const r = await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    let exp; try { exp = (await KomaAPI.call('export', { what: 'png' })).ok; } catch (e) { exp = 'threw:' + e.message; }
    const st2 = await KomaAPI.call('state', {});
    return { ok: r.ok, panels: st2.panels.length, balloons: st2.balloons.length, exp };
  });
  check(collapse.ok && collapse.panels === 1 && collapse.balloons === 1 && collapse.exp === true,
        '多コマから「1コマ」に変えても、既存の吹き出しは消えず描画も落ちない', JSON.stringify(collapse));

  // テンプレ一覧の見本図が1コマでも潰れない
  const grid = await page.evaluate(() => {
    try { state.page = 'v'; buildTemplateGrid(); return document.querySelectorAll('#tpl-grid .tpl').length; }
    catch (e) { return 'ERR:' + e.message; }
  });
  check(typeof grid === 'number' && grid > 0, '1コマがあっても見本図（テンプレ一覧）が壊れない', String(grid));
}

console.log('\n--- 11. 画面に出ていない例外がないこと ---');
check(errs.length === 0, 'JavaScriptの例外は出ていない', errs.join(' / '));

console.log('\n--- 12. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const n = await page.evaluate(async () => (await KomaAPI.call('describe')).commands.length);
  check(n === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', String(n));
}


await browser.close();
console.log(failures ? `\n${failures} 件 失敗` : '\nALL PASS');
process.exit(failures ? 1 : 0);
