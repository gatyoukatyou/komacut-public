#!/usr/bin/env node
/**
 * koma-mcp — コマ割りスタジオを MCP サーバーとして公開する
 *
 * KomaAPI の各コマンドを 1:1 で MCP のツールとして登録する。
 * ツールの一覧・引数スキーマ（下の S）・説明（DOCS）はここに手で書いた表で、
 * describe から自動では作らない。コマンドを足す・消す・改名するときは、次の3箇所を揃えること。
 *   1. src/studio.template.html の KomaAPI（const V）… 定義の正本
 *   2. このファイルの S と DOCS               … MCP への登録
 *   3. tools/src/driver.mjs の MUTATING        … 作業ファイルに保存が要るかの判定
 * 揃っているかは tools/test/verbs-sync.mjs が確かめる（期待値は tools/test/lib/verbs.mjs）。
 * docs/ai-native-principles.md を参照。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs';
import { StudioDriver, warnStderr } from './driver.mjs';
import { checkOutPath } from './outpath.mjs';
import { APP_VERSION, PANEL_NAME_MAX, SPEAKER_HINT, INTENT_CHOICES, INTENT_WHO_MAX, INTENT_NOTE_MAX, CAST_POSITIONS, MAX_CAST, FIG_MOTION_MAX, FONTS, LINE_STYLES, FRAME_STYLES, FRAME_STYLE_VALUES, FRAME_STYLE_LABEL, FRAME_STYLE_USE, PAGE_BACKGROUNDS, FIG_POSES, POSE_PACK_LIMITS, POSE_FILE_BYTES, KARADA_POSE_FORMAT, FIG_MARKS, FIG_PROPS, FIG_PARTS, FIG_MODES, FIG3D_MODELS, FIG3D_BONES, POSE_CAMERA_PRESETS, FIG_PROP_HAND, FIG_PROP_ANGLES, FIG_TWO_HANDED, FIG_SWAY, FIG_WEAR, FIG_CLOTHS, SCENARIO_LIMITS, RANGES, rangeText, PAGES, FXSTYLES,
  BALLOON_TYPES, BALLOON_ALIGN_H, BALLOON_ALIGN_V, EXPORT_KINDS, COLORKIT_ASPECTS, MOVING_STRENGTHS, NOMBLE_POSITIONS, STOCK_FMTS, PAINT_TOOLS, PAINT_TIPS, ASSET_SUBJECTS, ASSET_FX, ASSET_KINDS } from '../../src/core.mjs';

// 選択肢と数値の範囲は core の表から作る（#139 の 4。ここに値を書き写さない）
// 整数は .int() を先に付ける（範囲の後に付けると、zod が JSON スキーマの範囲を整数の全範囲で上書きする）
const num = (key, int = false) => (int ? z.number().int() : z.number()).min(RANGES[key].min).max(RANGES[key].max);
const ids = rows => rows.map(r => r[0]);
const SHAPES = Object.keys(PAGES);

/** 演出意図（docs/intent/design.md）。setPanel・applySpec・applyPlan で共通。選択肢は core の INTENT_CHOICES から作る。
 *  選択肢に無い値・人数や文字数の超過は型で弾かず KomaAPI まで届ける（前の値を残す・理由のコードで断る、を KomaAPI に揃える） */
const intentChoiceDoc = f => INTENT_CHOICES[f].map(([v, ja, , term, def]) => `${v}=${ja}${term ? `（${term}）` : ''}：${def}`).join('／');
/** 画像の層の重ね方と、彩色の層の印（setPanel の layers・layer と applySpec で共通） */
const IMAGE_BLEND = {
  blend: z.enum(['normal', 'multiply']).optional().describe('image の重ね方。multiply＝線を残して重ねる（彩色の往復）'),
  colorKit: z.boolean().optional().describe('彩色の往復で戻した層の印（state の値をそのまま返す）')
};
const INTENT_SHAPE = z.object({
  kind: z.string().nullable().optional().describe(`種別。${intentChoiceDoc('kind')}`),
  size: z.string().nullable().optional().describe(`ショットの大きさ。${intentChoiceDoc('size')}`),
  angle: z.string().nullable().optional().describe(`アングル。${intentChoiceDoc('angle')}`),
  who: z.array(z.string()).nullable().optional().describe(`登場人物の名前（${INTENT_WHO_MAX}人まで・1人 ${PANEL_NAME_MAX} 文字まで・改行なし）`),
  note: z.string().nullable().optional().describe(`注記（${INTENT_NOTE_MAX} 文字まで・改行できる。絵を作る AI には渡さない）`)
}).passthrough();

/** 人形（kind:"figure"）の項目。figure 命令と、setPanel・applySpec の層で共通に使う
    （z.object は知らない項目を黙って捨てるので、層の定義にも入れないと仕様の往復で消える） */
const quat = z.array(z.number().finite()).length(4);
const FIGURE_SHAPE = {
  preset: z.enum([...FIG_POSES.map(p => p.id), 'custom']).optional().describe('棚のポーズ。変えると骨・漫符・持ち物・持つ手・椅子がそのポーズの値になる（カメラ・人形・大きさ・位置は保つ）'),
  // 古い書き方の文字列（pose:'walk'）も、ここで型として弾かずに normalizeFigure まで届ける。
  // そうしないと、2Dの書き方の案内（FIGURE_2D）ではなく、MCP の引数の型エラー（-32602）になる
  pose: z.union([z.object({
    bones: z.object(Object.fromEntries(FIG3D_BONES.map(([b]) => [b, quat.nullable().optional()]))).optional().describe('骨の回転 [x,y,z,w]（T ポーズからの相対回転・親の骨の座標）。渡した骨だけ変わり、null で回転なし'),
    root: z.object({ position: z.array(z.number().finite()).length(3).optional() }).optional().describe('腰の位置のずれ（m）'),
    camera: z.object({ preset: z.enum(Object.keys(POSE_CAMERA_PRESETS)).optional(), yaw: z.number().finite().optional(), pitch: z.number().finite().optional(), fov: z.number().finite().optional() }).optional()
      .describe('カメラ。渡した値だけ変わる。yaw は縦軸の回転（度。90＝人形の左側から・180＝背中）'),
    meta: z.object({}).passthrough().optional(),
  }).passthrough(), z.object({ format: z.literal(KARADA_POSE_FORMAT) }).passthrough(), z.string()]).optional().describe("Pose JSON の一部か全部。+Y が上・人形は +Z を向く・人形の左手の側が +X。直した点は warnings で返る。骨か root を渡すと preset は custom。全身を立ちポーズに戻すときは preset:'stand'。古い書き方の文字列（例：'walk'）は FIGURE_2D で断る"),
  model: z.enum(FIG3D_MODELS).optional().describe('人形（既定 watari）。maid＝メイド服・sailor＝セーラー服・nurse＝ナース服・hoodie＝パーカー・suit＝スーツ・tracksuit＝ジャージ'),
  build: z.number().finite().min(0).max(1).optional().describe('体型（0＝標準・1＝肉感的）'),
  facing: z.enum(['right', 'left']).optional().describe('向き。left は腰を通る縦の線で左右反転して描く'),
  mode: z.enum(FIG_MODES.map(m => m[0])).optional().describe('表示（線画・陰影・シルエット・トゥーン・青鉛筆）'),
  face: z.boolean().optional().describe('顔のアタリの十字線（既定 true）'),
  hair: z.boolean().optional().describe('髪を表示（髪を持つ人形だけ。既定 true）'),
  jointLines: z.boolean().optional().describe('関節の区切り線を表示（線画だけ。既定 true）'),
  // 2Dの人形の項目（使えない）。送られたら、エラー FIGURE_2D で3Dの書き方を返す（ここで黙って捨てない）
  ...Object.fromEntries(['body', 'joints', 'turn', 'bodyYaw', 'faceYaw', 'facePitch', 'roll'].map(k => [k, z.unknown().optional().describe('2Dの人形の項目（使えません。エラー FIGURE_2D で3Dの書き方を返します）')])),
  x: z.number().finite().optional(), y: z.number().finite().optional(),
  marks: z.array(z.enum(FIG_MARKS.map(x => x[0]))).optional().describe('漫符'),
  props: z.array(z.enum(FIG_PROPS.map(x => x[0]))).optional().describe('持ち物'),
  propHands: z.object(Object.fromEntries(Object.keys(FIG_PROP_HAND).map(k => [k, z.string().nullable().optional()])))
    .strict().nullable().optional().describe('持つ手 {持ち物: right（右手）|left（左手）|both（両手。sword・gun・book だけ）}。渡した持ち物だけ変わり、null で初めの手に戻す'),
  missing: z.array(z.string()).optional().describe(`外す部位（${FIG_PARTS.map(x => x[0]).join(' / ')}。左右は人形から見た左右）`),
  chair: z.union([z.boolean(), z.literal('solid')]).optional().describe('椅子。true＝点線の目安・solid＝椅子の形（座る高さに合わせて脚の長さが変わる）・false＝描かない'),
  propAngles: z.object(Object.fromEntries(Object.keys(FIG_PROP_ANGLES).map(k => [k, z.object({ v:num('figRoll').optional(), h:num('figRoll').optional(), twist:num('figRoll').optional() }).strict().nullable().optional()])))
    .strict().nullable().optional().describe('持ち物の向き {持ち物: {v（上下）, h（左右）, twist（ひねり）}}（度。持つ手が基準）。渡した持ち物の渡した値だけ変わり、null で既定に戻す'),
};
// コマ撮り（#76 第3段階）の1枚。人形の値のうち、姿勢に関わるものだけ
const FIGURE_KEY_SHAPE = { ...FIGURE_SHAPE, scale: num('figScale').optional(), opacity: num('opacity').optional() };
FIGURE_SHAPE.sway = z.object({
  items: z.array(z.enum(FIG_SWAY.map(x => x[0]))).optional().describe(`付ける物（${FIG_SWAY.map(([k, n]) => `${k}＝${n}`).join('・')}）。スカートは1つだけ。空で消す`),
  power: num('swayPower').optional().describe('風の強さ（0 は風なし）'),
  dir: num('swayDir').optional().describe('風の向き（度。0＝人形の後ろへ・90＝人形の左へ・-90＝右へ・180＝前へ）。走るなら 0'),
  rise: num('swayRise').optional().describe('吹き上げ（度。90＝真上へ）。落ちる場面は 60〜90'),
  shape: num('swayShape').optional().describe('波の形の番号'),
  fit: z.object(Object.fromEntries(Object.keys(FIG_WEAR).map(k => [k, z.object({
    len: num('swayLen').optional().describe('長さ（％。100＝標準）'),
    flare: num('swayFlare').optional().describe('広がり（％。マフラー・はちまき・帯では幅）'),
    cloth: z.enum(FIG_CLOTHS.map(x => x[0])).optional().describe(FIG_CLOTHS.map(([k, n]) => `${k}＝${n}`).join('・')),
  }).strict().nullable().optional()]))).strict().nullable().optional().describe('布の物ごとの調整。渡した値だけ変わり、null で標準に戻す。例：{skirt:{len:130, cloth:"silk"}}'),
}).strict().nullable().optional().describe('なびく物。渡した値だけ変わり、null で消す。コマ撮りでは波も動く');
FIGURE_SHAPE.motion = z.object({
  keys: z.array(z.object(FIGURE_KEY_SHAPE).strict()).max(FIG_MOTION_MAX).describe('記録した姿勢。各1枚は渡した項目だけ今の人形から変わる'),
  smooth: z.boolean().optional().describe('記録の間を補う（既定 true）。false なら1枚ずつ切り替える'),
  step: num('figMotionStep').optional().describe(`1枚の長さ（ミリ秒。既定 ${RANGES.figMotionStep.def}）`),
}).strict().nullable().optional().describe(`コマ撮り。2枚以上で動き、export の gif・webm で書き出せる。${FIG_MOTION_MAX}枚まで。null で消す`);

