/**
 * KomaCore — コマ割りスタジオの中核。
 *
 * このファイルは DOM にも Canvas にも触れない純粋なロジックだけを持つ。
 * ブラウザ（studio.html にインライン展開される）と Node（tools/）の両方から使う。
 *
 * 正本はこのファイル。studio.html の該当箇所は tools/build.mjs が生成する。
 * 直接 studio.html を編集しないこと。
 *
 * 座標系：
 *   テンプレートのポリゴンは 0〜1 の正規化座標。
 *   page = { W, H, margin } を渡すとページのピクセル座標に変換される。
 */

// アプリの版番号。画面ヘッダー・describe・作品の appVersion（1.2.0 から。保存した版）の正本。更新手順は docs/versioning.md
export const APP_VERSION = '1.10.0';
/** 版の番号を比べる（a が新しい 1・同じ 0・古い -1・読めない null）。-beta などの付いた版は、付かない同じ番号より古い */
export function compareAppVersion(a, b){
  const p = s => { const m = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(typeof s === 'string' ? s.trim() : ''); return m && [+m[1], +m[2], +m[3], m[4] ? 0 : 1]; };
  const x = p(a), y = p(b);
  if (!x || !y) return null;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

/* =========================================================================
   数値の範囲と既定値の正本（#139 の 4）。画面のスライダー（min・max・初めの値）、API の検査、
   MCP の引数スキーマと説明文が、ここを読む。値を変えるときはここだけを直す。
   ui … スライダーに出すときの倍率（画像の速さ 0.25〜3 倍は、スライダーでは 25〜300%）
   ========================================================================= */
export const RANGES = {
  // 画像の層
  imageScale:  { min:20,   max:2000, def:100 },          // 拡大 %（ホイール・スライダー・ピンチで共通）
  imageRot:    { min:-45,  max:45,   def:0 },
  imageSpeed:  { min:0.25, max:3,    def:1, ui:100 },    // 動く素材の速さ（倍）
  imageOffset: { min:0,    max:100,  def:0 },            // 動く素材の始まりの位置（%）
  opacity:     { min:0,    max:100,  def:100 },          // 層の不透明度 %
  // 吹き出し・描き文字
  balloonSize: { min:10,   max:400,  def:34 },
  balloonLh:   { min:100,  max:220,  def:145 },          // 行間 %
  balloonCols: { min:4,    max:24,   def:9 },            // 1行の文字数（整数）
  balloonW:    { min:40,   max:900,  def:240 },
  balloonH:    { min:40,   max:900,  def:180 },
  balloonTail: { min:0,    max:360,  def:215 },          // しっぽの角度
  fxSize:      { min:20,   max:800,  def:90 },
  fxRot:       { min:-45,  max:45,   def:-6 },           // 描き文字の回転（既定は画風の角度。-6 は「衝撃」）
  // ページ・作品
  gutter:      { min:0,    max:60,   def:18 },           // コマの間のミゾ
  tierGap:     { min:0,    max:120,  def:36 },           // 段間（横向きの辺のミゾ）。無ければコマ間と同じ
  margin:      { min:0,    max:120,  def:40 },
  stroke:      { min:0,    max:20,   def:7 },            // 枠線の太さ
  radius:      { min:0,    max:40,   def:0 },            // 角の丸み
  titleSize:   { min:30,   max:100,  def:60 },           // 見出しの大きさ（帯の高さに対する %）
  authorSize:  { min:30,   max:100,  def:55 },           // 作者名の大きさ（作者行の高さに対する %）
  // 見出しと作者の間・コマとの間（#164）。どちらも以前の見た目に対する %（100 で以前と同じ）。
  // コマとの間の既定（35）は、これから作るページのもの。作りかけの作品は読み込むときに 100（LEGACY_TITLE_SPACE）を入れる
  titleGap:    { min:50,   max:200,  def:100 },
  titleSpace:  { min:0,    max:200,  def:35 },
  creditSize:  { min:30,   max:100,  def:62 },           // クレジットの大きさ（クレジット帯の高さに対する %。以前は 62 で固定）
  // 人形
  figScale:    { min:10,   max:400,  def:100 },
  figBuild:    { min:0,    max:1,    def:0 },     // 3D人形の体型（0＝標準〜1＝肉感的）
  figTwist:    { min:-90,  max:90,   def:0 },     // かんたんモード：体のひねり（度）
  figBend:     { min:-30,  max:90,   def:0 },     // かんたんモード：前かがみ／反る（度）
  figLean:     { min:-45,  max:45,   def:0 },     // かんたんモード：横に傾く（度）
  swayDir:     { min:-180, max:180,  def:0 },            // なびき：風の向き（度。0＝人形の後ろへ・90＝人形の左へ）
  swayRise:    { min:-90,  max:90,   def:0 },            // なびき：吹き上げ（度。90＝真上へ・負で吹き下ろし）
  swayPower:   { min:0,    max:100,  def:55 },           // なびき：風の強さ（0＝風なし）
  swayShape:   { min:0,    max:99,   def:0 },            // なびき：波の形の番号
  swayLen:     { min:40,   max:200,  def:100 },          // 布の長さ（％。100＝その物の標準）
  swayFlare:   { min:0,    max:250,  def:100 },          // 布の広がり（％。帯の形の物では幅）
  figRoll:     { min:-180, max:180,  def:0 },            // 持ち物の向き（度）
  figYaw:      { min:0,    max:360,  def:0 },            // 縦軸の回転のスライダー（カメラの向き。0＝正面・180＝背中）
  figMotionStep:{ min:100, max:2000, def:500 },          // コマ撮りの1枚の長さ（ミリ秒。#76 第3段階）
  // 手描き
  paintWidth:  { min:1,    max:128,  def:8 },            // API の太さの上限。画面のペンは paintWidthUi
  paintWidthUi:{ min:1,    max:64,   def:8 },            // 画面のペンのスライダー（細かく動かせるよう 64 まで）
  eraseWidth:  { min:1,    max:128,  def:16 },
  paintOpacity:{ min:0,    max:100,  def:100 },
  // 画面の表示だけ（作品には入らない）
  viewRot:       { min:-180, max:180, def:0 },
  pagestripSize: { min:48,   max:96,  def:74 },
};
/** RANGES の範囲に丸める。省略（null・undefined・空文字）や数値でないものは既定値（既定値が無ければ最小値）。
    数字の文字列は数として読む（画面の入力欄の値をそのまま渡せるように） */
export function clampRange(key, v){
  const r = RANGES[key];
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  if (!Number.isFinite(n)) return r.def != null ? r.def : r.min;
  return Math.max(r.min, Math.min(r.max, n));
}
/** RANGES の範囲に収まる有限の数か（整数を求めるなら int:true） */
export function inRange(key, v, int=false){
  const r = RANGES[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= r.min && v <= r.max && (!int || Number.isInteger(v));
}
/** 説明文に使う「100〜220」の形 */
export const rangeText = key => `${RANGES[key].min}〜${RANGES[key].max}`;

/* 吹き出しの種類。枠のある種類だけが線種（lineStyle）を持つ */
export const BALLOON_TYPES = ['bubble','rect','think','flash','narration','text','fx'];
/* 書き出しの種類（export の what）。画面の API と MCP の引数が読む */
export const EXPORT_KINDS = ['png','plan','planjson','zip','gif','svg','mask','frames','webm','pdf','html','mp4','motion','notes','notesmd','notespdf','colorkit'];
/* 彩色の往復（docs/workflow/design.md §3 ①）。札（guide.json）の形と、塗った絵を戻す位置の計算 */
export const COLORKIT_FORMAT = 'komacut-colorkit';
export const COLORKIT_ASPECTS = ['1:1','3:2','2:3','4:3','3:4','16:9','9:16'];
/** 絵（w×h）のまわりを白で埋めて縦横比 aspect にそろえた大きさと、絵の入る範囲 content */
export function colorKitFrame(w, h, aspect){
  const [a, b] = aspect ? aspect.split(':').map(Number) : [w, h], wide = w*b >= h*a;
  const W = wide ? w : Math.round(h*a/b), H = wide ? Math.round(w*b/a) : h;
  return { w:W, h:H, content:{ x:Math.floor((W-w)/2), y:Math.floor((H-h)/2), w, h } };
}
/* 人形の下絵（画像AIに、ポーズと構図の見本として渡す絵）の縦横比。Google の imageConfig.aspectRatio のうち、公式 SDK の説明に載っている値だけを使う
   （4:5・4:1 などは、モデルや資料によって載っていない） */
export const FIGURE_GUIDE_ASPECTS = ['1:1','2:3','3:2','3:4','4:3','9:16','16:9','21:9'];
/** コマ（w×h）にいちばん近い縦横比 */
export function figureGuideAspect(w, h){
  const off = a => { const [x, y] = a.split(':').map(Number); return Math.abs(Math.log(w/h/(x/y))); };
  return FIGURE_GUIDE_ASPECTS.reduce((m, a) => off(a) < off(m) ? a : m);
}
const ckBox = r => !!r && typeof r === 'object' && ['x','y','w','h'].every(k => Number.isFinite(r[k])) && r.w > 0 && r.h > 0;
/** 札の形の問題。良ければ null */
export function colorKitGuideProblem(g){
  const bad = message => ({ code:'BAD_COLOR_KIT', message, hint:'彩色用に書き出した ZIP の guide.json をそのまま渡してください' });
  if (!g || typeof g !== 'object' || g.format !== COLORKIT_FORMAT) return bad('guide.json ではありません');
  if (g.version !== 1) return bad('この版の guide.json は読めません');
  if (typeof g.pageId !== 'string' || !ckBox(g.box) || !ckBox(g.content) || !ckBox({ x:0, y:0, ...g.image }) || !ckBox({ x:0, y:0, ...g.size })
    || !Array.isArray(g.panels) || !g.panels.length || g.panels.some(p => !p || typeof p.id !== 'string' || !ckBox(p.box)))
    return bad('guide.json の項目が足りません');
  return null;
}
/** 塗った絵（iw×ih）の中で、札のコマの外接矩形 box（ページの座標）に当たる範囲。fit：contain＝全体を収める・cover＝枠いっぱいに切り抜く */
export function colorKitSource(g, box, iw, ih, fit){
  const W = g.image.w, H = g.image.h, c = (fit === 'cover' ? Math.max : Math.min)(W/iw, H/ih), s = g.content.w/g.box.w;
  return { x:(g.content.x + (box.x - g.box.x)*s - (W - iw*c)/2)/c, y:(g.content.y + (box.y - g.box.y)*s - (H - ih*c)/2)/c, w:box.w*s/c, h:box.h*s/c };
}
/** 縦横比が書き出したものと 1% より違うか */
export const colorKitAspectOff = (g, iw, ih) => Math.abs(iw/ih/(g.image.w/g.image.h) - 1) > 0.01;
export const FRAMED_BALLOON_TYPES = ['bubble','rect','think','flash','narration'];
/* 新しい吹き出しの既定値（手で足す・API・applySpec で共通）。大きさと位置は置く場所で決まる */
export const BALLOON_DEFAULTS = { lh:RANGES.balloonLh.def, cols:RANGES.balloonCols.def, tail:RANGES.balloonTail.def,
  vertical:false, bold:false, edge:false, color:'#111111', lineStyle:'straight', font:'sans', autoFit:true };
/* AI の構成で入れる吹き出しの1行の文字数。構成AIには「1行12文字以内で改行」と頼んでいるので、
   それより狭い既定（9）で折り返すと、AIが入れた改行とさらに折れて行が乱れる */
export const PLAN_BALLOON_COLS = 12;
/* 吹き出しを足すときの文字の大きさ（#159・#164 の 3。要望「もう少し文字を小さくしたい」「AI が入れる台詞の吹き出しと文字が大きすぎる」）。
   以前は、手で足すと最大 44（吹き出しの幅の 1/7）、AI の構成・spec で入れると最大 38（コマの幅の 1/11）で、
   1行12文字の台詞ではコマの半分以上を吹き出しが占めていた。AI のほうはコマの高さにも合わせる */
/* 吹き出しの文字の揃え（#164 の 4。要望「左揃え中央揃え、右揃え、上付き、下つきなどバランス調整したい」）。
   横（alignH）と縦（alignV）を、紙面の向きのまま選ぶ。既定は中央・中央（以前と同じ）で、既定のときは値を持たない。
   横書き：横＝各行の揃え、縦＝文字のまとまりの位置。縦書き：縦＝各列の揃え（上＝天付き・下＝地付き）、横＝列のまとまりの位置。
   枠が文字より大きいとき、行（列）の長さが違うときに効く。描き文字（fx）は対象外 */
export const BALLOON_ALIGN_H = ['left','center','right'];
export const BALLOON_ALIGN_V = ['top','middle','bottom'];
// 見出しの揃え（D-2）。center は値なし
export const titleAlignOf = v => v === 'left' || v === 'right' ? v : undefined;
export const TITLE_ALIGN_MSG = `titleAlign は ${BALLOON_ALIGN_H.join(' / ')} のどれかです`, TITLE_ALIGN_HINT = '見出しの横の揃え。null で既定 center';
export const BALLOON_SIZE_ADD_MAX = 32;
export const BALLOON_SIZE_PLAN_MAX = 26;
export function addBalloonSize(w){ return Math.max(RANGES.balloonSize.min, Math.round(Math.min(BALLOON_SIZE_ADD_MAX, w / 9))); }
export function planBalloonSize(bw, bh){ return Math.max(RANGES.balloonSize.min, Math.round(Math.min(BALLOON_SIZE_PLAN_MAX, bw / 16, bh / 7))); }


// Partial API updates: validate before applying any text, clip or geometry.
// Positions may be negative (free placement); extents/font size must be positive.
// lh/cols/rot/tail follow the GUI sliders (RANGES の balloonLh・balloonCols・fxRot・balloonTail).
export function validateBalloonNumbers(patch){
  for (const key of ['x','y','w','h','size','tail']){
    const v=patch[key];
    if(v===undefined) continue;
    const positive=['w','h','size'].includes(key);
    if(typeof v!=='number' || !Number.isFinite(v) || (positive && v<=0) || (key==='tail' && !inRange('balloonTail', v))){
      const range=positive?'0より大きい有限の数値':key==='tail'?`${rangeText('balloonTail')}の有限の数値`:'有限の数値';
      return {ok:false,code:'BAD_BALLOON_NUMBER',message:`${key} は ${range}で指定してください`,
        hint:`${key} を数値で指定し直すか、変更しない場合は項目を省略してください`};
    }
  }
  if (patch.lh!==undefined && !inRange('balloonLh', patch.lh))
    return {ok:false,code:'BAD_BALLOON_NUMBER',message:`lh は ${rangeText('balloonLh')}の数値で指定してください`,
      hint:`行間です（GUIと同じ。既定${RANGES.balloonLh.def}）。変更しない場合は項目を省略してください`};
  if (patch.cols!==undefined && !inRange('balloonCols', patch.cols, true))
    return {ok:false,code:'BAD_BALLOON_NUMBER',message:`cols は ${rangeText('balloonCols')}の整数で指定してください`,
      hint:`1行の文字数です（GUIと同じ。既定${RANGES.balloonCols.def}）。変更しない場合は項目を省略してください`};
  if (patch.rot!==undefined && !inRange('fxRot', patch.rot))
    return {ok:false,code:'BAD_BALLOON_NUMBER',message:`rot は ${rangeText('fxRot')}の数値で指定してください`,
      hint:'描き文字の回転です（GUIと同じ。既定は画風の角度）。変更しない場合は項目を省略してください'};
  return {ok:true};
}

// Page geometry: finite and within the GUI slider ranges (RANGES.gutter/tierGap/margin/stroke/radius). tierGap は null（消す）も通す
// NaN/Infinity/negative/huge values would corrupt layout math, so reject before writing (#139 の 5).
export function validatePageNumbers(patch){
  for (const key of ['gutter','tierGap','margin','stroke','radius']){
    const v=patch[key];
    if(v===undefined || key==='tierGap' && v===null) continue;
    if(!inRange(key, v))
      return {ok:false,code:'BAD_PAGE_NUMBER',message:`${key} は ${rangeText(key)}の数値で指定してください`,
        hint:`画面のスライダーと同じ範囲です（既定 ${RANGES[key].def}）。変更しない場合は項目を省略してください`};
  }
  return {ok:true};
}

export const PAGES = {
  v:    { label:'縦 9:16',    W:1080, H:1920 },
  v45:  { label:'縦 4:5',     W:1080, H:1350 },
  sq:   { label:'正方形 1:1', W:1080, H:1080 },
  wide: { label:'見開き横',   W:2160, H:1530 },
  blog: { label:'ブログ 3:4', W:1200, H:1600 }
};

export const R = (x,y,w,h) => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];

export const BAND = (yL0,yR0,yL1,yR1) => [[0,yL0],[1,yR0],[1,yR1],[0,yL1]];

export const rows = (...hs) => { let y=0; return hs.map(h=>{ const r=R(0,y,1,h); y+=h; return r; }); };

export const cols = (...ws) => { let x=0; return ws.map(w=>{ const r=R(x,0,w,1); x+=w; return r; }); };

export const TEMPLATES = [
  // ===== 縦長 =====
  { id:'v4', name:'縦4コマ 均等', shapes:['v','blog'], panels: rows(.25,.25,.25,.25) },
  { id:'v4ochi', name:'大オチ型', shapes:['v','blog'], panels: rows(.19,.19,.19,.43) },
  { id:'v4hook', name:'掴み型', shapes:['v','blog'], panels: rows(.40,.20,.20,.20) },
  { id:'v4don', name:'どんでん返し', shapes:['v','blog'], panels: rows(.20,.20,.40,.20) },
  { id:'v3', name:'縦3コマ', shapes:['v','blog','v45'], panels: rows(.3334,.3333,.3333) },
  { id:'v3big', name:'巨大オチ3コマ', shapes:['v','blog','v45'], panels: rows(.22,.22,.56) },
  { id:'g22', name:'田の字 2×2', shapes:['v','sq','v45','blog'],
    panels:[R(0,0,.5,.5),R(.5,0,.5,.5),R(0,.5,.5,.5),R(.5,.5,.5,.5)] },
  { id:'tb', name:'上下2分割', shapes:['v','sq','v45','blog'], panels: rows(.5,.5) },
  { id:'lr', name:'左右2分割', shapes:['v','sq','v45','wide','blog'], panels: cols(.5,.5) },

  { id:'diag2', name:'斜め2分割', shapes:['v','sq','v45','blog'],
    panels:[ BAND(0,0,.36,.64), BAND(.36,.64,1,1) ] },
  { id:'zig3', name:'稲妻ジグザグ3', shapes:['v','blog'],
    panels:[ BAND(0,0,.30,.42), BAND(.30,.42,.72,.60), BAND(.72,.60,1,1) ] },
  { id:'wedge3', name:'くさび形3', shapes:['v','blog'],
    panels:[ BAND(0,0,.34,.15), BAND(.34,.15,.58,.88), BAND(.58,.88,1,1) ] },
  { id:'v4diag', name:'斜めミックス4', shapes:['v','blog'],
    panels:[ BAND(0,0,.25,.29), BAND(.25,.29,.53,.49), BAND(.53,.49,.76,.80), BAND(.76,.80,1,1) ] },

  // 縦ぶち抜きは右に置く。右→左で読むので、全身の立ち絵が最初に目に入る
  { id:'standee', name:'縦ぶち抜き＋3', shapes:['v','blog','v45'],
    panels:[ R(.58,0,.42,1), R(0,0,.58,.3334), R(0,.3334,.58,.3333), R(0,.6667,.58,.3333) ] },
  { id:'v5', name:'2-1-2型 5コマ', shapes:['v','blog'],
    panels:[ R(0,0,.5,.30), R(.5,0,.5,.30), R(0,.30,1,.26), R(0,.56,.5,.44), R(.5,.56,.5,.44) ] },
  { id:'v6', name:'6コマ 2×3', shapes:['v','blog'],
    panels:[ R(0,0,.5,.3334),R(.5,0,.5,.3334), R(0,.3334,.5,.3333),R(.5,.3334,.5,.3333),
             R(0,.6667,.5,.3333),R(.5,.6667,.5,.3333) ] },
  { id:'hero3', name:'大ゴマ＋2', shapes:['v','sq','v45','blog'],
    panels:[ R(0,0,1,.55), R(0,.55,.5,.45), R(.5,.55,.5,.45) ] },

  { id:'bleed3', name:'断ち切り大ゴマ', shapes:['v','blog'], gutter:14,
    panels:[ {p:R(-.06,-.06,1.12,.62), bleed:true}, R(0,.58,.5,.42), R(.5,.58,.5,.42) ] },
  { id:'webtoon', name:'Webtoonスリット', shapes:['v','blog'], gutter:52,
    panels: rows(.24,.24,.24,.28) },

  // ===== 正方形 =====
  { id:'sq3', name:'正方 上大＋2', shapes:['sq'],
    panels:[ R(0,0,1,.52), R(0,.52,.5,.48), R(.5,.52,.5,.48) ] },
  { id:'sqdiag', name:'正方 斜め対決', shapes:['sq'],
    panels:[ BAND(0,0,.30,.70), BAND(.30,.70,1,1) ] },

  // ===== 見開き =====
  // ===== 縦長：追加バリエーション =====
  { id:'v4un', name:'変則4コマ', shapes:['v','blog'], panels: rows(.31,.16,.16,.37) },
  { id:'v5122', name:'1-2-2型 5コマ', shapes:['v','blog'],
    panels:[ R(0,0,1,.28), R(0,.28,.5,.30),R(.5,.28,.5,.30), R(0,.58,.5,.42),R(.5,.58,.5,.42) ] },
  { id:'v5221', name:'2-2-1型 5コマ', shapes:['v','blog'],
    panels:[ R(0,0,.5,.28),R(.5,0,.5,.28), R(0,.28,.5,.28),R(.5,.28,.5,.28), R(0,.56,1,.44) ] },
  { id:'v7', name:'7コマ 密', shapes:['v','blog'],
    panels:[ R(0,0,.5,.22),R(.5,0,.5,.22), R(0,.22,1,.20),
             R(0,.42,.5,.22),R(.5,.42,.5,.22), R(0,.64,.34,.36),R(.34,.64,.66,.36) ] },
  { id:'vL', name:'L字回り込み', shapes:['v','blog'],
    panels:[ R(0,0,.62,.34), R(.62,0,.38,.62), R(0,.34,.62,.28), R(0,.62,1,.38) ] },
  { id:'inset', name:'子コマ入り大ゴマ', shapes:['v','sq','blog','v45'],
    panels:[ R(0,0,1,.62), R(.60,.44,.40,.26), R(0,.64,1,.36) ] },
  { id:'inset2', name:'全面＋隅の子コマ', shapes:['v','sq','blog','v45'],
    panels:[ R(0,0,1,1), R(.04,.04,.34,.20), R(.62,.76,.34,.20) ] },
  { id:'tachiT', name:'上断ち切り＋3', shapes:['v','blog'], gutter:14,
    panels:[ {p:R(-.06,-.06,1.12,.46), bleed:true}, R(0,.42,1,.24), R(0,.66,.5,.34), R(.5,.66,.5,.34) ] },
  { id:'tachiB', name:'下断ち切り大ゴマ', shapes:['v','blog'], gutter:14,
    panels:[ R(0,0,.5,.28), R(.5,0,.5,.28), R(0,.28,1,.24), {p:R(-.06,.54,1.12,.52), bleed:true} ] },
  { id:'diag4p', name:'斜め平行4コマ', shapes:['v','blog'],
    panels:[ BAND(0,0,.20,.32), BAND(.20,.32,.44,.56), BAND(.44,.56,.68,.80), BAND(.68,.80,1,1) ] },
  { id:'stair', name:'階段状4コマ', shapes:['v','blog'],
    panels:[ R(0,0,.62,.26), R(.62,0,.38,.50), R(0,.26,.38,.50), R(.38,.50,.62,.50), R(0,.76,.38,.24) ] },
  { id:'cross5', name:'十字（中央大）', shapes:['v','sq','blog'],
    panels:[ R(0,0,.5,.22),R(.5,0,.5,.22), R(0,.22,1,.52), R(0,.74,.5,.26),R(.5,.74,.5,.26) ] },
  { id:'slit5', name:'細帯5コマ', shapes:['v','blog'], gutter:34, panels: rows(.20,.20,.20,.20,.20) },
  { id:'v2big', name:'大ゴマ2枚', shapes:['v','blog','v45'], panels: rows(.56,.44) },
  // 掛け合いは右から始める（右→左の読み順に合わせる）
  { id:'talkLR', name:'左右掛け合い4', shapes:['v','blog'],
    panels:[ R(.44,0,.56,.25),R(0,.25,.56,.25), R(.44,.50,.56,.25),R(0,.75,.56,.25) ] },
  { id:'v4wedge', name:'オチだけ斜め4', shapes:['v','blog'],
    panels:[ R(0,0,1,.24), R(0,.24,1,.24), BAND(.48,.48,.72,.60), BAND(.72,.60,1,1) ] },
  // 多段（tier:段間が無い作品に当てると、段間をコマ間の2倍にする）。
  // 斜めの大ゴマは断ち切りの印（ページの縁が基準）を使わず、余白の内側を基準に外へはみ出させる。見出し・クレジットを出し入れしても上の段とずれない
  { id:'tier3b', name:'3段 斜め断ち切り', shapes:['v','blog'], tier:true,
    panels:[ R(0,0,1,.22), [[.4,.22],[1,.22],[1,.57],[.4,.636]], [[0,.22],[.4,.22],[.4,.636],[0,.68]],
             [[-.1,.691],[1.1,.559],[1.1,1.1],[-.1,1.1]] ] },
  { id:'tier3', name:'3段 大小5コマ', shapes:['v','blog'], tier:true,
    panels:[ R(.38,0,.62,.3), R(0,0,.38,.3), R(0,.3,1,.32), R(.62,.62,.38,.38), R(0,.62,.62,.38) ] },
  { id:'tier4', name:'4段 大小6コマ', shapes:['v','blog'], tier:true,
    panels:[ R(0,0,1,.2), R(.6,.2,.4,.25), R(0,.2,.6,.25), R(.4,.45,.6,.25), R(0,.45,.4,.25), R(0,.7,1,.3) ] },

  // ===== 正方形：追加 =====
  { id:'sq2v', name:'正方 縦2分割', shapes:['sq'], panels: cols(.5,.5) },
  { id:'sq3col', name:'正方 3列', shapes:['sq','wide'], panels: cols(.3334,.3333,.3333) },
  { id:'sqB', name:'正方 上2＋下大', shapes:['sq'],
    panels:[ R(0,0,.5,.46),R(.5,0,.5,.46), R(0,.46,1,.54) ] },
  { id:'sqInset', name:'正方 全面＋子コマ', shapes:['sq'],
    panels:[ R(0,0,1,1), R(.58,.62,.38,.32) ] },
  { id:'sq5', name:'正方 5コマ', shapes:['sq'],
    panels:[ R(0,0,.5,.34),R(.5,0,.5,.34), R(0,.34,1,.32), R(0,.66,.5,.34),R(.5,.66,.5,.34) ] },

  // ===== 見開き：追加 =====
  { id:'sp4', name:'見開き4コマ', shapes:['wide'],
    panels:[ R(0,0,.5,.5),R(.5,0,.5,.5), R(0,.5,.5,.5),R(.5,.5,.5,.5) ] },
  { id:'sp8', name:'見開き8コマ', shapes:['wide'],
    panels:[ R(0,0,.25,.5),R(.25,0,.25,.5),R(.5,0,.25,.5),R(.75,0,.25,.5),
             R(0,.5,.25,.5),R(.25,.5,.25,.5),R(.5,.5,.25,.5),R(.75,.5,.25,.5) ] },
  { id:'spDiag', name:'見開き 斜め3', shapes:['wide'],
    panels:[ BAND(0,0,.42,.22), BAND(.42,.22,.78,.60), BAND(.78,.60,1,1) ] },
  { id:'spCenter', name:'見開き 中央大ゴマ', shapes:['wide'],
    panels:[ R(0,0,.26,.5),R(.74,0,.26,.5), R(.26,0,.48,1), R(0,.5,.26,.5),R(.74,.5,.26,.5) ] },
  { id:'spBleed', name:'見開き 全面断ち切り', shapes:['wide'], gutter:14,
    panels:[ {p:R(-.05,-.06,1.1,1.12), bleed:true}, R(.03,.66,.26,.28), R(.71,.06,.26,.28) ] },

  { id:'sp6', name:'見開き6コマ', shapes:['wide'],
    panels:[ R(0,0,.3334,.5),R(.3334,0,.3333,.5),R(.6667,0,.3333,.5),
             R(0,.5,.3334,.5),R(.3334,.5,.3333,.5),R(.6667,.5,.3333,.5) ] },
  { id:'spHero', name:'見開き大ゴマ＋3', shapes:['wide'],
    panels:[ R(0,0,1,.48), R(0,.48,.3334,.52),R(.3334,.48,.3333,.52),R(.6667,.48,.3333,.52) ] },
  // 見開きの大ゴマも右へ。最初に目に入る位置に置く
  { id:'spL', name:'見開き 右大＋4', shapes:['wide'],
    panels:[ R(.48,0,.52,1), R(.24,0,.24,.5),R(0,0,.24,.5), R(.24,.5,.24,.5),R(0,.5,.24,.5) ] },

  // ===== 1コマ =====
  // 判型を選ばないので shapes に全部を入れる。末尾に置くのは、
  // テンプレート未指定のときに既定（usable[0]=v4）が変わらないようにするため
  { id:'one',  name:'1コマ（枠だけ）', shapes:['v','v45','sq','wide','blog'], panels:[ R(0,0,1,1) ] },
  { id:'oneT', name:'1コマ 断ち切り',  shapes:['v','v45','sq','wide','blog'], gutter:0,
    panels:[ { p:R(-.06,-.06,1.12,1.12), bleed:true } ] }
];

/* =========================================================================
   画風のひな型
   画風は言葉にしにくいので、選べる形にする。中身は「作画プロンプトの末尾に
   足す英文」でしかない。効き方は画像AIによって違うし、同じ指定でも毎回同じ
   絵にはならない。あくまで出発点で、気に入らなければ直接書き換えて使う。
   [id, 画面に出す名前, プロンプトに足す文]
   ========================================================================= */
export const STYLE_PRESETS = [
  ['shonen',  '少年漫画',   'shonen manga style, bold dynamic ink lines, high contrast black and white, screentone shading, speed lines, energetic composition'],
  ['shojo',   '少女漫画',   'shojo manga style, delicate thin linework, large expressive eyes with highlights, floral and sparkle screentone, soft airy shading'],
  ['gekiga',  '劇画',       'gekiga style, heavy cross-hatching, realistic adult proportions, gritty dramatic shadows, thick weathered ink lines'],
  ['yonkoma', '4コマ・ギャグ','simple gag manga style, thick even outlines, deformed cute proportions, flat minimal shading, plenty of white space'],
  ['lineart', '線画のみ',   'monochrome pen and ink line art only, clean uniform linework, no screentone, no shading, white background'],
  ['anime',   'アニメ調カラー','anime cel shading, clean digital lineart, bright flat colors with hard-edged shadows, vivid highlights'],
  ['water',   '水彩',       'watercolor illustration, soft translucent washes, visible paper texture, muted palette, gentle bleeding edges'],
  ['crayon',  '絵本・クレヨン','children\'s picture book illustration, soft crayon and pastel texture, warm rounded shapes, hand-drawn feel'],
  ['amecomi', 'アメコミ',   'american comic book style, bold black outlines, ben-day dot halftone, saturated primary colors, dramatic inking'],
  ['ligne',   'バンドデシネ','ligne claire bande dessinee style, uniform thin line weight, flat unshaded colors, clear readable shapes'],
  ['noir',    'ノワール',   'film noir comic style, heavy black shadows, stark high contrast, dramatic side lighting, minimal midtones'],
  ['photo',   '写実',       'photorealistic illustration, cinematic lighting, detailed textures, shallow depth of field']
];

/* =========================================================================
   素材だけ作るときの語彙
   コマの絵は「作品の画風」に従うが、素材は用途がばらばらなので、
   作るときにその場で決められるようにする。中身は画風と同じく
   「プロンプトの末尾に足す英文」でしかない。
   ここに置くのは DOM に触れないから。画面も操作層も同じ表を見る。
   [id, 画面に出す名前, プロンプトに足す文]
   ========================================================================= */

// 何を描かせるか。構図の指定が変わる（人物なら全身・単体、風景なら人物なし）
export const ASSET_SUBJECTS = [
  ['person', '人物',
   'a single character, full body, standing, facing the viewer, entire figure inside the frame, no cropping'],
  ['face',   '顔・バストアップ',
   'a single character, bust shot from the chest up, face clearly visible, centered'],
  ['object', '物・小道具',
   'a single object, product shot, centered, no characters, no hands holding it'],
  ['scene',  '風景・背景',
   'background art only, no characters, no people, wide establishing shot, full scene'],
  ['effect', '効果・装飾',
   'a single isolated graphic element, centered, no characters, no scenery']
];

// トーンや効果。画風（STYLE_PRESETS）が「絵柄」なのに対し、こちらは「処理」
export const ASSET_FX = [
  ['none',      'なし',           ''],
  ['screentone','スクリーントーン','monochrome screentone shading, halftone dot pattern, black and white only'],
  ['beta',      'ベタ影を強く',   'heavy solid black shadows, high contrast inking, strong light and shade'],
  ['lineonly',  '線画だけ',       'clean line art only, uniform line weight, no shading, no fill'],
  ['soft',      'やわらかい影',   'soft gradient shading, gentle diffuse shadows, low contrast'],
  ['speed',     '効果線つき',     'dynamic speed lines radiating around the subject, motion blur streaks'],
  ['glow',      '光をまとわせる', 'glowing rim light, luminous outline, bright backlight halo']
];

// 出力の種類。動く素材は画像AIを複数回呼んでコマを並べる（費用が枚数分かかる）
export const ASSET_KINDS = [
  ['still', '静止画（1枚）'],
  ['anim',  '動く素材（GIF）']
];

// 動く素材のコマ数と速さ。多いほど滑らかだが、そのぶん生成回数が増える
export const ANIM_FRAMES = [2, 3, 4];
export const ANIM_FRAME_DEFAULT = 2;
export const ANIM_FPS = [2, 4, 8];
export const ANIM_FPS_DEFAULT = 4;

const pick = (table, id) => table.find(r => r[0] === id) || null;
export const assetSubjectText = id => (pick(ASSET_SUBJECTS, id) || [,, ''])[2] || '';
export const assetFxText      = id => (pick(ASSET_FX, id)      || [,, ''])[2] || '';

/** 素材生成の指定が正しいか。使えない値は黙って捨てず、機械可読に返す */
export function validateAssetOpts(o){
  const a = o || {}, bad = [];
  if (a.subject !== undefined && a.subject !== '' && !pick(ASSET_SUBJECTS, a.subject))
    bad.push({ code:'BAD_SUBJECT', got:a.subject, allowed:ASSET_SUBJECTS.map(r=>r[0]) });
  if (a.fx !== undefined && a.fx !== '' && !pick(ASSET_FX, a.fx))
    bad.push({ code:'BAD_FX', got:a.fx, allowed:ASSET_FX.map(r=>r[0]) });
  if (a.style !== undefined && a.style !== '' && !STYLE_PRESETS.some(r=>r[0]===a.style))
    bad.push({ code:'BAD_STYLE', got:a.style, allowed:STYLE_PRESETS.map(r=>r[0]) });
  if (a.kind !== undefined && a.kind !== '' && !ASSET_KINDS.some(r=>r[0]===a.kind))
    bad.push({ code:'BAD_KIND', got:a.kind, allowed:ASSET_KINDS.map(r=>r[0]) });
  if (a.frames !== undefined && !ANIM_FRAMES.includes(Number(a.frames)))
    bad.push({ code:'BAD_FRAMES', got:a.frames, allowed:ANIM_FRAMES });
  if (a.fps !== undefined && !ANIM_FPS.includes(Number(a.fps)))
    bad.push({ code:'BAD_FPS', got:a.fps, allowed:ANIM_FPS });
  return bad;
}

/* 指定どうしの矛盾。
   背景を抜く＝単色の背景で描かせてその色を落とす仕組みなので、
   「背景そのものを描く」指定や「背景の色を被写体の縁に乗せる」指定とは両立しない。
   黙って直すと何が起きたか分からなくなるので、知らせるだけにする。 */
export const ASSET_CONFLICT = {
  SCENE_WITH_CUTOUT: '「風景・背景」は背景そのものが絵なので、背景を抜くと何も残りません。抜くのを切ってください',
  GLOW_WITH_CUTOUT : '「光をまとわせる」は背景の色を縁に乗せるため、抜いたあとに色が残ります。抜くなら別の効果にしてください',
  ANIM_WITH_JPEG   : '動く素材はGIFで保存します。長辺と形式の設定は静止画にだけ効きます'
};
export function assetConflicts(o){
  const a = o || {}, out = [];
  const cut = a.cutout !== false;
  if (cut && a.subject === 'scene') out.push('SCENE_WITH_CUTOUT');
  if (cut && a.fx === 'glow')       out.push('GLOW_WITH_CUTOUT');
  if (a.kind === 'anim')            out.push('ANIM_WITH_JPEG');
  return out;
}

/* 動く素材の各コマの指示。1コマ目を参照として渡し、
   「同じ絵のまま、この部分だけ動かす」と頼む。画素単位で同じにはならない */
export const ANIM_KEEP =
  'keep the exact same character, same outfit, same art style, same colors, '
+ 'same camera angle, same distance, same position and same background as the reference image. '
+ 'change nothing except the motion described below';
export function animFrameInstruction(i, n, motion){
  const m = String(motion || '').trim() || 'a small natural movement';
  return ANIM_KEEP + '. this is frame ' + (i + 1) + ' of ' + n
       + ' in a short looping animation: ' + m;
}

/* =========================================================================
   はみ出しの制御
   書き出しはページと同じ大きさの canvas に描くので、ページの外に出た部分は
   保存すると消える。画面では見えているのに消えるのは分かりにくいので、
   パーツごとに「ページの中に収める」を選べるようにし、収めない指定のものが
   実際にはみ出していれば知らせられるようにする。
   ========================================================================= */

/** 箱をページの中へ入れる。ページより大きい箱は縮めて入れる */
export function clampBoxToPage(box, page){
  const w = Math.min(box.w, page.W), h = Math.min(box.h, page.H);
  return { x: Math.max(0, Math.min(page.W - w, box.x)),
           y: Math.max(0, Math.min(page.H - h, box.y)), w, h };
}

/** ページからはみ出している辺を返す。空なら収まっている */
export function outsidePage(box, page){
  const out = [];
  if (box.x < 0) out.push('left');
  if (box.y < 0) out.push('top');
  if (box.x + box.w > page.W) out.push('right');
  if (box.y + box.h > page.H) out.push('bottom');
  return out;
}

/* =========================================================================
   背景の切り抜き（クロマキー）
   画像AIが透過PNGを返すかは提供元によって違い、こちらでは決められない。
   そこで「単色の背景で描かせて、その色を抜く」という、モデルに依存しない
   方法をとる。画素を1周するだけなので外部ライブラリは要らない。
   すでに透過を持っている画像には何もしない（将来モデルが対応しても無駄にならない）。
   ========================================================================= */

// 抜く色。肌・髪・服・背景に出にくい純マゼンタを使う（緑は植物や目の色と衝突しやすい）
export const CHROMA = [255, 0, 255];
export const CHROMA_PROMPT =
  'the subject alone on a completely flat solid pure magenta (#FF00FF) background, '
+ 'no shadow cast on the background, no gradient, no scenery, no props, sharp clean outline, '
+ 'do not use magenta anywhere on the subject itself, '
// 背景色に合わせた縁の光を描かれると、色を落とすだけでは消せない（絵として塗られてしまう）
+ 'flat even lighting on the subject, no rim light, no backlight, no glow, '
+ 'no colored light or reflection from the background spilling onto the subject';


/** 端の画素がおおむね透明か＝すでに背景が抜かれているか。
    一部が半透明なだけの絵を「抜き済み」と誤判定しないために、端だけを見る */
export function backgroundIsTransparent(rgba, w, h){
  const idx = borderIndices(w, h);
  if (!idx.length) return false;
  let clear = 0;
  for (const i of idx) if (rgba[i*4+3] < 16) clear++;
  return clear / idx.length >= 0.9;
}

/** 画像の縁の画素の索引。幅や高さが1でも同じ画素を二重に数えない */
export function borderIndices(w, h){
  const seen = new Set();
  for (let x = 0; x < w; x++){ seen.add(x); seen.add((h-1)*w + x); }
  for (let y = 0; y < h; y++){ seen.add(y*w); seen.add(y*w + w-1); }
  return [...seen];
}

/* 背景を抜くときのしきい値（#139 の 4。以前は関数ごとに同じ数を直書きしていた） */
export const CUTOUT = {
  keyTol: 40,        // 背景色とみなす色の距離（RGB のユークリッド距離）
  uniformMin: 0.8,   // 端の画素のうち背景色に近いものの割合が、これ以上なら「単色の背景」
  edgeLeftMax: 0.08, // 抜いたあと縁に背景色が残る割合が、これを超えたら注意（EDGE_KEY_LEFT）
  ring: 4, gap: 1,             // 縁の色を戻す幅・背景との間（通常）
  ringStrong: 10, gapStrong: 4 // 同じく strength:'strong' のとき
};
/**
 * 端の画素から、実際に使われている背景色を測る。
 * 「マゼンタで描いて」と頼んでも、返ってくる色はぴったり #FF00FF とは限らない。
 * 決め打ちにせず実測し、端がばらついていれば「単色の背景ではない」と返す。
 */
export function detectKey(rgba, w, h){
  const vals = borderIndices(w, h).map(i => [rgba[i*4], rgba[i*4+1], rgba[i*4+2]]);
  if (!vals.length) return { key: null, uniform: 0, ok: false };
  const med = c => { const a = vals.map(v => v[c]).sort((p,q) => p-q); return a[a.length >> 1]; };
  const key = [med(0), med(1), med(2)];
  let near = 0;
  for (const v of vals)
    if (Math.hypot(v[0]-key[0], v[1]-key[1], v[2]-key[2]) <= CUTOUT.keyTol) near++;
  const uniform = near / vals.length;
  return { key, uniform: +uniform.toFixed(3), ok: uniform >= CUTOUT.uniformMin };
}

/**
 * 端からつながっている背景だけを抜く。
 *
 * 色だけで消すと、被写体の中にある似た色まで消える（純マゼンタに近い鮮やかな
 * ピンクは距離55しかない）。そこで画像の端から始めて、キー色に近い画素を
 * たどってつながった範囲だけを背景とみなす。被写体の内側は端とつながって
 * いないので守られる。
 *
 * 境目では黒とキー色が混ざる（黒線とマゼンタの中間は [128,0,128]）。距離で
 * 見ると遠いので色だけでは直せない。背景に接している画素に限ってキー色の
 * 混ざりを落とすことで、黒い線がマゼンタを帯びるのを防ぐ。
 *
 * 返り値は「どれだけ抜けたか」だけでなく「端はぜんぶ抜けたか」も返す。
 * 1画素でも抜けたら成功、という判定をしないため。
 *
 * 限界：被写体が画像の端に接していて、その色が背景色と距離40以内なら、そこから
 * 塗りつぶしが入り込む。腕の輪のように閉じた隙間は、端とつながらないので
 * 別扱いで抜く（enclosed として数を返すので、抜きすぎたときに気づける）。
 */
export function removeBackground(rgba, w, h, opt = {}){
  const key = opt.key || CHROMA;
  // 許容は狭くする。広げると、被写体のうちキー色に近い部分（純マゼンタから
  // 距離55しかない鮮やかなピンクなど）が、端に接していたときに塗りつぶしで
  // 食われる。実測した背景色を使うので、狭くても取りこぼさない
  // M-30: 有限の数値に正規化する（RGB距離の上限 442 で丸める）
  const tol = opt.tol == null ? CUTOUT.keyTol
    : (typeof opt.tol !== 'number' || !Number.isFinite(opt.tol) ? CUTOUT.keyTol : Math.max(0, Math.min(442, opt.tol)));
  const [kr, kg, kb] = key;
  const n = w * h;
  const near = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4){
    const dr = rgba[p]-kr, dg = rgba[p+1]-kg, db = rgba[p+2]-kb;
    near[i] = (dr*dr + dg*dg + db*db) <= tol*tol ? 1 : 0;
  }

  // 端から塗りつぶす（4近傍）
  const bg = new Uint8Array(n);
  const stack = [];
  const push = i => { if (near[i] && !bg[i]){ bg[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++){ push(x); push((h-1)*w + x); }
  for (let y = 0; y < h; y++){ push(y*w); push(y*w + w-1); }
  while (stack.length){
    const i = stack.pop(), x = i % w, y = (i - x) / w;
    if (x > 0)   push(i-1);
    if (x < w-1) push(i+1);
    if (y > 0)   push(i-w);
    if (y < h-1) push(i+w);
  }

  // 閉じた隙間（腕と体のあいだなど）。端とつながらないが背景色そのもの。
  // 既定では抜く。抜いた量は別に数えて返すので、被写体が背景色を使っていた
  // ときは enclosed が大きくなり、気づける
  let enclosed = 0;
  if (opt.fillEnclosed !== false)
    for (let i = 0; i < n; i++) if (near[i] && !bg[i]){ bg[i] = 1; enclosed++; }

  let cleared = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) if (bg[i]){ rgba[p+3] = 0; cleared++; }

  // 境目を「内側の色と背景色の混ざり」として解く。
  // strong は、モデルが縁に描いた光まで落としにいく設定（内側を遠くから拾う）。
  // そのぶん、細い線や背景色に近い服の縁が鈍る可能性がある
  const strong = opt.strength === 'strong';
  const ring = opt.ring == null ? (strong ? CUTOUT.ringStrong : CUTOUT.ring) : opt.ring;
  const gap  = opt.gap  == null ? (strong ? CUTOUT.gapStrong  : CUTOUT.gap)  : opt.gap;
  const despilled = unmixEdges(rgba, w, h, bg, key, ring, gap);
  const left = edgeKeyLeft(rgba, w, h, bg, key);

  // 端がぜんぶ抜けたか。抜け残り（背景が単色でなかった）の判断材料
  // 透明にした画素の色を、隣の被写体の色で塗り替える。
  // アルファを0にしても色は残っているので、拡大・縮小のときに補間で染み出す
  // （16pxの素材をコマ一杯に拡大したら、輪郭にマゼンタが滲んだ）。
  // 見た目は変わらないが、あとで拡大しても色が出てこなくなる
  bleedEdges(rgba, w, h, bg, opt.bleed == null ? 2 : opt.bleed);

  const idx = borderIndices(w, h);
  let borderCleared = 0;
  for (const i of idx) if (bg[i]) borderCleared++;
  return { cleared, enclosed, despilled, total: n, border: idx.length, borderCleared,
           edge: left.edge, edgeTinted: left.tinted };
}

/** removeBackground の結果から、そのまま使えるかを判断する材料を作る */
/**
 * 境目の画素を、内側の色と背景色の混ざりとして解く。
 *
 * 生成された絵の輪郭は 1 画素で切り替わらない。背景と被写体が数画素かけて
 * 混ざるので、背景に接する 1 画素だけ直しても、その外側に背景色を帯びた縁が
 * 残る（実機で黒髪のまわりに紫の縁が出た）。
 *
 * ある画素を p、内側の本当の色を s、背景色を k とすると p = α·s + (1−α)·k。
 * s は「その画素より内側にある画素の色」で近似できる。すると
 * α = |p−k| / |s−k| で求まるので、色を s に、不透明度を α にすれば、
 * どんな背景に置いても元の見え方になる。
 *
 * この式は混ざっていない画素（p = s）では α = 1 になるので、
 * 被写体の色そのものは変わらない。ピンクの服のように背景色に近い色でも、
 * 内側と同じ色である限り触られない（そこが「距離で判断する」方式との違い）。
 */
export function unmixEdges(rgba, w, h, bg, key, ring = CUTOUT.ring, gap = CUTOUT.gap){
  ring = clampCount(ring, CUTOUT.ring);   // 反復は最大64
  gap = clampCount(gap, CUTOUT.gap);
  if (ring <= 0) return 0;
  const n = w * h;
  const dist = new Int32Array(n).fill(-1);       // 背景からの距離。-1 は「遠い内側」
  let frontier = [];
  for (let i = 0; i < n; i++) if (bg[i]){ dist[i] = 0; frontier.push(i); }
  for (let d = 1; d <= ring + gap && frontier.length; d++){
    const next = [];
    for (const i of frontier){
      const x = i % w, y = (i - x) / w;
      const step = j => { if (dist[j] < 0){ dist[j] = d; next.push(j); } };
      if (x > 0)   step(i-1);
      if (x < w-1) step(i+1);
      if (y > 0)   step(i-w);
      if (y < h-1) step(i+w);
    }
    frontier = next;
  }
  let done = 0;
  // 内側から外へ向かって解く。外側から解くと、見本にする内側の画素がまだ
  // 汚れたままなので「内側と同じ色＝混ざっていない」と誤判定する
  // （縁の光のように数画素にわたって塗られている場合に効かなかった）
  for (let d = ring; d >= 1; d--){
    for (let i = 0; i < n; i++){
      if (dist[i] !== d) continue;
      const x = i % w, y = (i - x) / w;
      // 内側の見本は「いちばん背景色から遠い隣」を採る。平均だと、角のように
      // 内側の隣もまだ汚れている場所で「内側と同じ色＝混ざっていない」と誤判定する
      let sr = 0, sg = 0, sb = 0, ds = -1;
      const take = j => {
        if (!(dist[j] > d || dist[j] < 0)) return;              // 解き終わった内側だけ
        const e = Math.hypot(rgba[j*4]-key[0], rgba[j*4+1]-key[1], rgba[j*4+2]-key[2]);
        if (e > ds){ ds = e; sr = rgba[j*4]; sg = rgba[j*4+1]; sb = rgba[j*4+2]; }
      };
      if (x > 0)   take(i-1);
      if (x < w-1) take(i+1);
      if (y > 0)   take(i-w);
      if (y < h-1) take(i+w);
      if (x > 0   && y > 0)   take(i-w-1);                       // 斜めも見る（角のため）
      if (x < w-1 && y > 0)   take(i-w+1);
      if (x > 0   && y < h-1) take(i+w-1);
      if (x < w-1 && y < h-1) take(i+w+1);
      if (ds < 0) continue;
      if (ds < 24) continue;                       // 内側も背景色に近い。判断できないので触らない
      const p = i*4;
      const dp = Math.hypot(rgba[p]-key[0], rgba[p+1]-key[1], rgba[p+2]-key[2]);
      const a = Math.min(1, dp/ds);
      if (a > 0.985) continue;                     // 混ざっていない
      rgba[p] = Math.round(sr); rgba[p+1] = Math.round(sg); rgba[p+2] = Math.round(sb);
      rgba[p+3] = Math.round(rgba[p+3] * a);
      done++;
    }
  }
  return done;
}

/**
 * 切り取ったあと、縁に背景色が残っていないか数える。
 * モデルが背景色に合わせた縁の光を描いてしまうと、それは「絵」なので
 * 混ざりを解く方式では落ちない。落とせないものは、せめて知らせる。
 */
export function edgeKeyLeft(rgba, w, h, bg, key, ring = 6){
  ring = clampCount(ring, 6);   // 反復は最大64
  const n = w * h;
  const hi = [0,1,2].filter(c => key[c] >= 128);
  const lo = [0,1,2].filter(c => key[c] <  128);
  if (!hi.length || !lo.length) return { edge: 0, tinted: 0 };
  const dist = new Int32Array(n).fill(-1);
  let frontier = [];
  for (let i = 0; i < n; i++) if (bg[i]){ dist[i] = 0; frontier.push(i); }
  let edge = 0, tinted = 0;
  for (let d = 1; d <= ring && frontier.length; d++){
    const next = [];
    for (const i of frontier){
      const x = i % w, y = (i - x) / w;
      const step = j => {
        if (dist[j] >= 0) return;
        dist[j] = d; next.push(j);
        if (rgba[j*4+3] < 32) return;              // 透明なところは縁ではない
        edge++;
        const hiMin = Math.min(...hi.map(c => rgba[j*4+c]));
        const loMax = Math.max(...lo.map(c => rgba[j*4+c]));
        if (hiMin - loMax > 60) tinted++;          // 背景色に寄った色が残っている
      };
      if (x > 0)   step(i-1);
      if (x < w-1) step(i+1);
      if (y > 0)   step(i-w);
      if (y < h-1) step(i+w);
    }
    frontier = next;
  }
  return { edge, tinted };
}

/** 反復数などの数値を受け取るときの正規化（M-30）。
    文字列は数値に直し（"10"+1="101" のような結合を反復にしない）、
    有限でなければ既定へ、大きすぎれば上限に丸める。上限の既定は 64。
    上限は各関数の JSDoc に書く。API 側で断るべき入力は呼び出し側で検証すること */
export function clampCount(v, def, max = 64){
  const n = (typeof v === 'string' && v.trim() !== '') ? +v : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return def;
  return Math.max(0, Math.min(max, Math.trunc(n)));
}

/** 透明にした領域の色を、隣の不透明な画素の色で埋める（アルファは0のまま）。
    透明部分に元の背景色が残っていると、拡大・縮小の補間でその色が滲み出す */
export function bleedEdges(rgba, w, h, bg, passes = 2){
  passes = clampCount(passes, 2);   // 反復は最大64（1e7 でもハングしない）
  const n = w * h;
  let done = new Uint8Array(n);
  for (let i = 0; i < n; i++) done[i] = bg[i] ? 0 : 1;   // 不透明な画素を種にする
  for (let pass = 0; pass < passes; pass++){
    const next = [];
    for (let i = 0; i < n; i++){
      if (done[i]) continue;
      const x = i % w, y = (i - x) / w;
      let r = 0, g = 0, b = 0, k = 0;
      const take = j => { if (done[j]){ r += rgba[j*4]; g += rgba[j*4+1]; b += rgba[j*4+2]; k++; } };
      if (x > 0)   take(i-1);
      if (x < w-1) take(i+1);
      if (y > 0)   take(i-w);
      if (y < h-1) take(i+w);
      if (!k) continue;
      rgba[i*4] = Math.round(r/k); rgba[i*4+1] = Math.round(g/k); rgba[i*4+2] = Math.round(b/k);
      next.push(i);
    }
    if (!next.length) break;
    for (const i of next) done[i] = 1;
  }
  // 届かなかった透明画素は、被写体の平均色で塗る。
  // 背景色を残しておくと、大きく拡大したときに遠くの画素まで補間に混ざる
  let r = 0, g = 0, b = 0, k = 0;
  for (let i = 0; i < n; i++) if (!bg[i]){ r += rgba[i*4]; g += rgba[i*4+1]; b += rgba[i*4+2]; k++; }
  if (!k) return;
  const avg = [Math.round(r/k), Math.round(g/k), Math.round(b/k)];
  for (let i = 0; i < n; i++)
    if (!done[i]){ rgba[i*4] = avg[0]; rgba[i*4+1] = avg[1]; rgba[i*4+2] = avg[2]; }
}

/** removeBackground の結果から、そのまま使えるかを判断する材料を作る。
    「1画素でも抜けたら成功」にしないための材料であって、正しさの保証ではない。
    最後に見た目で確かめるのは人間の仕事。 */
export function cutoutQuality(r){
  const ratio = r.total ? r.cleared / r.total : 0;
  const borderRatio = r.border ? r.borderCleared / r.border : 0;
  const problems = [];
  if (r.uniform !== undefined && r.uniform < CUTOUT.uniformMin) problems.push('BORDER_NOT_UNIFORM'); // 端が単色でない
  if (!r.cleared) problems.push('NO_BACKGROUND');            // 抜ける背景が無い
  else {
    if (borderRatio < 0.9)  problems.push('BORDER_LEFT');    // 端に背景が残った
    if (ratio > 0.97)       problems.push('ALMOST_ALL_GONE');// ほぼ全部消えた＝被写体まで消えた疑い
    else if (ratio < 0.05)  problems.push('ALMOST_NOTHING_GONE');
    // 端とつながらない場所が大きく抜けた＝被写体が背景と同じ色を使っている疑い
    if (r.enclosed && r.total && r.enclosed / r.total > 0.1) problems.push('ENCLOSED_LARGE');
    // 縁に背景色が残った＝モデルが縁の光を描いた疑い。混ざりを解いても落ちない
    if (r.edge && r.edgeTinted / r.edge > CUTOUT.edgeLeftMax) problems.push('EDGE_KEY_LEFT');
  }
  return { ratio: +ratio.toFixed(3), borderRatio: +borderRatio.toFixed(3),
           enclosed: r.enclosed || 0,
           edgeTintedRatio: r.edge ? +(r.edgeTinted / r.edge).toFixed(3) : 0, problems };
}

/** 背景色の実測から切り抜きまでを一続きで行う。GUI と操作層はこれを共通で使う */
export function cutout(rgba, w, h, opt = {}){
  if (backgroundIsTransparent(rgba, w, h)){
    // すでに抜けている絵。strength を指定されたときだけ、縁の掃除だけを行う。
    // 実機で「切り抜けたが縁に背景色が残った」ものを、作り直さずに直せるようにするため
    if (!opt.strength)
      return { already: true, cleaned: false, cleared: 0, total: w*h, ratio: 0, borderRatio: 1,
               edgeTintedRatio: 0, problems: [], key: null, uniform: 1 };
    const key = opt.key || CHROMA;
    const bg = new Uint8Array(w*h);
    for (let i = 0; i < w*h; i++) bg[i] = rgba[i*4+3] < 16 ? 1 : 0;
    const strong = opt.strength === 'strong';
    const despilled = unmixEdges(rgba, w, h, bg, key, strong ? CUTOUT.ringStrong : CUTOUT.ring, strong ? CUTOUT.gapStrong : CUTOUT.gap);
    bleedEdges(rgba, w, h, bg, 2);
    const left = edgeKeyLeft(rgba, w, h, bg, key);
    const ratio = left.edge ? left.tinted / left.edge : 0;
    return { already: true, cleaned: true, despilled, cleared: 0, total: w*h,
             ratio: 0, borderRatio: 1, edgeTintedRatio: +ratio.toFixed(3),
             problems: ratio > CUTOUT.edgeLeftMax ? ['EDGE_KEY_LEFT'] : [], key, uniform: 1 };
  }
  const det = detectKey(rgba, w, h);
  if (!det.ok)
    return { already: false, cleared: 0, total: w*h, ratio: 0, borderRatio: 0,
             problems: ['BORDER_NOT_UNIFORM'], key: det.key, uniform: det.uniform };
  const r = removeBackground(rgba, w, h, { key: det.key, tol: opt.tol, strength: opt.strength });
  const q = cutoutQuality({ ...r, uniform: det.uniform });
  return { already: false, ...r, ...q, key: det.key, uniform: det.uniform };
}

/* =========================================================================
   解像度
   顔のアップにするとぼやけるのは、固定の大きさで描かれた絵の一部を拡大して
   いるため。いちばん効くのは「アップの絵をアップとして生成する」ことで、
   解像度を上げるのは補助でしかない。それでも、こちらが黙って落としている
   ぶんは選べるようにする。
   ========================================================================= */

/* 素材の保持形式。
   もともと「透過なし→JPEG 85%」で決め打ちしていたが、実測すると誤りだった。
   1024px で測った data URL の文字数（localStorage が食う量）：

     アニメ調（平坦な色＋線画）  PNG   47KB / JPEG85 148KB → PNGが3倍小さい
     切り抜き済み（透過あり）    PNG   40KB /（JPEGは透過を持てない）
     写真調（階調＋ノイズ）      PNG 2470KB / JPEG85 382KB → JPEGが6倍小さい

   絵によって逆になるので、決め打ちをやめて「両方で符号化して小さいほうを採る」。
   PNGは可逆なので、小さいときはPNGが常に得（劣化せず容量も少ない）。
   常にPNGで持ちたい場合のために 'png' も選べる（写真調では枚数が激減する）。 */
export const STOCK_FMTS = [
  ['auto', '自動（小さいほうを選ぶ・推奨）'],
  ['png',  '常にPNG（劣化なし。写真調では枚数が減る）']
];
export function normalizeStockFmt(v){
  return STOCK_FMTS.some(d => d[0] === v) ? v : 'auto';
}

// 素材ストックに入れるときの長辺の上限。localStorage（2.5MB）に何枚入るかと
// 引き換えになるので、選べるようにする
export const STOCK_DIMS = [
  [1024, '標準（1024px）'],
  [1536, '高め（1536px）'],
  [2048, '最大（2048px）']
];
export const STOCK_DIM_DEFAULT = 1024;
export function normalizeStockDim(v){
  const n = Number(v);
  return STOCK_DIMS.some(d => d[0] === n) ? n : STOCK_DIM_DEFAULT;
}

// OpenAI互換の images/generations が公式に受け付ける大きさ。
// Google（Gemini画像）に同じ指定があるかは未確認なので、そちらには送らない
export const IMAGE_SIZES = [
  ['1024x1024', '正方形 1024×1024'],
  ['1024x1536', '縦長 1024×1536'],
  ['1536x1024', '横長 1536×1024']
];
export function normalizeImageSize(v){
  return IMAGE_SIZES.some(d => d[0] === v) ? v : '1024x1024';
}

export const TONES = [
  ['none','なし'],   ['white','白'],   ['black','ベタ'], ['gray','グレー'],
  ['dotL','ドット粗'],['dotM','ドット中'],['dotS','ドット細'],['dotXS','ドット極細'],['sand','砂目'],
  ['hatch','斜線'],  ['cross','クロス'],['hline','横線'],
  ['focus','集中線'],['flashW','白フラッシュ'],['speedH','流線・横'],['speedV','流線・縦'],
  ['grad','グラデ'], ['gradT','グラデ（上が濃い）'], ['gradR','放射グラデ']
];

export const TONE_GROUPS = [
  ['地色',   ['none','white','gray','black','grad','gradT','gradR']],
  ['網・柄', ['dotL','dotM','dotS','dotXS','sand','hatch','cross','hline']],
  ['効果線', ['focus','flashW','speedH','speedV']]
];

/** トーン名が属する分類名（TONE_GROUPS から導出）。未知のトーンは '' を返す。
    層の位置ではなく名前で分類するので、▲▼で並べ替えても分類表示は変わらない */
export function toneGroupOf(tone){
  for (const [title, keys] of TONE_GROUPS) if (keys.includes(tone)) return title;
  return '';
}

export const FONTS = [
  ['sans',   'ゴシック',      '"Noto Sans JP","Hiragino Kaku Gothic ProN","Yu Gothic",Meiryo,sans-serif'],
  ['mincho', '明朝',          '"Shippori Mincho","Hiragino Mincho ProN","Yu Mincho","MS Mincho",serif'],
  ['maru',   '丸ゴシック',    '"Zen Maru Gothic","Hiragino Maru Gothic ProN","M PLUS Rounded 1c",sans-serif'],
  ['pop',    'ポップ',        '"RocknRoll One","Zen Maru Gothic",sans-serif'],
  ['heavy',  '極太・見出し',  '"Dela Gothic One","Noto Sans JP",sans-serif'],
  ['hand',   '手書き風',      '"Yomogi","Klee One",cursive'],
  ['serifD', 'ペン字風',      '"Zen Kurenaido","Shippori Mincho",serif'],   // 表示名は 2026-10-03 に「飾り明朝」から変更（決定）。作品は id（serifD）で記録するので影響しない
  ['gothicB','太ゴシック',    '"M PLUS 1p","Noto Sans JP",sans-serif'],
  ['mono',   '等幅',          '"M PLUS 1 Code","Noto Sans Mono",monospace'],
  ['popB',   '角ポップ',      '"Reggae One","RocknRoll One",sans-serif'],
  ['brush',  '筆文字',        '"Yuji Syuku","Hiragino Mincho ProN",serif'],
  ['slim',   '細身',          '"Zen Kaku Gothic New","Noto Sans JP",sans-serif'],
  // 仮名だけ明朝で、漢字・英数・約物はゴシック（漫画の台詞の組み方）。仮名の書体は studio のスタイルで端末の明朝を仮名の範囲だけに当てる（通信しない）
  ['antigo', 'アンチゴチ',    '"Komacut Kana","Noto Sans JP","Hiragino Kaku Gothic ProN","Yu Gothic",Meiryo,sans-serif']
];

export const FONTMAP = Object.fromEntries(FONTS.map(f=>[f[0],f[2]]));

export const FXSTYLES = {
  impact:{ label:'衝撃',   font:'heavy',  weight:900, fill:'#111111', edge:'#ffffff', ew:0.30, edge2:'#111111', ew2:0.46, rot:-6,  sx:1,    sy:1.16, layout:'h',    gap:0.02, ramp:0    },
  roar:  { label:'咆哮',   font:'heavy',  weight:900, fill:'#ffffff', edge:'#111111', ew:0.34, edge2:'#e11d48', ew2:0.52, rot:-9,  sx:1.05, sy:1.28, layout:'arch', gap:0.04, ramp:0.30 },
  speed: { label:'疾走',   font:'heavy',  weight:900, fill:'#111111', edge:'#ffffff', ew:0.26, edge2:'',        ew2:0,    rot:-16, sx:0.78, sy:1.24, layout:'h',    gap:-0.06,ramp:0.18 },
  gogo:  { label:'不穏',   font:'mincho', weight:900, fill:'#111111', edge:'#ffffff', ew:0.16, edge2:'',        ew2:0,    rot:0,   sx:1,    sy:1.10, layout:'v',    gap:0.10, ramp:0.12 },
  shock: { label:'ショック',font:'heavy', weight:900, fill:'#111111', edge:'#fde047', ew:0.30, edge2:'#111111', ew2:0.46, rot:4,   sx:1.10, sy:1,    layout:'arch', gap:0.03, ramp:-0.2 },
  kira:  { label:'キラキラ',font:'maru',  weight:900, fill:'#ffffff', edge:'#f472b6', ew:0.30, edge2:'#ffffff', ew2:0.46, rot:-5,  sx:1,    sy:1,    layout:'arch', gap:0.05, ramp:0.16 },
  cute:  { label:'かわいい',font:'pop',   weight:700, fill:'#ffffff', edge:'#fb7185', ew:0.28, edge2:'',        ew2:0,    rot:-3,  sx:1,    sy:1,    layout:'h',    gap:0.06, ramp:0    },
  quiet: { label:'静寂',   font:'mincho', weight:500, fill:'#4b5563', edge:'',        ew:0,    edge2:'',        ew2:0,    rot:0,   sx:1,    sy:1,    layout:'h',    gap:0.28, ramp:0    },
  // 白黒の紙面に合う2種（黒と白だけ）。skew＝字の上を前（右）へ倒す量（斜体。無ければ立てたまま）。筆書きは墨と同じ色の縁で字を太らせ、外に白い縁を付ける
  hollow:{ label:'白抜き',  font:'heavy',  weight:900, fill:'#ffffff', edge:'#111111', ew:0.20, edge2:'',        ew2:0,    rot:-4,  sx:1,    sy:1.08, layout:'h',    gap:0.02, ramp:0,    skew:-0.1 },
  brush: { label:'筆書き',  font:'brush',  weight:900, fill:'#111111', edge:'#111111', ew:0.07, edge2:'#ffffff', ew2:0.30, rot:-10, sx:1,    sy:1.2,  layout:'h',    gap:-0.04,ramp:0.18, skew:-0.12 }
};

export const OBJLABEL = { bubble:'吹き出し', rect:'四角吹き出し', think:'思考', flash:'爆発',
                   narration:'ナレーション枠', text:'テキスト', fx:'描き文字' };

export const FXWORDS = ['ドン','ドカーン','バキッ','ゴゴゴ','ザッ','ビュン','キラキラ','ドキッ','シーン','ズーン','ワァァ','ハッ'];

/* 縦書きの約物：文字ごとの置き方（吹き出しの縦書きと、縦に並ぶ描き文字で使う）。
   'r' … 字の枠の中心で右へ90度回す（全角の括弧。開き括弧は次の字の側に寄ったまま）
   'c' … 右へ90度回し、墨の中心を字の枠の中心に置く（ダッシュ・三点リーダ・コロン・半角の括弧）
   'w' … 'c' と同じ置き方で、左右も返す（音引き・波。ブラウザの縦書きの字形と同じ向き）
   'p' … 字の枠の中心について点対称の位置へ動かす（句読点を右上へ）
   's' … 字の大きさの VERT_SMALL_SHIFT 倍だけ右上へ寄せる（小書きの仮名）
   ''  … そのまま */
const VERT_FORMS = { r:'「」『』（）【】〔〕［］｛｝〈〉《》〘〙〖〗＜＞', c:'－‐-–—―─…‥：:；;()[]{}<>｢｣', w:'ーｰ〜～',
  p:'、。，．､｡', s:'ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ' };
export const VERT_SMALL_SHIFT = 0.12;
export function verticalForm(ch){
  for (const k in VERT_FORMS) if (ch && ch.length===1 && VERT_FORMS[k].includes(ch)) return k;
  return '';
}

/* =========================================================================
   線種（吹き出しの見た目。要望。Issue #88 の後続）。コマ枠は下の FRAME_STYLES（1.1.0 で分けた）
   ・パスの再構成として実装する純関数（DOM非依存）。straight は現行のまま。
   ・決定論的：揺らぎのシードは要素idから取る（保存→読み込みで形が変わらない）。
   ========================================================================= */
export const LINE_STYLES = ['straight','hand','cloud','gpen'];
export const LINE_STYLE_LABEL = { straight:'直線', hand:'手描き', cloud:'もくもく', gpen:'Gペン' };

// 要素idなどから決定的な種を作る（FNV-1a）
export function lineStyleSeed(str){
  let h = 2166136261 >>> 0;
  const s = String(str==null?'':str);
  for (let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
// 決定的な 0..1（種と添字から）
function lsRand(seed, i){
  let x = (seed ^ Math.imul((i|0)+1, 2654435761)) >>> 0;
  x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0;
  return x / 4294967296;
}
function lsNormal(a,b){ const dx=b[0]-a[0], dy=b[1]-a[1]; const d=Math.hypot(dx,dy)||1; return [-dy/d, dx/d]; }
// 長い辺を細かく分ける（揺らぎ・こぶの土台）
function lsSubdivide(poly, maxSeg){
  const out=[];
  for (let i=0;i<poly.length-1;i++){
    const a=poly[i], b=poly[i+1];
    const d=Math.hypot(b[0]-a[0], b[1]-a[1]);
    const n=Math.max(1, Math.min(40, Math.ceil(d/Math.max(2,maxSeg))));
    for (let k=0;k<n;k++){ const t=k/n; out.push([a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t]); }
  }
  if (poly.length) out.push(poly[poly.length-1].slice());
  return out;
}
/* 折れ線を線種で再構成する。
   戻り値 { points:[[x,y]...], mode:'stroke'|'fill', width }。
   mode:'fill'（gpen）は points を塗りつぶしの輪郭として使う。
   minRatio（gpen だけ）：線の幅の下限を width に対する割合で与える。両端から width×2 の内側では下限を 0 へ下げて、端を尖らせたままにする */
export function styledStrokePoints(poly, style, seed, width, minRatio){
  const w = Math.max(1, +width || 1);
  const pts0 = Array.isArray(poly) ? poly : [];
  if (pts0.length < 2) return { points: pts0.slice(), mode:'stroke', width:w };
  const seedN = (seed==null ? lineStyleSeed('') : (seed >>> 0));

  if (style==='hand'){
    const pts = lsSubdivide(pts0, Math.max(6, w*2));
    const amp = Math.max(1.0, w*0.55), ph = lsRand(seedN,0)*Math.PI*2;
    const out = pts.map((p,i)=>{
      const a = lsNormal(pts[Math.max(0,i-1)], pts[Math.min(pts.length-1,i+1)]);
      const n = Math.sin(i*0.9+ph)*0.7 + Math.sin(i*0.37+ph*1.7)*0.3;
      return [p[0]+a[0]*amp*n, p[1]+a[1]*amp*n];
    });
    return { points: out, mode:'stroke', width: w };
  }

  if (style==='cloud'){
    const r = Math.max(4, Math.min(18, w*2.2));
    const src = lsSubdivide(pts0, r*1.6);
    let cx=0, cy=0; src.forEach(p=>{ cx+=p[0]; cy+=p[1]; });
    cx/=src.length; cy/=src.length;
    const out=[];
    for (let i=0;i<src.length-1;i++){
      const a=src[i], b=src[i+1];
      const seg=Math.hypot(b[0]-a[0], b[1]-a[1]);
      const m=Math.max(1, Math.round(seg/(r*2)));
      let nrm=lsNormal(a,b);
      const mid=[(a[0]+b[0])/2, (a[1]+b[1])/2];
      if ((mid[0]-cx)*nrm[0] + (mid[1]-cy)*nrm[1] < 0) nrm=[-nrm[0],-nrm[1]];   // 外側へ
      const K=10;
      for (let k=0;k<=K*m;k++){
        const t=k/(K*m);
        const bx=a[0]+(b[0]-a[0])*t, by=a[1]+(b[1]-a[1])*t;
        const bump=Math.sin(Math.PI*((t*m)%1))*r;
        out.push([bx+nrm[0]*bump, by+nrm[1]*bump]);
      }
    }
    return { points: out, mode:'stroke', width: Math.max(1.2, w*0.8) };
  }

  if (style==='gpen'){
    const src = lsSubdivide(pts0, Math.max(6, w*2));
    const n = src.length, lo = Math.max(0, +minRatio || 0) * w / 2, at = [0];
    for (let i=1;i<n;i++) at.push(at[i-1] + Math.hypot(src[i][0]-src[i-1][0], src[i][1]-src[i-1][1]));
    const half = i => {
      const t = n>1 ? i/(n-1) : 0;
      let h = (w/2) * (1 - 0.62*t);            // 幅が変わる（終わりへ細く）
      const end = Math.min(t, 1-t);
      if (end < 0.14) h *= (end/0.14);          // 末端を先細り（カスレ）
      return Math.max(0.3, h, lo * Math.min(1, Math.min(at[i], at[n-1]-at[i]) / (w*2)));
    };
    const left=[], right=[];
    for (let i=0;i<n;i++){
      const p=src[i];
      const a=lsNormal(src[Math.max(0,i-1)], src[Math.min(n-1,i+1)]);
      const j=(lsRand(seedN,i)-0.5)*w*0.18;
      const h=half(i);
      left.push([p[0]+a[0]*(h+j), p[1]+a[1]*(h+j)]);
      right.push([p[0]-a[0]*(h-j), p[1]-a[1]*(h-j)]);
    }
    return { points: left.concat(right.reverse()), mode:'fill', width: 0 };
  }

  return { points: pts0.slice(), mode:'stroke', width: w };   // straight（現行）
}

/* =========================================================================
   コマ枠の種類（1.1.0。吹き出しの線種 LINE_STYLES とは別の一覧）
   ・コマごとに選ぶ（panel.frameStyle）。無ければ作品の既定（frameStyle）。
   ・形を作る処理（ここ。純関数で、直線・二次ベジェ・円弧のコマンド列を返す）と、
     描く処理（画面側の paintFrameOps）を分ける。同じ形を Canvas にも SVG にも渡せる。
   ・形と係数は見本として作った参照実装のまま。乱数は種から作るので、
     同じ作品は何度描いても同じ形になる。shadowBlur など倍率に追従しない機能は使わない。
   ・straight は今までの描き方（角丸の設定どおり）を画面側でそのまま使う。
   ・ほかの種類（二重線・破線・点線・波線・ギザギザ・ぼかし・雲形・中身の切り抜き）は、
     作品の角丸の設定（frameOpts の o.radius）に従う。角の曲線は実線と同じ二次曲線で、
     割り付けは各角の曲線の真ん中を基準点として行う（このファイルの「角丸」の節を参照）。
     角丸の設定が 0 なら基準点が頂点そのものになり、辺ごとの割り付け（今までの形）になる。
     「角丸」の種類は、設定が 0 なら既定の丸みで描く。
   ========================================================================= */
export const FRAME_STYLES = ['straight','double','dashed','dotted','wavy','jagged','rounded','fade','cloud','none'];
export const FRAME_STYLE_LABEL = { straight:'実線', double:'二重線', dashed:'破線', dotted:'点線', wavy:'波線',
  jagged:'ギザギザ', rounded:'角丸', fade:'ぼかし', cloud:'雲形', none:'枠なし' };
export const FRAME_STYLE_USE = { straight:'通常のコマ', double:'短い回想、思い出す場面', dashed:'回想、想像、仮の場面',
  dotted:'回想、夢、ぼんやりした記憶', wavy:'回想、夢、弱った気持ち', jagged:'衝撃、怒り、爆発',
  rounded:'やわらかい記憶、夢', fade:'ぼんやりした記憶、夢の入り口', cloud:'想像、考えごと、夢', none:'開放感、余韻' };
// 以前の線種の値 → 描く種類。保存の値は書き換えず、描くときと操作層で値を受け取ったときだけ置き換える。
// もくもく（cloud）は同じ値のまま、新しい雲形で描く
export const FRAME_STYLE_LEGACY = { hand:'straight', gpen:'straight' };
// 読み込み・操作層で受け付ける値（旧い値を含む）
export const FRAME_STYLE_VALUES = [...FRAME_STYLES, ...Object.keys(FRAME_STYLE_LEGACY)];
export function frameStyleOf(v){ return FRAME_STYLES.includes(v) ? v : (FRAME_STYLE_LEGACY[v] || 'straight'); }
// 枠の形が多角形と違う種類。コマの中身もこの形で切り抜く
export const FRAME_OUTLINE_STYLES = ['wavy','jagged','rounded','cloud'];
// ページの地（コマの外）の色。ページごと。無ければ白（紙の色）
export const PAGE_BACKGROUNDS = ['white','black'];
export const PAGE_BACKGROUND_BLACK = '#000000';

function frRng(seed){
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return (s % 100000) / 100000;
  };
}
const FR_TAU = Math.PI * 2;
const frLen = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const frLerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const frUnit = (a, b) => { const L = frLen(a, b) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
function frArea(pts){
  let s = 0;
  for (let i = 0; i < pts.length; i++){
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}
// 辺 a→b の外向き単位法線（画面座標＝y下向き）
function frOutward(a, b, orient){
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return orient > 0 ? [dy / L, -dx / L] : [-dy / L, dx / L];
}
function frIntersect([p1, p2], [p3, p4]){
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
}
/** 多角形を外側（d > 0）または内側（d < 0）へずらす */
export function frameOffsetPolygon(pts, d){
  const n = pts.length, o = Math.sign(frArea(pts)) || 1, lines = [];
  for (let i = 0; i < n; i++){
    const a = pts[i], b = pts[(i + 1) % n], nm = frOutward(a, b, o);
    lines.push([[a[0] + nm[0] * d, a[1] + nm[1] * d], [b[0] + nm[0] * d, b[1] + nm[1] * d]]);
  }
  return lines.map((L2, i) => frIntersect(lines[(i - 1 + n) % n], L2) || L2[0]);
}
// コマンド列：['M',x,y] ['L',x,y] ['Q',cx,cy,x,y] ['T',x1,y1,x2,y2,r]（arcTo） ['O',x,y,r,a0,a1]（arc） ['Z']
const frPolyCmds = (pts) => [...pts.map((p, i) => [i ? 'L' : 'M', p[0], p[1]]), ['Z']];
// 外への張り出しの上限。コマ間の幅の9割までにして、隣のコマに触れないようにする
const frCapOut = (o) => (o.gutter != null ? o.gutter * 0.9 : Infinity);

/* =========================================================================
   角丸（作品設定 o.radius）を枠線の種類に従わせる。参照実装 frame-styles-reference-v3.1 の移植。
   ・角の曲線は実線と同じ二次曲線（制御点＝頂点、端点は各辺に沿って t だけ離れた点。
     t = min(radius, 入ってくる辺の長さ/2, 出ていく辺の長さ/2)。曲線は FR_SEGS 分割の折れ点で持つ）
   ・割り付けは「基準点（各角の曲線の真ん中）から次の基準点まで」の道ごと。
     どの角でも基準点に模様の継ぎ目が来て、左右対になる。
     radius が 0 のときは基準点が頂点そのものになり、道は辺そのもの（辺ごとの割り付けと同じ形）になる
   ・外への張り出しはコマ間の幅の9割まで（frCapOut）
   ・straight はここを使わない（今までの描き方のまま。画面側の pathPoly が直線で角を作る）
   ========================================================================= */
const FR_SEGS = 16;   // 角の曲線の折れ点の分割数（偶数。基準点は SEGS/2 番目）
const frRadiusOf = (o) => Math.max(0, o.radius || 0);
// 角 i の曲線の t（辺の長さが短いときは角丸より短くなる）
function frCornerT(pts, i, r){
  const n = pts.length, a = pts[(i - 1 + n) % n], p = pts[i], b = pts[(i + 1) % n];
  return Math.min(r, frLen(a, p) / 2, frLen(p, b) / 2);
}
// 角 i の曲線を折れ点にした点の列（入ってくる辺の側から出ていく辺の側へ。FR_SEGS + 1 点）
function frCornerPts(pts, i, r){
  const n = pts.length, a = pts[(i - 1 + n) % n], p = pts[i], b = pts[(i + 1) % n];
  const t = frCornerT(pts, i, r);
  if (t <= 0) return Array.from({ length: FR_SEGS + 1 }, () => p.slice());
  const ua = frUnit(p, a), ub = frUnit(p, b);
  const s = [p[0] + ua[0] * t, p[1] + ua[1] * t], e = [p[0] + ub[0] * t, p[1] + ub[1] * t];
  const out = [];
  for (let k = 0; k <= FR_SEGS; k++){
    const u = k / FR_SEGS, w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u;
    out.push([w0 * s[0] + w1 * p[0] + w2 * e[0], w0 * s[1] + w1 * p[1] + w2 * e[1]]);
  }
  return out;
}
function frDedupe(list){
  const out = [];
  for (const p of list) if (!out.length || frLen(out[out.length - 1], p) > 1e-6) out.push(p);
  return out;
}
/** 角丸を付けた閉じた輪郭（点の列）。frPolyCmds に渡してコマンド列にする */
function frRoundedOutline(pts, r){
  let out = [];
  for (let i = 0; i < pts.length; i++) out = out.concat(frCornerPts(pts, i, r));
  out = frDedupe(out);
  if (out.length > 1 && frLen(out[0], out[out.length - 1]) < 1e-6) out.pop();
  return out;
}
// 道（折れ点）の長さの表。m.run = 点の列、m.acc = 始点からの距離、m.L = 全長
function frMeasure(run){
  const acc = [0];
  for (let i = 1; i < run.length; i++) acc.push(acc[i - 1] + frLen(run[i - 1], run[i]));
  return { run, acc, L: acc[acc.length - 1] };
}
/** 基準点（角の曲線の真ん中）から次の基準点までの道。全コマ分ある */
function frRuns(pts, r){
  const n = pts.length, cs = pts.map((_, i) => frCornerPts(pts, i, r)), half = FR_SEGS / 2;
  const out = [];
  for (let i = 0; i < n; i++){
    const run = frDedupe(cs[i].slice(half).concat(cs[(i + 1) % n].slice(0, half + 1)));
    out.push(frMeasure(run.length > 1 ? run : [run[0], run[0]]));
  }
  return out;
}
// 道の上の s（始点からの距離）の点と、その向き。[x, y, tx, ty]
function frAt(m, s){
  s = Math.max(0, Math.min(m.L, s));
  let i = 1;
  while (i < m.acc.length - 1 && m.acc[i] < s) i++;
  const a = m.run[i - 1], b = m.run[i], seg = m.acc[i] - m.acc[i - 1] || 1, t = (s - m.acc[i - 1]) / seg;
  const u = frUnit(a, b);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, u[0], u[1]];
}
// 道の上の [s0, s1] を点の列に切り出す（間の折れ点も残る）
function frSlice(m, s0, s1){
  const out = [frAt(m, s0).slice(0, 2)];
  for (let i = 1; i < m.acc.length - 1; i++) if (m.acc[i] > s0 && m.acc[i] < s1) out.push(m.run[i].slice());
  out.push(frAt(m, s1).slice(0, 2));
  return out;
}
// 道の上の s の点を、向きの法線方向に off だけ離した点
function frAlong(m, s, off, orient){
  const p = frAt(m, s), nm = orient > 0 ? [p[3], -p[2]] : [-p[3], p[2]];
  return [p[0] + nm[0] * off, p[1] + nm[1] * off];
}

/** 枠の外形（波線・ギザギザ・角丸・雲形）。ほかの種類は null（コマの多角形のまま）。
    o = { width, seed, gutter, radius? }。コマの中身もこの形で切り抜く */
export function frameOutline(pts, style, o){
  if (!Array.isArray(pts) || pts.length < 3) return null;
  const w = o.width, cmds = [];
  if (style === 'wavy'){
    const lam = Math.max(28, w * 12), A = Math.min(Math.max(1.4, w * 0.6 + 1), frCapOut(o));
    const orient = Math.sign(frArea(pts)) || 1;
    let first = true;
    for (const m of frRuns(pts, frRadiusOf(o))){
      if (m.L < 1e-6) continue;
      const n = Math.max(1, Math.round(m.L / lam)), steps = 24 * n;
      for (let i = first ? 0 : 1; i <= steps; i++){
        const t = i / steps, off = A * Math.sin(FR_TAU * n * t), p = frAlong(m, m.L * t, off, orient);
        cmds.push([first ? 'M' : 'L', p[0], p[1]]);
        first = false;
      }
    }
    cmds.push(['Z']);
    return cmds;
  }
  if (style === 'jagged'){
    const tooth = Math.max(22, w * 9), A = Math.min(Math.max(7, w * 3 + 5), frCapOut(o) / 1.5);
    const orient = Math.sign(frArea(pts)) || 1, R = frRng(o.seed || 1);
    // 角丸0のときは、旧実装と同じ頂点の計算をそのまま使い、書き出しを画素まで一致させる
    if (frRadiusOf(o) <= 0){
      let first = true;
      for (let i = 0; i < pts.length; i++){
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const n = Math.max(1, Math.round(frLen(a, b) / tooth)), nm = frOutward(a, b, orient);
        for (let k = first ? 0 : 1; k <= 2 * n; k++){
          const odd = k % 2 === 1;
          const t = odd ? (k + (R() - 0.5) * 0.7) / (2 * n) : k / (2 * n);
          const amp = odd ? A * (0.5 + R()) : 0, p = frLerp(a, b, t);
          cmds.push([first ? 'M' : 'L', p[0] + nm[0] * amp, p[1] + nm[1] * amp]);
          first = false;
        }
      }
      cmds.push(['Z']);
      return cmds;
    }
    let first = true;
    for (const m of frRuns(pts, frRadiusOf(o))){
      if (m.L < 1e-6) continue;
      const n = Math.max(1, Math.round(m.L / tooth)), keys = [];
      for (let i = 0; i <= 2 * n; i++){
        const odd = i % 2 === 1;
        keys.push([(odd ? i + (R() - 0.5) * 0.7 : i) * m.L / (2 * n), odd ? A * (0.5 + R()) : 0]);
      }
      if (first){ const p = frAlong(m, 0, 0, orient); cmds.push(['M', p[0], p[1]]); first = false; }
      // 山と谷の間を4分割して道に沿わせる（角の曲線にも沿う）
      for (let i = 1; i < keys.length; i++){
        const [sa, aa] = keys[i - 1], [sb, ab] = keys[i];
        for (let j = 1; j <= 4; j++){
          const p = frAlong(m, sa + (sb - sa) * j / 4, aa + (ab - aa) * j / 4, orient);
          cmds.push(['L', p[0], p[1]]);
        }
      }
    }
    cmds.push(['Z']);
    return cmds;
  }
  if (style === 'rounded'){
    const n = pts.length, base = o.radius > 0 ? o.radius : w * 3 + 8;
    const r = (i) => Math.min(base, frLen(pts[(i - 1 + n) % n], pts[i]) / 2.2, frLen(pts[i], pts[(i + 1) % n]) / 2.2);
    const m = frLerp(pts[n - 1], pts[0], 0.5);
    cmds.push(['M', m[0], m[1]]);
    for (let i = 0; i < n; i++){
      const p = pts[i], q = pts[(i + 1) % n];
      cmds.push(['T', p[0], p[1], q[0], q[1], r(i)]);
    }
    cmds.push(['Z']);
    return cmds;
  }
  if (style === 'cloud'){
    const bump = Math.max(30, w * 10);
    const orient = Math.sign(frArea(pts)) || 1, R = frRng(o.seed || 7);
    let first = true;
    for (const m of frRuns(pts, frRadiusOf(o))){
      if (m.L < 1e-6) continue;
      const n = Math.max(1, Math.round(m.L / bump));
      for (let k = 0; k < n; k++){
        const s0 = m.L * k / n, s1 = m.L * (k + 1) / n, p0 = frAt(m, s0), p1 = frAt(m, s1);
        const h = Math.min((m.L / n) * 0.8, frCapOut(o) * 2 / 1.2) * (0.8 + 0.4 * R());
        const c = frAlong(m, (s0 + s1) / 2, h, orient);
        if (first){ cmds.push(['M', p0[0], p0[1]]); first = false; }
        cmds.push(['Q', c[0], c[1], p1[0], p1[1]]);
      }
    }
    cmds.push(['Z']);
    return cmds;
  }
  return null;
}

/** 枠を描く手順。[{ cmds, kind:'stroke'|'fill', color:'ink'|'paper', width, join, cap, miter, dash, alpha, clip }]。
    color は記号で返し、実際の色は描くときに渡す（形の計算に色を混ぜない） */
export function framePaint(pts, style, o){
  if (!Array.isArray(pts) || pts.length < 3 || style === 'none') return [];
  const w = o.width, poly = frPolyCmds(pts);
  const stroke = (cmds, width, join, extra) => ({ cmds, kind:'stroke', color:'ink', width, join: join || 'miter', miter:10, ...extra });
  if (style === 'double'){
    const r = frRadiusOf(o), inset = w * 1.1 + 3;
    return [
      stroke(frPolyCmds(frRoundedOutline(pts, r)), w),
      // 内側の線は、外側と中心を揃えた小さい丸み（radius − ずらし量。0 未満は 0）
      stroke(frPolyCmds(frRoundedOutline(frameOffsetPolygon(pts, -inset), Math.max(0, r - inset))), Math.max(1, w * 0.5)),
    ];
  }
  if (style === 'dashed'){
    // 破線の長さ d はどこでも同じにし、道の長さとの差は間隔だけで吸収する。
    // 道の両端は d/2 の半分の破線で、隣の道の半分とつながり、基準点を中心とする長さ d の破線になる
    const d = w * 4 + 6, g = w * 2.2 + 4, h = d / 2, seq = [];
    for (const m of frRuns(pts, frRadiusOf(o))){
      if (m.L < 1e-6) continue;
      if (m.L < d + g * 0.5){ seq.push(frSlice(m, 0, m.L)); continue; }
      let k = Math.max(0, Math.round((m.L - d - g) / (d + g)));
      let gap = (m.L - d - k * d) / (k + 1);
      while (k > 0 && gap < g * 0.5){ k--; gap = (m.L - d - k * d) / (k + 1); }
      seq.push(frSlice(m, 0, h));
      let s = h + gap;
      for (let i = 0; i < k; i++){ seq.push(frSlice(m, s, s + d)); s += d + gap; }
      seq.push(frSlice(m, m.L - h, m.L));
    }
    // 基準点で接する半分の破線は1本につなぐ
    const near = (p, q) => frLen(p, q) < 0.01;
    const lines = [];
    for (const dsh of seq){
      const last = lines[lines.length - 1];
      if (last && near(last[last.length - 1], dsh[0])) last.push(...dsh.slice(1));
      else lines.push(dsh.slice());
    }
    if (lines.length > 1){
      const f = lines[0], l = lines[lines.length - 1];
      if (near(l[l.length - 1], f[0])){ lines[0] = l.concat(f.slice(1)); lines.pop(); }
    }
    return lines.map(ln => stroke(frPolyCmds(ln), w, 'miter', { cap:'butt' }));
  }
  if (style === 'dotted'){
    const r = Math.max(0.9, w * 0.65), step = r * 4.2, cmds = [];
    for (const m of frRuns(pts, frRadiusOf(o))){
      if (m.L < 1e-6) continue;
      const n = Math.max(1, Math.round(m.L / step));
      for (let k = 0; k < n; k++){
        const p = frAt(m, m.L * k / n);
        cmds.push(['M', p[0] + r, p[1]], ['O', p[0], p[1], r, 0, FR_TAU], ['Z']);
      }
    }
    return [{ cmds, kind:'fill', color:'ink' }];
  }
  if (style === 'wavy') return [stroke(frameOutline(pts, style, o), w, 'round', { cap:'round' })];
  if (style === 'jagged') return [stroke(frameOutline(pts, style, o), w, 'miter', { miter:6 })];
  if (style === 'rounded' || style === 'cloud') return [stroke(frameOutline(pts, style, o), w, 'round')];
  if (style === 'fade'){
    // コマの内側に紙の色を重ねて、縁をぼかす（中身を描いたあとに重ねる）。形は角丸を付けた輪郭
    const R = o.fade != null ? o.fade : Math.max(10, w * 5 + 8), N = 12, ops = [];
    const shape = frPolyCmds(frRoundedOutline(pts, frRadiusOf(o)));
    for (let i = 0; i < N; i++)
      ops.push({ cmds:shape, clip:shape, kind:'stroke', color:'paper', alpha:0.16, width:2 * R * (1 - i / N), join:'round', miter:10 });
    return ops;
  }
  return [stroke(poly, w)];   // straight（今までの描き方。角丸の設定は画面側の pathPoly が扱う）
}

export const lerp2 = (a,b,t)=>[a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t];

export function polyOf(entry){ return Array.isArray(entry) ? entry : entry.p; }

export function isBleed(entry){ return !Array.isArray(entry) && !!entry.bleed; }

/* =========================================================================
   コマのレイヤー（段階D）
   いまの panel.layers は索引0が一番下（先に描く）。1枚だった画像・トーンを
   積み重ね、順番を変えられるようにする。

   古い保存データ（img / bg / bgFront / sx / sy / scale / rot / clip ...）を
   layers へ移し替える。DOM に触れないので Node から単体で試験できる。

   - objects と panelIndex を渡すと、そのコマに収める吹き出しの object 層も作る
   - objects を省くと画像とトーンだけを作る（後方互換）
   - panel.id がある場合、移行した層IDをコマIDで名前空間化する
   - usedIds を渡すと、同じページ内の明示済みIDとの衝突も避ける
   ========================================================================= */
export function migratePanelLayers(panel, objects, panelIndex, options={}){
  panel = panel || {};
  const layers = [];
  let seq = 0;
  const usedIds = options && options.usedIds instanceof Set ? options.usedIds : null;
  const prefix = options && typeof options.idPrefix === 'string'
    ? options.idPrefix
    : (typeof panel.id === 'string' && panel.id ? `legacy:${panel.id}:` : '');
  const nid = () => {
    let id;
    do { id = prefix + 'l' + (++seq); } while (usedIds && usedIds.has(id));
    if (usedIds) usedIds.add(id);
    return id;
  };
  const bg = panel.bg;
  const bgFront = !!panel.bgFront;
  const bgOp = panel.bgOp == null ? 100 : panel.bgOp;

  if (bg && bg !== 'none' && !bgFront)
    layers.push({ id:nid(), kind:'tone', tone:bg, opacity:bgOp, visible:true });
  if (panel.img)
    layers.push({ id:nid(), kind:'image', src:panel.img,
      sx:panel.sx || 0, sy:panel.sy || 0,
      scale:panel.scale == null ? 100 : panel.scale, rot:panel.rot || 0,
      opacity:100, visible:true,
      speed:panel.speed == null ? 1 : panel.speed, offset:panel.offset || 0,
      clip: panel.clip !== false });
  if (bg && bg !== 'none' && bgFront)
    layers.push({ id:nid(), kind:'tone', tone:bg, opacity:bgOp, visible:true });

  // そのコマに収める指定の吹き出しを、いまの見た目どおり最前面に積む
  if (Array.isArray(objects)){
    for (const o of objects){
      if (o && o.panel === panelIndex && o.clip != null && o.clip >= 0)
        layers.push({ id:nid(), kind:'object', objectId:o.id, visible:true });
    }
  }
  return layers;
}

export function insetPolygon(poly, d, f){
  if (d<=0 && !f) return poly.slice();
  const n = poly.length;
  const cx = poly.reduce((s,p)=>s+p[0],0)/n;
  const cy = poly.reduce((s,p)=>s+p[1],0)/n;
  const lines = [];
  for (let i=0;i<n;i++){
    const a=poly[i], b=poly[(i+1)%n];
    let dx=b[0]-a[0], dy=b[1]-a[1];
    const L=Math.hypot(dx,dy)||1; dx/=L; dy/=L;
    let nx=-dy, ny=dx;                                  // 法線
    if ((cx-a[0])*nx + (cy-a[1])*ny < 0){ nx=-nx; ny=-ny; }  // 内向きに揃える
    const e = f ? f(a, b) : d;                          // 辺ごとの量（段間）
    lines.push({ p:[a[0]+nx*e, a[1]+ny*e], d:[dx,dy] });
  }
  const out=[];
  for (let i=0;i<n;i++){
    const l1=lines[(i-1+n)%n], l2=lines[i];
    const p = intersect(l1,l2);
    out.push(p || poly[i]);
  }
  return out;
}

export function intersect(l1,l2){
  const [x1,y1]=l1.p, [dx1,dy1]=l1.d, [x2,y2]=l2.p, [dx2,dy2]=l2.d;
  const den = dx1*dy2 - dy1*dx2;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((x2-x1)*dy2 - (y2-y1)*dx2)/den;
  return [x1+dx1*t, y1+dy1*t];
}

export function polyArea(p){
  let a=0; for(let i=0;i<p.length;i++){ const q=p[(i+1)%p.length]; a += p[i][0]*q[1]-q[0]*p[i][1]; }
  return Math.abs(a)/2;
}

/** 2つのポリゴンが同じ形か（頂点の並びも見る）。仕様で「テンプレのまま」を判定する用 */
export function polyEqual(a, b, tol = 1e-6){
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i=0;i<a.length;i++){
    if (Math.abs(+a[i][0] - +b[i][0]) > tol) return false;
    if (Math.abs(+a[i][1] - +b[i][1]) > tol) return false;
  }
  return true;
}

export function bbox(p){
  const xs=p.map(v=>v[0]), ys=p.map(v=>v[1]);
  return { x:Math.min(...xs), y:Math.min(...ys), w:Math.max(...xs)-Math.min(...xs), h:Math.max(...ys)-Math.min(...ys) };
}

export function pointInPoly(pt,poly){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [xi,yi]=poly[i], [xj,yj]=poly[j];
    if ((yi>pt[1])!==(yj>pt[1]) && pt[0] < (xj-xi)*(pt[1]-yi)/(yj-yi)+xi) inside=!inside;
  }
  return inside;
}

/** 画像層の表示倍率。コマの外接矩形（bw×bh）を覆う倍率（cover）に、層の拡大（scale %）を掛ける。
    画像層の描画・消しゴムの座標変換・当たり判定が、どれもこの式を使う（#139 の 6：以前は4か所に複写） */
export function layerScale(bw, bh, L, iw, ih){
  const cover = Math.max(bw/iw, bh/ih);
  return cover * ((L.scale==null?100:L.scale)/100);
}
/** 画像層の描画矩形（bx,by,bw,bh はコマの外接矩形） */
export function layerDrawRect(bx, by, bw, bh, L, iw, ih){
  const s = layerScale(bw, bh, L, iw, ih);
  return { cx: bx+bw/2 + (L.sx||0), cy: by+bh/2 + (L.sy||0),
           w: iw*s, h: ih*s, rot: L.rot||0 };
}

/** 回転矩形への当たり判定（rot は度）。右クリック除去の層特定用 */
export function pointInRectRot(px, py, r){
  const t = -(r.rot||0)*Math.PI/180, co=Math.cos(t), si=Math.sin(t);
  const dx = px-r.cx, dy = py-r.cy;
  const lx = dx*co - dy*si, ly = dx*si + dy*co;
  return Math.abs(lx) <= r.w/2 && Math.abs(ly) <= r.h/2;
}

/* =========================================================================
   段階E-2：空き領域の検出と、多角形の検証（DOM非依存）
   格子 → 連結成分 → 輪郭 → 簡略化 → 吸着、で「空いた形そのもの」を返す。
   座標系は toPage / fromPage に任せる（margin / top / bottom が変わっても正しい）。
   ========================================================================= */

/** 点(px,py) と線分(a,b) の距離 */
export function pointSegDist(px,py,ax,ay,bx,by){
  const dx=bx-ax, dy=by-ay, l2=dx*dx+dy*dy;
  let t = l2 ? ((px-ax)*dx+(py-ay)*dy)/l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px-(ax+t*dx), py-(ay+t*dy));
}
function orient(ax,ay,bx,by,cx,cy){ return (bx-ax)*(cy-ay)-(by-ay)*(cx-ax); }
/** 2線分が端点以外で交差する（内部で交わる）。共線の重なりや端点の共有は含めない */
export function segmentsProperIntersect(a,b,c,d){
  const o1=orient(a[0],a[1],b[0],b[1],c[0],c[1]);
  const o2=orient(a[0],a[1],b[0],b[1],d[0],d[1]);
  const o3=orient(c[0],c[1],d[0],d[1],a[0],a[1]);
  const o4=orient(c[0],c[1],d[0],d[1],b[0],b[1]);
  const eps=1e-9;
  return ((o1>eps&&o2<-eps)||(o1<-eps&&o2>eps)) && ((o3>eps&&o4<-eps)||(o3<-eps&&o4>eps));
}
/** 自己交差しているか。端点を共有する隣接辺は proper 交差にならないので、そのまま全て見る */
export function polySelfIntersects(poly){
  const n=poly.length; if(n<4) return false;
  for(let i=0;i<n;i++){
    const a=poly[i], b=poly[(i+1)%n];
    for(let j=i+1;j<n;j++){
      const j2=(j+1)%n;
      if (segmentsProperIntersect(a,b,poly[j],poly[j2])) return true;
    }
  }
  return false;
}
function pointInPolyStrict(pt,poly,eps){
  if(!pointInPoly(pt,poly)) return false;
  const n=poly.length;
  for(let i=0;i<n;i++){ const a=poly[i], b=poly[(i+1)%n];
    if(pointSegDist(pt[0],pt[1],a[0],a[1],b[0],b[1])<=eps) return false; }
  return true;
}
// 辺のどちら側が多角形の内側か（+1/-1/0）。共線な辺どうしの「同じ側か」を見るのに使う
function edgeInteriorSign(poly, a1, a2, n){
  const mx=(a1[0]+a2[0])/2, my=(a1[1]+a2[1])/2, e=1e-6;
  const inP = pointInPoly([mx+n[0]*e, my+n[1]*e], poly);
  const inQ = pointInPoly([mx-n[0]*e, my-n[1]*e], poly);
  if (inP && !inQ) return 1;
  if (!inP && inQ) return -1;
  return 0;
}
// 2辺が共線で長さのある重なりを持つなら、その共通直線の法線を返す。無ければ null
function edgesCollinearOverlap(a1,a2,b1,b2,eps){
  const dx=a2[0]-a1[0], dy=a2[1]-a1[1], L=Math.hypot(dx,dy);
  if (L<eps) return null;
  const ux=dx/L, uy=dy/L, nx=-uy, ny=ux;
  const d1=(b1[0]-a1[0])*nx+(b1[1]-a1[1])*ny;
  const d2=(b2[0]-a1[0])*nx+(b2[1]-a1[1])*ny;
  if (Math.abs(d1)>eps || Math.abs(d2)>eps) return null;   // 同一直線上でない
  const t1=(b1[0]-a1[0])*ux+(b1[1]-a1[1])*uy;
  const t2=(b2[0]-a1[0])*ux+(b2[1]-a1[1])*uy;
  const lo=Math.min(t1,t2), hi=Math.max(t1,t2);
  if (Math.min(hi,L)-Math.max(lo,0) <= eps) return null;    // 点でしか触れない
  return [nx,ny];
}
/** 2つの多角形の「内側」が面積を持って重なっているか。辺・点だけで接するのは重なりに含めない。
    頂点が相手の厳密な内側／辺のproper交差／共線で内側が同じ側、の3つを合わせて見る。
    （すべての頂点が境界上にある同一形状・上下端の揃った部分重複も拾う） */
export function polysOverlapInterior(a,b){
  const eps=1e-7;
  for(const p of a) if(pointInPolyStrict(p,b,eps)) return true;
  for(const p of b) if(pointInPolyStrict(p,a,eps)) return true;
  for(let i=0;i<a.length;i++){
    const a1=a[i], a2=a[(i+1)%a.length];
    for(let j=0;j<b.length;j++){
      const b1=b[j], b2=b[(j+1)%b.length];
      if (segmentsProperIntersect(a1,a2,b1,b2)) return true;
      const nrm = edgesCollinearOverlap(a1,a2,b1,b2,1e-9);
      if (nrm){
        const sa=edgeInteriorSign(a,a1,a2,nrm), sb=edgeInteriorSign(b,b1,b2,nrm);
        if (sa!==0 && sa===sb) return true;   // 共線区間で内側が同じ向き＝面積が重なる
      }
    }
  }
  return false;
}

/* =========================================================================
   S4：コマ全体の剛体変換（移動・一様拡縮・回転）。DOM非依存の純粋関数。
   - すべてページ座標（px）で計算する。正規化座標のまま拡縮すると判型（W:H）
     で歪むため、呼び出し側は toPage → 変換 → fromPage の順で使うこと
   - 重心は頂点平均。回転角は度で、画面に見える向きの時計回りを正とする
   - 変換の検証は validateTransformPoly に集約する（自己交差・面積）
   ========================================================================= */

/** 頂点平均の重心 */
export function polyCentroid(poly){
  let x = 0, y = 0;
  for (const p of poly){ x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

/** 平行移動（全頂点へ同じオフセット） */
export function translatePolyPage(poly, dx, dy){
  return poly.map(p => [p[0] + dx, p[1] + dy]);
}

/** 重心中心の一様拡縮（縦横比を保つ。factor>0） */
export function scalePolyPage(poly, cx, cy, factor){
  return poly.map(p => [cx + (p[0] - cx) * factor, cy + (p[1] - cy) * factor]);
}

/** 重心中心の回転（度。画面に見える時計回りを正。y-down 座標系） */
export function rotatePolyPage(poly, cx, cy, degCW){
  const t = degCW * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
  return poly.map(p => {
    const dx = p[0] - cx, dy = p[1] - cy;
    return [cx + dx * co - dy * si, cy + dx * si + dy * co];
  });
}

/** 移動量を範囲内に収める（形を保ったまま。範囲に収まらない向きは0にする） */
export function clampDeltaToBounds(minX, minY, maxX, maxY, dx, dy, loX, loY, hiX, hiY){
  const cx0 = Math.min(loX, hiX - (maxX - minX)), cx1 = Math.max(loX, hiX - (maxX - minX));
  const cy0 = Math.min(loY, hiY - (maxY - minY)), cy1 = Math.max(loY, hiY - (maxY - minY));
  return [Math.max(cx0, Math.min(cx1, dx)), Math.max(cy0, Math.min(cy1, dy))];
}

/** 変換結果の検証。自己交差せず面積が正なら採用可 */
export function validateTransformPoly(poly){
  if (!Array.isArray(poly) || poly.length < 3)
    return { ok: false, code: 'BAD_POINTS', message: '多角形は3頂点以上です' };
  if (polySelfIntersects(poly))
    return { ok: false, code: 'SELF_INTERSECT', message: '変換後の形が自己交差します' };
  if (!(polyArea(poly) > 0))
    return { ok: false, code: 'NO_AREA', message: '変換後の面積が正ではありません' };
  return { ok: true };
}

function simplifyDP(points, tol){
  const n=points.length;
  if(n<3) return points.slice();
  const keep=new Array(n).fill(false);
  keep[0]=keep[n-1]=true;
  const stack=[[0,n-1]];
  while(stack.length){
    const [s,e]=stack.pop();
    let dmax=0, idx=-1;
    for(let i=s+1;i<e;i++){
      const d=pointSegDist(points[i][0],points[i][1],points[s][0],points[s][1],points[e][0],points[e][1]);
      if(d>dmax){ dmax=d; idx=i; }
    }
    if(dmax>tol && idx>0){ keep[idx]=true; stack.push([s,idx],[idx,e]); }
  }
  return points.filter((_,i)=>keep[i]);
}
// DP は開いた列に効く。閉じた列は重心からいちばん遠い点を始点にして、閉じる辺を角にしない
function rotateToExtreme(points){
  let cx=0, cy=0;
  for(const p of points){ cx+=p[0]; cy+=p[1]; }
  cx/=points.length; cy/=points.length;
  let bi=0, bd=-1;
  points.forEach((p,i)=>{ const d=Math.hypot(p[0]-cx,p[1]-cy); if(d>bd){ bd=d; bi=i; } });
  return points.slice(bi).concat(points.slice(0,bi));
}
function snapPoly(poly, targets, tol){
  return poly.map(pt=>{
    let best=null, bd=tol;
    for(const t of targets){ const d=Math.hypot(pt[0]-t[0],pt[1]-t[1]); if(d<bd){ bd=d; best=t; } }
    return best ? [best[0],best[1]] : [pt[0],pt[1]];
  });
}
function dedupePoly(poly){
  const out=[];
  for(const p of poly){ const q=out[out.length-1];
    if(!q || Math.hypot(q[0]-p[0],q[1]-p[1])>1e-9) out.push(p); }
  while(out.length>1 && Math.hypot(out[0][0]-out[out.length-1][0],out[0][1]-out[out.length-1][1])<=1e-9) out.pop();
  return out;
}
// 連結成分のマス集合から、境界の輪（1つ以上）を作る。4近傍の成分なので角の次数は0か2
function traceLoops(mask, GW, GH){
  const stride=GW+1;
  const key=(i,j)=>j*stride+i;
  const adj=new Map();
  const add=(a,b)=>{ if(!adj.has(a)) adj.set(a,[]); adj.get(a).push(b); };
  for(let gy=0;gy<GH;gy++) for(let gx=0;gx<GW;gx++){
    if(!mask[gy*GW+gx]) continue;
    const tl=key(gx,gy), tr=key(gx+1,gy), br=key(gx+1,gy+1), bl=key(gx,gy+1);
    const up = gy>0 && mask[(gy-1)*GW+gx];
    const dn = gy<GH-1 && mask[(gy+1)*GW+gx];
    const lf = gx>0 && mask[gy*GW+gx-1];
    const rt = gx<GW-1 && mask[gy*GW+gx+1];
    if(!up){ add(tl,tr); add(tr,tl); }
    if(!rt){ add(tr,br); add(br,tr); }
    if(!dn){ add(br,bl); add(bl,br); }
    if(!lf){ add(bl,tl); add(tl,bl); }
  }
  const ekey=(a,b)=>a<b?a+'-'+b:b+'-'+a;
  const used=new Set();
  const loops=[];
  for(const [start,nbrs] of adj){
    for(const first of nbrs){
      if(used.has(ekey(start,first))) continue;
      used.add(ekey(start,first));
      const loop=[start];
      let prev=start, cur=first, guard=0;
      while(cur!==start && guard++ < GW*GH*4){
        loop.push(cur);
        const ns=adj.get(cur)||[];
        let nxt=null;
        for(const n of ns){ if(n===prev) continue; if(used.has(ekey(cur,n))) continue; nxt=n; break; }
        if(nxt==null) break;
        used.add(ekey(cur,nxt)); prev=cur; cur=nxt;
      }
      if(cur===start && loop.length>=4)
        loops.push(loop.map(k=>[k%stride, Math.floor(k/stride)]));
    }
  }
  return loops;
}
// マスク内の最大長方形（ヒストグラム法。O(GW×GH)）
function largestRect(mask, GW, GH){
  const h=new Int32Array(GW);
  let best={ area:0 };
  for(let gy=0;gy<GH;gy++){
    for(let gx=0;gx<GW;gx++) h[gx]= mask[gy*GW+gx] ? h[gx]+1 : 0;
    const st=[];
    for(let x=0;x<=GW;x++){
      const cur = x<GW ? h[x] : 0;
      while(st.length && h[st[st.length-1]]>=cur){
        const top=st.pop(), ht=h[top];
        const left=st.length ? st[st.length-1]+1 : 0;
        const area=ht*(x-left);
        if(area>best.area) best={ area, x0:left, x1:x, y0:gy+1-ht, y1:gy+1 };
      }
      st.push(x);
    }
  }
  return best.area>0 ? best : null;
}

export const EMPTY_REGION_GRID_MAX = 256; // At most 65,536 cells; GUI/API defaults remain 64/96.

/** いまのコマが埋めていない領域のうち、いちばん広いものを多角形で返す。無ければ null。
    panels … [{poly, bleed}]、page … {W,H,margin,top,bottom}、opts … {gutter, minArea, shape, gw, gh}
    gw/gh … 各8〜256の整数。省略時96。不正値は確保前にBAD_GRID_SIZEで拒否（丸めない）。
    戻り値は 0〜1 の正規化座標（panel.poly と同じ形式）。 */
export function emptyRegionPolygon(panels, page, opts){
  opts = opts || {};
  const GW = opts.gw === undefined ? 96 : opts.gw;
  const GH = opts.gh === undefined ? 96 : opts.gh;
  for (const [key,value] of [['gw',GW],['gh',GH]]){
    if (!Number.isInteger(value) || value<8 || value>EMPTY_REGION_GRID_MAX)
      throw Object.assign(new RangeError(`${key} は8〜${EMPTY_REGION_GRID_MAX}の整数で指定してください`), {
        code:'BAD_GRID_SIZE', hint:`${key} を8〜${EMPTY_REGION_GRID_MAX}の整数にするか、省略して既定値96を使ってください`
      });
  }
  const minArea = opts.minArea == null ? 0.02 : +opts.minArea;
  const rectOnly = opts.shape === 'rect';
  const gap = Math.max(0, +(opts.gutter || 0));
  const W = page.W, H = page.H, m = page.margin;
  const x0 = m, y0 = m + (page.top || 0), x1 = W - m, y1 = H - (m + (page.bottom || 0));
  if (!(x1 > x0 && y1 > y0)) return null;
  const cw = (x1 - x0) / GW, ch = (y1 - y0) / GH;

  const polys = (panels || [])
    .map(p => ({ poly: toPage(p.poly, p.bleed, page) }))
    .filter(o => o.poly && o.poly.length >= 3);

  // ミゾのぶんだけコマを太らせて（= 中心が辺から gap/2 以内も埋まっている扱い）、空きと誤認しない
  const d = gap / 2;
  const filled = new Uint8Array(GW * GH);
  for (let gy=0; gy<GH; gy++){
    const cy = y0 + (gy + 0.5) * ch;
    for (let gx=0; gx<GW; gx++){
      const cx = x0 + (gx + 0.5) * cw;
      let hit = false;
      for (const o of polys){
        if (pointInPoly([cx, cy], o.poly)){ hit = true; break; }
        if (d > 0){
          const n = o.poly.length;
          for (let i=0;i<n;i++){
            const a = o.poly[i], b = o.poly[(i+1)%n];
            if (pointSegDist(cx, cy, a[0], a[1], b[0], b[1]) <= d){ hit = true; break; }
          }
          if (hit) break;
        }
      }
      if (hit) filled[gy*GW + gx] = 1;
    }
  }

  // 空きマスの連結成分（4近傍）。いちばん大きいものを選ぶ
  const label = new Int32Array(GW * GH).fill(-1);
  const comps = [];
  for (let i=0;i<GW*GH;i++){
    if (filled[i] || label[i] >= 0) continue;
    const id = comps.length, q = [i], cells = [];
    label[i] = id;
    while (q.length){
      const c = q.pop(); cells.push(c);
      const gx = c % GW, gy = (c - gx) / GW;
      const nb = [];
      if (gx > 0) nb.push(c-1);
      if (gx < GW-1) nb.push(c+1);
      if (gy > 0) nb.push(c-GW);
      if (gy < GH-1) nb.push(c+GW);
      for (const n of nb) if (!filled[n] && label[n] < 0){ label[n] = id; q.push(n); }
    }
    comps.push(cells);
  }
  if (!comps.length) return null;
  comps.sort((a,b) => b.length - a.length);
  const mask = new Uint8Array(GW * GH);
  for (const c of comps[0]) mask[c] = 1;

  if (rectOnly){
    const r = largestRect(mask, GW, GH);
    if (!r) return null;
    const poly = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]
      .map(([gx, gy]) => [x0 + gx*cw, y0 + gy*ch]);
    if (polyArea(poly) < minArea * W * H) return null;
    return poly.map(pt => fromPage(pt[0], pt[1], false, page));
  }

  const loops = traceLoops(mask, GW, GH);
  if (!loops.length) return null;
  let bestLoop = null, bestA = 0;
  for (const loop of loops){
    const pg = loop.map(([gx, gy]) => [x0 + gx*cw, y0 + gy*ch]);
    const a = polyArea(pg);
    if (a > bestA){ bestA = a; bestLoop = pg; }
  }
  if (!bestLoop) return null;

  // 簡略化（格子1.5マスから始め、8頂点以下になるまで許容誤差を上げる）
  let simp = rotateToExtreme(bestLoop);
  let tol = 1.5 * Math.max(cw, ch);
  for (let it=0; it<8 && simp.length>8; it++){ simp = simplifyDP(simp, tol); tol *= 1.5; }

  // 既存のコマの頂点・ページの角へ吸着（既定は格子2マス以内）
  const targets = [];
  for (const o of polys) for (const v of o.poly) targets.push(v);
  targets.push([x0,y0],[x1,y0],[x1,y1],[x0,y1]);
  // 追加の吸着先（ガイド等）。正規化座標で渡す。テストで不正吸着を作るのにも使う
  for (const t of (opts.snapTargets || [])){
    if (Array.isArray(t) && t.length >= 2 && Number.isFinite(+t[0]) && Number.isFinite(+t[1]))
      targets.push(toPage([[+t[0], +t[1]]], false, page)[0]);
  }
  const snapCells = opts.snapCells == null ? 2 : Math.max(0, +opts.snapCells);
  const snapTol = snapCells * Math.max(cw, ch);
  const snapped = dedupePoly(snapPoly(simp, targets, snapTol));

  const valid = q => q.length >= 3 && polyArea(q) > 0 &&
    !polySelfIntersects(q) && !polys.some(o => polysOverlapInterior(q, o.poly));
  // 吸着で壊れたら吸着前へ戻す。それも駄目なら採用しない（壊れた多角形を返さない）
  let chosen = snapped;
  if (!valid(chosen)) chosen = dedupePoly(simp);
  if (!valid(chosen)) return null;
  if (polyArea(chosen) < minArea * W * H) return null;
  return chosen.map(pt => fromPage(pt[0], pt[1], false, page));
}

export function readingOrder(items, rtl, page){
  const TOL = Math.max(page.W, page.H) * 0.004;

  const cutH = list => {                      // 横一直線で上下に分けられるか
    const ys=[...new Set(list.map(o=>o.bottom))].sort((a,b)=>a-b);
    for (const y of ys){
      const A=list.filter(o=>o.bottom<=y+TOL), B=list.filter(o=>o.top>=y-TOL);
      if (A.length && B.length && A.length+B.length===list.length) return [A,B];
    }
    return null;
  };
  // 縦一直線で左右に分けられるか。
  // 読み始める側から順に切り離す（右→左なら右端の切れ目から）。
  // 手前から切ると大ゴマ混じりの段組みで列ごとの縦読みになってしまうため。
  const cutV = list => {
    const xs=[...new Set(list.map(o=>o.right))].sort((a,b)=> rtl ? b-a : a-b);
    for (const x of xs){
      const L=list.filter(o=>o.right<=x+TOL), R=list.filter(o=>o.left>=x-TOL);
      if (L.length && R.length && L.length+R.length===list.length) return [L,R];
    }
    return null;
  };

  const solve = list => {
    if (list.length<=1) return list;
    const h = cutH(list);
    if (h) return solve(h[0]).concat(solve(h[1]));          // 上 → 下
    const v = cutV(list);
    if (v){ const [L,R]=v; return rtl ? solve(R).concat(solve(L))   // 右 → 左
                                      : solve(L).concat(solve(R)); }
    return list.slice().sort((a,b)=>{                        // 切れない場合の保険
      if (Math.abs(a.top-b.top) > TOL) return a.top-b.top;
      return rtl ? (b.right-a.right) : (a.left-b.left);
    });
  };
  return solve(items);
}

export function rnd(seed){ let x=seed*9301+49297; return ()=>{ x=(x*9301+49297)%233280; return x/233280; }; }

export const CRC_TABLE = (()=>{ const t=new Uint32Array(256);
  for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c = (c&1)? (0xEDB88320 ^ (c>>>1)) : (c>>>1); t[n]=c>>>0; }
  return t; })();

export function crc32(buf){ let c=0xFFFFFFFF; for(let i=0;i<buf.length;i++) c=CRC_TABLE[(c^buf[i])&0xFF]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }

// Project identifiers are data, never directory paths or filename extensions.
export function exportFilePart(value){
  return String(value??'').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,100)||'item';
}

// Lightweight specs refer to an image only within the caller's page/panel scope.
// Missing or invalid pixels must never silently remove an existing image.
export function resolveSpecImage(layer, existingLayers=[]){
  const src=layer.src===undefined && typeof layer.id==='string'
    ? existingLayers.find(L=>L.kind==='image' && L.id===layer.id)?.src : layer.src;
  if(typeof src!=='string' || !/^data:image\//.test(src))
    return {ok:false,error:{code:'BAD_IMAGE',message:'画像データまたは同じページ・コマ内の画像参照が見つかりません',
      hint:'state format:spec,withImages:true の完全な仕様を使うか、画像の src と安定IDを確認してください'}};
  return {ok:true,src};
}

/* ZIP を作るときの決まり（#119・#26 H-5）。ZIP64 は使わないので、件数・大きさは ZIP32 の範囲に収める */
export const ZIP_MAX_ENTRIES = 0xFFFF;        // 件数（16bit）
export const ZIP_MAX_BYTES = 0xFFFFFFFF;      // 1件の大きさ・位置・全体の大きさ（32bit）
export const ZIP_NAME_MAX_BYTES = 255;        // 名前の長さ（UTF-8 のバイト数。多くのファイルシステムの上限）
const zipErr = (code, message) => Object.assign(new Error(message), { code });
/** ZIP の中の名前として安全か。ダメなら理由（文字列）、良ければ null。
    取り出したときに別の場所へ書き込めないよう、1つのファイル名だけを許す（フォルダ・親フォルダ・ドライブ名は不可） */
export function zipNameProblem(name){
  if (typeof name !== 'string' || !name) return '名前が空です';
  if (/[\/\\:]/.test(name)) return 'フォルダの区切り（/ \\ :）は使えません';
  if (/[\u0000-\u001f\u007f]/.test(name)) return '制御文字は使えません';
  if (name === '.' || name === '..') return '. と .. は使えません';
  if (name !== name.trim()) return '前後の空白は使えません';
  if (new TextEncoder().encode(name).length > ZIP_NAME_MAX_BYTES) return `名前が長すぎます（UTF-8 で ${ZIP_NAME_MAX_BYTES} バイトまで）`;
  return null;
}
/** 無圧縮の ZIP を作る。files: [{name, data:Uint8Array}]。
    書き始める前に全部を確かめ、1件でもダメなら何も作らずに例外（code 付き）を投げる：
      BAD_ZIP_NAME（安全でない名前）・DUP_ZIP_NAME（重複。大文字小文字の違いだけも重複とみなす）・
      BAD_ZIP_DATA（中身が Uint8Array でない）・ZIP_TOO_LARGE（件数・大きさが ZIP32 に収まらない）
    名前は UTF-8 で書き、その印（汎用フラグの bit 11）を立てる（日本語の名前が文字化けしない） */
export function makeZip(files){
  if (!Array.isArray(files)) throw zipErr('BAD_ZIP_DATA', 'files は配列です');
  if (files.length > ZIP_MAX_ENTRIES) throw zipErr('ZIP_TOO_LARGE', `件数が多すぎます（${files.length}件。上限 ${ZIP_MAX_ENTRIES}）`);
  const enc = new TextEncoder(), seen = new Set();
  let total = 22, centralSize = 0;   // 末尾の記録（22バイト）から数える
  const names = files.map((f, k) => {
    const problem = zipNameProblem(f && f.name);
    if (problem) throw zipErr('BAD_ZIP_NAME', `${k + 1}件目の名前: ${problem}（${JSON.stringify(f && f.name)}）`);
    const key = f.name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw zipErr('DUP_ZIP_NAME', `名前が重複しています: ${f.name}`);
    seen.add(key);
    if (!(f.data instanceof Uint8Array)) throw zipErr('BAD_ZIP_DATA', `${k + 1}件目の中身が Uint8Array ではありません（${f.name}）`);
    const name = enc.encode(f.name);
    total += 30 + name.length + f.data.length + 46 + name.length;
    centralSize += 46 + name.length;
    if (f.data.length > ZIP_MAX_BYTES || total > ZIP_MAX_BYTES)
      throw zipErr('ZIP_TOO_LARGE', `ZIP が大きすぎます（${k + 1}件目の ${f.name} までで ${total} バイト。上限 ${ZIP_MAX_BYTES}）`);
    return name;
  });
  const UTF8 = 0x0800;
  const locals = [], central = [];
  let offset = 0;
  files.forEach((f, k) => {
    const name = names[k], crc = crc32(f.data), sz = f.data.length;
    const lh=new Uint8Array(30+name.length); const dv=new DataView(lh.buffer);
    dv.setUint32(0,0x04034b50,true); dv.setUint16(4,20,true); dv.setUint16(6,UTF8,true);
    dv.setUint16(8,0,true); dv.setUint16(10,0,true); dv.setUint16(12,0,true);
    dv.setUint32(14,crc,true); dv.setUint32(18,sz,true); dv.setUint32(22,sz,true);
    dv.setUint16(26,name.length,true); dv.setUint16(28,0,true);
    lh.set(name,30);
    locals.push(lh, f.data);

    const ch=new Uint8Array(46+name.length); const cv=new DataView(ch.buffer);
    cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,20,true);
    cv.setUint16(8,UTF8,true); cv.setUint16(10,0,true); cv.setUint16(12,0,true); cv.setUint16(14,0,true);
    cv.setUint32(16,crc,true); cv.setUint32(20,sz,true); cv.setUint32(24,sz,true);
    cv.setUint16(28,name.length,true); cv.setUint16(30,0,true); cv.setUint16(32,0,true);
    cv.setUint16(34,0,true); cv.setUint16(36,0,true); cv.setUint32(38,0,true);
    cv.setUint32(42,offset,true);
    ch.set(name,46);
    central.push(ch);
    offset += lh.length + sz;
  });
  const end=new Uint8Array(22); const ev=new DataView(end.buffer);
  ev.setUint32(0,0x06054b50,true); ev.setUint16(4,0,true); ev.setUint16(6,0,true);
  ev.setUint16(8,files.length,true); ev.setUint16(10,files.length,true);
  ev.setUint32(12,centralSize,true); ev.setUint32(16,offset,true); ev.setUint16(20,0,true);
  return new Blob([...locals, ...central, end], {type:'application/zip'});
}

export const GIF_PALETTE_MAX = 256; // 通常256色。透過時は色用255枠+透明1枠=256。
// paletteMapperが覚える箱の数の上限。色の空間を16×16×16＝4096箱に分ける。
// 1箱に覚えるのは候補の色（最大256色×4バイト）なので、覚える量は最大4MBで有界。
export const PALETTE_CACHE_MAX = 4096;
export const GIF_DIM_MAX = 65535; // GIFで表現できる各辺の上限（16bit）。総画素数等の上限は別途未解決。
// 箱の細かさ（各軸を 2^この数 に分ける）。箱の数（8^この数）が PALETTE_CACHE_MAX を超えないように決める。
const PALETTE_BOX_BITS = Math.floor(Math.log2(PALETTE_CACHE_MAX)/3);

function throwBadPaletteSize(param, gotDefault){
  throw Object.assign(new RangeError(`${param} は1〜${GIF_PALETTE_MAX}の整数で指定してください`), {
    code:'BAD_PALETTE_SIZE', hint:`${param} を1〜${GIF_PALETTE_MAX}の整数にするか、省略して既定値${gotDefault}を使ってください`
  });
}

export function medianCut(pixels, maxColors){
  // pixels: Uint8ClampedArray(RGBA) を間引いた [r,g,b] の配列
  // maxColors: 1〜256の整数を明示する。省略は受け付けず、重い分割の前に拒否する。
  if (!Number.isInteger(maxColors) || maxColors<1 || maxColors>GIF_PALETTE_MAX)
    throw Object.assign(new RangeError(`maxColors は1〜${GIF_PALETTE_MAX}の整数で指定してください`), {
      code:'BAD_PALETTE_SIZE', hint:`maxColors を1〜${GIF_PALETTE_MAX}の整数で明示してください`
    });
  let buckets=[pixels];
  while (buckets.length < maxColors){
    let bi=-1, best=-1;
    buckets.forEach((b,i)=>{
      if (b.length<2) return;
      let mn=[255,255,255], mx=[0,0,0];
      for(const p of b) for(let k=0;k<3;k++){ if(p[k]<mn[k])mn[k]=p[k]; if(p[k]>mx[k])mx[k]=p[k]; }
      const range=Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]);
      if (range>best){ best=range; bi=i; }
    });
    if (bi<0 || best<=0) break;
    const b=buckets[bi];
    let mn=[255,255,255], mx=[0,0,0];
    for(const p of b) for(let k=0;k<3;k++){ if(p[k]<mn[k])mn[k]=p[k]; if(p[k]>mx[k])mx[k]=p[k]; }
    const ch=[0,1,2].reduce((a,k)=> (mx[k]-mn[k])>(mx[a]-mn[a])?k:a, 0);
    b.sort((x,y)=>x[ch]-y[ch]);
    const half=b.length>>1;
    buckets.splice(bi,1, b.slice(0,half), b.slice(half));
  }
  return buckets.filter(b=>b.length).map(b=>{
    let r=0,g=0,bl=0;
    for(const p of b){ r+=p[0]; g+=p[1]; bl+=p[2]; }
    return [Math.round(r/b.length), Math.round(g/b.length), Math.round(bl/b.length)];
  });
}

// opts.max     使える色数の上限（透過GIFでは1枠を透明に譲るので255）
// opts.skipClear 透明な画素を標本から外す。透明部分の下の色に引きずられないため
// maxは1〜256の整数。省略時256。不正値は標本化の前にBAD_PALETTE_SIZEで拒否（丸めない）。
export function buildPalette(framesData, w, h, opts){
  const max = (opts == null || opts.max === undefined) ? GIF_PALETTE_MAX : opts.max;
  if (!Number.isInteger(max) || max<1 || max>GIF_PALETTE_MAX)
    throwBadPaletteSize('max', GIF_PALETTE_MAX);
  const skip = !!(opts && opts.skipClear);
  const sample=[];
  const stride = Math.max(1, Math.floor((w*h*framesData.length)/60000))*4;
  framesData.forEach(d=>{ for(let i=0;i<d.length;i+=stride){
    if (skip && d[i+3] < 128) continue;
    sample.push([d[i],d[i+1],d[i+2]]);
  } });
  const pal = medianCut(sample, max);
  while (pal.length<2) pal.push([0,0,0]);
  return pal;
}

export function paletteMapper(pal){
  // palは1〜256色の [r,g,b] 配列。範囲外は重い走査の前に拒否する。
  if (!Array.isArray(pal) || pal.length<1 || pal.length>GIF_PALETTE_MAX)
    throw Object.assign(new RangeError(`パレットは1〜${GIF_PALETTE_MAX}色の配列で指定してください`), {
      code:'BAD_PALETTE_SIZE', hint:`buildPalette の戻り値を使うか、1〜${GIF_PALETTE_MAX}件の [r,g,b] 配列を渡してください`
    });
  // 選ぶ色は「距離の2乗が一番小さい色。同じ距離なら番号の小さい色」。箱で探す道も、必ずこの答えになる。
  // 総当たり（元の探し方）。パレットや問いの値が 0〜255 の整数でないときは、こちらで答える。
  const scan=(r,g,b)=>{
    let bd=Infinity, idx=0;
    for(let i=0;i<pal.length;i++){
      const dr=r-pal[i][0], dg=g-pal[i][1], db=b-pal[i][2];
      const d=dr*dr+dg*dg+db*db;
      if(d<bd){ bd=d; idx=i; if(!d) break; }
    }
    return idx;
  };
  // 箱で探す道。写真のような絵ではほぼ毎画素が初めての色なので、色ごとに覚えるのではなく、
  // 色の空間を箱に分け、箱ごとに「箱の中のどの色にとっても一番近くなりうる色」だけを候補に残す
  // （箱への最短距離が、全色の「箱への最長距離」の最小値以下の色）。箱は初めて使うときに作る。
  // 同じ色が重なるときは番号の小さいほうしか選ばれないので、候補には先の1つだけ入れる。
  const BB=PALETTE_BOX_BITS, SH=8-BB, SPAN=(1<<SH)-1, AX=(1<<BB)-1;
  const uniq=[], seen=new Set();   // 重ならない色を [番号,r,g,b] で並べる
  let bytePal=true;
  for(let i=0;i<pal.length;i++){
    const c=pal[i];
    const r=c==null ? NaN : c[0], g=c==null ? NaN : c[1], b=c==null ? NaN : c[2];
    if (r!==(r&255) || g!==(g&255) || b!==(b&255)){ bytePal=false; break; }
    const key=(r<<16)|(g<<8)|b;
    if (!seen.has(key)){ seen.add(key); uniq.push(i, r, g, b); }
  }
  const far=(v,lo,hi)=>Math.max(v-lo, hi-v);
  const near=(v,lo,hi)=> v<lo ? lo-v : v>hi ? v-hi : 0;
  const boxStart=new Int32Array(1<<(3*BB)).fill(-1), boxEnd=new Int32Array(1<<(3*BB));
  let cand=new Uint8Array(4096), candLen=0, boxes=0;   // 候補を [番号,r,g,b] の4バイトずつ並べる
  const buildBox=bi=>{
    const r0=(bi>>(2*BB))<<SH, g0=((bi>>BB)&AX)<<SH, b0=(bi&AX)<<SH, r1=r0+SPAN, g1=g0+SPAN, b1=b0+SPAN;
    let limit=Infinity;
    for(let k=0;k<uniq.length;k+=4){
      const fr=far(uniq[k+1],r0,r1), fg=far(uniq[k+2],g0,g1), fb=far(uniq[k+3],b0,b1);
      limit=Math.min(limit, fr*fr+fg*fg+fb*fb);
    }
    if (cand.length < candLen+uniq.length){   // 1箱の候補は uniq.length バイトまでなので、全箱ぶんを超えては広げない
      const grown=new Uint8Array(Math.min(boxStart.length*uniq.length, Math.max(cand.length*2, candLen+uniq.length)));
      grown.set(cand.subarray(0,candLen)); cand=grown;
    }
    boxStart[bi]=candLen;
    for(let k=0;k<uniq.length;k+=4){
      const nr=near(uniq[k+1],r0,r1), ng=near(uniq[k+2],g0,g1), nb=near(uniq[k+3],b0,b1);
      if (nr*nr+ng*ng+nb*nb>limit) continue;
      cand[candLen++]=uniq[k]; cand[candLen++]=uniq[k+1]; cand[candLen++]=uniq[k+2]; cand[candLen++]=uniq[k+3];
    }
    boxEnd[bi]=candLen; boxes++;
    return boxStart[bi];
  };
  const boxed=(r,g,b)=>{
    const bi=((r>>SH)<<(2*BB))|((g>>SH)<<BB)|(b>>SH);
    let k=boxStart[bi]; if (k<0) k=buildBox(bi);
    let bd=Infinity, idx=0;
    for(const end=boxEnd[bi];k<end;k+=4){
      const dr=r-cand[k+1], dg=g-cand[k+2], db=b-cand[k+3];
      const d=dr*dr+dg*dg+db*db;
      if(d<bd){ bd=d; idx=cand[k]; if(!d) break; }
    }
    return idx;
  };
  const fn=(r,g,b)=> bytePal && r===(r&255) && g===(g&255) && b===(b&255) ? boxed(r,g,b) : scan(r,g,b);
  // 作った箱の数（PALETTE_CACHE_MAX まで）。箱は捨てないが、数に上限があるので覚える量は有界。
  fn.cache={ get size(){ return boxes; } };
  return fn;
}

// indices は 0〜255 の色番号（encodeGIF は Uint8Array で渡す。GIF の色は最大256なので必ず収まる）。
export function lzwEncode(indices, minCodeSize){
  const clear=1<<minCodeSize, end=clear+1;
  // 辞書は「前の並びの符号×256＋色」を番地にした表で、中身は続きの符号（0は未登録。符号は end+1 以上）。
  // 符号は4096未満なので番地は 4096×256 未満（2MB）。登録した番地を覚えておき、やり直しではそこだけ消す。
  const dict=new Uint16Array(4096*256), used=new Int32Array(4096);
  let nUsed=0, next=end+1, size=minCodeSize+1;
  const out=[]; let cur=0, bits=0;
  const push=code=>{
    cur |= code<<bits; bits += size;
    while(bits>=8){ out.push(cur&255); cur>>=8; bits-=8; }
  };
  const reset=()=>{ for(let k=0;k<nUsed;k++) dict[used[k]]=0; nUsed=0; next=end+1; size=minCodeSize+1; };
  push(clear); reset();
  let prev=indices[0];   // いまの並びの符号（1色だけの並びは色番号そのもの）
  for(let i=1;i<indices.length;i++){
    const c=indices[i], key=prev*256+c, hit=dict[key];
    if (hit) { prev=hit; continue; }
    push(prev);
    if (next < 4096){ used[nUsed++]=key; dict[key]=next++; if (next-1 === (1<<size) && size<12) size++; }
    else { push(clear); reset(); }
    prev=c;
  }
  push(prev);
  push(end);
  if (bits>0) out.push(cur&255);
  // 255バイトごとのサブブロックに分ける
  const blocks=[];
  for(let i=0;i<out.length;i+=255){
    const chunk=out.slice(i,i+255);
    blocks.push(chunk.length, ...chunk);
  }
  blocks.push(0);
  return blocks;
}

/* opts.transparent を立てると、alpha<128 の画素を透明として書く。
   GIF の透明は1bit（半透明は持てない）ので、縁は硬くなる。
   透明にする1色ぶんパレットを譲るので、色数は255までになる。 */
export function encodeGIF(frames, w, h, delayCs, opts){
  // 不正値は重いパレット化・画素走査の前に拒否し、0フレーム等の不正GIFを作らない。
  if (!Array.isArray(frames) || frames.length<1)
    throw Object.assign(new RangeError('frames は1件以上の配列で指定してください'), {
      code:'BAD_GIF_FRAMES', hint:'{data} を1件以上含む配列を渡してください'
    });
  if (!Number.isInteger(w) || w<1 || w>GIF_DIM_MAX || !Number.isInteger(h) || h<1 || h>GIF_DIM_MAX)
    throw Object.assign(new RangeError(`w/h は1〜${GIF_DIM_MAX}の整数で指定してください`), {
      code:'BAD_GIF_SIZE', hint:`w と h を1〜${GIF_DIM_MAX}の整数で指定してください（GIF形式で表現できる各辺の上限です）`
    });
  const expectLen=w*h*4;
  for(let fi=0;fi<frames.length;fi++){
    const d=frames[fi] && frames[fi].data;
    if (!d || d.length!==expectLen)
      throw Object.assign(new RangeError('frames の data 長が w/h と一致しません'), {
        code:'BAD_GIF_FRAMES', hint:'各 data は w*h*4 バイトの RGBA にしてください'
      });
  }
  const clear = !!(opts && opts.transparent);
  const base = buildPalette(frames.map(f=>f.data), w, h, clear ? { max:GIF_PALETTE_MAX-1, skipClear:true } : null);   // 透過は1枠を透明に使う
  if (base.length<1 || base.length>GIF_PALETTE_MAX)
    throw Object.assign(new RangeError(`パレットが1〜${GIF_PALETTE_MAX}色に収まりません`), {
      code:'BAD_PALETTE_SIZE', hint:`buildPalette の max を1〜${GIF_PALETTE_MAX}にしてください（透過時は${GIF_PALETTE_MAX-1}）`
    });
  const map = paletteMapper(base);
  // 透明にする枠を先頭に足す。実際の色は使われないので黒で埋める
  const pal = clear ? [[0,0,0], ...base] : base;
  const bytes=[];
  const push=(...b)=>bytes.push(...b);
  const short=v=>push(v&255,(v>>8)&255);

  'GIF89a'.split('').forEach(c=>push(c.charCodeAt(0)));
  short(w); short(h);
  let bitsPerPixel=1; while((1<<bitsPerPixel) < pal.length) bitsPerPixel++;
  const tableSize = 1<<bitsPerPixel;
  push(0x80 | ((bitsPerPixel-1)<<4) | (bitsPerPixel-1), 0, 0);
  for(let i=0;i<tableSize;i++){ const c=pal[i]||[0,0,0]; push(c[0],c[1],c[2]); }

  // ループ用の拡張ブロック
  push(0x21,0xFF,11);
  'NETSCAPE2.0'.split('').forEach(c=>push(c.charCodeAt(0)));
  push(3,1,0,0,0);

  frames.forEach(f=>{
    // 上位から 予約3 / 処理方法3 / 入力待ち1 / 透明フラグ1
    // 透過ありは「背景に戻す」(2)。戻さないと前のコマが透明部分から透けて残る
    push(0x21,0xF9,4, clear ? 0x09 : 0x04); short(delayCs); push(0,0);
    push(0x2C); short(0); short(0); short(w); short(h); push(0);
    // 隣の画素と同じ色が続くことが多いので、直前の色の答えを使い回す（map は同じ色に同じ答えを返す）
    const d=f.data, idx=new Uint8Array(w*h), shift=clear ? 1 : 0;
    let pr=-1, pg=-1, pb=-1, pi=0;
    for(let i=0,p=0;i<idx.length;i++,p+=4){
      if (clear && d[p+3] < 128){ idx[i]=0; continue; }
      const r=d[p], g=d[p+1], b=d[p+2];
      if (r!==pr || g!==pg || b!==pb){ pr=r; pg=g; pb=b; pi=map(r,g,b)+shift; }
      idx[i]=pi;
    }
    const mcs=Math.max(2,bitsPerPixel);
    push(mcs);
    // Compressed frames can exceed the engine's function-argument limit.
    // Append bytes without spreading them into a call; GIF block order is unchanged.
    for (const byte of lzwEncode(idx, mcs)) bytes.push(byte);
  });
  push(0x3B);
  return new Blob([new Uint8Array(bytes)], {type:'image/gif'});
}


/* ---- ページ座標との相互変換（page = {W,H,margin,top,bottom}） ---- */
// page.top は見出し帯、page.bottom はクレジット帯の高さ。指定が無ければ 0（＝従来どおり上下対称の余白）。
// 裁ち落とし（bleed）のコマはページ全面を使う決まりなので、帯の影響を受けない
export function toPage(poly, bleed, page){
  const { W, H, margin: m } = page;
  if (bleed) return poly.map(([x,y]) => [x*W, y*H]);
  const t = m + (page.top || 0);
  const b = m + (page.bottom || 0);          // クレジット帯も対称に詰める
  return poly.map(([x,y]) => [ m + x*(W-2*m), t + y*(H-t-b) ]);
}
export function fromPage(x, y, bleed, page){
  const { W, H, margin: m } = page;
  if (bleed) return [x/W, y/H];
  const t = m + (page.top || 0);
  const b = m + (page.bottom || 0);
  const ww = W-2*m, hh = H-t-b;
  // M-30: 潰れた紙面（余白が幅・高さ以上）では割らない。呼び出し側は NaN で弾く
  if (!(ww > 0) || !(hh > 0)) return [NaN, NaN];
  return [(x-m)/ww, (y-t)/hh];
}

/** 見出し帯の高さ。判型が変わっても見た目の比率が保たれるよう、ページ高さの割合で決める
    lines は帯の行数（見出し行＋作者行で最大2）。省略時は1行ぶんで従来どおり */
export const TITLE_BAND_RATIO = 0.06;
export function titleBandHeight(H, lines){ const n = lines === 2 ? 2 : 1; return Math.round(H * TITLE_BAND_RATIO * n); }
/** 見出し帯の行数。見出し行と作者行を数える（どちらも空なら0＝帯なし） */
export function titleBandLines(title, author){
  return (String(title || '').trim() ? 1 : 0) + (String(author || '').trim() ? 1 : 0);
}
/** 作りかけの作品（コマとの間を持たないページ）に入れる値。以前の帯と同じ高さになる（#164） */
export const LEGACY_TITLE_SPACE = 100;
/** 作業ファイル（保存・ブラウザ保存・CLI/MCP の作業ファイル）の形式の版。読み込みは古い版も読む。
    3：作者名の大きさの単位を変えた／4：ページの要素配列 elements（Phase 5）／5：人形の体の回転の中心を腰からへそへ（#167）／
    6：人形を3Dにした（版5までの2Dの人形は、開くときに3Dの立ちポーズの人形に置き換える：figureFrom2d） */
export const WORK_FORMAT_VERSION = 6;
/** 見出し帯の中の並び（#164。決定 2026-09-27）。見出し・作者名の中心の y と、帯の高さ（コマが下がるぶん）。
    以前は帯を「ページの高さの 6% × 行数」で固定し、その真ん中に文字を並べていた。
    ・見出しと作者の間（titleGap）：以前の間（見出しの中心から作者の中心まで）に対する %。見出しの位置はそのままで、作者名が動く
    ・コマとの間（titleSpace）：以前の帯で、文字の下に残っていた空きに対する %。上の空きはそのまま
    どちらも 100 なら以前とまったく同じ。文字の大きさの基準（1行ぶんの帯）は変えないので、帯を詰めても文字は小さくならない。
    fitted を渡すと、幅に合わせて縮めた実際の大きさで並びを出す（描くとき。帯の高さは渡さないときの値を使う） */
export function titleBandLayout(H, margin, page, fitted){
  const pg = page || {};
  const hasT = !!String(pg.title || '').trim(), hasA = !!String(pg.author || '').trim();
  const lines = (hasT ? 1 : 0) + (hasA ? 1 : 0);
  if (!lines) return null;
  const bandL = titleBandHeight(H, lines), rowH = bandL / lines;
  const tS = fitted && fitted.t != null ? fitted.t : Math.round(rowH * clampTitleSize(pg.titleSize) / 100);
  const aS = fitted && fitted.a != null ? fitted.a : Math.round(rowH * clampAuthorSize(pg.authorSize) / 100);
  const gapK = clampRange('titleGap', pg.titleGap) / 100, spaceK = clampRange('titleSpace', pg.titleSpace) / 100;
  const cy = margin + bandL / 2;
  let tY = null, aY = null, textBottom, below;
  if (hasT && hasA){
    // 以前の間：字が上下でぶつからない距離を下限に、1行ぶんまで
    const gapL = Math.min(rowH, Math.max(rowH / 2, tS * 0.25 + aS * 0.75));
    tY = cy - gapL / 2; aY = tY + gapL * gapK;
    textBottom = aY + aS / 2; below = Math.max(0, margin + bandL - (cy + gapL / 2 + aS / 2));
  } else {
    const S = hasT ? tS : aS;
    if (hasT) tY = cy; else aY = cy;
    textBottom = cy + S / 2; below = Math.max(0, bandL / 2 - S / 2);
  }
  const band = (gapK === 1 && spaceK === 1) ? bandL : Math.max(0, Math.round(textBottom + below * spaceK - margin));
  return { band, tY, aY, tS, aS };
}
/** 見出しと作者名の最小のすき間（px）。作者名の字の大きさの 0.12 倍（四捨五入）、ただし 6px 以上 */
export function titleMinGap(aS){ return Math.max(6, Math.round(aS * 0.12)); }
/** 見出し帯の中で、見出しと作者名の間に最小のすき間（空白の行）を空ける y を決める。
    tInk・aInk は pos.tY・pos.aY に描いたときに字の画素がかかる行（{top, bot}。両端を含む）。
    動かすのは整数の行だけ（小数部が同じなら字の画素の形も同じなので、測った行がそのまま当たる）。
    帯の高さ（コマの位置）は変えない。すき間が足りていれば元の位置のまま。足りなければ、まず見出しを帯の上の空きへ上げ、
    それでも足りない分だけ作者名を下げる（作者名とコマの間を残す。#355）。fits は2行の字と最小のすき間が帯の行に収まるか */
export function fitTitleRows(band, margin, pos, tInk, aInk){
  const minGap = titleMinGap(pos.aS);
  const top = Math.ceil(margin), bot = Math.floor(margin + band) - 1;
  const fits = (tInk.bot - tInk.top + 1) + minGap + (aInk.bot - aInk.top + 1) <= bot - top + 1;
  const need = minGap - (aInk.top - tInk.bot - 1);
  let up = 0, down = 0;
  if (need > 0){
    up = Math.min(need, Math.max(0, tInk.top - top));
    down = need - up;
    const over = aInk.bot + down - bot;   // 作者名が帯の下端を超える分は、2行とも上げる（収まるときは起きない）
    if (over > 0){ const k = Math.min(over, Math.max(0, tInk.top - up - top)); up += k; down -= k; }
    const under = top - (tInk.top - up);   // 書体によっては、もとの位置で見出しが帯の上に出ている。動かすときは2行とも帯の中へ下げる
    if (under > 0){ const k = Math.min(under, Math.max(0, bot - (aInk.bot + down))); up -= k; down += k; }
  }
  return { tY: pos.tY - up, aY: pos.aY + down, minGap, fits };
}

/** クレジットの大きさ（クレジット帯の高さに対する %）。以前は 62% で固定（#164 で欄を足した） */
export const DEFAULT_CREDIT_SIZE = RANGES.creditSize.def;
/** クレジット帯の高さ。見出しより控えめ（既定 3.5%）。判型が変わっても比率で保つ */
export const CREDIT_BAND_RATIO = 0.035;
export function creditBandHeight(H){ return Math.round(H * CREDIT_BAND_RATIO); }

/* コマ割り座標のJSON（案1・#54 第4⑦）。画像素材・吹き出し・見出し・クレジットは含めず、
   レイアウトだけを機械可読に出す。poly は正規化座標(0〜1)そのまま。no は読み順（panels の順）。
   決定的：同じ入力から同じ文字列になる（タイムスタンプ等は入れない）。
   AIにPNGと一緒に渡して「このコマ割りで漫画を作って」と指示したり、Canvaでフレームを
   手動配置するときの寸法・位置の計算根拠に使う */
/** コマの名前（#151）。空なら「コマ N」（読み順の番号）で呼ぶ。表示と指示のための呼び名で、コマの id と読み順は変えない */
export const PANEL_NAME_MAX = 40;
const PANEL_NAME_CTRL = /[\u0000-\u001f\u007f]/;
/** 名前を整える（保存済みの作品を開くとき用。断らずに直す）。
 * 文字列でなければ空。制御文字（改行を含む）は空白にし、前後の空白を除き、上限の文字数で切る */
export function normalizePanelName(v){
  if (typeof v !== 'string') return '';
  return [...v.replace(new RegExp(PANEL_NAME_CTRL.source, 'g'), ' ').trim()].slice(0, PANEL_NAME_MAX).join('');
}
/** API・仕様で渡された名前の問題を返す（問題が無ければ null）。null・空文字は「名前を消す」として受け付ける。
 *  吹き出しの話し手（speaker）も同じ決まり。k は文に出す項目名 */
export function panelNameProblem(v, k = 'name'){
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return `${k} は文字列です`;
  if (PANEL_NAME_CTRL.test(v)) return `${k} に改行や制御文字は入れられません`;
  if ([...v.trim()].length > PANEL_NAME_MAX) return `${k} は${PANEL_NAME_MAX}文字までです`;
  return null;
}

/* ---- 演出意図（docs/intent/design.md）。コマごとの「どう見せるか」を決まった項目で持つ。
   保存する値は英字の識別子。5つの項目はどれも省ける。全部が空なら intent そのものを持たない ---- */
/** 選択式の3項目。[値, 画面の言葉, 英語, 専門用語の補足, 定義]。AI への指示文と describe もこの表から作る */
export const INTENT_CHOICES = {
  kind: [
    ['establish', '状況', 'Setting', '状況提示', '場所・時間・その場にいる人を見せる'],
    ['talk', '会話', 'Dialogue', '', 'やりとりを見せる'],
    ['action', '動き', 'Action', 'アクション', '体の動き・出来事を見せる'],
    ['feel', '心情', 'Feeling', 'リアクション', '表情・反応・内面・独白を見せる'],
    ['punch', '見せ場', 'Highlight', '山場・オチ', '山場・オチ'],
  ],
  size: [
    ['wide', '引き', 'Wide', 'ロングショット・遠景', '人物が小さいか居なくて、背景や場が主役'],
    ['full', '全身', 'Full body', 'フルショット', '頭から足まで入る'],
    ['waist-up', '腰から上', 'Waist up', 'ウエストショット', '腰から上が入る'],
    ['bust-up', '胸から上', 'Bust up', 'バストショット', '胸から上が入る'],
    ['face', '顔', 'Face', 'クローズアップ', '顔の寄り'],
    ['hand', '手', 'Hand', '', '手元だけ'],
    ['foot', '足', 'Foot', '', '足元だけ'],
    ['part', '体の一部', 'Part', '', '手・足のほかの一部や、物'],
  ],
  angle: [
    ['neutral', '水平', 'Eye level', '目線・アイレベル', '目の高さでまっすぐ見る'],
    ['low', '見上げる', 'From below', 'アオリ・ローアングル', '下から見上げる'],
    ['high', '見下ろす', 'From above', '俯瞰・ハイアングル', '上から見下ろす。真上からも含む'],
    ['dutch', '傾ける', 'Tilted', 'ダッチアングル', '画面を傾ける'],
  ],
};
export const INTENT_FIELDS = ['kind', 'size', 'angle', 'who', 'note'];
/* ---- 名前を揃える（台詞の話し手の直しの続き）。AI があらすじの「ミナト」を「Minato」と書いたとき、あらすじや作品にある名前の書き方に戻す。
   かなの名前をローマ字（訓令式に近い1通り）に直し、両方の書き方の揺れ（sh/sy・ch/ty・j/zy・tsu/tu・fu/hu・長音・ō）を畳んで比べる。
   漢字の名前は読みが分からないので比べない。ローマ字の名前を推測でかなに直すことはしない（揃える先が無ければ触らない） ---- */
const KANA_HIRA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
const KANA_ROMA = (() => { const m = { 'ん':'n' }; let i = 0;
  for (const c of ['', 'k', 's', 't', 'n', 'h', 'm', 'y', 'r', 'w', 'g', 'z', 'd', 'b', 'p'])
    for (const v of c === 'y' ? 'auo' : c === 'w' ? 'ao' : 'aiueo') m[KANA_HIRA[i++]] = c === 'w' && v === 'o' ? 'o' : c + v;
  return m; })();
/** 比べるための読みの鍵（かな・ローマ字のどちらからでも同じ鍵）。漢字などが残れば ''（比べない） */
export function nameKey(s){
  let r = '';
  for (const ch0 of String(s).normalize('NFKC')){
    const n = ch0.charCodeAt(0), ch = n >= 0x30a1 && n <= 0x30f6 ? String.fromCharCode(n - 0x60) : ch0;   // カタカナはひらがなにして引く
    const sm = 'ゃゅょぁぃぅぇぉ'.indexOf(ch);
    if (sm >= 0) r = sm < 3 ? r.replace(/i$/, '') + 'y' + 'auo'[sm] : r.replace(/[aiueo]$/, '') + 'aiueo'[sm - 3];   // き＋ゃ → kya、て＋ぃ → ti
    else r += ch === 'っ' ? '@' : ch === 'ー' ? '' : (KANA_ROMA[ch] || ch);
  }
  r = r.replace(/@(.)/g, '$1$1').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/[^a-z \u00b7\u30fb'’.-]/.test(r)) return '';
  return r.replace(/[^a-z]/g, '').replace(/sh/g, 'sy').replace(/ch/g, 'ty').replace(/jy?/g, 'zy').replace(/ts/g, 't').replace(/f/g, 'h')
    .replace(/([stz])yi/g, '$1i').replace(/d([iu])/g, 'z$1').replace(/m(?=[bp])/g, 'n')
    .replace(/oh(?![aiueo])/g, 'o').replace(/([aiueo])\1/g, '$1').replace(/ou/g, 'o');
}
/** AI が返した名前を、候補（あらすじ・作品にある、かなを含む名前）の書き方に揃える。
 *  そのままの書き方が候補にあれば触らない。読みが同じ候補がちょうど1つのときだけ置き換える（2つ以上なら決めない） */
export function alignName(name, candidates){
  if (candidates.includes(name)) return name;
  const k = nameKey(name), hit = k ? [...new Set(candidates.filter(c => nameKey(c) === k))] : [];
  return hit.length === 1 ? hit[0] : name;
}
// 吹き出しの話し手（speaker）。名前1つ。吹き出しの中には描かない
export const SPEAKER_HINT = `話し手の名前1つです（${PANEL_NAME_MAX}文字まで・改行なし）。吹き出しの中には描きません。空文字か null で消す`;
export const INTENT_WHO_MAX = 8;        // 登場人物は8人まで。1人の名前はコマの呼び名と同じ決まり（PANEL_NAME_MAX・改行なし）
export const INTENT_NOTE_MAX = 200;     // 注記は 200 文字まで。改行できる
export const intentValues = f => INTENT_CHOICES[f].map(c => c[0]);
const INTENT_PICKS = ['kind', 'size', 'angle'];
const intentObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const intentAllowed = f => `使えるのは ${intentValues(f).join(', ')}（null で消す）`;
/** 登場人物を整える：前後の空白を除き、空を外し、同じ名前は1つにまとめる（形は検査済みのこと） */
const intentWhoList = v => [...new Set(v.map(s => s.trim()).filter(Boolean))];

/** 1項目の形の問題（無ければ null）。null・空は「その項目を消す」として受け付ける。
 *  選択肢に無い識別子は形の問題ではない（命令では前の値を残し、読み込みでは空にする。§6.3） */
function intentFieldProblem(f, v){
  if (v === undefined || v === null) return null;
  if (INTENT_PICKS.includes(f))
    return typeof v === 'string' ? null : { code:'BAD_INTENT', message:`intent.${f} は文字列か null です`, hint:intentAllowed(f) };
  if (f === 'who'){
    const hint = `名前の配列です（${INTENT_WHO_MAX}人まで・1人 ${PANEL_NAME_MAX} 文字まで・改行なし）。[] か null で消す`;
    if (!Array.isArray(v) || v.some(s => typeof s !== 'string')) return { code:'BAD_INTENT_WHO', message:'intent.who は名前（文字列）の配列です', hint };
    if (v.some(s => PANEL_NAME_CTRL.test(s))) return { code:'BAD_INTENT_WHO', message:'intent.who の名前に改行や制御文字は入れられません', hint };
    if (v.some(s => [...s.trim()].length > PANEL_NAME_MAX)) return { code:'BAD_INTENT_WHO', message:`intent.who の名前は ${PANEL_NAME_MAX} 文字までです`, hint };
    const n = intentWhoList(v).length;
    if (n > INTENT_WHO_MAX) return { code:'BAD_INTENT_WHO', message:`intent.who は ${INTENT_WHO_MAX} 人までです（${n} 人）`, hint };
    return null;
  }
  const hint = `選択肢で表せない見せ方の補足です（${INTENT_NOTE_MAX} 文字まで・改行できる）。空文字か null で消す`;
  if (typeof v !== 'string') return { code:'BAD_INTENT_NOTE', message:'intent.note は文字列です', hint };
  if ([...v.trim()].length > INTENT_NOTE_MAX) return { code:'BAD_INTENT_NOTE', message:`intent.note は ${INTENT_NOTE_MAX} 文字までです（${[...v.trim()].length} 文字）`, hint };
  return null;
}

/** 命令に渡された intent の形の問題を返す（無ければ null）。形が違えば命令全体を断る（何も変えない）。
 *  undefined は「渡していない」、null は「全部消す」 */
export function intentShapeProblem(v){
  if (v === undefined || v === null) return null;
  if (!intentObj(v)) return { code:'BAD_INTENT', message:'intent はオブジェクトか null です', hint:`{${INTENT_FIELDS.join(', ')}} のうち変えたい項目だけ渡します。null で全部消す` };
  const extra = Object.keys(v).filter(k => !INTENT_FIELDS.includes(k));
  if (extra.length) return { code:'BAD_INTENT', message:`intent に知らない項目があります: ${extra.join(', ')}`, hint:`使える項目は ${INTENT_FIELDS.join(', ')}` };
  for (const f of INTENT_FIELDS){ const p = intentFieldProblem(f, v[f]); if (p) return p; }
  return null;
}

/** 形を検査済みの intent を前の値に重ねる。戻り値 { intent: 次の値（空なら undefined）, warnings }。
 *  replace:false（setPanel・applyPlan）は渡した項目だけ変える。replace:true（applySpec）は渡した項目だけを持つ（宣言的）。
 *  どちらも、選択肢に無い識別子はその項目だけ書かず、前の値を残して INTENT_VALUE_REJECTED を返す（§6.3） */
export function mergeIntent(prev, input, { replace = false, path = 'intent' } = {}){
  const before = intentObj(prev) ? prev : {};
  if (input === null) return { intent:undefined, warnings:[] };
  const next = replace ? {} : { ...before };
  const warnings = [];
  for (const f of INTENT_FIELDS){
    const v = input[f];
    if (v === undefined) continue;
    delete next[f];
    if (v === null) continue;
    if (INTENT_PICKS.includes(f)){
      const s = v.trim();
      if (!s) continue;
      if (intentValues(f).includes(s)) next[f] = s;
      else {
        if (before[f] !== undefined) next[f] = before[f];
        warnings.push({ code:'INTENT_VALUE_REJECTED', path:`${path}.${f}`, value:v, allowed:intentValues(f), kept:before[f] ?? null,
          message:`intent.${f} の ${JSON.stringify(v)} は選択肢にありません。${before[f] !== undefined ? `前の値（${before[f]}）を残しました` : '空のままにしました'}` });
      }
    } else if (f === 'who'){ const w = intentWhoList(v); if (w.length) next.who = w; }
    else { const s = v.trim(); if (s) next.note = s; }
  }
  return { intent: Object.keys(next).length ? INTENT_FIELDS.reduce((o, f) => (next[f] !== undefined ? { ...o, [f]:next[f] } : o), {}) : undefined, warnings };
}

/** 項目ごとに分けて検査し、通らない項目だけ外す。戻り値 { ok: 通る項目だけの入力, warnings }。ai は AI の案（下の2つ） */
function intentSplit(v, path, ai){
  if (v == null) return { ok:v, warnings:[] };
  const ok = {}, bad = [];
  if (!intentObj(v)) bad.push({ field:'intent', value:v, code:'BAD_INTENT' });
  else {
    for (const k of Object.keys(v)) if (!INTENT_FIELDS.includes(k)) bad.push({ field:k, value:v[k], code:'BAD_INTENT' });
    for (const f of INTENT_FIELDS){
      if (v[f] === undefined) continue;
      const p = intentFieldProblem(f, v[f]);
      if (p) bad.push({ field:f, value:v[f], code:p.code });
      else if (INTENT_PICKS.includes(f) && typeof v[f] === 'string' && v[f].trim() && !intentValues(f).includes(v[f].trim())) bad.push({ field:f, value:v[f] });
      else ok[f] = v[f];
    }
  }
  const warnings = bad.map(b => { const at = b.field === 'intent' ? 'intent' : 'intent.' + b.field, why = b.code || '選択肢にない値';
    return { code:ai ? 'INTENT_VALUE_REJECTED' : 'INTENT_VALUE_DROPPED', path:b.field === 'intent' ? path : `${path}.${b.field}`, value:b.value,
      ...(!ai ? {} : b.code ? { reason:b.code } : { allowed:intentValues(b.field) }),
      message:ai ? `AI の案の ${at} を外しました（${why}）。前の値が残ります` : `${at} を読めなかったので空にしました（${why}）` }; });
  return { ok:Object.keys(ok).length ? ok : undefined, warnings };
}

/** 保存ファイルを読み込むとき用。断らずに、問題のある項目だけ空にする（途中で切らない）。
 *  戻り値 { intent: 整えた値（空なら undefined）, warnings: INTENT_VALUE_DROPPED の一覧 } */
export function normalizeIntent(v, path = 'intent'){
  const s = intentSplit(v, path);
  return { intent: s.ok ? mergeIntent({}, s.ok).intent : undefined, warnings:s.warnings };
}

/** AI が返した案の intent を整える（S3 の plan・build、テーマから組み立てる構成）。断らない。
 *  形の違う項目・選択肢に無い識別子は、途中で切らずにその項目ごと外す（＝渡していない扱いで、書くときに前の値が残る）。
 *  戻り値 { intent: 外したあとの入力（無ければ undefined。null は「全部消す」のまま）, warnings: INTENT_VALUE_REJECTED の一覧 } */
export function intentFromAI(v, path = 'intent'){
  const s = intentSplit(v, path, true);
  return { intent:s.ok, warnings:s.warnings };
}

/** mergeIntent の結果をコマに書き（空なら消す）、警告を warnings に足す。prev を省くとコマの今の値に重ねる */
export function setIntent(target, input, warnings, { prev = target.intent, ...opt } = {}){
  const r = mergeIntent(prev, input, opt);
  if (r.intent) target.intent = r.intent; else delete target.intent;
  warnings.push(...r.warnings);
}

export function layoutPlanJson(panels, page){
  const p = page || {};
  const out = {
    shape: p.shape,
    W: p.W, H: p.H,
    margin: p.margin,
    top: p.top, bottom: p.bottom,
    rtl: p.rtl !== false,
    panels: (panels || []).map((pan, i) => ({
      no: i + 1,
      id: pan.id,
      ...(normalizePanelName(pan.name) ? { name: normalizePanelName(pan.name) } : {}),
      ...(intentObj(pan.intent) ? { intent: { ...pan.intent } } : {}),   // 演出意図（機械が読む用。docs/intent/design.md §7）
      poly: (pan.poly || []).map(pt => [pt[0], pt[1]]),
      bleed: !!pan.bleed
    }))
  };
  return JSON.stringify(out, null, 2);
}

/** 紙面左下に出すクレジットの既定文字列。仕様に無ければこれへ戻す */
export const DEFAULT_CREDIT = '＠Komacut';
/** 見出しの既定書体・大きさ（帯の高さに対する百分率） */
export const DEFAULT_TITLE_FONT = 'mincho';
export const DEFAULT_TITLE_SIZE = RANGES.titleSize.def;
export const MIN_TITLE_SIZE = RANGES.titleSize.min;
export const MAX_TITLE_SIZE = RANGES.titleSize.max;
/** 見出しの大きさを範囲（RANGES.titleSize）に丸める。数値でなければ既定へ */
export function clampTitleSize(v){
  const n = Math.round(+v);
  return Number.isFinite(n) ? Math.max(MIN_TITLE_SIZE, Math.min(MAX_TITLE_SIZE, n)) : DEFAULT_TITLE_SIZE;
}
/** 見出しの書体 id を検証して返す。未知なら既定へ */
export function resolveTitleFont(v){
  return FONTS.some(f => f[0] === v) ? v : DEFAULT_TITLE_FONT;
}
/** 作者名の既定書体・大きさ。大きさは**作者行の帯の高さ（rowH）に対する百分率**で、
    見出しの大きさ(titleSize)とは独立。既定55は新しい意味での55%。 */
export const DEFAULT_AUTHOR_FONT = 'sans';
export const DEFAULT_AUTHOR_SIZE = RANGES.authorSize.def;
/** 作者名の書体 id を検証して返す。未知なら既定へ */
export function resolveAuthorFont(v){
  return FONTS.some(f => f[0] === v) ? v : DEFAULT_AUTHOR_FONT;
}
/** 作者名の大きさを範囲（RANGES.authorSize）に丸める。数値でなければ既定へ */
export function clampAuthorSize(v){
  const n = Math.round(+v);
  return Number.isFinite(n) ? Math.max(RANGES.authorSize.min, Math.min(RANGES.authorSize.max, n)) : DEFAULT_AUTHOR_SIZE;
}
/** 旧データの authorSize を新しい意味へ1回だけ変換する。
    旧: 作者px = rowH*(titleSize/100)*(old/100)、新: 作者px = rowH*(new/100)。
    同じ大きさにするには new = titleSize*old/100。titleSize も clamp してから使う。
    端は 30〜100 に丸めるため、titleSize が小さいときは旧より大きくなる端点がある */
export function migrateAuthorSize(oldAuthorSize, titleSize){
  const ts = clampTitleSize(titleSize);
  const num = Number(oldAuthorSize);
  const old = Number.isFinite(num) ? Math.round(num) : DEFAULT_AUTHOR_SIZE;
  return clampAuthorSize(Math.round(ts * old / 100));
}

/* 画像層の拡大率（%）。ホイールとスライダーで共通の上下限 */
export const IMAGE_SCALE_MIN = RANGES.imageScale.min, IMAGE_SCALE_MAX = RANGES.imageScale.max;
/** 画像の拡大率を範囲（RANGES.imageScale）に丸める。数値でなければ既定の100へ */
export function clampImageScale(v){ return clampRange('imageScale', v); }
/** 2本指の操作（拡大・縮小と移動）のあとの、紙面の見え方 {zoom, px, py}。
    start … 始めたときの {fingers:[[x,y],[x,y]], center:[x,y]（紙面の中心）, zoom, px, py}。座標はどれも画面のpx。
    2本の指の真ん中にあった紙面の点が、いまの真ん中に来るようにする。
    動いた量を足し込むのではなく毎回「開始時点」から計算するので、誤差が積もらない */
export function pinchView(start, fingers, min, max){
  const mid = ([a, b]) => [(a[0]+b[0])/2, (a[1]+b[1])/2], dist = ([a, b]) => Math.hypot(a[0]-b[0], a[1]-b[1]);
  const zoom = Math.min(max, Math.max(min, start.zoom * Math.max(1, dist(fingers)) / Math.max(1, dist(start.fingers))));
  const ratio = zoom / start.zoom, m0 = mid(start.fingers), m1 = mid(fingers);
  const shift = i => (m1[i]-m0[i]) + (m0[i]-start.center[i]) * (1-ratio);
  return { zoom, px:start.px + shift(0), py:start.py + shift(1) };
}

/** ミゾを入れる。横向きの辺（段の境目・斜めも含む）は段間 tier、ほかはコマ間 gutter。
    外枠（余白の内側の上下・断ち切りの外）に乗った辺はコマ間のまま。tier が無ければ全部コマ間 */
export function gapInset(poly, gutter, tier, page){
  if (tier == null || tier === gutter) return insetPolygon(poly, gutter/2);
  const t = page.margin + (page.top || 0) + .5, b = page.H - page.margin - (page.bottom || 0) - .5;
  return insetPolygon(poly, gutter/2, (a, c) => Math.abs(c[1]-a[1]) < Math.abs(c[0]-a[0]) && Math.max(a[1], c[1]) > t && Math.min(a[1], c[1]) < b ? tier/2 : gutter/2);
}

/** 描画に使う実際のコマ形状（ミゾを適用したもの）。潰れていれば null */
export function panelShapeOf(panel, page, gutter, tier){
  const pg = toPage(panel.poly, panel.bleed, page);
  const s = gapInset(pg, gutter, tier, page);
  return polyArea(s) > 16 ? s : null;
}

/* =========================================================================
   動くコマ（#183）：書き出した HTML の中で、読む人がコマの枠を動かす
   コマの割り付けの形（ミゾを入れる前。ページ座標）の頂点を、近いもの同士で1つの点にまとめる
   （編集画面の buildRig と同じ考え方）。点は次の決まりで動く：
   ・外枠（余白の内側。断ち切りのコマはページの縁）に乗った点は、その縁の上だけを動く。外枠の角の点は動かない
   ・ほかのコマの辺の途中に乗った点（T字の合わせ目）は、その辺の上だけを動き、辺の端が動いたらついていく
   ・動かすとコマがねじれる・小さくなりすぎるときは、その動きを断る（読む人が壊せない）
   書き出した HTML でも同じ関数を使う（core を丸ごと入れる）。どれも DOM に触れない
   ========================================================================= */
const movT = (a, b, p) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy; return l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; };
const movClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** 多角形の辺どうしが交わっていないか（隣り合う辺は見ない） */
export function polySimple(p){
  const n = p.length, cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const hit = (a, b, c, d) => { const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d); return d1 * d2 < 0 && d3 * d4 < 0; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++){
    if (j === i + 1 || (i === 0 && j === n - 1)) continue;
    if (hit(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return false;
  }
  return true;
}
/** 動かせる点の組み立て。cells はコマごとの割り付けの形、boxes はコマごとの外枠 {x0,y0,x1,y1}、page は {W,H} */
export function movingRig(cells, boxes, page){
  const eps = Math.max(page.W, page.H) * .02, tol = eps / 2, nodes = [];
  cells.forEach((poly, pi) => poly.forEach((pt, vi) => {
    let k = nodes.findIndex(n => Math.hypot(n.x - pt[0], n.y - pt[1]) < eps);
    if (k < 0){ nodes.push({ x:pt[0], y:pt[1], refs:[] }); k = nodes.length - 1; }
    nodes[k].refs.push({ pi, vi });
  }));
  for (const n of nodes){
    const b = boxes[n.refs[0].pi];
    n.lockX = Math.abs(n.x - b.x0) < tol || Math.abs(n.x - b.x1) < tol;   // 左右の縁の上：縦にだけ動く
    n.lockY = Math.abs(n.y - b.y0) < tol || Math.abs(n.y - b.y1) < tol;   // 上下の縁の上：横にだけ動く
    if (n.lockX && n.lockY) continue;
    for (let pi = 0; pi < cells.length && !n.on; pi++){
      if (n.refs.some(r => r.pi === pi)) continue;
      const poly = cells[pi];
      for (let vi = 0; vi < poly.length; vi++){
        const a = poly[vi], c = poly[(vi + 1) % poly.length], t = movT(a, c, [n.x, n.y]);
        const q = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t];
        if (t > .02 && t < .98 && Math.hypot(q[0] - n.x, q[1] - n.y) < tol){ n.on = { pi, vi, t }; break; }
      }
    }
  }
  return { cells:cells.map(p => p.map(q => q.slice())), nodes };
}
/** 点 ni を (x, y) へ動かした新しい状態（{cells, nodes}）。動かせない・形が壊れるなら null。元の状態は変えない */
export function movingMove(st, ni, x, y, boxes, page){
  const n0 = st.nodes[ni];
  if (!n0 || (n0.lockX && n0.lockY) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const nodes = st.nodes.map(m => ({ ...m, ...(m.on ? { on:{ ...m.on } } : {}) })), n = nodes[ni];
  const cells = st.cells.map(p => p.map(q => q.slice())), b = boxes[n.refs[0].pi];
  let nx = n.lockX ? n.x : movClamp(x, b.x0, b.x1), ny = n.lockY ? n.y : movClamp(y, b.y0, b.y1);
  if (n.on){   // T字：辺の上へ写す（端に寄りすぎない）
    const e = cells[n.on.pi], a = e[n.on.vi], c = e[(n.on.vi + 1) % e.length], t = movClamp(movT(a, c, [nx, ny]), .05, .95);
    nx = a[0] + (c[0] - a[0]) * t; ny = a[1] + (c[1] - a[1]) * t; n.on.t = t;
  }
  n.x = nx; n.y = ny;
  const changed = new Set();
  n.refs.forEach(r => { cells[r.pi][r.vi] = [nx, ny]; changed.add(r.pi); });
  // T字の点は、乗っている辺の端が動いたらついていく
  for (const m of nodes){
    if (!m.on || m === n || !changed.has(m.on.pi)) continue;
    const e = cells[m.on.pi], a = e[m.on.vi], c = e[(m.on.vi + 1) % e.length];
    m.x = a[0] + (c[0] - a[0]) * m.on.t; m.y = a[1] + (c[1] - a[1]) * m.on.t;
    m.refs.forEach(r => { cells[r.pi][r.vi] = [m.x, m.y]; changed.add(r.pi); });
  }
  const minA = page.W * page.H * .004;
  for (const pi of changed) if (polyArea(cells[pi]) < minA || !polySimple(cells[pi])) return null;
  return { cells, nodes };
}

/** 動くコマの、ミゾを入れた実際の形（コマごと。潰れていれば null）。panelShapeOf と同じ決まり */
export function movingShapes(cells, gutter, tier, page){
  return cells.map(c => { const s = gapInset(c, gutter, tier, page); return polyArea(s) > 16 ? s : null; });
}
/* 動くコマの GIF・動画（#183 の 2）：枠が曲がって、まっすぐに戻る（決定 2026-09-28。見本 A ゆらゆら・B 順に開く と見比べて決めた）。
   1周 MOVING_CYCLE_MS。動く大きさは弱い・ふつう・強い（ページの幅に対する割合） */
export const MOVING_CYCLE_MS = 3000;
export const MOVING_STRENGTHS = { weak:.05, normal:.09, strong:.14 };
/** 動くコマの GIF・動画の長さ（ミリ秒）。動くもの（periods）どれもの1周のちょうど倍数で、min 以上 max 以下のいちばん短いもの。
    そんな長さが無ければ（1周どうしが割り切れない・長すぎる）、いちばん長い1周の倍数で min 以上（max まで）。動くものが無ければ min */
export function movingLoopLength(periods, min, max){
  const ps = (periods || []).map(p => Math.round(p / 10) * 10).filter(p => p > 0);
  if (!ps.length) return min;
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  const l = ps.reduce((a, b) => a / gcd(a, b) * b);
  if (l <= max) return l * Math.max(1, Math.ceil(min / l)) <= max ? l * Math.max(1, Math.ceil(min / l)) : l;
  const p = Math.max(...ps);
  return Math.min(max, p * Math.max(1, Math.ceil(min / p)));
}
/** ms の時点の曲がり具合（0＝まっすぐ〜1＝いちばん曲がる）。まっすぐ 0.3秒→曲がる 1.1秒→止まる 0.3秒→戻る 1.1秒→まっすぐ 0.2秒 */
export function movingBendAt(ms){
  const t = ((ms % MOVING_CYCLE_MS) + MOVING_CYCLE_MS) % MOVING_CYCLE_MS, ease = x => (1 - Math.cos(Math.PI * x)) / 2;
  if (t < 300) return 0;
  if (t < 1400) return ease((t - 300) / 1100);
  if (t < 1700) return 1;
  if (t < 2800) return 1 - ease((t - 1700) / 1100);
  return 0;
}
/** 各角をいちばん曲げた状態。向きは角ごとに黄金角でずらす（決まった向き・毎回同じ）。
    曲げるとねじれる・小さくなりすぎるなら、半分・4分の1で試し、それでもだめならその角は動かさない */
export function movingBend(st0, boxes, page, strength){
  const amp = page.W * (MOVING_STRENGTHS[strength] || MOVING_STRENGTHS.normal);
  let st = st0;
  st0.nodes.forEach((n, i) => {
    if (n.lockX && n.lockY) return;
    const a = i * 2.39996;
    for (const k of [1, .5, .25]){
      const r = movingMove(st, i, n.x + Math.cos(a) * amp * k, n.y + Math.sin(a) * amp * k, boxes, page);
      if (r){ st = r; break; }
    }
  });
  return st;
}
/** 曲がり具合 e（0〜1）の状態。まっすぐな st0 と曲げた bent の間を、角ごとに順に動かす（動かせない途中の形は飛ばす） */
export function movingTween(st0, bent, e, boxes, page){
  if (!(e > 0)) return st0;
  let st = st0;
  st0.nodes.forEach((n, i) => {
    const b = bent.nodes[i]; if (b.x === n.x && b.y === n.y) return;
    const r = movingMove(st, i, n.x + (b.x - n.x) * e, n.y + (b.y - n.y) * e, boxes, page);
    if (r) st = r;
  });
  return st;
}

/** そのページ形式で使えるテンプレート */
export function templatesForShape(shape){
  return TEMPLATES.filter(t => t.shapes.includes(shape));
}

/** コマを読み順に並べ替えるための置換（[新しい位置] = 元の索引）を返す */
export function readingPermutation(panels, page, rtl){
  const items = panels.map((p,i) => {
    const b = bbox(toPage(p.poly, p.bleed, page));
    return { i, top:b.y, bottom:b.y+b.h, left:b.x, right:b.x+b.w };
  });
  return readingOrder(items, rtl, page).map(o => o.i);
}

/** コマ形状の配列から SVG を組み立てる（ブラウザ不要） */
export function svgFromShapes(shapes, W, H, note){
  const body = shapes.filter(Boolean).map((s,i) =>
    `  <polygon id="koma-${i+1}" points="${s.map(p=>p.map(v=>Math.round(v*10)/10).join(',')).join(' ')}" fill="#000000"/>`
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${String(note || 'コマ割りスタジオ').replace(/--/g, '- -')} / ${W}x${H}
     黒いポリゴン = コマ（画像フレーム）領域。背景は透過。 -->
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${body}
</svg>`;
}

/* ---- 仕様（applySpec と同じ形）からレイアウトを計算する。ブラウザ不要 ---- */

/** 仕様の1ページ分を、ページ座標のコマ形状に変換する */
export function layoutFromSpec(spec, pageIndex = 0){
  const pg    = spec.page || {};
  const shape = pg.shape || 'v';
  const size  = PAGES[shape];
  if (!size) throw new Error(`不明なページ形式: ${shape}（使えるのは ${Object.keys(PAGES).join(', ')}）`);

  const gutter = pg.gutter ?? RANGES.gutter.def;
  const rtl    = pg.rtl !== false;

  const specPage = (spec.pages || [])[pageIndex];
  if (!specPage) throw new Error(`${pageIndex + 1} ページ目がありません`);

  // 見出し帯（showTitle かつ 見出し or 作者名）とクレジット帯（既定で出す）を幾何に反映する
  // 帯の高さは行数ぶん（見出し行＋作者行）。百分率の基準は1行ぶんの帯の高さ
  const credit = (typeof pg.credit === 'string') ? pg.credit : DEFAULT_CREDIT;   // 省略・null は既定へ
  const showCredit = (pg.showCredit == null) ? true : !!pg.showCredit;          // 省略・null は true へ
  const margin = pg.margin ?? RANGES.margin.def;
  // 帯の高さは見出し・作者名の大きさと、見出しと作者の間・コマとの間から決まる（#164。省略は既定＝これから作るページ）
  const band = specPage.showTitle === true ? titleBandLayout(size.H, margin, specPage) : null;
  const page = { W: size.W, H: size.H, margin,
                 top: band ? band.band : 0,
                 bottom: (showCredit && credit.trim()) ? creditBandHeight(size.H) : 0 };

  const usable = templatesForShape(shape);
  const t = usable.find(t => t.id === specPage.template) || usable[0];
  if (specPage.template && !usable.find(t => t.id === specPage.template))
    throw new Error(`${shape} では使えないテンプレート: ${specPage.template}`);

  // 幾何（poly）が指定されていればテンプレートより優先する。コマ数も仕様に合わせる（§8）
  const specPanels = specPage.panels || [];
  const anyPoly = specPanels.some(p => p && Array.isArray(p.poly) && p.poly.length >= 3);
  let panels;
  if (anyPoly){
    panels = specPanels.map((sp, k) => {
      sp = sp || {};
      const src = t.panels[k];
      const poly = (Array.isArray(sp.poly) && sp.poly.length >= 3)
        ? sp.poly.map(q => [+q[0], +q[1]])
        : (src ? polyOf(src).map(q => q.slice()) : null);
      if (!poly) throw new Error(`${pageIndex + 1} ページ目 ${k + 1} コマ目: poly がありません（テンプレートよりコマ数が多いときは必要です）`);
      return { poly, bleed: sp.bleed !== undefined ? !!sp.bleed : (src ? isBleed(src) : false) };
    });
  } else {
    panels = t.panels.map(e => ({ poly: polyOf(e).map(p => p.slice()), bleed: isBleed(e) }));
  }
  const order  = readingPermutation(panels, page, rtl);
  const sorted = order.map(i => panels[i]);

  return {
    template: t.id, templateName: t.name, page, rtl, gutter,
    W: size.W, H: size.H,
    panels: sorted,
    shapes: sorted.map(p => panelShapeOf(p, page, gutter, pg.tierGap))
  };
}

/** 仕様の1ページ分を SVG にする。ブラウザを一切起動しない */
export function specToSvg(spec, pageIndex = 0){
  const L = layoutFromSpec(spec, pageIndex);
  return svgFromShapes(L.shapes, L.W, L.H, `${L.templateName} / ${pageIndex + 1}ページ目`);
}

/** 仕様の内容を検証する。ブラウザ無しで、流し込む前に誤りを見つけられる */
export function validateSpec(spec){
  const problems = [];
  if (!spec || typeof spec !== 'object') return [{ code:'BAD_SPEC', message:'仕様がオブジェクトではありません', hint:'{page:{},pages:[]} の形です' }];
  const shape = (spec.page || {}).shape || 'v';
  if (!PAGES[shape]) problems.push({ code:'BAD_SHAPE', message:`不明なページ形式: ${shape}`, hint:`使えるのは ${Object.keys(PAGES).join(', ')}` });
  if (spec.page && spec.page.style !== undefined && typeof spec.page.style !== 'string')
    problems.push({ code:'BAD_STYLE', message:'page.style は文字列です', hint:'例: {page:{style:"watercolor"}}。applySpec は仕様に無ければ空に戻します' });
  if (spec.page && spec.page.credit !== undefined && spec.page.credit !== null && typeof spec.page.credit !== 'string')
    problems.push({ code:'BAD_CREDIT', message:'page.credit は文字列です', hint:`紙面の左下に出す文字です。省略・null は既定「${DEFAULT_CREDIT}」へ戻します` });
  if (spec.page && spec.page.showCredit !== undefined && spec.page.showCredit !== null && typeof spec.page.showCredit !== 'boolean')
    problems.push({ code:'BAD_CREDIT', message:'page.showCredit は true か false です', hint:'クレジットを出すかどうかです。省略・null は既定 true へ戻します' });
  if (spec.page && spec.page.creditSize !== undefined && spec.page.creditSize !== null && !inRange('creditSize', spec.page.creditSize))
    problems.push({ code:'BAD_CREDIT_SIZE', message:`page.creditSize は ${rangeText('creditSize')} の数値です`, hint:`クレジットの大きさ。クレジット帯の高さに対する百分率です（既定 ${DEFAULT_CREDIT_SIZE}）` });
  // M-30: 紙面を潰す余白は座標計算の零除になるので仕様の段階で断る
  if (spec.page && spec.page.margin !== undefined && spec.page.margin !== null) {
    const m = spec.page.margin;
    if (typeof m !== 'number' || !Number.isFinite(m) || m < 0)
      problems.push({ code:'BAD_PAGE_NUMBER', message:'page.margin は 0以上の有限の数値です', hint:'紙面の余白です。省略で現在の値を使います' });
    else if (PAGES[shape] && m * 2 >= Math.min(PAGES[shape].W, PAGES[shape].H))
      problems.push({ code:'BAD_SPEC', message:`page.margin (${m}) が大きすぎて紙面が潰れます`, hint:`余白は ${Math.floor(Math.min(PAGES[shape].W, PAGES[shape].H) / 2)} 未満にしてください` });
  }
  if (spec.assets !== undefined){
    if (!Array.isArray(spec.assets))
      problems.push({ code:'BAD_ASSETS', message:'assets は配列です', hint:'例: {assets:[{src:"data:image/...", prompt:"..."}]}。無ければ空に戻します' });
    else spec.assets.forEach((s, i) => {
      // src付き（完全形）か、idのみ（要約形・現ストックから復元）のいずれか。どちらも無ければ不正
      const full = s && typeof s.src === 'string';
      const ref = s && typeof s.id === 'string' && s.id;
      if (!full && !ref)
        problems.push({ code:'BAD_ASSET', message:`素材${i + 1}: src か id が必要です`, hint:'完全形は {src:"data:image/..."}、要約形は state --format spec の出力そのままです' });
    });
  }
  if (!Array.isArray(spec.pages) || !spec.pages.length)
    problems.push({ code:'MISSING_ARG', message:'pages がありません', hint:'pages は1ページ以上の配列です' });
  // M-31: 非配列に forEach すると TypeError で自壊する。以降は配列だけ見る
  const pageList = Array.isArray(spec.pages) ? spec.pages : [];

  const usable = PAGES[shape] ? templatesForShape(shape) : [];
  const tones  = TONES.map(t => t[0]);
  const fonts  = FONTS.map(f => f[0]);
  const types  = BALLOON_TYPES;

  pageList.forEach((p, i) => {
    const where = `${i + 1}ページ目`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      problems.push({ code:'BAD_SPEC', message:`${where}が不正です`, hint:'pages の各要素はオブジェクトにしてください' });
      return;
    }
    if (p.title !== undefined && p.title !== null && typeof p.title !== 'string')
      problems.push({ code:'BAD_TITLE', message:`${where}: title は文字列です`, hint:'例: {title:"第1話 出会い", showTitle:true}' });
    if (p.showTitle !== undefined && typeof p.showTitle !== 'boolean')
      problems.push({ code:'BAD_TITLE', message:`${where}: showTitle は true か false です`, hint:'見出しを紙面に出すかどうかです。既定は false' });
    if (p.titleFont !== undefined && p.titleFont !== null && !FONTS.some(f => f[0] === p.titleFont))
      problems.push({ code:'BAD_TITLE_FONT', message:`${where}: 不明な見出しの書体 ${p.titleFont}`, hint:`使えるのは ${fonts.join(', ')}` });
    if (p.titleSize !== undefined && p.titleSize !== null &&
        !(typeof p.titleSize === 'number' && p.titleSize >= MIN_TITLE_SIZE && p.titleSize <= MAX_TITLE_SIZE))
      problems.push({ code:'BAD_TITLE_SIZE', message:`${where}: titleSize は ${MIN_TITLE_SIZE}〜${MAX_TITLE_SIZE} の数値です`, hint:`帯の高さに対する百分率です（既定 ${DEFAULT_TITLE_SIZE}）` });
    if (p.titleAlign != null && !BALLOON_ALIGN_H.includes(p.titleAlign))
      problems.push({ code:'BAD_TITLE_ALIGN', message:`${where}: ${TITLE_ALIGN_MSG}`, hint:TITLE_ALIGN_HINT });
    if (p.author !== undefined && p.author !== null && typeof p.author !== 'string')
      problems.push({ code:'BAD_AUTHOR', message:`${where}: author は文字列です`, hint:'例: {author:"作：ガチョウ課長"}。空なら出しません' });
    for (const [k, code, hint] of [['titleGap','BAD_TITLE_GAP','見出しと作者の間。以前の間に対する百分率'], ['titleSpace','BAD_TITLE_SPACE','コマとの間。以前の帯の下の空きに対する百分率']])
      if (p[k] !== undefined && p[k] !== null && !inRange(k, p[k]))
        problems.push({ code, message:`${where}: ${k} は ${rangeText(k)} の数値です`, hint:`${hint}です（既定 ${RANGES[k].def}）` });
    const t = usable.find(t => t.id === p.template);
    if (p.template && !t)
      problems.push({ code:'BAD_TEMPLATE', message:`${where}: ${shape} では使えないテンプレート ${p.template}`, hint:`使えるのは ${usable.map(t=>t.id).join(', ')}` });
    const pagePanels = Array.isArray(p.panels) ? p.panels : [];
    if (p.panels !== undefined && !Array.isArray(p.panels))
      problems.push({ code:'BAD_SPEC', message:`${where}: panels は配列です`, hint:'各コマの指定を配列で渡してください' });
    const anyPoly = pagePanels.some(pl => pl && Array.isArray(pl.poly) && pl.poly.length >= 3);
    if (t && pagePanels.length && pagePanels.length !== t.panels.length && !anyPoly)
      problems.push({ code:'PANEL_COUNT_MISMATCH', message:`${where}: ${p.template} は ${t.panels.length} コマですが ${p.panels.length} 件`, hint:'コマ数を合わせるか、各コマに poly を付けてください' });
    pagePanels.forEach((pl, k) => {
      if (!pl || typeof pl !== 'object' || Array.isArray(pl)) {
        problems.push({ code:'BAD_SPEC', message:`${where} コマ${k + 1}が不正です`, hint:'panels の各要素はオブジェクトにしてください' });
        return;
      }
      if (pl.poly !== undefined && pl.poly !== null &&
          !(Array.isArray(pl.poly) && pl.poly.length >= 3 && pl.poly.every(q => Array.isArray(q) && q.length >= 2 && Number.isFinite(+q[0]) && Number.isFinite(+q[1]))))
        problems.push({ code:'BAD_POLY', message:`${where} コマ${k+1}: poly は [x,y] を3つ以上`, hint:'0〜1の正規化座標の配列です。テンプレートのままなら省けます' });
      if (pl.bleed !== undefined && typeof pl.bleed !== 'boolean')
        problems.push({ code:'BAD_BLEED', message:`${where} コマ${k+1}: bleed は true か false`, hint:'断ち切りコマかどうかです' });
      if (pl.bg && !tones.includes(pl.bg))
        problems.push({ code:'BAD_TONE', message:`${where} コマ${k+1}: 不明なトーン ${pl.bg}`, hint:`使えるのは ${tones.join(', ')}` });
      if (pl.style !== undefined && pl.style !== null && typeof pl.style !== 'string')
        problems.push({ code:'BAD_STYLE', message:`${where} コマ${k+1}: style は文字列です`, hint:'そのコマだけの画風です。無ければ作品ぜんぶの画風を使います' });
      if (pl.figureGuide !== undefined && pl.figureGuide !== null && typeof pl.figureGuide !== 'boolean')
        problems.push({ code:'BAD_FIGURE_GUIDE', message:`${where} コマ${k+1}: figureGuide は true か false です`, hint:'false で、人形を画像AIの下絵にしません。無ければ下絵にします' });
      { const bad = panelNameProblem(pl.name);
        if (bad) problems.push({ code:'BAD_PANEL_NAME', message:`${where} コマ${k+1}: ${bad}`, hint:`コマの呼び名です（${PANEL_NAME_MAX}文字まで・改行なし）。無ければ「コマ N」で呼びます` }); }
      { const bad = intentShapeProblem(pl.intent);
        if (bad) problems.push({ code:bad.code, message:`${where} コマ${k+1}: ${bad.message}`, hint:bad.hint }); }
      // 参照素材は refAssets（配列）が正。refAsset（単数）は旧形式として読むだけ
      if (pl.refAsset !== undefined && pl.refAsset !== null && typeof pl.refAsset !== 'string')
        problems.push({ code:'BAD_REF_ASSET', message:`${where} コマ${k+1}: refAsset は素材のid（文字列）か null です`, hint:'今は {refAssets:["a1","a2"]} の形を使ってください' });
      if (pl.refAssets !== undefined && pl.refAssets !== null && !Array.isArray(pl.refAssets))
        problems.push({ code:'BAD_REF_ASSET', message:`${where} コマ${k+1}: refAssets は素材のidの配列です`, hint:`例: {refAssets:["a1","a2"]}。${MAX_REFS}件まで` });
      if (Array.isArray(pl.refAssets) && pl.refAssets.some(x => typeof x !== 'string' || !x))
        problems.push({ code:'BAD_REF_ASSET', message:`${where} コマ${k+1}: refAssets の中身は素材のid（文字列）です`, hint:'例: {refAssets:["a1","a2"]}' });
      const refIds = panelRefIds(pl);
      if (refIds.length > MAX_REFS)
        problems.push({ code:'TOO_MANY_REFS', message:`${where} コマ${k+1}: 参照する素材は${MAX_REFS}件までです（${refIds.length}件）`, hint:'減らしてください。多いほど画像AIが取りこぼします' });
      refIds.forEach(id => {
        if (!(spec.assets || []).some(s => s && s.id === id))
          problems.push({ code:'REF_ASSET_NOT_FOUND', message:`${where} コマ${k+1}: 参照する素材 ${id} が assets にありません`, hint:'assets に同じ id の素材を入れるか、refAssets から外してください' });
      });
      // M-31: 非配列に forEach すると自壊する。配列でなければ BAD_SPEC で断る
      if (pl.balloons !== undefined && !Array.isArray(pl.balloons)) {
        problems.push({ code:'BAD_SPEC', message:`${where} コマ${k+1}: balloons は配列です`, hint:'各吹き出しはオブジェクトの配列にしてください' });
      } else (pl.balloons || []).forEach((b, bi) => {
        if (!b || typeof b !== 'object' || Array.isArray(b)) {
          problems.push({ code:'BAD_SPEC', message:`${where} コマ${k + 1} 吹き出し${bi + 1}が不正です`, hint:'各吹き出しはオブジェクトにしてください' });
          return;
        }
        if (b.type && !types.includes(b.type))
          problems.push({ code:'BAD_TYPE', message:`${where} コマ${k+1} 吹き出し${bi+1}: 不明な type ${b.type}`, hint:`使えるのは ${types.join(', ')}` });
        if (b.font && !fonts.includes(b.font))
          problems.push({ code:'BAD_FONT', message:`${where} コマ${k+1} 吹き出し${bi+1}: 不明なフォント ${b.font}`, hint:`使えるのは ${fonts.join(', ')}` });
        if (b.fxStyle && !FXSTYLES[b.fxStyle])
          problems.push({ code:'BAD_FX', message:`${where} コマ${k+1} 吹き出し${bi+1}: 不明なスタイル ${b.fxStyle}`, hint:`使えるのは ${Object.keys(FXSTYLES).join(', ')}` });
        const sp = panelNameProblem(b.speaker, 'speaker');
        if (sp) problems.push({ code:'BAD_SPEAKER', message:`${where} コマ${k+1} 吹き出し${bi+1}: ${sp}`, hint:SPEAKER_HINT });
        });
      });
  });
  return problems;
}

/* =========================================================================
   AI の既定モデル（#139 の決定②）。画面の提供元の表（studio の TEXT_PROVIDERS / IMAGE_PROVIDERS）と、
   公開前の確認スクリプト（tools/check-models.mjs）の正本。
   - 提供元が「常に最新を指す別名」を持つところは別名（alias:true）。新しいモデルが出ても直さなくてよい
   - 別名が無いところは固定の名前。提供元の都合で消えるので、公開前に鍵で確かめる（#88）
   - 実際に「見つからない」と返ったときは、画面がその場で一覧を取り候補を出す
   ========================================================================= */
export const AI_DEFAULTS = {
  text: {
    anthropic: { kind:'anthropic', base:'https://api.anthropic.com', model:'claude-sonnet-5' },
    openai:    { kind:'oai',       base:'https://api.openai.com/v1', model:'gpt-6-astra' },
    google:    { kind:'google',    base:'https://generativelanguage.googleapis.com/v1beta', model:'gemini-flash-latest', alias:true },
    xai:       { kind:'oai',       base:'https://api.x.ai/v1',       model:'grok-latest', alias:true },
  },
  image: {
    openai: { kind:'oai-img',    base:'https://api.openai.com/v1', model:'gpt-image-2.5-flare' },
    xai:    { kind:'oai-img',    base:'https://api.x.ai/v1',       model:'grok-imagine-image', alias:true },
    google: { kind:'google-img', base:'https://generativelanguage.googleapis.com/v1beta', model:'gemini-nano-banana-3' },
  },
};

/* 主な4社のほかに選べる文章AIの提供元（接続先と既定モデル）。既定モデルは各社の案内のまま（決定②の対象外） */
export const AI_OTHER_PROVIDERS = {
  openrouter: { kind:'oai', base:'https://openrouter.ai/api/v1', model:'anthropic/claude-opus-5' },
  deepseek:   { kind:'oai', base:'https://api.deepseek.com/v1', model:'deepseek-chat' },
  qwen:       { kind:'oai', base:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model:'qwen-plus' },
  glm:        { kind:'oai', base:'https://api.z.ai/api/paas/v4', model:'glm-4.6' },
  zen:        { kind:'oai', base:'https://opencode.ai/zen/v1', model:'' },
};
/** AI 中継（tools/src/server.mjs）が転送してよいホスト。提供元の表（AI_DEFAULTS・AI_OTHER_PROVIDERS）から作る。
    表に無いところへは飛ばさない（踏み台化の防止）。「OpenAI互換（自分で指定）」は中継しない */
export function aiRelayHosts(){
  const all = [...Object.values(AI_DEFAULTS.text), ...Object.values(AI_DEFAULTS.image), ...Object.values(AI_OTHER_PROVIDERS)];
  return new Set(all.map(d => new URL(d.base).host));
}

/* =========================================================================
   外から来る入力（MCP・CLI）の大きさの上限（#26 H-9・#139 の 5）。
   ドライバー（tools/src/driver.mjs）が、ブラウザへ渡す前にここで確かめる。巨大な入力でブラウザが
   メモリを使い切ったり、応答が止まったりしないようにする。値の中身の検査は各命令が行う（ここは大きさだけ）
   ========================================================================= */
export const INPUT_LIMITS = {
  totalChars: 48 * 1024 * 1024,   // 1回の呼び出しの引数の合計（JSON にした長さ）
  dataChars: 24 * 1024 * 1024,    // 画像などの data URL、作業ファイルの本文（project load の data）1つの長さ
  strChars: 100000,               // それ以外の文字列1つの長さ（台詞・プロンプト・id など）
  arrayLen: 10000,                // 配列の長さ（手描きの点列 PAINT_MAX_POINTS より十分大きく）
  depth: 40,                      // 入れ子の深さ
};
/** 引数の大きさを確かめる。{ok:true} か {ok:false, error:{code:'INPUT_TOO_LARGE', message, hint}} */
export function checkInputSize(args, lim = INPUT_LIMITS){
  const tooLarge = (message, hint) => ({ ok:false, error:{ code:'INPUT_TOO_LARGE', message, hint } });
  let total;
  try { total = JSON.stringify(args === undefined ? null : args).length; }
  catch (_){ return tooLarge('引数を JSON にできません（循環している可能性があります）', '引数を見直してください'); }
  if (total > lim.totalChars)
    return tooLarge(`引数が大きすぎます（${total} 文字。上限 ${lim.totalChars}）`, '画像は imagePath、作業ファイルは imagePath・outPath のようにファイル経由で渡してください');
  const walk = (v, where, key, depth) => {
    if (depth > lim.depth) return tooLarge(`入れ子が深すぎます（${where}）`, `深さ ${lim.depth} までにしてください`);
    if (typeof v === 'string'){
      const big = v.startsWith('data:') || key === 'data';
      const max = big ? lim.dataChars : lim.strChars;
      if (v.length > max) return tooLarge(`文字列が長すぎます（${where}：${v.length} 文字。上限 ${max}）`,
        big ? '画像・作業ファイルはファイル経由（imagePath）で渡してください' : '文字列を短くしてください');
      return null;
    }
    if (Array.isArray(v)){
      if (v.length > lim.arrayLen) return tooLarge(`配列が長すぎます（${where}：${v.length} 件。上限 ${lim.arrayLen}）`, '分けて渡してください');
      for (let i = 0; i < v.length; i++){ const r = walk(v[i], `${where}[${i}]`, key, depth + 1); if (r) return r; }
      return null;
    }
    if (v && typeof v === 'object'){
      for (const k of Object.keys(v)){
        if (k.length > lim.strChars) return tooLarge(`項目名が長すぎます（${where}）`, '項目名を短くしてください');
        const r = walk(v[k], where ? `${where}.${k}` : k, k, depth + 1); if (r) return r;
      }
    }
    return null;
  };
  return walk(args, '', '', 0) || { ok:true };
}

/* ---- 画像の取り込みの上限（セキュリティ監査 SEC-03） ----
   画像を取り込むすべての経路（ファイル選択・紙面へのドロップ・画風の見本・作品ファイルの中の画像・操作層（CLI/MCP）・
   AI が返した画像）で、同じ上限を使う。数字の根拠は docs/image-limits.md。
   形式は、ファイル名や MIME の申告ではなく、中身の先頭のバイトで見分ける（拡張子を変えただけの別物を通さない） */
export const IMAGE_LIMITS = {
  maxBytes: 30 * 1024 * 1024,   // 中身の大きさ（バイト）。スマホの写真（数MB）や書き出した GIF の数倍
  maxSide: 12000,               // 幅・高さ（px）。48M 画素の写真（8064×6048）まで
  maxPixels: 50000000,          // 幅×高さ。復号すると 1 画素 4 バイトで約 200MB
  maxFrames: 300,               // 動く画像のコマ数（これまでの読み込みも頭から300コマまでだった）
  maxAnimPixels: 100000000,     // 動く画像の全コマの画素の合計（復号後のメモリの歯止め。約 400MB）
  fetchTimeoutMs: 20000,        // AI が URL で返した画像を取りに行くときの時間の区切り
  decodeTimeoutMs: 20000,       // 画像1つの取り込み（ファイルを読む・復号・動く画像の分解）にかけてよい時間。超えたら後片付けをして中止する（監査R3）
};
export const IMAGE_MIME = { png:'image/png', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp' };
/* ---- AI が URL で返した画像を取りに行ってよいか（セキュリティ監査 SEC-05） ----
   https だけ。手元（localhost・*.local など）と、内部のアドレス（IP の直書きの 10/8・127/8・169.254/16・172.16/12・
   192.168/16・100.64/10・0/8・::1・fc00::/7・fe80::/10 など）には取りに行かない。URL に利用者名・パスワードを含むものも断る。
   名前で書かれた宛先が内部を指すか（DNS）はブラウザからは確かめられないので、転送（リダイレクト）は追わないことと組み合わせる */
function privateIPv4(h){
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
function privateIPv6(h){
  if (!h.includes(':')) return false;
  const x = h.toLowerCase();
  if (x === '::' || x === '::1') return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(x);
  if (mapped) return privateIPv4(mapped[1]);
  if (/^::ffff:/.test(x)) return true;                       // 16進で書いた IPv4 の写し。安全側に断る
  return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x);
}
/** 取りに行ってよければ null、だめなら理由（文字列） */
export function aiImageUrlProblem(u){
  let x;
  try { x = new URL(String(u)); } catch (_){ return '画像の URL が正しくありません'; }
  if (x.protocol !== 'https:') return 'https 以外の画像の URL には取りに行きません';
  if (x.username || x.password) return '利用者名やパスワードを含む URL には取りに行きません';
  const h = x.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa)$/.test(h)) return '手元・内部の宛先には取りに行きません';
  if (privateIPv4(h) || privateIPv6(h)) return '内部のアドレスには取りに行きません';
  return null;
}
/** 中身の先頭のバイトから、取り込める形式（png / jpeg / gif / webp）を見分ける。どれでもなければ null。
    APNG は png と同じ始まり。SVG・HTML などの文字の中身は通さない */
export function sniffImageType(head){
  const b = head || [];
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return 'png';
  if (at(0, 0xFF, 0xD8, 0xFF)) return 'jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}
/** data URL の中身の大きさ（バイト）と先頭のバイトを、全体を復号せずに求める。data URL でなければ null */
export function dataUrlInfo(u){
  if (typeof u !== 'string') return null;
  const m = /^data:([^;,]*)((?:;[^;,]*)*),/.exec(u);
  if (!m) return null;
  const base64 = /;base64/i.test(m[2]);
  const body = u.slice(m[0].length);
  let bytes, head;
  if (base64){
    const clean = /\s/.test(body) ? body.replace(/\s+/g, '') : body;
    const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    bytes = Math.max(0, Math.floor(clean.length * 3 / 4) - pad);
    try {
      const bin = atob(clean.slice(0, 24).replace(/=+$/, '').slice(0, 16));
      head = Uint8Array.from(bin, c => c.charCodeAt(0));
    } catch (_){ head = new Uint8Array(0); }   // 壊れた base64 は、形式が分からないものとして下で断る
  } else {
    let text = '';
    try { text = decodeURIComponent(body.slice(0, 64)); } catch (_){ text = body.slice(0, 64); }
    bytes = body.length;
    head = Uint8Array.from(text, c => c.charCodeAt(0) & 0xFF);
  }
  return { mime: m[1].toLowerCase(), base64, bytes, head };
}
const imageErr = (code, message, hint) => ({ ok:false, error:{ code, message, hint } });
const mbText = n => (n / 1024 / 1024).toFixed(1) + 'MB';
/** 復号する前の検査：中身の大きさと形式。{ok:true, type} か {ok:false, error:{code,message,hint}} */
export function checkImageBytes({ bytes, head }, lim = IMAGE_LIMITS){
  if (!(bytes > 0)) return imageErr('BAD_IMAGE', '画像の中身が空です', '画像ファイルを選び直してください');
  if (bytes > lim.maxBytes)
    return imageErr('IMAGE_TOO_LARGE', `画像のファイルが大きすぎます（${mbText(bytes)}。上限 ${mbText(lim.maxBytes)}）`, '画像を縮小するか圧縮してから入れてください');
  const type = sniffImageType(head);
  if (!type)
    return imageErr('BAD_IMAGE_TYPE', '画像の形式が分かりません（使えるのは PNG・JPEG・GIF・WebP です）',
      '拡張子を変えただけのファイルや、画像ではないファイルは使えません。画像として保存し直してください');
  return { ok:true, type };
}
/** 復号した後の検査：幅・高さ・画素数と、動く画像のコマ数・全コマの画素の合計 */
export function checkImageSize({ width, height, frames = 1 }, lim = IMAGE_LIMITS){
  if (!(width > 0 && height > 0))
    return imageErr('BAD_IMAGE', '画像の大きさが分かりません（壊れている可能性があります）', '別の画像を選ぶか、画像を保存し直してください');
  if (width > lim.maxSide || height > lim.maxSide)
    return imageErr('IMAGE_TOO_LARGE', `画像の幅か高さが大きすぎます（${width}×${height}。上限は一辺 ${lim.maxSide}px）`, '画像を縮小してから入れてください');
  if (width * height > lim.maxPixels)
    return imageErr('IMAGE_TOO_LARGE', `画像の画素数が多すぎます（${(width * height / 1e6).toFixed(1)}M 画素。上限 ${lim.maxPixels / 1e6}M 画素）`, '画像を縮小してから入れてください');
  if (frames > lim.maxFrames)
    return imageErr('IMAGE_TOO_LARGE', `動く画像のコマが多すぎます（${frames}コマ。上限 ${lim.maxFrames}コマ）`, 'コマを減らすか、短くしてから入れてください');
  if (frames > 1 && width * height * frames > lim.maxAnimPixels)
    return imageErr('IMAGE_TOO_LARGE', `動く画像が大きすぎます（${width}×${height}×${frames}コマ。全コマの画素の合計の上限は ${lim.maxAnimPixels / 1e6}M 画素）`,
      '動く画像を小さくするか、コマを減らしてから入れてください');
  return { ok:true };
}
/* ---- 作品の形の上限（旧監査 M-29）。頂点の多いコマは、自己交差の判定などで時間が2乗で増え、画面が止まる。
   テンプレートの頂点は最大4つ、録画の記録の上限は64。ふつうの作品には十分な余裕を取る */
export const POLY_MAX_POINTS = 256;       // 1つのコマ（と引き上げた形）の頂点の数
export const PANELS_MAX_PER_PAGE = 64;    // 1ページのコマの数


/* =========================================================================
   モデル一覧の取得（BYOK）。DOM に触れないのでブラウザと Node の両方で動く。
   kind: 'anthropic' | 'google' | 'google-img' | 'oai' | 'oai-img'
   用途の違い（構成テキスト / 画像）は kind に含まれる。
   成功: { ok:true, models:[id…], count, filtered, truncated }
   失敗: { ok:false, error:{ code, message, hint } }（暫定スキーマに準拠）
   fetchImpl を渡すとネットワークを差し替えられる（テスト用）。
   ========================================================================= */
const TEXT_DENY = /embedding|whisper|tts|dall-e|moderation|transcrib|realtime|sora|audio|^davinci|^curie|^babbage|^ada/i;
export const IMAGE_ALLOW = /image|imagen|nano-banana|dall-e|flux|stable|ideogram|recraft/i;
export function isImageModelName(id){ return IMAGE_ALLOW.test(String(id || '')); }
const MODEL_CAP = 200;
export const MODELS_TIMEOUT_MS = 15000;

export async function listModels({ kind, base, key }, fetchImpl, { timeoutMs = MODELS_TIMEOUT_MS } = {}){
  // 鍵を付けて送るので、転送（リダイレクト）には付いていかない。応答の本文を読み終えるまでの時間も区切る（SEC-02）
  const ac = new AbortController();
  const f = (url, init = {}) => (fetchImpl || fetch)(url, { ...init, redirect:'error', signal:ac.signal });
  const ep = (base || '').replace(/\/+$/, '');
  if (!ep)
    return { ok:false, error:{ code:'NO_ENDPOINT', message:'エンドポイントが設定されていません',
      hint:'OpenAI互換の場合はベースURLを先に入力してください' } };
  // 接続先は HTTPS（ローカル開発の localhost だけ http も可）。鍵を送るので、任意の URL へは送らない（#26 H-3・#139 の 5）
  if (!validAIBase(ep))
    return { ok:false, error:{ code:'BAD_BASE', message:'接続先は HTTPS のURLを指定してください（ローカル開発を除く）',
      hint:'利用者名・パスワード・? や # を含む URL も使えません' } };
  if (!key)
    return { ok:false, error:{ code:'NO_API_KEY', message:'APIキーが設定されていません',
      hint:'先にAPIキーを入力してください' } };
  const netFail = e => ({ ok:false, error:{ code:'NETWORK_OR_CORS',
    message:`${ep} に接続できませんでした。ブラウザからの直接呼び出しがCORSで拒否された可能性があります。詳細: ${e.message}`,
    hint:'接続テストで確認してください。通らない提供元では手入力のまま使えます' } });
  const readFail = async r => {
    let m = '';
    try { const j = await r.json(); m = j.error?.message || j.message || ''; }
    catch (_) { try { m = await r.text(); } catch (_2) { /* 本文が読めなくても、状態コードで失敗を返す */ } }
    return { ok:false, error:{ code: r.status === 401 || r.status === 403 ? 'AUTH_FAILED' : 'MODELS_FAILED',
      message:`モデル一覧を取得できませんでした（${r.status} ${String(m).slice(0,200)}）`,
      hint: r.status === 401 || r.status === 403 ? 'APIキーを確認してください' : '提供元が一覧APIに対応していない可能性があります。手入力のまま使えます' } };
  };
  const cap = ids => ({ models: ids.slice(0, MODEL_CAP), truncated: ids.length > MODEL_CAP });

  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    // ---- Anthropic ----
    if (kind === 'anthropic'){
      const r = await f(ep + '/v1/models', { headers:{
        'x-api-key': key, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true' } });
      if (!r.ok) return readFail(r);
      const j = await r.json();
      const items = (j.data || []).filter(d => d.id)
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const out = cap(items.map(d => d.id));
      return { ok:true, ...out, count: items.length, filtered: true };
    }
    // ---- Google（Gemini。画像用も同じ一覧API） ----
    if (kind === 'google' || kind === 'google-img'){
      const r = await f(`${ep}/models?key=${encodeURIComponent(key)}&pageSize=100`);
      if (!r.ok) return readFail(r);
      const j = await r.json();
      let items = (j.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, ''))
        .filter(id => id);
      if (kind === 'google-img')
        items.sort((a, b) => (isImageModelName(b) - isImageModelName(a)) || (a < b ? -1 : 1));
      else
        items.sort();
      const out = cap(items);
      return { ok:true, ...out, count: items.length, filtered: true };
    }
    // ---- OpenAI互換（OpenAI / xAI / OpenRouter / DeepSeek / Qwen / GLM / 任意） ----
    if (kind === 'oai' || kind === 'oai-img'){
      const r = await f(ep + '/models', { headers:{ 'authorization': 'Bearer ' + key } });
      if (!r.ok) return readFail(r);
      const j = await r.json();
      const data = j.data || [];
      if (kind === 'oai-img'){
        const hit = data.map(d => d.id).filter(id => id && isImageModelName(id)).sort();
        if (hit.length){ const out = cap(hit); return { ok:true, ...out, count: hit.length, filtered: true }; }
        const all = cap(data.map(d => d.id).filter(Boolean).sort());
        return { ok:true, ...all, count: data.length, filtered: false };
      }
      const keep = d => {
        const id = d.id || '';
        if (!id || TEXT_DENY.test(id)) return false;
        const mod = (d.architecture?.modality || []).join(' ');
        return !d.architecture || mod.includes('text');
      };
      const ids = data.filter(keep).map(d => d.id).sort();
      const out = cap(ids);
      return { ok:true, ...out, count: ids.length, filtered: true };
    }
  } catch (e){
    if (ac.signal.aborted)
      return { ok:false, error:{ code:'TIMEOUT', message:`${ep} から ${Math.round(timeoutMs / 1000)} 秒以内に一覧が返りませんでした`,
        hint:'時間をおいて試してください。通らない提供元では手入力のまま使えます' } };
    return netFail(e);
  } finally { clearTimeout(timer); }
  return { ok:false, error:{ code:'UNSUPPORTED', message:`この提供元（${kind}）の一覧取得には未対応です`,
    hint:'モデル名を手入力のまま使えます' } };
}

/* =========================================================================
   作画プロンプトの末尾に付ける共通文字列を作る。空や空白だけの要素は落とす。
   全部空なら '' を返す（呼び出し側はそのまま連結できる）。
   段階A（共通スタイル指定）で imageSuffix() と共用する純粋関数。
   ========================================================================= */
export function joinSuffix(parts){
  const a = (parts || []).map(s => String(s || '').trim()).filter(Boolean);
  return a.length ? ' -- ' + a.join(', ') : '';
}

/* =========================================================================
    段階C（参照画像を渡して生成）。DOM に触れないので Node からも検証できる。
    Google（generateContent）のリクエスト本文を作る。
    contents[0].parts にテキストを1つ置き、参照画像を inlineData として並べる
    （応答から画像を取り出すのと同じ形）。
    参照があるときだけ「同じ人物・同じ画風で」という指示を本文の末尾に足す。
    利用者が書いた本文は上書きしない（末尾への追加のみ）。
    ========================================================================= */
export const MAX_REFS = 3;   // 1コマに渡せる参照素材の上限。Googleの受け入れ枚数は未実測のため控えめ

/* 1コマに積める層の上限。
   data URL を持つのは画像層だけで、undoStack は30件のスナップショットをその data URL ごと
   複製する。つまりメモリと保存サイズを決めているのは画像の枚数であって、層の総数ではない。
   トーン層はトーン名、オブジェクト層は吹き出しのidしか持たないので、ほぼ無料。
   そこで上限を2つに分ける。吹き出しを1つ足しただけで断られるのは、利用者から見て理不尽だから。 */
export const MAX_IMAGE_LAYERS_PER_PANEL = 12;   // メモリ由来（実測はPRを参照）
export const MAX_LAYERS_PER_PANEL = 30;         // 描画コストの歯止め

/** その種類の層をあと1枚積めるか。積めないなら断る理由を返す。
    追加経路が複数あるので、判定はここ1か所に集める（経路ごとに書くと必ず漏れる） */
export function layerRoom(layers, kind){
  const list = Array.isArray(layers) ? layers : [];
  if (list.length >= MAX_LAYERS_PER_PANEL)
    return { ok:false, limit:MAX_LAYERS_PER_PANEL, count:list.length, kind:'any',
             message:`1コマに積めるのは ${MAX_LAYERS_PER_PANEL} 層までです（いま ${list.length} 層）` };
  if (kind === 'image'){
    const n = list.filter(L => L && L.kind === 'image').length;
    if (n >= MAX_IMAGE_LAYERS_PER_PANEL)
      return { ok:false, limit:MAX_IMAGE_LAYERS_PER_PANEL, count:n, kind:'image',
               message:`1コマに積める画像は ${MAX_IMAGE_LAYERS_PER_PANEL} 枚までです（いま ${n} 枚）` };
  }
  return { ok:true };
}

/* ---- 分離生成（#222） ----
   1コマの絵を「背景」と「人物（複数ならそれぞれ）」の別々の画像層として作る。
   コマの cast（人物の配列）が1人以上あれば分離生成、無ければ従来どおり一枚絵。
   セリフ・書き文字は元から吹き出し／テキストの別オブジェクトなので、ここでは扱わない。 */
export const CAST_POSITIONS = ['left', 'center', 'right'];
export const MAX_CAST = 6;   // 背景1枚と合わせて画像層の上限（MAX_IMAGE_LAYERS_PER_PANEL）に収める
export const CAST_BG_PROMPT =
  'background scenery only, an empty scene with no people, no characters, no human figures, no animals as subjects';
const CAST_DEFAULT_POS = { 1: ['center'], 2: ['left', 'right'], 3: ['left', 'center', 'right'] };

/** cast の検証と正規化。pos が無い人物は人数に応じて左右・中央に振る（純関数）。
    戻り値 {ok:true, cast:[{prompt,pos}]} か {ok:false, code, message, hint}。
    null / undefined / [] は「一枚絵」を意味する空配列にする */
export function normalizeCast(v){
  if (v === undefined || v === null) return { ok:true, cast:[] };
  if (!Array.isArray(v))
    return { ok:false, code:'BAD_CAST', message:'cast（人物）は配列です', hint:'例: [{prompt:"a girl in a school uniform", pos:"left"}]。外すときは [] か null' };
  if (v.length > MAX_CAST)
    return { ok:false, code:'TOO_MANY_CAST', message:`1コマの人物は ${MAX_CAST} 人までです（${v.length} 人）`, hint:'人物を減らすか、コマを分けてください' };
  const out = [];
  for (let i = 0; i < v.length; i++){
    const c = v[i];
    if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.prompt !== 'string' || !c.prompt.trim())
      return { ok:false, code:'BAD_CAST', message:`cast[${i}] には、その人物を描く prompt（文字列）が要ります`, hint:'例: {prompt:"a boy with short black hair, smiling", pos:"right"}' };
    if (c.pos !== undefined && c.pos !== null && !CAST_POSITIONS.includes(c.pos))
      return { ok:false, code:'BAD_CAST_POS', message:`cast[${i}].pos が不正です: ${c.pos}`, hint:`使えるのは ${CAST_POSITIONS.join(' / ')} です（省略で人数に応じて自動）` };
    out.push({ prompt:c.prompt.trim(), pos:c.pos || null });
  }
  const auto = CAST_DEFAULT_POS[out.length] || null;
  out.forEach((c, i) => { if (!c.pos) c.pos = auto ? auto[i] : CAST_POSITIONS[i % CAST_POSITIONS.length]; });
  return { ok:true, cast:out };
}

/** 人物の画像層の初期の置き場所。bw はコマの幅。あとから手で動かせる */
export function castPlacement(pos, bw){
  const dx = pos === 'left' ? -0.26 : pos === 'right' ? 0.26 : 0;
  return { sx: Math.round(bw * dx), sy: 0, scale: 70 };
}

/** 分離生成で、そのコマに増える画像層の数（背景＋人物）。cast が空なら一枚絵で1 */
export function castImageLayerNeed(cast){
  return Array.isArray(cast) && cast.length ? 1 + cast.length : 1;
}

/** 層の並びが上限に収まっているか（まとめて置き換えるとき用） */
export function layersWithinLimit(layers){
  const list = Array.isArray(layers) ? layers : [];
  if (list.length > MAX_LAYERS_PER_PANEL)
    return { ok:false, limit:MAX_LAYERS_PER_PANEL, count:list.length, kind:'any',
             message:`1コマに積めるのは ${MAX_LAYERS_PER_PANEL} 層までです（${list.length} 層）` };
  const n = list.filter(L => L && L.kind === 'image').length;
  if (n > MAX_IMAGE_LAYERS_PER_PANEL)
    return { ok:false, limit:MAX_IMAGE_LAYERS_PER_PANEL, count:n, kind:'image',
             message:`1コマに積める画像は ${MAX_IMAGE_LAYERS_PER_PANEL} 枚までです（${n} 枚）` };
  return { ok:true };
}

/* 1ページ分の構成（applyPlan / GUIの runPlan）を流し込んだとき、そのコマが何層に
   なるかを数える。コマの層を使うのは text（ナレーション）と fx（描き文字）だけ。
   ほかは clip:-1 のページ直置きになる（addObjectSilent の規則）。
   GUI と API に同じ検査を二重に書かないよう、数え方はここ1か所に置く。 */
export function planPanelLayerNeed(planPanel){
  // M-31: 非配列の lines を for...of すると文字単位に数えてしまう
  const lines = (planPanel && Array.isArray(planPanel.lines)) ? planPanel.lines : [];
  let n = 0;
  for (const ln of lines){
    const kind = ['bubble','rect','narration','text','fx'].includes(ln && ln.kind) ? ln.kind : 'bubble';
    if (kind === 'text' || kind === 'fx') n++;
  }
  return n;
}

/** 構成を流し込む前の、各コマの最終層数が上限に収まるか。
    keptCounts[i] は、そのコマに残る object 以外の層の数（画像・トーン）。
    count は適用するコマ数（構成よりコマ割りが少ないことがある）。 */
export function checkPlanLayers(plans, keptCounts, count){
  const list = Array.isArray(plans) ? plans : [];
  const kept = Array.isArray(keptCounts) ? keptCounts : [];
  // M-31: count が NaN だと Math.min が NaN になり検査が素通りする
  if (count != null && (typeof count !== 'number' || !Number.isFinite(count)))
    return { ok:false, code:'BAD_COUNT', total:NaN, limit:MAX_LAYERS_PER_PANEL,
             message:'適用するコマ数が不正です', hint:'構成を作り直してください' };
  const n = Math.min(count == null ? list.length : count, list.length);
  for (let i=0;i<n;i++){
    const total = (kept[i] || 0) + planPanelLayerNeed(list[i]);
    if (total > MAX_LAYERS_PER_PANEL)
      return { ok:false, code:'TOO_MANY_LAYERS', panelIndex:i, total, limit:MAX_LAYERS_PER_PANEL,
               message:`${i+1}コマ目が ${total} 層になります（1コマ ${MAX_LAYERS_PER_PANEL} 層まで）`,
               hint:'そのコマの行を減らすか、いらない層を消してから流し込んでください' };
  }
  return { ok:true };
}

/** AI構成と操作層の入力を、作品とUndoを変える前に検証する。 */
export function checkPlanInput(plan){
  if (!plan || !Array.isArray(plan.panels))
    return { ok:false, code:'MISSING_ARG', message:'panels が必要です',
             hint:'templates でコマ数を確認してから渡してください' };
  if (plan.panels.length === 0)
    return { ok:false, code:'BAD_PLAN', message:'構成にコマがありません',
             hint:'1コマ以上の構成を渡してください' };
  if (plan.panels.length > PANELS_MAX_PER_PAGE)
    return { ok:false, code:'TOO_MANY_PANELS', message:`構成は ${PANELS_MAX_PER_PAGE} コマまでです`,
             hint:'構成を短くしてからやり直してください' };
  const maxLines = 100; // 吹き出しはページ直置きもあるため、層の30件上限とは別に制限する
  for (let i=0;i<plan.panels.length;i++){
    const pl=plan.panels[i];
    if (!pl || typeof pl!=='object' || Array.isArray(pl) ||
        (pl.prompt!=null && typeof pl.prompt!=='string') ||
        (pl.lines!=null && !Array.isArray(pl.lines)))
      return { ok:false, code:'BAD_PLAN', message:`${i+1}コマ目の構成が不正です`,
               hint:'構成を作り直してください' };
    { const bad = intentShapeProblem(pl.intent);   // 演出意図の形が違えば全体を断る（AI の案は先に intentFromAI で整える）
      if (bad) return { ok:false, code:bad.code, message:`${i+1}コマ目: ${bad.message}`, hint:bad.hint }; }
    if ((pl.lines||[]).length > maxLines)
      return { ok:false, code:'TOO_MANY_LINES', message:`${i+1}コマ目の台詞が多すぎます（上限 ${maxLines} 行）`,
               hint:'台詞を減らしてからやり直してください' };
    for (const ln of pl.lines||[]){
      if (!ln || typeof ln!=='object' || Array.isArray(ln) ||
          (ln.kind!=null && typeof ln.kind!=='string') ||
          (ln.text!=null && typeof ln.text!=='string'))
        return { ok:false, code:'BAD_PLAN', message:`${i+1}コマ目の台詞が不正です`,
                 hint:'構成を作り直してください' };
      const sp = panelNameProblem(ln.speaker, 'speaker');   // 話し手（吹き出しには描かない）。AI の案は先に planIntentFromAI で外す
      if (sp) return { ok:false, code:'BAD_PLAN', message:`${i+1}コマ目の台詞: ${sp}`, hint:SPEAKER_HINT };
    }
  }
  return { ok:true };
}

/* applySpec が組み立てた「最終構成」（ページ配列）を、作品へ反映する前に検証する。
   副作用のない純粋関数なので、これを通ってから一括で採用できる。見るもの：
     - 各コマの層数が上限に収まっているか（layersWithinLimit）
     - object 層の参照が、同じページに実在するか（孤児を許さない）
     - object 層が指す吹き出しの所属コマと、載せたコマが一致するか
     - clip>=0 の吹き出しが、ちょうど1つの object 層に載っているか
       （数を数えるので、同じ吹き出しを指す層が2つある重複も断る）
   保存データの読み込み（restore）は repairObjectLayers で壊れた層を直してから読むが、applySpec の入力は
   書き手の宣言なので、曖昧なものは黙って直さず断る（扱いが違う）。層数の上限超えはどちらも断る。 */
/** 1ページのコマ数と、コマ（と引き上げた形）の頂点数の上限を確かめる（M-29）。問題が無ければ null */
export function pageShapeProblem(panels, pageLayers, pageIndex = 0){
  const list = Array.isArray(panels) ? panels : [];
  if (list.length > PANELS_MAX_PER_PAGE)
    return { ok:false, code:'TOO_MANY_PANELS', message:`${pageIndex+1}ページ目のコマが多すぎます（${list.length}個。上限 ${PANELS_MAX_PER_PAGE}個）`,
             hint:'1ページのコマを減らすか、ページを分けてください' };
  for (const p of list){
    const n = Array.isArray(p?.poly) ? p.poly.length : 0;
    if (n > POLY_MAX_POINTS)
      return { ok:false, code:'TOO_MANY_POINTS', message:`${pageIndex+1}ページ目のコマ ${p.id || ''} の頂点が多すぎます（${n}個。上限 ${POLY_MAX_POINTS}個）`,
               hint:'コマの形を単純にしてください' };
  }
  for (const L of Array.isArray(pageLayers) ? pageLayers : []){
    const n = Array.isArray(L?.liftPoly) ? L.liftPoly.length : 0;
    if (n > POLY_MAX_POINTS)
      return { ok:false, code:'TOO_MANY_POINTS', message:`${pageIndex+1}ページ目の引き上げた形の頂点が多すぎます（${n}個。上限 ${POLY_MAX_POINTS}個）`,
               hint:'形を単純にしてください' };
  }
  return null;
}
export function validateSpecPages(pages){
  const list = Array.isArray(pages) ? pages : [];
  const pageIds=new Set();
  for (let i=0;i<list.length;i++){
    const pg = list[i] || {};
    if(pg.id!==undefined){ if(typeof pg.id!=='string'||!pg.id||pageIds.has(pg.id)) return {ok:false,code:'DUP_ID',message:'ページIDが不正または重複しています'}; pageIds.add(pg.id); }
    const panels = Array.isArray(pg.panels) ? pg.panels : [];
    const objects = Array.isArray(pg.objects) ? pg.objects.filter(Boolean) : [];
    const fail = message => ({ok:false,code:'BAD_PAGE_LAYER',message,hint:'ページの層の値とIDを確認してください'});
    { const shape = pageShapeProblem(panels, pg.pageLayers, i);   // コマ数・頂点数の上限（M-29）。重い処理の前に断る
      if (shape) return shape; }
    if(pg.pageLayers!==undefined && !Array.isArray(pg.pageLayers)) return fail('pageLayers は配列です');
    const ids=new Set();
    for(const item of [...panels,...objects,...(pg.pageLayers||[])]){
      if(!item || typeof item!=='object') return fail('ページの要素が不正です');
      if(item.id!==undefined){ if(typeof item.id!=='string'||!item.id||ids.has(item.id)) return {ok:false,code:'DUP_ID',message:'ページ内のIDが不正または重複しています'}; ids.add(item.id); }
    }
    for(const L of pg.pageLayers||[]){
      if(!L || !['image','tone'].includes(L.kind)) return fail('ページの層の種類が不正です');
      if(L.kind==='image' && L.src!==undefined && (typeof L.src!=='string'||!/^data:image\//.test(L.src))) return fail('ページ画像は data:image のみ使えます');
      if(L.kind==='tone' && !TONES.some(t=>t[0]===L.tone)) return fail('トーンが不正です');
      for(const k of ['sx','sy','scale','rot','opacity','speed','offset']) if(L[k]!==undefined && (typeof L[k]!=='number'||!Number.isFinite(L[k]))) return fail(`${k} は有限の数値です`);
      if(L.scale!==undefined && L.scale<=0) return fail('scale は正の数値です');
      if(L.opacity!==undefined && (L.opacity<0||L.opacity>100)) return fail('opacity は0〜100です');
      if(L.visible!==undefined && typeof L.visible!=='boolean') return fail('visible は真偽値です');
      if(L.liftPoly!==undefined && (!Array.isArray(L.liftPoly)||L.liftPoly.length<3||!L.liftPoly.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))) return fail('liftPoly が不正です');
      if(L.liftFrom!==undefined && typeof L.liftFrom!=='string') return fail('liftFrom（引き上げたコマのID）は文字列です');
    }
    const byId = new Map(objects.map(o => [o.id, o]));
    const refCount = new Map();   // objectId -> そのページで object 層に現れた回数
    for (let k=0;k<panels.length;k++){
      const panel = panels[k] || {};
      const layers = Array.isArray(panel.layers) ? panel.layers : [];
      const layerIds=new Set();
      for(const L of layers){if(L?.id!==undefined){if(layerIds.has(L.id))return {ok:false,code:'DUP_ID',message:'コマ内の層IDが重複しています'};layerIds.add(L.id);}}
      const lim = layersWithinLimit(layers);
      if (!lim.ok)
        return { ok:false, code:'TOO_MANY_LAYERS',
                 message:`${i+1}ページ目 ${panel.id || ''}: ${lim.message}`,
                 hint: lim.kind==='image' ? '画像の層を減らしてください' : '層を減らしてください' };
      for (const L of layers){
        if (!L || L.kind !== 'object') continue;
        const o = byId.get(L.objectId);
        if (!o)
          return { ok:false, code:'ORPHAN_OBJECT_LAYER',
                   message:`${i+1}ページ目 ${panel.id || ''}: 層が同じページに無い吹き出しを指しています（${L.objectId}）`,
                   hint:'layers の objectId を、そのページの balloons の id に合わせてください' };
        if (o.clip !== k)
          return { ok:false, code:'OBJECT_LAYER_MISMATCH',
                   message:`${i+1}ページ目 ${panel.id || ''}: 吹き出し ${o.id} はコマ ${k+1} に属していません`,
                   hint:'その吹き出しを載せるコマの層へ入れるか、吹き出しの clip を合わせてください' };
        refCount.set(L.objectId, (refCount.get(L.objectId) || 0) + 1);
      }
    }
    for (const [id, n] of refCount){
      if (n > 1)
        return { ok:false, code:'DUP_OBJECT_LAYER',
                 message:`${i+1}ページ目: 吹き出し ${id} を指す層が ${n} 個あります（1つだけにしてください）`,
                 hint:'同じ吹き出しへの object 層は1つにしてください' };
    }
    for (const o of objects){
      if (o.clip >= 0 && !refCount.has(o.id))
        return { ok:false, code:'MISSING_OBJECT_LAYER',
                 message:`${i+1}ページ目: 吹き出し ${o.id} がどの層にも載っていません`,
                 hint:'layers に object 層として含めてください' };
    }
  }
  return { ok:true };
}

/* 保存データを読み込むとき（restore）に、壊れた「吹き出しの層」を直す。validateSpecPages と対になる。
   applySpec の入力は書き手の宣言なので曖昧なものは断るが、保存データは利用者の作品なので、
   直せるものは直して開く（断ると作品ごと開けなくなる）。直した数は返すので、呼び出し側で知らせられる。
   直すもの：
     - 消えた吹き出しを指す層（孤児）… 外す
     - 同じ吹き出しを指す2つ目以降の層 … 外す
     - 吹き出しの所属コマ（clip）と違うコマに載った層 … 外す（下で所属コマへ載せ直す）
     - コマに収める指定（clip>=0）なのに、どの層にも載っていない吹き出し … 所属コマの層の末尾へ載せる。
       コマが無い・満杯ならページ直置き（ページの中に収める）へ移す
   IDの重複や層数の上限超えは直さない（validateSpecPages がそのまま断る） */
export function repairObjectLayers(page){
  const report = { orphan:0, duplicate:0, mismatch:0, attached:0, detached:0, total:0 };
  if (!page || typeof page !== 'object') return report;
  const panels = Array.isArray(page.panels) ? page.panels : [];
  const objects = Array.isArray(page.objects) ? page.objects.filter(o => o && typeof o === 'object') : [];
  const byId = new Map(objects.map(o => [o.id, o]));
  const onLayer = new Set();
  const layerIds = new Set();
  panels.forEach(p => (p && Array.isArray(p.layers) ? p.layers : []).forEach(L => { if (L && typeof L.id === 'string') layerIds.add(L.id); }));
  let seq = 0;
  const newId = () => { let id; do { id = 'l-fix' + (++seq); } while (layerIds.has(id)); layerIds.add(id); return id; };
  panels.forEach((p, k) => {
    if (!p || !Array.isArray(p.layers)) return;
    p.layers = p.layers.filter(L => {
      if (!L || L.kind !== 'object') return true;
      const o = byId.get(L.objectId);
      if (!o){ report.orphan++; return false; }
      if (onLayer.has(L.objectId)){ report.duplicate++; return false; }
      if (o.clip !== k){ report.mismatch++; return false; }
      onLayer.add(L.objectId);
      return true;
    });
  });
  for (const o of objects){
    if (!(typeof o.clip === 'number' && o.clip >= 0) || onLayer.has(o.id)) continue;
    const p = panels[o.clip];
    if (p && Array.isArray(p.layers) && layerRoom(p.layers, 'object').ok){
      p.layers.push({ id:newId(), kind:'object', objectId:o.id, visible:true });
      report.attached++;
    } else {
      o.clip = -1; o.keepInPage = true;
      report.detached++;
    }
    onLayer.add(o.id);
  }
  report.total = report.orphan + report.duplicate + report.mismatch + report.attached + report.detached;
  return report;
}

// パネルの参照素材を配列に正規化する。旧形式（refAsset が単数の文字列）も読める
export function panelRefIds(panel){
  if (!panel) return [];
  if (Array.isArray(panel.refAssets)) return panel.refAssets.filter(x => typeof x === 'string' && x);
  if (typeof panel.refAsset === 'string' && panel.refAsset) return [panel.refAsset];   // v1互換
  return [];
}

export const REFERENCE_INSTRUCTION =
  'use the attached reference image: draw the exact same character and the same art style as the reference, keeping face, hair, outfit, proportions consistent';
// 複数枚のとき。「1枚目の人物」ではなく「すべての人物」を保つことを明示しないと、
// 2枚目以降が無視されて別人になる（実機で4コマ目の男の子が変わった事例）
export const REFERENCE_INSTRUCTION_MULTI =
  'use ALL the attached reference images: each one shows a character that must appear; draw every one of them with the exact same face, hair, outfit and proportions as its reference, in the same art style';

export function referenceInstruction(n){
  return n >= 2 ? REFERENCE_INSTRUCTION_MULTI : REFERENCE_INSTRUCTION;
}

/* 描き直し（今のコマの絵を1枚目の参照として渡し、指示した部分だけ変えてもらう）。
   一枚絵で出てきた絵の一部が気に入らないとき、最初から作り直さずに済ませるための道。
   画素単位で同じにはならない（画像AIは毎回描き直す）。そこは仕様として受け入れる。 */
// 描き直しで「頼んだ所だけ変え、ほかは同じに保つ」文と、人物参照の扱いの文（3つの組み立てで共通。#139 の 6：以前は3か所に複写）
const REDRAW_KEEP = 'redraw it applying ONLY the change requested above, and keep everything else identical: same composition, same framing, same camera angle, same characters, same art style, same background, same colors';
const CHARREF_KEEP = 'draw those characters with the exact same face, hair, outfit and proportions as their reference';
export const REDRAW_INSTRUCTION =
  'the FIRST attached image is the current artwork of this panel. ' + REDRAW_KEEP;

export function redrawInstruction(extraRefs){
  return extraRefs > 0
    ? REDRAW_INSTRUCTION + '. the other attached images are character references: ' + CHARREF_KEEP
    : REDRAW_INSTRUCTION;
}

/* 段階H（画風の見本）。見本は「絵柄の参考」であって登場人物の指定ではない。
   見本を実際に送ったときだけ、この文を参照指示の先頭に置く（送っていないのに
   「1枚目は見本」と言わない） */
export const STYLEREF_INSTRUCTION =
  'the FIRST attached image is a STYLE reference for the overall art style only; do NOT treat the person in it as a character and do not copy that person';

// 描き直しで見本が先頭に来るときは、元画像は2枚目になる。順番を取り違えないよう専用の文にする
export function redrawInstructionStyled(characterRefs){
  let s = STYLEREF_INSTRUCTION
    + '. the SECOND attached image is the current artwork of this panel. ' + REDRAW_KEEP;
  if (characterRefs > 0)
    s += '. the other attached images (3rd onward) are character references: ' + CHARREF_KEEP;
  return s;
}

/* 見本と描き直し元が同じ画像のとき。重複除去で1枚になるので、その1枚が両方を兼ねる。
   2枚目は無い。人物参照は2枚目以降に来る */
export function redrawInstructionCombined(characterRefs){
  let s = 'the FIRST attached image is BOTH the current artwork of this panel AND the style reference; ' + REDRAW_KEEP;
  if (characterRefs > 0)
    s += '. the later attached images (2nd onward) are character references: ' + CHARREF_KEEP;
  return s;
}

/* 人形の下絵。写すのはポーズ・構図・位置だけ。余白の説明は、縦横比をそろえるために足した白い所まで背景を描いてもらうため */
const REF_ORDINALS = ['FIRST', 'SECOND', 'THIRD', 'FOURTH'];
export function figureGuideInstruction(index, chars){
  let s = `the ${REF_ORDINALS[index-1]} attached image is a POSE AND LAYOUT GUIDE made with plain posing mannequins. Match it exactly for: each figure's pose and limb positions, the camera angle, the framing, and the position and size of every figure in the frame. `
    + 'Use it ONLY for that. Do NOT copy the mannequin itself: no bald head, no bare feet, no blank face, no doll body, and do not trace its lines. Draw the characters described in the text above, with their own face, hair, clothes and shoes. '
    + 'Blank areas of the guide are empty space, not borders: fill the whole frame edge to edge with the scene';
  if (chars > 0)
    s += `. the later attached images (from the ${REF_ORDINALS[index]} onward) are character references: ${CHARREF_KEEP}, in the poses of the guide`;
  return s;
}

/* 参照の末尾に足す文を、送る構成に合わせて選ぶ。番号は実際に送る配列に合わせる。
   - 見本あり・描き直し・別画像 → 見本が1枚目、元画像が2枚目、人物参照は3枚目以降
   - 見本と描き直し元が同一画像 → 1枚目が兼用、人物参照は2枚目以降（2枚目は無い）
   - 見本あり・通常生成 → 見本が1枚目、人物参照は2枚目以降
   - 人形の下絵あり（通常生成だけ）→ 見本があれば見本が1枚目、下絵がその次、人物参照は下絵のあと
   - 見本なし → 従来どおり（人物参照のみ） */
export function imageRefInstruction({ styleRefIncluded, currentIsStyle, redraw, characterCount, guideIndex = 0 }){
  const chars = Math.max(0, characterCount | 0);
  if (guideIndex > 0) return (styleRefIncluded ? STYLEREF_INSTRUCTION + '. ' : '') + figureGuideInstruction(guideIndex, chars);
  if (redraw){
    if (currentIsStyle) return redrawInstructionCombined(chars);
    return styleRefIncluded ? redrawInstructionStyled(chars) : redrawInstruction(chars);
  }
  if (styleRefIncluded){
    let s = STYLEREF_INSTRUCTION;
    if (chars > 0)
      s += '. the other attached images (2nd onward) are character references: draw those characters with the exact same face, hair, outfit and proportions as their reference, in the same art style';
    return s;
  }
  return referenceInstruction(chars);
}

/* 生成に実際に送る参照画像を決める。DOM に触れない純粋関数。
   - 見本（styleSrc）は先頭。すでに refAssets に入っていれば二重に足さない
   - 描き直しの元画像（currentSrc）は見本の次
   - MAX_REFS は「実際に送る画像全体」で見る。見本を足すと超えるときは見本を足さず理由を返す
   - 参照を使えない提供元では見本を送らず、理由を返す（黙って無視しない）
   - 人形の下絵（guideSrc）は見本の次。枚数に数える。送れないとき（参照を使えない提供元・上限超過）は、下絵なしで続けず断る
   戻り値: { ok, refs, styleRefIncluded, hasCurrent, characterCount, notices } または
           { ok:false, error:{code,message,hint}, ... } */
export function composeImageRefs({ styleSrc, currentSrc, assetSrcs, supportsRefs = true, maxRefs = MAX_REFS, guideSrc = null }){
  const notices = [], guide = (typeof guideSrc === 'string' && guideSrc) ? guideSrc : null;
  const cur = (typeof currentSrc === 'string' && currentSrc) ? currentSrc : null;
  const assets = (Array.isArray(assetSrcs) ? assetSrcs : []).filter(s => typeof s === 'string' && s);
  // 人物参照（元画像と重複するものは除く）
  const chars = [];
  for (const s of assets) if (s !== cur && !chars.includes(s)) chars.push(s);
  const base = (cur ? [cur] : []).concat(guide ? [guide] : [], chars);
  const guideOff = 'または、「人形を下絵にする」をオフにすると、下絵なしで作れます';

  if (base.length > maxRefs)
    return { ok:false, styleRefIncluded:false, currentIsStyle:false, hasCurrent:!!cur, characterCount:chars.length, refs:[],
             notices, supportsRefs, guideIndex:0,
             error: guide ? { code:'TOO_MANY_REFS', message:`人形の下絵を足すと、参照できる画像の上限（${maxRefs}枚）を超えます`, hint:'参照する素材を減らしてください。' + guideOff }
               : { code:'TOO_MANY_REFS', message:`参照できるのは ${maxRefs} 枚までです（元画像と素材で ${base.length} 枚）`,
                     hint:'参照する素材を減らしてください' } };

  if (guide && !supportsRefs)
    return { ok:false, styleRefIncluded:false, currentIsStyle:false, hasCurrent:!!cur, characterCount:chars.length, refs:[], notices, supportsRefs, guideIndex:0,
             error:{ code:'FIGURE_GUIDE_UNSUPPORTED', message:'この提供元では、人形を下絵として画像AIに送れません（参照はGoogleのみ）', hint:'画像AIに「Google（Gemini画像）」を選んでください。' + guideOff } };

  const style = (typeof styleSrc === 'string' && styleSrc) ? styleSrc : null;
  const sameAsCurrent = !!(style && cur && style === cur);   // 見本と描き直し元が同一画像
  let styleRefIncluded = false;
  if (style){
    if (!supportsRefs){
      notices.push({ code:'STYLE_REF_UNSUPPORTED',
        message:'この提供元では参照画像を使えません（参照はGoogleのみ）。画風の見本は送りません' });
    } else if (sameAsCurrent || base.includes(style)){
      styleRefIncluded = true;   // すでに入っている。先頭へ回すだけで二重には足さない
    } else if (base.length + 1 > maxRefs){
      notices.push({ code:'STYLE_REF_OVER_LIMIT',
        message:`参照が ${maxRefs} 枚の上限に達しているため、画風の見本は送りません` });
    } else {
      styleRefIncluded = true;
    }
  }
  const currentIsStyle = styleRefIncluded && sameAsCurrent;   // 1枚で見本と元画像を兼ねる

  const refs = [];
  if (styleRefIncluded) refs.push(style);
  for (const s of base) if (!refs.includes(s)) refs.push(s);
  const characterCount = refs.filter(s => s !== style && s !== cur && s !== guide).length;
  // 参照を使えない提供元に素材の参照が残っていると、そのまま送れない（callImage が明示して止める）
  if (!supportsRefs && refs.length > 0 && !styleRefIncluded)
    notices.push({ code:'REFS_UNSUPPORTED',
      message:'この提供元では参照画像と描き直しを使えません（参照はGoogleのみ）。素材の参照も送れません' });
  return { ok:true, refs, styleRefIncluded, currentIsStyle, hasCurrent:!!cur, characterCount, notices, supportsRefs, guideIndex:guide ? refs.indexOf(guide) + 1 : 0 };
}

// refs は data URL（data:image/...;base64,xxx）の配列。不正な形は例外で教える。
// instruction を渡すと、参照があるときに末尾へ足す文をそれに差し替える（描き直し用）
// aspect を渡すと、できる絵の縦横比を指定する（人形の下絵を送るときだけ。省くと本文は今までと同じ）
export function googleImageBody(prompt, refs, instruction, aspect){
  const list = (Array.isArray(refs) ? refs : []).filter(r => r != null && r !== '');
  const tail = typeof instruction === 'string' && instruction ? instruction : referenceInstruction(list.length);
  const parts = [{ text: list.length ? prompt + joinSuffix([tail]) : String(prompt || '') }];
  for (const r of list){
    const m = /^data:([^;,]+)?;base64,([A-Za-z0-9+/=]+)$/s.exec(String(r));
    if (!m)
      throw new Error('参照画像は data:image/...;base64,… の形で渡してください: ' + String(r).slice(0, 40));
    parts.push({ inlineData: { mimeType: m[1] || 'image/png', data: m[2] } });
  }
  return { contents: [{ role: 'user', parts }], ...(aspect ? { generationConfig: { imageConfig: { aspectRatio: aspect } } } : {}) };
}

/* =========================================================================
   素材ストック（段階B）の純粋ロジック。DOM に触れないので Node でも動く。
   保持形式の判断材料（実測）は PR を参照。要点だけ：
   - 写真調PNG(1024px)は2〜4MBで localStorage(目安5MB)に2枚入らない
   - JPEG(85%)なら約1/12。透過がある場合だけPNGに残す（段階Dの切り抜き対応）
   - data URL 文字列は quota 単位（UTF-16）とほぼ1:1なので bytes=文字列長で管理する
   ========================================================================= */
export const STOCK_MAX_COUNT = 30;          // 件数の背止め（UI管理性・snapshot解析コスト）
export const STOCK_MAX_CHARS = 2621440;     // 素材合計の上限 ≒ 2.5MiB（作品本体の分を残す）

export function stockBytes(list){
  return (list || []).reduce((s, a) => s + (+(a && a.bytes) || 0), 0);
}

// 素材1件を正規化する。不正なら null。id が無ければ空のまま（呼び出し側で採番）
// origin（hand/ai/upload）は文字列なら保持し、欠落・非文字列は ''（表示上は不明扱い）
export function normalizeAsset(a){
  if (!a || typeof a.src !== 'string' || !a.src.startsWith('data:')) return null;
  return { id: String(a.id || ''), src: a.src,
           prompt: String(a.prompt || ''), at: +a.at || 0,
           w: +a.w || 0, h: +a.h || 0,
           bytes: a.src.length, fmt: String(a.fmt || ''),   // 大きさは中身から数える。作品ファイルの申告は信じない（旧監査 M-16）
           ext: String(a.ext || ''), origin: typeof a.origin === 'string' ? a.origin : '' };
}

// 素材の出所。未知の値は 'unknown' にまとめる（無害な既定）
export const STOCK_ORIGINS = ['hand', 'ai', 'upload'];
export function assetOrigin(a){
  const o = a && a.origin;
  return STOCK_ORIGINS.includes(o) ? o : 'unknown';
}

// 一覧用の並べ替え・絞り込み（純粋）。同一参照を返すので書換えには使わないこと
// order:'new'|'old'（at基準）、origin:'all'|手描き等の出所
export function filterStockAssets(list, opts){
  const o = (opts && opts.origin) || 'all';
  const order = (opts && opts.order) || 'new';
  const arr = (list || []).filter(a => o === 'all' || assetOrigin(a) === o);
  arr.sort((x, y) => order === 'old' ? (x.at || 0) - (y.at || 0) : (y.at || 0) - (x.at || 0));
  return arr;
}

// 容量・件数の使用状況（stockBytes と同じ文字数単位）
export function stockUsage(list){
  const n = (list || []).length, b = stockBytes(list);
  return { count: n, bytes: b,
           countRate: STOCK_MAX_COUNT ? n / STOCK_MAX_COUNT : 0,
           bytesRate: STOCK_MAX_CHARS ? b / STOCK_MAX_CHARS : 0 };
}

// 上限を超えた分を古い順（先頭）から落とす。list を直接変更し、落としたidを返す
export function enforceStockBudget(list){
  const ev = [];
  while (list.length > STOCK_MAX_COUNT) ev.push(list.shift().id);
  while (list.length && stockBytes(list) > STOCK_MAX_CHARS) ev.push(list.shift().id);
  return ev;
}

/* =========================================================================
   手描き (#33 Stage A) の純粋ロジック。DOM に触れないので Node でも動く。
   - 検証・ラスタ化・容量計画・指紋はここ。Canvas との受渡しは UI 側。
   - スタンプは二値（アンチエイリアスなし）で決定的。同じ入力画素＋同じop列は
     同じ画素を返す。意図的な繰り返しは収束し、通信上の再送は op 層の
     requestId 契約（UI側）で再適用しない。両者を混同しないこと。
   - 容量の単位は data URL 文字列長（bytes=文字列長）にそろえる。
     PNGバイナリ長と混同しないこと。
   ========================================================================= */
export const PAINT_MAX_OPS = 200;        // 1要求の op 上限（入力サイズの背止め）
export const PAINT_MAX_POINTS = 2000;    // 1 op の点列上限
export const PAINT_WIDTH_MIN = RANGES.paintWidth.min;   // 太さ下限 px
export const PAINT_WIDTH_MAX = RANGES.paintWidth.max;   // 太さ上限 px
export const PAINT_DIM_MAX = 2048;       // 新規キャンバス各辺の上限（STOCK_DIMS の最大にそろえる）
export const PAINT_FILL_TOL_MAX = 100;   // 塗り許容差の上限
export const PAINT_FILL_TOL_DEFAULT = 32; // 塗り許容差の既定（画面の塗りつぶしもこれを使う）
export const PAINT_REQUEST_ID_MAX = 128; // requestId 文字数上限
export const PAINT_RESEND_RING = 50;     // 再送記録の保持件数（メモリ内のみ）
export const PAINT_TIPS = ['round', 'flat', 'fude', 'crayon', 'gpen'];
export const PAINT_TOOLS = ['pen', 'fill', 'erase', 'spray'];   // spray は「道具」として追加（#54 第2弾 R2）
export const PAINT_OPACITY_MIN = RANGES.paintOpacity.min, PAINT_OPACITY_MAX = RANGES.paintOpacity.max;    // 色の透明度（%）。pen系のみに適用（#54 R3）
export const PAINT_MAX_COVER = 1 << 26;  // pen/erase/spray の総走査画素の上限（約6700万。重い処理の前に算術だけで判定する）
export const PAINT_MAX_PIXELS = 2048 * 2048; // 追描元を含めた処理画素の上限（PAINT_DIM_MAX の正方形）

/* 決定的な擬似乱数（画素座標と種から）。Math.random も時刻も使わない。
   crayon の粒状・fude の端のかすれ・spray の散布に使う。同じ入力なら同じ画素になる */
export function hash2i(x, y, s){
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// 短い指紋（FNV-1a 32bit）。元画像の版照合・再送判定用。暗号用途ではない
export function fingerprintStr(s){
  let h = 0x811c9dc5;
  s = String(s == null ? '' : s);
  for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ('0000000' + (h >>> 0).toString(16)).slice(-8);
}

// paint 引数の検証と正規化。作品・Undoに触れない。
// 成功時は {ok:true, norm}、失敗時は {ok:false, code, message, hint}
/* 手描き（paint）と消しゴム（erase）で共通の検査（#139 の 6：以前は2つの関数に同じ検査を複写していた）。
   エラーコードの頭（PAINT／ERASE）と例文だけが違うので、呼ぶ側が渡す */
const PRESSURE_UNSUPPORTED = ['PRESSURE_UNSUPPORTED', '筆圧には未対応です', 'pressure を付けずに送ってください（太さ widthPx で指定）'];
function paintRequestError(a, bad){
  if (typeof a.requestId !== 'string' || !a.requestId || a.requestId.length > PAINT_REQUEST_ID_MAX)
    return bad('BAD_REQUEST_ID', `requestId は1〜${PAINT_REQUEST_ID_MAX}文字の文字列で指定してください`,
      '利用者の1操作ごとに一意なid（UUID推奨）を発行してください。再送時は同じid・同じ内容で送ってください');
  if (a.pressure !== undefined) return bad(...PRESSURE_UNSUPPORTED);
  return null;
}
function paintExpect(e, bad, code, hint){
  if (e === undefined) return { expect: null };
  if (!e || typeof e !== 'object' || (e.doc !== undefined && typeof e.doc !== 'string') || (e.baseFp !== undefined && typeof e.baseFp !== 'string'))
    return { error: bad(code, 'expect は {doc, baseFp} のオブジェクトです', hint) };
  const expect = {};
  if (e.doc !== undefined) expect.doc = e.doc;
  if (e.baseFp !== undefined) expect.baseFp = e.baseFp;
  return { expect };
}
function paintPointsError(points, k, bad, code, example){
  if (!Array.isArray(points) || points.length < 1 || points.length > PAINT_MAX_POINTS)
    return bad(code, `${k + 1}件目の points は1〜${PAINT_MAX_POINTS}点の配列です`, example);
  for (const pt of points){
    if (!Array.isArray(pt) || pt.length < 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number' ||
        !Number.isFinite(pt[0]) || !Number.isFinite(pt[1]))
      return bad(code, `${k + 1}件目の points に不正な座標があります`, '各点は数値の [x,y] です。文字列は受け付けません');
  }
  return null;
}
export function validatePaintArgs(a){
  const bad = (code, message, hint) => ({ ok:false, code, message, hint });
  if (!a || typeof a !== 'object')
    return bad('BAD_PAINT_OPS', 'paint の指定はオブジェクトです', '例: {requestId:"...", image:{w:1024,h:1024}, ops:[...]}');
  { const e = paintRequestError(a, bad); if (e) return e; }
  const im = a.image;
  let image = null;
  if (im == null)
    return bad('BAD_PAINT_IMAGE', 'image が必要です', '新規は {w,h}、既存素材への追描は {assetId} を指定してください');
  if (typeof im !== 'object')
    return bad('BAD_PAINT_IMAGE', 'image はオブジェクトです', '新規は {w,h}、既存素材への追描は {assetId} を指定してください');
  if (im.assetId !== undefined){
    if (typeof im.assetId !== 'string' || !im.assetId)
      return bad('BAD_PAINT_IMAGE', 'assetId は素材のid（文字列）です', 'assets action:list で id を確認してください');
    if (im.w !== undefined || im.h !== undefined)
      return bad('BAD_PAINT_IMAGE', 'assetId と w/h の両方は指定できません', '追描は {assetId} のみ、新規は {w,h} のみを使ってください');
    image = { assetId: im.assetId };
  } else {
    if (!Number.isInteger(im.w) || im.w < 1 || im.w > PAINT_DIM_MAX ||
        !Number.isInteger(im.h) || im.h < 1 || im.h > PAINT_DIM_MAX)
      return bad('BAD_PAINT_IMAGE', `w/h は1〜${PAINT_DIM_MAX}の整数で指定してください`,
        '例: {w:1024,h:1024}。素材の長辺上限にそろえています');
    image = { w: im.w, h: im.h };
  }
  if (!Array.isArray(a.ops) || a.ops.length < 1 || a.ops.length > PAINT_MAX_OPS)
    return bad('BAD_PAINT_OPS', `ops は1〜${PAINT_MAX_OPS}件の配列で指定してください`,
      '1ストローク＝1 op の目安で送ってください');
  const ex = paintExpect(a.expect, bad, 'BAD_PAINT_OPS', '再送時に想定する文書と元画像の版を文字列で付けてください');
  if (ex.error) return ex.error;
  const expect = ex.expect;
  const normOps = [];
  for (let k = 0; k < a.ops.length; k++){
    const o = a.ops[k];
    if (!o || typeof o !== 'object' || !PAINT_TOOLS.includes(o.tool))
      return bad('BAD_PAINT_OP', `${k + 1}件目の tool が不正です`, "使えるのは 'pen' / 'spray' / 'fill' / 'erase' です");
    if (o.pressure !== undefined) return bad(...PRESSURE_UNSUPPORTED);
    if (o.tool === 'fill'){
      if (!Array.isArray(o.at) || o.at.length < 2 ||
          typeof o.at[0] !== 'number' || typeof o.at[1] !== 'number' ||
          !Number.isFinite(o.at[0]) || !Number.isFinite(o.at[1]))
        return bad('BAD_PAINT_POINTS', `${k + 1}件目の fill には開始点 at:[x,y] が必要です`, '例: {tool:"fill", at:[100,200], color:"#ff0000"}。数値で指定してください');
      const tol = o.tolerance === undefined ? PAINT_FILL_TOL_DEFAULT : o.tolerance;
      if (typeof tol !== 'number' || !Number.isFinite(tol) || tol < 0 || tol > PAINT_FILL_TOL_MAX)
        return bad('BAD_PAINT_OP', `${k + 1}件目の tolerance は0〜${PAINT_FILL_TOL_MAX}です`, `省略時は${PAINT_FILL_TOL_DEFAULT}です`);
      normOps.push({ tool: 'fill', at: [o.at[0], o.at[1]], color: null, tolerance: tol });
    } else {
      { const e = paintPointsError(o.points, k, bad, 'BAD_PAINT_POINTS', '例: {tool:"pen", points:[[0,0],[10,20]], color:"#000000", widthPx:8}'); if (e) return e; }
      const tip = o.tip === undefined ? 'round' : o.tip;
      if (!PAINT_TIPS.includes(tip))
        return bad('BAD_PAINT_TIP', `${k + 1}件目の tip が不正です`, `使えるのは ${PAINT_TIPS.join(' / ')} です`);
      const wd = o.tool === 'erase' && o.widthPx === undefined ? RANGES.eraseWidth.def : o.widthPx;
      if (typeof wd !== 'number' || !Number.isFinite(wd) || Math.round(wd) < PAINT_WIDTH_MIN || Math.round(wd) > PAINT_WIDTH_MAX)
        return bad('BAD_PAINT_WIDTH', `${k + 1}件目の widthPx は${PAINT_WIDTH_MIN}〜${PAINT_WIDTH_MAX}です`, `省略できるのは erase のみ（既定${RANGES.eraseWidth.def}）です`);
      const op = { tool: o.tool, points: o.points.map(pt => [pt[0], pt[1]]),
                   color: null, widthPx: Math.round(wd), tip };
      // 透明度は pen 系（pen/spray）のみ。fill/erase は現行のまま（報告に理由を明記）
      if (o.tool === 'pen' || o.tool === 'spray'){
        const opa = o.opacity === undefined ? PAINT_OPACITY_MAX : o.opacity;
        if (typeof opa !== 'number' || !Number.isFinite(opa) || opa < PAINT_OPACITY_MIN || opa > PAINT_OPACITY_MAX)
          return bad('BAD_PAINT_OPACITY', `${k + 1}件目の opacity は${PAINT_OPACITY_MIN}〜${PAINT_OPACITY_MAX}です`, '省略時は100（不透明）です');
        op.opacity = Math.round(opa);
      }
      normOps.push(op);
    }
    if (o.tool !== 'erase'){
      if (typeof o.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(o.color))
        return bad('BAD_PAINT_COLOR', `${k + 1}件目の color は #rrggbb で指定してください`, '例: "#ff0000"');
      normOps[normOps.length - 1].color = o.color.toLowerCase();
    }
  }
  return { ok: true, norm: { requestId: a.requestId, image, ops: normOps, prompt: String((a.prompt == null ? '' : a.prompt)), expect } };
}

// 再送照合キー。ペイロード（対象指定・寸法・op列・prompt・expect）だけから作り、
// 現在の対象状態は含めない。保持中の同一要求はこの一致で前回結果を返す。
export function paintInputKey(norm){
  return JSON.stringify({ image: norm.image, ops: norm.ops, prompt: norm.prompt, expect: norm.expect || null });
}

/* =========================================================================
   消しゴム (#33 Stage B)：コマ内の画像層への消去（rev3 §3）
   - 対象はコマ内の選択画像層の複写のみ。ストック原本（state.assets）は書き換えない
   - 消去点はページ（紙面）座標で受け、層の表示変換（sx/sy/scale/rot・層の基準poly）
     の逆変換で層画像の画素空間へ写す。表示倍率（VIEW）は含まない（表示だけのため）
   - 検証・写像・ラスタ化は作品・Undoに触れない。確定は層srcの置換（Undo 1段）
   - 再送契約は paint と同じ（requestId＋入力指紋。同一要求は再適用せず前回結果）
   ========================================================================= */

// 消しゴム要求の検証と正規化。paint と同じ上限・規律（作品・Undoに触れない）。
// 成功時は {ok:true, norm}、失敗時は {ok:false, code, message, hint}
export function validateEraseArgs(a){
  const bad = (code, message, hint) => ({ ok:false, code, message, hint });
  if (!a || typeof a !== 'object')
    return bad('BAD_ERASE_ARGS', 'erase の指定はオブジェクトです',
      '例: {requestId:"...", panelId:"p1", layerId:"l1", ops:[{tool:"erase", points:[[100,200],[120,210]], widthPx:24}]}');
  { const e = paintRequestError(a, bad); if (e) return e; }
  // panelId は省略可。指定時はコマの層、省略時はページの層（pageLayers）が対象
  if (a.panelId !== undefined && (typeof a.panelId !== 'string' || !a.panelId))
    return bad('BAD_ERASE_ARGS', 'panelId はコマのid（文字列）です。ページの層を消すときは省略してください',
      'state コマンドで panels の id を確認してください');
  if (typeof a.layerId !== 'string' || !a.layerId)
    return bad('BAD_ERASE_ARGS', 'layerId は層のid（文字列）です', 'state コマンドで該当コマの layers か pageLayers の id を確認してください');
  if (!Array.isArray(a.ops) || a.ops.length < 1 || a.ops.length > PAINT_MAX_OPS)
    return bad('BAD_ERASE_OPS', `ops は1〜${PAINT_MAX_OPS}件の配列で指定してください`, '1ストローク＝1 op の目安で送ってください');
  const ex = paintExpect(a.expect, bad, 'BAD_ERASE_ARGS', '再送時に想定する文書と対象層の版を文字列で付けてください');
  if (ex.error) return ex.error;
  const expect = ex.expect;
  const normOps = [];
  for (let k = 0; k < a.ops.length; k++){
    const o = a.ops[k];
    if (!o || typeof o !== 'object' || o.tool !== 'erase')
      return bad('BAD_ERASE_OP', `${k + 1}件目の op は tool:'erase' だけを受け付けます`, '描く・塗るは assets action:paint を使ってください');
    if (o.pressure !== undefined) return bad(...PRESSURE_UNSUPPORTED);
    { const e = paintPointsError(o.points, k, bad, 'BAD_ERASE_POINTS', '例: {tool:"erase", points:[[100,200],[120,210]], widthPx:24}'); if (e) return e; }
    const tip = o.tip === undefined ? 'round' : o.tip;
    if (tip !== 'round' && tip !== 'flat')
      return bad('BAD_ERASE_TIP', `${k + 1}件目の tip は round / flat です`, '消しゴムは丸か四角かだけを選べます');
    const wd = o.widthPx === undefined ? RANGES.eraseWidth.def : o.widthPx;
    if (typeof wd !== 'number' || !Number.isFinite(wd) || Math.round(wd) < PAINT_WIDTH_MIN || Math.round(wd) > PAINT_WIDTH_MAX)
      return bad('BAD_ERASE_WIDTH', `${k + 1}件目の widthPx は${PAINT_WIDTH_MIN}〜${PAINT_WIDTH_MAX}です`, `省略時は${RANGES.eraseWidth.def}です`);
    normOps.push({ tool: 'erase', points: o.points.map(pt => [pt[0], pt[1]]),
                   color: null, widthPx: Math.round(wd), tip });
  }
  return { ok:true, norm:{ requestId:a.requestId, panelId:(a.panelId === undefined ? null : a.panelId), layerId:a.layerId, ops:normOps, expect } };
}

// 再送照合キー（paint と同じ規律）。対象指定・op列・expect だけから作り、
// 現在の対象状態は含めない。保持中の同一要求はこの一致で前回結果を返す
export function eraseInputKey(norm){
  return JSON.stringify({ panelId: norm.panelId, layerId: norm.layerId, ops: norm.ops, expect: norm.expect || null });
}

// 層の表示変換の逆変換（drawLayerImage と同じ式の逆）。ページ座標の1点を
// 層画像の画素座標へ写す。t: {sx,sy,scale,rot,poly}（poly はページ座標の層基準poly）。
// iw/ih は層画像の実寸法。整数化はしない（ラスタ化側で画素に丸める）
export function paperToImagePoint(pt, t, iw, ih){
  const b = bbox(t.poly);
  const s = layerScale(b.w, b.h, t, iw, ih);
  const cx = b.x + b.w / 2 + (t.sx || 0), cy = b.y + b.h / 2 + (t.sy || 0);
  const th = (t.rot || 0) * Math.PI / 180, co = Math.cos(th), si = Math.sin(th);
  const dx = pt[0] - cx, dy = pt[1] - cy;
  const rx = dx * co + dy * si, ry = -dx * si + dy * co;
  return [rx / s + iw / 2, ry / s + ih / 2];
}

// 確定直前照合用の対象指紋。src 以外に表示変換・コマ形・ページ寸法・**ページid**も
// 結果に影響するため含める（受入条件2。ページ複製はパネル・層idが同一になるため、
// ページidが無いと複製ページの層と区別できない。文書トークンは別に照合する）。
// t: {pageId, panelId, layerId, src, sx, sy, scale, rot, opacity, clip, poly, pageW, pageH}
export function eraseTargetKey(t){
  return 'erase:' + t.pageId + ':' + t.panelId + ':' + t.layerId + ':' +
    fingerprintStr(JSON.stringify([t.pageId, t.src, t.sx || 0, t.sy || 0,
      t.scale == null ? 100 : t.scale, t.rot || 0, t.opacity == null ? 100 : t.opacity,
      t.clip, t.poly, t.pageW, t.pageH]));
}

// 消しゴムの op列（ページ座標）を層画像の画素空間へ写す（決定的）。
// 点は表示変換の逆変換、太さは表示倍率で割る（ページ上で見えている太さのまま消える）。
// 最小2px：丸スタンプが画素中心を確実に捉えるための下限。
// 拡大表示のときは指定の太さより太く消えることがある（画素粒度の下限のため）。
// tip はそのまま
export function mapEraseOps(ops, t, iw, ih){
  const b = bbox(t.poly);
  const s = layerScale(b.w, b.h, t, iw, ih);
  return ops.map(o => ({ ...o, widthPx: Math.max(2, Math.round(o.widthPx / s)),
                         points: o.points.map(pt => paperToImagePoint(pt, t, iw, ih)) }));
}

// 線分を矩形でクリップする（Liang-Barsky）。範囲内なら端点をそのまま返す。
// 範囲外なら null。ラスタ化の走査量を抑え、巨大座標のハングを防ぐ
export function clipSegToBox(x0, y0, x1, y1, bx0, by0, bx1, by1){
  if (x0 >= bx0 && x0 <= bx1 && y0 >= by0 && y0 <= by1 &&
      x1 >= bx0 && x1 <= bx1 && y1 >= by0 && y1 <= by1) return [x0, y0, x1, y1];
  const dx = x1 - x0, dy = y1 - y0;
  let t0 = 0, t1 = 1;
  const cut = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0){ if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  if (!cut(-dx, x0 - bx0) || !cut(dx, bx1 - x0) || !cut(-dy, y0 - by0) || !cut(dy, by1 - y0)) return null;
  if (t0 > t1) return null;
  return [x0 + dx * t0, y0 + dy * t0, x0 + dx * t1, y0 + dy * t1];
}

// pen/erase の総走査量の見積もり（算術のみ。確保・描画しない）。
// fill は盤面走査で上限内（PAINT_MAX_PIXELS）のため盤面分だけ数える
export function estimatePaintCover(norm, w, h){
  let total = 0;
  for (const o of norm.ops){
    if (o.tool === 'fill'){ total += w * h; continue; }
    const m = o.widthPx;
    // spray は widthPx を半径に散布するので走査は (2R+1)^2（R=max(2,m)）。他は (m+1)^2（tip は幅を超えない）
    const mb = o.tool === 'spray' ? Math.max(2, m) * 2 : m;
    const bx0 = -mb, by0 = -mb, bx1 = w + mb, by1 = h + mb;
    const pts = o.points;
    for (let s = 0; s < pts.length; s++){
      const p0 = pts[s], p1 = pts[Math.min(s + 1, pts.length - 1)];
      const c = clipSegToBox(p0[0], p0[1], p1[0], p1[1], bx0, by0, bx1, by1);
      if (!c) continue;
      const n = Math.max(1, Math.ceil(Math.hypot(c[2] - c[0], c[3] - c[1]) * 2));
      total += (n + 1) * (mb + 1) * (mb + 1);
      if (total > PAINT_MAX_COVER) return total;
    }
  }
  return total;
}

// ストローク点列の間引き。始点・終点を保ち、形を残して上限に収める
export function thinStrokePoints(pts, max){
  let out = pts;
  while (out.length > max){
    const keep = [];
    for (let i = 0; i < out.length; i += 2) keep.push(out[i]);
    if (keep[keep.length - 1] !== out[out.length - 1]) keep.push(out[out.length - 1]);
    out = keep;
  }
  return out;
}

// 追描元の寸法検査。画素確保の前に行う
export function checkImageDims(w, h){
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > PAINT_MAX_PIXELS)
    return { ok: false, code: 'IMAGE_DECODE_FAILED', message: '素材の画像が大きすぎます',
             hint: `各辺は${PAINT_DIM_MAX}以下・総画素は${PAINT_MAX_PIXELS}以下の画像を使ってください` };
  return { ok: true };
}

// op列を画素へ適用する（入力バッファを直接書き換えて返す）。決定的。
// pixels: 作業用 RGBA（Uint8ClampedArray）。範囲外の点は切り捨てる。
// first: ops[0] が下書き全体の何番目か（既定 0）。乱数の種は全体の番号で決まるので、
//   描き終えた線を描いた画素に続きの線だけを足すときに渡すと、全部を一度に描いたときと同じ画素になる（#237）
export function rasterizePaintOps(pixels, w, h, ops, first = 0){
  const hex2 = s => parseInt(s, 16);
  // 画素を置く/合成する。erase は透明へ。a>=1 は今までどおりの上書き（後方互換）。
  // a<1（透明度）のときだけ source-over で合成する（半透明の場合のみ上書きから切替）
  const paintPx = (i, r, g, b, a, erase) => {
    if (erase){ pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 0; return; }
    if (a >= 1){ pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = 255; return; }
    const da = pixels[i + 3] / 255, k = da * (1 - a), oa = a + k;
    if (oa <= 0){ pixels[i] = 0; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 0; return; }
    pixels[i]     = Math.round((r * a + pixels[i]     * k) / oa);
    pixels[i + 1] = Math.round((g * a + pixels[i + 1] * k) / oa);
    pixels[i + 2] = Math.round((b * a + pixels[i + 2] * k) / oa);
    pixels[i + 3] = Math.round(oa * 255);
  };
  // ペン先ごとの決定的スタンプ。丸/平は従来どおり。筆は端をかすれさせ、クレヨンは粒状、
  // Gペンは速度で太さが強く変わる（速度＝線分長。画素座標と seed だけで決まり、乱数も時刻も使わない）
  const stampTip = (cx, cy, wd, tip, seed, erase, put) => {
    const rad = Math.max(0.5, wd / 2);
    const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad) - 1);
    const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad) - 1);
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++){
      const dx = (px + 0.5) - cx, dy = (py + 0.5) - cy;
      if (tip === 'flat'){ if (!(Math.abs(dx) <= rad && Math.abs(dy) <= rad)) continue; }
      else {
        const d2 = dx * dx + dy * dy;
        if (d2 > rad * rad) continue;
        if (!erase && tip === 'fude' && d2 > (rad * 0.7) * (rad * 0.7) && hash2i(px, py, seed) < 0.5) continue;  // 端のかすれ
        if (!erase && tip === 'crayon' && hash2i(px, py, seed) < 0.45) continue;                                // 粒状の濃淡
      }
      put((py * w + px) * 4);
    }
  };
  // スプレー：点の周囲に決定的に散布する。中心ほど濃い
  const stampSpray = (cx, cy, m, seed, put) => {
    const R = Math.max(2, m);
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(w - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(h - 1, Math.ceil(cy + R));
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++){
      const dx = (px + 0.5) - cx, dy = (py + 0.5) - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > R * R) continue;
      const fall = 1 - (Math.sqrt(d2) / R) * 0.7;
      if (hash2i(px, py, seed) < 0.35 * fall) put((py * w + px) * 4);
    }
  };
  let mask = null;   // 半透明のストロークを1回だけ合成するための被覆マスク（必要時に確保）
  for (let oi = 0; oi < ops.length; oi++){
    const o = ops[oi];
    if (o.tool === 'fill'){
      const sx = Math.floor(o.at[0]), sy = Math.floor(o.at[1]);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const si = (sy * w + sx) * 4;
      const tr = pixels[si], tg = pixels[si + 1], tb = pixels[si + 2], ta = pixels[si + 3];
      const nr = hex2(o.color.slice(1, 3)), ng = hex2(o.color.slice(3, 5)), nb = hex2(o.color.slice(5, 7));
      if (tr === nr && tg === ng && tb === nb && ta === 255) continue;
      const tol = o.tolerance;
      const near = i => Math.abs(pixels[i] - tr) <= tol && Math.abs(pixels[i + 1] - tg) <= tol &&
                        Math.abs(pixels[i + 2] - tb) <= tol && Math.abs(pixels[i + 3] - ta) <= tol;
      const stack = [si];
      const seen = new Uint8Array(w * h);
      seen[si / 4] = 1;
      while (stack.length){
        const i = stack.pop();
        if (!near(i)) continue;
        pixels[i] = nr; pixels[i + 1] = ng; pixels[i + 2] = nb; pixels[i + 3] = 255;
        const x = (i / 4) % w, y = ((i / 4) - x) / w;
        if (x > 0 && !seen[i / 4 - 1]){ seen[i / 4 - 1] = 1; stack.push(i - 4); }
        if (x < w - 1 && !seen[i / 4 + 1]){ seen[i / 4 + 1] = 1; stack.push(i + 4); }
        if (y > 0 && !seen[i / 4 - w]){ seen[i / 4 - w] = 1; stack.push(i - w * 4); }
        if (y < h - 1 && !seen[i / 4 + w]){ seen[i / 4 + w] = 1; stack.push(i + w * 4); }
      }
      continue;
    }
    const pts = o.points;
    const erase = o.tool === 'erase';
    const spray = o.tool === 'spray';
    const cr = erase ? 0 : hex2(o.color.slice(1, 3));
    const cg = erase ? 0 : hex2(o.color.slice(3, 5));
    const cb = erase ? 0 : hex2(o.color.slice(5, 7));
    const alpha = erase ? 1 : (o.opacity == null ? 1 : o.opacity / 100);
    // 半透明はストローク（op）単位で1回だけ合成する。スタンプの重なりで濃くなりすぎないよう、
    // まず被覆を集めてから色を合成する（不透明は今までどおりスタンプごとに上書き）
    const semi = !erase && alpha < 1;
    let touched = null, put;
    if (semi){
      if (!mask) mask = new Uint8Array(w * h);
      touched = [];
      put = i => { const idx = i >> 2; if (!mask[idx]){ mask[idx] = 1; touched.push(idx); } };
    } else {
      put = i => paintPx(i, cr, cg, cb, alpha, erase);
    }
    const m = o.widthPx;
    const margin = spray ? m * 2 : m;   // スプレーは散布のぶん広く見る
    for (let s = 0; s < pts.length; s++){
      const p0 = pts[s], p1 = pts[Math.min(s + 1, pts.length - 1)];
      // 画面外の線分は切り捨てる。範囲内は端点をそのまま使うので画素は変わらない
      const c = clipSegToBox(p0[0], p0[1], p1[0], p1[1], -margin, -margin, w + margin, h + margin);
      if (!c) continue;
      const dx = c[2] - c[0], dy = c[3] - c[1];
      const len = Math.hypot(dx, dy);
      const n = Math.max(1, Math.ceil(len * 2));
      for (let k = 0; k <= n; k++){
        const cx = c[0] + dx * k / n, cy = c[1] + dy * k / n;
        const seed = (Math.imul(first + oi + 1, 7919) ^ (k & 0xffff)) | 0;
        if (spray){ stampSpray(cx, cy, m, seed, put); continue; }
        // 速度（線分長）で太さを変えるのは筆とGペンだけ。丸/平/クレヨンは widthPx のまま
        let wd = m;
        if (!erase && o.tip === 'fude') wd = m * (1 - Math.min(1, len / 40) * 0.65);
        else if (!erase && o.tip === 'gpen') wd = m * (1 - Math.min(1, len / 24) * 0.85);
        const tip = erase ? (o.tip === 'flat' ? 'flat' : 'round') : o.tip;
        stampTip(cx, cy, wd, tip, seed, erase, put);
      }
      if (s === pts.length - 1) break;
    }
    if (semi){ for (const idx of touched){ paintPx(idx * 4, cr, cg, cb, alpha, false); mask[idx] = 0; } }
  }
  return pixels;
}

// 容量計画（純粋）。newChars は data URL 文字数（bytes 単位にそろえる）。
// 単体で上限超えは拒否。それ以外は古いものからの自動削除分を返す（変更はしない）。
export function planStockEvict(ids, bytesArr, newChars){
  if (!(newChars <= STOCK_MAX_CHARS))
    return { ok: false, code: 'STOCK_FULL', message: '1件で素材の上限を超えます', hint: '小さい寸法で描き直すか、不要な素材を減らしてください' };
  const ev = [];
  let n = ids.length, drop = 0;
  let sum = bytesArr.reduce((s, b) => s + b, 0);
  while (n + 1 > STOCK_MAX_COUNT){ ev.push(ids[drop]); sum -= bytesArr[drop] || 0; drop++; n--; }
  while (n > 0 && sum + newChars > STOCK_MAX_CHARS){ ev.push(ids[drop]); sum -= bytesArr[drop] || 0; drop++; n--; }
  return { ok: true, evict: ev };
}

// data URL → {mime, bytes}。atob はブラウザと Node(16+) の両方にある
export function dataUrlToU8(u){
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(u || '');
  if (!m) throw new Error('data URLではありません');
  const bin = atob(m[3].replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { mime: m[1] || 'application/octet-stream', bytes: out };
}

export function extFromMime(mime){
  return { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[mime] || 'bin';
}

/* 一括生成の対象抽出（DOM非依存）。画像なし＋promptありだけが対象。
   has-image / no-prompt は対象外として表示する。AIは呼ばない */
export function batchTargets(panels){
  return (panels || []).map((p, i) => {
    const imgs = (p && p.layers || []).filter(L => L && L.kind === 'image');
    const prompt = String((p && p.prompt) || '').trim();
    const status = imgs.length ? 'has-image' : (!prompt ? 'no-prompt' : 'target');
    return { id: p && p.id, index: i + 1, status };
  });
}

/* GIF の中のコマ数を数える。バイト列を素直に読むだけで、描画はしない。
   canvas を通すと1コマ目に潰れてしまうので、素材に入れる前にこれで見分ける。
   （自前の符号化器の結果は Python の Pillow で別に確かめている） */
export function gifImageCount(bytes){
  const b = bytes;
  if (!b || b.length < 13) return 0;
  if (!(b[0]===0x47 && b[1]===0x49 && b[2]===0x46)) return 0;   // "GIF"
  let i = 13;
  if (b[10] & 0x80) i += 3 * (1 << ((b[10] & 7) + 1));          // 全体パレット
  let n = 0;
  const skipBlocks = () => { while (i < b.length && b[i]) i += b[i] + 1; i++; };
  while (i < b.length){
    const t = b[i++];
    if (t === 0x3B) break;                                       // 終端
    if (t === 0x21){ i++; skipBlocks(); continue; }              // 拡張ブロック
    if (t === 0x2C){                                             // 画像
      n++;
      const flags = b[i + 8]; i += 9;
      if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));       // 局所パレット
      i++;                                                       // LZW最小符号長
      skipBlocks();
      continue;
    }
    break;                                                       // 読めない並び
  }
  return n;
}
export function isAnimatedGif(bytes){ return gifImageCount(bytes) > 1; }

/* 書き出しの範囲指定（#75・書き出し範囲の統一）。
   1始まりの入力（{from,to} | ページ番号配列 | "all" | "cur" | "1-3,5" のような文字列）を
   0始まりの索引配列へ正規化する。DOM非依存（core純関数。GUI・API・CLI・MCPが同じものを使う）。
   spec 未指定は {ok:true, indices:null} を返し、既定（png=今のページ、pdf/zip=全部）は呼出側が決める */
export function parsePageRange(spec, pageCount, curIdx){
  const bad = (message, hint) => ({ ok:false, code:'BAD_PAGES', message, hint });
  if (spec === undefined) return { ok:true, indices:null };
  const all = () => Array.from({length:pageCount}, (_,i)=>i);
  if (typeof spec === 'string'){
    const s = spec.trim().toLowerCase();
    if (s === 'all') return { ok:true, indices:all() };
    if (s === 'cur'){
      if (!(Number.isInteger(curIdx) && curIdx>=0 && curIdx<pageCount))
        return bad('現在のページがありません', 'ページを追加してから範囲を指定してください');
      return { ok:true, indices:[curIdx] };
    }
    if (!s) return bad('範囲が空です', '例: "1-3,5"（1始まり・カンマ区切り）または "all"');
    const idx = []; const seen = new Set();
    for (const part of s.split(',')){
      const t = part.trim();
      const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(t);
      if (!t || !m) return bad(`範囲の書き方が不正です: ${t || '（空）'}`, '例: "1-3,5"（1始まり・カンマ区切り）');
      const a = +m[1], b = m[2] ? +m[2] : a;
      if (a < 1 || a > pageCount || b < 1 || b > pageCount || b < a)
        return bad(`ページ番号が不正です: ${t}`, `1〜${pageCount}ページ・開始≦終了で指定してください（例: 1-3,5）`);
      for (let p = a; p <= b; p++) if (!seen.has(p)){ seen.add(p); idx.push(p - 1); }
    }
    idx.sort((x,y)=>x-y);
    return { ok:true, indices:idx };
  }
  if (typeof spec === 'number'){
    if (!Number.isInteger(spec) || spec < 1 || spec > pageCount)
      return bad(`ページ番号が不正です: ${spec}`, `1〜${pageCount}ページで指定してください`);
    return { ok:true, indices:[spec - 1] };
  }
  if (Array.isArray(spec)){
    if (!spec.length) return bad('ページが選択されていません', 'ページ番号の配列で指定してください（例: [1,3]）');
    const idx = []; const seen = new Set();
    for (const n of spec){
      if (!Number.isInteger(n) || n < 1 || n > pageCount)
        return bad(`ページ番号が不正です: ${JSON.stringify(n)}`, `1〜${pageCount}ページの整数を指定してください`);
      if (!seen.has(n)){ seen.add(n); idx.push(n - 1); }
    }
    idx.sort((x,y)=>x-y);
    return { ok:true, indices:idx };
  }
  if (spec && typeof spec === 'object'){
    const f = spec.from, t = spec.to;
    if (!Number.isInteger(f) || !Number.isInteger(t) || f < 1 || t < 1 || f > pageCount || t > pageCount || f > t)
      return bad('範囲が不正です', `from/to は1〜${pageCount}の整数・開始≦終了で指定してください（例: {from:2,to:3}）`);
    const idx = []; for (let p = f; p <= t; p++) idx.push(p - 1);
    return { ok:true, indices:idx };
  }
  return bad('pages の指定は {from,to} / ページ番号配列 / "all" / "cur" / "1-3,5" のいずれかです',
    '例: {pages:[2,3]}・{pages:"1-3,5"}');
}

/** ノンブル（ページ番号）の設定と寸法（#75）。
 * PDF束の余白下端に元のページ番号を描く。
 * 画面・PNG・ZIPには描かない。寸法は紙面高さの約2%（見出し・クレジット帯と同系統）。
 */
export const NOMBLE_RATIO = 0.02;
export function nombleFontSize(H){ return Math.max(10, Math.round(H * NOMBLE_RATIO)); }
export const NOMBLE_POSITIONS = ['br', 'bl', 'bc'];
export const DEFAULT_NOMBLE_POS = 'br';

export function resolveNomble(opt, fallback = { on: true, pos: 'br' }){
  const baseOn = fallback && typeof fallback.on === 'boolean' ? fallback.on : true;
  const basePos = fallback && NOMBLE_POSITIONS.includes(fallback.pos) ? fallback.pos : DEFAULT_NOMBLE_POS;

  if (opt === undefined || opt === null) {
    return { ok: true, nomble: { on: baseOn, pos: basePos } };
  }
  if (typeof opt === 'boolean') {
    return { ok: true, nomble: { on: opt, pos: basePos } };
  }
  if (typeof opt === 'string') {
    const s = opt.trim().toLowerCase();
    if (s === 'off' || s === 'false' || s === 'none' || s === '0') {
      return { ok: true, nomble: { on: false, pos: basePos } };
    }
    if (s === 'on' || s === 'true' || s === '1') {
      return { ok: true, nomble: { on: true, pos: basePos } };
    }
    if (NOMBLE_POSITIONS.includes(s)) {
      return { ok: true, nomble: { on: true, pos: s } };
    }
    return { ok: false, code: 'BAD_PAGES', message: `nomble の位置が不正です: ${opt}`, hint: 'br（右下）・bl（左下）・bc（中央下）のいずれかで指定してください' };
  }
  if (typeof opt === 'object' && !Array.isArray(opt)) {
    let on = baseOn;
    let pos = basePos;
    if (opt.on !== undefined) {
      if (typeof opt.on !== 'boolean') {
        return { ok: false, code: 'BAD_PAGES', message: 'nomble.on は真偽値で指定してください', hint: 'true または false を指定してください' };
      }
      on = opt.on;
    }
    if (opt.pos !== undefined) {
      const p = String(opt.pos).trim().toLowerCase();
      if (!NOMBLE_POSITIONS.includes(p)) {
        return { ok: false, code: 'BAD_PAGES', message: `nomble.pos が不正です: ${opt.pos}`, hint: 'br（右下）・bl（左下）・bc（中央下）のいずれかで指定してください' };
      }
      pos = p;
    }
    return { ok: true, nomble: { on, pos } };
  }
  return { ok: false, code: 'BAD_PAGES', message: 'nomble は {on, pos} または真偽値で指定してください', hint: '例: {on:true, pos:"br"}' };
}

/* PDF の上限（#139 の 4）。makeRasterPdf と、画面の書き出し（allPagesPdfBlob）が読む */
export const PDF_MAX_PAGES = 200;          // 1つの PDF に入れるページ数
export const PDF_MAX_DIM = 16384;          // 1ページの一辺（px）
export const PDF_MAX_PIXELS = 40000000;    // 画面がまとめるときの総画素（メモリの歯止め）
/** Assemble a raster PDF from pre-compressed RGB pages (zlib/Flate).
 * Rendering/compression belongs to the caller; this function has no DOM dependency.
 * Page coordinates use 96 CSS pixels/inch. No metadata, keys or editable work data.
 */
export function makeRasterPdf(pages) {
  const bad = code => Object.assign(new Error(code), { code });
  if (!Array.isArray(pages) || !pages.length || pages.length > PDF_MAX_PAGES) throw bad('BAD_PDF_PAGES');
  for (const p of pages) {
    if (!Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width<1 || p.height<1 ||
        p.width>PDF_MAX_DIM || p.height>PDF_MAX_DIM || !(p.data instanceof Uint8Array) || !p.data.length) throw bad('BAD_PDF_PAGE');
  }
  const enc=new TextEncoder(), chunks=[], offsets=[0]; let length=0;
  const add=v=>{const b=typeof v==='string'?enc.encode(v):v;chunks.push(b);length+=b.length;};
  const object=(id,body,stream)=>{offsets[id]=length;add(`${id} 0 obj\n`);add(body);
    if(stream){add('\nstream\n');add(stream);add('\nendstream');}add('\nendobj\n');};
  add('%PDF-1.4\n%Komacut\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);
  pages.forEach((p,i)=>{
    const id=3+i*3,w=p.width*.75,h=p.height*.75;
    object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
    object(id+1,`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${p.data.length} >>`,p.data);
    const commands=enc.encode(`q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`);
    object(id+2,`<< /Length ${commands.length} >>`,commands);
  });
  const xref=length;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets.slice(1).forEach(o=>add(`${String(o).padStart(10,'0')} 00000 n \n`));
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out=new Uint8Array(length);let pos=0;chunks.forEach(c=>{out.set(c,pos);pos+=c.length;});return out;
}

/** A BYOK base URL must use HTTPS (HTTP is allowed for loopback development only). */
export function validAIBase(value){
  if(typeof value!=='string') return false;
  if(!value.trim()) return true;
  try{
    const u=new URL(value);
    return !u.username && !u.password && !u.search && !u.hash &&
      (u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)));
  }catch(_){return false;}
}

/* =========================================================================
   3Dデッサン人形：骨格と Pose JSON（仕様は docs/figure3d/pose-format.md）
   骨の名前は VRM 1.0 Humanoid にそろえた17本。座標も VRM 1.0（glTF）と同じにする：
   右手系・+Y が上・人形は +Z を向く（人形の左手の側が +X）。長さはメートル。
   基準の姿勢は T ポーズで、どの骨の向きも世界の軸とそろっている（VRM の正規化した骨と同じ）。
   各骨の回転は「基準の姿勢からの相対回転」を、親の骨の座標で表す。クォータニオンは [x, y, z, w]。
   ここは DOM に触れない。人形の層（下の節）が、これを使って描く
   ========================================================================= */
export const POSE_FORMAT = 'komacut-pose';
export const POSE_FORMAT_VERSION = 1;
/** 骨と親（親を先に並べる。並びは仕様の17本の順） */
export const FIG3D_BONES = [
  ['hips', null], ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
  ['leftUpperArm', 'chest'], ['leftLowerArm', 'leftUpperArm'], ['leftHand', 'leftLowerArm'],
  ['rightUpperArm', 'chest'], ['rightLowerArm', 'rightUpperArm'], ['rightHand', 'rightLowerArm'],
  ['leftUpperLeg', 'hips'], ['leftLowerLeg', 'leftUpperLeg'], ['leftFoot', 'leftLowerLeg'],
  ['rightUpperLeg', 'hips'], ['rightLowerLeg', 'rightUpperLeg'], ['rightFoot', 'rightLowerLeg'],
];
const FIG3D_BONE_NAMES = FIG3D_BONES.map(b => b[0]);
/** VRM 1.0 Humanoid のほかの骨（まだ扱わない）。将来足すときに今のデータを壊さないよう、名前だけ知っておく */
const VRM1_MORE_BONES = ['upperChest', 'leftEye', 'rightEye', 'jaw', 'leftShoulder', 'rightShoulder', 'leftToes', 'rightToes',
  ...['left', 'right'].flatMap(s => ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal',
    ...['Index', 'Middle', 'Ring', 'Little'].flatMap(f => ['Proximal', 'Intermediate', 'Distal'].map(j => f + j))].map(n => s + n))];
/** 末端の点（頭のてっぺん・指先・つま先）と、それがぶら下がる骨。描く・写すときに使う */
const FIG3D_TIPS = { headTop:'head', leftHandTip:'leftHand', rightHandTip:'rightHand', leftToe:'leftFoot', rightToe:'rightFoot' };
/** 体型（設計案 §2：身長は同じで、肩幅と骨盤で差をつける。胸の形はモデルの側で持つ） */
export const FIG3D_BODIES = ['watari', 'dora'];
/** 追加パックの人形（服を着た人形）。形は studio.html の隣の figures/<id>.js にあり、使うときに読む（本体は重くしない）。
    skirt＝初めから布のスカートを着ている。base＝関節の並びが近い標準の人形。ファイルが無い・まだ読んでいないあいだは、この人形で描く（作品には元の名前が残る） */
export const FIG3D_PACK = {
  maid:{ base:'dora', label:'メイド服', skirt:true }, sailor:{ base:'dora', label:'セーラー服', skirt:true }, nurse:{ base:'dora', label:'ナース服', skirt:true },
  hoodie:{ base:'watari', label:'パーカー' }, suit:{ base:'watari', label:'スーツ' }, tracksuit:{ base:'dora', label:'ジャージ' },
};
export const FIG3D_MODELS = [...FIG3D_BODIES, ...Object.keys(FIG3D_PACK)];
export const FIGURE_PACK_FORMAT = 'komacut-figure/1', FIGURE_STAND_FORMAT = 'komacut-stand/1';
/** figures/ に置く別ファイルの名前（服を着た人形と、椅子）。使うときだけ読む */
export const FIG3D_FILES = [...Object.keys(FIG3D_PACK), 'chair'];
const FIG3D_BODY = { watari:{ shoulder:.19, hip:.09 }, dora:{ shoulder:.165, hip:.1 } };

/** 基準の姿勢（T ポーズ）の関節と末端の位置（メートル）。右半身は左の x を反転して作る（左右対称）。
    身長は 1.72m（頭のてっぺん）、足の裏が y=0 */
export function fig3dSkeleton(body = 'watari'){
  const b = FIG3D_BODY[body];
  if (!b) throw new Error(`不明な体型: ${body}（使えるのは ${FIG3D_BODIES.join(', ')}）`);
  const s = b.shoulder, h = b.hip;
  const rest = { hips:[0, .95, 0], spine:[0, 1.03, 0], chest:[0, 1.22, 0], neck:[0, 1.44, 0], head:[0, 1.52, 0] };
  const left = { UpperArm:[s, 1.4, 0], LowerArm:[s + .28, 1.4, 0], Hand:[s + .53, 1.4, 0], UpperLeg:[h, .92, 0], LowerLeg:[h, .5, 0], Foot:[h, .08, 0] };
  for (const [k, p] of Object.entries(left)){ rest['left' + k] = p; rest['right' + k] = [-p[0], p[1], p[2]]; }
  const tips = { headTop:[0, 1.72, 0], leftHandTip:[s + .71, 1.4, 0], rightHandTip:[-(s + .71), 1.4, 0], leftToe:[h, .02, .16], rightToe:[-h, .02, .16] };
  return { body, rest, tips };
}

/* ---- 3つの数（ベクトル）とクォータニオンの計算 ---- */
const Q_ID = [0, 0, 0, 1];
const v3add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const v3sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const v3cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** 長さ1にする。長さがほぼ0なら null */
const v3unit = a => { const n = Math.hypot(a[0], a[1], a[2]); return n < 1e-12 ? null : [a[0] / n, a[1] / n, a[2] / n]; };
/** 合成 a·b（点には b を先に、a をあとにかける。親の向き × 子の相対回転） */
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qConj = q => [-q[0], -q[1], -q[2], q[3]];
/** 点 v を q で回す（v + w·t + u×t、t = 2·u×v） */
function qRot(q, v){
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
const qUnit = q => { const n = Math.hypot(q[0], q[1], q[2], q[3]); return q.map(v => v / n); };
/** 軸（長さ1）のまわりに deg 度回すクォータニオン */
export function quatAxisAngle(axis, deg){
  const a = deg * Math.PI / 360, s = Math.sin(a);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a)];
}
/** 向き a を向き b へ回す最短の回転（どちらも長さ1） */
function qFromTo(a, b){
  const d = v3dot(a, b);
  if (d < -1 + 1e-9){   // 真反対：a に垂直などの軸でもよい
    const ax = v3unit(v3cross(a, Math.abs(a[0]) < .9 ? [1, 0, 0] : [0, 1, 0]));
    return [ax[0], ax[1], ax[2], 0];
  }
  const c = v3cross(a, b);
  return qUnit([c[0], c[1], c[2], 1 + d]);
}
/** 球面の補間（近い側を通る） */
function qSlerp(a, b, t){
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0){ b = b.map(v => -v); d = -d; }
  if (d > .9995) return qUnit(a.map((v, i) => v + (b[i] - v) * t));   // ほとんど同じ向きは、直線で補って長さを1に戻す
  const th = Math.acos(d), s = Math.sin(th), ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
  return a.map((v, i) => v * ka + b[i] * kb);
}
const r6 = v => Math.round(v * 1e6) / 1e6 || 0;   // 小数6桁（-0 は 0 にする）
/** 保存する形：小数6桁・w は0以上（q と -q は同じ回転なので、片方にそろえる） */
function qStore(q){
  const first = q.find(v => v !== 0) ?? 0;
  const s = q[3] < 0 || (q[3] === 0 && first < 0) ? -1 : 1;
  return q.map(v => r6(v * s));
}
/** 角度を -180 より大きく 180 以下にそろえる */
const angleNorm = a => { const v = ((a % 360) + 540) % 360 - 180; return v === -180 ? 180 : v; };

/* ---- Pose JSON ---- */
/** カメラの5つの角度（度）。yaw 0 は人形の正面、90 は人形の左側。pitch は上から見下ろすほど + */
export const POSE_CAMERA_PRESETS = { front:{ yaw:0, pitch:0 }, threeQuarter:{ yaw:35, pitch:5 }, side:{ yaw:90, pitch:0 }, above:{ yaw:0, pitch:45 }, below:{ yaw:0, pitch:-30 } };
/** 値の範囲。fov は 0（平行投影）か 5〜90 度。腰の位置は基準の姿勢から ±10m まで */
export const POSE_RANGES = { pitch:[-89, 89], fov:[5, 90], root:10 };
const POSE_META_LIMIT = { text:100, langs:16, tags:20, tag:40 };

/** 姿勢を指定しないときの Pose JSON（T ポーズ・正面から） */
export function poseDefault(){
  return { format:POSE_FORMAT, version:POSE_FORMAT_VERSION, skeleton:'vrm1-humanoid', restPose:'T',
    root:{ position:[0, 0, 0] }, bones:{}, camera:{ preset:'front', yaw:0, pitch:0, fov:30 } };
}

/** Pose JSON を検証して整える。不正な値は既定値に戻し、警告を返す（何を直したかを機械で読める形で返す）。
    返り値 { pose, warnings:[{code, path, message}] }。入力は書き換えない。
    整えた結果をもう一度渡すと、同じものが警告なしで返る（冪等） */
export function normalizePose(raw){
  const warnings = [], warn = (code, path, message) => warnings.push({ code, path, message });
  const P = poseDefault();
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const unknown = (obj, keys, at) => { for (const k of Object.keys(obj)) if (!keys.includes(k)) warn('POSE_UNKNOWN_FIELD', at + k, `不明な項目 ${at + k} は読みません`); };
  if (!isObj(raw)){ warn('POSE_NOT_OBJECT', '', 'Pose JSON はオブジェクトです。既定の姿勢にしました'); return { pose:P, warnings }; }
  unknown(raw, ['format', 'version', 'skeleton', 'restPose', 'root', 'bones', 'camera', 'meta'], '');
  if (raw.format !== undefined && raw.format !== POSE_FORMAT) warn('POSE_BAD_FORMAT', 'format', `format は ${POSE_FORMAT} です。Pose JSON として読みます`);
  if (raw.version !== undefined){
    if (!Number.isInteger(raw.version) || raw.version < 1) warn('POSE_BAD_VERSION', 'version', 'version は1以上の整数です');
    else if (raw.version > POSE_FORMAT_VERSION) warn('POSE_NEWER_VERSION', 'version', `version ${raw.version} はこのアプリより新しい形式です。分かる項目だけ読みます`);
  }
  if (raw.skeleton !== undefined && raw.skeleton !== 'vrm1-humanoid') warn('POSE_BAD_SKELETON', 'skeleton', 'skeleton は vrm1-humanoid です。VRM 1.0 の骨として読みます');
  if (raw.restPose !== undefined && raw.restPose !== 'T') warn('POSE_BAD_REST', 'restPose', 'restPose は T です。T ポーズからの回転として読みます');

  if (raw.root !== undefined){
    if (!isObj(raw.root)) warn('POSE_BAD_ROOT', 'root', 'root は {position:[x, y, z]} です。腰は基準の位置にしました');
    else {
      unknown(raw.root, ['position'], 'root.');
      const p = raw.root.position;
      if (p !== undefined){
        if (Array.isArray(p) && p.length === 3 && p.every(num)){
          const lim = POSE_RANGES.root, c = p.map(v => r6(Math.max(-lim, Math.min(lim, v))));
          if (p.some(v => Math.abs(v) > lim)) warn('POSE_CLAMPED', 'root.position', `腰の位置は基準の位置から ±${lim}m までです`);
          P.root.position = c;
        } else warn('POSE_BAD_ROOT', 'root.position', '腰の位置は数値3つの配列（メートル）です。[0, 0, 0] にしました');
      }
    }
  }

  if (raw.bones !== undefined){
    if (!isObj(raw.bones)) warn('POSE_BAD_BONES', 'bones', 'bones は {骨の名前: [x, y, z, w]} のオブジェクトです。どの骨も回転なしにしました');
    else {
      for (const k of Object.keys(raw.bones)){
        if (FIG3D_BONE_NAMES.includes(k)) continue;
        if (VRM1_MORE_BONES.includes(k)) warn('POSE_UNSUPPORTED_BONE', `bones.${k}`, `${k} は VRM の骨ですが、今の人形には無いので読みません`);
        else warn('POSE_UNKNOWN_BONE', `bones.${k}`, `不明な骨 ${k} は読みません（使えるのは ${FIG3D_BONE_NAMES.join(', ')}）`);
      }
      for (const k of FIG3D_BONE_NAMES){   // 並びを骨の順にそろえる
        if (!Object.hasOwn(raw.bones, k)) continue;
        const q = raw.bones[k];
        if (!Array.isArray(q) || q.length !== 4 || !q.every(num)){ warn('POSE_BAD_QUAT', `bones.${k}`, `${k} の回転は数値4つの配列 [x, y, z, w] です。回転なしにしました`); continue; }
        const n = Math.hypot(q[0], q[1], q[2], q[3]);
        if (n < 1e-6){ warn('POSE_BAD_QUAT', `bones.${k}`, `${k} の回転の長さが0です。回転なしにしました`); continue; }
        if (Math.abs(n - 1) > .01) warn('POSE_QUAT_NORMALIZED', `bones.${k}`, `${k} の回転の長さが1ではない（${r6(n)}）ので、長さ1にそろえました`);
        P.bones[k] = qStore(Math.abs(n - 1) < 1e-5 ? q : q.map(v => v / n));   // 保存した値（小数6桁）は、もう一度通しても変わらない
      }
    }
  }

  if (raw.camera !== undefined){
    const c = raw.camera;
    if (!isObj(c)) warn('POSE_BAD_CAMERA', 'camera', 'camera は {preset, yaw, pitch, fov} です。正面からにしました');
    else {
      unknown(c, ['preset', 'yaw', 'pitch', 'fov'], 'camera.');
      let base = POSE_CAMERA_PRESETS.front;
      delete P.camera.preset;
      if (c.preset !== undefined){
        if (typeof c.preset === 'string' && Object.hasOwn(POSE_CAMERA_PRESETS, c.preset)){ base = POSE_CAMERA_PRESETS[c.preset]; P.camera.preset = c.preset; }
        else warn('POSE_BAD_CAMERA', 'camera.preset', `不明なカメラの角度 ${c.preset}（使えるのは ${Object.keys(POSE_CAMERA_PRESETS).join(', ')}）`);
      }
      P.camera.yaw = base.yaw; P.camera.pitch = base.pitch;
      if (c.yaw !== undefined){ if (num(c.yaw)) P.camera.yaw = r6(angleNorm(c.yaw)); else warn('POSE_BAD_CAMERA', 'camera.yaw', 'camera.yaw は数値（度）です'); }
      if (c.pitch !== undefined){
        if (!num(c.pitch)) warn('POSE_BAD_CAMERA', 'camera.pitch', 'camera.pitch は数値（度）です');
        else {
          const [lo, hi] = POSE_RANGES.pitch;
          if (c.pitch < lo || c.pitch > hi) warn('POSE_CLAMPED', 'camera.pitch', `camera.pitch は ${lo}〜${hi} 度です`);
          P.camera.pitch = r6(Math.max(lo, Math.min(hi, c.pitch)));
        }
      }
      if (c.fov !== undefined){
        if (!num(c.fov)) warn('POSE_BAD_CAMERA', 'camera.fov', 'camera.fov は数値（度）です');
        else if (c.fov === 0) P.camera.fov = 0;
        else {
          const [lo, hi] = POSE_RANGES.fov;
          if (c.fov < lo || c.fov > hi) warn('POSE_CLAMPED', 'camera.fov', `camera.fov は 0（平行投影）か ${lo}〜${hi} 度です`);
          P.camera.fov = r6(Math.max(lo, Math.min(hi, c.fov)));
        }
      }
      // 角度を変えたら、プリセットの名前は外す（名前と角度が食い違わないように）。項目の並びは preset, yaw, pitch, fov
      const { preset, yaw, pitch, fov } = P.camera;
      P.camera = preset && yaw === base.yaw && pitch === base.pitch ? { preset, yaw, pitch, fov } : { yaw, pitch, fov };
    }
  }

  if (raw.meta !== undefined){
    const m = raw.meta, M = {}, L = POSE_META_LIMIT;
    const text = (v, max) => typeof v === 'string' && v.trim() ? [...v].slice(0, max).join('') : null;
    if (!isObj(m)) warn('POSE_BAD_META', 'meta', 'meta は {name, tags, source, license} です。読みませんでした');
    else {
      unknown(m, ['name', 'tags', 'source', 'license'], 'meta.');
      if (m.name !== undefined){
        const ok = isObj(m.name) ? Object.entries(m.name).filter(([l, v]) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l) && text(v, Infinity)) : [];
        if (!isObj(m.name) || ok.length !== Object.keys(m.name).length || ok.length > L.langs || ok.some(([, v]) => [...v].length > L.text))
          warn('POSE_BAD_META', 'meta.name', `meta.name は {言語: 名前} です（言語は ${L.langs} 個まで・名前は ${L.text} 文字まで）。読めない分は外しました`);
        if (ok.length) M.name = Object.fromEntries(ok.slice(0, L.langs).map(([l, v]) => [l, text(v, L.text)]));
      }
      if (m.tags !== undefined){
        const ok = Array.isArray(m.tags) ? m.tags.filter(v => text(v, Infinity)) : [];
        if (!Array.isArray(m.tags) || ok.length !== m.tags.length || ok.length > L.tags || ok.some(v => [...v].length > L.tag))
          warn('POSE_BAD_META', 'meta.tags', `meta.tags は文字の配列です（${L.tags} 個まで・1つ ${L.tag} 文字まで）。読めない分は外しました`);
        const tags = [...new Set(ok.map(v => text(v, L.tag)))].slice(0, L.tags);
        if (tags.length) M.tags = tags;
      }
      for (const k of ['source', 'license']){
        if (m[k] === undefined) continue;
        const v = text(m[k], L.text);
        if (v === null || [...m[k]].length > L.text) warn('POSE_BAD_META', `meta.${k}`, `meta.${k} は ${L.text} 文字までの文字です`);
        if (v !== null) M[k] = v;
      }
      if (Object.keys(M).length) P.meta = M;
    }
  }
  return { pose:P, warnings };
}

/* ---- ポーズパック（docs/workflow/design.md §3 ②）：名前・出典・ライセンスを付けた Pose JSON の一覧 ---- */
export const POSE_PACK_FORMAT = 'komacut-pose-pack';
export const POSE_PACK_LIMITS = { packs:5, poses:300, bytes:512 * 1024 };
// 骨か基準を読めずに捨てた印。出たポーズは飛ばす（長さ1にそろえた・範囲に収めた・指などの無い骨は通す）
const POSE_PACK_SKIP = ['POSE_NOT_OBJECT', 'POSE_BAD_FORMAT', 'POSE_BAD_SKELETON', 'POSE_BAD_REST', 'POSE_BAD_ROOT', 'POSE_BAD_BONES', 'POSE_BAD_QUAT', 'POSE_UNKNOWN_BONE'];
/** 表示の義務があるパックの、クレジットに足す文の案（credit か、CC BY 系なら名前・作者・ライセンス）。無ければ '' */
export const posePackCredit = k => k.credit || (/(^|-)BY(-|$)/i.test(k.license || '') ? [k.title, k.author, k.license].filter(Boolean).join(' / ') : '');
/** ポーズパックを検査して整える（JSON の文字でもよい）。返り値 {ok:true, pack, skipped:[{index, id?, reason}]} か {ok:false, code, message, hint}。
    中の Pose JSON は normalizePose で1つずつ見て、通らないものは飛ばす。カメラは持たない（人形の層のものを使う）。整えた結果は冪等 */
export function normalizePosePack(raw){
  const L = POSE_PACK_LIMITS, isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const bad = (message, code = 'BAD_POSE_PACK') => ({ ok:false, code, message, hint:`形は {format:"${POSE_PACK_FORMAT}", version:1, title, license, poses:[{id, name, pose}]}。見本は docs/workflow/recipes/sample-pose-pack.json` });
  const str = (v, max) => typeof v === 'string' && v.trim() && [...v].length <= max ? v.trim() : null;
  let size;
  try { size = new TextEncoder().encode(typeof raw === 'string' ? raw : JSON.stringify(raw)).length; } catch (_){ return bad('JSON にできません'); }
  if (size > L.bytes) return bad(`ポーズパックが大きすぎます（${Math.ceil(size / 1024)}KiB。上限 ${L.bytes / 1024}KiB）`, 'POSE_PACK_TOO_LARGE');
  if (typeof raw === 'string') try { raw = JSON.parse(raw); } catch (_){ return bad('JSON として読めません'); }
  if (!isObj(raw) || raw.format !== POSE_PACK_FORMAT) return bad(`format が ${POSE_PACK_FORMAT} ではありません`);
  if (!Number.isInteger(raw.version) || raw.version < 1) return bad('version は1以上の整数です');
  const pack = { format:POSE_PACK_FORMAT, version:1, title:str(raw.title, 100) };
  if (!pack.title) return bad('title（パックの名前・100文字まで）がありません');
  for (const k of ['author', 'source', 'license', 'credit']){
    if (raw[k] === undefined || raw[k] === '') continue;
    const v = str(raw[k], 200);   // source は開くだけ（読み込みには使わない）。リンクにするので http(s) だけ
    if (!v || (k === 'source' && !/^https?:\/\/\S+$/.test(v))) return bad(k === 'source' ? 'source は http(s) の URL です（200文字まで）' : `${k} は200文字までの文字です`);
    pack[k] = v;
  }
  if (!Array.isArray(raw.poses) || !raw.poses.length) return bad('poses（ポーズの配列）がありません');
  if (raw.poses.length > L.poses) return bad(`ポーズは ${L.poses} 個までです`, 'POSE_PACK_LIMIT');
  const skipped = [], ids = new Set();
  pack.poses = raw.poses.flatMap((q, index) => {
    const o = isObj(q) ? q : {}, id = typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : null, name = str(o.name, 100);
    const r = isObj(o.pose) ? normalizePose(o.pose) : null, w = r && r.warnings.find(x => POSE_PACK_SKIP.includes(x.code));
    const reason = !id ? 'id（英数字・_・- の40文字まで）がありません' : ids.has(id) ? 'id が重なっています' : !name ? 'name（100文字まで）がありません' : !r ? 'pose（Pose JSON）がありません' : w ? w.message : '';
    if (reason){ skipped.push({ index, ...(id ? { id } : {}), reason }); return []; }
    ids.add(id);
    const names = isObj(o.names) ? Object.entries(o.names).filter(([l, v]) => /^[A-Za-z]{2,3}(-\w+)?$/.test(l) && str(v, 100)).slice(0, 16) : [];
    const tags = Array.isArray(o.tags) ? [...new Set(o.tags.map(v => str(v, 40)).filter(Boolean))].slice(0, 20) : [];
    const { camera, meta, ...pose } = r.pose;
    return [{ id, name, ...(names.length ? { names:Object.fromEntries(names.map(([l, v]) => [l, v.trim()])) } : {}), ...(tags.length ? { tags } : {}), pose }];
  });
  if (!pack.poses.length) return { ...bad(`読めるポーズがありません（1つ目：${skipped[0].reason}）`), skipped };
  return { ok:true, pack, skipped };
}

/* ---- ポーズのファイル（1ファイルに1ポーズ）：Komacut の Pose JSON と、ほかの道具が保存した形 ---- */
/** ポーズのファイルの大きさの上限（バイト）。Karada Pose が保存するファイルの上限と同じ */
export const POSE_FILE_BYTES = 64 * 1024;
export const KARADA_POSE_FORMAT = 'pose-frame/1';
export const KARADA_LIBRARY_FORMAT = 'komacut-karada-library/1';
export const KARADA_JOINTS = ['pelvis', 'chest', 'head', ...['L', 'R'].flatMap(s => ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot'].map(j => j + s))];
/** Karada Pose の人形の腰の高さ ÷ Komacut の人形の腰の高さ（どちらも立ち姿） */
const KARADA_HIPS = .864;
/** 床に着く点の、関節の中心から皮膚までのおよその厚み（m） */
const POSE_SKIN = { hips:.1, spine:.1, chest:.1, neck:.05, head:.1, leftFoot:.07, rightFoot:.07 };
/** Karada Pose（https://github.com/hanageruge/karada-pose ・CC0）が保存したポーズを、Pose JSON の骨と腰にする。読めなければ null。
    座標の向き（+Y が上・+Z が正面・+X が人形の左）と、親から見た回転で持つことは同じ。違いは2つ：
    基準が腕を下ろした姿勢（手のひらは腿の側）なので、T ポーズから腕を下ろす回転 A を挟む。胴と首は関節が1つずつなので、2つの骨に半分ずつ分ける。
    指・つま先・肩のすくめは人形に無いので読まない。腰の高さは体の大きさで変わるので使わず、いちばん低い所を床に置く */
function karadaPose(raw){
  const q = {}, num = v => typeof v === 'number' && Number.isFinite(v), src = isPlainObj(raw.q) ? raw.q : {};
  for (const j of KARADA_JOINTS){
    const v = src[j];
    if (!Array.isArray(v) || v.length !== 4 || !v.every(num) || Math.abs(Math.hypot(...v) - 1) > .01) return null;
    q[j] = qUnit(v);
  }
  const half = a => qSlerp(Q_ID, a, .5), bones = { hips:q.pelvis };
  bones.spine = bones.chest = half(q.chest);
  bones.neck = bones.head = half(q.head);
  for (const [s, side, deg] of [['L', 'left', -90], ['R', 'right', 90]]){
    const A = quatAxisAngle([0, 0, 1], deg), turn = r => qMul(qMul(qConj(A), r), A);
    const tread = isPlainObj(raw.tread) && Array.isArray(raw.tread[s]) && num(raw.tread[s][1]) ? raw.tread[s][1] : 0;   // かかとが傾いたときの、すねのひねり（度）
    bones[side + 'UpperArm'] = qMul(q['upperArm' + s], A);
    bones[side + 'LowerArm'] = turn(q['foreArm' + s]);
    bones[side + 'Hand'] = turn(q['hand' + s]);
    bones[side + 'UpperLeg'] = q['thigh' + s];
    bones[side + 'LowerLeg'] = qMul(q['shin' + s], quatAxisAngle([0, 1, 0], s === 'L' ? -tread : tread));
    bones[side + 'Foot'] = q['foot' + s];
  }
  const { joints, tips } = poseJoints({ bones }, fig3dSkeleton());
  const low = Math.min(...Object.values(tips).map(p => p[1] - .02), ...Object.entries(joints).map(([b, p]) => p[1] - (POSE_SKIN[b] ?? .05)));
  return { bones, root:{ position:[0, -low, 0] } };
}
/** Pose JSON（人形の層の pose）を、Karada Pose の「保存したポーズを開く」で読める形（pose-frame/1）にする。karadaPose の逆。
    胴（spine・chest）と首（neck・head）は1つの関節にまとめ、指とつま先は初めの形にする。腰の高さは、体の大きさの違いのぶんだけ直す。
    facing が 'left' の人形は、見えているとおりに左右を入れ替えて書き出す */
export function karadaFrame(pose, facing = 'right'){
  const P = facing === 'left' ? poseMirror(pose) : pose, b = k => P.bones[k] || Q_ID, r = a => qUnit(a).map(v => +v.toFixed(6));
  const q = { pelvis:r(b('hips')), chest:r(qMul(b('spine'), b('chest'))), head:r(qMul(b('neck'), b('head'))) }, contacts = {}, grip = {};
  const { joints } = poseJoints(P, fig3dSkeleton());
  for (const [s, side, deg] of [['L', 'left', -90], ['R', 'right', 90]]){
    const A = quatAxisAngle([0, 0, 1], deg), turn = v => qMul(qMul(A, v), qConj(A));
    q['upperArm' + s] = r(qMul(b(side + 'UpperArm'), qConj(A)));
    q['foreArm' + s] = r(turn(b(side + 'LowerArm')));
    q['hand' + s] = r(turn(b(side + 'Hand')));
    q['thigh' + s] = r(b(side + 'UpperLeg')); q['shin' + s] = r(b(side + 'LowerLeg')); q['foot' + s] = r(b(side + 'Foot')); q['toes' + s] = [0, 0, 0, 1];
    contacts['foot' + s] = joints[side + 'Foot'][1] < .14; grip[s] = .1;
  }
  return { format:KARADA_POSE_FORMAT, t:0, root:[0, +(joints.hips[1] * KARADA_HIPS).toFixed(6), 0], q, contacts, grip, source:['pose/komacut'] };
}
/** Karada Pose のポーズの一覧（karada-poses.js。tools/karada/build-library.mjs が作る）の1件を、保存ファイルと同じ形（pose-frame/1）に戻す。読めなければ null */
export function karadaLibraryFrame(row){
  try {
    const s = atob(row[6]), n = KARADA_JOINTS.length * 4 + 2;
    if (s.length !== n * 2) return null;
    const v = new DataView(Uint8Array.from(s, c => c.charCodeAt(0)).buffer), at = i => v.getInt16(i * 2, true), q = {};
    KARADA_JOINTS.forEach((j, i) => { q[j] = [0, 1, 2, 3].map(k => at(i * 4 + k) / 32767); });
    return { format:KARADA_POSE_FORMAT, q, tread:{ L:[0, at(n - 2) / 100], R:[0, at(n - 1) / 100] } };
  } catch (_){ return null; }
}
const karadaFold = s => String(s).normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/椅子/g, 'いす');   // 一覧の名前は「いす」
/** 一覧からさがす。言葉は空白で区切ってすべて含むもの（かな・カナ、全角・半角、大文字・小文字、椅子・いすは区別しない）。cat は分類。元の並びのまま返す */
export function searchKaradaPoses(rows, query = '', cat = ''){
  const words = karadaFold(query).split(/\s+/).filter(Boolean);
  return rows.filter(r => (!cat || r[3] === cat) && (!words.length || (t => words.every(w => t.includes(w)))(karadaFold([r[0], r[1], r[2], r[5]].join(' ')))));
}
/** Booca All Sports（https://github.com/marcohildebrandmh-ops/booca-all-sports ・動きのデータは CC BY 4.0）から選んだポーズの一覧（booca-poses.js。tools/booca/build-library.mjs が作る）。
    1件＝[id, 日本語名, 英語名, 分類, すすめる向き（度）, さがす言葉, [1人ずつの姿勢]]。姿勢は Komacut の骨17本の回転（int16・xyzw）と腰の位置（int16・0.1mm）。
    2人のポーズは、同じ床・同じ原点に立つ2体の姿勢（位置関係も入っている） */
export const BOOCA_LIBRARY_FORMAT = 'komacut-booca-library/1';
/** 一覧の1件を、人数ぶんの {bones, root} にする。読めなければ null */
export function boocaLibraryPoses(row){
  try {
    const n = FIG3D_BONE_NAMES.length * 4 + 3, out = row[6].map(b64 => {
      const s = atob(b64); if (s.length !== n * 2) throw 0;
      const v = new DataView(Uint8Array.from(s, c => c.charCodeAt(0)).buffer), at = i => v.getInt16(i * 2, true);
      return { bones:Object.fromEntries(FIG3D_BONE_NAMES.map((b, i) => [b, qUnit([0, 1, 2, 3].map(k => at(i * 4 + k) / 32767))])), root:{ position:[0, 1, 2].map(k => at(n - 3 + k) / 10000) } };
    });
    return out.length === 1 || out.length === 2 ? out : null;
  } catch (_){ return null; }
}
/** ポーズのファイル（JSON の文字かオブジェクト）を読み、人形に全身ごと当てる形にする。
    返り値 {ok:true, pose:{bones（17本。無い骨は null＝回転なし）, root}} か {ok:false, code, message, hint}。カメラは持たない（人形の層のものを保つ）。
    読める形を増やすときは、ここに format の分かれ道を足す */
export function readPoseFile(raw){
  const bad = (message, hint = `読めるのは、Karada Pose の「ポーズを保存（JSON）」のファイル（format:"${KARADA_POSE_FORMAT}"）と、Komacut の Pose JSON（format:"${POSE_FORMAT}"）です`) => ({ ok:false, code:'BAD_POSE_FILE', message, hint });
  if (typeof raw === 'string') try { raw = JSON.parse(raw); } catch (_){ return bad('ポーズのファイルを JSON として読めません'); }
  const format = isPlainObj(raw) ? raw.format : undefined;
  if (format === POSE_PACK_FORMAT) return bad('これはポーズパックです', 'figure {action:"packs", op:"add"} で読んでください');
  if (format !== KARADA_POSE_FORMAT && format !== POSE_FORMAT) return bad('読めるポーズのファイルではありません');
  const src = format === KARADA_POSE_FORMAT ? karadaPose(raw) : raw, r = src && normalizePose(src);
  if (!r || r.warnings.some(w => POSE_PACK_SKIP.includes(w.code))) return bad('ポーズのファイルの中身が壊れています（関節の回転を読めません）');
  return { ok:true, pose:{ bones:Object.fromEntries(FIG3D_BONE_NAMES.map(b => [b, r.pose.bones[b] || null])), root:r.pose.root } };
}

/* ---- 骨格の計算 ---- */
/** 姿勢から、各関節と末端の位置（メートル）と、各骨の向き（世界の座標でのクォータニオン）を出す。
    pose は normalizePose を通したもの（bones に無い骨は回転なし）。skeleton は fig3dSkeleton の返り値 */
export function poseJoints(pose, skeleton){
  const rest = skeleton.rest, bones = pose.bones || {}, joints = {}, rot = {};
  const root = (pose.root && pose.root.position) || [0, 0, 0];
  for (const [b, parent] of FIG3D_BONES){
    const q = bones[b] || Q_ID;
    if (!parent){ rot[b] = q; joints[b] = v3add(rest[b], root); continue; }
    rot[b] = qMul(rot[parent], q);
    joints[b] = v3add(joints[parent], qRot(rot[parent], v3sub(rest[b], rest[parent])));
  }
  const tips = {};
  for (const [t, b] of Object.entries(FIG3D_TIPS)) tips[t] = v3add(joints[b], qRot(rot[b], v3sub(skeleton.tips[t], rest[b])));
  return { joints, rot, tips };
}

/** 写すときの注視点（基準の姿勢の真ん中の高さ）と、画角に収める高さ（メートル） */
export const POSE_VIEW = Object.freeze({ target:Object.freeze([0, .86, 0]), frame:2.2 });
/** カメラの置き方。eye はカメラの位置、right・up・fwd は画面の右・上・奥の向き（長さ1）、dist は注視点までの距離。
    2Dへの写し方（poseProjector）と陰影の描画の行列（poseViewProjection）が、これを共有する */
export function poseCamera(camera){
  const yaw = camera.yaw * Math.PI / 180, pitch = camera.pitch * Math.PI / 180, fov = camera.fov;
  const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];   // 注視点からカメラへの向き
  const dist = fov > 0 ? POSE_VIEW.frame / 2 / Math.tan(fov * Math.PI / 360) : 10;
  const eye = v3add(POSE_VIEW.target, back.map(v => v * dist));
  const fwd = back.map(v => -v), right = v3unit(v3cross(fwd, [0, 1, 0])), up = v3cross(right, fwd);   // pitch は ±89 度までなので right は作れる
  return { eye, right, up, fwd, dist, fov };
}
/** カメラから「3Dの点を2Dに写す関数」を作る。カメラは注視点のまわりを回り、注視点を見る。
    遠近のある投影（fov > 0）では、画角に高さ 2.2m が収まる距離に置く。fov 0 は平行投影。
    写した点は {x, y, z}：x は画面の右、y は画面の下、z はカメラからの奥行き（大きいほど奥。カメラより後ろは 0 以下）。
    x・y の単位は「注視点の奥行きでのメートル」（平行投影ではそのままメートル）で、注視点は (0, 0) に写る */
export function poseProjector(camera){
  const { eye, right:r, up:u, fwd:f, dist, fov } = poseCamera(camera);
  return p => {
    const d = v3sub(p, eye), x = v3dot(d, r), y = v3dot(d, u), z = v3dot(d, f);
    const s = fov > 0 ? dist / Math.max(z, 1e-3) : 1;   // カメラより後ろの点は、描く側で z を見て外す
    return { x:x * s, y:-y * s, z };
  };
}
/** 姿勢の関節と末端を、姿勢のカメラで2Dに写す。線マネキン・骨だけの補助表示・当たり判定の下地 */
export function poseProject(pose, skeleton){
  const { joints, tips } = poseJoints(pose, skeleton), to = poseProjector(pose.camera || poseDefault().camera);
  const map = o => Object.fromEntries(Object.entries(o).map(([k, p]) => [k, to(p)]));
  return { joints:map(joints), tips:map(tips) };
}

/** 肘・膝の向き（親の骨の座標）。along は基準の姿勢での骨の向き、bad は「逆に曲がる」側。
    T ポーズで手のひらを下に向けた腕は、肘を曲げると前腕が前（+Z）へ行く。膝を曲げると、すねは後ろ（−Z）へ行く */
const FIG3D_HINGES = {
  leftLowerArm:{ along:[1, 0, 0], bad:[0, 0, -1] }, rightLowerArm:{ along:[-1, 0, 0], bad:[0, 0, -1] },
  leftLowerLeg:{ along:[0, -1, 0], bad:[0, 0, 1] }, rightLowerLeg:{ along:[0, -1, 0], bad:[0, 0, 1] },
};
/** 可動範囲の制限（設計案 §2：肘・膝が逆に曲がらないことだけ。ほかの関節は制限しない）。
    前腕・すねが逆に曲がる側にあるときだけ、境目（まっすぐの面）まで戻す。骨の軸回りのねじりは保つ。
    返り値 { pose, limited:[直した骨…] }。検証（normalizePose）は制限をかけない（編集画面で外せるように） */
export function poseLimit(pose){
  const bones = { ...pose.bones }, limited = [];
  for (const [b, h] of Object.entries(FIG3D_HINGES)){
    if (!bones[b]) continue;
    // 長さを1にそろえてから測る。前腕を後ろへ折り返した向き（基準と真反対の近く）では、長さのわずかなずれが大きく効く
    const q = qUnit(bones[b]), d = v3unit(qRot(q, h.along)), over = v3dot(d, h.bad);
    if (over <= 1e-5) continue;   // 保存の丸め（小数6桁）の分は見逃す
    const twist = qMul(qConj(qFromTo(h.along, d)), q);   // q ＝ 向きを変える回転 × 軸回りのねじり
    const flat = v3unit(v3sub(d, h.bad.map(v => v * over))) || h.along;
    bones[b] = qStore(qMul(qFromTo(h.along, flat), twist));
    limited.push(b);
  }
  return { pose:{ ...pose, bones }, limited };
}

const mirrorBone = n => n.startsWith('left') ? 'right' + n.slice(4) : n.startsWith('right') ? 'left' + n.slice(5) : n;
/** 骨を、世界の軸 axis のまわりに deg 度回す（編集画面のドラッグ・矢印キー用）。
    骨の回転は親の骨の座標で持つので、親の世界の向きで挟んで戻す。軸は世界の座標（カメラの右・上など） */
export function poseRotate(pose, bone, axis, deg){
  const ax = v3unit(axis);
  if (!FIG3D_BONE_NAMES.includes(bone) || !ax || !Number.isFinite(deg)) return pose;
  const world = {};
  for (const [b, parent] of FIG3D_BONES){ const q = (pose.bones && pose.bones[b]) || Q_ID; world[b] = parent ? qMul(world[parent], q) : q; }
  const parent = FIG3D_BONES.find(([b]) => b === bone)[1];
  const P = parent ? world[parent] : Q_ID, q = (pose.bones && pose.bones[bone]) || Q_ID;
  const next = qMul(qConj(P), qMul(quatAxisAngle(ax, deg), qMul(P, q)));
  return { ...pose, bones:{ ...(pose.bones || {}), [bone]:qStore(qUnit(next)) } };
}

/** 骨の軸（ねじりの向き）。子の骨（無ければ指先・つま先）への向きを世界の座標で返す */
export function poseBoneAxis(pose, bone, skeleton){
  const J = poseJoints(pose, skeleton), child = FIG3D_BONES.find(([, parent]) => parent === bone);
  if (child) return v3unit(v3sub(J.joints[child[0]], J.joints[bone])) || [0, 1, 0];
  const tip = Object.keys(FIG3D_TIPS).find(t => FIG3D_TIPS[t] === bone);
  return (tip && v3unit(v3sub(J.tips[tip], J.joints[bone]))) || [0, 1, 0];
}

const RAD2DEG = 180 / Math.PI;
/** 骨の回転（クォータニオン）を、親の座標の X・Y・Z の角度（度）にする。R = Rx·Ry·Rz の順。
    編集画面のスライダーの表示に使う。ジンバルロックの近くでは Z を 0 にして X に寄せる */
export function poseEuler(q){
  const [x, y, z, w] = qUnit(q || Q_ID);
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
  const m23 = 2 * (y * z - x * w), m33 = 1 - 2 * (x * x + y * y);
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  const gimbal = Math.abs(m13) > .999999;
  const ex = gimbal ? Math.atan2(2 * (x * y + z * w), 1 - 2 * (y * y + z * z)) : Math.atan2(-m23, m33);
  const ez = gimbal ? 0 : Math.atan2(-m12, m11);
  return { x:angleNorm(ex * RAD2DEG), y:angleNorm(ey * RAD2DEG), z:angleNorm(ez * RAD2DEG) };
}
/** X・Y・Z の角度（度）から骨の回転を作る。poseEuler の逆（R = Rx·Ry·Rz） */
export function poseQuatEuler(x = 0, y = 0, z = 0){
  if (![x, y, z].every(v => typeof v === 'number' && Number.isFinite(v))) return Q_ID.slice();
  return qStore(qUnit(qMul(quatAxisAngle([1, 0, 0], x), qMul(quatAxisAngle([0, 1, 0], y), quatAxisAngle([0, 0, 1], z)))));
}

/** 2本の骨の IK（腕・脚）。upper→lower→end の関節を、end が target（世界の座標・m）へ来るように回す。
    pole は関節（肘・膝）を曲げる側の向き。届かないときは、届く一番遠い所まで伸ばす。
    limit が true（既定）なら、肘・膝の逆曲がりを poseLimit で直す */
export function poseTwoBoneIK(pose, skeleton, upper, lower, end, target, pole, opts = {}){
  const J = poseJoints(pose, skeleton), S = J.joints[upper], E0 = J.joints[lower], T = target;
  if (!Array.isArray(T) || T.length !== 3 || !T.every(Number.isFinite)) return pose;
  const R = skeleton.rest, ru = R[upper], rl = R[lower], re = R[end];
  const la = Math.hypot(...v3sub(rl, ru)), lb = Math.hypot(...v3sub(re, rl));
  const toT = v3sub(T, S), reach = Math.hypot(...toT), dir = v3unit(toT);
  if (!dir) return pose;
  const dd = Math.max(Math.abs(la - lb) + 1e-4, Math.min(la + lb - 1e-4, reach));
  const ca = Math.max(-1, Math.min(1, (la * la + dd * dd - lb * lb) / (2 * la * dd)));
  // 曲げる側：pole を target の線に垂直な向きに直す。決められなければ、今の肘・膝の側を使う
  let perp = v3unit(v3sub(pole || [0, 0, 0], dir.map(v => v * v3dot(pole || [0, 0, 0], dir))));
  if (!perp){ const off = v3sub(E0, S); perp = v3unit(v3sub(off, dir.map(v => v * v3dot(off, dir)))); }
  if (!perp) perp = v3unit(v3cross(dir, [0, 1, 0])) || [0, 0, 1];
  const E = v3add(S, v3add(dir.map(v => v * la * ca), perp.map(v => v * la * Math.sqrt(Math.max(0, 1 - ca * ca)))));
  const W = v3add(S, dir.map(v => v * dd));
  const P = (FIG3D_BONES.find(([b]) => b === upper)[1] && J.rot[FIG3D_BONES.find(([b]) => b === upper)[1]]) || Q_ID;
  const axU = v3unit(v3sub(rl, ru)) || [1, 0, 0], axL = v3unit(v3sub(re, rl)) || axU;
  const RU = qMul(qFromTo(qRot(J.rot[upper], axU), v3unit(v3sub(E, S)) || axU), J.rot[upper]);
  const RL0 = qMul(RU, (pose.bones && pose.bones[lower]) || Q_ID);
  const RL = qMul(qFromTo(qRot(RL0, axL), v3unit(v3sub(W, E)) || axL), RL0);
  const next = { ...pose, bones:{ ...(pose.bones || {}), [upper]:qStore(qMul(qConj(P), RU)), [lower]:qStore(qMul(qConj(RU), RL)) } };
  return opts.limit === false ? next : poseLimit(next).pose;
}

/** 顔の中心（頭の関節から、頭の座標で前に0.10m・上に0.06m）。描画・視線・lookAt で同じ点を使う */
const POSE_FACE_OFFSET = [0, .06, .10];
export function poseFaceCenter(pose, skeleton){
  const J = poseJoints(pose, skeleton);
  return v3add(J.joints.head, qRot(J.rot.head, POSE_FACE_OFFSET));
}
/** 頭を target（世界の座標・m）の方向へ向ける。首と頭で回し分ける（share は首の割合。既定 .4） */
export function poseLookAt(pose, skeleton, target, opts = {}){
  const J = poseJoints(pose, skeleton), O = opts.origin, H = Array.isArray(O) && O.length === 3 && O.every(Number.isFinite) ? O : O === 'neck' ? J.joints.neck : O === 'head' ? J.joints.head : poseFaceCenter(pose, skeleton);
  if (!Array.isArray(target) || target.length !== 3 || !target.every(Number.isFinite)) return pose;
  const want = v3unit(v3sub(target, H)); if (!want) return pose;
  const cur = v3unit(qRot(J.rot.head, [0, 0, 1])) || [0, 0, 1];
  const delta = qFromTo(cur, want), ang = 2 * Math.acos(Math.max(-1, Math.min(1, delta[3])));
  const sn = Math.sin(ang / 2), ax = sn < 1e-9 ? [0, 1, 0] : [delta[0] / sn, delta[1] / sn, delta[2] / sn];
  const share = Math.max(0, Math.min(1, opts.share == null ? .4 : opts.share));
  // 首と頭を合わせて向ける範囲（既定100度）。超える方向は、向ける一番遠い向きで止める
  const deg = Math.min(ang * 180 / Math.PI, opts.max == null ? 100 : opts.max);
  const qn = quatAxisAngle(ax, deg * share), qh = quatAxisAngle(ax, deg * (1 - share));
  const Pn = J.rot.chest, nW = qMul(qn, J.rot.neck), hW = qMul(qh, qMul(nW, (pose.bones && pose.bones.head) || Q_ID));
  return { ...pose, bones:{ ...(pose.bones || {}), neck:qStore(qMul(qConj(Pn), nW)), head:qStore(qMul(qConj(nW), hW)) } };
}

/** クォータニオンの t 乗（t=0.5 で半分の回転） */
function qPow(q, t){
  let [x, y, z, w] = qUnit(q);
  if (w < 0){ x = -x; y = -y; z = -z; w = -w; }
  const ang = 2 * Math.acos(Math.max(-1, Math.min(1, w))), sn = Math.sin(ang / 2);
  return sn < 1e-9 ? Q_ID.slice() : qStore(quatAxisAngle([x / sn, y / sn, z / sn], ang * t * 180 / Math.PI));
}
/** 背骨と胸を合わせた回転（腰の座標）を、ひねり・前かがみ／反る・横に傾くの角度（度）にする。R = Ry·Rx·Rz */
export function poseTorsoAngles(pose){
  const q = qMul((pose.bones && pose.bones.spine) || Q_ID, (pose.bones && pose.bones.chest) || Q_ID);
  const ex = qRot(q, [1, 0, 0]), ey = qRot(q, [0, 1, 0]), ez = qRot(q, [0, 0, 1]);
  const m13 = ez[0], m23 = ez[1], m33 = ez[2], m21 = ex[1], m22 = ey[1];
  const bend = Math.asin(Math.max(-1, Math.min(1, -m23))), g = Math.abs(m23) > .999999;
  return { twist:angleNorm((g ? Math.atan2(-ex[2], ex[0]) : Math.atan2(m13, m33)) * RAD2DEG),
    bend:angleNorm(bend * RAD2DEG), lean:angleNorm((g ? 0 : Math.atan2(m21, m22)) * RAD2DEG) };
}
/** ひねり・前かがみ／反る・横に傾くの角度（度）から、背骨と胸の回転を作る（R = Ry·Rx·Rz） */
export function poseTorsoSet(pose, { twist = 0, bend = 0, lean = 0 } = {}){
  const q = qUnit(qMul(quatAxisAngle([0, 1, 0], twist), qMul(quatAxisAngle([1, 0, 0], bend), quatAxisAngle([0, 0, 1], lean)))),
    half = qPow(q, .5), bones = { ...(pose.bones || {}) };
  if (Math.abs(half[3]) > 1 - 1e-9){ delete bones.spine; delete bones.chest; }
  else { bones.spine = half; bones.chest = half; }
  return { ...pose, bones };
}

const POSE_JOINT_CHAIN = {
  leftLowerArm:['leftUpperArm', 'leftHand'], rightLowerArm:['rightUpperArm', 'rightHand'],
  leftLowerLeg:['leftUpperLeg', 'leftFoot'], rightLowerLeg:['rightUpperLeg', 'rightFoot'],
};
/** 肘・膝を位置で動かす（B案）。肩／腿の付け根を中心に、上腕／腿を回して関節を target へ。
    骨の長さを半径とする球の上で、target に一番近い点に置く。下の骨（前腕・すね）と手・足はその先についてくる */
export function poseJointTo(pose, skeleton, joint, target, opts = {}){
  const chain = POSE_JOINT_CHAIN[joint]; if (!chain || !Array.isArray(target) || target.length !== 3 || !target.every(Number.isFinite)) return pose;
  const [upper, end] = chain, J = poseJoints(pose, skeleton), S = J.joints[upper], E0 = J.joints[joint];
  const ru = skeleton.rest[upper], rl = skeleton.rest[joint];
  const dir = v3unit(v3sub(target, S)); if (!dir) return pose;
  const la = Math.hypot(...v3sub(rl, ru)), Et = v3add(S, dir.map(v => v * la));
  const parent = (FIG3D_BONES.find(([b]) => b === upper) || [])[1], P = (parent && J.rot[parent]) || Q_ID;
  const ax = v3unit(v3sub(rl, ru)) || [1, 0, 0];
  const RU = qMul(qFromTo(qRot(J.rot[upper], ax), v3unit(v3sub(Et, S)) || ax), J.rot[upper]);
  const next = { ...pose, bones:{ ...(pose.bones || {}), [upper]:qStore(qMul(qConj(P), RU)) } };
  return opts.limit === false ? next : poseLimit(next).pose;
}
/** 手首・足首を固定したまま、肘・膝を pole の向きへ回す（Shift＋ドラッグ用・F4）。
    制限をかけたあとに末端が動いたら、その候補は捨てる（元の姿勢を返す） */
export function poseJointPole(pose, skeleton, joint, pole, opts = {}){
  const chain = POSE_JOINT_CHAIN[joint]; if (!chain) return { pose, error:Infinity };
  const [upper, end] = chain, J = poseJoints(pose, skeleton), S = J.joints[upper], W = J.joints[end], E0 = J.joints[joint];
  const axis = v3unit(v3sub(W, S)); if (!axis) return { pose, error:0 };
  const t = v3dot(v3sub(E0, S), axis), C = v3add(S, axis.map(v => v * t)), rv = v3sub(E0, C), r = Math.hypot(...rv);
  let perp = v3unit(v3sub(pole || rv, axis.map(v => v * v3dot(pole || rv, axis))));
  if (!perp) perp = v3unit(rv); if (!perp) return { pose, error:0 };
  const Ep = v3add(C, perp.map(v => v * r));
  const raw = poseTwoBoneIK(pose, skeleton, upper, joint, end, W, v3sub(Ep, S), { limit:false });
  const limited = poseLimit(raw).pose, err = Math.hypot(...v3sub(poseJoints(limited, skeleton).joints[end], W));
  return { pose:err <= (opts.tolerance == null ? 1e-3 : opts.tolerance) ? limited : pose, error:err };
}

/** 位置を指定してポーズを付ける（KomaAPI と編集画面の共通）。targets は
    {hips, leftHand/rightHand/leftFoot/rightFoot:[x,y,z], leftElbow/rightElbow/leftKnee/rightKnee:[x,y,z],
     leftElbowPole/rightElbowPole/leftKneePole/rightKneePole:[x,y,z], lookAt:[x,y,z]}。
    肘・膝は関節の位置（肩・腿の付け根から回す）、Pole は末端を固定したまま向ける方向。
    座標は人形の足元の中心を原点にした世界の座標・m（+Y が上・人形は +Z を向く・人形の左手の側が +X）。
    hips は腰の関節の位置。肘・膝は「その関節を向ける方向」（長さは無視）。limit が true（既定）なら逆曲がりを直す */
export function poseIK(pose, skeleton, targets, opts = {}){
  let p = pose;
  if (targets && Array.isArray(targets.hips) && targets.hips.length === 3 && targets.hips.every(Number.isFinite)){
    const r = skeleton.rest.hips;
    p = { ...p, root:{ ...(p.root || {}), position:targets.hips.map((v, i) => v - r[i]) } };
  }
  const arm = (side, hand, elbow, pole) => {
    if (hand) p = poseTwoBoneIK(p, skeleton, side + 'UpperArm', side + 'LowerArm', side + 'Hand', hand, [side === 'left' ? .5 : -.5, 0, -1], opts);
    if (elbow) p = poseJointTo(p, skeleton, side + 'LowerArm', elbow, opts);
    else if (pole) p = poseJointPole(p, skeleton, side + 'LowerArm', pole, opts).pose;
  };
  const leg = (side, foot, knee, pole) => {
    if (foot) p = poseTwoBoneIK(p, skeleton, side + 'UpperLeg', side + 'LowerLeg', side + 'Foot', foot, [0, 0, 1], opts);
    if (knee) p = poseJointTo(p, skeleton, side + 'LowerLeg', knee, opts);
    else if (pole) p = poseJointPole(p, skeleton, side + 'LowerLeg', pole, opts).pose;
  };
  arm('left', targets && targets.leftHand, targets && targets.leftElbow, targets && targets.leftElbowPole);
  arm('right', targets && targets.rightHand, targets && targets.rightElbow, targets && targets.rightElbowPole);
  leg('left', targets && targets.leftFoot, targets && targets.leftKnee, targets && targets.leftKneePole);
  leg('right', targets && targets.rightFoot, targets && targets.rightKnee, targets && targets.rightKneePole);
  if (targets && targets.lookAt) p = poseLookAt(p, skeleton, targets.lookAt, opts);
  return p;
}

/** 左右反転（ミラー）。左右の骨を入れ替え、回転を左右（x）で鏡に映す。腰の位置の x も反転する。
    カメラはそのまま（ポーズの反転と、層の左右反転は別の操作）。2回かけると元に戻る */
export function poseMirror(pose){
  const bones = {};
  for (const b of FIG3D_BONE_NAMES){ const q = pose.bones && pose.bones[mirrorBone(b)]; if (q) bones[b] = qStore([q[0], -q[1], -q[2], q[3]]); }
  const p = (pose.root && pose.root.position) || [0, 0, 0];
  return { ...structuredClone(pose), root:{ position:[-p[0] || 0, p[1], p[2]] }, bones };
}

/** 2つの姿勢の途中（t は 0〜1）。骨は球面の補間、腰の位置は直線、カメラの yaw は近い向きを通る。
    コマ撮りの記録の間を補うときに使う。fov の片方が平行投影（0）なら、途中で切り替える */
export function poseLerp(a, b, t){
  const bones = {};
  for (const n of FIG3D_BONE_NAMES){
    const qa = a.bones && a.bones[n], qb = b.bones && b.bones[n];
    if (qa || qb) bones[n] = qStore(qSlerp(qa || Q_ID, qb || Q_ID, t));
  }
  const pa = a.root.position, pb = b.root.position, ca = a.camera, cb = b.camera;
  const dy = angleNorm(cb.yaw - ca.yaw);
  const camera = { yaw:r6(angleNorm(ca.yaw + dy * t)), pitch:r6(ca.pitch + (cb.pitch - ca.pitch) * t),
    fov:ca.fov > 0 && cb.fov > 0 ? r6(ca.fov + (cb.fov - ca.fov) * t) : (t < .5 ? ca : cb).fov };
  return { ...structuredClone(a), root:{ position:pa.map((v, i) => r6(v + (pb[i] - v) * t)) }, bones, camera };
}

/** 立ちポーズ（腕を下ろした姿勢）。新しく置く人形と、古い2Dの人形を置き換えるときに使う */
export function poseStand(){
  const P = poseDefault();
  P.bones = { leftUpperArm:qStore(quatAxisAngle([0, 0, 1], -75)), rightUpperArm:qStore(quatAxisAngle([0, 0, 1], 75)) };
  return P;
}

/** 骨ごとの部品を、基準の姿勢から今の姿勢へ動かす行列（4×4・列の順で並べる。陰影の描画にそのまま渡せる）。並びは FIG3D_BONES の順。
    scales（体型の拡大率）があれば、関節を中心に拡大してから動かす */
export function poseBoneMatrices(pose, skeleton, scales = null){
  const { joints, rot } = poseJoints(pose, skeleton), out = new Float32Array(16 * FIG3D_BONES.length);
  FIG3D_BONES.forEach(([b], i) => {
    const q = rot[b], s = (scales && scales[b]) || [1, 1, 1], r = skeleton.rest[b], t = v3sub(joints[b], qRot(q, [r[0] * s[0], r[1] * s[1], r[2] * s[2]]));   // x' = R·S·(x − 基準の関節) + 関節
    out.set([...qRot(q, [s[0], 0, 0]), 0, ...qRot(q, [0, s[1], 0]), 0, ...qRot(q, [0, 0, s[2]]), 0, ...t, 1], 16 * i);
  });
  return out;
}
/** 体型（0＝標準〜1＝肉感的）での部品ごとの拡大率 { 骨:[x, y, z] }。表（mesh.build）が無い人形は null */
export function fig3dScales(mesh, build){
  const b = Math.min(1, Math.max(0, +build || 0));
  return mesh.build ? Object.fromEntries(Object.entries(mesh.build).map(([k, [s0, s1]]) => [k, s0.map((v, i) => v + (s1[i] - v) * b)])) : null;
}
/** 陰影の描画に渡す、見る行列と写す行列（4×4・列の順）。写し方は poseProjector と同じで、注視点が画面の真ん中、高さ 2.2m が画面の高さ H になる */
export function poseViewProjection(camera, W, H){
  const { eye, right:r, up:u, fwd:f, dist, fov } = poseCamera(camera), aspect = W / H, half = POSE_VIEW.frame / 2, near = .05, far = dist + 20;
  const view = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -v3dot(r, eye), -v3dot(u, eye), v3dot(f, eye), 1]);
  const t = fov > 0 ? 1 / Math.tan(fov * Math.PI / 360) : 0;
  const proj = new Float32Array(fov > 0
    ? [t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]
    : [1 / (half * aspect), 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
  return { view, proj };
}

/* ---- 仮人形（Watari・Dora）：骨ごとの剛体の部品を、コードで作る（アセットは 0KB） ----
   部品は「軸に沿って太さが変わり、断面が楕円の筒」で、両端は丸く閉じる。位置は fig3dSkeleton と同じ基準の姿勢（メートル）。
   設計案 §4 の見た目：なめらかな体のマネキン。球体関節は作らず、部位の境目は部品の重なりで区切り線になる。顔は描かない */
/** 部品：[骨, 始点, 終点, 断面の U の向き, 太さの表 [[軸の位置 0〜1, U の半径, V の半径]…], [始点側の丸み, 終点側の丸み]（m）, 周りの分割, 軸の分割] */
function fig3dPartSpecs(body){
  const S = fig3dSkeleton(body), d = body === 'dora', s = S.rest.leftUpperArm[0], h = S.rest.leftUpperLeg[0];
  const X = [1, 0, 0], Y = [0, 1, 0];
  const P = [
    ['hips', [0, .875, 0], [0, 1.02, 0], X, [[0, d ? .15 : .135, .1], [.45, d ? .168 : .15, .11], [1, .13, .1]], [.035, .02], 16, 5],
    ['spine', [0, .99, 0], [0, 1.25, 0], X, [[0, .13, .095], [.5, d ? .104 : .116, .088], [1, .138, .1]], [.02, .02], 16, 5],
    ['chest', [0, 1.19, 0], [0, 1.42, 0], X, [[0, .128, .098], [.45, .15, .11], [.85, d ? .152 : .172, .1], [1, d ? .136 : .155, .088]], [.04, .05], 18, 7],
    ['neck', [0, 1.42, 0], [0, 1.55, 0], X, [[0, .048, .05], [1, .042, .045]], [.01, .01], 10, 2],
    ['head', [0, 1.53, .005], [0, 1.635, .005], X, [[0, .045, .055], [.45, .078, .09], [1, .088, .1]], [.035, .085], 18, 7],   // 卵形（あごを細く、てっぺんの丸みは半径と同じ）
  ];
  for (const [side, g] of [['left', 1], ['right', -1]]){
    const x = v => g * v;
    P.push(
      [side + 'UpperArm', [x(s - .015), 1.4, 0], [x(s + .29), 1.4, 0], Y, [[0, .048, .05], [.2, .05, .052], [.7, .042, .044], [1, .037, .039]], [.04, .02], 12, 5],
      [side + 'LowerArm', [x(s + .27), 1.4, 0], [x(s + .52), 1.4, 0], Y, [[0, .037, .04], [.25, .038, .043], [1, .025, .032]], [.02, .015], 10, 5],
      [side + 'Hand', [x(s + .53), 1.4, 0], [x(s + .66), 1.4, 0], Y, [[0, .018, .036], [.5, .02, .044], [1, .014, .038]], [.012, .05], 10, 3],
      [side + 'UpperLeg', [x(h), .93, 0], [x(h), .5, 0], X, [[0, d ? .09 : .085, .09], [.2, d ? .088 : .084, .088], [.75, .062, .065], [1, .052, .056]], [.02, .03], 14, 6],   // 上の端は腰の中に収める
      [side + 'LowerLeg', [x(h), .5, 0], [x(h), .1, 0], X, [[0, .05, .054], [.3, .052, .06], [.85, .034, .037], [1, .03, .034]], [.025, .02], 12, 6],
      [side + 'Foot', [x(h), .055, -.04], [x(h), .035, .14], X, [[0, .036, .04], [.35, .044, .034], [1, .036, .016]], [.03, .025], 10, 4],
    );
  }
  return P;
}
/** Dora の胸のふくらみ（胸の部品の前側だけを押し出す）。Watari は胸板のわずかな張り */
function fig3dBust(body, p){
  if (p[2] <= 0) return p;
  const a = body === 'dora' ? .045 : .008, k = Math.exp(-((Math.abs(p[0]) - .072) ** 2 / .0032 + (p[1] - 1.31) ** 2 / .004));
  return [p[0], p[1], p[2] + a * k];
}
/** 三角形から、辺（[頂点, 頂点, 三角形, 三角形]。相手の無い辺は −1）と、頂点の法線（面の向きを面積の重みで足して長さ1）を作る。
    pos は x, y, z を並べたもの。仮人形と、読み込んだモデルで共通 */
function fig3dTopology(pos, idx){
  const n = pos.length / 3, map = new Map(), edges = [], nrm = new Float32Array(pos.length), P = i => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
  for (let t = 0; t < idx.length / 3; t++) for (let e = 0; e < 3; e++){
    const p = idx[3 * t + e], q = idx[3 * t + (e + 1) % 3], key = Math.min(p, q) * n + Math.max(p, q), hit = map.get(key);
    if (hit === undefined) map.set(key, edges.push(Math.min(p, q), Math.max(p, q), t, -1) - 1);   // 覚えるのは、2つ目の三角形を入れる場所
    else edges[hit] = t;
  }
  for (let t = 0; t < idx.length; t += 3){
    const fn = v3cross(v3sub(P(idx[t + 1]), P(idx[t])), v3sub(P(idx[t + 2]), P(idx[t])));
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) nrm[3 * idx[t + k] + j] += fn[j];
  }
  for (let i = 0; i < n; i++) nrm.set(v3unit([nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2]]) || [0, 1, 0], 3 * i);
  return { edges:new Int32Array(edges), nrm };
}
/** 部品を1つ作る。三角形は外向きが表（右手系で反時計回り）。
    marks は面の上に描く印の線（[{ tag, pts:[[軸の位置 m, 周りの角度]…] }]。頭のアタリなど） */
function fig3dLathe([bone, a, b, uHint, prof, [c0, c1], seg, rings], { bump, marks = [] } = {}){
  const len = Math.hypot(...v3sub(b, a)), ax = v3unit(v3sub(b, a));
  const U = v3unit(v3sub(uHint, ax.map(v => v * v3dot(uHint, ax)))), V = v3cross(ax, U);
  const rad = t => {   // 太さの表を、なめらかにつなぐ（smoothstep）
    let i = 0; while (i < prof.length - 2 && t > prof[i + 1][0]) i++;
    const [t0, u0, v0] = prof[i], [t1, u1, v1] = prof[i + 1], w = Math.min(1, Math.max(0, (t - t0) / (t1 - t0))), e = w * w * (3 - 2 * w);
    return [u0 + (u1 - u0) * e, v0 + (v1 - v0) * e];
  };
  const K = 3, ring = [];   // [軸の位置（m）, 太さの倍率, 太さの表の位置]
  for (let k = 1; k < K; k++){ const th = Math.PI / 2 * k / K; ring.push([-c0 * Math.cos(th), Math.sin(th), 0]); }
  for (let i = 0; i <= rings; i++) ring.push([len * i / rings, 1, i / rings]);
  for (let k = K - 1; k >= 1; k--){ const th = Math.PI / 2 * k / K; ring.push([len + c1 * Math.cos(th), Math.sin(th), 1]); }
  const pos = [], at = (sx, ru, rv, ph) => { const p = [0, 1, 2].map(j => a[j] + ax[j] * sx + U[j] * ru * Math.cos(ph) + V[j] * rv * Math.sin(ph)); return bump ? bump(p) : p; };
  pos.push(at(-c0, 0, 0, 0));
  for (const [sx, f, t] of ring){ const [ru, rv] = rad(t); for (let j = 0; j < seg; j++) pos.push(at(sx, ru * f, rv * f, 2 * Math.PI * j / seg)); }
  pos.push(at(len + c1, 0, 0, 0));
  const n = ring.length, R = (i, j) => 1 + i * seg + (j % seg), last = pos.length - 1, idx = [];
  for (let j = 0; j < seg; j++) idx.push(0, R(0, j + 1), R(0, j));
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) idx.push(R(i, j), R(i, j + 1), R(i + 1, j), R(i, j + 1), R(i + 1, j + 1), R(i + 1, j));
  for (let j = 0; j < seg; j++) idx.push(last, R(n - 1, j), R(n - 1, j + 1));
  // 印の線：面の上の点（両端の丸みも同じ式）と、外向きの法線（周りと軸の向きの外積）
  const surf = (sx, ph) => { const e = sx < 0 ? -sx / c0 : sx > len ? (sx - len) / c1 : 0, f = Math.sqrt(Math.max(0, 1 - e * e)), [ru, rv] = rad(Math.min(1, Math.max(0, sx / len))); return at(sx, ru * f, rv * f, ph); };
  const out = marks.map(({ tag, pts }) => {
    const P = pts.map(([s, h]) => [surf(s, h), v3unit(v3cross(v3sub(surf(s, h + 1e-4), surf(s, h - 1e-4)), v3sub(surf(s + 1e-4, h), surf(s - 1e-4, h))))]);
    const seg2 = P.slice(1).flatMap((q, i) => [P[i], q]);
    return { tag, pos:new Float32Array(seg2.flatMap(p => p[0])), nrm:new Float32Array(seg2.flatMap(p => p[1])) };
  });
  const flat = new Float32Array(pos.flat()), index = new Uint16Array(idx);
  return { bone, pos:flat, idx:index, ...fig3dTopology(flat, index), marks:out };
}
const FIG3D_MESHES = new Map();
/** 本番のGLB（埋め込み）と、その失敗時用の仮人形（FIG3D_MESHES） */
const FIG3D_PROD = new Map();
export const FIG3D_PROP_KINDS = ['sword', 'flower', 'book', 'bag', 'shield'];
/** 埋め込んだ GLB（base64）を読む。読めない人形は入れない（仮人形のまま） */
export function fig3dAdoptModels(data){
  const loaded = [], failed = [], props = [], obj = o => !!o && typeof o === 'object' && !Array.isArray(o);
  const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  if (obj(data)) for (const [body, b64] of Object.entries(data)){
    if (!FIG3D_BODIES.includes(body) || typeof b64 !== 'string' || !b64) continue;
    try {
      const r = fig3dModelFromGlb(bytes(b64));
      if (r.ok && r.model){ FIG3D_PROD.set(body, r.model); loaded.push(body); }
      else failed.push({ body, errors:r.errors });
    } catch (e){ failed.push({ body, error:String((e && e.message) || e) }); }
  }
  // 持ち物の 3D の形（E。銃を除く5種だけ）
  const P = obj(data) && Object.hasOwn(data, 'props') && obj(data.props) ? data.props : null;
  if (P) for (const [k, b64] of Object.entries(P)){
    if (!FIG3D_PROP_KINDS.includes(k) || typeof b64 !== 'string' || !b64) continue;
    try { FIG3D_PROPS.set(k, fig3dPropFromGlb(bytes(b64))); props.push(k); }
    catch (e){ failed.push({ body:'prop:' + k, error:String((e && e.message) || e) }); }
  }
  return { loaded, failed, props };
}
/** 持ち物の 3D の形（E。docs/figure3d/models/prop-<種類>.glb）。単位 m・原点は握る所（盾は前腕の真ん中・カバンは持ち手の上）、
    x・y が 2D の絵の u・v、z は x×y。部品は prop_body と、差し色の prop_accent（椅子は、脚の prop_legs）。法線は形から作る */
const FIG3D_PROPS = new Map();
export const fig3dProp = k => FIG3D_PROP_KINDS.includes(k) ? FIG3D_PROPS.get(k) || null : null;
export function fig3dPropFromGlb(bytes){
  const g = readGlb(bytes), parts = [], arr = v => v === undefined || Array.isArray(v);
  if (!g.ok) throw new Error(g.message);
  const j = g.json, nodes = j.nodes || [], meshes = j.meshes || [];
  if (![j.nodes, j.meshes, j.buffers, j.extensionsUsed, j.extensionsRequired].every(arr)
    || (j.extensionsUsed || []).length || (j.extensionsRequired || []).length
    || (j.buffers || []).some(b => !b || typeof b !== 'object' || b.uri !== undefined))
    throw new Error('拡張と外のバッファは使えません');
  const world = glbWorld(nodes);
  nodes.forEach((n, i) => {
    const m = n && typeof n === 'object' && typeof n.name === 'string' && /^prop_(body|accent|legs)$/.exec(n.name);
    if (!m) return;
    const at = world(i), mesh = Number.isInteger(n.mesh) ? meshes[n.mesh] : null;
    if (!at || !mesh || parts.some(p => p.name === m[1])) throw new Error(`${n.name} が読めません`);
    const t = glbPrims(g, mesh, at, 4), pos = new Float32Array(t.pos), idx = new Uint16Array(t.idx);
    if (!idx.length || pos.length > 196605) throw new Error('頂点が多すぎます');
    parts.push({ name:m[1], pos, idx, ...fig3dTopology(pos, idx) });
  });
  if (!parts.some(p => p.name === 'body')) throw new Error('prop_body がありません');
  return { parts, tris:parts.reduce((s, p) => s + p.idx.length / 3, 0) };
}
let fig3dMissing = null;
/** 追加パックの人形を、形を読む前に描こうとしたときに呼ぶ関数を決める（画面が、そこでファイルを読みに行く） */
export const fig3dOnMissing = fn => { fig3dMissing = fn; };
/** いま使う人形の形（本番があれば本番、無ければ仮人形。追加パックでまだ読めていないものは、近い標準の人形） */
export function fig3dFigure(body = 'watari'){
  const P = FIG3D_PROD.get(body); if (P) return P;
  if (!Object.hasOwn(FIG3D_PACK, body)) return fig3dMannequin(body);
  if (fig3dMissing) fig3dMissing(body);
  return fig3dFigure(FIG3D_PACK[body].base);
}
/** 追加パックの人形の形が読めているか */
export const fig3dPackReady = id => FIG3D_PROD.has(id) || FIG3D_STANDS.has(id);
/** 椅子の形。{ parts, seat（座面の高さ）, under（座面の裏）, back（背もたれの前の面の z）, front, lean, half（幅の半分）, top } */
const FIG3D_STANDS = new Map();
function fig3dAdoptStand(data){
  const size = ['seat', 'under', 'back', 'front', 'lean', 'half', 'top'];
  if (data.id !== 'chair' || typeof data.glb !== 'string' || !size.every(k => Number.isFinite(data[k])) || !(data.seat > data.under && data.under > 0)) return { ok:false, error:'FIGURE_PACK_FORMAT' };
  let m; try { m = fig3dPropFromGlb(Uint8Array.from(atob(data.glb), c => c.charCodeAt(0))); } catch (e){ return { ok:false, error:String((e && e.message) || e) }; }
  for (const p of m.parts){   // 面の折れ目を線にする（両側の面が見えている角は、輪郭にならないため）
    const P = i => [...p.pos.subarray(3 * i, 3 * i + 3)], nrm = t => v3unit(v3cross(v3sub(P(p.idx[3 * t + 1]), P(p.idx[3 * t])), v3sub(P(p.idx[3 * t + 2]), P(p.idx[3 * t])))) || [0, 1, 0], pos = [], dir = [];
    for (let e = 0; e < p.edges.length; e += 4){
      const [a, b, s, t] = p.edges.subarray(e, e + 4); if (t < 0) continue;
      const A = nrm(s), B = nrm(t); if (v3dot(A, B) >= .82) continue;
      const n = v3unit(v3add(A, B)) || A; for (const i of [a, b]){ pos.push(...v3add(P(i), n.map(v => v * .002))); dir.push(...n); }
    }
    p.marks = [{ tag:'line', pos:new Float32Array(pos), nrm:new Float32Array(dir) }];
    // 陰影では、平らな面を平らに見せる（角の点を面どうしで共有すると、面の中に影のむらが出る）
    p.flat = { pos:new Float32Array([...p.idx].flatMap(P)), nrm:new Float32Array([...p.idx].flatMap((_, i) => nrm(Math.floor(i / 3)))), idx:Uint16Array.from(p.idx, (_, i) => i) };
  }
  FIG3D_STANDS.set(data.id, { ...Object.fromEntries(size.map(k => [k, data[k]])), parts:m.parts });
  FIG_BODY_CACHE.clear();
  return { ok:true, id:data.id };
}
/** 追加パックの人形を1体入れる。data は { format, id, glb（base64）, skirt? }。
    skirt は素材のスカートの型紙（top＝腰の高さ m・grid＝高さごとの56点・lines＝ひだや縫い目［周りの位置, 段］）。
    素材のスカートの中には脚が無いので、腰と脚は標準の人形から関節の位置だけ合わせて借りる */
export function fig3dAdoptPack(data){
  const bad = error => ({ ok:false, error });
  if (isPlainObj(data) && data.format === FIGURE_STAND_FORMAT) return fig3dAdoptStand(data);
  if (!isPlainObj(data) || data.format !== FIGURE_PACK_FORMAT || !Object.hasOwn(FIG3D_PACK, data.id) || typeof data.glb !== 'string') return bad('FIGURE_PACK_FORMAT');
  let r; try { r = fig3dModelFromGlb(Uint8Array.from(atob(data.glb), c => c.charCodeAt(0))); } catch (e){ return bad(String((e && e.message) || e)); }
  if (!r.ok || !r.model) return bad(JSON.stringify(r.errors));
  const m = r.model, K = data.skirt, v3s = q => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite);
  if (K !== undefined){
    if (!isPlainObj(K) || !Number.isFinite(K.top) || !Array.isArray(K.grid) || K.grid.length < 4 || K.grid.length > 40 || !K.grid.every(w => Array.isArray(w) && w.length === 56 && w.every(v3s))) return bad('FIGURE_PACK_SKIRT');
    const lines = (Array.isArray(K.lines) ? K.lines : []).filter(l => Array.isArray(l) && l.every(q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite) && q[1] >= 0 && q[1] <= K.grid.length - 1));
    const D = fig3dFigure(FIG3D_PACK[data.id].base), J = m.skeleton.rest, E = D.skeleton.rest;
    m.parts = m.parts.map(p => {
      const q = /^(hips|(left|right)(Upper|Lower)Leg)$/.test(p.bone) && D.parts.find(x => x.bone === p.bone); if (!q) return p;
      const d = J[p.bone].map((v, i) => v - E[p.bone][i]), mv = a => Float32Array.from(a, (v, i) => v + d[i % 3]);
      return { ...q, pos:mv(q.pos), marks:(q.marks || []).map(k => ({ ...k, pos:mv(k.pos) })) };
    });
    m.tris = m.parts.reduce((n, p) => n + p.idx.length / 3, 0);
    const w = K.grid[0], last = K.grid[K.grid.length - 1];
    m.skirt = { shape:'tube', bone:'hips', at:[0, K.top - J.hips[1], -J.hips[2]], r:[Math.max(...w.map(q => q[0])), Math.max(...w.map(q => q[2]))], len:-last[0][1], flare:0, cloth:'cotton', grid:K.grid, lines };
  }
  FIG3D_PROD.set(data.id, m); DRAPE_SKIN.delete(data.id); FIG_SWAY_CACHE.clear(); FIG_BODY_CACHE.clear();   // 標準の人形で描いた形を、使い回さない
  return { ok:true, id:data.id };
}
/** 作品の中で使っている別ファイル（追加パックの人形・椅子）の名前（まだ読んでいないものも含む） */
export function figurePackUsed(pages){
  const out = new Set(), see = L => { if (L && Object.hasOwn(FIG3D_PACK, L.model)) out.add(L.model); if (L && (L.chair === 'solid' || ((L.motion && L.motion.keys) || []).some(k => k.chair === 'solid'))) out.add('chair'); };
  for (const p of pages || []) for (const q of p.panels || []) for (const L of q.layers || []) if (L && L.kind === 'figure') see(L);
  return [...out];
}
/** 頭のアタリ（顔の向きが分かる十字線）。頭の正面（+Z）を縦に通る線と、目の高さの横の線 */
const FIG3D_FACE = (len, c0, c1) => [
  { tag:'face', pts:Array.from({ length:15 }, (_, i) => [-c0 * .8 + (len + c1 * .9 + c0 * .8) * i / 14, Math.PI * 1.5]) },
  { tag:'face', pts:Array.from({ length:13 }, (_, i) => [len * .72, Math.PI * (1.15 + .7 * i / 12)]) },
];
/** 仮人形の体型1の拡大率（軸は基準の姿勢の x 左右・y 上下・z 前後）。Watari は筋肉、Dora は曲線（腰回りは細く）。長さは変えない */
const FIG3D_BUILD = {
  watari:{ chest:[1.12, 1, 1.15], neck:[1.12, 1, 1.12], spine:[1.04, 1, 1.08], hips:[1.04, 1, 1.05], UpperArm:[1, 1.22, 1.22], LowerArm:[1, 1.12, 1.12], UpperLeg:[1.15, 1, 1.15], LowerLeg:[1.08, 1, 1.08] },
  dora:{ chest:[1.03, 1, 1.22], spine:[.92, 1, .95], hips:[1.12, 1, 1.22], UpperLeg:[1.14, 1, 1.12], LowerLeg:[1.05, 1, 1.05] },
};
/** 仮人形の形（体型ごとに1回だけ作って使い回す）。{ body, parts:[{ bone, pos, nrm, idx, edges, marks }], seamless, build, tris }。
    seamless は境目の線を描かない部品の組（胴は一続きに見せる）。build は体型の拡大率の表 { 骨:[[体型0], [体型1]] } */
export function fig3dMannequin(body = 'watari'){
  if (!FIG3D_MESHES.has(body)){
    const parts = fig3dPartSpecs(body).map(spec => fig3dLathe(spec, {
      bump:spec[0] === 'chest' ? p => fig3dBust(body, p) : null,
      marks:spec[0] === 'head' ? FIG3D_FACE(Math.hypot(...v3sub(spec[2], spec[1])), ...spec[5]) : [] }));
    const build = Object.fromEntries(Object.entries(FIG3D_BUILD[body]).flatMap(([k, s]) => (/^[A-Z]/.test(k) ? ['left' + k, 'right' + k] : [k]).map(b => [b, [[1, 1, 1], s]])));
    FIG3D_MESHES.set(body, { body, parts, seamless:[['chest', 'spine'], ['spine', 'hips']], build, tris:parts.reduce((n, p) => n + p.idx.length / 3, 0), skeleton:fig3dSkeleton(body) });
  }
  return FIG3D_MESHES.get(body);
}

/** 奥から重ねる順を決めるときに、奥へずらす量（m）。つなぎの部品（腹・首・腿・足）は、関節で重なる太い部品（腰・胸・頭・すね）の下に入れる。
    重なりの境目の線が、実物の重なり（深さで比べたとき）に近い所に出る。腕を胴の前・後ろに回したような、はっきりした前後は変えない大きさ */
const FIG3D_DRAW_BACK = { spine:.06, neck:.06, leftUpperLeg:.07, rightUpperLeg:.07, leftFoot:.02, rightFoot:.02 };
const f32cat = list => { const out = new Float32Array(list.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of list){ out.set(a, o); o += a.length; } return out; };
// 投影面を128分割し、線に重なる三角形だけを調べる。
function fig3dOccluders(tris){
  let x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity;
  for (const t of tris){ x = Math.min(x, t.minx); y = Math.min(y, t.miny); X = Math.max(X, t.maxx); Y = Math.max(Y, t.maxy); }
  const step = Math.max(X-x, Y-y)/128 || 1, grid = new Map(), cell = (a, b) => [Math.floor((a-x)/step), Math.floor((b-y)/step)];
  const visit = (a, b, c, d, fn) => { const [u, v] = cell(a, b), [U, V] = cell(c, d); for (let i = u; i <= U; i++) for (let j = v; j <= V; j++) fn(i*256+j); };
  for (const t of tris) visit(t.minx, t.miny, t.maxx, t.maxy, k => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); });
  let stamp=0;
  return (a,b,ignore) => { const out=[],x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),X=Math.max(a.x,b.x),Y=Math.max(a.y,b.y);stamp++;visit(x,y,X,Y,k=>{for(const t of grid.get(k)||[])if(t.seen!==stamp){t.seen=stamp;if(t.group!==ignore&&t.maxx>=x&&t.minx<=X&&t.maxy>=y&&t.miny<=Y)out.push(t);}});return out; };
}
// 関節は、隠線除去後の連続する一番長い弧だけを残す。
function fig3dJointArc(a){
  const groups = [], near = (x, y) => Math.hypot(x[0]-y[0], x[1]-y[1]) < 1e-5;
  for (let i = 0; i < a.length; i += 4){ const q = a.slice(i,i+4), g = groups.at(-1); if (g && near(g.slice(-2),q)) g.push(...q); else groups.push(q); }
  if (groups.length > 1 && near(groups.at(-1).slice(-2),groups[0])) groups[0] = [...groups.pop(), ...groups[0]];
  const length = g => { let n = 0; for (let i = 0; i < g.length; i += 4) n += Math.hypot(g[i+2]-g[i],g[i+3]-g[i+1]); return n; };
  return groups.sort((a,b) => length(b)-length(a))[0] || [];
}
/** 投影した線分を、手前の三角形に隠れる区間で切る（透視は逆深度を補間）。
    頂点の向きだけでは判定できない、肩の内部輪郭・自分の体に隠れた印にも使う。 */
function fig3dVisibleSegment(a, b, triangles, perspective, ignore){
  const depth = p => perspective ? 1 / p.z : -p.z, da = depth(a), db = depth(b), cross = (x, y, u, v) => x * v - y * u;
  let visible = [[0, 1]];
  for (const q of triangles(a,b,ignore)){
    if (q.maxx < Math.min(a.x, b.x) || q.minx > Math.max(a.x, b.x) || q.maxy < Math.min(a.y, b.y) || q.miny > Math.max(a.y, b.y)) continue;
    let lo = 0, hi = 1;
    const [A, B, C] = q.p, area = cross(B.x-A.x, B.y-A.y, C.x-A.x, C.y-A.y), sign = Math.sign(area);
    if (Math.abs(area) < 1e-12) continue;
    for (const [u, v] of [[A, B], [B, C], [C, A]]){
      const f = p => sign * cross(v.x-u.x, v.y-u.y, p.x-u.x, p.y-u.y), x = f(a), y = f(b);
      if (x < 0 && y < 0){ hi = -1; break; }
      if (x < 0) lo = Math.max(lo, x / (x-y));
      if (y < 0) hi = Math.min(hi, x / (x-y));
    }
    if (hi <= lo) continue;
    const delta = t => {
      const x = a.x + (b.x-a.x)*t, y = a.y + (b.y-a.y)*t;
      const u = cross(B.x-x, B.y-y, C.x-x, C.y-y)/area, v = cross(C.x-x, C.y-y, A.x-x, A.y-y)/area;
      return u*depth(A) + v*depth(B) + (1-u-v)*depth(C) - (da+(db-da)*t) - (perspective ? 1e-5 : .0002);
    };
    const x = delta(lo), y = delta(hi);
    if (x <= 0 && y <= 0) continue;
    if (x <= 0) lo += (hi-lo)*x/(x-y);
    else if (y <= 0) hi = lo+(hi-lo)*x/(x-y);
    visible = visible.flatMap(([u, v]) => hi <= u || lo >= v ? [[u, v]] : [...(lo > u ? [[u, lo]] : []), ...(hi < v ? [[hi, v]] : [])]);
    if (!visible.length) break;
  }
  return visible.flatMap(([u, v]) => v-u < 1e-5 ? [] : [a.x+(b.x-a.x)*u, a.y+(b.y-a.y)*u, a.x+(b.x-a.x)*v, a.y+(b.y-a.y)*v]);
}
/** 線画・シルエットの部品の一覧を、奥から順に作る（設計案 §2：部品ごとに白で塗って輪郭線を引き、奥から重ねる）。
    各部品は { bone, bones, prop, accent, z, fill, paths, line, mark, joint, outer, merged }。
    fill は塗る三角形の頂点（x, y を6つずつ。体は表向き、小物は両面を同じ向き）、line は輪郭の線分（表裏の境目と開いた端）、
    mark は印の線、joint は関節の区切り線、outer は外周の太線で、線分は x, y を4つずつ。座標は poseProjector の単位。
    mesh.seamless の組は1つにまとめ（merged）、描く側が組の中の境目を描かない。props に 3D 持ち物（行列 mat 付き）を渡せる。
    椅子（prop:'chair'）は体を前後からはさむので、塗りをいちばん先に済ませ（z は最大）、見えている線を描く側が最後に引く。
    hide の骨の部品と、カメラより後ろにかかる部品は描かない。face:false でアタリを、seam:false でまとめを止める。build は体型 */
export function figure3dDrawParts(mesh, pose, skeleton, { hide = [], face = true, seam = true, build = 0, hair = true, jointLines = true, props = [] } = {}){
  const cam = pose.camera || poseDefault().camera, M = poseBoneMatrices(pose, skeleton, fig3dScales(mesh, build)), to = poseProjector(cam), { eye, right, up, fwd, dist, fov } = poseCamera(cam), out = [], triangles = [];
  const xf = (o, v, w, m) => [0, 1, 2].map(j => m[o + j] * v[0] + m[o + 4 + j] * v[1] + m[o + 8 + j] * v[2] + w * m[o + 12 + j]);
  const baseParts = hair && mesh.hairs && mesh.hairs.length ? [...mesh.parts, ...mesh.hairs.map(h => ({ ...h, bone:'head' }))] : mesh.parts;
  const drawParts = props.length ? [...baseParts, ...props.map(q => ({ ...q.part, bone:q.key, prop:q.prop, accent:q.accent, mat:q.mat }))] : baseParts;
  for (const part of drawParts){
    if (hide.includes(part.bone)) continue;
    const o = part.mat ? 0 : 16 * FIG3D_BONES.findIndex(b => b[0] === part.bone), m = part.mat || M, pos = part.pos, n = pos.length / 3, P = new Float32Array(2 * n), projected = [];
    const view = [right,up,fwd].flatMap(r => [0,4,8,12].map(k => k === 12 ? r.reduce((s,v,j)=>s+v*(m[o+12+j]-eye[j]),0) : r.reduce((s,v,j)=>s+v*m[o+k+j],0)));
    let z = 0, behind = false;
    for (let i = 0; i < n; i++){
      const x = pos[3 * i], y = pos[3 * i + 1], w = pos[3 * i + 2];
      const zc=view[8]*x+view[9]*y+view[10]*w+view[11], scale=fov>0?dist/Math.max(zc,1e-3):1;
      const p={x:(view[0]*x+view[1]*y+view[2]*w+view[3])*scale,y:-(view[4]*x+view[5]*y+view[6]*w+view[7])*scale,z:zc};
      projected.push(p); P[2 * i] = p.x; P[2 * i + 1] = p.y; z += p.z; if (p.z <= 0) behind = true;
    }
    if (behind) continue;
    const idx = part.idx, front = new Uint8Array(idx.length / 3), fill = [], line = [], mark = [], joint = [];
    for (let t = 0; t < front.length; t++){
      const a = 2 * idx[3 * t], b = 2 * idx[3 * t + 1], c = 2 * idx[3 * t + 2];
      // 画面は y が下向きなので、外向きが手前の三角形は、向きの符号が負になる（小物の塗りは WebGL と同じく両面を同じ向きで塗って花びらの隙間を防ぐ）
      const cr = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
      if (cr < 0){
        front[t] = 1; fill.push(P[a], P[a + 1], P[b], P[b + 1], P[c], P[c + 1]);
        const p = [projected[a / 2], projected[b / 2], projected[c / 2]], xs = p.map(v => v.x), ys = p.map(v => v.y);
        triangles.push({ p, bone:part.bone, minx:Math.min(...xs), maxx:Math.max(...xs), miny:Math.min(...ys), maxy:Math.max(...ys) });
      } else if (part.prop && cr > 0) fill.push(P[a], P[a + 1], P[c], P[c + 1], P[b], P[b + 1]);
    }
    const E = part.edges, links = new Map(), paths = part.prop ? null : [];
    for (let e = 0; e < E.length; e += 4) if (front[E[e + 2]] !== (E[e + 3] < 0 ? 0 : front[E[e + 3]])){
      let u = E[e], v = E[e + 1]; line.push([projected[u], projected[v]]);
      if (!paths) continue;
      const t = front[E[e + 2]] ? E[e + 2] : E[e + 3]; if (!(t >= 0) || !front[t]) continue;
      if (![0, 1, 2].some(k => idx[t * 3 + k] === u && idx[t * 3 + (k + 1) % 3] === v)) [u, v] = [v, u];
      if (!links.has(u)) links.set(u, []); links.get(u).push(v);
    }
    while (paths && links.size){ const start = links.keys().next().value, a = []; let cur = start;
      do { a.push(P[cur * 2], P[cur * 2 + 1]); const next = links.get(cur); if (!next) break; const v = next.pop(); if (!next.length) links.delete(cur); cur = v; } while (cur !== start);
      paths.push(new Float32Array(a));
    }
    for (const mk of part.marks || []){
      if ((!face && mk.tag === 'face') || (!jointLines && mk.tag.startsWith('joint'))) continue;
      const path = [];
      for (let s = 0; s < mk.pos.length; s += 6){
        const ends = [s, s + 3].map(k => { const w = xf(o, mk.pos.subarray(k, k + 3), 1, m); return [to(w), v3dot(xf(o, mk.nrm.subarray(k, k + 3), 0, m), v3sub(eye, w)) > 0]; });
        if (ends[0][1] && ends[1][1]) path.push([ends[0][0], ends[1][0]]);   // 両端がカメラを向く線分だけ（頭の裏の十字線は描かない）
      }
      if (mk.tag.startsWith('joint')) joint.push(path); else mark.push(...path);
    }
    out.push({ bone:part.bone, bones:[part.bone], prop:part.prop || null, accent:!!part.accent, z:part.prop === 'chair' ? 1e6 : z / n + (FIG3D_DRAW_BACK[part.bone] || 0), fill:new Float32Array(fill), paths, line, mark, joint, merged:false });
  }
  // 境目を描かない組：つながった部品を1つにまとめる（奥行きはまとめた部品の平均）
  const group = new Map(out.map(p => [p.bone, p.bone])), top = b => group.get(b) === b ? b : top(group.get(b));
  if (seam) for (const [a, b] of mesh.seamless || []) if (group.has(a) && group.has(b) && top(a) !== top(b)) group.set(top(a), top(b));
  const counts=new Map();for(const p of out){const k=top(p.bone);counts.set(k,(counts.get(k)||0)+1);}for(const t of triangles)t.group=top(t.bone);
  const occluders = fig3dOccluders(triangles), visible = ([a,b],ignore) => fig3dVisibleSegment(a,b,occluders,fov > 0,ignore);
  for (const p of out){
    for (const key of ['line','mark']) p[key] = new Float32Array(p[key].flatMap(s => key === 'line' && !seam ? [s[0].x,s[0].y,s[1].x,s[1].y] : visible(s,key==='line'&&counts.get(top(p.bone))>1?top(p.bone):undefined)));
    p.joint = new Float32Array(p.joint.flatMap(path => fig3dJointArc(path.flatMap(s=>visible(s)))));
  }
  const inside = (x,y) => { for (const t of occluders({x,y},{x,y})){ const p=t.p; let sign=0, ok=true; for(let i=0;i<3;i++){ const a=p[i],b=p[(i+1)%3], d=(b.x-a.x)*(y-a.y)-(b.y-a.y)*(x-a.x); if(sign*d<0){ok=false;break;} if(d)sign=Math.sign(d); } if(ok)return true; } return false; };
  for(const p of out){ const a=[]; for(let i=0;i<p.line.length;i+=4){ const [x,y,X,Y]=p.line.subarray(i,i+4),d=Math.hypot(X-x,Y-y); if(!d)continue; const u=(y-Y)*.0008/d,v=(X-x)*.0008/d,m=(x+X)/2,n=(y+Y)/2; if(!inside(m+u,n+v)||!inside(m-u,n-v))a.push(x,y,X,Y); } p.outer=new Float32Array(a); }
  const sets = new Map();
  for (const p of out){ const k = top(p.bone); sets.set(k, [...(sets.get(k) || []), p]); }
  return [...sets.values()].map(ps => ps.length === 1 ? ps[0] : { bone:ps.map(p => p.bone).join('+'), bones:ps.map(p => p.bone), z:ps.reduce((s, p) => s + p.z, 0) / ps.length,
    fill:f32cat(ps.map(p => p.fill)), paths:ps.flatMap(p=>p.paths), line:f32cat(ps.map(p => p.line)), mark:f32cat(ps.map(p => p.mark)), joint:f32cat(ps.map(p => p.joint)), outer:f32cat(ps.map(p => p.outer)), merged:true }).sort((a, b) => b.z - a.z);
}

/* ---- 人形のモデル（GLB）の読み込みと、受け入れ規約の検査（docs/figure3d/model-contract.md） ---- */
const GLB_COMP = { 5120:[1, 'getInt8'], 5121:[1, 'getUint8'], 5122:[2, 'getInt16'], 5123:[2, 'getUint16'], 5125:[4, 'getUint32'], 5126:[4, 'getFloat32'] };
const GLB_SIZE = { SCALAR:1, VEC2:2, VEC3:3, VEC4:4 };
/** GLB（glTF 2.0 のバイナリ）を JSON とバイナリに分ける。{ ok:true, json, bin } か { ok:false, code, message } */
export function readGlb(bytes){
  const bad = (code, message) => ({ ok:false, code, message });
  if (!(bytes instanceof Uint8Array || ArrayBuffer.isView(bytes) || bytes instanceof ArrayBuffer)) return bad('GLB_BAD_HEADER', 'GLB ではありません');
  const u8 = bytes instanceof Uint8Array ? bytes : ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 20 || dv.getUint32(0, true) !== 0x46546C67) return bad('GLB_BAD_HEADER', 'GLB ではありません（先頭が glTF ではない）');
  if (dv.getUint32(4, true) !== 2) return bad('GLB_BAD_HEADER', `glTF の版 ${dv.getUint32(4, true)} は読めません（2 だけ）`);
  if (dv.getUint32(8, true) !== u8.length) return bad('GLB_BAD_HEADER', 'ファイルの長さが見出しと合いません（途中で切れている）');
  let at = 12, json = null, bin = null;
  while (at + 8 <= u8.length){
    const len = dv.getUint32(at, true), type = dv.getUint32(at + 4, true);
    if (at + 8 + len > u8.length) return bad('GLB_BAD_CHUNK', '区切り（chunk）の長さがファイルを超えます');
    const body = u8.subarray(at + 8, at + 8 + len);
    if (type === 0x4E4F534A && !json){ try { json = JSON.parse(new TextDecoder().decode(body)); } catch (e){ return bad('GLB_BAD_JSON', `JSON が読めません: ${e.message}`); } }
    else if (type === 0x004E4942 && !bin) bin = body;
    at += 8 + len;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return bad('GLB_BAD_CHUNK', 'JSON の区切りがありません');
  return { ok:true, json, bin };
}
/** accessor の中身を数の配列で読む（byteStride の飛び飛びも読む）。読めなければ例外（呼ぶ側が GLB_BAD_ACCESSOR にする） */
function glbRead(g, i){
  const a = Number.isInteger(i) && Array.isArray(g.json.accessors) && g.json.accessors[i], v = a && Number.isInteger(a.bufferView) && Array.isArray(g.json.bufferViews) && g.json.bufferViews[a.bufferView], comp = a && GLB_COMP[a.componentType], size = a && GLB_SIZE[a.type];
  if (!a || !v || !comp || !size || a.sparse || !Number.isInteger(a.count) || a.count < 0) throw new Error(`accessor ${i} の形が読めません`);
  if ((v.buffer || 0) !== 0 || !g.bin) throw new Error(`accessor ${i} のバイナリがありません`);
  const vo = v.byteOffset ?? 0, ao = a.byteOffset ?? 0, vl = v.byteLength, stride = v.byteStride ?? comp[0] * size, base = vo + ao, end = vo + vl;
  if (![vo, ao, vl, stride].every(Number.isInteger) || vo < 0 || ao < 0 || vl < 0 || stride < comp[0] * size || base > end || end > g.bin.length || (a.count > 0 && base + stride * (a.count - 1) + comp[0] * size > end))
    throw new Error(`accessor ${i} がバイナリの外を指します`);
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset, g.bin.byteLength), out = new Float64Array(a.count * size);
  for (let k = 0; k < a.count; k++) for (let j = 0; j < size; j++) out[k * size + j] = dv[comp[1]](base + k * stride + j * comp[0], true);
  return { data:out, size, type:a.componentType };
}
/** ノードの世界の位置。回転・拡大があれば null（基準の姿勢では、部品の向きは世界の軸とそろう）。親子の輪は null */
function glbWorld(nodes){
  const parent = nodes.map(() => -1), memo = new Map(), vec = (a, n, d) => a === undefined ? d : Array.isArray(a) && a.length === n && a.every(Number.isFinite) ? a : null;
  nodes.forEach((n, i) => (n && Array.isArray(n.children) ? n.children : []).forEach(c => { if (Number.isInteger(c) && c >= 0 && c < nodes.length) parent[c] = i; }));
  const own = n => {
    if (!n || typeof n !== 'object') return null;
    if (n.matrix !== undefined){ const m = vec(n.matrix, 16, null); return m && [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15].every((k, i) => Math.abs(m[k] - [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1][i]) < 1e-6) ? m.slice(12, 15) : null; }
    const r = vec(n.rotation, 4, [0, 0, 0, 1]), s = vec(n.scale, 3, [1, 1, 1]), t = vec(n.translation, 3, [0, 0, 0]);
    return r && s && t && Math.hypot(r[0], r[1], r[2]) < 1e-6 && Math.abs(Math.abs(r[3]) - 1) < 1e-6 && s.every(v => Math.abs(v - 1) < 1e-6) ? t : null;
  };
  const world = i => {
    if (memo.has(i)) return memo.get(i);
    memo.set(i, null);
    const t = own(nodes[i]), p = parent[i] < 0 ? [0, 0, 0] : world(parent[i]), w = t && p ? v3add(p, t) : null;
    memo.set(i, w); return w;
  };
  return world;
}
/** メッシュの三角形（mode 4）または線（mode 1）を、基準の姿勢の世界の座標で集める。三角形は同じ位置の頂点を1つにつなぐ
    （UV の継ぎ目などで分かれた頂点のままだと、辺の両側が分からず輪郭が出ない） */
function glbPrims(g, mesh, origin, mode){
  if (!mesh || !Array.isArray(mesh.primitives)) throw new Error('primitives がありません');
  const pos = [], idx = [], nrm = [], key = new Map();
  for (const pr of mesh.primitives){
    if (!pr || (pr.mode ?? 4) !== mode) continue;
    const P = glbRead(g, pr.attributes && pr.attributes.POSITION), N = pr.attributes && pr.attributes.NORMAL !== undefined ? glbRead(g, pr.attributes.NORMAL).data : null;
    if (P.size !== 3 || P.type !== 5126) throw new Error('頂点の位置は float の VEC3 です（量子化は使えない）');
    const count = P.data.length / 3, Ia = pr.indices !== undefined ? glbRead(g, pr.indices) : null;
    if (Ia && (Ia.size !== 1 || ![5121, 5123, 5125].includes(Ia.type))) throw new Error('頂点の番号が不正です');
    const I = Ia ? Ia.data : Float64Array.from({ length:count }, (_, i) => i), map = [];
    for (let i = 0; i < count; i++){
      const p = [0, 1, 2].map(j => P.data[3 * i + j] + origin[j]), k = p.map(v => Math.round(v * 1e5)).join(',');
      if (!p.every(v => Number.isFinite(Math.fround(v)))) throw new Error('頂点の位置が有限ではありません');
      if (mode === 1){ map[i] = pos.length / 3; pos.push(...p); nrm.push(...(N ? [N[3 * i], N[3 * i + 1], N[3 * i + 2]] : [0, 0, 0])); continue; }
      if (!key.has(k)){ key.set(k, pos.length / 3); pos.push(...p); nrm.push(0, 0, 0); }
      map[i] = key.get(k);
      if (N) for (let j = 0; j < 3; j++) nrm[3 * map[i] + j] += N[3 * i + j];
    }
    for (let t = 0; t < I.length; t += mode === 4 ? 3 : 2){
      const v = (mode === 4 ? [I[t], I[t + 1], I[t + 2]] : [I[t], I[t + 1]]).map(i => { if (!(i >= 0 && i < count)) throw new Error('番号が頂点の数を超えます'); return map[i]; });
      if (new Set(v).size === v.length) idx.push(...v);   // つないだ結果つぶれた三角形は捨てる
    }
  }
  return { pos, idx, nrm };
}
/** 埋め込まれた画像の大きさ（PNG・JPEG の見出しから）。読めなければバイト数だけ */
function glbImageSize(g, im){
  const v = (g.json.bufferViews || [])[im.bufferView];
  if (!v || !g.bin) return { bytes:0 };   // 外のファイルを指す画像：大きさは分からない（外部バッファは別に断る）
  const b = g.bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { bytes:b.length, w:d.getUint32(16), h:d.getUint32(20) };
  for (let i = 2; b[0] === 0xFF && b[1] === 0xD8 && i + 9 < b.length; ){   // JPEG：大きさは SOF の印の中
    if (b[i] !== 0xFF){ i++; continue; }
    const m = b[i + 1];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { bytes:b.length, w:d.getUint16(i + 7), h:d.getUint16(i + 5) };
    i += 2 + d.getUint16(i + 2);
  }
  return { bytes:b.length };
}
/** 受け入れ規約の目安。三角形と埋め込んだあとの大きさは設計案 §4（計測ページで確定する仮の値） */
export const FIG3D_MODEL_LIMITS = { tris:[3000, 8000], embedded:300 * 1024, height:[1.6, 1.85], floor:.05, origin:.03 };
const FIG3D_ANCHORS = ['headTop', 'leftWrist', 'rightWrist', 'neck'];
/** GLB の人形のモデルを読み、受け入れ規約で検査する。返り値 { ok, model, errors, warnings, stats }。
    errors（描けない）があれば model は null。warnings は、描けるが規約から外れる点。どちらも { code, message, path }。
    model は仮人形と同じ形（{ parts, seamless, tris, skeleton }）で、そのまま線画・シルエット・陰影に渡せる。
    骨の位置（skeleton.rest）は部品の原点（親側の関節）から取るので、Pose JSON の回転はモデルの骨格のまま当たる */
export function fig3dModelFromGlb(bytes){
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), errors = [], warnings = [], L = FIG3D_MODEL_LIMITS;
  const E = (code, message, path = '') => errors.push({ code, message, path }), W = (code, message, path = '') => warnings.push({ code, message, path });
  const stats = { bytes:u8.length, embedded:4 * Math.ceil(u8.length / 3), tris:0, verts:0, height:0, materials:0, textures:[], anchors:{}, marks:0, seamless:[], build:[] };
  const done = model => ({ ok:!errors.length, model:errors.length ? null : model, errors, warnings, stats });
  const g = readGlb(u8);
  if (!g.ok){ E(g.code, g.message); return done(null); }
  const j = g.json, nodes = Array.isArray(j.nodes) ? j.nodes : [], used = [...(j.extensionsUsed || []), ...(j.extensionsRequired || [])];
  for (const x of ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_mesh_quantization']) if (used.includes(x)) E('MODEL_COMPRESSED', `${x} は使えません（圧縮しない GLB にしてください）`);
  if ((j.buffers || []).some(b => b.uri !== undefined)) E('GLB_EXTERNAL_BUFFER', '外のファイルを指すバッファがあります（1つの GLB にまとめてください）');
  stats.materials = (j.materials || []).length;
  if (stats.materials > 1) W('MODEL_MATERIALS', `材質が ${stats.materials} 個あります（1つにまとめる。色は読まない）`);
  if ((j.images || []).length || (j.textures || []).length){
    stats.textures = (j.images || []).map(im => glbImageSize(g, im));
    W('MODEL_TEXTURE', `テクスチャ・画像が ${(j.images || []).length} 枚あります（使わないので読み飛ばす。大きさが無駄になる）`);
  }
  if ((j.skins || []).length) W('MODEL_SKIN', 'スキニングがあります（使わない。部品は骨にぶら下げる剛体として描く）');
  if ((j.animations || []).length) W('MODEL_ANIMATION', 'アニメーションがあります（読まない）');
  if (errors.length) return done(null);
  const world = glbWorld(nodes), byName = new Map(), extra = [];
  nodes.forEach((n, i) => { if (typeof n.name !== 'string' || !n.name) return; if (byName.has(n.name)) W('MODEL_DUPLICATE_NODE', `ノード名 ${n.name} が重なっています（先のものを使う）`, n.name); else byName.set(n.name, i); });
  for (const name of byName.keys()) if (!/^(part|line|seamless|attach|hair)_/.test(name)) extra.push(name);
  if (extra.length) W('MODEL_EXTRA_NODE', `知らないノード ${extra.length} 個は読みません：${extra.slice(0, 8).join(', ')}${extra.length > 8 ? ' …' : ''}`);
  const parts = [], rest = {}, box = {};
  for (const [bone] of FIG3D_BONES){
    const name = 'part_' + bone, i = byName.get(name), at = i === undefined ? null : world(i);
    if (i === undefined){ E('MODEL_MISSING_PART', `部品 ${name} がありません`, name); continue; }
    if (!at){ E('MODEL_PART_TRANSFORM', `${name}（または親）に回転か拡大があります（基準の姿勢の部品は、移動だけ）`, name); continue; }
    let t;
    try { t = glbPrims(g, (j.meshes || [])[nodes[i].mesh], at, 4); } catch (e){ E('GLB_BAD_ACCESSOR', `${name}：${e.message}`, name); continue; }
    if (!t.idx.length){ E('MODEL_NO_TRIANGLES', `${name} に三角形がありません`, name); continue; }
    if (t.pos.length / 3 > 65535){ E('MODEL_TOO_MANY_VERTICES', `${name} の頂点が ${t.pos.length / 3} 個あります（65,535 まで）`, name); continue; }
    const pos = new Float32Array(t.pos), idx = new Uint16Array(t.idx), top = fig3dTopology(pos, idx);
    let open = 0, vol = 0;
    for (let e = 3; e < top.edges.length; e += 4) if (top.edges[e] < 0) open++;
    for (let k = 0; k < idx.length; k += 3){ const [A, B, C] = [0, 1, 2].map(q => pos.subarray(3 * idx[k + q], 3 * idx[k + q] + 3)); vol += v3dot(A, v3cross(B, C)); }
    if (open) W('MODEL_OPEN_MESH', `${name} は閉じていません（相手の無い辺が ${open} 本。そこに余計な線が出る）`, name);
    if (vol < 0) W('MODEL_INSIDE_OUT', `${name} の面が裏返っています（外向きが表になるように）`, name);
    rest[bone] = at;
    box[bone] = [0, 1, 2].map(k => { let lo = Infinity, hi = -Infinity; for (let q = k; q < pos.length; q += 3){ lo = Math.min(lo, pos[q]); hi = Math.max(hi, pos[q]); } return [lo, hi]; });
    if (t.nrm.length === pos.length && t.nrm.every(Number.isFinite)) for (let q = 0; q < pos.length; q += 3){ const n = v3unit(t.nrm.slice(q, q + 3)); if (n) top.nrm.set(n, q); }
    parts.push({ bone, pos, idx, ...top, marks:[] });
    stats.tris += idx.length / 3; stats.verts += pos.length / 3;
  }
  if (errors.length) return done(null);
  // 髪：hair_<名前>。頭の関節を原点にした剛体の部品として読む（描くときに頭の骨に付ける）
  const hairs = [];
  for (const [name, i] of byName){
    if (!/^hair_[A-Za-z0-9_]+$/.test(name)) continue;
    const at = world(i);
    if (!at){ W('MODEL_BAD_HAIR', `髪 ${name} に回転か拡大があります（移動だけ）`, name); continue; }
    let t;
    try { t = glbPrims(g, (j.meshes || [])[nodes[i].mesh], at, 4); }
    catch (e){ W('MODEL_BAD_HAIR', `髪 ${name}：${e.message}`, name); continue; }
    if (!t.idx.length){ W('MODEL_BAD_HAIR', `髪 ${name} に三角形がありません`, name); continue; }
    const pos = new Float32Array(t.pos), idx = new Uint16Array(t.idx);
    hairs.push({ name, pos, idx, ...fig3dTopology(pos, idx), marks:[] });
    stats.hairTris = (stats.hairTris || 0) + idx.length / 3;
  }
  stats.hairs = hairs.length;
  // 原点：各部品の原点は親側の関節。球の関節（extras.komacut.sockets）は、親側が球でくり抜かれているぶん広げて見る
  const SOC = (((j.extras || {}).komacut || (((j.scenes || [])[j.scene || 0] || {}).extras || {}).komacut || {}).sockets) || {};
  for (const [b, p] of FIG3D_BONES) if (p){
    const tol = L.origin + (typeof SOC[b] === 'number' && SOC[b] > 0 && SOC[b] <= .3 ? SOC[b] : 0);
    if (!box[p].every(([lo, hi], k) => rest[b][k] >= lo - tol && rest[b][k] <= hi + tol))
      W('MODEL_ORIGIN', `part_${b} の原点（関節）が、親の部品 part_${p} から離れています（原点は親側の関節に置く）`, 'part_' + b);
  }
  const lo = Math.min(...parts.map(p => box[p.bone][1][0])), hi = Math.max(...parts.map(p => box[p.bone][1][1]));
  stats.height = r6(hi - lo);
  if (stats.height < L.height[0] || stats.height > L.height[1]) W('MODEL_HEIGHT', `身長が ${stats.height}m です（1.72m 前後。長さの単位はメートル）`);
  if (Math.abs(lo) > L.floor) W('MODEL_FLOOR', `足の裏の高さが ${r6(lo)}m です（y=0 に置く）`);
  if (stats.tris < L.tris[0] || stats.tris > L.tris[1]) W('MODEL_TRIANGLES', `三角形が ${stats.tris} 個です（目安は ${L.tris[0]}〜${L.tris[1]}）`);
  if (stats.embedded > L.embedded) W('MODEL_SIZE', `埋め込むと ${Math.round(stats.embedded / 1024)}KB です（目安は 1体 ${L.embedded / 1024}KB）`);
  for (const a of FIG3D_ANCHORS){ const i = byName.get('attach_' + a), w = i === undefined ? null : world(i); if (w) stats.anchors[a] = w; else W('MODEL_ANCHOR_MISSING', `アンカー attach_${a} がありません（回転・拡大の無い空のノード）`, 'attach_' + a); }
  // 線：line_<骨>（いつも描く）・line_<骨>_<印>（face はアタリ。切り替えで消せる）。線分（mode 1）で、法線が無ければ部品の近い頂点の法線
  for (const [name, i] of byName){
    const m = /^line_([A-Za-z]+)(?:_([a-z]+))?$/.exec(name), part = m && parts.find(p => p.bone === m[1]), at = m && world(i);
    if (!m) continue;
    if (!part || !at){ W('MODEL_BAD_LINE', `線 ${name} は読めません（骨の名前・回転と拡大の無いノード）`, name); continue; }
    let t;
    try { t = glbPrims(g, (j.meshes || [])[nodes[i].mesh], at, 1); } catch (e){ W('MODEL_BAD_LINE', `${name}：${e.message}`, name); continue; }
    const pos = [], nrm = [];
    for (const v of t.idx){
      const p = t.pos.slice(3 * v, 3 * v + 3);
      let n = v3unit(t.nrm.slice(3 * v, 3 * v + 3));
      if (!n){ let best = Infinity; for (let q = 0; q < part.pos.length; q += 3){ const d = (part.pos[q] - p[0]) ** 2 + (part.pos[q + 1] - p[1]) ** 2 + (part.pos[q + 2] - p[2]) ** 2; if (d < best){ best = d; n = [...part.nrm.subarray(q, q + 3)]; } } }
      pos.push(...p); nrm.push(...n);
    }
    part.marks.push({ tag:m[2] || 'line', pos:new Float32Array(pos), nrm:new Float32Array(nrm) });
    stats.marks += pos.length / 6;
  }
  // 境目を描かない組：seamless_<骨>_<骨>（空のノード）
  for (const name of byName.keys()){
    const m = /^seamless_([A-Za-z]+)_([A-Za-z]+)$/.exec(name);
    if (!m) continue;
    if (rest[m[1]] && rest[m[2]]) stats.seamless.push([m[1], m[2]]); else W('MODEL_BAD_SEAMLESS', `${name} の骨の名前が違います`, name);
  }
  // 体型の表：extras.komacut.body（全体か場面の extras。JSON の文字でもよい）
  let T = ((j.extras || {}).komacut || (((j.scenes || [])[j.scene || 0] || {}).extras || {}).komacut || {}).body, build = null;
  try { if (typeof T === 'string') T = JSON.parse(T); } catch (e){ T = 0; }   // 読めない文字は、下で警告する
  if (T !== undefined){
    const ok = v => Array.isArray(v) && v.length === 2 && v.every(q => Array.isArray(q) && q.length === 3 && q.every(x => typeof x === 'number' && x >= .2 && x <= 5));
    if (!T || typeof T !== 'object' || Array.isArray(T)) W('MODEL_BAD_BODY', '体型の表は {骨:[[x, y, z], [x, y, z]]} です');
    else { build = {}; for (const [k, v] of Object.entries(T)) if (rest[k] && ok(v)) build[k] = v; else W('MODEL_BAD_BODY', `体型の表の ${k} が読めません（骨の名前・0.2〜5 の数3つを2組）`, k); }
  }
  stats.build = build ? Object.keys(build) : [];
  // 末端（頭のてっぺん・指先・つま先）は部品の形から取る
  const ext = (b, k, s) => { const p = parts.find(q => q.bone === b).pos; let at = 0; for (let q = 0; q < p.length; q += 3) if (s * p[q + k] > s * p[at + k]) at = q; return [...p.subarray(at, at + 3)]; };
  const tips = { headTop:[rest.head[0], ext('head', 1, 1)[1], rest.head[2]], leftHandTip:ext('leftHand', 0, 1), rightHandTip:ext('rightHand', 0, -1), leftToe:ext('leftFoot', 2, 1), rightToe:ext('rightFoot', 2, 1) };
  return done({ body:'model', parts, hairs, seamless:stats.seamless, build, tris:stats.tris, skeleton:{ body:'model', rest, tips } });
}

/* =========================================================================
   人形の層（#76・3Dデッサン人形 docs/figure3d）
   ポーズは上の節の Pose JSON で持ち、描くたびに3Dの人形の形から線画・陰影・シルエットを作る。
   持ち物・漫符・椅子は、3Dの手首・頭・腰の位置を2Dに写して、そこに絵を描く（フェーズ1。investigation.md §5）。
   ここは DOM に触れない。人形の形は figureBody（figure3dDrawParts）、持ち物などは figureExtras の部品で返し、描くのは画面側。
   置き場所：層の x, y は「腰（基準の姿勢の hips の関節）」のページ上の位置で、コマの外接矩形の中心からのずれ（px）。
   Pose JSON の root.position で腰を動かしても、x, y の点は動かない（跳ぶ・座るは root で上げ下げする）。
   scale 100 で、身長 1.72m がコマの外接矩形の高さの 80%。左向き（facing:'left'）は、腰を通る縦の線で左右反転して描く
   ========================================================================= */
export const FIG_GROUPS = [['daily','日常'],['fight','戦う']];
export const FIG_MARKS = [['sweat','汗'],['anger','怒り'],['surprise','驚き'],['blush','照れ'],['gloom','縦線']];
export const FIG_PROPS = [['sword','剣'],['gun','銃'],['flower','花'],['book','本'],['bag','カバン'],['shield','盾']];
/** 外す部位（左右は人形から見た左右） */
export const FIG_PARTS = [['head','頭'],['leftArm','左腕'],['rightArm','右腕'],['leftFore','左の前腕'],['rightFore','右の前腕'],['leftLeg','左脚'],['rightLeg','右脚']];
/** 表示モード（設計案 §2） */
export const FIG_MODES = [['line','線画'],['shaded','陰影'],['silhouette','シルエット'],['toon','トゥーン'],['pencil','青鉛筆']];
/** トゥーン・青鉛筆の見え方：陰影の明るい色・影の色・境目（0 は段を付けずになだらか）と、上に重ねる線画の色（無ければ墨） */
export const FIG_LOOKS = { toon:{ step:.5, color:[.97, .97, .96], shade:[.62, .63, .66] }, pencil:{ step:0, color:[1, 1, 1], shade:[.8, .87, .98], ink:'#2E6BD9' } };
export const FIG_SWORD_ANGLE_DEFAULT = -40;   // 剣の向きの既定（前腕に対する角度）
/** 持ち物の向き（#167 の 2・PR9）。層の propAngles は {持ち物: {v, h, twist}}（度）。持つ手（盾は前腕）を基準にした向きで、
    v は上下（前腕の面の中で回す。正で反時計回り。剣は前腕に対する角度、ほかは元の向きから回す角度）、
    h は左右（その面から手前・奥へ倒す。±90 で面に垂直）、twist は軸まわりのひねり。省いた値は def（剣の v は -40、ほかは 0）。
    base は元の向き（銃は前腕の向き、花は 150°、本は 90°、盾は前腕に沿う）、tip は先のつまみの位置（手元の座標 u,v。単位 FIG_UNIT）。
    v の角度の約束は2Dの絵と同じ（0 = 画面の下、90 = 右）。カバンは真下に垂れるので向きを持たない */
export const FIG_PROP_ANGLES = {
  sword: { def:FIG_SWORD_ANGLE_DEFAULT, tip:[4.9, 0] },
  gun:   { tip:[1.55, .36] },
  flower:{ base:150, tip:[2.3, 0] },
  book:  { base:90,  tip:[0, 1.05] },
  shield:{ tip:[1.3, 0] },   // 盾は前腕の真ん中の外側が中心。つまみは長い方の端（長さ2.6の半分）
};
const FIG_ANGLE_PARTS = ['v', 'h', 'twist'];
/** 持ち物の向き [上下, 左右, ひねり]（層の値。省いた値は既定） */
export const figurePropAngle = (L, k) => { const a = (L.propAngles || {})[k] || {}, g = FIG_PROP_ANGLES[k] || {}; return [a.v ?? (g.def || 0), a.h || 0, a.twist || 0]; };
/** 持つ手の初め（#167 の 3）。盾は前腕。層の propHands で持ち物ごとに 'left'／'right'／'both'（両手）に変えられる */
export const FIG_PROP_HAND = { sword:'right', gun:'right', flower:'right', book:'left', bag:'left', shield:'left' };
/** 持ち物の絵を元の向きのまま描く手（2Dの人形で初めに持っていた手。置き換えると手前は左手・奥は右手）。
    もう片方の手では、前腕の線で鏡に映して描く（どちらの手でも、剣の先や本が体の内側へ向く） */
const FIG_PROP_DRAWN = { sword:'left', gun:'left', flower:'left', book:'right', bag:'right', shield:'right' };
/** 両手で持てる持ち物と、もう片方の手が握る所（持ち物の手元の座標 u,v。剣は柄・銃は手元の銃身・本はもう片方の端） */
export const FIG_TWO_HANDED = { sword:[-.5, 0], gun:[.45, .4], book:[0, .85] };
const FIG_PROP_ORDER = ['bag', 'book', 'shield', 'sword', 'gun', 'flower'];   // 同じ手の持ち物を描く順
/* 人形の色の既定。accent は持ち物の差し色・怒りの漫符・つまみ */
export const FIG_COLORS = { ink:'#1E2B4F', paper:'#FFFDF8', accent:'#E4533D' };
export const FIG_SCALE_MIN = RANGES.figScale.min, FIG_SCALE_MAX = RANGES.figScale.max;
const FIG_STAND_RATIO = .8;   // scale 100 で、身長がコマの外接矩形の高さの 80%
const FIG_XY_LIMIT = 1e5;     // 人形の x・y（コマの中心からのずれ・px）の範囲
const FIG_UNIT = .15;         // 持ち物・漫符・椅子の大きさの単位（m）。2Dの人形の頭の半径に当たり、体との比率を以前と同じにする

const isPlainObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fnorm = a => ((a + 180) % 360 + 360) % 360 - 180;
const fclamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const frad = a => a * Math.PI / 180;
const fdir = a => [Math.sin(frad(a)), Math.cos(frad(a))];   // 2Dの絵の向き（0 = 下・90 = 右）
/** 骨の回転を角度で書く（度）。z、x、y の順に、親の骨の座標の軸のまわりに回す。
    腕：z で上げ下げ（左腕は − で下げる）、x で前後（下ろした腕は − で前へ）。脚：x が − で前へ、z が + で左へ開く。
    肘：y（左は −・右は + で曲がる）。膝：x が + で曲がる。胴・首・頭：x が + で前へ倒れ、y が + で人形の左を向く */
const qEuler = ([x, y, z]) => qMul(quatAxisAngle([0, 1, 0], y), qMul(quatAxisAngle([1, 0, 0], x), quatAxisAngle([0, 0, 1], z)));
const FIG_POSE_BONES = { h:'hips', s:'spine', c:'chest', n:'neck', hd:'head', lu:'leftUpperArm', ll:'leftLowerArm', lh:'leftHand', ru:'rightUpperArm', rl:'rightLowerArm', rh:'rightHand',
  lt:'leftUpperLeg', ls:'leftLowerLeg', lf:'leftFoot', rt:'rightUpperLeg', rs:'rightLowerLeg', rf:'rightFoot' };

/** ポーズの棚（2Dの棚と同じ19個・同じ名前）。b は骨の角度（qEuler・骨は FIG_POSE_BONES の略）、root は腰の位置のずれ（m）。
    横向きのポーズは、2Dの棚と同じく画面の右を向く（腰を y で回す）。chair = 椅子の目安を描く */
export const FIG_POSES = [
  { id:'stand',  group:'daily', name:'立つ',     b:{ lu:[0,0,-75], ru:[0,0,75] } },
  { id:'walk',   group:'daily', name:'歩く',     b:{ h:[0,60,0], s:[3,0,0], lu:[25,0,-80], ll:[0,-15,0], ru:[-25,0,80], rl:[0,20,0], lt:[-25,0,0], ls:[10,0,0], rt:[20,0,0], rs:[25,0,0] } },
  { id:'run',    group:'daily', name:'走る',     b:{ h:[0,65,0], s:[15,0,0], lu:[45,0,-80], ll:[0,-90,0], ru:[-50,0,80], rl:[0,90,0], lt:[-60,0,0], ls:[70,0,0], rt:[30,0,0], rs:[80,0,0] }, root:[0,-.05,0] },
  // 座る：右足がコマの下端から出ないよう、腰を2cm高くする（足元の見え方は据え置きの床で調整）
  { id:'sit',    group:'daily', name:'座る',     b:{ h:[0,60,0], lu:[-30,0,-80], ll:[0,-50,0], ru:[-30,0,80], rl:[0,50,0], lt:[-90,0,3], ls:[90,0,0], rt:[-90,0,-3], rs:[90,0,0] }, root:[0,-.41,0], chair:true },
  { id:'point',  group:'daily', name:'指差す',   b:{ h:[0,40,0], hd:[0,10,0], lu:[0,0,-75], ru:[-5,95,0], lt:[-5,0,0], rt:[5,0,0] } },
  { id:'shock',  group:'daily', name:'驚く',     b:{ hd:[-15,0,0], lu:[0,0,60], ll:[0,-60,0], ru:[0,0,-60], rl:[0,60,0] }, marks:['surprise'] },
  { id:'look',   group:'daily', name:'振り向く', b:{ h:[0,-120,0], s:[0,25,0], c:[0,25,0], n:[0,20,0], hd:[0,35,0], lu:[0,0,-75], ru:[0,0,75], lt:[-5,0,0], rt:[5,0,0] } },
  { id:'crouch', group:'daily', name:'しゃがむ', b:{ h:[0,60,0], s:[30,0,0], lu:[-40,0,-80], ll:[0,-40,0], ru:[-40,0,80], rl:[0,40,0], lt:[-110,0,10], ls:[130,0,0], rt:[-110,0,-10], rs:[130,0,0] }, root:[0,-.5,0], marks:['gloom'] },
  { id:'jump',   group:'daily', name:'跳ぶ',     b:{ lu:[0,0,70], ru:[0,0,-70], lt:[-30,0,0], ls:[60,0,0], rt:[-20,0,0], rs:[50,0,0] }, root:[0,.2,0], marks:['sweat'] },
  { id:'supine', group:'daily', name:'あおむけ', b:{ h:[-90,90,0], lu:[0,0,-70], ru:[0,0,70] }, root:[0,-.85,0] },
  { id:'prone',  group:'daily', name:'うつぶせ', b:{ h:[90,-90,0], lu:[0,0,60], ru:[0,0,-60] }, root:[0,-.85,0] },
  { id:'ready',  group:'fight', name:'構える',   b:{ h:[0,45,0], lu:[-40,0,-80], ll:[0,-110,0], ru:[-60,0,80], rl:[0,110,0], lt:[-25,0,8], ls:[20,0,0], rt:[25,0,-8], rs:[15,0,0] }, root:[0,-.05,0] },
  { id:'throw',  group:'fight', name:'投げる',   b:{ h:[0,55,0], s:[-5,-20,0], lu:[0,-70,-20], ru:[0,0,-20], rl:[0,100,0], lt:[-40,0,0], ls:[20,0,0], rt:[30,0,0], rs:[20,0,0] } },
  { id:'slash',  group:'fight', name:'斬る',     b:{ h:[0,55,0], s:[20,0,0], lu:[-60,-30,-70], ll:[0,-50,0], ru:[-60,30,70], rl:[-90,50,0], lt:[-50,0,0], ls:[50,0,0], rt:[40,0,0], rs:[10,0,0] }, root:[0,-.1,0], props:['sword'], propAngles:{ sword:{ v:50 } } },
  { id:'punch',  group:'fight', name:'殴る',     b:{ h:[0,55,0], lu:[-60,0,-80], ll:[0,-120,0], ru:[0,90,0], lt:[-30,0,0], ls:[20,0,0], rt:[25,0,0], rs:[10,0,0] }, root:[0,-.05,0] },
  { id:'kick',   group:'fight', name:'蹴る',     b:{ h:[0,55,0], s:[-15,0,0], lu:[-20,0,-50], ru:[20,0,50], rt:[-90,0,0] } },
  { id:'block',  group:'fight', name:'防御する', b:{ h:[0,45,0], lu:[-80,0,-70], ll:[0,-100,0], ru:[-60,0,75], rl:[0,100,0], lt:[-20,0,0], ls:[15,0,0], rt:[20,0,0], rs:[15,0,0] }, props:['shield'] },
  { id:'aim',    group:'fight', name:'銃を構える',b:{ h:[0,60,0], lu:[0,-110,0], ll:[0,-25,0], ru:[0,110,0], rl:[0,25,0], lt:[-15,0,0], rt:[15,0,0] }, props:['gun'] },
  { id:'down',   group:'fight', name:'倒れる',   b:{ h:[-90,90,0], hd:[0,40,0], lu:[0,0,20], ru:[0,0,-40], lt:[-30,0,10], ls:[40,0,0], rt:[0,0,-15] }, root:[0,-.85,0], marks:['sweat'] },
];

/** 棚のポーズの Pose JSON（カメラは正面） */
function figPresetPose(p){
  const P = poseDefault();
  P.bones = Object.fromEntries(Object.entries(p.b).map(([k, e]) => [FIG_POSE_BONES[k], qStore(qEuler(e))]));
  if (p.root) P.root.position = p.root;
  return normalizePose(P).pose;
}

/** 棚のポーズから、人形の層の値を作る。base の人形・体型・向き・表示・外した部位・大きさ・位置・カメラ（縦軸の回転）・コマ撮りは保つ */
export function figureFromPose(id, base = {}){
  const p = FIG_POSES.find(x => x.id === id) || FIG_POSES[0], pose = figPresetPose(p);
  if (base.pose && base.pose.camera) pose.camera = structuredClone(base.pose.camera);
  return {
    ...(base.id !== undefined ? { id:base.id } : {}), kind:'figure', preset:p.id, pose, model:base.model || 'watari', build:base.build || 0,
    facing:base.facing || 'right', mode:base.mode || 'line', face:base.face !== false, hair:base.hair !== false, jointLines:base.jointLines !== false,
    marks:[...(p.marks || [])], props:[...(p.props || [])], missing:[...(base.missing || [])], chair:p.chair ? (base.chair === 'solid' ? 'solid' : true) : false,
    propAngles:structuredClone(p.propAngles || {}),
    scale:base.scale ?? 100, x:base.x || 0, y:base.y || 0, opacity:base.opacity ?? 100, visible:base.visible !== false, clip:base.clip !== false,
    ...(base.motion ? { motion:structuredClone(base.motion) } : {}),   // 棚のポーズを選び直しても、コマ撮りの記録は残す
    ...(base.floor ? { floor:base.floor } : {}), ...(base.pair ? { pair:base.pair } : {}), ...(base.sway ? { sway:structuredClone(base.sway) } : {}),
  };
}

const FIG_KEYS = ['preset','pose','model','build','facing','mode','face','hair','jointLines','marks','props','propHands','propAngles','missing','chair','floor','scale','x','y','opacity','visible','clip','motion','pair','sway'];
/** 2Dの人形の項目（作業ファイルの版5まで）。命令で送られたら、3Dの書き方を添えて断る */
const FIG_2D_KEYS = {
  body:"model:'watari'|'dora'（人形。服を着た追加の人形は 'maid'|'sailor'|'nurse'|'hoodie'|'suit'|'tracksuit'）と build:0〜1（体型）", joints:'pose:{bones:{骨の名前:[x,y,z,w]}}（Pose JSON。骨は VRM 1.0 の17本）',
  turn:'pose.camera.yaw（カメラの向き・度）か pose.bones.hips（体の向き）', bodyYaw:'pose.camera.yaw（カメラの向き・度）',
  faceYaw:'pose.bones.head（頭の回転）', facePitch:'pose.bones.head（頭の回転）', roll:'pose.bones.hips（体全体の回転）と pose.root.position（腰の位置）',
  ...Object.fromEntries(Object.keys(FIG_PROP_ANGLES).map(k => [k + 'Angle', `propAngles:{${k}:{v:上下の角度, h:左右の角度}}（持ち物の向き。前の ${k}Angle の値は v）`])),
};
const FIG_2D_EXAMPLE = "例: {preset:'walk'}・{pose:{camera:{yaw:90}}}（横から見る）・{pose:{bones:{head:[0,0.259,0,0.966]}}}（頭を左へ30度。渡した骨だけ変わる）・{ik:{rightHand:[0.4,1.2,0.3]}}（右手を位置で指定）・{hair:false}（髪を持つ人形の髪を消す）・{jointLines:false}（関節の区切り線を消す）。全身を立ちポーズに戻すときは {preset:'stand'}（カメラは保つ）";
/** 人形の層の値を検証して、完全な形にする。base があれば渡した項目だけ上書きする。
    返り値 {ok:true, layer, warnings} か {ok:false, code, message, hint}。warnings は Pose JSON を直した点（normalizePose）。
    2Dの人形の書き方（joints・bodyYaw・body など）は code FIGURE_2D で断り、hint に3Dの書き方を返す */
export function normalizeFigure(raw, base){
  const bad = (message, hint, code = 'BAD_FIGURE') => ({ ok:false, code, message, hint:hint || 'describe の figure の args を確認してください' });
  const old = (what, instead) => bad(`${what} は2Dの人形の書き方です。人形は3Dになりました`, `${instead}。${FIG_2D_EXAMPLE}`, 'FIGURE_2D');
  if (!isPlainObj(raw)) return bad('人形の指定はオブジェクトです');
  const num = v => typeof v === 'number' && Number.isFinite(v);
  for (const k of Object.keys(raw)){
    if (FIG_2D_KEYS[k]) return old(k, '代わりに ' + FIG_2D_KEYS[k]);
    if (!['id','kind', ...FIG_KEYS].includes(k)) return bad(`不明な項目: ${k}`, `使えるのは ${FIG_KEYS.join(', ')}`);
  }
  if (raw.kind !== undefined && raw.kind !== 'figure') return bad('kind は figure です');
  const presets = FIG_POSES.map(p => p.id);
  if (raw.preset !== undefined && !(raw.preset === 'custom' || presets.includes(raw.preset))) return bad(`不明なポーズ: ${raw.preset}`, `使えるのは ${presets.join(', ')}, custom`);
  if (raw.pose !== undefined && !isPlainObj(raw.pose)){
    if (typeof raw.pose === 'string') return old(`pose:'${raw.pose}'`, `pose は Pose JSON（オブジェクト）です。棚のポーズは preset で渡します（使えるのは ${presets.join(', ')}）`);
    return bad('pose は Pose JSON（オブジェクト）です', FIG_2D_EXAMPLE);
  }
  // 棚のポーズを指定したら、骨・漫符・持ち物・持つ手・持ち物の向き・椅子はそのポーズの値から始める（人形・体型・向き・表示・大きさ・位置・カメラは保つ）
  let L = base ? structuredClone(base) : figureFromPose('stand');
  if (raw.preset !== undefined && raw.preset !== 'custom') L = figureFromPose(raw.preset, L);
  let warnings = [];
  if (raw.pose !== undefined){
    // 渡したものだけ変える：骨は渡した骨だけ（null で回転なしに戻す）、カメラは渡した値だけ（preset を渡すとその角度）、root・meta は入れ替え
    // Karada Pose の形なら、全身のポーズに直してから当てる
    const file = raw.pose.format === KARADA_POSE_FORMAT ? readPoseFile(raw.pose) : null;
    if (file && !file.ok) return bad(file.message, file.hint, file.code);
    const p = file ? file.pose : raw.pose, c0 = L.pose.camera, bones = { ...L.pose.bones };
    if (isPlainObj(p.bones)) for (const [b, q] of Object.entries(p.bones)) if (q === null) delete bones[b]; else bones[b] = q;
    const camera = !isPlainObj(p.camera) ? p.camera : p.camera.preset !== undefined ? { fov:c0.fov, ...p.camera } : { yaw:c0.yaw, pitch:c0.pitch, fov:c0.fov, ...p.camera };
    const r = normalizePose({ ...L.pose, ...p, ...(isPlainObj(p.bones) ? { bones } : {}), ...(p.camera !== undefined ? { camera } : {}) });
    L.pose = r.pose; warnings = r.warnings.map(w => ({ ...w, path:'pose' + (w.path ? '.' + w.path : '') }));
    if (p.bones !== undefined || p.root !== undefined) L.preset = raw.preset !== undefined ? raw.preset : 'custom';   // カメラだけなら棚のポーズのまま
  } else if (raw.preset === 'custom') L.preset = 'custom';
  if (raw.model !== undefined){ if (!FIG3D_MODELS.includes(raw.model)) return bad(`不明な人形: ${raw.model}`, `${FIG3D_MODELS.join(' / ')} のどれかです`); L.model = raw.model; }
  if (raw.facing !== undefined){ if (!['right','left'].includes(raw.facing)) return bad(`不明な向き: ${raw.facing}`, 'right / left のどちらかです'); L.facing = raw.facing; }
  if (raw.mode !== undefined){ if (!FIG_MODES.some(m => m[0] === raw.mode)) return bad(`不明な表示: ${raw.mode}`, `${FIG_MODES.map(m => m[0]).join(' / ')} のどれかです`); L.mode = raw.mode; }
  const range = (k, lo, hi) => { if (raw[k] === undefined) return null; if (!num(raw[k])) return `${k} は有限の数値です`; L[k] = fclamp(raw[k], lo, hi); return null; };
  const R = (k, key) => [k, RANGES[key].min, RANGES[key].max];
  for (const [k, lo, hi] of [R('build','figBuild'), R('scale','figScale'), R('opacity','opacity'), ['x',-FIG_XY_LIMIT,FIG_XY_LIMIT], ['y',-FIG_XY_LIMIT,FIG_XY_LIMIT]]){
    const e = range(k, lo, hi); if (e) return bad(e);
  }
  if (raw.chair !== undefined){ if (typeof raw.chair !== 'boolean' && raw.chair !== 'solid') return bad('chair は true（点線の目安）・\'solid\'（椅子の形）・false のどれかです'); L.chair = raw.chair; }
  for (const k of ['visible','clip','face','hair','jointLines']){ if (raw[k] === undefined) continue; if (typeof raw[k] !== 'boolean') return bad(`${k} は真偽値です`); L[k] = raw[k]; }
  if (L.hair === undefined) L.hair = true;   // 古い作品・層は表示
  // 床のグリッドと地平線：on（書き出しにも出す）・screen（画面だけ）。off は項目ごと消す（出さない層は保存の中身を変えない）
  if (raw.floor !== undefined){ if (!['off','on','screen'].includes(raw.floor)) return bad(`不明な床: ${raw.floor}`, 'off / on / screen（画面だけ・書き出さない）のどれかです'); if (raw.floor === 'off') delete L.floor; else L.floor = raw.floor; }
  if (L.jointLines === undefined) L.jointLines = true;
  // 組（同じコマの2体が同じ文字を持つ）。null で外す
  if (raw.pair !== undefined){ if (raw.pair === null) delete L.pair; else if (typeof raw.pair !== 'string' || !/^[\w-]{1,40}$/.test(raw.pair)) return bad('pair は組の印（英数字40字まで）か null です', '2体を組にするときは figure の pairWith を使ってください'); else L.pair = raw.pair; }
  // なびき：{items:['tail','cape',…], dir, rise, power, shape, fit}。渡した値だけ変わり、items が空か null で項目ごと消す（使わない層は保存の中身を変えない）
  if (raw.sway !== undefined){
    const v = raw.sway, ids = FIG_SWAY.map(x => x[0]), hint = `{items:['${ids.join("','")}'], dir:風の向き, rise:吹き上げ, power:強さ, shape:波の形の番号}。null で消す`;
    if (v !== null && !isPlainObj(v)) return bad('sway はオブジェクトか null です', hint);
    const next = { items:[], dir:RANGES.swayDir.def, rise:RANGES.swayRise.def, power:RANGES.swayPower.def, shape:RANGES.swayShape.def, ...(L.sway || {}) };
    for (const [k, x] of Object.entries(v || {})){
      if (k === 'items'){
        if (!Array.isArray(x) || x.some(i => !ids.includes(i))) return bad(`sway.items は ${ids.join(' / ')} の配列です`, hint);
        next.items = ids.filter(i => x.includes(i));
        const same = next.items.filter(i => FIG_WEAR[i]?.only === 'skirt'); if (same.length > 1) return bad(`スカートは1つだけ付けられます（${same.join('・')}）`, 'miniskirt / skirt / longskirt のどれか1つにしてください');
        continue;
      }
      if (k === 'fit') continue;
      const g = { dir:'swayDir', rise:'swayRise', power:'swayPower', shape:'swayShape' }[k];
      if (!g) return bad(`sway の不明な項目: ${k}`, hint);
      if (!num(x)) return bad(`sway.${k} は有限の数値です`, hint);
      next[k] = Math.round(fclamp(x, RANGES[g].min, RANGES[g].max));
    }
    // 布の物の調整：fit:{物:{len, flare, cloth}}。渡した値だけ変わり、標準と同じ値・外した物の値は残さない
    const fit = structuredClone(next.fit || {}), wear = Object.keys(FIG_WEAR), kinds = FIG_CLOTHS.map(x => x[0]), how = `fit:{${wear.join('|')}:{len:長さ％, flare:広がり％, cloth:'${kinds.join("'|'")}'}}。null で標準に戻す`;
    if (v && v.fit !== undefined && v.fit !== null && !isPlainObj(v.fit)) return bad('sway.fit はオブジェクトか null です', how);
    if (v && v.fit === null) for (const k of wear) delete fit[k];
    for (const [k, x] of Object.entries((v && v.fit) || {})){
      if (!wear.includes(k)) return bad(`sway.fit の不明な物: ${k}`, how);
      if (x === null){ delete fit[k]; continue; }
      if (!isPlainObj(x)) return bad(`sway.fit.${k} はオブジェクトか null です`, how);
      fit[k] ||= {};
      for (const [f, y] of Object.entries(x)){
        if (f === 'cloth'){ if (!kinds.includes(y)) return bad(`不明な布: ${y}`, kinds.join(' / ') + ' のどれかです'); fit[k].cloth = y; continue; }
        const g = { len:'swayLen', flare:'swayFlare' }[f];
        if (!g) return bad(`sway.fit.${k} の不明な項目: ${f}`, how);
        if (!num(y)) return bad(`sway.fit.${k}.${f} は有限の数値です`, how);
        fit[k][f] = Math.round(fclamp(y, RANGES[g].min, RANGES[g].max));
      }
    }
    next.fit = fit; figureSwayClean(next);
    if (v) L.sway = next; else delete L.sway;
  }
  if (L.sway && !L.sway.items.length && !FIG3D_PACK[L.model]?.skirt) delete L.sway;   // 付けた物が無いなら風も要らない（初めからスカートを着ている人形は、風だけを持てる）
  for (const [k, list] of [['marks',FIG_MARKS],['props',FIG_PROPS],['missing',FIG_PARTS]]){
    if (raw[k] === undefined) continue;
    const ids = list.map(x => x[0]);
    if (k === 'missing' && Array.isArray(raw[k]) && raw[k].some(v => /^(arm|fore|leg)(Far|Near)$/.test(v))) return old(`missing の ${raw[k].find(v => /(Far|Near)$/.test(v))}`, `外す部位は左右で書きます（${ids.join(' / ')}）`);
    if (!Array.isArray(raw[k]) || raw[k].some(v => !ids.includes(v))) return bad(`${k} は ${ids.join(' / ')} の配列です`);
    L[k] = ids.filter(id => raw[k].includes(id));   // 重複を除き、一覧の順にそろえる
  }
  // 持つ手：{持ち物: 'left'|'right'|'both'}。渡した持ち物だけ変わり、null で初めの手に戻す（全部なら propHands:null）。
  // 初めの手と同じなら持たない。両手（both）は剣・銃・本だけ
  if (raw.propHands !== undefined){
    const v = raw.propHands;
    if (v === null) delete L.propHands;
    else {
      const hint = `例: {sword:'both', book:'right'}。持ち物は ${Object.keys(FIG_PROP_HAND).join(' / ')}、手は right（右手）/ left（左手）/ both（両手。${Object.keys(FIG_TWO_HANDED).join(' / ')} だけ）`;
      if (!isPlainObj(v)) return bad('propHands は {持ち物: 手} のオブジェクトです', hint);
      const next = { ...(L.propHands || {}) };
      for (const [k, h] of Object.entries(v)){
        if (!Object.hasOwn(FIG_PROP_HAND, k)) return bad(`propHands の不明な持ち物: ${k}`, hint);
        if (h === 'near' || h === 'far') return old(`propHands.${k}:'${h}'`, `持つ手は右手・左手で書きます。${hint}`);
        if (h === null){ delete next[k]; continue; }
        if (!['left', 'right', 'both'].includes(h)) return bad(`propHands.${k} の不明な手: ${h}`, hint);
        if (h === 'both' && !FIG_TWO_HANDED[k]) return bad(`${k} は両手で持てません`, hint);
        if (h === FIG_PROP_HAND[k]) delete next[k]; else next[k] = h;
      }
      const keys = Object.keys(FIG_PROP_HAND).filter(k => next[k]);   // 持ち物の一覧の順にそろえる
      if (keys.length) L.propHands = Object.fromEntries(keys.map(k => [k, next[k]])); else delete L.propHands;
    }
  }
  // 持ち物の向き：{持ち物: {v, h, twist}}（度）。渡した持ち物の、渡した値だけ変わる。null でその持ち物を既定に戻す（全部なら propAngles:null）
  if (raw.propAngles !== undefined){
    const v = raw.propAngles, hint = `{${Object.keys(FIG_PROP_ANGLES).join('|')}: {v:上下, h:左右, twist:ひねり}}（度。${RANGES.figRoll.min}〜${RANGES.figRoll.max}）`;
    if (v !== null && !isPlainObj(v)) return bad('propAngles は {持ち物: {v, h, twist}} のオブジェクトです', hint);
    const next = v === null ? {} : { ...(L.propAngles || {}) };
    for (const [k, a] of Object.entries(v || {})){
      if (!FIG_PROP_ANGLES[k]) return bad(`propAngles の不明な持ち物: ${k}`, hint);
      if (a === null){ delete next[k]; continue; }
      if (!isPlainObj(a) || Object.entries(a).some(([f, x]) => !FIG_ANGLE_PARTS.includes(f) || !num(x))) return bad(`propAngles.${k} は {v, h, twist} の数値です`, hint);
      const o = { ...(next[k] || {}) };
      for (const f of FIG_ANGLE_PARTS) if (a[f] !== undefined) o[f] = fclamp(a[f], RANGES.figRoll.min, RANGES.figRoll.max);
      next[k] = o;
    }
    L.propAngles = next;
  }
  if (!isPlainObj(L.propAngles)) L.propAngles = {};
  if (raw.id !== undefined){ if (typeof raw.id !== 'string' || !raw.id) return bad('層のIDは空でない文字列です'); L.id = raw.id; }
  L.kind = 'figure';
  if (raw.motion !== undefined){
    const { motion:_, ...still } = L;
    const m = normalizeFigureMotion(raw.motion, still);
    if (!m.ok) return m;
    if (m.motion) L.motion = m.motion; else delete L.motion;
  }
  return { ok:true, layer:L, warnings };
}

/** 2Dの人形（版5まで）の棚のポーズの足の裏（いちばん下に描いた点。外側の線まで）が、腰からどれだけ下にあったか（[男性, 女性]）。
    単位は 0.8×コマの高さ（大きさ100%の2Dの人形の身長）。置き換える前の描き方で測った値で、2Dの計算は持たない */
const FIG_2D_SOLE = { stand:[.5417,.5375], walk:[.5047,.4979], run:[.4333,.426], sit:[.3068,.3], point:[.5521,.5479], shock:[.5385,.5344], look:[.5313,.524], crouch:[.2125,.2057], jump:[.3906,.3703], supine:[.0016,.0078], prone:[.188,.1635], ready:[.5068,.5], throw:[.4646,.4573], slash:[.449,.4417], punch:[.4974,.4906], kick:[.5313,.524], block:[.5115,.5047], aim:[.513,.5057], down:[.0859,.0932] };
/** 2Dの人形の足の裏の高さ（上の表。手で動かしたポーズは、その場で立ち上がったとして立つの値） */
const fig2dPreset = old => isPlainObj(old) && typeof old.pose === 'string' && Object.hasOwn(FIG_2D_SOLE, old.pose) ? old.pose : null;
export const figure2dSole = old => FIG_2D_SOLE[fig2dPreset(old) || 'stand'][isPlainObj(old) && old.body === 'female' ? 1 : 0];
/** 置き換えた人形の足の裏（いちばん下に描く点。線画の外側の線まで）を、2Dの人形の足の裏の高さ sole（figure2dSole）にそろえる y。
    2Dの人形の腰はコマの中心から (x, y) にあった（置き換えても x, y は同じ） */
export function figureOnSole(L, box, sole){
  const b = figureBounds(L, box), V = figurePlacement(L, box);
  const y = L.y + (box.y + box.h / 2 + L.y + sole * FIG_STAND_RATIO * box.h * L.scale / 100) - (b.y + b.h + 1.3 * V.lw);
  // 古い作品の極端な値で Infinity にしない（保存すると null になり、開き直せなくなる）。
  // 人形の x・y と同じ範囲にそろえ、計算できないときは元の y を範囲内に戻す
  if (!Number.isFinite(y)) return Number.isFinite(L.y) ? fclamp(L.y, -FIG_XY_LIMIT, FIG_XY_LIMIT) : 0;
  return fclamp(Math.round(y), -FIG_XY_LIMIT, FIG_XY_LIMIT);
}
/** 作業ファイルの版5までの2Dの人形を、3Dの人形にする（investigation.md §7.2）。
    引き継ぐ：位置・大きさ・透明度・表示・はみ出し・左右・体型（男性→Watari・女性→Dora）・外した部位・持ち物・持つ手・持ち物の向き・漫符・椅子。
    ポーズは、棚のポーズのまま（pose が棚の id）なら同じ id の3Dのポーズにし、手で動かしたポーズ（custom）は立ちポーズにする（id を照らし合わせるだけ）。
    体と顔の向き・縦軸の回転・体全体の回転とコマ撮りは引き継がない。
    2Dの「手前」は左、「奥」は右にする（右向きの2Dの人形を正面から見た3Dの人形に置き換えると、同じ側に来る）。読めない値は既定にする。
    足の裏の高さは、コマの大きさが分かってから figureOnSole でそろえる */
export function figureFrom2d(old){
  const o = isPlainObj(old) ? old : {}, num = v => typeof v === 'number' && Number.isFinite(v);
  const side = s => s.replace(/(arm|fore|leg)(Far|Near)/, (_, p, n) => (n === 'Near' ? 'left' : 'right') + p[0].toUpperCase() + p.slice(1));
  const list = (v, rows, f = x => x) => Array.isArray(v) ? rows.map(r => r[0]).filter(id => v.map(f).includes(id)) : [];
  const L = figureFromPose(fig2dPreset(o) || 'stand', { model:o.body === 'female' ? 'dora' : 'watari', facing:o.facing === 'left' ? 'left' : 'right',
    scale:num(o.scale) ? fclamp(o.scale, FIG_SCALE_MIN, FIG_SCALE_MAX) : 100,
    x:num(o.x) ? fclamp(o.x, -FIG_XY_LIMIT, FIG_XY_LIMIT) : 0, y:num(o.y) ? fclamp(o.y, -FIG_XY_LIMIT, FIG_XY_LIMIT) : 0,
    opacity:num(o.opacity) ? fclamp(o.opacity, 0, 100) : 100, visible:o.visible !== false, clip:o.clip !== false,
    missing:list(o.missing, FIG_PARTS, v => typeof v === 'string' ? side(v) : v), ...(typeof o.id === 'string' && o.id ? { id:o.id } : {}) });
  L.marks = list(o.marks, FIG_MARKS); L.props = list(o.props, FIG_PROPS); L.chair = o.chair === true;
  // 2Dの斬るの剣の初めの値（-34）は、3Dの斬るの初めの値のままにする（どちらも同じ見た目の向き）
  for (const k of Object.keys(FIG_PROP_ANGLES)){   // 角度1つだった頃の値（swordAngle など）は、上下の角度として読む
    const x = o[k + 'Angle'];
    if (num(x) && !(o.pose === 'slash' && k === 'sword' && x === -34)) L.propAngles[k] = { ...L.propAngles[k], v:fclamp(x, RANGES.figRoll.min, RANGES.figRoll.max) };
  }
  const hands = {};
  if (isPlainObj(o.propHands)) for (const [k, h] of Object.entries(o.propHands)){
    const v = h === 'near' ? 'left' : h === 'far' ? 'right' : h === 'both' && FIG_TWO_HANDED[k] ? 'both' : null;
    if (v && Object.hasOwn(FIG_PROP_HAND, k)) hands[k] = v;
  }
  // 2Dの初めの手（剣・銃・花は手前・本・カバン・盾は奥）も、置き換えた側に持つ
  for (const [k, v] of Object.entries(FIG_PROP_DRAWN)) if (!hands[k] && L.props.includes(k)) hands[k] = v;
  // 最後に、組み立てた全体をもう一度 normalizeFigure に通す。古い作品の極端な値（位置・大きさ・向きなど）にも、
  // 新しく置く人形と同じ範囲の制限をかけるため（base として渡すと raw の範囲検査を通らない）
  const r = normalizeFigure({ ...L, propHands:hands });
  return r.ok ? r.layer : L;
}

/* ---- コマ撮り（#76 第3段階） ----
   人形の姿勢を「1枚」ずつ記録して、つないで動かす。記録は人形の層の motion に持つ：
   { keys:[姿勢…], smooth:true, step:500 }。姿勢は下の項目だけ（Pose JSON・位置・大きさ・向き・漫符など）。
   2枚以上あると動く。1枚の長さは step ミリ秒で、最後の1枚から最初の1枚へ戻って繰り返す。
   smooth は記録の間を補う（ゆっくり動き出して、ゆっくり止まる。骨は球面の補間＝poseLerp）。false なら1枚ずつ切り替える */
export const FIG_MOTION_MAX = 20;
const FIG_MOTION_FIELDS = ['preset','pose','model','build','facing','mode','face','marks','props','propHands','propAngles','missing','chair','scale','x','y','opacity'];
/** 人形の今の姿勢を、コマ撮りの1枚にする */
export function figureMotionKey(L){
  const k = {};
  for (const f of FIG_MOTION_FIELDS) if (L[f] !== undefined) k[f] = structuredClone(L[f]);
  return k;
}
/** コマ撮りの記録を検証して整える。null は「記録を消す」。各1枚は渡した項目だけ base（今の人形）から変わる */
export function normalizeFigureMotion(raw, base){
  const bad = (message, hint, code = 'BAD_FIGURE_MOTION') => ({ ok:false, code, message, hint:hint || `{keys:[人形の値…], smooth:true, step:${RANGES.figMotionStep.def}} の形です。null で消します` });
  if (raw === null) return { ok:true, motion:null };
  if (!isPlainObj(raw)) return bad('motion はオブジェクトか null です');
  for (const k of Object.keys(raw)) if (!['keys','smooth','step'].includes(k)) return bad(`motion の不明な項目: ${k}`);
  if (!Array.isArray(raw.keys)) return bad('motion.keys は配列です');
  if (raw.keys.length > FIG_MOTION_MAX) return bad(`記録は${FIG_MOTION_MAX}枚までです（${raw.keys.length}枚）`, '減らしてください');
  if (raw.smooth !== undefined && typeof raw.smooth !== 'boolean') return bad('motion.smooth は真偽値です');
  const S = RANGES.figMotionStep;
  if (raw.step !== undefined && !(typeof raw.step === 'number' && Number.isFinite(raw.step))) return bad(`motion.step は数値（ミリ秒・${S.min}〜${S.max}）です`);
  const keys = [];
  for (let i = 0; i < raw.keys.length; i++){
    const k = raw.keys[i];
    if (!isPlainObj(k)) return bad(`motion.keys[${i}] はオブジェクトです`);
    const extra = Object.keys(k).filter(f => !FIG_MOTION_FIELDS.includes(f) && !FIG_2D_KEYS[f]);
    if (extra.length) return bad(`motion.keys[${i}] に使えない項目: ${extra.join(', ')}`, `使えるのは ${FIG_MOTION_FIELDS.join(', ')}`);
    const r = normalizeFigure(k, base);
    if (!r.ok) return bad(`motion.keys[${i}]: ${r.message}`, r.hint, r.code === 'FIGURE_2D' ? r.code : undefined);
    keys.push(figureMotionKey(r.layer));
  }
  if (!keys.length) return { ok:true, motion:null };
  return { ok:true, motion:{ keys, smooth:raw.smooth !== false, step:Math.round(fclamp(raw.step === undefined ? S.def : raw.step, S.min, S.max)) } };
}
/** 1周の長さ（ミリ秒）。2枚未満なら動かないので 0 */
export function figureMotionTotal(L){
  const m = L && L.motion;
  return (m && Array.isArray(m.keys) && m.keys.length >= 2) ? m.keys.length * m.step : 0;
}
/** ms の時点の姿勢（人形の層の形で返す）。動かない人形はそのまま返す。描くだけに使い、層は書き換えない。
    カメラの向き（縦軸の回転）は近い向きへ回る。一周させるなら3枚以上に分けて記録する（例 0°・120°・240°） */
export function figureAt(L, ms){
  const total = figureMotionTotal(L);
  if (!total) return L;
  const { keys, smooth, step } = L.motion;
  const u = (((ms % total) + total) % total) / step;
  const i = Math.floor(u), f = u - i;
  const A = keys[i], B = keys[(i + 1) % keys.length];
  const t = smooth ? (1 - Math.cos(Math.PI * f)) / 2 : 0;
  const out = { ...L, ...structuredClone(A) };
  if (L.sway) out.sway = { ...L.sway, at:Math.round(48 * (((ms % total) + total) % total) / total) / 48 };   // 1周でちょうど波が戻る（48 に区切って、計算した形を使い回す）
  if (t > 0){
    for (const k of ['scale','x','y','opacity','build']) if (typeof A[k] === 'number' && typeof B[k] === 'number') out[k] = A[k] + (B[k] - A[k]) * t;
    out.propAngles = Object.fromEntries(Object.keys(FIG_PROP_ANGLES).map(k => { const a = figurePropAngle(A, k), b = figurePropAngle(B, k); return [k, Object.fromEntries(FIG_ANGLE_PARTS.map((f, i) => [f, a[i] + fnorm(b[i] - a[i]) * t]))]; }));
    if (A.pose && B.pose) out.pose = poseLerp(A.pose, B.pose, t);
    // 人形・向き・表示・漫符・持ち物などの切り替わりは、真ん中で次の1枚にする
    if (t >= .5) for (const k of ['preset','model','facing','mode','face','marks','props','propHands','missing','chair']) if (B[k] !== undefined) out[k] = structuredClone(B[k]);
  }
  return out;
}

/* ---- 置き場所と描く姿勢 ---- */
/** 外した部位の骨（描かない骨） */
export const figureHidden = L => (L.missing || []).flatMap(p => {
  if (p === 'head') return ['head'];
  const [, s, t] = /^(left|right)(\w+)$/.exec(p);
  return { Arm:['UpperArm', 'LowerArm', 'Hand'], Fore:['LowerArm', 'Hand'], Leg:['UpperLeg', 'LowerLeg', 'Foot'] }[t].map(b => s + b);
});
const figPropAngle = (L, k, a = figurePropAngle(L, k)) => [(FIG_PROP_ANGLES[k].base || 0) + a[0], a[1], a[2]];   // 元の向きを足した [上下, 左右, ひねり]
/** 持ち物を持つ手（'left'／'right'。両手のときは初めの手） */
const figHandOf = (L, k) => { const h = (L.propHands || {})[k]; return h === 'left' || h === 'right' ? h : FIG_PROP_HAND[k]; };
/** 持ち物の向き（3Dの持ち物は骨に固定、銃だけは2Dの絵でカメラを向く）。ang は [上下, 左右, ひねり]（度）。
    u 軸 D は、前腕の向きを前腕の z 軸（T ポーズで前）のまわりに「上下」だけ回し、z 軸の側へ「左右」だけ倒した向き（本は v 軸を倒す）。
    3Dの持ち物の v 軸は骨の面の中で D に直交する向き（盾は表 +W が胸から外側を向く側）を、軸のまわりに「ひねり」だけ回す */
function figPropAxes(J, k, s, ang, fwd){
  const m = s === FIG_PROP_DRAWN[k] ? 1 : -1, f = v3unit(v3sub(J.joints[s + 'Hand'], J.joints[s + 'LowerArm'])) || [0, -1, 0];
  const z0 = qRot(J.rot[s + 'LowerArm'], [0, 0, m]), z = k === 'gun' ? z0 : v3unit(v3sub(z0, f.map(x => x * v3dot(z0, f)))) || z0;
  const h = ang[1] * Math.PI / 180, D0 = qRot(quatAxisAngle(z, ang[0]), f), V0 = v3unit(v3cross(D0, z)) || v3cross(D0, f);
  let D, V;
  if (k === 'gun'){
    D = D0.map((x, i) => x * Math.cos(h) + z[i] * Math.sin(h));
    const b = v3unit(v3cross(D, fwd)); V = b ? b.map(x => -x * m) : V0;
  } else if (k === 'book'){
    D = D0; V = V0.map((x, i) => x * Math.cos(h) + z[i] * Math.sin(h));
  } else {
    D = D0.map((x, i) => x * Math.cos(h) + z[i] * Math.sin(h)); V = V0;
    if (k === 'shield' && v3dot(v3cross(D, V), v3add(qRot(J.rot.chest, [0, 0, 1]), v3sub(J.joints[s + 'LowerArm'], J.joints.chest))) < 0)
      V = V.map(x => -x);
  }
  if (ang[2]){ if (k === 'book') D = qRot(quatAxisAngle(V, ang[2]), D); else V = qRot(quatAxisAngle(D, ang[2]), V); }
  return { D, V, W:v3cross(D, V), f, z };
}
/** 持ち物の点を、手元の座標 (u, v)（単位 FIG_UNIT）から3Dの点にする。at は中心（握る所。盾は前腕の真ん中） */
const figPropAt = (at, A, u, v) => [0, 1, 2].map(i => at[i] + (A.D[i] * u + A.V[i] * v) * FIG_UNIT);
/** 持つ手の握る所（手のひらの真ん中）と、前腕の真ん中（3D） */
const figGrip = (J, s) => { const w = J.joints[s + 'Hand']; return { g:v3add(w, v3sub(J.tips[s + 'HandTip'], w).map(v => v * .35)), mid:v3add(w, v3sub(J.joints[s + 'LowerArm'], w).map(v => v / 2)) }; };
/** 持ち物の3D基準点（盾は前腕の真ん中から外側へ半径分、ほかは手のひらの真ん中。描画と操作点で共有） */
const figPropOrigin = (H, k, A) => k === 'shield' ? v3add(H.mid, A.W.map(x => x * .042)) : H.g;
/** 1m を k px にして、腰（基準の姿勢の hips）を (ax, ay) に置く。注視点（写した原点）は (ox, oy)。flip は左向き、fwd はカメラの奥の向き。
    lw は線画の細い線の太さ（px。外側の輪郭は 2.6 倍で、形の外へ 1.3 倍はみ出す） */
export function figurePlacement(L, box, pose = L.pose){
  // 組の2体は、人形が違っても同じ縮尺・同じ原点で置く（1つの場面として奥行きを比べるため）
  const mesh = fig3dFigure(L.pair ? FIG3D_BODIES[0] : L.model), H = (mesh.skeleton.tips.headTop && mesh.skeleton.tips.headTop[1]) || 1.72;
  const k = (L.scale / 100) * FIG_STAND_RATIO * box.h / H, a = poseProjector(pose.camera)(mesh.skeleton.rest.hips);
  const ax = box.x + box.w / 2 + L.x, ay = box.y + box.h / 2 + L.y;
  return { k, ax, ay, ox:ax - a.x * k, oy:ay - a.y * k, flip:L.facing === 'left', fwd:poseCamera(pose.camera).fwd, lw:Math.max(.6, k * .008) };
}
/** 描く姿勢：両手持ち（propHands の both）なら、もう片方の腕を持ち物の握る所へ伸ばす（2本の骨の逆算。肘は今の肘の側へ曲げる）。
    届かなければ握る所へ向けて伸ばす。層の姿勢は書き換えない */
export function figurePose(L){
  const k = Object.keys(FIG_TWO_HANDED).find(p => (L.props || []).includes(p) && (L.propHands || {})[p] === 'both');
  const pose = L.pose, m = k && FIG_PROP_HAND[k], o = m === 'left' ? 'right' : 'left';
  if (!k || figureHidden(L).some(b => /LowerArm$/.test(b))) return pose;
  const sk = fig3dFigure(L.model).skeleton, J = poseJoints(pose, sk), T = figPropAt(figGrip(J, m).g, figPropAxes(J, k, m, figPropAngle(L, k), poseCamera(pose.camera).fwd), ...FIG_TWO_HANDED[k]);
  const R = sk.rest, S = J.joints[o + 'UpperArm'], E0 = J.joints[o + 'LowerArm'];
  const la = Math.hypot(...v3sub(R[o + 'LowerArm'], R[o + 'UpperArm'])), lb = Math.hypot(...v3sub(R[o + 'Hand'], R[o + 'LowerArm'])) + .35 * Math.hypot(...v3sub(sk.tips[o + 'HandTip'], R[o + 'Hand']));
  const dir = v3unit(v3sub(T, S));
  if (!dir) return pose;
  const dd = fclamp(Math.hypot(...v3sub(T, S)), Math.abs(la - lb) + 1e-4, la + lb - 1e-4), ca = (la * la + dd * dd - lb * lb) / (2 * la * dd);
  const off = v3sub(E0, S), side = v3unit(v3sub(off, dir.map(x => x * v3dot(off, dir)))) || v3unit(v3cross(dir, [0, 1, 0])) || [0, 0, -1];
  const E = v3add(S, v3add(dir.map(x => x * la * ca), side.map(x => x * la * Math.sqrt(Math.max(0, 1 - ca * ca))))), W = v3add(S, dir.map(x => x * dd));
  // 骨の向きだけを変える（今の向きから最短の回転。骨の軸のまわりのねじりは保つ）
  const ax = R[o + 'LowerArm'][0] > 0 ? [1, 0, 0] : [-1, 0, 0];
  const RU = qMul(qFromTo(qRot(J.rot[o + 'UpperArm'], ax), v3unit(v3sub(E, S))), J.rot[o + 'UpperArm']);
  const RL0 = qMul(RU, pose.bones[o + 'LowerArm'] || Q_ID), RL = qMul(qFromTo(qRot(RL0, ax), v3unit(v3sub(W, E)) || qRot(RL0, ax)), RL0);
  return { ...pose, bones:{ ...pose.bones, [o + 'UpperArm']:qUnit(qMul(qConj(J.rot.chest), RU)), [o + 'LowerArm']:qUnit(qMul(qConj(RU), RL)) } };
}

/* ---- なびき（ポニーテール・マント・布の服と小物） ----
   風と重力でなびく物を、ポーズごとに「その一瞬の形」まで計算し、3D の小物と同じ部品にする（体との前後・線・陰影は小物の描き方がそのまま効く）。
   1. 位置ベースの方法で、垂れ方と流れる向きを決める（点どうしの距離を保つ・体の丸い当たりから押し出す）。同じ値なら、いつも同じ形になる
   2. 物理だけだと板のように真っすぐになるので、先へ行くほど大きい S 字の波を足す（漫画の絵としての形。shape で波の位置が変わる） */
export const FIG_SWAY = [['tail', 'ポニーテール'], ['cape', 'マント'], ['miniskirt', 'ミニスカート'], ['skirt', 'スカート'], ['longskirt', 'ロングスカート'], ['coat', 'コートのすそ'], ['scarf', 'マフラー'], ['headband', 'はちまき'], ['sash', '帯']];
/** 体の当たり：[始点x,y,z, 終点x,y,z, 半径] */
function swayBody(J){
  const j = J.joints, h = v => v3add(j.head, qRot(J.rot.head, v)), c = [[h([0, .1, .015]), h([0, .13, 0]), .105], [j.neck, j.head, .05], [j.hips, j.chest, .115], [j.chest, j.neck, .1], [j.leftUpperArm, j.rightUpperArm, .06]];
  for (const s of ['left', 'right']) c.push([j[s + 'UpperArm'], j[s + 'LowerArm'], .045], [j[s + 'LowerArm'], j[s + 'Hand'], .035], [j[s + 'UpperLeg'], j[s + 'LowerLeg'], .082], [j[s + 'LowerLeg'], j[s + 'Foot'], .055]);
  return c.map(([a, b, r]) => [...a, ...b, r]);
}
/** 点 i が体の中なら表面まで押し出す */
function swayOut(P, i, body, pad){
  const o = 3 * i;
  for (const [ax, ay, az, bx, by, bz, r] of body){
    const ux = bx - ax, uy = by - ay, uz = bz - az, px = P[o] - ax, py = P[o + 1] - ay, pz = P[o + 2] - az;
    const t = fclamp((px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1), 0, 1), ex = px - ux * t, ey = py - uy * t, ez = pz - uz * t, l = Math.sqrt(ex * ex + ey * ey + ez * ez), R = r + pad;
    if (l < R){ const k = R / (l || 1e-6) - 1; P[o] += ex * k; P[o + 1] += ey * k; P[o + 2] += ez * k; }
  }
}
/** P（x,y,z の並び）を、風 wind（m/s²）と重力で動かして落ち着かせる。floor は床からの高さ（厚みの分）、pin は動かない点、links は [点, 点, 強さ] */
function swaySettle(P, pin, links, body, wind, keep, phase, floor){
  const n = pin.length, Q = P.slice(), dt2 = 1 / 3600, sp = Math.hypot(...wind), w = sp ? wind.map(v => v / sp) : [0, 0, 0], m = links.length;
  const A = new Int32Array(m), B = new Int32Array(m), D = new Float64Array(m), W = new Float64Array(m);
  links.forEach(([a, b, k], i) => { A[i] = 3 * a; B[i] = 3 * b; W[i] = k; D[i] = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]); });
  for (let i = 1; i < 3 * n; i += 3) if (P[i] < floor) P[i] = Q[i] = floor;   // 仰向けなどで、付け根が床の下に来るとき
  const K = P.slice(), free = Float64Array.from({ length:3 * n }, (_, i) => pin[i / 3 | 0] ? 0 : 1);
  for (let s = 0; s < 90; s++){
    const T = s / 60 + phase;
    for (let i = 0; i < n; i++){
      if (pin[i]) continue;
      const o = 3 * i, x = P[o], y = P[o + 1], z = P[o + 2], d = x * w[0] + y * w[1] + z * w[2];
      const g = sp * (1 + .45 * Math.sin(9 * d - 7 * T + 4 * y) + .2 * Math.sin(17 * y + 5 * x - 11 * T)), f = [w[0] * g, w[1] * g - 9.8 + .35 * sp * Math.sin(8 * d - 6 * T), w[2] * g];
      for (let k = 0; k < 3; k++){ const c = P[o + k]; P[o + k] = c + (c - Q[o + k]) * .955 + f[k] * dt2; Q[o + k] = c; }
    }
    for (let it = 0; it < 14; it++){
      for (let i = 0; i < m; i++){
        const a = A[i], b = B[i], fa = free[a], fb = free[b], t = fa + fb; if (!t) continue;
        const x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2], l = Math.sqrt(x * x + y * y + z * z) || 1e-6, k = (l - D[i]) / l * W[i] / t;
        P[a] += x * k * fa; P[a + 1] += y * k * fa; P[a + 2] += z * k * fa; P[b] -= x * k * fb; P[b + 1] -= y * k * fb; P[b + 2] -= z * k * fb;
      }
      for (const [i, k] of keep) for (let c = 3 * i; c < 3 * i + 3; c++) P[c] += (K[c] - P[c]) * k;
      if (it % 3 === 2) for (let i = 0; i < n; i++) if (!pin[i]){ swayOut(P, i, body, .012); if (P[3 * i + 1] < floor) P[3 * i + 1] = floor; }
    }
  }
}
/** S 字の波を足す。at(i) は根元からの割合（0〜1）、side(i) は波の向き */
function swayWave(P, pin, body, power, { at, side, amp, cycles, phase, floor }){
  const g = Math.min(1, power * 1.7);
  if (g) for (let i = 0; i < pin.length; i++) if (!pin[i]){
    const u = at(i), d = side(i), k = amp * g * Math.pow(u, .8) * Math.sin(2 * Math.PI * u * cycles + phase);
    for (let c = 0; c < 3; c++) P[3 * i + c] += d[c] * k;
    swayOut(P, i, body, .01); if (P[3 * i + 1] < floor) P[3 * i + 1] = floor;
  }
}
const swayPart = (k, name, pos, idx) => { const p = new Float32Array(pos), x = new Uint16Array(idx); return { key:`prop:${k}:${name}`, prop:k, accent:false, part:{ name, pos:p, idx:x, ...fig3dTopology(p, x) }, mat:new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) }; };
/** 布の三角形。closed なら横の端どうしをつなぐ（筒） */
function swayTriangles(nu, nv, closed){
  const T = [];
  for (let v = 0; v + 1 < nv; v++) for (let u = 0; u < (closed ? nu : nu - 1); u++){ const a = v * nu + u, b = v * nu + (u + 1) % nu; T.push([a, a + nu, b], [b, a + nu, b + nu]); }
  return T;
}
/** 布：横 nu × 縦 nv の点から、表と裏の2枚を縁でつないだ、薄い厚み（片側 half）のある閉じた形を作る（縁に輪郭線が出る） */
function swaySheet(P, nu, nv, closed, half, k, name){
  const n = nu * nv, at = i => [P[3 * i], P[3 * i + 1], P[3 * i + 2]], N = Array.from({ length:n }, () => [0, 0, 0]), idx = [], last = (nv - 1) * nu;
  for (const t of swayTriangles(nu, nv, closed)){ const m = v3cross(v3sub(at(t[1]), at(t[0])), v3sub(at(t[2]), at(t[0]))); for (const i of t) N[i] = v3add(N[i], m); idx.push(...t, t[0] + n, t[2] + n, t[1] + n); }
  const pos = [1, -1].flatMap(s => N.flatMap((m, i) => v3add(at(i), (v3unit(m) || [0, 0, 1]).map(v => v * s * half))));
  const edge = (a, b) => idx.push(b, a, b + n, a, a + n, b + n);
  for (let u = 0; u < (closed ? nu : nu - 1); u++){ const r = (u + 1) % nu; edge(r, u); edge(last + u, last + r); }
  if (!closed) for (let v = 0; v + 1 < nv; v++){ edge(v * nu, (v + 1) * nu); edge((v + 2) * nu - 1, (v + 1) * nu - 1); }
  return swayPart(k, name, pos, idx);
}
/** 髪の房：点の並び P を通り、先へ向けて細くなる平たい管 */
function swayLock(P, n, width, flat, name){
  const S = 6, pos = [], idx = [], at = i => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let i = 0; i < n; i++){
    const d = v3unit(v3sub(at(Math.min(n - 1, i + 1)), at(Math.max(0, i - 1)))) || [0, -1, 0], a = v3unit(v3cross(d, flat)) || v3unit(v3cross(d, [1, 0, 0])) || [0, 0, 1], b = v3cross(a, d), u = i / (n - 1);
    const k = width * Math.pow(1 - u, .6) * (.75 + .5 * Math.sin(Math.PI * Math.min(1, u * 1.5))) + .0008;
    for (let s = 0; s < S; s++){ const t = 2 * Math.PI * s / S; pos.push(...v3add(at(i), a.map((v, c) => v * Math.cos(t) * k + b[c] * Math.sin(t) * k * .45))); }
  }
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < S; s++){ const a = i * S + s, b = i * S + (s + 1) % S; idx.push(a, a + S, b, b, a + S, b + S); }
  const c = pos.length / 3, q = (n - 1) * S; pos.push(...at(0), ...at(n - 1));
  for (let s = 0; s < S; s++) idx.push(c, s, (s + 1) % S, c + 1, q + (s + 1) % S, q + s);
  return swayPart('tail', name, pos, idx);
}
function swayBuild(L, J){
  const { items, dir, rise, power, shape, at = 0 } = L.sway, a = dir * Math.PI / 180, e = rise * Math.PI / 180, p = power / 100, sp = 20 * p, out = [], body = swayBody(J), j = J.joints;
  const wind = [Math.sin(a) * Math.cos(e) * sp, Math.sin(e) * sp, -Math.cos(a) * Math.cos(e) * sp], ph = shape * 2.39996, wave = ph - 2 * Math.PI * at;
  const w = v3unit(wind) || [0, 0, -1], h = v3unit(v3cross([0, 1, 0], w)) || [1, 0, 0], z = v3cross(w, h);   // 流れる向き・水平の横・それに直交する上
  const hides = figureHidden(L);
  if (items.includes('tail') && !hides.includes('head')){
    const H = v => qRot(J.rot.head, v), root = v3add(j.head, H([0, .15, -.115])), n = 18, flat = v3unit(H([0, .05, -1]));
    for (let i = 0; i < 4; i++){
      const t = i * 2 * Math.PI / 3, r = i < 3 ? .016 : 0, len = .5 * (1 - .08 * (i % 3)), d = v3unit(H([Math.cos(t) * .15, .25 + Math.sin(t) * .1, -1])), o = v3add(root, H([Math.cos(t) * r, Math.sin(t) * r, 0]));
      const P = new Float64Array(3 * n), pin = [], links = [], keep = [];
      for (let k = 0; k < n; k++){ P.set(v3add(o, d.map(v => v * len * k / (n - 1))), 3 * k); pin.push(k < 2); if (k) links.push([k - 1, k, 1]); if (k > 1) links.push([k - 2, k, .3]); if (k > 1 && k < 5) keep.push([k, .02]); }
      swaySettle(P, pin, links, body, wind, keep, ph + i * .15, .055);
      swayWave(P, pin, body, p, { at:k => k / (n - 1), side:() => z, amp:len * .17, cycles:1.05, phase:wave + i * .4, floor:.055 });
      out.push(swayLock(P, n, .045, flat, 'lock' + i));
    }
  }
  if (items.includes('cape')){
    const R = J.rot.chest, nu = 26, nv = 20, n = nu * nv, P = new Float64Array(3 * n), pin = [], links = [], id = (u, v) => v * nu + u;
    for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++){
      const q = u / (nu - 1) - .5, y = v / (nv - 1), t = -q * Math.PI * 1.15, r = .17 + .16 * y;
      P.set(v3add(j.neck, qRot(R, [Math.sin(t) * r, -.06 * Math.abs(q) - y, -Math.cos(t) * (.1 + .1 * y) - .03])), 3 * id(u, v)); pin.push(v === 0);
      if (u){ links.push([id(u - 1, v), id(u, v), .9]); if (v) links.push([id(u - 1, v - 1), id(u, v), .25], [id(u, v - 1), id(u - 1, v), .25]); }
      if (v) links.push([id(u, v - 1), id(u, v), 1]); if (u > 1) links.push([id(u - 2, v), id(u, v), .12]); if (v > 1) links.push([id(u, v - 2), id(u, v), .12]);
    }
    swaySettle(P, pin, links, body, wind.map(v => v * 1.1), [], ph, .01);
    swayWave(P, pin, body, p, { at:i => (i / nu | 0) / (nv - 1), side:i => z.map((v, c) => v + h[c] * .5 * Math.sin((i % nu) / (nu - 1) * 9)), amp:.16, cycles:1.15, phase:wave, floor:.01 });
    out.push(swaySheet(P, nu, nv, false, .004, 'cape', 'cloth'));
  }
  return out;
}
/* 布の服と小物：計算は1つ（swayDrape）で、物ごとの違いは定義（FIG_WEAR）だけ。新しい物は定義を足せば増える。
   考え方の元は Fabric Simulator（AiDeNier・MIT）：布の重さ、面の向きで変わる風の力、いちばん深いめり込みから順に解く当たり。コードは写していない。
   立った形で着せてから、目的のポーズまで体を動かしながら布を押す（座ったときに、布が腿の上に乗る） */
export const FIG_CLOTHS = [['silk', '絹'], ['cotton', '綿'], ['wool', '毛'], ['leather', '革']];
/** 布の種類：m＝重さ（kg/m²）、bend＝曲がりにくさ、st＝伸びにくさ、mu＝体の上でのすべりにくさ */
const CLOTH_KIND = { silk:{ m:.07, bend:.03, st:.9, mu:.15 }, cotton:{ m:.16, bend:.12, st:1, mu:.35 }, wool:{ m:.34, bend:.3, st:1, mu:.5 }, leather:{ m:.8, bend:.8, st:1, mu:.5 } };
/** 布の物の定義。shape＝tube（筒）・band（帯）、bone＝留める骨（rot＝向きを取る骨）、at＝骨からの位置（m）、len＝長さ、cloth＝初めの布。
    筒：r＝留める所の半径［横・前後］、flare＝すその広がり、pleat＝［ひだの数・深さ］、slit＝前の開き（1周に対する割合）。
    帯：strips＝［留める位置・垂れ始めの向き・長さの割合］の並び、w＝幅、loop＝体に巻く輪（bone・at・h＝高さ・max＝いちばん遠い半径・puff＝ふくらみ）。
    need＝外すと一緒に消える部位、only＝同じ名前の物は1つだけ付けられる */
export const FIG_WEAR = {
  miniskirt:{ shape:'tube', bone:'hips', at:[0, .075, 0], r:[.137, .115], len:.3, flare:.13, pleat:[16, .07], cloth:'cotton', only:'skirt' },
  skirt:{ shape:'tube', bone:'hips', at:[0, .075, 0], r:[.137, .115], len:.52, flare:.17, pleat:[11, .05], cloth:'cotton', only:'skirt' },
  longskirt:{ shape:'tube', bone:'hips', at:[0, .075, 0], r:[.137, .115], len:.86, flare:.24, pleat:[9, .05], cloth:'cotton', only:'skirt' },
  coat:{ shape:'tube', bone:'hips', at:[0, .1, 0], r:[.15, .13], len:.72, flare:.14, slit:.25, cloth:'wool' },
  scarf:{ shape:'band', bone:'neck', rot:'chest', w:.085, len:.75, cloth:'wool', strips:[[[-.045, .03, -.075], [-.2, -.3, -1], 1], [[.045, .03, -.075], [.2, -.3, -1], .8]], loop:{ bone:'neck', at:.035, h:.085, max:.1, puff:.024 } },
  headband:{ shape:'band', bone:'head', w:.035, len:.5, cloth:'silk', need:'head', strips:[[[-.018, .135, -.112], [-.25, -.2, -1], 1], [[.018, .135, -.112], [.25, -.2, -1], .85]], loop:{ bone:'head', at:.135, h:.035, max:.2, puff:.002 } },
  sash:{ shape:'band', bone:'hips', w:.07, len:.62, cloth:'silk', strips:[[[-.03, .09, -.13], [-.25, -.6, -1], 1], [[.03, .09, -.13], [.25, -.6, -1], .85]], loop:{ bone:'hips', at:.09, h:.07, max:.22, puff:.004 } },
};
/** 体のおおまかな当たり（先へ細くなる丸い棒）：[始点x,y,z, 終点x,y,z, 始点の半径, 終点の半径]。太ももは関節より上まで丸く続くので、棒も 5cm 上から（脚を曲げると、そこが後ろへ出る）。low は腰から下の布に関わる所だけ、shrink は太さの割合 */
function drapeCaps(J, low, shrink = 1){
  const j = J.joints, c = [], add = (a, b, r, q) => c.push(...a, ...b, r * shrink, q * shrink);
  add(v3add(j.hips, qRot(J.rot.hips, [0, .06, 0])), j.chest, .118, .12); add(j.leftUpperLeg, j.rightUpperLeg, .098, .098);
  for (const s of ['left', 'right']){ add(j[s + 'LowerArm'], j[s + 'Hand'], .04, .03); add(v3add(j[s + 'UpperLeg'], qRot(J.rot[s + 'UpperLeg'], [0, .05, 0])), j[s + 'LowerLeg'], .092, low ? .078 : .062); add(j[s + 'LowerLeg'], j[s + 'Foot'], low ? .074 : .06, .045); add(j[s + 'Foot'], v3add(j[s + 'Foot'], qRot(J.rot[s + 'Foot'], [0, -.045, .14])), .045, .035); }
  if (!low){
    const h = v => v3add(j.head, qRot(J.rot.head, v));
    add(h([0, .1, .015]), h([0, .13, 0]), .108, .108); add(j.neck, j.head, .05, .05); add(j.chest, j.neck, .12, .08); add(j.leftUpperArm, j.rightUpperArm, .06, .06);
    for (const s of ['left', 'right']) add(j[s + 'UpperArm'], j[s + 'LowerArm'], .05, .04);
  }
  return Float64Array.from(c);
}
/** 点 o（P の番号×3）を丸い棒の外へ。いちばん深いめり込みから解く（腿が2本で布をはさむ所で、行ったり来たりしない） */
function drapePush(P, o, C, pad){
  let hit = false;
  for (let t = 0; t < 3; t++){
    const x = P[o], y = P[o + 1], z = P[o + 2]; let best = 1e-5, bx = 0, by = 0, bz = 0;
    for (let k = 0; k < C.length; k += 8){
      const ux = C[k + 3] - C[k], uy = C[k + 4] - C[k + 1], uz = C[k + 5] - C[k + 2], px = x - C[k], py = y - C[k + 1], pz = z - C[k + 2];
      let s = (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1); s = s < 0 ? 0 : s > 1 ? 1 : s;
      const dx = px - ux * s, dy = py - uy * s, dz = pz - uz * s, R = C[k + 6] + (C[k + 7] - C[k + 6]) * s + pad, l2 = dx * dx + dy * dy + dz * dz;
      if (l2 >= R * R) continue;
      const l = Math.sqrt(l2) || 1e-6, d = R - l;
      if (d > best){ best = d; bx = dx * d / l; by = dy * d / l; bz = dz * d / l; }
    }
    if (best <= 1e-5) break;
    P[o] += bx; P[o + 1] += by; P[o + 2] += bz; hit = true;
  }
  return hit;
}
/** 人形の表面の点（骨ごと・基準の姿勢）：[x, y, z, 外向きx, y, z]。三角形を 1.6cm より細かく分ける。骨ごとに固いので、ポーズが変わっても行列を掛けるだけ */
const DRAPE_SKIN = new Map();
function drapeSkin(model){
  let out = DRAPE_SKIN.get(model); if (out) return out;
  const fig = fig3dFigure(model); out = [];
  for (const p of [...fig.parts, ...(fig.hairs || []).map(h => ({ ...h, bone:'head', hair:true }))]){
    const pts = [], at = i => [p.pos[3 * i], p.pos[3 * i + 1], p.pos[3 * i + 2]];
    for (let t = 0; t < p.idx.length; t += 3){
      const a = at(p.idx[t]), e = v3sub(at(p.idx[t + 1]), a), f = v3sub(at(p.idx[t + 2]), a), n = v3unit(v3cross(e, f)); if (!n) continue;
      const k = fclamp(Math.ceil(Math.max(Math.hypot(...e), Math.hypot(...f), Math.hypot(...v3sub(e, f))) / .016), 1, 8);
      for (let i = 0; i < k; i++) for (let j = 0; j < k - i; j++){ const u = (i + .33) / k, w = (j + .33) / k; pts.push(a[0] + e[0] * u + f[0] * w, a[1] + e[1] * u + f[1] * w, a[2] + e[2] * u + f[2] * w, ...n); }
    }
    out.push({ bone:p.bone, at:16 * FIG3D_BONE_NAMES.indexOf(p.bone), hair:!!p.hair, pts });
  }
  DRAPE_SKIN.set(model, out);
  return out;
}
const DRAPE_CELL = .03, drapeCell = (i, j, k) => ((i + 512) * 1024 + j + 512) * 1024 + k + 512;
/** ポーズを付けた体の表面を、3cm のます目に分けて持つ。ほかの部品の中に埋もれた点は入れない。low＝胴と太もものいちばん低い点の高さ（寝ているかどうかが分かる） */
function drapeSurface(L, pose, sk, C){
  const M = poseBoneMatrices(pose, sk, fig3dScales(fig3dFigure(L.model), L.build || 0)), H = Object.assign(new Map(), { low:9 }), S = C.map((v, i) => i % 8 > 5 ? v * .62 : v), q = [0, 0, 0];
  for (const { bone, at:o, hair, pts } of drapeSkin(L.model)){
    const lie = /^(hips|spine|chest|(left|right)UpperLeg)$/.test(bone);
    if (hair && L.hair === false) continue;
    for (let i = 0; i < pts.length; i += 6){
      const a = pts[i], b = pts[i + 1], c = pts[i + 2], n = pts[i + 3], m = pts[i + 4], r = pts[i + 5];
      for (let k = 0; k < 3; k++) q[k] = M[o + k] * a + M[o + 4 + k] * b + M[o + 8 + k] * c + M[o + 12 + k];
      const [x, y, z] = q; if (drapePush(q, 0, S, 0)) continue; if (lie && y < H.low) H.low = y;
      const key = drapeCell(Math.floor(x / DRAPE_CELL), Math.floor(y / DRAPE_CELL), Math.floor(z / DRAPE_CELL)); let h = H.get(key); if (!h) H.set(key, h = []);
      h.push(x, y, z, M[o] * n + M[o + 4] * m + M[o + 8] * r, M[o + 1] * n + M[o + 5] * m + M[o + 9] * r, M[o + 2] * n + M[o + 6] * m + M[o + 10] * r);
    }
  }
  return H;
}
/** 点 o を、いちばん近い表面の点の外側 pad まで出す */
function drapeOut(P, o, H, pad){
  const x = P[o], y = P[o + 1], z = P[o + 2], I = Math.floor(x / DRAPE_CELL), G = Math.floor(y / DRAPE_CELL), K = Math.floor(z / DRAPE_CELL); let best = DRAPE_CELL * DRAPE_CELL * 1.7, h = null, at = 0;
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++){
    const c = H.get(drapeCell(I + i, G + j, K + k)); if (!c) continue;
    for (let q = 0; q < c.length; q += 6){ const dx = c[q] - x, dy = c[q + 1] - y, dz = c[q + 2] - z, d = dx * dx + dy * dy + dz * dz; if (d < best){ best = d; h = c; at = q; } }
  }
  if (!h) return false;
  const nx = h[at + 3], ny = h[at + 4], nz = h[at + 5], d = pad - ((x - h[at]) * nx + (y - h[at + 1]) * ny + (z - h[at + 2]) * nz);
  if (d <= 0) return false;
  P[o] += nx * d; P[o + 1] += ny * d; P[o + 2] += nz * d;
  return true;
}
/** 着せる前（k=0・腕を広げて立つ）から目的のポーズ（k=1）までの途中。腰の向きと位置は初めから目的のもの */
const drapePose = (pose, k) => k >= 1 ? pose : { ...pose, bones:Object.fromEntries(Object.entries(pose.bones || {}).map(([b, q]) => [b, b === 'hips' ? q : qSlerp(Q_ID, q, k)])) };
/** 布1枚の形を決める。d は定義（長さ・広がり・布の種類を当てたもの）、ctx は { J, path（途中の姿勢）, hull（おおまかな当たり。0＝全身・1＝腰から下）, skin（体の表面）, wind, phase, turn } */
function swayDrape(d, ctx, k, name){
  const mat = CLOTH_KIND[d.cloth], tube = d.shape === 'tube', closed = tube && !d.slit, nu = tube ? 56 : 4, nv = d.grid ? d.grid.length : tube ? fclamp(Math.round(d.len / .045), 7, 26) : fclamp(Math.round(d.len / .035), 8, 32), n = nu * nv;
  const frame = J => { const R = J.rot[d.rot || d.bone]; return { o:v3add(J.joints[d.bone], qRot(R, d.at)), R }; }, put = (F, p) => v3add(F.o, qRot(F.R, p)), take = (F, p) => qRot(qConj(F.R), v3sub(p, F.o));
  const D = tube ? null : v3unit(d.dir), W = tube ? null : v3unit(v3cross([0, 1, 0], D)) || [1, 0, 0];
  const loc = (u, v) => {
    if (d.grid) return d.grid[v][u];   // 素材の服から測った型紙
    const y = v / (nv - 1);
    if (!tube){ const q = (u / (nu - 1) - .5) * d.w; return D.map((c, i) => c * d.len * y + W[i] * q); }
    const a = 2 * Math.PI * (closed ? u / nu : d.slit / 2 + (1 - d.slit) * u / (nu - 1)), p = d.pleat ? 1 + d.pleat[1] * Math.sin(a * d.pleat[0]) * Math.min(1, y * 3) : 1, f = d.flare * y;
    return [Math.sin(a) * (d.r[0] + f) * p, -d.len * y, Math.cos(a) * (d.r[1] + f) * p];
  };
  const P = new Float64Array(3 * n), F0 = frame(ctx.path[0].J), FF = frame(ctx.J), links = [], one = new Float64Array(3);
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) P.set(put(F0, loc(u, v)), 3 * (v * nu + u));
  const Q = P.slice(), V = new Float64Array(3 * n);
  const link = (a, b, w) => links.push([3 * a, 3 * b, Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]), w]);
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++){
    const i = v * nu + u, r = closed ? (u + 1) % nu : u + 1, q = closed ? (u + 2) % nu : u + 2;
    if (r < nu){ if (v) link(i, v * nu + r, mat.st); if (v + 1 < nv){ link(i, (v + 1) * nu + r, .3); link(v * nu + r, i + nu, .3); } }
    if (q < nu && v) link(i, v * nu + q, Math.min(1, mat.bend * (tube ? 1 : 2)));
    if (v + 1 < nv) link(i, i + nu, 1);
    if (v + 2 < nv) link(i, i + 2 * nu, mat.bend * .6);
  }
  const m = links.length, A = new Int32Array(m), B = new Int32Array(m), R = new Float64Array(m), KA = new Float64Array(m), KB = new Float64Array(m);
  links.forEach(([a, b, r, w], i) => { const fa = a >= 3 * nu ? 1 : 0, fb = b >= 3 * nu ? 1 : 0, t = fa + fb || 1; A[i] = a; B[i] = b; R[i] = r; KA[i] = w * fa / t; KB[i] = w * fb / t; });
  // 留める点は、目的のポーズの体の表面に合わせる（体型が変わっても浮かない・埋もれない）
  const pin = Array.from({ length:nu }, (_, u) => { const p = loc(u, 0); if (!tube) return p; one.set(put(FF, p)); for (let t = 0; t < 4; t++){ const a = drapePush(one, 0, ctx.hull[+tube], .004), b = drapeOut(one, 0, ctx.skin, .007); if (!a && !b) break; } return take(FF, [...one]); });
  const T = Int32Array.from(swayTriangles(nu, nv, closed).flat().map(i => 3 * i)), move = ctx.path.length - 1, steps = move + 55, dt = 1 / 60, { wind, phase, turn } = ctx, sp = Math.hypot(...wind), w = v3unit(wind) || [0, 0, 0], low = Math.min(.012, ctx.low);
  const [rx, ry, rz] = qRot(FF.R, [0, 1, 0]), [ox, oy, oz] = FF.o, waist = tube ? Math.max(...d.r) : 0, lift = tube && wind[1] > .5;
  const solve = (i, C, near) => {
    if (lift){   // 吹き上げでは、すそを腰から傘の形に開いた面までで止める（裏返って上半身をおおわない）。体に当たる所は、このあとで外へ出す
      const x = P[i] - ox, y = P[i + 1] - oy, z = P[i + 2] - oz, h = x * rx + y * ry + z * rz, ax = x - h * rx, ay = y - h * ry, az = z - h * rz, r = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-6, q = Math.max(0, r - waist), k = -.12 - 1.5 * q, over = (h - .015 + q * (.12 + .75 * q)) / (1 + k * k);
      if (over > 0){ const g = k * over / r; P[i] += ax * g - rx * over; P[i + 1] += ay * g - ry * over; P[i + 2] += az * g - rz * over; }
    }
    let hit = drapePush(P, i, C, .004); if (near && drapeOut(P, i, ctx.skin, .01)) hit = true;
    if (P[i + 1] < low){ P[i + 1] = low; hit = true; }
    return hit;
  };
  // 椅子（椅子の形を出しているときだけ）：布は座面の上に乗るか、座面の前・横へ垂れる。腰に着る筒は、背もたれより前に収める
  const sit = ctx.chair, rest = i => {
    const x = P[i] - sit.o[0], z = P[i + 2] - sit.o[2], y = P[i + 1] - sit.seat; let a = x * sit.r[0] + z * sit.r[2], b = x * sit.f[0] + z * sit.f[2], c = y; const a0 = a, b0 = b;
    if (Math.abs(a) > sit.half + .012 || b > sit.front + .012 || y > sit.top) return false;
    const wall = sit.back - Math.max(0, y) * sit.lean + .005; if (tube && b < wall) b = wall;
    if (b > sit.back - .06 && y < .004){ const up = .004 - y, go = sit.front + .012 - b, side = sit.half + .012 - Math.abs(a); if (up <= go && up <= side) c = .004; else if (go <= side) b = sit.front + .012; else a = Math.sign(a || 1) * (sit.half + .012); }
    if (a === a0 && b === b0 && c === y) return false;
    P[i] += sit.r[0] * (a - a0) + sit.f[0] * (b - b0); P[i + 1] += c - y; P[i + 2] += sit.r[2] * (a - a0) + sit.f[2] * (b - b0);
    return true;
  };
  // 座り終えたら、座面より下へ垂れた布を、座面に沿って前へ折る（服の後ろを敷いて座る）。座面の前の端から先は、そのまま垂らす。
  // 尻と腿の下になった所は、体の重さで動かない（held）
  const held = [], tuck = () => {
    for (let i = 3 * nu; i < 3 * n; i += 3){
      const x = P[i] - sit.o[0], z = P[i + 2] - sit.o[2], y = P[i + 1] - sit.seat, a = x * sit.r[0] + z * sit.r[2], b = x * sit.f[0] + z * sit.f[2], edge = sit.front + .012, wall = sit.back - y * sit.lean + .006;
      if (y > .004 && y < .15 && Math.abs(a) < sit.half - .03 && b < wall + .045){   // 背もたれとの間にはさまった所は、背もたれに沿って平らになる
        held.push([i, P[i] + sit.f[0] * (wall - b), P[i + 1], P[i + 2] + sit.f[2] * (wall - b)]); continue;
      }
      if (Math.abs(a) > sit.half || b > sit.front || b < sit.back - .2 || y > .004) continue;
      const go = Math.max(b, sit.back + .01) + .004 - y, nb = Math.min(go, edge);
      P[i] += sit.f[0] * (nb - b); P[i + 1] = sit.seat + .004 - Math.max(0, go - edge); P[i + 2] += sit.f[2] * (nb - b);
      for (let c = i; c < i + 3; c++) Q[c] = P[c];
      if (go < sit.front - .03 && Math.abs(a) < sit.half - .05) held.push([i, P[i], P[i + 1], P[i + 2]]);
    }
  };
  for (let s = 0; s < steps; s++){
    const g = ctx.path[Math.min(s, move)], still = s >= move;
    if (sit && tube && s === move) tuck();
    if (s <= move){ const F = frame(g.J); pin.forEach((p, u) => { const q = put(F, p); if (q[1] < low) q[1] = low; P.set(q, 3 * u); Q.set(q, 3 * u); }); }
    for (let i = 3 * nu; i < 3 * n; i++) V[i] = (P[i] - Q[i]) * .985;
    const t = s * dt + phase, blow = sp * Math.min(1, s / 45);
    for (let i = 0; i < T.length; i += 3){
      const a = T[i], b = T[i + 1], c = T[i + 2], x = P[a], y = P[a + 1], z = P[a + 2], ex = P[b] - x, ey = P[b + 1] - y, ez = P[b + 2] - z, gx = P[c] - x, gy = P[c + 1] - y, gz = P[c + 2] - z;
      let nx = ey * gz - ez * gy, ny = ez * gx - ex * gz, nz = ex * gy - ey * gx; const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1e-9; nx /= l; ny /= l; nz /= l;
      const f = blow * (1 + .35 * Math.sin(7 * (x * w[0] + z * w[2]) - 6 * t + 5 * y - turn) + .25 * Math.sin(13 * y - 9 * t + 8 * x + 5 * z - turn));
      let wx = w[0], wy = w[1], wz = w[2];
      if (lift){ const dx = x - ox, dz = z - oz, r = Math.sqrt(dx * dx + dz * dz) || 1e-6; wx += dx / r * wy * .6; wz += dz / r * wy * .6; wy *= .4; }   // すその下から吹き込んだ風は、筒の中で外へ広がる
      const ux = wx * f - (V[a] + V[b] + V[c]) / 3 / dt, uy = wy * f - (V[a + 1] + V[b + 1] + V[c + 1]) / 3 / dt, uz = wz * f - (V[a + 2] + V[b + 2] + V[c + 2]) / 3 / dt, vn = ux * nx + uy * ny + uz * nz, cap = Math.abs(vn) * .5;
      const q = fclamp(.787 * Math.abs(vn) * vn / mat.m * dt, -cap, cap) * dt / 2.2, e = .005 / mat.m * dt * dt * sp / 3;   // 面を押す風と、面に沿って引く風
      for (let k = 0; k < 3; k++){ const o = T[i + k]; if (o >= 3 * nu){ V[o] += nx * q + ux * e; V[o + 1] += ny * q + uy * e; V[o + 2] += nz * q + uz * e; } }
    }
    for (let o = 3 * nu; o < 3 * n; o += 3){
      V[o + 1] -= 9.8 * dt * dt; const l = Math.sqrt(V[o] * V[o] + V[o + 1] * V[o + 1] + V[o + 2] * V[o + 2]), f = l > .03 ? .03 / l : 1;
      for (let c = o; c < o + 3; c++){ Q[c] = P[c]; P[c] += V[c] * f; }
    }
    for (let it = 0; it < 15; it++){
      for (let i = 0; i < m; i++){
        const a = A[i], b = B[i], x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2], l = Math.sqrt(x * x + y * y + z * z) || 1e-9, q = (l - R[i]) / l, fa = q * KA[i], fb = q * KB[i];
        P[a] += x * fa; P[a + 1] += y * fa; P[a + 2] += z * fa; P[b] -= x * fb; P[b + 1] -= y * fb; P[b + 2] -= z * fb;
      }
      if (tube && it % 3 === 2) for (let v = 1; v < nv; v++) for (let u = 0; u < (closed ? nu : nu - 1); u++){   // 点と点の間（ます目の真ん中）でも当たりを見る。脚が布の目を抜けない
        const a = 3 * (v * nu + u), b = 3 * (v * nu + (u + 1) % nu), c = a - 3 * nu, d = b - 3 * nu;
        for (let k = 0; k < 3; k++) one[k] = (P[a + k] + P[b + k] + P[c + k] + P[d + k]) / 4;
        const x = one[0], y = one[1], z = one[2]; let hit = drapePush(one, 0, still ? ctx.hull[1] : g.C[1], .004); if (still && it === 14 && drapeOut(one, 0, ctx.skin, .01)) hit = true; if (!hit) continue;
        const ex = one[0] - x, ey = one[1] - y, ez = one[2] - z;
        for (const i of v > 1 ? [a, b, c, d] : [a, b]){ P[i] += ex; P[i + 1] += ey; P[i + 2] += ez; }
      }
      if (it % 3 === 2) for (let o = 3 * nu; o < 3 * n; o += 3){ let hit = solve(o, still ? ctx.hull[+tube] : g.C[+tube], still && it === 14); if (sit && still && rest(o)) hit = true; if (hit && it === 14) for (let c = o; c < o + 3; c++) Q[c] += (P[c] - Q[c]) * mat.mu; }
      for (const [o, x, y, z] of held){ P[o] = Q[o] = x; P[o + 1] = Q[o + 1] = y; P[o + 2] = Q[o + 2] = z; }
    }
  }
  const out = swaySheet(P, nu, nv, closed, .0035, k, name);
  if (d.lines && d.lines.length){   // ひだ・縫い目：布のます目の上の位置で持つので、布と一緒に動く
    const pos = [], nrm = [], S = out.part, at = ([u, v]) => {
      const i = Math.floor(u), j = Math.min(nv - 2, Math.floor(v)), a = u - i, b = v - j, p = [0, 0, 0], m = [0, 0, 0];
      for (const [x, y, w] of [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]]){ const o = 3 * (y * nu + ((x % nu) + nu) % nu); for (let c = 0; c < 3; c++){ p[c] += S.pos[o + c] * w; m[c] += S.nrm[o + c] * w; } }
      const q = v3unit(m) || [0, 0, 1]; return [p.map((x, c) => x + q[c] * .0015), q];
    };
    for (const l of d.lines){ const q = l.map(at); for (let i = 1; i < q.length; i++){ pos.push(...q[i - 1][0], ...q[i][0]); nrm.push(...q[i - 1][1], ...q[i][1]); } }
    S.marks = [{ tag:'line', pos:new Float32Array(pos), nrm:new Float32Array(nrm) }];
  }
  return out;
}
/** 体の表面に、先に着せた筒の布（表の面）を足す。あとから着せる物は、その外側に来る */
function drapeOver(skin, under){
  if (!under.length) return skin;
  const H = new Map([...skin].map(([k, v]) => [k, [...v]]));
  for (const { part } of under){
    const n = part.pos.length / 6;   // 前の半分が表の面、後ろの半分が裏の面
    for (let i = 0; i < 3 * n; i += 3){
      const p = [part.pos[i], part.pos[i + 1], part.pos[i + 2]], u = v3unit(v3sub(p, [part.pos[i + 3 * n], part.pos[i + 3 * n + 1], part.pos[i + 3 * n + 2]])); if (!u) continue;
      const key = drapeCell(...p.map(v => Math.floor(v / DRAPE_CELL))); let h = H.get(key); if (!h) H.set(key, h = []); h.push(...p, ...u);
    }
  }
  return H;
}
/** 体に巻く輪（マフラーの首・はちまき・帯）：体の表面をぐるりと測って、その外側に沿わせる */
function swayLoop(loop, w, L, J, k, out){
  const nu = 40, R = J.rot[loop.bone], o = J.joints[loop.bone], r = new Float64Array(nu).fill(0), rest = fig3dFigure(L.model).skeleton.rest[loop.bone], S = fig3dScales(fig3dFigure(L.model), L.build || 0), s = (S && S[loop.bone]) || [1, 1, 1];
  for (const { bone, hair, pts } of drapeSkin(L.model)){
    if (bone !== loop.bone || hair && L.hair === false) continue;
    for (let i = 0; i < pts.length; i += 6){
      const x = (pts[i] - rest[0]) * s[0], y = (pts[i + 1] - rest[1]) * s[1], z = (pts[i + 2] - rest[2]) * s[2], l = Math.hypot(x, z);
      if (Math.abs(y - loop.at) > w / 2 + .012 || l > loop.max) continue;
      const u = Math.round(Math.atan2(x, z) / (2 * Math.PI) * nu + nu) % nu; r[u] = Math.max(r[u], l);
    }
  }
  const some = [...r].filter(v => v).sort((a, b) => a - b), mid = some[some.length >> 1] || .05, P = [], nv = 5;   // 髪の先などの飛び出しは、真ん中の値の1割増しまで
  let q = r.map(v => v ? Math.min(v, mid * 1.1) : mid); for (let t = 0; t < 3; t++) q = q.map((v, u) => Math.max(v * .97, (q[(u + 1) % nu] + v + q[(u + nu - 1) % nu]) / 3));
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++){ const a = 2 * Math.PI * u / nu, l = q[u] + .005 + out + loop.puff * Math.sin(Math.PI * v / (nv - 1)) * (1 + .25 * Math.sin(3 * a + 1)); P.push(...v3add(o, qRot(R, [Math.sin(a) * l, loop.at + w * (.5 - v / (nv - 1)) + loop.puff * .4 * Math.sin(2 * a), Math.cos(a) * l]))); }
  return swaySheet(P, nu, nv, true, .004, k, 'loop');
}
/** 布の物 k の部品。fit は { len, flare, cloth }（％・布の種類） */
function swayWear(k, L, stage, under, own){
  const d = own || FIG_WEAR[k], f = { len:100, flare:100, cloth:d.cloth, ...((L.sway.fit || {})[k] || {}) }, { dir, rise, power, shape, at = 0 } = L.sway, a = dir * Math.PI / 180, e = rise * Math.PI / 180, sp = 9 * power / 100;
  const base = stage(), ctx = { ...base, skin:drapeOver(base.skin, under), wind:[Math.sin(a) * Math.cos(e) * sp, Math.sin(e) * sp, -Math.cos(a) * Math.cos(e) * sp], turn:2 * Math.PI * at }, ph = shape * 2.39996;
  if (d.shape === 'tube'){   // 大きい布ほど風を受けて丸まるので、長さに応じて弱める
    const len = d.len * f.len / 100, q = .75 * Math.min(1.1, Math.sqrt(.45 / len));
    return [swayDrape({ ...d, len, flare:d.flare * f.flare / 100, cloth:f.cloth }, { ...ctx, wind:ctx.wind.map(v => v * q), phase:ph }, k, 'cloth')];
  }
  const w = d.w * Math.max(.3, f.flare / 100), loop = d.loop ? [swayLoop(d.loop, Math.min(w, d.loop.h * 1.4), L, ctx.J, k, under.length && d.bone === 'hips' ? .016 : 0)] : [];
  return [...loop, ...d.strips.map(([p, v, q], i) => swayDrape({ shape:'band', bone:d.bone, rot:d.rot, at:p, dir:v, w, len:d.len * q * f.len / 100, cloth:f.cloth }, { ...ctx, phase:ph + i * .7 }, k, 'strip' + i))];
}
/** 布の調整（sway.fit）から、標準と同じ値と、付けていない物の値を除く。空なら項目ごと消す（sway を書き換えて返す） */
export function figureSwayClean(sway){
  const fit = {};
  for (const k of sway.items){
    const d = FIG_WEAR[k], std = { len:RANGES.swayLen.def, flare:RANGES.swayFlare.def, cloth:d?.cloth };
    const own = d ? Object.entries((sway.fit || {})[k] || {}).filter(([f, v]) => v !== std[f]) : []; if (own.length) fit[k] = Object.fromEntries(own);
  }
  if (Object.keys(fit).length) sway.fit = fit; else delete sway.fit;
  return sway;
}
const FIG_SWAY_CACHE = new Map();
const swayOnce = (key, make) => { let v = FIG_SWAY_CACHE.get(key); if (v) FIG_SWAY_CACHE.delete(key); else v = make(); FIG_SWAY_CACHE.set(key, v); if (FIG_SWAY_CACHE.size > 96) FIG_SWAY_CACHE.delete(FIG_SWAY_CACHE.keys().next().value); return v; };
/** 追加パックの人形が初めから着ているスカート。別のスカートを付けたら、そちらに着替える */
const figureOwnSkirt = L => { const d = fig3dFigure(L.model).skirt; return d && !((L.sway && L.sway.items) || []).some(k => FIG_WEAR[k]?.only === 'skirt') ? d : null; };
/** なびく物の部品（fig3dHeldProps と同じ形）。体の向きやカメラでは変わらないので、ポーズとなびきの値が同じなら作り直さない。布は1つずつ覚える */
export function figureSwayParts(L, pose = figurePose(L), sk = fig3dFigure(L.model).skeleton){
  const own = figureOwnSkirt(L); if (!L.sway && !own) return [];
  const { items, fit, ...wind } = L.sway || { items:[], dir:RANGES.swayDir.def, rise:0, power:0, shape:0 }, hides = figureHidden(L), old = items.filter(k => !FIG_WEAR[k]), chair = figureChairPlace(L, pose, sk), body = [L.model, pose.root, pose.bones, ...(chair ? ['chair'] : [])];
  const out = old.length ? [...swayOnce(JSON.stringify([old, wind, hides.includes('head'), ...body]), () => swayBuild({ ...L, sway:{ ...wind, items:old } }, poseJoints(pose, sk)))] : [];
  let st = null;
  const stage = () => st ||= (() => {   // 体の動きと表面は、同じ人形の布で使い回す
    const foot = J => Math.min(...Object.values(J.joints).map(p => p[1])), end = foot(poseJoints(pose, sk));
    const N = 70, path = Array.from({ length:N + 1 }, (_, i) => {
      const k = i / N, J = poseJoints(drapePose(pose, k * k * (3 - 2 * k)), sk), up = end - foot(J);   // しゃがむ・座るポーズでは腰が低い。着せ始めの脚が床の下へ伸びないよう、持ち上げておく
      if (up > 0) for (const p of Object.values(J.joints)) p[1] += up;
      return { J, C:[drapeCaps(J), drapeCaps(J, true)] }; }), J = path[N].J;
    const skin = drapeSurface(L, pose, sk, path[N].C[0]);
    return { J, path, hull:[drapeCaps(J, false, .92), drapeCaps(J, true)], skin, low:skin.low - .012, ...(chair ? { chair } : {}) };   // low＝布が下りてよい高さ。寝るポーズでは体が床より下に出るので、布もそこまで
  })();
  const w = { ...wind, ...(wind.at ? { at:Math.round(wind.at * 12) / 12 % 1 } : {}) }, under = [], names = [];   // コマ撮りの波は、布では1周を12に区切る（計算が重いので使い回す）
  for (const k of own ? ['own', ...items] : items){
    const d = k === 'own' ? own : FIG_WEAR[k]; if (!d || d.need && hides.includes(d.need)) continue;
    const f = (fit || {})[k] || 0, hips = d.bone === 'hips', mine = hips ? under : [];
    const v = swayOnce(JSON.stringify([k, f, hips ? names : 0, w, L.build || 0, L.hair !== false, ...body]), () => swayWear(k, { ...L, sway:{ ...L.sway, ...w } }, stage, mine, k === 'own' ? own : null));
    out.push(...v); if (d.shape === 'tube'){ under.push(...v); names.push([k, f]); }
  }
  return out;
}
/** 椅子の形が使えるか。まだなら、読みに行くよう画面に知らせる */
function figureChairReady(){ if (FIG3D_STANDS.has('chair')) return true; if (fig3dMissing) fig3dMissing('chair'); return false; }
const FIG_CHAIR_CACHE = new Map();
/** 椅子の置き方。椅子の形を出さないときは null。腰の向き（床に平行な向き）に合わせ、座面は尻と腿の付け根の下、背もたれは背中か腰のすぐ後ろに置く。
    背もたれと座面の大きさは変えず、脚の長さだけを座る高さに合わせる（床は y=0。足がそれより下なら足の高さ） */
function figureChairPlace(L, pose, sk){
  if (L.chair !== 'solid' || !figureChairReady()) return null;
  const mesh = fig3dFigure(L.model), S = FIG3D_STANDS.get('chair'), cloth = !!figureOwnSkirt(L) || ((L.sway && L.sway.items) || []).some(k => FIG_WEAR[k]?.shape === 'tube' && FIG_WEAR[k].bone === 'hips'), key = JSON.stringify([L.model, L.build || 0, pose.root, pose.bones, cloth]);   // cloth＝布を敷いて座る。その厚みのぶん、体から離す
  let mats = FIG_CHAIR_CACHE.get(key);
  if (!mats || mats.mesh !== mesh){
    const J = poseJoints(pose, sk), M = poseBoneMatrices(pose, sk, fig3dScales(mesh, L.build || 0)), h = J.joints.hips, z = qRot(J.rot.hips, [0, 0, 1]), y = qRot(J.rot.hips, [0, 1, 0]);
    // 腰が真上・真下を向いている（寝ている）ときは、頭の向きから前を決める
    const f = v3unit(Math.hypot(z[0], z[2]) > .3 ? [z[0], 0, z[2]] : [-y[0] * Math.sign(z[1]), 0, -y[2] * Math.sign(z[1])]) || [0, 0, 1], r = [f[2], 0, -f[0]], under = [], rear = [];
    for (const p of mesh.parts){
      const leg = /UpperLeg$/.test(p.bone); if (!leg && !/^(hips|spine|chest)$/.test(p.bone)) continue;
      const o = 16 * FIG3D_BONES.findIndex(b => b[0] === p.bone), hip = J.joints[p.bone];
      for (let i = 0; i < p.pos.length; i += 3){
        const a = p.pos[i], b = p.pos[i + 1], c = p.pos[i + 2], q = [0, 1, 2].map(k => M[o + k] * a + M[o + 4 + k] * b + M[o + 8 + k] * c + M[o + 12 + k]), d = (q[0] - h[0]) * f[0] + (q[2] - h[2]) * f[2];
        if (p.bone === 'hips' || leg && Math.hypot(...v3sub(q, hip)) < .24) under.push(q[1]);
        if (!leg) rear.push([q[1], d]);
      }
    }
    under.sort((a, b) => a - b); const seat = (under[Math.floor(under.length * .02)] ?? h[1]) + (cloth ? -.008 : .004);
    const gap = rear.filter(([q]) => q > seat + .02 && q < seat + S.top - S.seat).map(([q, d]) => d - S.back + (q - seat) * S.lean);
    const at = fclamp((gap.length ? Math.min(...gap) : 0) - (cloth ? .02 : .006), -.13, .12);
    const floor = Math.max(Math.min(0, ...['leftFoot', 'rightFoot'].map(b => J.joints[b][1] - .09), ...['leftToe', 'rightToe'].map(b => J.tips[b][1] - .03)), seat - 1.1), legs = Math.max(.02, seat - (S.seat - S.under) - floor) / S.under;
    const mat = (k, up) => new Float32Array([r[0], 0, r[2], 0, 0, k, 0, 0, f[0], 0, f[2], 0, h[0] + f[0] * at, up, h[2] + f[2] * at, 1]);
    mats = { mesh, body:mat(1, seat - S.seat), legs:mat(legs, floor), o:[h[0] + f[0] * at, 0, h[2] + f[2] * at], f, r, seat, floor, back:S.back, front:S.front, lean:S.lean, half:S.half, top:S.top - S.seat };
    FIG_CHAIR_CACHE.set(key, mats); if (FIG_CHAIR_CACHE.size > 48) FIG_CHAIR_CACHE.delete(FIG_CHAIR_CACHE.keys().next().value);
  }
  return mats;
}
/** 椅子の部品（fig3dHeldProps と同じ形） */
export function figureChairParts(L, pose = figurePose(L), sk = fig3dFigure(L.model).skeleton){
  const C = figureChairPlace(L, pose, sk);
  return C ? FIG3D_STANDS.get('chair').parts.map(p => ({ key:'prop:chair:' + p.name, prop:'chair', accent:false, part:p, mat:C[p.name] || C.body })) : [];
}

/** 手に持つ 3D 小物の部品と行列（剣・花・本・カバン・盾。銃は 2D の絵のまま）。カバンは世界の真下（-y）に垂らす */
export function fig3dHeldProps(L, pose, sk){
  if (!L || !(L.props || []).length && !L.sway && !figureOwnSkirt(L) && L.chair !== 'solid') return [];
  pose = pose || figurePose(L); sk = sk || fig3dFigure(L.model).skeleton;
  const hide = figureHidden(L), J = poseJoints(pose, sk), fwd = poseCamera(pose.camera).fwd, out = [...figureChairParts(L, pose, sk), ...figureSwayParts(L, pose, sk)];
  for (const s of ['left', 'right']){
    if (hide.includes(s + 'LowerArm')) continue;
    const H = figGrip(J, s);
    for (const k of FIG_PROP_ORDER){
      if (!(L.props || []).includes(k) || figHandOf(L, k) !== s) continue;
      const M = fig3dProp(k); if (!M) continue;
      let U, V, W, at = H.g;
      if (k === 'bag'){
        U = [0, -1, 0]; const hz = qRot(J.rot[s + 'LowerArm'], [0, 0, 1]);
        W = v3unit([hz[0], 0, hz[2]]) || [0, 0, 1]; V = v3cross(W, U);
      } else {
        const A = figPropAxes(J, k, s, figPropAngle(L, k), fwd);
        U = A.D; V = A.V; W = A.W; at = figPropOrigin(H, k, A);
      }
      const mat = new Float32Array([U[0], U[1], U[2], 0, V[0], V[1], V[2], 0, W[0], W[1], W[2], 0, at[0], at[1], at[2], 1]);
      for (const p of M.parts) out.push({ key:`prop:${k}:${p.name}`, prop:k, accent:p.name === 'accent', part:p, mat });
    }
  }
  return out;
}
const FIG_BODY_CACHE = new Map();
/** 人形の形の部品（figure3dDrawParts の返り値・写した座標）。同じ姿勢・人形・体型・外した部位・3Dの持ち物なら作り直さない */
export function figureBody(L, pose = figurePose(L)){
  const hide = figureHidden(L), hair = L.hair !== false, jointLines = L.jointLines !== false, held = (L.props || []).filter(k => fig3dProp(k));
  const key = JSON.stringify([L.model, L.build, L.face !== false, hair, jointLines, hide, pose.root, pose.bones, pose.camera,
    L.sway || null, L.chair === 'solid' && fig3dPackReady('chair'), held, held.map(k => [figHandOf(L, k), FIG_PROP_ANGLES[k] ? figurePropAngle(L, k) : null])]);
  let v = FIG_BODY_CACHE.get(key);
  if (!v){
    const mesh = fig3dFigure(L.model);
    v = figure3dDrawParts(mesh, pose, mesh.skeleton, { hide, face:L.face !== false, build:L.build || 0, hair, jointLines, props:fig3dHeldProps(L, pose, mesh.skeleton) });
    FIG_BODY_CACHE.set(key, v);
    if (FIG_BODY_CACHE.size > 48) FIG_BODY_CACHE.delete(FIG_BODY_CACHE.keys().next().value);
  }
  return v;
}
/** 床のグリッドと地平線。人形のカメラで足元の平面（高さ 0）を写す。グリッドは 0.5m ごとで、足元から前後左右 30m まで。
    返り値 {lines:[[x0, y0, x1, y1]…], horizon}（コマの上の px。左向きの反転は描く側でする）。horizon は地平線の y（平行投影では null）。
    カメラが床より下なら、グリッドは描かない（床を裏から見ることになる） */
export function figureFloor(L, box){
  const V = figurePlacement(L, box), C = poseCamera(L.pose.camera), to = poseProjector(L.pose.camera), lines = [], z = p => v3dot(v3sub(p, C.eye), C.fwd) - .1;
  const at = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), pt = p => { const q = to(p); return [V.ox + q.x * V.k, V.oy + q.y * V.k]; };
  if (C.eye[1] > 0) for (let i = -60; i <= 60; i++) for (let [a, b] of [[[i / 2, 0, -30], [i / 2, 0, 30]], [[-30, 0, i / 2], [30, 0, i / 2]]]){
    // 遠近のある投影では、カメラのすぐ前（0.1m）より手前を切る
    const za = z(a), zb = z(b);
    if (C.fov > 0){ if (za < 0 && zb < 0) continue; if (za < 0) a = at(a, b, za / (za - zb)); else if (zb < 0) b = at(b, a, zb / (zb - za)); }
    lines.push([...pt(a), ...pt(b)]);
  }
  return { lines, horizon:C.fov > 0 ? V.oy + C.dist * C.fwd[1] / C.up[1] * V.k : null };
}
/** 人形のページ上の外接矩形（体の形。持ち物は数えない） */
export function figureBounds(L, box){
  const pose = figurePose(L), V = figurePlacement(L, box, pose);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of figureBody(L, pose)) if (!p.prop) for (let i = 0; i < p.fill.length; i += 2){
    const x = p.fill[i], y = p.fill[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!(x1 >= x0)) return { x:V.ax, y:V.ay, w:0, h:0 };
  let a = V.ox + x0 * V.k, b = V.ox + x1 * V.k;
  if (V.flip) [a, b] = [2 * V.ax - b, 2 * V.ax - a];
  return { x:a, y:V.oy + y0 * V.k, w:b - a, h:(y1 - y0) * V.k };
}
// 床（腰の真下の y=0 の点）のページの y と、腰の y の差（px）
const figFloorDrop = (L, box) => { const V = figurePlacement(L, box), f = poseProjector(L.pose.camera)([0, 0, 0]); return V.oy + f.y * V.k - V.ay; };
/** 床をコマの下端近くに置き、左右は体の中心をコマの中央にそろえる位置（x, y）。跳ぶ・座るなどは、root で腰を上げ下げしたまま置く */
export function figureGroundedOffset(L, box){
  const b = figureBounds({ ...L, x:0, y:0 }, box);
  return { x:Math.round(box.x + box.w / 2 - (b.x + b.w / 2)), y:Math.round(box.h / 2 - box.h * .04 - figFloorDrop(L, box)) };
}
/** 大きさ・カメラ・人形が変わっても、床の位置が動かない位置（x, y） */
export function figureKeepFeet(prev, next, box){
  return { x:next.x, y:Math.round(next.y + figFloorDrop(prev, box) - figFloorDrop(next, box)) };
}

/* ---- 組にした2体（人物どうしが重なる場面） ----
   組の2体は、カメラ・大きさ・位置・左右の向き・透明度・はみ出しが同じで、違うのは姿勢と腰の位置（pose.root）だけ。
   だから1つの3Dの場面とみなせて、腕は手前・胴は奥のような前後を、画素ごとの奥行きで決められる（描くのは画面の drawFigurePair） */
/** 組の相手の層（見えていなくても返す）。相手がちょうど1体でなければ null */
export function figurePartner(layers, L){
  if (!L || L.kind !== 'figure' || !L.pair) return null;
  const m = (layers || []).filter(x => x !== L && x.kind === 'figure' && x.pair === L.pair);
  return m.length === 1 ? m[0] : null;
}
const FIG_PAIR_SAME = ['scale', 'x', 'y', 'facing', 'opacity', 'clip'];
/** 相手 M を L に合わせるときに変わる項目（置き場所とカメラ） */
export const figurePairFollow = (L, M) => ({ ...Object.fromEntries(FIG_PAIR_SAME.map(k => [k, L[k]])), pose:{ ...M.pose, camera:structuredClone(L.pose.camera) } });
/** 2体を1つの場面として描けるか（コマ撮りの途中で、カメラや位置がずれていれば別々に描く） */
export const figurePairReady = (A, B) => FIG_PAIR_SAME.every(k => A[k] === B[k]) && ['yaw', 'pitch', 'fov'].every(k => A.pose.camera[k] === B.pose.camera[k]);
const figRound = n => Math.round(n * 10) / 10;
/** next の大きさと位置を、prev と同じ縮尺・同じ原点に見えるように直す（組にする・外すときは、縮尺の基準の人形が変わるため） */
function figureRepin(prev, next, box){
  const a = figurePlacement(prev, box);
  next.scale = fclamp(next.scale * a.k / figurePlacement(next, box).k, FIG_SCALE_MIN, FIG_SCALE_MAX);
  const b = figurePlacement(next, box);
  next.x += a.ox - b.ox; next.y += a.oy - b.oy;
  return next;
}
/** 床の上で（縦軸のまわりに）deg 度回し、[x, y, z] だけ動かした姿勢 */
function poseTurn(pose, rest, deg, move = [0, 0, 0]){
  const q = quatAxisAngle([0, 1, 0], deg), at = qRot(q, v3add(rest, pose.root.position)), lim = POSE_RANGES.root;
  return { ...pose, bones:{ ...pose.bones, hips:qStore(qMul(q, pose.bones.hips || Q_ID)) }, root:{ position:v3sub(v3add(at, move), rest).map(v => +fclamp(v, -lim, lim).toFixed(6)) } };
}
/** 見た目を保ったまま、左右の向き（facing）を反対にした層。持つ手と外した部位も入れ替える */
function figureUnflip(L){
  const o = { left:'right', right:'left', both:'both' }, pose = poseMirror(L.pose), hands = {};
  pose.camera = { ...pose.camera, yaw:-pose.camera.yaw }; delete pose.camera.preset;
  for (const k of L.props || []) if (FIG_PROP_HAND[k]) hands[k] = o[(L.propHands || {})[k] || FIG_PROP_HAND[k]];
  const r = normalizeFigure({ pose, facing:o[L.facing], propHands:hands, missing:(L.missing || []).map(p => p.replace(/^(left|right)/, s => o[s])) }, L);
  return r.ok ? r.layer : L;
}
/** M を L の組に入れる。返り値 {a, b}（L と M の新しい層）。見えている位置と向きはなるべく保つ。
    カメラと大きさは L に合わせ、M の左右・上下のずれは腰の位置で持つ。近くにいる2体は、上の層（front）の側を手前に離す */
export function figurePairJoin(L, M, box, pair, front = true){
  const a = figureRepin(L, { ...structuredClone(L), pair }, box);
  let b = structuredClone(M); if (b.facing !== a.facing) b = figureUnflip(b);
  const rest = fig3dFigure(b.model).skeleton.rest.hips, V0 = figurePlacement(b, box), to0 = poseProjector(b.pose.camera), under = p => [rest[0] + p.root.position[0], 0, rest[2] + p.root.position[2]], was = to0(under(b.pose));   // 腰の真下の床の点
  const c0 = b.pose.camera.yaw, turned = poseTurn(b.pose, rest, a.pose.camera.yaw - c0);
  b.pair = pair; b.pose = turned; Object.assign(b, figurePairFollow(a, b));
  const V = figurePlacement(a, box), C = poseCamera(a.pose.camera), now = poseProjector(a.pose.camera)(under(b.pose));
  const dx = ((V0.ox + was.x * V0.k) - (V.ox + now.x * V.k)) / V.k, dy = ((V0.oy + was.y * V0.k) - (V.oy + now.y * V.k)) / V.k;
  const f = v3unit([C.fwd[0], 0, C.fwd[2]]) || [0, 0, -1], hipsA = poseJoints(a.pose, fig3dFigure(a.model).skeleton).joints.hips;
  const side = v3dot(v3sub(v3add(v3add(rest, b.pose.root.position), C.right.map(v => v * dx)), hipsA), C.right);
  const gap = Math.abs(side) < .4 ? (front ? -.25 : .25) : 0;
  b.pose = poseTurn(b.pose, rest, 0, [0, 1, 2].map(i => C.right[i] * dx + (i === 1 ? -dy : 0) + f[i] * gap));
  return { a, b };
}
/** 組から外した層。見えている位置を保つ（横と奥行きのずれは、層の位置に移す） */
export function figurePairLeave(L, box){
  const V = figurePlacement(L, box), to = poseProjector(L.pose.camera), rest = fig3dFigure(L.model).skeleton.rest.hips, p = L.pose.root.position;
  const was = to(v3add(rest, p)), now = to(v3add(rest, [0, p[1], 0])), next = structuredClone(L); delete next.pair;
  next.pose.root.position = [0, p[1], 0];
  next.x += (was.x - now.x) * V.k * (V.flip ? -1 : 1); next.y += (was.y - now.y) * V.k;
  const shifted = { ...L, x:next.x, y:next.y }; figureRepin(shifted, next, box);
  for (const k of ['scale', 'x', 'y']) next[k] = figRound(next[k]);
  return next;
}
/** 組の人形に棚などの全身のポーズを当てるとき、立っている場所と体の向きを前の姿勢から引き継ぐ */
export function figurePairKeepStand(prev, next){
  const head = P => { const f = qRot(P.bones.hips || Q_ID, [0, 0, 1]); return Math.hypot(f[0], f[2]) > .3 ? Math.atan2(f[0], f[2]) * 180 / Math.PI : null; };
  const rest = fig3dFigure(next.model).skeleton.rest.hips, turned = poseTurn(next.pose, rest, (head(prev.pose) ?? 0) - (head(next.pose) ?? 0)), p = prev.pose.root.position;
  return { ...turned, root:{ position:[p[0], turned.root.position[1], p[2]] } };
}
/** 組の1体だけを、画面の上で (dx, dy) px 動かした姿勢。depth は奥へ動かす距離（m。負で手前） */
export function figurePairShift(L, box, dx = 0, dy = 0, depth = 0){
  const V = figurePlacement(L, box), C = poseCamera(L.pose.camera), f = v3unit([C.fwd[0], 0, C.fwd[2]]) || [0, 0, -1], x = dx / V.k * (V.flip ? -1 : 1);
  return poseTurn(L.pose, fig3dFigure(L.model).skeleton.rest.hips, 0, [0, 1, 2].map(i => C.right[i] * x + (i === 1 ? -dy / V.k : 0) + f[i] * depth));
}
// 点 p と線分 AB の距離
function segDist(p, A, B){
  const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy;
  const t = l2 ? fclamp(((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p[0] - A[0] - dx * t, p[1] - A[1] - dy * t);
}
/** pt（ページ座標）にある人形の部品（骨）を返す。重なっているときは、いちばん手前（奥行き z が小さい）部品。
    胸・腹・腰のように1つにまとめて描いている組は、クリックにいちばん近い関節の骨を返す。当たらなければ null */
export function figure3dPartAt(L, box, pt){
  const pose = figurePose(L), V = figurePlacement(L, box, pose);
  const x = V.flip ? 2 * V.ax - pt[0] : pt[0], y = pt[1];
  // 奥行きがほとんど同じとき（手と前腕など、部品が重なって面が並ぶ所）は、小さい部品を選ぶ。
  // 大きくないと手・足・首のような小さい部品が、いつも親の部品に取られて選べなくなる
  const area = part => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < part.fill.length; i += 2){ const a = part.fill[i], b = part.fill[i + 1]; if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b; }
    return (x1 - x0) * (y1 - y0); };
  const nearer = (part, best) => !best || part.z < best.z - 1e-3 || (Math.abs(part.z - best.z) <= 1e-3 && area(part) < area(best));
  let best = null;
  for (const part of figureBody(L, pose)){
    if (part.prop) continue;
    const f = part.fill;
    for (let i = 0; i < f.length; i += 6){
      const ax = V.ox + f[i] * V.k, ay = V.oy + f[i + 1] * V.k, bx = V.ox + f[i + 2] * V.k, by = V.oy + f[i + 3] * V.k, cx = V.ox + f[i + 4] * V.k, cy = V.oy + f[i + 5] * V.k;
      const s1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax), s2 = (cx - bx) * (y - by) - (cy - by) * (x - bx), s3 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
      if (((s1 <= 0 && s2 <= 0 && s3 <= 0) || (s1 >= 0 && s2 >= 0 && s3 >= 0)) && nearer(part, best)){ best = part; break; }
    }
  }
  if (!best) return null;
  if (best.bones.length === 1) return best.bone;
  const J = poseJoints(pose, fig3dFigure(L.model).skeleton), to = poseProjector(pose.camera);
  let bone = best.bones[0], dist = Infinity;
  for (const b of best.bones){
    const q = to(J.joints[b]), d = Math.hypot(V.ox + q.x * V.k - x, V.oy + q.y * V.k - y);
    if (d < dist){ dist = d; bone = b; }
  }
  return bone;
}

/** pt（ページ座標）が人形の体に当たるか。tol は当たりの余裕（px）。描いた三角形の上か、その縁から tol 以内 */
export function figureHit(L, box, pt, tol){
  const pose = figurePose(L), V = figurePlacement(L, box, pose);
  const p = [((V.flip ? 2 * V.ax - pt[0] : pt[0]) - V.ox) / V.k, (pt[1] - V.oy) / V.k], e = (tol || 0) / V.k;
  for (const part of figureBody(L, pose)){
    const f = part.fill;
    for (let i = 0; i < f.length; i += 6){
      const A = [f[i], f[i + 1]], B = [f[i + 2], f[i + 3]], C = [f[i + 4], f[i + 5]];
      const s1 = (B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]), s2 = (C[0] - B[0]) * (p[1] - B[1]) - (C[1] - B[1]) * (p[0] - B[0]), s3 = (A[0] - C[0]) * (p[1] - C[1]) - (A[1] - C[1]) * (p[0] - C[0]);
      if ((s1 <= 0 && s2 <= 0 && s3 <= 0) || (s1 >= 0 && s2 >= 0 && s3 >= 0)) return true;
      if (e > 0 && Math.min(segDist(p, A, B), segDist(p, B, C), segDist(p, C, A)) <= e) return true;
    }
  }
  return false;
}

/* ---- 持ち物・漫符・椅子の絵の部品 ----
   {t:'stroke', d, w, c}            … 線（丸い端）。c は色の役割 'ink' / 'paper' / 'accent'
   {t:'fill',   d, fill, c, w}      … 塗りと輪郭
   {t:'clip',   d, parts:[…]}       … d の内側だけに描く（頭の中の線）
   d は SVG のパス文字列（canvas では Path2D にそのまま渡せる）。座標はページ座標で、左右反転は描く側でかける */
const fp = n => (Math.round(n * 10) / 10).toString();
const fpt = p => fp(p[0]) + ' ' + fp(p[1]);
const circlePath = (c, r) => `M${fp(c[0] - r)} ${fp(c[1])}A${fp(r)} ${fp(r)} 0 1 0 ${fp(c[0] + r)} ${fp(c[1])}A${fp(r)} ${fp(r)} 0 1 0 ${fp(c[0] - r)} ${fp(c[1])}Z`;
const polyPath = pts => 'M' + pts.map(fpt).join('L') + 'Z';
/** 人形に重ねる2D絵の部品。{ back:[…]（椅子。体より奥）, props:[{ z, parts }]（2Dの銃のみ。ほかの5種は figureBody の3D部品として描く）, front:[…]（漫符） }。
    pose は描く姿勢（figurePose） */
export function figureExtras(L, box, pose = figurePose(L)){
  const V = figurePlacement(L, box, pose), sk = fig3dFigure(L.model).skeleton, to = poseProjector(pose.camera), J = poseJoints(pose, sk), C = poseCamera(pose.camera);
  const P = q => [V.ox + q.x * V.k, V.oy + q.y * V.k], T = p => P(to(p));
  const R = FIG_UNIT * V.k, sc = R / 30, LW = 3 * sc, hidden = figureHidden(L), back = [], front = [], props = [];
  if (L.chair && !(L.chair === 'solid' && figureChairReady())){   // 椅子の目安（破線）。椅子の形のファイルをまだ読めていないときも、これで描く。座面は腰の少し下、脚の先は床（足の低い方）まで
    const hp = T(v3add(J.joints.hips, [0, -.05, 0])), floor = Math.max(...['leftFoot', 'rightFoot'].map(b => T(J.joints[b])[1]), ...['leftToe', 'rightToe'].map(b => T(J.tips[b])[1]));
    back.push({ t:'stroke', d:`M${fp(hp[0] - R * 2.2)} ${fp(hp[1])}h${fp(R * 4.4)}M${fp(hp[0] - R * 1.8)} ${fp(hp[1])}V${fp(floor)}M${fp(hp[0] + R * 1.8)} ${fp(hp[1])}V${fp(floor)}`, w:LW, c:'ink', dash:[7 * sc, 6 * sc], butt:true });
  }
  if ((L.props || []).includes('gun')){   // 銃だけは 2D の絵のまま（ほかの5種は 3D の部品として描く）
    const s = figHandOf(L, 'gun');
    if (!hidden.includes(s + 'LowerArm')){
      const H = figGrip(J, s), c = T(H.g), A = figPropAxes(J, 'gun', s, figPropAngle(L, 'gun'), C.fwd), out = [];
      const poly = pts => out.push({ t:'fill', d:polyPath(pts.map(([u, v]) => T(figPropAt(H.g, A, u, v)))), fill:'paper', c:'ink', w:2.4 * sc });
      poly([[-.3, .1], [.2, .1], [.05, -.6], [-.42, -.6]]);
      poly([[-.35, .1], [1.55, .1], [1.55, .62], [-.35, .62]]);
      out.push({ t:'fill', d:circlePath(c, R * .3), fill:'paper', c:'ink', w:LW });
      props.push({ z:to(H.g).z - .02, parts:out });
    }
  }
  if (!hidden.includes('head') && (L.marks || []).length) figMarks(front, L.marks, J.rot.head, J.joints.head, to, C, P, sc);
  return { back, props:props.sort((a, b) => b.z - a.z), front };
}
/** 漫符。頭の真ん中・半径・傾き・顔の向きを3Dの頭から写し、2Dの人形と同じ絵を描く。
    後ろ姿では、頭の外に出る汗と驚きだけ描く */
function figMarks(out, marks, q, head, to, C, P, sc){
  const hc = v3add(head, qRot(q, [0, .1, .005])), c = P(to(hc)), r = Math.hypot(...[0, 1].map(i => P(to(v3add(hc, C.right.map(v => v * .1))))[i] - c[i]));
  const up = P(to(v3add(hc, qRot(q, [0, .1, 0])))), fw = qRot(q, [0, 0, 1]);
  const a = Math.atan2(up[0] - c[0], c[1] - up[1]), co = Math.cos(a), si = Math.sin(a);
  const Hs = (x, y) => fpt([c[0] + x * co - y * si, c[1] + x * si + y * co]);
  const yaw = v3dot(fw, C.right), sx = yaw >= 0 ? 1 : -1, p = -v3dot(fw, C.up), lw = Math.max(1.2 * sc, 1.8 * r / 30);
  const y0 = p * r * .55, fx = yaw * r * .78, fy = y0 + r * .1 * (1 - Math.abs(p) * .5);
  if (marks.includes('sweat')){
    const x = -sx * r * 1.25, yy = -r * .45;
    out.push({ t:'fill', d:`M${Hs(x, yy - r * .42)}C${Hs(x + r * .34, yy)} ${Hs(x + r * .24, yy + r * .34)} ${Hs(x, yy + r * .34)}C${Hs(x - r * .24, yy + r * .34)} ${Hs(x - r * .34, yy)} ${Hs(x, yy - r * .42)}Z`, fill:'paper', c:'ink', w:2 * sc });
  }
  if (marks.includes('surprise')) for (const ang of [-40, 0, 40]){ const d = fdir(180 + ang); out.push({ t:'stroke', d:`M${Hs(d[0] * r * 1.3, d[1] * r * 1.3)}L${Hs(d[0] * r * 1.8, d[1] * r * 1.8)}`, w:2.4 * sc, c:'ink' }); }
  if (v3dot(fw, C.fwd) > 0) return;   // 後ろ姿：顔の側の漫符は描かない
  const inner = [];
  if (marks.includes('gloom')) for (let i = -2; i <= 2; i++) inner.push({ t:'stroke', d:`M${Hs(fx + i * r * .2, -r)}L${Hs(fx + i * r * .2, y0 - r * .12)}`, w:lw, c:'ink' });
  if (marks.includes('blush')) for (let i = 0; i < 3; i++){ const bx = fx + sx * r * .18 + i * r * .13 - r * .18, by = fy + r * .32; inner.push({ t:'stroke', d:`M${Hs(bx, by + r * .1)}L${Hs(bx + r * .1, by - r * .1)}`, w:lw, c:'ink' }); }
  if (inner.length) out.push({ t:'clip', d:circlePath(c, r), parts:inner });
  if (marks.includes('anger')){
    const ox = -sx * r * .55, oy = -r * .55, k = r * .2;
    for (const [s1, s2] of [[1, 1], [1, -1], [-1, 1], [-1, -1]])
      out.push({ t:'stroke', d:`M${Hs(ox + s1 * k * .25, oy + s2 * k)}Q${Hs(ox + s1 * k * .3, oy + s2 * k * .3)} ${Hs(ox + s1 * k, oy + s2 * k * .25)}`, w:2.4 * sc, c:'accent' });
  }
}

// 持ち物の先（つまみ）の3Dの位置と、中心（figPropOrigin で描画と同じ基準）・向きの軸。a は層の [上下, 左右, ひねり]
function figPropTip3(L, k, J, fwd, a){
  const s = figHandOf(L, k), H = figGrip(J, s), A = figPropAxes(J, k, s, figPropAngle(L, k, a), fwd), at = figPropOrigin(H, k, A);
  return { at, A, tip:figPropAt(at, A, ...(FIG_PROP_ANGLES[k].tip || [1.5, 0])) };
}
// 持ち物の先（つまみ）を写したページ座標（左右反転の前）
function figPropTip(L, k, J, to, V, a){
  const q = to(figPropTip3(L, k, J, V.fwd, a).tip);
  return [V.ox + q.x * V.k, V.oy + q.y * V.k];
}
/** 持ち物の先（つまみ）の3Dの位置（描く姿勢で） */
export function figurePropWorld(L, k){
  const pose = figurePose(L);
  return figPropTip3(L, k, poseJoints(pose, fig3dFigure(L.model).skeleton), poseCamera(pose.camera).fwd, figurePropAngle(L, k)).tip;
}
/** 持ち物の先のつまみ（#167 の 2）のページ座標。キーは持ち物の名前。持っている持ち物だけで、持つ手（盾は前腕）を外していれば出さない */
export function figureHandles(L, box){
  const pose = figurePose(L), V = figurePlacement(L, box, pose), to = poseProjector(pose.camera), J = poseJoints(pose, fig3dFigure(L.model).skeleton), out = {};
  for (const k of Object.keys(FIG_PROP_ANGLES)){
    if (!(L.props || []).includes(k) || figureHidden(L).includes(figHandOf(L, k) + 'LowerArm')) continue;
    const [x, y] = figPropTip(L, k, J, to, V, figurePropAngle(L, k));
    out[k] = [V.flip ? 2 * V.ax - x : x, y];
  }
  return out;
}
/** 持ち物の先のつまみを pt（ページ座標）へ動かしたときの、その持ち物の向き {v, h, twist}（層の値。小数第1位まで）。
    先は、持つ手（盾は前腕の真ん中）を中心とする球の上を動く：カーソルの視線と球の交点へ先を向ける。交点は2つあるので、
    つまみ始めの向き from（[上下, 左右, ひねり]。省くと今の値）で先が手前にあれば手前、奥にあれば奥の側を選ぶ
    （途中の動きに左右されない。奥へ向けるにはカメラを回す）。視線が球から外れたら、球の輪郭の上で一番近い向き。
    先が軸から外れた持ち物（銃・本）は、絵の幅がカメラを向く分だけずれるので、写した先がカーソルに重なるよう数回詰める。
    持つ手の上では向きが決まらないので from のまま。持っていない持ち物は null */
export function figureDragProp(L, key, pt, box, from = figurePropAngle(L, key)){
  const g = FIG_PROP_ANGLES[key];
  if (!g || !Array.isArray(pt) || !pt.every(Number.isFinite) || !figureHandles(L, box)[key]) return null;
  const pose = figurePose(L), V = figurePlacement(L, box, pose), cam = poseCamera(pose.camera), to = poseProjector(pose.camera), J = poseJoints(pose, fig3dFigure(L.model).skeleton);
  const q = [V.flip ? 2 * V.ax - pt[0] : pt[0], pt[1]], T0 = figPropTip3(L, key, J, V.fwd, from), at = T0.at, c = to(at), [tu, tw] = g.tip || [1.5, 0];
  const out = a => ({ v:Math.round(fnorm(a[0]) * 10) / 10 || 0, h:Math.round(fclamp(a[1], -90, 90) * 10) / 10 || 0, twist:from[2] });
  if (Math.hypot(q[0] - (V.ox + c.x * V.k), q[1] - (V.oy + c.y * V.k)) < 1) return out(from);
  // カーソルの視線（遠近のある投影では目から、平行投影では画面の点から奥へ）
  const nx = (q[0] - V.ox) / V.k, ny = (q[1] - V.oy) / V.k, pers = cam.fov > 0, off = [0, 1, 2].map(i => cam.right[i] * nx - cam.up[i] * ny);
  const o = pers ? cam.eye : v3add(cam.eye, off), dir = v3unit(pers ? v3add(cam.fwd, off.map(x => x / cam.dist)) : cam.fwd);
  const R = Math.hypot(tu, tw) * FIG_UNIT, oc = v3sub(o, at), b = v3dot(oc, dir), disc = b * b - (v3dot(oc, oc) - R * R);
  const front = v3dot(v3sub(T0.tip, at), dir) < 0, P = v3add(o, dir.map(x => x * (disc >= 0 ? -b + (front ? -1 : 1) * Math.sqrt(disc) : -b)));
  // 先の向き e から、絵の u 軸 D（先が軸から外れていれば、今の絵の面の中で戻す）→ 上下・左右の角度
  const e = v3unit(v3sub(P, at)) || T0.A.D, n = v3unit(v3cross(T0.A.D, T0.A.V)), al = Math.atan2(tw, tu) * 180 / Math.PI;
  const D = key === 'book' ? e : al && n ? qRot(quatAxisAngle(n, -al), e) : e, { f, z } = T0.A, dz = fclamp(v3dot(D, z), -1, 1), D0 = v3unit(v3sub(D, z.map(x => x * dz)));
  let a = [D0 ? Math.atan2(v3dot(v3cross(f, D0), z), v3dot(f, D0)) * 180 / Math.PI - (key === 'book' ? 0 : g.base || 0) : from[0], Math.asin(dz) * 180 / Math.PI, from[2]];
  if (tw || key === 'shield'){
    const res = x => { const t = figPropTip(L, key, J, to, V, x); return [t[0] - q[0], t[1] - q[1]]; }, sq = r => r[0] * r[0] + r[1] * r[1];
    let r = res(a), lam = 1e-3;
    for (let it = 0; it < 12 && sq(r) > .01; it++){
      const d = .5, rv = res([a[0] + d, a[1], a[2]]), rh = res([a[0], a[1] + d, a[2]]), jv = [(rv[0] - r[0]) / d, (rv[1] - r[1]) / d], jh = [(rh[0] - r[0]) / d, (rh[1] - r[1]) / d];
      const A11 = jv[0] * jv[0] + jv[1] * jv[1], A12 = jv[0] * jh[0] + jv[1] * jh[1], A22 = jh[0] * jh[0] + jh[1] * jh[1], g1 = -(jv[0] * r[0] + jv[1] * r[1]), g2 = -(jh[0] * r[0] + jh[1] * r[1]);
      const m = lam * (A11 + A22) + 1e-9, det = (A11 + m) * (A22 + m) - A12 * A12, nx2 = [a[0] + ((A22 + m) * g1 - A12 * g2) / det, fclamp(a[1] + ((A11 + m) * g2 - A12 * g1) / det, -90, 90), a[2]], r2 = res(nx2);
      if (sq(r2) < sq(r)){ a = nx2; r = r2; lam /= 3; } else lam *= 10;
    }
  }
  return out(a);
}

/** 人形の層の値（状態・仕様の出力用）。id・kind を含み、配列と pose は複製する */
export function figureFields(L){
  const o = { id:L.id, kind:'figure' };
  for (const k of FIG_KEYS) if (L[k] !== undefined) o[k] = structuredClone(L[k]);
  return o;
}

/* =========================================================================
   操作録画とMP4書き出し（docs/design/motion-record.md）
   録るのは画面の映像ではなく、コマの形の動き（時刻と形）。動画はここから1コマずつ描き直して作る。
   ここには DOM に触れない部分を置く：記録ファイルの検査（§5-3）、時刻から形を引く（§6-1）、
   MP4 の組み立て（§6-2。H.264 への変換はブラウザの VideoEncoder、ここは容器だけ）
   ========================================================================= */
export const MOTION_FORMAT = 'komacut-motion';
export const MOTION_FORMAT_VERSION = 1;
export const MOTION_MAX_MS = 60000;   // 録画の上限（§3）
export const MOTION_FPS = 30;         // 書き出しのフレームレート（§6-1）
/* 記録ファイルの上限（§5-3 の4）。60秒を毎秒333回まで記録できる件数と、それを十分に収める大きさ */
export const MOTION_LIMITS = { maxBytes: 8 * 1024 * 1024, maxEvents: 20000, maxPanels: 64, maxPoints: 64,
  idMax: 128, coordMin: -2, coordMax: 3, sizeMax: 10000 };
const MOTION_KEYS = ['format', 'formatVersion', 'appVersion', 'pageId', 'panelIds', 'size', 'duration', 'initial', 'events'];
const MOTION_RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

/** 形の座標を丸める（正規化座標。1e-5 は 2160px の判型でも 0.03px 未満） */
export function motionRoundPoly(poly){
  return poly.map(pt => [Math.round(pt[0] * 1e5) / 1e5, Math.round(pt[1] * 1e5) / 1e5]);
}

/** 書き出すフレームの枚数（30fps。長さ0でも1枚） */
export function motionFrameCount(durationMs){
  return Math.max(1, Math.round(Math.max(0, durationMs) * MOTION_FPS / 1000));
}

/**
 * 記録ファイル（.komarec.json）の検査（§5-3）。値は評価せず、決まった形の値だけを通す。
 * 合格なら { ok:true, record }（検査済みの値から作り直した写し）、不合格なら { ok:false, code, message }。
 * 照合（ページ・コマの一覧・判型が今の作品と合うか）は作品を知る画面側で行う（§5-2）
 */
export function validateMotionRecord(d){
  const L = MOTION_LIMITS;
  const bad = (code, message) => ({ ok:false, code, message });
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const int = v => Number.isInteger(v);
  const idOk = v => typeof v === 'string' && v.length >= 1 && v.length <= L.idMax && !MOTION_RESERVED.has(v) && !/[\u0000-\u001f\u007f]/.test(v);
  const onlyKeys = (o, keys) => Object.keys(o).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(o, k));
  if (!isObj(d)) return bad('MOTION_BAD_FILE', '記録ファイルの形ではありません');
  if (!onlyKeys(d, MOTION_KEYS)) return bad('MOTION_BAD_FILE', '記録ファイルに決まった項目以外が含まれているか、項目が足りません');
  if (d.format !== MOTION_FORMAT) return bad('MOTION_BAD_FILE', '記録ファイルの形式ではありません');
  if (d.formatVersion !== MOTION_FORMAT_VERSION) return bad('MOTION_VERSION', `この版では読めない記録ファイルです（formatVersion ${String(d.formatVersion).slice(0, 20)}）`);
  if (typeof d.appVersion !== 'string' || !/^[0-9A-Za-z.+-]{1,64}$/.test(d.appVersion)) return bad('MOTION_BAD_FILE', 'appVersion が不正です');
  if (!idOk(d.pageId)) return bad('MOTION_BAD_FILE', 'pageId が不正です');
  if (!Array.isArray(d.panelIds) || d.panelIds.length < 1 || d.panelIds.length > L.maxPanels || !d.panelIds.every(idOk)
      || new Set(d.panelIds).size !== d.panelIds.length) return bad('MOTION_BAD_FILE', 'panelIds が不正です');
  if (!isObj(d.size) || !onlyKeys(d.size, ['w', 'h']) || ![d.size.w, d.size.h].every(v => int(v) && v >= 1 && v <= L.sizeMax))
    return bad('MOTION_BAD_FILE', 'size が不正です');
  if (!int(d.duration) || d.duration < 0 || d.duration > MOTION_MAX_MS) return bad('MOTION_LIMIT', `duration は 0〜${MOTION_MAX_MS} の整数です`);
  const polyOk = (p, n) => Array.isArray(p) && p.length >= 3 && p.length <= L.maxPoints && (n === undefined || p.length === n)
    && p.every(pt => Array.isArray(pt) && pt.length === 2 && pt.every(v => num(v) && v >= L.coordMin && v <= L.coordMax));
  const ids = new Set(d.panelIds);
  if (!isObj(d.initial) || !onlyKeys(d.initial, d.panelIds)) return bad('MOTION_BAD_FILE', 'initial のコマが panelIds と合いません');
  const initial = {}, points = {};
  for (const id of d.panelIds){
    if (!polyOk(d.initial[id])) return bad('MOTION_BAD_FILE', 'initial の形が不正です（座標は有限の数値）');
    initial[id] = d.initial[id].map(pt => [pt[0], pt[1]]);
    points[id] = d.initial[id].length;
  }
  if (!Array.isArray(d.events)) return bad('MOTION_BAD_FILE', 'events が配列ではありません');
  if (d.events.length > L.maxEvents) return bad('MOTION_LIMIT', `events は ${L.maxEvents} 件までです`);
  const events = [];
  let last = -1;
  for (const e of d.events){
    if (!isObj(e) || !onlyKeys(e, ['t', 'shapes'])) return bad('MOTION_BAD_FILE', 'events の項目が不正です');
    if (!int(e.t) || e.t < 0 || e.t > d.duration) return bad('MOTION_BAD_TIME', 'events の時刻は 0 以上 duration 以下の整数です');
    if (e.t <= last) return bad('MOTION_BAD_TIME', 'events の時刻が増えていません');
    last = e.t;
    if (!isObj(e.shapes)) return bad('MOTION_BAD_FILE', 'shapes が不正です');
    const keys = Object.keys(e.shapes);
    if (!keys.length || !keys.every(k => ids.has(k))) return bad('MOTION_BAD_FILE', 'shapes のコマが panelIds にありません');
    const shapes = {};
    for (const k of keys){
      if (!polyOk(e.shapes[k], points[k])) return bad('MOTION_BAD_FILE', 'shapes の形が不正です（座標は有限の数値）');
      shapes[k] = e.shapes[k].map(pt => [pt[0], pt[1]]);
    }
    events.push({ t:e.t, shapes });
  }
  return { ok:true, record:{ format:MOTION_FORMAT, formatVersion:MOTION_FORMAT_VERSION, appVersion:d.appVersion,
    pageId:d.pageId, panelIds:d.panelIds.slice(), size:{ w:d.size.w, h:d.size.h }, duration:d.duration, initial, events } };
}

/** 記録ファイルの文字列を読む。JSON.parse で読むだけで、中の値は実行・評価しない（§5-3 の1） */
export function parseMotionRecordText(text){
  if (typeof text !== 'string') return { ok:false, code:'MOTION_BAD_FILE', message:'記録ファイルを読めません' };
  // 文字数は UTF-8 の大きさ以下なので、先に文字数で断ってから正確な大きさを測る
  if (text.length > MOTION_LIMITS.maxBytes || new TextEncoder().encode(text).length > MOTION_LIMITS.maxBytes)
    return { ok:false, code:'MOTION_LIMIT', message:`記録ファイルが大きすぎます（${MOTION_LIMITS.maxBytes / 1048576}MB まで）` };
  let d;
  try { d = JSON.parse(text); } catch (_) { return { ok:false, code:'MOTION_BAD_FILE', message:'記録ファイルが JSON として読めません' }; }
  return validateMotionRecord(d);
}

/**
 * 時刻から形を引く（§6-1。補間しない：その時刻以前で最後に記録された形）。
 * 時刻を増やしながら呼ぶと先へ進むだけで済む。戻したときは最初から数え直す。
 * at(t) は コマid → 形 の Map を返す（中身は記録と共有。書き換えないこと）
 */
export function motionPlayer(rec){
  let idx = 0, lastT = -Infinity, cur = null;
  const reset = () => { idx = 0; lastT = -Infinity; cur = new Map(Object.entries(rec.initial)); };
  reset();
  return {
    at(t){
      if (t < lastT) reset();
      while (idx < rec.events.length && rec.events[idx].t <= t){
        for (const [id, poly] of Object.entries(rec.events[idx].shapes)) cur.set(id, poly);
        idx++;
      }
      lastT = t;
      return cur;
    }
  };
}

/**
 * MP4（H.264・音声なし）の容器を組み立てる。符号化はブラウザの VideoEncoder が済ませたものを受け取る。
 *   samples: 復号順の [{ data:Uint8Array（長さ前置きのNAL単位）, key:boolean, pts:number（表示順の番号） }]
 *   avcC: デコーダ設定（AVCDecoderConfigurationRecord。VideoEncoder の decoderConfig.description）
 * moov を mdat の前に置く（読み込みながら再生できる形。SNS への投稿向け）。
 * 表示順と復号順がずれる（B フレーム）ときだけ ctts（版1・符号付き）を書く
 */
export function buildMp4({ width, height, fps = MOTION_FPS, samples, avcC }){
  if (!Array.isArray(samples) || !samples.length) throw new Error('MP4 に入れるフレームがありません');
  const ts = fps * 1000, delta = 1000;        // 1フレーム＝1000（時間の単位は 1/30000 秒）
  const n = samples.length;
  const enc = new TextEncoder();
  const u16 = v => [(v >>> 8) & 255, v & 255];
  const u32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const str = s => [...enc.encode(s)];
  const box = (type, ...parts) => {
    const body = parts.map(p => p instanceof Uint8Array ? p : Uint8Array.from(p));
    const size = 8 + body.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(size);
    out.set(u32(size), 0); out.set(str(type), 4);
    let o = 8; for (const p of body){ out.set(p, o); o += p.length; }
    return out;
  };
  const full = (type, version, flags, ...parts) => box(type, [version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255], ...parts);
  const matrix = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].flatMap(u32);
  const mediaDur = n * delta, movieDur = Math.round(n * 1000 / fps);
  const avcCBytes = avcC instanceof Uint8Array ? avcC : new Uint8Array(avcC);
  const ctsList = samples.map((s, i) => ((s.pts ?? i) - i) * delta);
  const needCtts = ctsList.some(v => v !== 0);
  const sizes = samples.map(s => s.data.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const moov = off => box('moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDur), u32(0x00010000), u16(0x0100), new Uint8Array(10), matrix, new Uint8Array(24), u32(2)),
    box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDur), new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), matrix, u32(width * 65536), u32(height * 65536)),
      box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(ts), u32(mediaDur), u16(0x55c4), u16(0)),   // 言語 'und'
        full('hdlr', 0, 0, u32(0), str('vide'), new Uint8Array(12), str('VideoHandler'), [0]),
        box('minf',
          full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl',
            full('stsd', 0, 0, u32(1),
              box('avc1', new Uint8Array(6), u16(1), u16(0), u16(0), new Uint8Array(12), u16(width), u16(height),
                u32(0x00480000), u32(0x00480000), u32(0), u16(1), new Uint8Array(32), u16(0x0018), u16(0xffff),
                box('avcC', avcCBytes))),
            full('stts', 0, 0, u32(1), u32(n), u32(delta)),
            ...(needCtts ? [full('ctts', 1, 0, u32(n), ctsList.flatMap(v => [...u32(1), ...u32(v >>> 0)]))] : []),
            full('stss', 0, 0, u32(samples.filter(s => s.key).length), samples.flatMap((s, i) => s.key ? u32(i + 1) : [])),
            full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1)),
            full('stsz', 0, 0, u32(0), u32(n), sizes.flatMap(u32)),
            full('stco', 0, 0, u32(1), u32(off)))))));
  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'));
  const moovLen = moov(0).length;
  const dataStart = ftyp.length + moovLen + 8;
  if (dataStart + total > 0xffffffff) throw new Error('MP4 が大きすぎます');
  const out = new Uint8Array(dataStart + total);
  out.set(ftyp, 0);
  out.set(moov(dataStart), ftyp.length);
  out.set(u32(8 + total), ftyp.length + moovLen); out.set(str('mdat'), ftyp.length + moovLen + 4);
  let o = dataStart;
  for (const s of samples){ out.set(s.data, o); o += s.data.length; }
  return out;
}

/**
 * H.264 の符号化の指定（codec 文字列）の候補。判型の大きさから必要な水準（level）を決め、
 * 高い画質の段（High → Main → Baseline）から順に並べる。どれが使えるかはブラウザに問う
 */
export function mp4CodecCandidates(width, height, fps = MOTION_FPS){
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  // 水準ごとの上限（1フレームのマクロブロック数・毎秒の数）。H.264 規格の表 A-1
  const levels = [[0x1f, 3600, 108000], [0x20, 5120, 216000], [0x28, 8192, 245760], [0x2a, 8704, 522240],
    [0x32, 22080, 589824], [0x33, 36864, 983040], [0x34, 36864, 2073600]];
  const lv = (levels.find(([, f, s]) => mbs <= f && mbs * fps <= s) || levels[levels.length - 1])[0];
  const hex = v => v.toString(16).padStart(2, '0');
  return ['6400', '4d00', '42e0', '4200'].map(p => `avc1.${p}${hex(lv)}`);
}

/* ===== シナリオ（ストーリーの文書とページ割り表）。仕様は docs/scenario/design.md。ここは検査・見出し・指紋・状態・段取りだけで、作品には触れない ===== */
export const SCENARIO_LIMITS = { story:50000, summary:400, rows:200, panels:9 };
const SCN_FP = /^[0-9a-f]{8}$/, SCN_KEYS = ['pageId', 'summary', 'panels', 'template', 'status', 'page', 'row'];   // 後ろの3つは state が返す読み取り専用（捨てる）
const scnBad = (code, message, hint) => ({ ok:false, code, message, hint });

/** ストーリーの見出し（行頭の # が1〜3個＋空白＋名前。全角の ＃ と全角の空白も同じ）を、上から順に返す。
 *  返り値 [{level, title, under, nth, line(1始まり), start, end}]。under は上の段の見出しの名前（外側から）。nth は、同じ段・同じ名前・同じ under の中で何番目か（0始まり）。
 *  start〜end は見出しの範囲（その行から、同じ段か上の段の次の見出しの直前まで。文字の位置）。# が4つ以上の行・名前の無い行は、ふつうの文 */
export function scenarioToc(story){
  const text = String(story || ''), out = [], seen = new Map(), up = [];   // up[段] は、今その段で開いている見出しの名前
  let pos = 0;
  text.split('\n').forEach((ln, i) => {
    const m = /^([#＃]{1,3})[ 　]+(\S.*?)\s*$/.exec(ln);
    if (m){
      const level = m[1].length, under = up.slice(1, level).filter(x => x != null), key = JSON.stringify([level, under, m[2]]), nth = seen.get(key) || 0;
      seen.set(key, nth + 1);
      up.length = level; up[level] = m[2];
      out.push({ level, title:m[2], under, nth, line:i + 1, start:pos, end:text.length });
    }
    pos += ln.length + 1;
  });
  // 後ろから見て、段ごとに「次に来る、その段以上の見出し」の位置を持つ
  for (let k = out.length - 1, next = [0, text.length, text.length, text.length]; k >= 0; k--){
    const h = out[k];
    h.end = next[h.level];
    for (let l = h.level; l <= 3; l++) next[l] = h.start;
  }
  return out;
}

/** 描く範囲（{level, title, under, nth}）が指す見出しの、目次での位置。見つからなければ -1。
 *  上の段の見出しの名前（under）も比べるので、章ごとに「第1話」があっても取り違えない */
export const scenarioScopeAt = (toc, scope) => toc.findIndex(h => h.level === scope.level && h.title === scope.title && h.nth === scope.nth && h.under.join('\n') === scope.under.join('\n'));
/** 見出し（か、同じ形の入力）から、保存する形の描く範囲を作る */
export const scenarioScopeOf = h => ({ level:h.level, title:h.title, under:h.under, nth:h.nth });

/** ストーリーを書き換えたあとの描く範囲。見出しの数と段の並びが前と同じなら、同じ位置の見出しへ付いていく（その見出しや上の見出しの名前を書き換えても追える）。
 *  数や並びが変わったときは、元の値のまま（同じ段・名前・上の見出し・番目の見出しがあればそれを指し、
 *  無ければ見つからない扱い。黙って別の場所や文書全体を指さない） */
export function scenarioScopeFollow(scope, before, after){
  if (!scope) return null;
  const a = scenarioToc(before), b = scenarioToc(after), k = scenarioScopeAt(a, scope);
  if (k < 0 || a.length !== b.length || a.some((h, i) => h.level !== b[i].level)) return scope;
  return scenarioScopeOf(b[k]);
}

/** 行を1つ上（by:-1）か下（by:1）へ動かす段取り。隣の行と入れ替え、両方にページがあれば、その2ページの位置も入れ替える（swap）。
 *  返り値 {ok:true, pages:[行…], swap:[ページid, ページid]|null} */
export function scenarioMovePlan(scn, pageIds, move){
  const table = (scn && scn.pages) || [], m = move || {}, i = m.row - 1, j = i + m.by;
  if (!Number.isInteger(m.row) || (m.by !== 1 && m.by !== -1) || !table[i] || !table[j])
    return scnBad('BAD_MOVE', 'move は {row:行番号, by:-1 か 1} です（表の外へは動かせません）', 'applyPlan {action:"scenario", move:{row:2, by:-1}}（2行目を1つ上へ）');
  const pages = table.slice(), has = r => pageIds.includes(r.pageId);
  [pages[i], pages[j]] = [pages[j], pages[i]];
  return { ok:true, pages, swap:has(table[i]) && has(table[j]) ? [table[i].pageId, table[j].pageId] : null };
}

/** そのページ形式・コマ数のコマ割り（id を省くと既定）。無ければ null */
export function scenarioTemplate(shape, panels, id){
  const list = templatesForShape(shape).filter(t => t.panels.length === panels);
  return (id ? list.find(t => t.id === id) : list[0]) || null;
}

/* 1行の検査。seen は結び済みのページ。prev は指紋（madeFrom・madeContent）の出どころ（opt.marks なら行そのもの） */
function scnRow(r, at, opt, ids, seen, prev){
  const L = SCENARIO_LIMITS;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return scnBad('BAD_SCENARIO', `${at} はオブジェクトです`);
  const k = Object.keys(r).find(x => !SCN_KEYS.includes(x) && !(opt.marks && /^made(From|Content)$/.test(x)));
  if (k) return scnBad('BAD_SCENARIO', `${at}: ${k} は指定できません`, 'pageId / summary / panels / template');
  if (!Number.isInteger(r.panels) || r.panels < 1 || r.panels > L.panels) return scnBad('BAD_PANELS', `${at}: panels は 1〜${L.panels} の整数です`);
  const row = { pageId:null, summary:r.summary === undefined ? '' : r.summary, panels:r.panels };
  if (typeof row.summary !== 'string' || row.summary.length > L.summary) return scnBad('BAD_SUMMARY', `${at}: summary は ${L.summary} 文字までの文字列です`);
  if (r.template != null && r.template !== ''){
    const t = scenarioTemplate(opt.shape, r.panels, r.template);
    if (!t) return scnBad('BAD_TEMPLATE', `${at}: ${r.panels} コマに使えないコマ割りです`, 'templates で確かめるか、template を省いてください');
    row.template = t.id;
  }
  if (r.pageId != null){
    if (seen.has(r.pageId)) return scnBad('DUP_PAGE', `${at}: 同じページを2つの行に結べません`);
    if (!ids.has(r.pageId)) return scnBad('PAGE_NOT_FOUND', `${at}: ページが見つかりません`, 'state でページの id を確かめてください');
    row.pageId = r.pageId;
    const m = opt.marks ? r : prev.get(r.pageId);
    if (m && (m.madeFrom !== undefined || m.madeContent !== undefined)){
      if (!SCN_FP.test(m.madeFrom) || !SCN_FP.test(m.madeContent)) return scnBad('BAD_SCENARIO', `${at}: madeFrom・madeContent が不正です`);
      row.madeFrom = m.madeFrom; row.madeContent = m.madeContent;
    }
  }
  return { ok:true, row };
}

/** シナリオの検査と正規化。入力は書き換えない。返り値 {ok:true, scenario}（文章も行も無ければ null）／{ok:false, code, message, hint}
 *  opt: shape／pageIds（今あるページ）／marks（指紋を入力から受け取る：保存データ・仕様）／prev（今のシナリオ。同じページの行から指紋を引き継ぐ）
 *       ／lenient（保存データ用：長すぎる文章は切り、直せない行は捨て、無いページへの結びは外す。作品を開けなくしない） */
export function normalizeScenario(input, opt = {}){
  const L = SCENARIO_LIMITS, soft = !!opt.lenient;
  if (input == null) return { ok:true, scenario:null };
  const o = (typeof input === 'object' && !Array.isArray(input)) ? input : null;
  let story = o && o.story !== undefined ? o.story : '', src = o && o.pages !== undefined ? o.pages : [];
  if (soft){ story = typeof story === 'string' ? story.slice(0, L.story) : ''; src = Array.isArray(src) ? src.slice(0, L.rows) : []; }
  else if (!o || !Array.isArray(src) || src.length > L.rows) return scnBad('BAD_SCENARIO', `scenario は {story, pages:[…]} です（${L.rows} 行まで）`);
  else if (typeof story !== 'string' || story.length > L.story) return scnBad('BAD_STORY', `story は ${L.story} 文字までの文字列です`);
  const ids = new Set(opt.pageIds || []), seen = new Set(), pages = [];
  const prev = new Map(((opt.prev && opt.prev.pages) || []).map(r => [r.pageId, r]));
  for (let i = 0; i < src.length; i++){
    let r = scnRow(src[i], `pages[${i}]`, opt, ids, seen, prev);
    if (!r.ok && soft && src[i] && src[i].pageId != null) r = scnRow({ ...src[i], pageId:null }, '', opt, ids, seen, prev);
    if (!r.ok){ if (soft) continue; return r; }
    if (r.row.pageId) seen.add(r.row.pageId);
    pages.push(r.row);
  }
  // 描く範囲。形のおかしいものは、保存データなら外し、命令なら断る
  let scope = o && o.scope != null ? o.scope : null;
  if (scope && !(typeof scope === 'object' && [1, 2, 3].includes(scope.level) && typeof scope.title === 'string' && scope.title && Number.isInteger(scope.nth) && scope.nth >= 0 &&
      Array.isArray(scope.under) && scope.under.length < scope.level && scope.under.every(x => typeof x === 'string' && x))){
    if (!soft) return scnBad('BAD_SCOPE', 'scope は {level:1〜3, title, under:[上の見出しの名前], nth} です');
    scope = null;
  }
  // あらすじ（S3）。保存データ・仕様からは受け取り（形が違えば、保存データなら外し、仕様なら断る）、命令では今のものを引き継ぐ。古いかは使うときに指紋で見る
  let syn = opt.marks && o && o.synopsis !== undefined ? o.synopsis : opt.prev && opt.prev.synopsis;
  if (syn != null && !(typeof syn === 'object' && typeof syn.text === 'string' && syn.text && syn.text.length <= SCENARIO_AI.synopsis && SCN_FP.test(syn.from))){
    if (!soft && opt.marks && o && o.synopsis !== undefined) return scnBad('BAD_SCENARIO', `synopsis は {text（${SCENARIO_AI.synopsis} 文字まで）, from（指紋）} です`);
    syn = null;
  }
  return { ok:true, scenario:(story || pages.length) ? { story, pages, ...(scope ? { scope:scenarioScopeOf(scope) } : {}), ...(syn ? { synopsis:{ text:syn.text, from:syn.from } } : {}) } : null };
}

/** 行（要約・コマ数・コマ割り）の指紋。作ったときと違えば「表を直した」 */
export const scenarioRowKey = r => fingerprintStr(JSON.stringify([r.summary, r.panels, r.template || '']));

/** ページの中身（コマ割り・ト書き・台詞）の指紋。作ったときと違えば「手で直した」。吹き出しの並び順には左右されない */
export function scenarioContentKey(pg){
  return fingerprintStr(JSON.stringify([pg.tpl, pg.panels.map(p => p.intent ? [p.prompt || '', p.intent] : p.prompt || ''),   // 演出意図を手で直しても「手で書いた」（docs/intent/design.md §8）
    (pg.objects || []).map(o => JSON.stringify([o.panel == null ? -1 : o.panel, o.type, o.text || ''])).sort()]));
}

/** 中身が空のページか（どのコマにも層・ト書き・人物が無く、吹き出しもページの層も無い） */
export function scenarioPageEmpty(pg){
  return !((pg.objects || []).length || (pg.pageLayers || []).length ||
    pg.panels.some(p => (p.layers || []).length || String(p.prompt || '').trim() || (p.cast || []).length));
}

/** 行の状態：none ト書き・台詞はまだ（ページが無い行もこれ）／made 組み立て済み／edited 表を直した／hand 手で書いた。pg は結んでいるページ（無ければ null） */
export function scenarioRowStatus(row, pg){
  if (!pg) return 'none';
  if (!row.madeFrom) return scenarioPageEmpty(pg) ? 'none' : 'hand';   // 中身のあるページを結んだだけ
  if (row.madeContent !== scenarioContentKey(pg)) return 'hand';
  return row.madeFrom === scenarioRowKey(row) ? 'made' : 'edited';
}

/** 「表からページを作る」の段取り。rows は1始まりの行番号（省くと全部）。
 *  空でまだ結んでいないページを前から順に行へ結び（bind）、足りなければ足す（add）。結んである空のページは行と違うときだけ当て直す（retpl／同じなら same）。
 *  中身のあるページは変えない（keep）。
 *  新しく結ぶページは、行の並びに合う位置に置く：足すページは、前にある行のうちページのあるいちばん近い行のページのすぐ後ろ（無ければ、後ろのいちばん近い行のページのすぐ前。
 *  どちらも無ければ最後）。結ぶ空のページは、行の並びと食い違うときだけ同じ決まりの場所へ動かす。
 *  返り値 {ok:true, ops:[{row(0始まり), kind, pageId?, template?}], kept:[結ばずに残したページの id], order:[ページの並び。足すページは '+行(0始まり)']} */
export function scenarioLayoutPlan(scn, pages, shape, rows){
  const table = (scn && scn.pages) || [];
  if (!table.length) return scnBad('NO_SCENARIO', 'ページ割り表がありません', 'applyPlan {action:"scenario", pages:[{summary, panels}]}');
  if (rows !== undefined && (!Array.isArray(rows) || !rows.length || rows.some(n => !Number.isInteger(n) || n < 1 || n > table.length) || new Set(rows).size !== rows.length))
    return scnBad('BAD_ROWS', `rows は 1〜${table.length} の行番号の配列です（重複なし）`);
  const byId = new Map(pages.map(pg => [pg.id, pg]));
  const used = new Set(table.map(r => r.pageId).filter(id => byId.has(id)));
  const pool = pages.filter(pg => !used.has(pg.id) && scenarioPageEmpty(pg));
  const ops = [], missing = [];
  table.forEach((r, i) => {
    if (rows && !rows.includes(i + 1)) return;
    const fits = q => q.panels.length === r.panels && (!r.template || q.tpl === r.template);
    const pick = () => { const t = scenarioTemplate(shape, r.panels, r.template); if (!t) missing.push(i + 1); return t && t.id; };
    const pg = byId.get(r.pageId), q = pg || pool.shift();
    if (!q) ops.push({ row:i, kind:'add', template:pick() });
    else if (!scenarioPageEmpty(q)) ops.push({ row:i, kind:'keep', pageId:q.id });
    else ops.push({ row:i, kind:fits(q) ? (pg ? 'same' : 'bind') : (pg ? 'retpl' : 'bind'), pageId:q.id, ...(fits(q) ? {} : { template:pick() }) });
    if (q) used.add(q.id);
  });
  if (missing.length) return scnBad('NO_TEMPLATE', `このページ形式に、そのコマ数のコマ割りがありません（行 ${missing.join(', ')}）`,
    `使えるコマ数: ${[...new Set(templatesForShape(shape).map(t => t.panels.length))].sort((a, b) => a - b).join(' / ')}`);
  const order = pages.map(pg => pg.id), at = table.map(r => (byId.has(r.pageId) ? r.pageId : null));
  for (const o of ops){
    if (o.kind !== 'add' && o.kind !== 'bind') continue;
    const id = o.pageId || '+' + o.row;
    const near = step => { for (let i = o.row + step; i >= 0 && i < at.length; i += step) if (at[i]) return at[i]; return null; };
    const prev = near(-1), next = near(1), p = order.indexOf(id), lo = prev ? order.indexOf(prev) : -1, hi = next ? order.indexOf(next) : Infinity;
    if (p < 0 || p < lo || (p > hi && hi > lo)){
      if (p >= 0) order.splice(p, 1);
      order.splice(prev ? order.indexOf(prev) + 1 : next ? order.indexOf(next) : order.length, 0, id);
    }
    at[o.row] = id;
  }
  return { ok:true, ops, kept:pages.filter(pg => !used.has(pg.id)).map(pg => pg.id), order };
}

/* ===== シナリオの AI（S3。docs/scenario/design.md §10）。ここは文の切り出し・検査・指示文だけで、AI は呼ばない ===== */
/** chunk：描く範囲と、1回で渡す背景の上限（文字）。synopsis：あらすじの上限（文字） */
export const SCENARIO_AI = { chunk:20000, synopsis:2000 };

/** 描く範囲の文と、その外の文（前・後）。範囲が無ければ文書全体が範囲。
 *  返り値 {ok:true, text, before, after}／{ok:false, code:SCOPE_NOT_FOUND|SCOPE_TOO_LONG} */
export function scenarioScopeText(scn){
  const story = (scn && scn.story) || '';
  let a = 0, b = story.length;
  if (scn && scn.scope){
    const h = scenarioToc(story)[scenarioScopeAt(scenarioToc(story), scn.scope)];
    if (!h) return scnBad('SCOPE_NOT_FOUND', `描く範囲の見出し「${scn.scope.title}」が見つかりません`, 'applyPlan {action:"scenario", scope:目次の番号} で選び直してください');
    a = h.start; b = h.end;
  }
  if (b - a > SCENARIO_AI.chunk) return scnBad('SCOPE_TOO_LONG', `描く範囲が長すぎます（${b - a} 文字。${SCENARIO_AI.chunk} 文字まで）`, '見出しで区切って、範囲を狭めてください');
  return { ok:true, text:story.slice(a, b), before:story.slice(0, a), after:story.slice(b) };
}

/** 文を limit 文字以内のかたまりに分ける。見出しの区切りでまとめ、1つの見出しの中が長すぎれば行で、1行が長すぎれば文字で分ける */
export function scenarioChunks(text, limit = SCENARIO_AI.chunk){
  const out = [], secs = String(text || '').split(/\n(?=[#＃]{1,3}[ 　])/).map((x, i, a) => i < a.length - 1 ? x + '\n' : x);
  let cur = '';
  const push = piece => { if (cur.length + piece.length > limit && cur){ out.push(cur); cur = ''; } cur += piece; };
  for (const sec of secs){
    if (sec.length <= limit){ push(sec); continue; }
    for (const ln of sec.split(/(?<=\n)/)) for (let i = 0; i < ln.length; i += limit) push(ln.slice(i, i + limit));
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** あらすじの指紋（ストーリーと描く範囲）。違えばあらすじを作り直す */
export const scenarioSynopsisKey = scn => fingerprintStr(JSON.stringify([(scn && scn.story) || '', (scn && scn.scope) || null]));

/** AI が返した表の案の検査。途中で切らない（形が違えば案ごと断る。2026-11-22 の決定）。
 *  返り値 {ok:true, pages:[{summary, panels}], synopsis}／{ok:false, problems:[{row?, field, why}]}。
 *  コマ数がそのページ形式で使えないのは形の違いではない（取り込んで表で目立たせる） */
export function scenarioOutlineCheck(raw){
  const L = SCENARIO_LIMITS, problems = [], o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const pages = o && Array.isArray(o.pages) ? o.pages : null;
  if (!pages || !pages.length || pages.length > L.rows) problems.push({ field:'pages', why:'count' });
  (pages || []).forEach((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return problems.push({ row:i + 1, field:'row', why:'type' });
    if (typeof r.summary !== 'string' || r.summary.length > L.summary) problems.push({ row:i + 1, field:'summary', why:typeof r.summary === 'string' ? 'long' : 'type' });
    if (!Number.isInteger(r.panels) || r.panels < 1 || r.panels > L.panels) problems.push({ row:i + 1, field:'panels', why:'range' });
  });
  const syn = o && o.synopsis;
  if (typeof syn !== 'string' || !syn.trim() || syn.length > SCENARIO_AI.synopsis) problems.push({ field:'synopsis', why:typeof syn === 'string' && syn.trim() ? 'long' : 'type' });
  if (problems.length) return { ok:false, problems };
  return { ok:true, pages:pages.map(r => ({ summary:r.summary, panels:r.panels })), synopsis:syn.trim() };
}
/** 表の案の問題を、AI への作り直しの依頼（英語）と、命令の理由（日本語）の文にする */
export function scenarioOutlineProblemText(problems, en){
  const L = SCENARIO_LIMITS;
  const say = en
    ? { count:`"pages" must have 1 to ${L.rows} rows`, type:'is missing or has the wrong type', long:p => p.field === 'summary' ? `is longer than ${L.summary} characters` : `is longer than ${SCENARIO_AI.synopsis} characters`, range:`must be an integer from 1 to ${L.panels}` }
    : { count:`pages は 1〜${L.rows} 行です`, type:'が無いか、型が違います', long:p => `が ${p.field === 'summary' ? L.summary : SCENARIO_AI.synopsis} 文字を超えています`, range:`は 1〜${L.panels} の整数です` };
  return problems.map(p => p.why === 'count' ? say.count : `${p.row ? (en ? `row ${p.row} ` : `${p.row}行目の `) : ''}${p.field} ${typeof say[p.why] === 'function' ? say[p.why](p) : say[p.why]}`).join(en ? '\n' : '／');
}

/* AI への指示文（R1：新しく書く指示文は英語だけ。出力の言語は lang で指定する） */
const SCN_TEXT = (lang, what) => `Write ${what} in ${lang}.`;
/** 背景の1かたまりを要約させる指示文 */
export const scenarioSummaryPrompt = lang => `You summarize part of a comic writer's story notes so it can be used as background.
Keep characters (names, relationships, traits), the world and its rules, and the order of events. Drop wording and minor detail.
Answer in plain text, at most 3000 characters. ${SCN_TEXT(lang, 'the summary')}`;
/** あらすじだけを作らせる指示文（表を手で書いたとき・ストーリーか範囲を直したとき） */
export const scenarioSynopsisPrompt = lang => `You write the synopsis of the episode that a comic writer is about to draw.
You get the text of the episode ("Episode") and background notes ("Background"). Summarize the episode in about 800 characters,
using the background only to explain characters and context. Answer in plain text only. ${SCN_TEXT(lang, 'the synopsis')}`;
/** 表の案を作らせる指示文。counts はそのページ形式で使えるコマ数 */
export function scenarioOutlinePrompt(lang, counts){
  const L = SCENARIO_LIMITS;
  return `You are an editor who splits one episode of a Japanese-style comic into pages.
You get the text of the episode ("Episode") and background notes ("Background").
Split ONLY the episode into pages. Use the background to understand characters and context, but do not make pages from it.

Output ONLY this JSON. No preface, no explanation, no code fence.
{ "pages": [ { "summary": "<what happens on this page, 1-2 sentences, at most ${L.summary} characters>", "panels": <number of panels> } ],
  "synopsis": "<synopsis of the episode using the background, about 800 characters>" }

Rules:
- pages: 1 to ${L.rows} items in reading order.
- panels: choose from ${counts.join(', ')}. Use more panels for busy pages and fewer for big moments.
- ${SCN_TEXT(lang, 'every summary and the synopsis')}`;
}
/** 範囲と背景を渡す文。fix は前の答えの問題（作り直しのとき） */
export const scenarioStoryMessage = (text, background, fix) => `Episode:\n<<<\n${text}\n>>>\n\nBackground:\n<<<\n${background || '(none)'}\n>>>`
  + (fix ? `\n\nYour previous answer had these problems. Fix them and answer again:\n${fix}` : '');
/** 1ページを組み立てさせる文（構成 AI の指示文に、あらすじ・前後の要約・演出意図の選択肢を足す）。prev・next は前後の行（無ければ null）。lang は出力の言語。
 *  R1 の実物の確かめ（2026-11-23）で、次のページの出来事まで書く・要約を地の文に切り分ける・注記が英語で名前がローマ字、が出たので、そこを指定する */
export function scenarioPageMessage({ synopsis, row, prev, next, panels, fix, lang = 'Japanese' }){
  const pick = f => INTENT_CHOICES[f].map(([v, ja, en, , def]) => `${v} (${en} / ${ja}: ${def})`).join('; ');
  return `Synopsis of the episode: ${synopsis || '(none)'}
Previous page: ${prev ? prev.summary || '(no summary)' : '(this is the first page)'}
THIS PAGE (write this one): ${row.summary || '(no summary)'}
Next page: ${next ? next.summary || '(no summary)' : '(this is the last page)'}
Write exactly ${panels} panels for this page, continuing from the previous page and leading into the next.
Show ONLY what happens on THIS PAGE; leave the events of the next page to the next page.
Turn it into a scene: "lines" are mainly what the characters say. Do not retell the summary as narration.
Give each panel an "intent" object for how it is shown, with at least kind and size; omit other fields you are unsure of:
kind: ${pick('kind')}
size: ${pick('size')}
angle: ${pick('angle')}
who: names of the characters in the panel, spelled as in the synopsis (up to ${INTENT_WHO_MAX}); note: a short note in ${lang} on how to show it (up to ${INTENT_NOTE_MAX} characters)`
    + (fix ? `\n\nYour previous answer had this problem. Fix it and answer again: ${fix}` : '');
}
