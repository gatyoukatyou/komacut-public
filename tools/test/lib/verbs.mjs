/**
 * KomaAPI の動詞についての期待値（試験の正本）。
 *
 * 動詞の数を試験ごとに数字で書かないこと。ここの VERB_COUNT を import して比べる。
 * 動詞を足す・消す・改名するときは、実装の3箇所
 *   1. src/studio.template.html の KomaAPI（const V）
 *   2. tools/src/mcp.mjs の S と DOCS
 *   3. tools/src/driver.mjs の MUTATING
 * と、このファイルを揃える。一致は test/verbs-sync.mjs が確かめる。
 *
 * 上限は20（docs/ai-native-principles.md「トークン効率の要件」）。
 * 新設は、統合で枠を空けた場合に限る。18個目は人形の figure（#76）。
 */

/** 動詞の一覧（describe が返す順） */
export const VERBS = [
  'describe', 'state', 'templates', 'setPage', 'applyTemplate', 'pages',
  'setPanel', 'reshapePanel', 'balloon', 'figure', 'applyPlan', 'applySpec',
  'export', 'undo', 'project', 'aiStatus', 'assets', 'log',
];

/** 状態を変える動詞（CLI/MCP が作業ファイルに保存する必要があるもの） */
export const MUTATING_VERBS = [
  'setPage', 'applyTemplate', 'pages', 'setPanel', 'reshapePanel',
  'balloon', 'figure', 'applyPlan', 'applySpec', 'assets', 'undo', 'project',
];

export const VERB_COUNT = VERBS.length;

/** 動詞の数の上限（目安） */
export const VERB_LIMIT = 20;
