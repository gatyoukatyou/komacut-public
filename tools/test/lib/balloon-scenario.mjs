/**
 * 吹き出し・モデル一覧の操作を決まった順で流し、各呼び出しの結果と最後の作品JSONを返す。
 *
 * 統合前（addBalloon / setBalloon / deleteBalloon / aiModels）と統合後
 * （balloon の action / aiStatus の action:"models"）で同じ手順を流し、結果が一致することを
 * test/balloon-merge.mjs が確かめる。統合前の結果は fixtures/balloon-ops.expected.json に保存してある
 * （作り方は fixtures/balloon-ops.gen.mjs）。手順を変えたら、統合前の版で作り直すこと。
 */

/** 統合前の呼び方 */
export const OLD = {
  add:    a => ['addBalloon', a],
  set:    a => ['setBalloon', a],
  del:    a => ['deleteBalloon', a],
  models: a => ['aiModels', a],
};

/** 統合後の呼び方 */
export const NEW = {
  add:    a => ['balloon', { action: 'add', ...a }],
  set:    a => ['balloon', { action: 'set', ...a }],
  del:    a => ['balloon', { action: 'delete', ...a }],
  models: a => ['aiStatus', { action: 'models', ...a }],
};

const MODELS_BASE = 'https://models.test/v1';

/**
 * @param {import('../../src/driver.mjs').StudioDriver} d 開いたドライバ（session:false）
 * @param {typeof OLD} names 呼び方
 */
export async function runScenario(d, names) {
  const steps = [];
  const run = async (label, op, args) => {
    const [verb, a] = names[op](args);
    const r = await d.call(verb, a);
    steps.push({ label, result: r });
    return r;
  };

  // モデル一覧は OpenAI 互換の一覧APIを偽の応答で返す（外へは出ない）
  await d.page.route(MODELS_BASE + '/**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    body: JSON.stringify({ data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-c' }] }),
  }));

  const setup = await d.call('applySpec', { pages: [{ template: 'v4ochi' }] });
  if (!setup.ok) throw new Error('前提の applySpec が失敗: ' + JSON.stringify(setup));
  const st = await d.call('state', { detail: true });
  const [p0, p1] = st.panels.map(p => p.id);

  // ---- 足す ----
  const A = await run('add: コマの中の吹き出し', 'add', { panelId: p0, type: 'bubble', text: 'A' });
  const B = await run('add: ページ直置き', 'add', { panelId: p1, type: 'rect', text: 'B', clip: 'page' });
  const F = await run('add: どこでも自由の描き文字', 'add', { type: 'fx', text: 'ドン', clip: 'free' });
  const N = await run('add: コマ指定なしのナレーション', 'add', { type: 'narration', text: 'N' });
  await run('add: 不明な type', 'add', { panelId: p0, type: 'speech', text: 'x' });
  await run('add: 不明な clip', 'add', { panelId: p0, type: 'bubble', text: 'x', clip: 'nope' });
  await run('add: 無いコマ', 'add', { panelId: 'no-such-panel', type: 'bubble', text: 'x' });

  // ---- 変える ----
  await run('set: 本文と見た目', 'set', { balloonId: A.balloonId, text: 'A2', size: 40, vertical: true, bold: true,
    outline: true, lineStyle: 'cloud', font: 'brush', tail: 90, lh: 160, cols: 10 });
  await run('set: 描き文字の様式と回転', 'set', { balloonId: F.balloonId, fxStyle: 'impact', rot: 15 });
  await run('set: 自由配置と大きさ', 'set', { balloonId: A.balloonId, clip: 'free', x: -20, y: 100, w: 300, h: 200 });
  await run('set: 別のコマへ収める', 'set', { balloonId: A.balloonId, clip: 'panel', panelId: p1 });
  await run('set: 最前面へ', 'set', { balloonId: B.balloonId, front: true });
  await run('set: 吹き出しの rot は断る', 'set', { balloonId: B.balloonId, rot: 10 });
  await run('set: 範囲外の行間は断る', 'set', { balloonId: B.balloonId, lh: 99 });
  await run('set: 無い吹き出し', 'set', { balloonId: 'o-none', text: 'x' });

  // ---- 消す ----
  await run('delete: ナレーション', 'del', { balloonId: N.balloonId });
  await run('delete: 無い吹き出し', 'del', { balloonId: 'o-none' });

  // 履歴：1回戻すと直前の delete だけが戻る
  steps.push({ label: 'undo 1回', result: await d.call('undo', {}) });

  // ---- モデル一覧 ----
  await run('models: 画像AIは未設定', 'models', { which: 'image' });
  await d.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', base: MODELS_BASE,
    apiKey: 'TEST-NOT-A-REAL-KEY', model: 'm' });
  await run('models: 既定（text）', 'models', {});
  await run('models: text を明示', 'models', { which: 'text' });

  const spec = (await d.call('state', { format: 'spec' })).spec;
  const balloons = (await d.call('state', { detail: true })).balloons;
  return { steps, spec, balloons };
}
