/**
 * 配布サイト版（https の別ホスト）として studio.html を開く部品（#258）。
 *
 * HTML を直接開いた版（file://）は、作品をブラウザの保存場所に置かない（作業ファイルに保存する）。
 * ブラウザへの自動保存・起動時の復元・saveBrowser を確かめる試験は、この部品で配布サイト版として開く。
 * https://komacut.test/app/ に studio.html を返し、ほかの http(s) は止める。
 * 試験が模擬の応答を足すときは、この部品のあとに route を足し、HOSTED_URL は route.fallback() で通す
 * （Playwright は、あとから足した route を先に使う）。
 */
import fs from 'node:fs';

export const HOSTED_URL = 'https://komacut.test/app/';

/** page か context に、配布サイト版の route を足す */
export async function routeHosted(target, studio) {
  const html = fs.readFileSync(studio);
  await target.route(/^https?:/, r => r.request().url() === HOSTED_URL
    ? r.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html })
    : r.abort());
}

/** 配布サイト版として開き、起動の復元が終わるまで待つ */
export async function openHosted(page, studio) {
  await routeHosted(page, studio);
  await page.goto(HOSTED_URL);
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await page.evaluate(() => window.KOMA_READY);
}
