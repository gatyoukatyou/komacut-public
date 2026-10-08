/**
 * ページ見出し（title / showTitle）の検証。
 *
 * 「入力欄に字が出た」ではなく、紙面と保存・仕様・操作層の4経路すべてで
 * 見出しが行き来することを見る。
 * 描画は「文字が出たか」ではなく「コマが帯のぶん下がったか」を幾何で測る。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/page-title.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { toPage, fromPage, titleBandHeight, creditBandHeight, DEFAULT_CREDIT, validateSpec, layoutFromSpec } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [
  process.env.KOMA_CHROMIUM,
  '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'
].filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage();
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

const st = () => page.evaluate(() => KomaAPI.call('state'));
// コマ1の上端。見出し帯が入れば下がるはず
const panelTop = () => page.evaluate(() => Math.min(...panelShape(0).map(q => q[1])));

console.log('\n--- 0. 座標の往復（見出し帯とクレジット帯の併用。Node） ---');
{
  const H = 1920, m = 40;
  const pageObj = { W:1080, H, margin:m, top:titleBandHeight(H), bottom:creditBandHeight(H) };
  const poly = [[0,0],[1,0],[1,1],[0,1]];
  const pg = toPage(poly, false, pageObj);
  const back = pg.map(([x,y]) => fromPage(x, y, false, pageObj));
  const round = back.every((q,i) => Math.abs(q[0]-poly[i][0])<1e-9 && Math.abs(q[1]-poly[i][1])<1e-9);
  check(round, 'toPage→fromPage が top/bottom 併用で往復する', JSON.stringify(back));
  check(Math.abs(pg[0][1]-(m+pageObj.top))<0.01 && Math.abs(pg[2][1]-(H-m-pageObj.bottom))<0.01,
        '上端は margin+top、下端は H-margin-bottom に詰まる', JSON.stringify([pg[0][1], pg[2][1]]));
  const b = toPage(poly, true, pageObj);
  check(b[0][0]===0 && b[0][1]===0 && b[2][0]===1080 && b[2][1]===H,
        'bleed のコマは帯の影響を受けない（全面のまま）', JSON.stringify(b));
}

console.log('\n--- 1. 既定は「見出しなし」で、紙面は従来どおり ---');
{
  const s = await st();
  check(s.title === '' && s.showTitle === false, '既定は空・出さない', JSON.stringify({ t: s.title, v: s.showTitle }));
  const top0 = await panelTop();
  check(await page.evaluate(() => titleTop()) === 0, '帯の高さは0', String(await page.evaluate(() => titleTop())));
  // 文字を入れただけでは紙面は変わらない（出す設定が別だから）
  await page.evaluate(() => KomaAPI.call('setPage', { title: '第1話 出会い' }));
  check(Math.abs(await panelTop() - top0) < 0.01, '文字を入れても出さない設定なら紙面は変わらない',
        `${top0} → ${await panelTop()}`);
}

console.log('\n--- 2. 出す設定にすると、コマが帯のぶん下がる ---');
{
  const before = await panelTop();
  await page.evaluate(() => KomaAPI.call('setPage', { showTitle: true }));
  const after = await panelTop();
  const band = await page.evaluate(() => titleTop());
  check(band > 0, '帯の高さが0でなくなる', String(band));
  check(after > before, 'コマ1の上端が下がる', `${before} → ${after}`);
  check(Math.abs((after - before) - band) < 1.5, '下がった量は帯の高さと一致する',
        `差=${(after - before).toFixed(2)} 帯=${band}`);
  // 下端は動かない（追加した見出しでは変わらない。クレジット帯のぶんだけ上に詰まっている）
  const bottom = await page.evaluate(() => Math.max(...panelShape(state.panels.length - 1).map(q => q[1])));
  const expect = await page.evaluate(() => PH() - state.margin - state.gutter / 2 - creditBottom());
  check(Math.abs(bottom - expect) < 1.5, '下端は動かない（見出しでは変わらず、クレジット帯のぶんだけ上）', `${bottom} / ${expect}`);
}

console.log('\n--- 3. 紙面（書き出し）に実際に出る ---');
{
  const withTitle = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png' })).bytes);
  await page.evaluate(() => KomaAPI.call('setPage', { showTitle: false }));
  const without = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png' })).bytes);
  check(withTitle !== without, '書き出したPNGの中身が変わる（見出しが描かれている）', `${withTitle} / ${without}`);
  await page.evaluate(() => KomaAPI.call('setPage', { showTitle: true }));
}

console.log('\n--- 3b. 別実装（Pillow）で「帯に文字が描かれている」ことを見る ---');
{
  // 自分の描画を自分で確かめても意味がないので、PNGを外に出して Python で開く。
  // Pillow が無ければこの節だけ飛ばす（他の検証は Node だけで完結する）
  let havePillow = true;
  try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
  if (!havePillow) console.log('… python3/Pillow が無いので飛ばします');
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-title-'));
    const grab = async (a) => {
      await page.evaluate(x => KomaAPI.call('setPage', x), a);
      const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
      return Buffer.from(d.split(',')[1], 'base64');
    };
    // 以前の帯（ページの高さの 6%）で切り出すので、以前の見た目（コマとの間 100。#164）で描く
    fs.writeFileSync(path.join(dir, 'on.png'),    await grab({ title: 'テスト見出し', showTitle: true, titleSpace: 100 }));
    fs.writeFileSync(path.join(dir, 'empty.png'), await grab({ title: '', showTitle: true }));
    const geo = await page.evaluate(() => ({ W: PW(), H: PH(), margin: state.margin, band: titleBandHeight(PH()) }));
    const py = `
from PIL import Image
import json,sys
d,g = sys.argv[1], json.loads(sys.argv[2])
m,band,W = g['margin'], g['band'], g['W']
def cols(name):
    im = Image.open(d+'/'+name).convert('L').crop((0,m,W,m+band))
    return [x for x in range(W) if any(im.getpixel((x,y))<128 for y in range(band))]
on, empty = cols('on.png'), cols('empty.png')
print(json.dumps({'onSpan':[on[0],on[-1]] if on else None,
                  'onCenter':(on[0]+on[-1])//2 if on else None,
                  'emptySpan':[empty[0],empty[-1]] if empty else None,
                  'pageCenter':W//2, 'margin':m}))`;
    const out = JSON.parse(execFileSync('python3', ['-c', py, dir, JSON.stringify(geo)], { encoding: 'utf8' }));
    check(!!out.onSpan, '帯の中に濃い画素がある（何かが描かれている）', JSON.stringify(out));
    check(Math.abs(out.onCenter - out.pageCenter) <= 4, '描かれたものはページの中央に寄っている', JSON.stringify(out));
    check(out.onSpan[0] > out.margin && out.onSpan[1] < geo.W - out.margin,
          '余白の内側に収まっている（枠線ではなく文字）', JSON.stringify(out.onSpan));
    // 文字が空なら帯そのものが無い＝そこはコマの枠線が占める（左右いっぱいに伸びる）
    check(out.emptySpan && (out.emptySpan[1] - out.emptySpan[0]) > (out.onSpan[1] - out.onSpan[0]),
          '文字が空なら帯はできず、そこはコマの枠線（左右いっぱい）になる', JSON.stringify(out));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\n--- 4. 操作層：型が違えば機械可読に断る ---');
{
  const r = await page.evaluate(async () => ({
    badTitle: await KomaAPI.call('setPage', { title: 7 }),
    badShow:  await KomaAPI.call('setPage', { showTitle: 'yes' }),
    nulled:   await KomaAPI.call('setPage', { title: null })
  }));
  check(r.badTitle.ok === false && r.badTitle.error.code === 'BAD_TITLE', '数値の title は BAD_TITLE', JSON.stringify(r.badTitle));
  check(r.badShow.ok === false && r.badShow.error.code === 'BAD_TITLE', '文字列の showTitle は BAD_TITLE', JSON.stringify(r.badShow));
  check(r.nulled.ok === true && (await st()).title === '', 'null で見出しを空にできる', JSON.stringify((await st()).title));
  await page.evaluate(() => KomaAPI.call('setPage', { title: '第1話 出会い' }));
}

console.log('\n--- 5. 見出しはページごと。複製は引き継ぎ、追加は引き継がない ---');
{
  await page.evaluate(() => KomaAPI.call('pages', { action: 'duplicate' }));
  let s = await st();
  check(s.title === '第1話 出会い' && s.showTitle === true, '複製したページは見出しを引き継ぐ', JSON.stringify(s.title));
  const ids = await page.evaluate(() => state.pages.map(p => p.id));
  check(new Set(ids).size === ids.length, '複製したページにも別のidが振られる', JSON.stringify(ids));
  await page.evaluate(() => KomaAPI.call('pages', { action: 'add' }));
  s = await st();
  check(s.title === '' && s.showTitle === false, '追加したページは見出しなしから始まる', JSON.stringify(s));
  await page.evaluate(() => KomaAPI.call('setPage', { title: '第2話 すれ違い', showTitle: true }));
  await page.evaluate(() => KomaAPI.call('pages', { action: 'goto', index: 1 }));
  check((await st()).title === '第1話 出会い', 'ページを戻すと元の見出しに戻る', JSON.stringify((await st()).title));
}

console.log('\n--- 6. 保存：保存→読み込みで残る。見出しを持たない古いデータも読める ---');
{
  const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  await page.evaluate(() => KomaAPI.call('setPage', { title: '', showTitle: false }));
  check((await st()).title === '', '一度消す', JSON.stringify((await st()).title));
  await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), saved);
  await page.evaluate(() => KomaAPI.call('pages', { action: 'goto', index: 1 }));
  check((await st()).title === '第1話 出会い', '保存→読み込みで見出しが残る', JSON.stringify((await st()).title));
  const old = JSON.parse(saved);
  old.pages.forEach(pg => { delete pg.title; delete pg.showTitle; delete pg.titleFont; delete pg.titleSize; delete pg.author; delete pg.authorFont; delete pg.authorSize; });
  delete old.credit; delete old.showCredit;
  const r = await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), JSON.stringify(old));
  check(r.ok === true, '見出しを持たない古い保存データを読める', JSON.stringify(r).slice(0, 160));
  const s = await st();
  check(s.title === '' && s.showTitle === false, '古いデータは見出しなしとして読まれる', JSON.stringify(s));
  check(s.titleFont === 'mincho' && s.titleSize === 60 && s.author === '' &&
        s.authorFont === 'sans' && s.authorSize === 55 &&
        s.page.credit === DEFAULT_CREDIT && s.page.showCredit === true,
        '古いデータは書体・大きさ・作者名・作者書体・作者大きさ・クレジットも既定で読まれる', JSON.stringify(s).slice(0, 220));
  await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), saved);
}

console.log('\n--- 7. 仕様：出入りと、無ければ既定に戻ること ---');
{
  // 見出しの無いページを1枚足しておく（既定は仕様に書かれないことを見るため）
  await page.evaluate(() => KomaAPI.call('pages', { action: 'add' }));
  const r = await page.evaluate(async () => {
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const titles = spec.pages.map(p => ({ title: p.title, showTitle: p.showTitle }));
    const back = await KomaAPI.call('applySpec', spec);
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const kept = (await KomaAPI.call('state')).title;
    const noTitle = JSON.parse(JSON.stringify(spec));
    noTitle.pages.forEach(p => { delete p.title; delete p.showTitle; });
    await KomaAPI.call('applySpec', noTitle);
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const s = await KomaAPI.call('state');
    const bad = JSON.parse(JSON.stringify(spec));
    bad.pages[0].title = 7;
    // 断ったときに作品が消えていないこと（型検査は作り直す前に済ませている）
    await KomaAPI.call('applySpec', spec);
    const badRes = await KomaAPI.call('applySpec', bad);
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const badKept = (await KomaAPI.call('state')).title;
    return { titles, ok: back.ok, kept, reset: s.title, resetShow: s.showTitle, badRes, badKept };
  });
  check(r.titles[0].title === '第1話 出会い' && r.titles[0].showTitle === true, '仕様に見出しが出る', JSON.stringify(r.titles[0]));
  // 追加したページは「いま開いているページの次」に入るので、位置ではなく中身で探す
  const bare = r.titles.filter(t => t.title === undefined);
  check(bare.length === 1 && bare[0].showTitle === undefined,
        '見出しの無いページでは省かれる（既定は書かない）', JSON.stringify(r.titles));
  check(r.badKept === '第1話 出会い', '型違いで断ったとき、作品は壊れずに残る', String(r.badKept));
  check(r.ok === true && r.kept === '第1話 出会い', '仕様を適用し直しても残る（往復）', String(r.kept));
  check(r.reset === '' && r.resetShow === false, '仕様に無ければ既定に戻る（宣言性）', JSON.stringify({ t: r.reset, v: r.resetShow }));
  check(r.badRes.ok === false && r.badRes.error.code === 'BAD_TITLE', '仕様の型違いは BAD_TITLE で断る', JSON.stringify(r.badRes).slice(0, 160));
}

console.log('\n--- 8. 画面：入力とボタン、undo ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('pages', { action: 'goto', index: 3 });
    await KomaAPI.call('setPage', { title: '第2話 すれ違い', showTitle: true });
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
  });
  await page.evaluate(() => { const e = document.getElementById('g-title'); e.value = '手で書いた見出し'; e.dispatchEvent(new Event('input')); });
  check((await st()).title === '手で書いた見出し', '入力欄に打つと反映される', JSON.stringify((await st()).title));
  const before = await page.evaluate(() => titleTop());
  await page.evaluate(() => document.getElementById('g-showtitle').click());
  const after = await page.evaluate(() => titleTop());
  check(before !== after, 'ボタンで出す／出さないが切り替わる', `${before} → ${after}`);
  check(await page.evaluate(() => document.getElementById('g-showtitle').classList.contains('on')) === (after > 0),
        'ボタンの見た目と状態が一致する', String(after));
  await page.evaluate(() => KomaAPI.call('undo'));
  check(await page.evaluate(() => titleTop()) === before, 'undo で出す／出さないが戻る', String(await page.evaluate(() => titleTop())));
  // ページを切り替えると入力欄も追随する
  await page.evaluate(() => KomaAPI.call('pages', { action: 'goto', index: 3 }));
  check(await page.evaluate(() => document.getElementById('g-title').value) === '第2話 すれ違い',
        'ページを切り替えると入力欄も追随する', await page.evaluate(() => document.getElementById('g-title').value));
}

console.log('\n--- 10. 書体・大きさ・作者名・クレジット（別実装 Pillow で描画を見る） ---');
{
  let havePillow = true;
  try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
  if (!havePillow) console.log('… python3/Pillow が無いので飛ばします');
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-g-'));
    const grab = async (name, args) => {
      await page.evaluate(x => KomaAPI.call('setPage', x), args);
      const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
      fs.writeFileSync(path.join(dir, name), Buffer.from(d.split(',')[1], 'base64'));
    };
    const base = { title: 'あいう漢字', showTitle: true, author: '', credit: '', showCredit: false };
    await grab('mincho60.png',  { ...base, titleFont: 'mincho', titleSize: 60 });
    await grab('heavy60.png',   { ...base, titleFont: 'heavy',  titleSize: 60 });
    await grab('mincho40.png',  { ...base, titleFont: 'mincho', titleSize: 40 });
    await grab('mincho100.png', { ...base, titleFont: 'mincho', titleSize: 100 });
    await grab('author.png',    { title: '', showTitle: true, author: '作：ガチョウ課長', credit: '', showCredit: false });
    await grab('credit.png',    { title: '', showTitle: false, credit: '＠テスト・スタジオ', showCredit: true });
    await grab('nocredit.png',  { title: '', showTitle: false, credit: '', showCredit: false });

    const geo = await page.evaluate(() => ({ W: PW(), H: PH(), margin: state.margin,
      band: titleBandHeight(PH()), cred: creditBandHeight(PH()) }));
    const py = `
from PIL import Image, ImageChops
import json,sys
d,g = sys.argv[1], json.loads(sys.argv[2])
W,H,m,band,cred = g['W'],g['H'],g['margin'],g['band'],g['cred']
def L(n): return Image.open(d+'/'+n).convert('L')
def bbox(im, box):
    x0,y0,x1,y1 = box
    return im.crop((x0,y0,x1,y1)).point(lambda v: 255 if v<128 else 0).getbbox()
top = (0, m, W, m+band)
m60, h60 = L('mincho60.png'), L('heavy60.png')
crop = L('credit.png').crop((0, H-m-cred, W, H-m-4)).point(lambda v: 255 if v<128 else 0)
res = {
  'fontDiff': ImageChops.difference(m60, h60).getbbox() is not None,
  'h60': bbox(m60, top), 'h40': bbox(L('mincho40.png'), top), 'h100': bbox(L('mincho100.png'), top),
  'author': bbox(L('author.png'), top), 'creditBox': crop.getbbox() }
print(json.dumps(res))`;
    const out = JSON.parse(execFileSync('python3', ['-c', py, dir, JSON.stringify(geo)], { encoding: 'utf8' }));
    const h = b => b ? (b[3]-b[1]) : 0;
    check(out.fontDiff === true, '書体を変えると書き出しPNGの見出しの字形が変わる', JSON.stringify(out.fontDiff));
    check(h(out.h100) > h(out.h40) && h(out.h40) > 0, '大きさを変えると見出しの高さが変わる',
          JSON.stringify({ h40:h(out.h40), h100:h(out.h100) }));
    check(out.h100 && out.h100[1] >= 0 && out.h100[3] <= geo.band,
          '大きさ100でも帯からはみ出さない', JSON.stringify({ box: out.h100, band: geo.band }));
    check(out.author && out.author[2] > geo.W*0.6 && Math.abs(out.author[2]-(geo.W-geo.margin)) <= 8,
          '作者名だけでも帯が出て、右端に寄る', JSON.stringify(out.author));
    check(out.creditBox && out.creditBox[0] >= geo.margin-4 && out.creditBox[0] <= geo.margin+10,
          'クレジットが左下に出る（左端が余白の位置）', JSON.stringify(out.creditBox));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\n--- 11. クレジットのON/OFFでコマの高さが変わる（重ならない） ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { title:'', showTitle:false, credit:'＠テスト', showCredit:true });
    const on = creditBottom();
    const onBottom = Math.max(...panelShape(state.panels.length-1).map(q => q[1]));
    await KomaAPI.call('setPage', { showCredit:false });
    const off = creditBottom();
    const offBottom = Math.max(...panelShape(state.panels.length-1).map(q => q[1]));
    return { on, onBottom, off, offBottom, H: PH(), margin: state.margin, cred: creditBandHeight(PH()) };
  });
  check(r.on > 0 && r.off === 0, 'クレジットONで帯ができ、OFFで0になる', JSON.stringify({ on:r.on, off:r.off }));
  check(r.onBottom <= r.H - r.margin - r.cred + 1.5,
        'クレジットONのとき、コマがクレジット帯に重ならない', JSON.stringify({ bottom:r.onBottom, limit:r.H-r.margin-r.cred }));
  check(Math.abs(r.offBottom - r.onBottom - r.cred) < 1.5,
        'OFFにするとコマがクレジット帯のぶん下へ広がる', JSON.stringify({ on:r.onBottom, off:r.offBottom, cred:r.cred }));
  await page.evaluate(() => KomaAPI.call('setPage', { showCredit:true, credit: DEFAULT_CREDIT }));
}

console.log('\n--- 12. 操作層：型・範囲が違えば機械可読に断る ---');
{
  const r = await page.evaluate(async () => ({
    font: await KomaAPI.call('setPage', { titleFont:'nope' }),
    size: await KomaAPI.call('setPage', { titleSize:200 }),
    author: await KomaAPI.call('setPage', { author:7 }),
    credit: await KomaAPI.call('setPage', { credit:9 }),
    show: await KomaAPI.call('setPage', { showCredit:'yes' })
  }));
  check(r.font.ok===false && r.font.error.code==='BAD_TITLE_FONT', '不明な書体は BAD_TITLE_FONT', JSON.stringify(r.font).slice(0,140));
  check(r.size.ok===false && r.size.error.code==='BAD_TITLE_SIZE', '範囲外の大きさは BAD_TITLE_SIZE', JSON.stringify(r.size).slice(0,140));
  check(r.author.ok===false && r.author.error.code==='BAD_AUTHOR', '数値の author は BAD_AUTHOR', JSON.stringify(r.author).slice(0,140));
  check(r.credit.ok===false && r.credit.error.code==='BAD_CREDIT', '数値の credit は BAD_CREDIT', JSON.stringify(r.credit).slice(0,140));
  check(r.show.ok===false && r.show.error.code==='BAD_CREDIT', '文字列の showCredit は BAD_CREDIT', JSON.stringify(r.show).slice(0,140));
}

console.log('\n--- 13. 見出し・作者名はページごと。複製は引き継ぎ、追加は既定 ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('pages', { action:'goto', index:1 });
    await KomaAPI.call('setPage', { title:'第1話', showTitle:true, titleFont:'heavy', titleSize:80, author:'作：A' });
    await KomaAPI.call('pages', { action:'duplicate' });
  });
  let s = await st();
  check(s.title==='第1話' && s.titleFont==='heavy' && s.titleSize===80 && s.author==='作：A',
        '複製したページは書体・大きさ・作者名も引き継ぐ', JSON.stringify(s));
  await page.evaluate(() => KomaAPI.call('pages', { action:'add' }));
  s = await st();
  check(s.title==='' && s.titleFont==='mincho' && s.titleSize===60 && s.author==='',
        '追加したページは既定から始まる', JSON.stringify(s));
  // クレジットは作品ぜんぶ（ページを移っても同じ）
  await page.evaluate(async () => {
    await KomaAPI.call('setPage', { credit:'©作品', showCredit:true });
    await KomaAPI.call('pages', { action:'goto', index:1 });
  });
  await page.evaluate(() => KomaAPI.call('pages', { action:'goto', index:2 }));
  s = await st();
  check(s.page.credit==='©作品' && s.page.showCredit===true,
        'クレジットはページを移っても同じ（作品ぜんぶ）', JSON.stringify(s.page));
}

console.log('\n--- 14. 保存・仕様・undo の4経路 ---');
{
  const r = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('pages', { action:'add' });
    await KomaAPI.call('setPage', { title:'保存テスト', showTitle:true, titleFont:'maru', titleSize:75,
                                    author:'作：B', credit:'＠保存', showCredit:true });
    // 保存→読み込み
    const saved = (await KomaAPI.call('project', { action:'save' })).data;
    await KomaAPI.call('setPage', { title:'', showTitle:false, titleFont:'sans', titleSize:30, author:'', credit:'', showCredit:false });
    await KomaAPI.call('project', { action:'load', data:saved });
    let s = await KomaAPI.call('state');
    out.saved = { title:s.title, font:s.titleFont, size:s.titleSize, author:s.author, credit:s.page.credit, show:s.page.showCredit };
    // 仕様の往復（applySpec は cur を先頭へ戻すので、対象ページへ移動して読む）
    const idx = state.pages.findIndex(pg => pg.title === '保存テスト');
    const spec = (await KomaAPI.call('state', { format:'spec' })).spec;
    await KomaAPI.call('applySpec', spec);
    await KomaAPI.call('pages', { action:'goto', index: idx+1 });
    s = await KomaAPI.call('state');
    out.spec = { title:s.title, font:s.titleFont, size:s.titleSize, author:s.author, credit:s.page.credit, show:s.page.showCredit };
    // 仕様に無ければ既定へ戻る
    await KomaAPI.call('applySpec', { pages:[{ template:'v4', panels:[] }] });
    s = await KomaAPI.call('state');
    out.reset = { title:s.title, font:s.titleFont, size:s.titleSize, author:s.author, credit:s.page.credit, show:s.page.showCredit };
    // undo（setPage は call 経由で自動的に積まれる）
    await KomaAPI.call('setPage', { title:'undo前', titleFont:'heavy' });
    await KomaAPI.call('undo');
    s = await KomaAPI.call('state');
    out.undo = { title:s.title, font:s.titleFont };
    // 不正な仕様は作品を変えない
    const before = JSON.stringify(state.pages) + state.credit + state.showCredit;
    const bad = await KomaAPI.call('applySpec', { page:{ showCredit:'x' }, pages:[{ template:'v4', panels:[] }] });
    out.bad = { code: bad.ok===false ? bad.error.code : 'ok', unchanged: before === (JSON.stringify(state.pages)+state.credit+state.showCredit) };
    return out;
  });
  check(r.saved.title==='保存テスト' && r.saved.font==='maru' && r.saved.size===75 && r.saved.author==='作：B' &&
        r.saved.credit==='＠保存' && r.saved.show===true,
        '保存→読み込みで 書体・大きさ・作者名・クレジットが残る', JSON.stringify(r.saved));
  check(r.spec.title==='保存テスト' && r.spec.font==='maru' && r.spec.size===75 && r.spec.author==='作：B' &&
        r.spec.credit==='＠保存' && r.spec.show===true,
        '仕様の往復で残る', JSON.stringify(r.spec));
  check(r.reset.title==='' && r.reset.font==='mincho' && r.reset.size===60 && r.reset.author==='' &&
        r.reset.credit===DEFAULT_CREDIT && r.reset.show===true,
        '仕様に無ければ既定へ戻る（書体・大きさ・作者・クレジット）', JSON.stringify(r.reset));
  check(r.undo.title!=='undo前' && r.undo.font!=='heavy', 'undo で setPage の変更が戻る', JSON.stringify(r.undo));
  check(r.bad.code==='BAD_CREDIT' && r.bad.unchanged, '不正な仕様は BAD_CREDIT で断り、作品を変えない', JSON.stringify(r.bad));
}

console.log('\n--- 15. 画面：書体・大きさ・作者名・クレジットの操作口 ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('pages', { action:'goto', index:1 });
    await KomaAPI.call('setPage', { title:'GUI', showTitle:true, titleFont:'sans', titleSize:50,
                                    author:'', credit:'', showCredit:false });
  });
  const ui = await page.evaluate(() => ({
    font: document.getElementById('g-titlefont').value,
    size: document.getElementById('g-titlesize').value,
    author: document.getElementById('g-author').value,
    credit: document.getElementById('g-credit').value,
    show: document.getElementById('g-showcredit').classList.contains('on')
  }));
  check(ui.font==='sans' && ui.size==='50' && ui.author==='' && ui.credit==='' && ui.show===false,
        '画面の初期表示が状態に追随する', JSON.stringify(ui));
  await page.evaluate(() => {
    const f=document.getElementById('g-titlefont'); f.value='heavy'; f.dispatchEvent(new Event('change'));
    const z=document.getElementById('g-titlesize'); z.value='80'; z.dispatchEvent(new Event('input'));
    const a=document.getElementById('g-author'); a.value='作：GUI'; a.dispatchEvent(new Event('input'));
    const c=document.getElementById('g-credit'); c.value='＠GUI'; c.dispatchEvent(new Event('input'));
    document.getElementById('g-showcredit').click();
  });
  const s = await st();
  check(s.titleFont==='heavy' && s.titleSize===80 && s.author==='作：GUI' &&
        s.page.credit==='＠GUI' && s.page.showCredit===true,
        '画面から書体・大きさ・作者名・クレジットを変えられる', JSON.stringify(s));
}

console.log('\n--- 16. 判型が変わっても帯はページ高さの比率で決まる ---');
{
  const r = await page.evaluate(async () => {
    const out = {};
    for (const shape of ['v', 'sq', 'wide', 'blog']) {
      // 以前の見た目（コマとの間 100）で比率を確かめる。#164 でこれから作るページの既定は詰めた（下で別に確かめる）
      await KomaAPI.call('setPage', { shape, title:'見出し', showTitle:true, author:'作：X', credit:'＠C', showCredit:true, titleSpace:100 });
      out[shape] = { H: PH(), band: titleTop(), cred: creditBottom(),
                     top: Math.min(...panelShape(0).map(q => q[1])),
                     bottom: Math.max(...panelShape(state.panels.length-1).map(q => q[1])),
                     margin: state.margin, gutter: state.gutter };
      await KomaAPI.call('setPage', { title:'見出し', showTitle:true, author:'' });
      out[shape].band1 = titleTop();
      await KomaAPI.call('setPage', { author:'作：X', titleSpace:null });   // これから作るページの既定（35）
      out[shape].bandDef = titleTop();
      await KomaAPI.call('setPage', { titleSpace:100 });
    }
    return out;
  });
  for (const shape of ['v', 'sq', 'wide', 'blog']) {
    const x = r[shape];
    // 見出し＋作者名は2行ぶん（各6%）、見出しのみは1行ぶん
    check(Math.abs(x.band/x.H - 0.12) < 0.01 && Math.abs(x.cred/x.H - 0.035) < 0.01,
          `${shape}: 帯の高さがページ高さの比率で決まる`, JSON.stringify(x));
    check(x.bandDef < x.band && Math.abs(x.bandDef/x.H - r.v.bandDef/r.v.H) < 0.002,
          `${shape}: 新しいページの既定（コマとの間 35）でも、帯はページの高さの比率で決まり、以前より低い（#164）`, JSON.stringify({ bandDef: x.bandDef, band: x.band, H: x.H }));
    check(Math.abs(x.band1/x.H - 0.06) < 0.01,
          `${shape}: 見出しのみは1行ぶんの帯`, JSON.stringify({ band1: x.band1, H: x.H }));
    check(Math.abs(x.top - (x.margin + x.band + x.gutter/2)) < 1.5 &&
          Math.abs(x.bottom - (x.H - x.margin - x.cred - x.gutter/2)) < 1.5,
          `${shape}: コマが上下の帯の内側に収まる`, JSON.stringify(x));
  }
}

console.log('\n--- 17. 長い作者名・長い見出しでも紙面内に収まる（G1） ---');
{
  let havePillow = true;
  try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
  if (!havePillow) console.log('… python3/Pillow が無いので飛ばします');
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-g1-'));
    const grab = async (name, args) => {
      await page.evaluate(x => KomaAPI.call('setPage', x), args);
      const d = await page.evaluate(async () => (await KomaAPI.call('export', { what:'png', inline:true })).dataUrl);
      fs.writeFileSync(path.join(dir, name), Buffer.from(d.split(',')[1], 'base64'));
    };
    await grab('longauthor.png', { shape:'v', title:'', showTitle:true, titleSize:100, author:'W'.repeat(30), credit:'', showCredit:false });
    await grab('longboth.png',   { shape:'v', title:'TITLE'.repeat(8), showTitle:true, titleSize:100, author:'W'.repeat(30), credit:'', showCredit:false });
    await grab('short.png',      { shape:'v', title:'第1話 出会い', showTitle:true, titleSize:60, author:'作：ガチョウ課長', credit:'', showCredit:false });
    const geo = await page.evaluate(() => ({ W:PW(), H:PH(), margin:state.margin, band:titleBandHeight(PH()) }));
    const py = `
from PIL import Image
import json,sys
d,g=sys.argv[1],json.loads(sys.argv[2]); W,m,band=g['W'],g['margin'],g['band']
def bb(n):
    im=Image.open(d+'/'+n).convert('L').crop((0,m,W,m+band)).point(lambda v:255 if v<128 else 0)
    return im.getbbox()
print(json.dumps({n:bb(n) for n in ['longauthor.png','longboth.png','short.png']}))`;
    const out = JSON.parse(execFileSync('python3', ['-c', py, dir, JSON.stringify(geo)], { encoding:'utf8' }));
    const inPage = b => !!b && b[0] >= geo.margin-1 && b[2] <= geo.W-geo.margin+1;
    check(inPage(out['longauthor.png']), '長い作者名だけでも紙面内に収まる', JSON.stringify(out['longauthor.png']));
    check(inPage(out['longboth.png']),   '長い見出しと長い作者名の併記でも紙面内に収まる', JSON.stringify(out['longboth.png']));
    check(inPage(out['short.png']),      '通常の短い入力では従来どおり紙面内に収まる', JSON.stringify(out['short.png']));
    fs.rmSync(dir, { recursive:true, force:true });
  }
}

console.log('\n--- 18. credit の null / 省略 / 空文字 / showCredit:false（G2） ---');
{
  const vs = pageObj => validateSpec({ page: pageObj, pages:[{ template:'v4' }] });
  check(vs({ credit:null }).length === 0, 'validateSpec: credit:null を拒否しない', JSON.stringify(vs({ credit:null })));
  check(vs({ credit:'' }).length === 0,   'validateSpec: credit:"" を拒否しない', JSON.stringify(vs({ credit:'' })));
  check(vs({ showCredit:null }).length === 0, 'validateSpec: showCredit:null を拒否しない', JSON.stringify(vs({ showCredit:null })));
  check(vs({ credit:5 }).some(p => p.code === 'BAD_CREDIT'), 'validateSpec: 数値の credit は BAD_CREDIT', JSON.stringify(vs({ credit:5 })));

  // 節16が最後に残す判型（blog）に依存しない。期待値（PH）と layoutFromSpec（shape省略→v）を
  // ここで明示的に揃える。Pillow の有無で節17の実行可否が変わっても、この検査は独立して成立する
  await page.evaluate(() => KomaAPI.call('setPage', { shape:'v' }));
  const H = await page.evaluate(() => PH());
  const cred = creditBandHeight(H);
  const bot = pageObj => layoutFromSpec({ page: pageObj, pages:[{ template:'v4' }] }, 0).page.bottom;
  check(bot({ credit:null }) === cred, 'layoutFromSpec: credit:null は既定の帯', `${bot({ credit:null })} / ${cred}`);
  check(bot({}) === cred,              'layoutFromSpec: 省略は既定の帯', `${bot({})} / ${cred}`);
  check(bot({ credit:'' }) === 0,      'layoutFromSpec: credit:"" は帯なし', `${bot({ credit:'' })}`);
  check(bot({ showCredit:false }) === 0, 'layoutFromSpec: showCredit:false は帯なし', `${bot({ showCredit:false })}`);
  check(bot({ showCredit:null }) === cred, 'layoutFromSpec: showCredit:null は既定（帯あり）', `${bot({ showCredit:null })} / ${cred}`);

  const r = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('setPage', { credit:'x', showCredit:false });
    let s = await KomaAPI.call('state');
    out.before = { credit:s.page.credit, show:s.page.showCredit, bottom: creditBottom() };
    let res = await KomaAPI.call('setPage', { credit:null, showCredit:null });
    s = await KomaAPI.call('state');
    out.setNull = { ok:res.ok!==false, credit:s.page.credit, show:s.page.showCredit, bottom: creditBottom() };
    res = await KomaAPI.call('applySpec', { page:{ credit:null, showCredit:null }, pages:[{ template:'v4' }] });
    s = await KomaAPI.call('state');
    out.specNull = { ok:res.ok!==false, credit:s.page.credit, show:s.page.showCredit, bottom: creditBottom() };
    await KomaAPI.call('setPage', { credit:'', showCredit:true });
    s = await KomaAPI.call('state');
    out.empty = { credit:s.page.credit, bottom: creditBottom() };
    await KomaAPI.call('setPage', { showCredit:false });
    out.off = { bottom: creditBottom() };
    return out;
  });
  check(r.before.credit==='x' && r.before.show===false && r.before.bottom===0,
        'setPage: credit と showCredit:false で帯なし', JSON.stringify(r.before));
  check(r.setNull.ok && r.setNull.credit===DEFAULT_CREDIT && r.setNull.show===true && r.setNull.bottom>0,
        'setPage: null は既定へ戻す（credit と showCredit）', JSON.stringify(r.setNull));
  check(r.specNull.ok && r.specNull.credit===DEFAULT_CREDIT && r.specNull.show===true && r.specNull.bottom>0,
        'applySpec: null は既定へ戻す（credit と showCredit）', JSON.stringify(r.specNull));
  check(r.empty.credit==='' && r.empty.bottom===0, 'credit:"" は帯なし', JSON.stringify(r.empty));
  check(r.off.bottom===0, 'showCredit:false は帯なし', JSON.stringify(r.off));
}

console.log('\n--- 9. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const d = await page.evaluate(() => KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
}

await browser.close();
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
