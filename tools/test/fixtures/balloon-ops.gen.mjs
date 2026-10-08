/**
 * fixtures/balloon-ops.expected.json を作る（統合前の版の結果を保存する）。
 *
 * 統合前の studio.html（addBalloon / setBalloon / deleteBalloon / aiModels がある版。
 * 例：0.1.0-dev.51 = コミット edc59ed）を KOMA_STUDIO で指定して実行する：
 *
 *   git worktree add /tmp/koma-old edc59ed && (cd /tmp/koma-old && node tools/build.mjs)
 *   KOMA_STUDIO=/tmp/koma-old/studio.html node tools/test/fixtures/balloon-ops.gen.mjs
 *
 * 試験（test/balloon-merge.mjs）は、同じ手順を統合後の名前で流してこれと比べる。
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { StudioDriver } from '../../src/driver.mjs';
import { runScenario, OLD } from '../lib/balloon-scenario.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
if (!process.env.KOMA_STUDIO) {
  console.error('KOMA_STUDIO に統合前の studio.html を指定してください');
  process.exit(2);
}
delete process.env.KOMA_SERVER;
const d = await new StudioDriver({ session: false, actor: 'test:balloon-gen' }).open();
try {
  const verbs = await d.page.evaluate(() => KomaAPI.verbs);
  if (!verbs.includes('addBalloon')) throw new Error('統合前の版ではありません（addBalloon がない）');
  const out = await runScenario(d, OLD);
  const file = path.join(HERE, 'balloon-ops.expected.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  console.log('wrote', file, out.steps.length, 'steps');
} finally { await d.close({ save: false }); }