/* ---- ブラウザは1つだけ立ち上げ、最初のツール呼び出しまで遅延させる ---- */
let driver = null, opening = null;
async function studio() {
  if (driver) return driver;
  // M-36: 失敗を永久に覚えない。open 失敗後は opening を戻し、次の呼び出しで再挑戦する
  if (!opening) opening = (async () => {
    try {
      const d = new StudioDriver();
      await d.open();
      await d.setActor(process.env.KOMA_ACTOR || 'ai:mcp');
      driver = d;
      return d;
    } catch (e) { opening = null; throw e; }
  })();
  return opening;
}

const text = o => ({ content: [{ type: 'text', text: JSON.stringify(o, null, 2) }], isError: o && o.ok === false });

async function run(verb, args, opts) {
  let d, res;
  try {
    d = await studio();
    res = await d.call(verb, args, opts);
  } catch (e) {
    return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message,
      hint: 'npx playwright install chromium を実行するか、KOMA_STUDIO で studio.html の場所を指定してください' } });
  }
  // Issue #67 §1-6: 保存失敗を操作失敗と分ける。操作自体は成功しているので
  // DRIVER_ERROR（playwright install 誘導）で上書きせず、元の結果に添えて返す。
  if (d.dirty) {
    try { await d.saveSession(); }
    catch (e) {
      return text({ ...res, saveError: { code: 'SAVE_FAILED', message: String((e && e.message) || e),
        hint: 'KOMA_SESSION の保存先（ディレクトリ・権限・容量）を確認してください' } });
    }
  }
  return text(res);
}

const server = new McpServer(
  { name: 'koma-studio', version: APP_VERSION },   // アプリの版と同じ（以前は 1.0.0 を直書き）
  { capabilities: { tools: {} } }
);

