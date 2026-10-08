/**
 * 固定の時間ではなく、画面の状態を待つための部品（#139 の7）。
 */

/**
 * 描画の区切り（requestAnimationFrame）を n 回待つ。
 * 言語の切替のように、同期で済んだあと次の描画で追いかける処理（あとから足された要素の翻訳など）を待つときに使う。
 */
export const nextFrames = (page, n = 2) =>
  page.evaluate(n => new Promise(r => { const f = k => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
