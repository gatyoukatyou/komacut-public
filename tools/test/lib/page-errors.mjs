/**
 * ページの例外と、アプリの警告を同じ入れ物に集める（#139 の7）。
 *
 * 画面は、起きるはずのない例外を黙って捨てずに softWarn で console.warn('[Komacut] …') に出す
 * （src/studio.template.html の softWarn）。試験の「JS例外0」の確認は、これを使えば「警告0」も兼ねる。
 */

/** アプリの警告（softWarn）だけを集める */
export function collectAppWarnings(page, sink = []) {
  page.on('console', m => { if (m.type() === 'warning' && m.text().startsWith('[Komacut] ')) sink.push(m.text()); });
  return sink;
}

/** ページの例外とアプリの警告を集める */
export function collectPageErrors(page, sink = []) {
  page.on('pageerror', e => sink.push(e.message));
  return collectAppWarnings(page, sink);
}