/* ---- 引数スキーマ。KomaAPI の describe と対応する ---- */
const S = {
  describe: {},
  state: { detail: z.boolean().optional().describe('true で全文を返す。既定は要約'),
           format: z.enum(['spec']).optional().describe('"spec" で applySpec に渡せる仕様を返す'),
           withImages: z.boolean().optional().describe('format:"spec"と併用。trueで画像・素材のdata URLも含める（大きいので注意）') },
  templates: {},
  setPage: {
    shape: z.enum(SHAPES).optional().describe('ページ形式'),
    rtl: z.boolean().optional().describe('true=右から左（日本の漫画）'),
    gutter: num('gutter').optional(), margin: num('margin').optional(),
    stroke: num('stroke').optional(), radius: num('radius').optional(),
    frameStyle: z.enum(FRAME_STYLE_VALUES).optional().describe(`コマ枠の種類の作品の既定（${FRAME_STYLES.join('/')}）。コマごとの指定（setPanel の frameStyle）が無いコマに効く。既定 straight。旧い値 hand/gpen は straight に置き換えて replaced で知らせる`),
    background: z.enum(PAGE_BACKGROUNDS).nullable().optional().describe('このページだけの地＝コマの外の色。black で黒（見出しとクレジットの文字は白）。null で white'),
    style: z.string().optional().describe('画風。作画プロンプト末尾に自動付加される。作品の一部なので保存・仕様に含まれる'),
    title: z.string().nullable().optional().describe('いま開いているページだけの見出し。判型や画風と違い全ページ共通ではない'),
    showTitle: z.boolean().optional().describe('見出しを紙面に出すか。既定 false。出すと上に帯ができ、そのぶんコマが下がる'),
    titleFont: z.enum(FONTS.map(f=>f[0])).nullable().optional().describe('見出しの書体。既定 mincho'),
    titleSize: num('titleSize').nullable().optional().describe(`見出しの大きさ。帯の高さに対する百分率（${rangeText('titleSize')}）。既定${RANGES.titleSize.def}`),
    titleAlign: z.enum(BALLOON_ALIGN_H).nullable().optional().describe('見出しの横の揃え。作者名は left なら左、ほかは右。null で既定 center'),
    author: z.string().nullable().optional().describe('作者名。見出しの次の行に出る。空で出さない（見出しが空でも帯を出す）'),
    authorFont: z.enum(FONTS.map(f=>f[0])).nullable().optional().describe('作者名の書体。既定 sans'),
    authorSize: num('authorSize').nullable().optional().describe(`作者名の大きさ。作者行の高さに対する百分率（見出しとは独立。${rangeText('authorSize')}）。既定${RANGES.authorSize.def}`),
    titleGap: num('titleGap').nullable().optional().describe(`見出しと作者の間。以前の間に対する百分率（${rangeText('titleGap')}。100 で以前と同じ）。null で既定${RANGES.titleGap.def}`),
    titleSpace: num('titleSpace').nullable().optional().describe(`コマとの間。以前の帯の下の空きに対する百分率（${rangeText('titleSpace')}。100 で以前と同じ）。null で既定${RANGES.titleSpace.def}（これから作るページの値）`),
    credit: z.string().nullable().optional().describe('紙面の左下に出す文字（作品ぜんぶ）。null で既定へ'),
    creditSize: num('creditSize').nullable().optional().describe(`クレジットの大きさ。クレジット帯の高さに対する百分率（${rangeText('creditSize')}。作品ぜんぶ）。null で既定${RANGES.creditSize.def}`),
    showCredit: z.boolean().nullable().optional().describe('クレジットを出すか（作品ぜんぶ）。既定 true。外すとそのぶんコマが下へ広がる'),
    styleRef: z.string().nullable().optional().describe('画風の見本にする素材id（作品ぜんぶ）。null・空で解除。参照はGoogleのみ')
  },
  applyTemplate: {
    templateId: z.string().describe('templates で取得した id'),
    keepContent: z.boolean().optional().describe('既定 true。false で中身も消す')
  },
  pages: {
    action: z.enum(['add', 'duplicate', 'delete', 'goto', 'move', 'moveElement', 'moveContent', 'deleteElement', 'liftLayer', 'returnLayer']),
    index: z.number().optional().describe('1始まり'), to: z.number().optional(),
    panelId:z.string().optional().describe('liftLayer/returnLayer 用'), layerId:z.string().optional().describe('移す画像・トーンの層'),
    elementId: z.string().optional().describe('moveElement 用。state detail:true の elements[].id'),
    dir: z.number().optional().describe('moveElement 用。-1=奥へ / 1=手前へ（配列は先頭が奥）'),
    from: z.number().optional().describe('moveContent 用。移す話（ト書き・台詞・絵）の通し位置（1始まり）')
  },
  setPanel: {
    panelId: z.string().optional().describe('state の panels[].id（colorKit のときだけ省ける）'),
    imagePath: z.string().optional().describe('ローカル画像のパス。data URL を会話に載せずに済むのでこちらを推奨'),
    imageDataUrl: z.string().nullable().optional().describe('data:image/... 形式。null で画像層を外す'),
    assetId: z.string().nullable().optional().describe('素材ストックのid。data URL往復なしで画像層を1枚足す。nullで画像層を外す'),
    prompt: z.string().optional(), bg: z.string().optional().describe('トーン名 none/dotM/focus など'),
    bgFront: z.boolean().optional().describe('true で絵の上に重ねる'),
    bgOpacity: z.number().optional(), scale: z.number().optional(), rotate: z.number().optional(),
    offsetX: z.number().optional(), offsetY: z.number().optional(),
    clipImage: z.boolean().optional().describe('false で枠から飛び出す'),
    speed: z.number().optional().describe('動く素材の再生速度'),
    style: z.string().nullable().optional().describe('このコマだけの画風。空文字か null で「作品ぜんぶと同じ」に戻る'),
    frameStyle: z.enum(FRAME_STYLE_VALUES).nullable().optional().describe(`このコマの枠の種類。null で作品の既定（setPage の frameStyle）に従う。${FRAME_STYLES.map(k=>`${k}=${FRAME_STYLE_LABEL[k]}：${FRAME_STYLE_USE[k]}`).join('／')}。旧い値 hand/gpen は straight に置き換えて replaced で知らせる`),
    name: z.string().nullable().optional().describe(`コマの呼び名（例：導入・オチ）。画面の「コマ N」とコマ割りのみの PNG の代わりに出る。${PANEL_NAME_MAX}文字まで・改行なし。空文字か null で消すと「コマ N」に戻る`),
    intent: INTENT_SHAPE.nullable().optional().describe('演出意図（どう見せるか）。渡した項目だけ変わる。項目に null か空で消す。null で全部消す。選択肢に無い値はその項目だけ書かずに前の値を残し、warnings で知らせる'),
    refAssets: z.array(z.string()).nullable().optional().describe('参照する素材のidの配列（assets list で取得）。生成時に「この人たちで」と画像AIに渡す。3件まで。[] や null で外す'),
    refAsset: z.string().nullable().optional().describe('旧形式。1件だけの参照。新しくは refAssets を使う'),
    figureGuide: z.boolean().nullable().optional().describe('コマに見えている人形を、絵を作るときの下絵として画像AIに渡すか。既定 true（Google のみ・参照1枚に数える。送れないときは画像AIを呼ばずに止まる）。false で人形を使わずに作る'),
    cast: z.array(z.object({ prompt: z.string(), pos: z.enum(CAST_POSITIONS).nullable().optional() })).nullable().optional().describe('分離生成の人物（最大'+MAX_CAST+'人）。あると絵を作るとき prompt（背景）と人物ごとが別の画像層になる。[] か null で外すと一枚絵'),
    layers: z.array(z.object({
      ...FIGURE_SHAPE,
      id: z.string().optional(), kind: z.enum(['image','tone','object','figure']).describe('image / tone / object / figure'),
      src: z.string().optional().describe('image の data:image/...'),
      srcRef: z.string().optional().describe('素材ストックのid（src の代わり。data URLを会話に載せない）'),
      tone: z.string().optional().describe('tone のトーン名（none/dotM/focus など）'),
      objectId: z.string().optional().describe('object が参照する吹き出しの id'),
      sx: z.number().optional(), sy: z.number().optional(), scale: z.number().optional(), rot: z.number().optional(),
      opacity: z.number().optional(), visible: z.boolean().optional(), speed: z.number().optional(),
      offset: z.number().optional(), clip: z.boolean().optional().describe('false で枠から飛び出す（レイヤーごと）'),
      ...IMAGE_BLEND
    })).optional().describe('コマの層をまるごと置き換える（宣言的）。索引0が一番下'),
    layerAction: z.enum(['add','update','delete','move']).optional().describe('1層だけ操作する'),
    layerId: z.string().optional().describe('update/delete/move の対象'),
    layer: z.object({ ...FIGURE_SHAPE, kind: z.enum(['image','tone','object','figure']).optional(), src: z.string().optional(),
      srcRef: z.string().optional().describe('素材ストックのid（src の代わり）'),
      tone: z.string().optional(), objectId: z.string().optional(), sx: z.number().optional(), sy: z.number().optional(),
      scale: z.number().optional(), rot: z.number().optional(), opacity: z.number().optional(),
      visible: z.boolean().optional(), speed: z.number().optional(), offset: z.number().optional(),
      clip: z.boolean().optional(), ...IMAGE_BLEND }).optional().describe('add/update の中身'),
    to: z.number().optional().describe('move の移動先索引（0が一番下）'),
    colorKit: z.object({
      guide: z.union([z.record(z.string(), z.any()), z.string()]).describe('export colorkit の返り値の guide（guide.json の中身）。imagePath と一緒なら guide.json のパスでもよい'),
      imagePath: z.string().optional().describe('塗った絵のローカルのパス（推奨。data URL を会話に載せずに済む）'),
      imageDataUrl: z.string().optional().describe('塗った絵の data:image/...'),
      assetId: z.string().optional().describe('塗った絵を入れた素材ストックのid（推奨。assets add で入れる）'),
      blend: z.enum(['normal', 'multiply']).optional().describe('normal＝そのまま重ねる（既定）／multiply＝線を残して重ねる'),
      fit: z.enum(['contain', 'cover']).optional().describe('縦横比が違うとき。contain＝全体を収める（既定）／cover＝枠いっぱいに切り抜く')
    }).optional().describe('塗った絵を戻す（彩色の往復）。panelId とだけ一緒に渡せる。panelId を省くと guide のコマ全部。前に戻した層は入れ替える。縦横比が違えば warnings の ASPECT_MISMATCH')
  },
  reshapePanel: {
    locked:z.boolean().optional().describe('action:lock 用。固定状態を設定する'),
    panelId: z.string().optional().describe('edit/delete/move/scale/rotate用。state の panels[].id'),
    points: z.array(z.array(z.number())).optional().describe('[[x,y],…] 0〜1の正規化座標。edit は頂点の数を変えない。add は省略で空きを自動検出'),
    link: z.boolean().optional().describe('edit用。既定 true。隣のコマも一緒に動かす'),
    action: z.enum(['add', 'delete', 'move', 'scale', 'rotate', 'lock']).optional().describe('省略時は頂点編集。add=空きにコマを足す、delete=コマを消す（吹き出しはページ直置きへ移す）、move/scale/rotate=コマ全体の移動・拡縮・回転'),
    shape: z.enum(['rect']).optional().describe('add用。空きを長方形で取る'),
    minArea: z.number().optional().describe('add用。空きとみなす最小面積（紙面に対する割合。既定0.02）'),
    dx: z.number().optional().describe('move用。正規化座標の横オフセット（ページ座標で計算し直す）'),
    dy: z.number().optional().describe('move用。正規化座標の縦オフセット'),
    factor: z.number().optional().describe('scale用。1.0基準の倍率。重心中心・縦横比固定'),
    angle: z.number().optional().describe('rotate用。度。画面の時計回りが正。重心中心'),
  },
  balloon: {
    action: z.enum(['add', 'set', 'delete']).describe('必須。add=足す／set=変える（渡した項目だけ）／delete=消す'),
    balloonId: z.string().optional().describe('set/delete用。state の balloons[].id'),
    panelId: z.string().optional().describe('add：そのコマの中に置く（省略でページ中央）／set：収めるコマを変える'),
    type: z.enum(BALLOON_TYPES).optional().describe('add用・必須'),
    text: z.string().optional().describe('add/set用'),
    speaker: z.string().nullable().optional().describe(`add/set用。${SPEAKER_HINT}`),
    clip: z.enum(['panel', 'page', 'free']).optional().describe("add/set用。コマの中／ページの中／どこでも自由。'free' はページの外にも出せるが、書き出すと外の部分は消える"),
    size: z.number().finite().positive().optional().describe('set用'),
    vertical: z.boolean().optional().describe('set用'), bold: z.boolean().optional().describe('set用'), outline: z.boolean().optional().describe('set用。白フチ'),
    alignH: z.enum(BALLOON_ALIGN_H).optional().describe('set用。横の揃え（left/center/right。既定 center。描き文字は対象外）'),
    alignV: z.enum(BALLOON_ALIGN_V).optional().describe('set用。縦の揃え（top/middle/bottom。既定 middle。縦書きでは各列の上寄せ・下寄せ）'),
    lineStyle: z.enum(LINE_STYLES).optional().describe('set用。吹き出しの線種。bubble/rect/think/flash/narration のみ（text/fx は対象外）'),
    font: z.enum(FONTS.map(f=>f[0])).optional().describe('set用'),
    fxStyle: z.enum(Object.keys(FXSTYLES)).optional().describe('set用'),
    lh: num('balloonLh').optional().describe(`set用。行間（${rangeText('balloonLh')}。既定${RANGES.balloonLh.def}）`),
    cols: num('balloonCols', true).optional().describe(`set用。1行の文字数（${rangeText('balloonCols')}。既定${RANGES.balloonCols.def}）`),
    rot: num('fxRot').optional().describe(`set用。描き文字の回転（${rangeText('fxRot')}。fxのみ）`),
    front: z.boolean().optional().describe('set用。true で最前面へ'),
    x: z.number().finite().optional(), y: z.number().finite().optional(), w: z.number().finite().positive().optional(), h: z.number().finite().positive().optional(),
    tail: num('balloonTail').finite().optional().describe(`set用。しっぽの角度（${rangeText('balloonTail')}）`)
  },
  figure: {
    action: z.enum(['add', 'set', 'delete', 'packs', 'poses', 'poseFile']).describe('必須。add=置く／set=変える（渡した項目だけ）／delete=消す／packs=ポーズパックの一覧・読む・外す（op）／poses=ほかの道具のポーズの一覧からさがす（library・query）／poseFile=いまのポーズを Karada Pose で開ける JSON で返す'),
    query: z.string().max(200).optional().describe('poses用。名前と言葉でさがす（日本語か英語。空白で区切るとすべて含むもの）。例: "スマッシュ"・"sitting chair"'),
    library: z.enum(['karada', 'booca']).optional().describe('poses用。karada（既定）＝Karada Pose の1,824ポーズ（CC0・1人）／booca＝Booca All Sports の動きから選んだ233ポーズ（CC BY 4.0・people:2 は2人が組んだポーズ。投げる・組み合う・打つなど）'),
    category: z.enum(['basic', 'gesture', 'scene', 'action', 'sports', 'dance', 'yoga', 'stretch', 'strength', 'pair-throw', 'pair-grapple', 'pair-strike', 'pair-sports', 'martial', 'ball', 'athletics']).optional().describe('poses用。分類で絞る。karada は basic〜strength、booca は pair-*・martial・ball・athletics・dance'),
    limit: z.number().int().min(1).max(100).optional().describe('poses用。返す件数。既定20'),
    karadaPose: z.string().optional().describe('add・set用。poses が返した id。全身に当たる（preset は custom）。add は見本の向きのカメラで置き、set はカメラを保つ'),
    boocaPose: z.string().optional().describe('add・set用。poses（library:"booca"）が返した id。people:2 は2体を組で置く（add は2体を足す。set は layerId の人形を1人目にし、組の相手がいなければ足す）。相手の id は partnerLayerId'),
    pairWith: z.string().nullable().optional().describe('set用。同じコマのもう1体の layerId。組にすると、抱き合う・つかむなど、からんだ腕や体の前後を奥行きで正しく描く。位置・大きさ・カメラは2体そろって変わり、2体の間の位置は pose.root で変える。null で外す'),
    karadaView: z.boolean().optional().describe('karadaPose・boocaPose用。見本の向きにするか。既定は add が true・set が false'),
    op: z.enum(['list', 'add', 'remove']).optional().describe('packs用。既定 list'),
    posePath: z.string().optional().describe(`add・set用。ポーズのファイル（1ファイルに1ポーズ）のパス。Karada Pose（https://hanageruge.github.io/karada-pose/）の「ポーズを保存（JSON）」か、Komacut の Pose JSON。全身に当たり、カメラは保つ。${POSE_FILE_BYTES / 1024}KiB まで`),
    packPath: z.string().optional().describe(`packs add用。ポーズパックの JSON ファイルのパス（推奨。中身を会話に載せずに済む。${POSE_PACK_LIMITS.bytes / 1024}KiB まで）`),
    pack: z.union([z.record(z.string(), z.any()), z.string()]).optional().describe(`packs add用。ポーズパック {format:"komacut-pose-pack", version:1, title, author?, source?, license, credit?, poses:[{id, name, names?, tags?, pose}]}（packPath の代わり）。上限 ${POSE_PACK_LIMITS.packs} パック・合計 ${POSE_PACK_LIMITS.poses} ポーズ`),
    packId: z.string().optional().describe('packs remove用。packs が返す packId'),
    licenseChecked: z.boolean().optional().describe('packs add用。license の無いパックは断る。出典を利用者に確かめてから true で読む'),
    packPose: z.object({ packId: z.string(), poseId: z.string() }).optional().describe('add・set用。ポーズパックのポーズを当てる（preset は custom・カメラは保つ）。表示の義務があるパックならクレジットの文の案を credit で返す'),
    panelId: z.string().optional().describe('add：置くコマ（必須）／set・delete：省略可'),
    layerId: z.string().optional().describe('set/delete用。add が返す layerId'),
    ...FIGURE_SHAPE,
    scale: num('figScale').optional().describe('%。100 で立ち姿の身長がコマの外接矩形の高さの80%'),
    opacity: num('opacity').optional(), visible: z.boolean().optional(),
    clip: z.boolean().optional().describe('false でコマからはみ出して描く'),
    mirrorPose: z.boolean().optional().describe('true でポーズ全体を左右反転（層の facing とは別）。set 用'),
    // 長さ・知らない項目は、型で弾かず KomaAPI まで届ける（FIGURE_2D と同じく BAD_FIGURE で案内する）
    ik: z.object({ hips:z.array(z.number().finite()).nullable().optional(),
      leftHand:z.array(z.number().finite()).nullable().optional(), rightHand:z.array(z.number().finite()).nullable().optional(),
      leftFoot:z.array(z.number().finite()).nullable().optional(), rightFoot:z.array(z.number().finite()).nullable().optional(),
      leftElbow:z.array(z.number().finite()).nullable().optional(), rightElbow:z.array(z.number().finite()).nullable().optional(),
      leftKnee:z.array(z.number().finite()).nullable().optional(), rightKnee:z.array(z.number().finite()).nullable().optional(),
      leftElbowPole:z.array(z.number().finite()).nullable().optional(), rightElbowPole:z.array(z.number().finite()).nullable().optional(),
      leftKneePole:z.array(z.number().finite()).nullable().optional(), rightKneePole:z.array(z.number().finite()).nullable().optional(),
      lookAt:z.array(z.number().finite()).nullable().optional() }).passthrough().optional()
      .describe('位置を指定してポーズを付ける（人形の足元の中心が原点の世界の m。手は手首、足は足首、hips は腰の関節、肘・膝は位置、Pole は末端を固定したまま向ける方向、lookAt は顔の中心が見る先）。届かない所は届く一番遠い所まで。肘・膝の逆曲がりは直す'),
  },
  applySpec: {
    scenario: z.object({
      story: z.string().max(SCENARIO_LIMITS.story).optional(),
      pages: z.array(z.object({
        pageId: z.string().nullable().optional().describe('結ぶページの id（この仕様の pages[].id）。未作成の行は null'),
        summary: z.string().max(SCENARIO_LIMITS.summary).optional(),
        panels: z.number().int().min(1).max(SCENARIO_LIMITS.panels),
        template: z.string().optional(),
        madeFrom: z.string().optional(), madeContent: z.string().optional()
      })).max(SCENARIO_LIMITS.rows).optional(),
      scope: z.object({}).passthrough().nullable().optional().describe('描く範囲の見出し。state {format:"spec"} の値をそのまま渡す'),
      synopsis: z.object({ text: z.string(), from: z.string() }).optional().describe('AI が作ったあらすじの控え。state {format:"spec"} の値をそのまま渡す')
    }).optional().describe('シナリオ（1話の文章とページ割り表）。無ければシナリオなしに戻る。state {format:"spec"} が返した形をそのまま渡せる'),
    posePacks: z.array(z.record(z.string(), z.any())).optional().describe('ポーズパックの一覧。無ければ外す。state {format:"spec"} が返した形をそのまま渡せる'),
    page: z.object({
      shape: z.enum(SHAPES).optional(),
      frameStyle:z.enum(FRAME_STYLE_VALUES).optional().describe('コマ枠の種類の作品の既定。無ければ straight。旧い値 hand/gpen は straight に置き換える'),
      rtl: z.boolean().optional(), gutter: num('gutter').optional(),
      margin: num('margin').optional(), stroke: num('stroke').optional(), radius: num('radius').optional(),
      style: z.string().optional().describe('画風。作画プロンプト末尾に自動付加される。無ければ空に戻る'),
      styleRef: z.string().nullable().optional().describe('画風の見本にする素材id。省略・null は空へ戻る'),
      credit: z.string().nullable().optional().describe('紙面の左下に出す文字（作品ぜんぶ）。省略・null は既定へ戻る'),
      showCredit: z.boolean().nullable().optional().describe('クレジットを出すか。省略・null は true へ戻る'),
      creditSize: num('creditSize').nullable().optional().describe(`クレジットの大きさ（${rangeText('creditSize')}）。省略・null は ${RANGES.creditSize.def} へ戻る`)
    }).optional(),
    assets: z.array(z.object({
      id: z.string().optional().describe('要約形（src無し）のとき現ストックから復元する'),
      src: z.string().optional().describe('data:image/... 完全形'),
      prompt: z.string().optional()
    })).optional().describe('無ければ空に戻す'),
    pages: z.array(z.object({
      id:z.string().optional(), readingOrder:z.array(z.string()).optional(),
      elements:z.array(z.object({t:z.enum(['panel','object','layer']),id:z.string()})).optional(),
      pageLayers:z.array(z.object({id:z.string(),kind:z.enum(['image','tone']),src:z.string().optional(),fp:z.string().optional(),tone:z.string().optional(),sx:z.number().optional(),sy:z.number().optional(),scale:z.number().optional(),rot:z.number().optional(),opacity:z.number().optional(),visible:z.boolean().optional(),speed:z.number().optional(),offset:z.number().optional(),clip:z.boolean().optional(),liftPoly:z.array(z.array(z.number())).optional(),liftFrom:z.string().optional()})).optional(),
      template: z.string().optional(),
      title: z.string().optional().describe('そのページの見出し。無ければ空に戻る'),
      showTitle: z.boolean().optional().describe('見出しを紙面に出すか。無ければ false に戻る'),
      background: z.enum(PAGE_BACKGROUNDS).optional().describe('そのページの地＝コマの外の色。無ければ white に戻る'),
      titleFont: z.enum(FONTS.map(f=>f[0])).optional().describe('見出しの書体。無ければ mincho に戻る'),
      titleSize: num('titleSize').optional().describe(`見出しの大きさ（${rangeText('titleSize')}）。無ければ ${RANGES.titleSize.def} に戻る`),
      titleAlign: z.enum(BALLOON_ALIGN_H).optional().describe('見出しの横の揃え。無ければ center に戻る'),
      author: z.string().optional().describe('作者名。無ければ空に戻る'),
      authorFont: z.enum(FONTS.map(f=>f[0])).optional().describe('作者名の書体。無ければ sans に戻る'),
      authorSize: num('authorSize').optional().describe(`作者名の大きさ（${rangeText('authorSize')}）。無ければ ${RANGES.authorSize.def} に戻る`),
      titleGap: num('titleGap').optional().describe(`見出しと作者の間（${rangeText('titleGap')}。以前の間に対する百分率）。無ければ ${RANGES.titleGap.def} に戻る`),
      titleSpace: num('titleSpace').optional().describe(`コマとの間（${rangeText('titleSpace')}。以前の帯の下の空きに対する百分率。100 で以前と同じ）。無ければ ${RANGES.titleSpace.def} に戻る`),
      panels: z.array(z.object({
        id:z.string().optional(), lock:z.boolean().optional(),
        prompt: z.string().optional(), bg: z.string().optional(),
        frameStyle: z.enum(FRAME_STYLE_VALUES).optional().describe('そのコマの枠の種類。無ければ作品の既定に従う'),
        poly: z.array(z.array(z.number())).optional().describe('0〜1の正規化座標の頂点。[x,y] を3つ以上。テンプレートのままなら省略可。付けるとコマ数を仕様に合わせる'),
        bleed: z.boolean().optional().describe('断ち切りコマかどうか。poly と一緒に使う'),
        bgFront: z.boolean().optional(), bgOpacity: z.number().optional(),
        scale: z.number().optional(), clipImage: z.boolean().optional(),
        style: z.string().optional().describe('このコマだけの画風。無ければ作品ぜんぶの画風に戻る'),
        name: z.string().optional().describe(`コマの呼び名（${PANEL_NAME_MAX}文字まで）。無ければ「コマ N」に戻る`),
        intent: INTENT_SHAPE.nullable().optional().describe('演出意図。無ければ消す（宣言的）。選択肢に無い値は、同じ id の今のコマの値を残す'),
        refAssets: z.array(z.string()).optional().describe('参照する素材のidの配列。3件まで。無ければ参照なしに戻る'),
        refAsset: z.string().nullable().optional().describe('旧形式。1件だけの参照'),
        figureGuide: z.boolean().optional().describe('false で、人形を画像AIの下絵にしない。無ければ下絵にする'),
        cast: z.array(z.object({ prompt: z.string(), pos: z.enum(CAST_POSITIONS).nullable().optional() })).optional().describe('分離生成の人物。無ければ一枚絵に戻る'),
        image: z.string().optional().describe('data:image/... 大きいので通常は setPanel の imagePath を使う'),
        layers: z.array(z.object({
          ...FIGURE_SHAPE,
          id: z.string().optional(), kind: z.enum(['image','tone','object','figure']),
          src: z.string().optional(), tone: z.string().optional(), objectId: z.string().optional(),
          sx: z.number().optional(), sy: z.number().optional(), scale: z.number().optional(), rot: z.number().optional(),
          opacity: z.number().optional(), visible: z.boolean().optional(), speed: z.number().optional(),
          offset: z.number().optional(), clip: z.boolean().optional(), ...IMAGE_BLEND
        })).optional().describe('コマの層（索引0が一番下）。image の src 省略時は同じページ・コマ・層IDの現画像を使う。参照不明や破損画像は BAD_IMAGE で全体を拒否'),
        balloons: z.array(z.object({
          id: z.string().optional().describe('object 層が参照する安定 id（省略時は自動）'),
          type: z.enum(BALLOON_TYPES),
          text: z.string(), font: z.string().optional(), size: z.number().optional(),
          vertical: z.boolean().optional(), outline: z.boolean().optional(),
          alignH: z.enum(BALLOON_ALIGN_H).optional(), alignV: z.enum(BALLOON_ALIGN_V).optional(),
          lineStyle:z.enum(LINE_STYLES).optional(), x:z.number().optional(),y:z.number().optional(),w:z.number().positive().optional(),h:z.number().positive().optional(),tail:z.number().optional(),bold:z.boolean().optional(),color:z.string().optional(),autoFit:z.boolean().optional(),
          lh: num('balloonLh').optional().describe(`行間（${rangeText('balloonLh')}。既定${RANGES.balloonLh.def}）`),
          cols: num('balloonCols', true).optional().describe(`1行の文字数（${rangeText('balloonCols')}。既定${RANGES.balloonCols.def}）`),
          rot: num('fxRot').optional().describe('描き文字の回転（fxのみ）'),
          fxStyle: z.string().optional(), clip: z.enum(['panel','page','free']).optional()
        })).optional()
      })).optional(),
      looseBalloons: z.array(z.object({
        id: z.string().optional(),
        type: z.enum(BALLOON_TYPES),
        text: z.string(), font: z.string().optional(), size: z.number().optional(),
        vertical: z.boolean().optional(), outline: z.boolean().optional(),
        alignH: z.enum(BALLOON_ALIGN_H).optional(), alignV: z.enum(BALLOON_ALIGN_V).optional(),
          lineStyle:z.enum(LINE_STYLES).optional(), x:z.number().optional(),y:z.number().optional(),w:z.number().positive().optional(),h:z.number().positive().optional(),tail:z.number().optional(),bold:z.boolean().optional(),color:z.string().optional(),autoFit:z.boolean().optional(),
        lh: num('balloonLh').optional(),
        cols: num('balloonCols', true).optional(),
        rot: num('fxRot').optional().describe('描き文字の回転（fxのみ）'),
        fxStyle: z.string().optional(), clip: z.enum(['page','free']).optional()
      })).optional().describe('どのコマにも属さない吹き出し。無ければ空に戻す')
    })).describe('作品全体。既存の内容は捨てて、この仕様どおりに作り直される')
  },
  applyPlan: {
    action: z.enum(['apply', 'plan', 'scenario', 'layout', 'outline', 'build', 'buildStop']).optional().describe('既定 apply。plan は構成AIに構成だけ作らせる（適用しない。row を渡すとシナリオのその行のページの案）。scenario はストーリー・ページ割り表・描く範囲を書く。layout は表からページを作る（どちらも AI を使わない。読むのは state、目次と行ごとの状態は state {detail:true}）。outline はストーリーの描く範囲から表の案を返す（表は変えない。入れるのは scenario の pages）。build はまとめて組み立てる（開始だけ受けて返す。進み具合は state の scenario.build）。buildStop で止める'),
    row: z.number().int().optional().describe('plan用。シナリオの行番号（1始まり）。渡すとテーマの代わりに、その行のページの案（apply にそのまま渡せる形）を作る'),
    force: z.boolean().optional().describe('build用。true で「手で書いた」ページも作り直す（既定 false）'),
    story: z.string().optional().describe(`scenario用。ストーリーの文書（${SCENARIO_LIMITS.story} 文字まで）。行頭の #・##・### が見出し。story・pages・scope は渡したものだけ変わる`),
    scope: z.number().int().nullable().optional().describe('scenario用。この作品で描く範囲にする見出しを、目次の番号（state {detail:true} の scenario.toc の n）で選ぶ。null で文書全体'),
    move: z.object({ row: z.number().int().describe('動かす行（1始まり）'), by: z.number().int().describe('-1 で上へ、1 で下へ') }).optional().describe('scenario用。行を1つ上か下へ動かす。両方の行にページがあれば、その2ページの位置も入れ替える。story・pages・scope と一緒には渡せない'),
    pages: z.array(z.object({
      summary: z.string().optional().describe(`そのページの要約（${SCENARIO_LIMITS.summary} 文字まで）`),
      panels: z.number().int().describe(`コマ数（1〜${SCENARIO_LIMITS.panels}）`),
      pageId: z.string().nullable().optional().describe('結ぶページの id。省くと未作成の行'),
      template: z.string().optional().describe('コマ割りの id。省くとコマ数に合う既定のもの')
    }).passthrough()).optional().describe('scenario用。ページ割り表を入れ替える'),
    rows: z.array(z.number().int()).optional().describe('layout・build用。1始まりの行番号。layout は省くと全部の行（中身が空のページを行へ結んでコマ割りを当て、足りないページは行の並びに合う位置に足す。中身のあるページは変えない）。build は省くと「ト書き・台詞はまだ」と「表を直した」の行、渡すと「組み立て済み」も作り直す'),
    template: z.string().optional().describe('テンプレート id（apply用）'),
    theme: z.string().optional().describe('plan用。構成AIへのテーマ（例: 締切前日の夜）'),
    keepTemplate: z.boolean().optional().describe('plan用。今のコマ割りに合わせるか（省略時は設定に従う）'),
    panels: z.array(z.object({
      prompt: z.string().optional().describe('そのコマの作画プロンプト（英語推奨）。characters を付けるときは背景だけを書く'),
      characters: z.array(z.object({ prompt: z.string(), pos: z.enum(CAST_POSITIONS).nullable().optional() })).optional().describe('人物ごとの作画プロンプトと位置。絵は背景と人物が別の層で作られる'),
      single: z.boolean().optional().describe('true で一枚絵（characters は無視）。ユーザーが一枚絵と明示したときだけ使う'),
      intent: INTENT_SHAPE.nullable().optional().describe('演出意図（setPanel の intent と同じ形）。渡した項目だけ変わる'),
      lines: z.array(z.object({
        kind: z.enum(BALLOON_TYPES),
        text: z.string(),
        speaker: z.string().nullable().optional().describe(`話し手（台詞の text には名前を書かない）。${SPEAKER_HINT}`)
      })).optional()
    })).optional().describe('コマ数はテンプレートと一致させる（apply用）')
  },
  export: {
    what: z.enum(EXPORT_KINDS),
    panelId: z.string().optional().describe('colorkit用。省くとページ1枚'),
    scale: z.union([z.literal(1), z.literal(2)]).optional().describe('colorkit用。1＝等倍（既定）・2＝2倍'),
    aspect: z.enum(COLORKIT_ASPECTS).nullable().optional().describe('colorkit用。絵のまわりを白で埋めてこの縦横比にそろえる（画像AIの決まった比に合わせる）。null＝そのまま'),
    motion: z.union([z.string(), z.record(z.string(), z.any())]).optional()
      .describe('mp4用。記録ファイル（.komarec.json）の中身（画面の「操作の録画」で作る）。省略すると画面で今持っている記録を使う。H.264 に変換できない環境では VIDEO_UNAVAILABLE'),
    moving: z.union([z.boolean(), z.enum(Object.keys(MOVING_STRENGTHS))]).optional()
      .describe('gif/webm用。動くコマ（枠が曲がって、まっすぐに戻る。人形なども動いたまま）を記録する。weak / normal / strong、true は normal。今のページ'),
    outPath: z.string().optional().describe('指定するとファイルに保存し、パスを返す（大きなデータを会話に載せない）。拡張子は形式に合うものだけ（png/plan/mask/notes は .png、notesmd は .md、pdf/notespdf は .pdf、zip/frames/colorkit は .zip、html は .html、gif/webm/mp4/svg はその拡張子、planjson/motion は .json。合わないと BAD_OUT_EXT）'),
    overwrite: z.boolean().optional().describe('outPath 用。true のときだけ、既にあるファイルを上書きする（無いと OUT_EXISTS）'),
    inline: z.boolean().optional().describe('true で data URL も返す。大きいので通常は outPath を使う'),
    pages: z.union([z.object({ from: z.number(), to: z.number() }), z.array(z.number()), z.string()])
      .optional().describe('png/pdf/zip/html/notes/notesmd/notespdf用の範囲。1始まり。{from:2,to:3} / [1,3] / "all" / "cur" / "1-3,5" のいずれか。png・notesは1ページのみ（複数はpdfかzip）で既定は今のページ、ほかの既定は全部。他のwhatにpagesを付けるとBAD_PAGESで拒否。html は読む人が枠を動かせる1つの HTML（動くコマ）'),
    nomble: z.union([
      z.boolean(),
      z.object({
        on: z.boolean().optional().describe('ノンブルを描くか（既定 true）'),
        pos: z.enum(NOMBLE_POSITIONS).optional().describe('位置: br(右下) / bl(左下) / bc(中央下)。既定 br')
      })
    ]).optional().describe('pdf専用のノンブル設定（ページ番号。{on,pos} または真偽値。省略時はUIPREFの設定。位置は br=右下 / bl=左下 / bc=中央下。他のwhatに付けるとBAD_PAGESで拒否）')
  },
  undo: { redo: z.boolean().optional().describe('true で「進める」（Redo）。省略時は「戻す」（Undo）。何も無ければ NOTHING_TO_UNDO / NOTHING_TO_REDO') },
  project: { action: z.enum(['save', 'load', 'clear', 'saveBrowser', 'loadBrowser', 'status', 'clearBrowser', 'ui', 'conflict']), names: z.boolean().optional().describe('ui用。ネーム列（コマごとのト書き・台詞）を紙面の左に開く／閉じる。省略で現在値を取得'), scenario: z.boolean().optional().describe('ui用。シナリオ画面（ストーリーとページ割り表）を開く／閉じる。スマホの画面では開けない'), layout: z.enum(['auto','phone','pc']).optional().describe('ui用。画面の組み方。auto＝幅760px以下で指の端末ならスマホの画面（#194）'), mode: z.enum(['hand','ai']).optional().describe('ui用。互換のための旧名（制作モードは廃止）。ai＝names:true、hand＝names:false'), paletteId: z.string().optional().describe('ui用。パレットのID。指定すると配置を取得'), dock: z.boolean().optional().describe('ui用。true で paletteId のパレットだけ元の列へ戻す'), pagesAutoHide: z.boolean().optional().describe('ui用。ページ帯を操作後4秒で自動収納'), pagesVisible: z.boolean().optional().describe('ui用。ページ帯の一時的な表示。false は自動収納が有効なときだけ'), paletteAutoFold: z.boolean().optional().describe('ui用。右の列のパレットを、選んだものに合わせて自動で開け閉めする（既定 true。false で開きっぱなしにできる）'), data: z.string().optional().describe('load用。save が返したJSON文字列'),
    take: z.enum(['local', 'remote']).optional().describe('conflict用。local=自分の内容を残す、remote=相手を取り込む'),
    outPath: z.string().optional().describe('save用。指定するとJSONをファイルに保存し、パスだけ返す（画像入り本文を会話に載せない）。拡張子は .json だけ'),
    overwrite: z.boolean().optional().describe('outPath 用。true のときだけ、既にあるファイルを上書きする（無いと OUT_EXISTS）'),
    imagePath: z.string().optional().describe('load用。作業JSONファイルのパス（data の代わり。会話に載せない）') },
  aiStatus: {
    action: z.enum(['get', 'set', 'models', 'signin', 'signout']).optional().describe('既定 get。set でAI設定を変える（GUIの⚙ダイアログと同じ保存先。キーの中身は返さない）。models は使えるモデル名の一覧をAPIキーで取得する。signin・signout は構成AIに使う ChatGPT のプランへのサインイン・サインアウト（koma serve で開いたときだけ。signin は人がブラウザで開く URL を返す）'),
    which: z.enum(['text', 'image']).optional().describe('set で provider/model/apiKey/base の対象。models では既定 text。text=構成AI、image=画像AI'),
    provider: z.string().optional().describe('提供元id（text: anthropic/openai/chatgpt/google/xai/openrouter/deepseek/qwen/glm/zen/compatible、image: openai/xai/google/compatible/空）。chatgpt は ChatGPT のプラン（キーではなく signin で使う。koma serve のみ）'),
    addAccount: z.boolean().optional().describe('signin 用。true で、いまのアカウントとは別の ChatGPT アカウントを足す'),
    model: z.string().optional().describe('モデル名。空で既定へ'),
    apiKey: z.string().optional().describe('APIキー。空で消去。返り値には含めない（maskのみ）'),
    base: z.string().optional().describe('OpenAI互換のベースURL。空で既定へ'),
    copyFrom: z.literal('text').optional().describe('which:image と併用。構成AIの提供元・キー・接続先をコピー。画像用モデルは別'),
    noText: z.boolean().optional().describe('画像に文字を入れない'),
    avoidIP: z.boolean().optional().describe('既存IPを避ける'),
    keepTpl: z.boolean().optional().describe('コマ割りを維持'),
    imageSize: z.string().optional().describe('生成画像の大きさ（例: 1024x1024）'),
    stockDim: z.number().optional().describe('ストック長辺上限（1024/1536/2048）'),
    stockFmt: z.enum(ids(STOCK_FMTS)).optional().describe('ストック形式'),
    cutout: z.boolean().optional().describe('単色背景を抜く'),
    cutStrong: z.boolean().optional().describe('縁の背景色を強めに落とす'),
    saveKey: z.boolean().optional().describe('beta.25 との互換のために残す。HTML を直接開いた版（file://）は API キーと接続先を保存しない（開いている間だけ）ので、true は BAD_STATE、false は何もしない。ほかの開き方では BAD_STATE（#234・#255）')
  },
  assets: {
    action: z.enum(['list', 'add', 'generate', 'delete', 'export', 'cutout', 'clear', 'refs', 'paint', 'erase', 'batchStart', 'batchStop', 'zip'])
      .describe('既定 list。generate は画像AIで素材を作る（コマには入れない。subject/fx/style/kind で内容を決める）。cutout は単色背景を抜いて透過PNGにする。refs は指定コマで生成時に実際に送る参照の内訳と理由を返す（AIは呼ばない）。paint は手描きop列を確定して透過PNG素材にする。erase は画像層の複写へ消しゴムを当てる（層srcを置換。ストック原本は不変。layerId と expect.baseFp が必須。panelId でコマの層・省略でページの層（pageLayers）。点はページ座標）。batchStart は現在ページの画像なしコマへ順次生成を開始だけして返す（進捗は state の batch で読む）。batchStop は停止する。zip はストック全体の退避（GUIのZIPボタンと同じ）'),
    id: z.string().optional().describe('delete/export/cutout用。listで確認'),
    cutout: z.boolean().optional().describe('generate用。既定true。単色背景で描かせてその色を抜く'),
    strength: z.enum(['strong']).optional().describe("generate/cutout用。縁に残った背景色を強めに落とす。細い線や背景色に近い服の縁が鈍ることがある"),
    maxDim: z.number().optional().describe('add/generate用。ストックに入れるときの長辺の上限（1024/1536/2048）。大きいほど枚数が入らなくなる'),
    format: z.enum(ids(STOCK_FMTS)).optional().describe('add/generate用。既定 auto（PNGとJPEGを両方作って小さいほうを採る）。png は常に可逆'),
    panelId: z.string().optional().describe('add/refs/erase用。addはコマの絵を登録、refsは送る参照の内訳を返す、eraseは消す層のあるコマ（state の panels[].id。現在開いているページが対象）。eraseでの省略はページの層（pageLayers）が対象'),
    layerId: z.string().optional().describe('erase用。消す画像層のid（state の該当コマの layers[].id か pageLayers[].id。kind:image で fp を持つ層）'),
    redraw: z.boolean().optional().describe('refs用。描き直しの元画像を2番目の参照として数える'),
    src: z.string().optional().describe('add用。data:image/... 大きいので通常はpanelIdを使う'),
    prompt: z.string().optional().describe('add用の説明、または generate用の作画プロンプト（英語推奨）'),
    requestId: z.string().optional().describe('paint/erase用。1操作ごとに一意なid。再送は同じid・同じ内容'),
    expect: z.object({ doc: z.string().optional(), baseFp: z.string().optional() }).passthrough().optional()
      .describe('paint/erase用。想定する文書・対象の版。paintの追描とeraseのbaseFpは必須（state の doc と layers[].fp）。現在の状態と違えば拒否される'),
    image: z.object({ assetId: z.string().optional(), w: z.number().optional(), h: z.number().optional() }).passthrough().optional()
      .describe('paint用。新規は{w,h}、既存素材への追描は{assetId}（追描も別素材になる）'),
    ops: z.array(z.object({
      tool: z.enum(PAINT_TOOLS),
      points: z.array(z.array(z.number())).optional(),
      at: z.array(z.number()).optional(),
      color: z.string().optional(),
      widthPx: z.number().optional(),
      tip: z.enum(PAINT_TIPS).optional(),
      opacity: z.number().optional(),
      tolerance: z.number().optional(),
      pressure: z.number().optional(),
    }).passthrough()).optional().describe('paint/erase用。paintはpen/spray/fill/eraseのop列（tipはround/flat/fude/crayon/gpen、opacityは0-100・pen/sprayのみ）。eraseは{tool:"erase", points(ページ座標), widthPx(既定16), tip(round/flat)}のみ。pressureは未対応のため付けると拒否される'),
    subject: z.enum(ids(ASSET_SUBJECTS)).optional()
      .describe('generate用。何を描かせるか。構図の指定が変わる（sceneは人物なし。背景そのものなので cutout は切ること）'),
    fx: z.enum(ids(ASSET_FX)).optional()
      .describe('generate用。トーン・効果（glowは背景色を縁に乗せるため cutout と両立しない）'),
    style: z.string().optional().describe('generate用。画風のひな型id（shonen/shojo/…）。省略すると作品ぜんぶの画風に従う'),
    kind: z.enum(ids(ASSET_KINDS)).optional()
      .describe('generate用。既定 still。anim はコマ数ぶん画像AIを呼んでGIFにまとめる（参照が要るのでGoogleのみ）'),
    frames: z.number().optional().describe('generate用。anim のコマ数（2/3/4）。呼ぶ回数と同じ'),
    fps: z.number().optional().describe('generate用。anim の速さ（2/4/8 コマ/秒）'),
    motion: z.string().optional().describe('generate用。anim でどこを動かすか（英語推奨。例: blinking, hair swaying）'),
    inline: z.boolean().optional().describe('export/zip用。trueでdataURLも返す（大きいので注意）'),
    retry: z.boolean().optional().describe('batchStart用。trueで前回の失敗コマだけ再試行'),
    outPath: z.string().optional().describe('zip用。指定するとファイルに保存し、パスだけ返す。拡張子は .zip だけ'),
    overwrite: z.boolean().optional().describe('outPath 用。true のときだけ、既にあるファイルを上書きする（無いと OUT_EXISTS）')
  },
  log: { limit: z.number().optional() }
};

/* ---- KomaAPI の全コマンドを 1:1 で公開（上限20の目安。数は test/lib/verbs.mjs が正本） ---- */
const DOCS = {
  describe: '使えるコマンドと引数の一覧を返す（自己記述）',
  state: 'いまの内容を返す。既定は要約、detail:true で全文、format:"spec" で applySpec に渡せる仕様',
  templates: 'いまのページ形式で使えるテンプレート一覧',
  setPage: 'ページ形式・読む向き・体裁・コマ枠の種類の既定と、いま開いているページの見出し・地の色を変える（渡した項目だけ）',
  applyTemplate: 'テンプレートを当てる。コマ番号は読み順で振り直される',
  pages: 'ページの追加・複製・削除・移動・切り替え',
  setPanel: 'コマの中身をまとめて設定（画像・プロンプト・トーン・拡大・参照素材・枠の種類・演出意図など）。colorKit で彩色の往復の塗った絵を戻す',
  reshapePanel: 'コマの形を変える。action:add で空きにコマを足し、action:delete でコマを消す（吹き出しはページ直置きへ移す）',
  balloon: '吹き出し・ナレーション・描き文字を足す（add）／変える（set。渡した項目だけ）／消す（delete）。action は必須',
  figure: '人形（3Dデッサン人形）を置く（add）／変える（set。渡した項目だけ）／消す（delete）。ポーズは Pose JSON（骨ごとの回転）で持つ。x・y は腰の位置（コマの外接矩形の中心からのずれ・px）。add で x・y を省くと床をコマの下端近くに置く。hair（髪。髪を持つ人形だけ）と jointLines（関節の区切り線。線画だけ）は既定 true。いまの値は state detail:true の layers（kind:"figure"）。2Dの人形の項目（joints・bodyYaw・body など）はエラー FIGURE_2D になる。ポーズパック（名前・出典・ライセンス付きの Pose JSON の一覧。作品と一緒に保存）は action:"packs"（op:list/add/remove。ファイルは packPath）で扱い、packPose で人形に当てる。action は必須',
  applySpec: '1枚の仕様から作品全体を組み直す。画像本文のない仕様は現作品の安定IDで画像を再利用する。BAD_IMAGE は画像不明、TARGET_CHANGED は処理中の編集競合。失敗時は作品と履歴を変えない',
  applyPlan: '1ページ分の構成をまとめて流し込む。action:plan で構成AIに構成だけ作らせる（適用しない）。action:scenario でストーリー・ページ割り表・描く範囲を書き、action:layout で表からページを作る。シナリオの AI：action:outline で表の案、plan に row でその行のページの案、action:build でまとめて組み立てる（buildStop で止める）',
  export: '書き出す。outPath を指定するとファイルに保存する（拡張子は形式に合うものだけ。既にあるファイルは overwrite:true のときだけ上書き）',
  undo: 'ひとつ前の状態へ戻す／進める。redo:true で進める',
  project: '作業の保存・読み込み・全消去・同期競合の解決（conflict＋take）。ui はネーム列の開け閉め（names）・画面の組み方（layout：auto/phone/pc）、個別パレットの復帰、ページ帯の自動収納と表示を取得・変更する（作品には影響しない）。saveBrowser/loadBrowser はブラウザ保存と再開（koma serve のとき。HTML を直接開いた版＝既定のヘッドレスでは作品をブラウザに保存せず saveBrowser は BAD_STATE、loadBrowser・clearBrowser は前の版が残した作品に使う）、save/load は作業ファイル用のJSON（outPath/imagePath でファイル経由にすると本文を会話に載せない）。status は保存のしかた mode と、file のとき未保存 unsaved・保存先 file を返す。load/loadBrowser は、壊れた吹き出しの層の参照を直して開き、直した数を repairedLayers で返す',
  aiStatus: 'AI設定の状態を見る・変える（action:set＋which＋provider/model/apiKey/base。キーは返さない）。action:models で使えるモデル名の一覧をAPIキーで取得する。action:signin・signout で構成AIに使う ChatGPT のプランにサインイン・サインアウトする（koma serve のみ。トークンは koma serve が持ち、返さない）',
  assets: '素材ストックの操作。listは要約のみ（data URLなし）。取出しはexport',
  log: '操作の記録（誰が・いつ・何を）'
};

for (const [verb, shape] of Object.entries(S)) {
  // Issue #67 §1-3: CLI の --dry-run 相当を MCP にも用意する。新動詞は足さず既存に dryRun を足す。
  const shapeWithDry = { ...shape,
    dryRun: z.boolean().optional().describe('true で検証のみ（状態を変えない）。破壊的操作の確認用') };
  server.registerTool(verb, { description: DOCS[verb], inputSchema: shapeWithDry }, async (args = {}) => {
    const { dryRun, ...noDry } = args;
    const opts = dryRun ? { dryRun: true } : undefined;
    // 画像とファイル書き出しはドライバ側で処理する（大きなデータを会話に載せないため）
    // 塗った絵のファイルを戻す（彩色の往復）。読むのはドライバ側
    if (verb === 'setPanel' && noDry.colorKit && noDry.colorKit.imagePath !== undefined) {
      const { imagePath, guide, blend, fit } = noDry.colorKit;
      if (opts && opts.dryRun) return run(verb, { ...noDry, colorKit: { guide, blend, fit } }, opts);
      let d, res;
      try { d = await studio(); res = await d.colorKitFile(imagePath, guide, { panelId: noDry.panelId, blend, fit }); }
      catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
      if (d.dirty) {
        try { await d.saveSession(); }
        catch (e) { return text({ ...res, saveError: { code: 'SAVE_FAILED', message: String((e && e.message) || e), hint: 'KOMA_SESSION の保存先（ディレクトリ・権限・容量）を確認してください' } }); }
      }
      return text(res);
    }
    if (verb === 'setPanel' && noDry.imagePath) {
      const { imagePath, panelId, ...rest } = noDry;
      if (opts && opts.dryRun) return run(verb, { panelId, ...rest }, opts);
      let d, res;
      try {
        d = await studio();
        res = await d.setPanelImageFile(panelId, imagePath, rest);
      } catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
      if (d.dirty) {
        try { await d.saveSession(); }
        catch (e) {
          return text({ ...res, saveError: { code: 'SAVE_FAILED', message: String((e && e.message) || e),
            hint: 'KOMA_SESSION の保存先（ディレクトリ・権限・容量）を確認してください' } });
        }
      }
      return text(res);
    }
    if (verb === 'export' && noDry.outPath) {
      // Round 3-A: dryRun でも outPath の保存先は検証する（無い場所に wouldRun しない）
      if (opts && opts.dryRun) {
        // 書き出し先の検査（M-17：拡張子・既にあるファイル・リンク・保存先）は dryRun でも行う
        const bad = checkOutPath(noDry.outPath, noDry.what, { overwrite: noDry.overwrite === true });
        if (bad) return text(bad);
        return run(verb, {
          what: noDry.what,
          ...(noDry.pages !== undefined ? { pages: noDry.pages } : {}),
          ...(noDry.nomble !== undefined ? { nomble: noDry.nomble } : {}),
          ...(noDry.moving !== undefined ? { moving: noDry.moving } : {}),
          ...(noDry.motion !== undefined ? { motion: noDry.motion } : {}),
          ...Object.fromEntries(['panelId', 'scale', 'aspect'].filter(k => noDry[k] !== undefined).map(k => [k, noDry[k]]))
        }, opts);
      }
      try {
        const d = await studio();
        return text(await d.exportTo(noDry.what, noDry.outPath, { pages: noDry.pages, nomble: noDry.nomble, moving: noDry.moving, motion: noDry.motion,
          panelId: noDry.panelId, scale: noDry.scale, aspect: noDry.aspect, overwrite: noDry.overwrite === true }));
      } catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
    }
    // assets zip のファイル経由（本文を会話に載せない）
    if (verb === 'assets' && noDry.action === 'zip' && noDry.outPath !== undefined) {
      const { outPath, overwrite, ...zipArgs } = noDry;
      if (opts && opts.dryRun) {
        const bad = checkOutPath(outPath, 'assetsZip', { overwrite: overwrite === true });   // M-17
        if (bad) return text(bad);
        return run(verb, zipArgs, opts);
      }
      try {
        const d = await studio();
        return text(await d.saveAssetsZip(outPath, { overwrite: overwrite === true }));
      } catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
    }
    // project のファイル経由（本文を会話に載せない）。outPath=saveの保存先、imagePath=loadの読込元
    if (verb === 'project' && (noDry.outPath !== undefined || noDry.imagePath !== undefined)) {
      const { outPath, imagePath, overwrite, ...rest } = noDry;
      if (opts && opts.dryRun) {
        if (rest.action === 'save' && outPath) {
          const bad = checkOutPath(outPath, 'project', { overwrite: overwrite === true });   // M-17
          if (bad) return text(bad);
        }
        return run(verb, rest, opts);
      }
      if (rest.action === 'save' && outPath && imagePath === undefined) {
        try {
          const d = await studio();
          const res = await d.saveProjectTo(outPath, { overwrite: overwrite === true });
          if (d.dirty) { try { await d.saveSession(); } catch (e) { warnStderr('書き出し後の作業の保存', e); } }
          return text(res);
        } catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
      }
      if (rest.action === 'load' && imagePath && outPath === undefined) {
        let d, res;
        try {
          d = await studio();
          res = await d.loadProjectFrom(imagePath);
        } catch (e) { return text({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: '' } }); }
        if (d.dirty) {
          try { await d.saveSession(); }
          catch (e) {
            return text({ ...res, saveError: { code: 'SAVE_FAILED', message: String((e && e.message) || e),
              hint: 'KOMA_SESSION の保存先（ディレクトリ・権限・容量）を確認してください' } });
          }
        }
        return text(res);
      }
      return text({ ok: false, error: { code: 'BAD_ARG',
        message: 'outPath は save用、imagePath は load用です',
        hint: 'save には outPath、load には imagePath（data の代わり）を付けてください' } });
    }
    // overwrite は outPath の書き出しにだけ使う（アプリの操作層には渡さない）
    const { overwrite: _overwrite, ...forApp } = noDry;
    return run(verb, forApp, opts);
  });
}

process.on('SIGINT',  async () => { if (driver) await driver.close(); process.exit(0); });
process.on('SIGTERM', async () => { if (driver) await driver.close(); process.exit(0); });
// Issue #67 §1-6: stdin が閉じたら終了する。SIGINT/SIGTERM だけでは、クライアントが
// 去った後にサーバーと headless Chromium が常駐し続ける。
process.stdin.on('close', async () => { try { if (driver) await driver.close(); } catch (e) { warnStderr('終了時の後始末', e); } process.exit(0); });

await server.connect(new StdioServerTransport());
