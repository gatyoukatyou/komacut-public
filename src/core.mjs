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

// アプリの版番号（開発版）。画面ヘッダーの表示と describe の appVersion の正本。
// 作品・保存データには含めない。実行中のアプリの版を示す。更新手順は docs/versioning.md。
export const APP_VERSION = '1.0.0';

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
  figTurn:     { min:-1,   max:1,    def:0, ui:100 },    // 体の向き・顔の左右・顔の上下（スライダーでは -100〜100）
  figRoll:     { min:-180, max:180,  def:0 },            // 体全体の回転（へそが中心）・剣の向き
  figYaw:      { min:0,    max:360,  def:0 },            // 体の縦軸の回転（#167。0＝ポーズのまま・180＝背中）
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
export const EXPORT_KINDS = ['png','plan','planjson','zip','gif','svg','mask','frames','webm','pdf','html','mp4','motion'];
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

// Page geometry: finite and within the GUI slider ranges (RANGES.gutter/margin/stroke/radius).
// NaN/Infinity/negative/huge values would corrupt layout math, so reject before writing (#139 の 5).
export function validatePageNumbers(patch){
  for (const key of ['gutter','margin','stroke','radius']){
    const v=patch[key];
    if(v===undefined) continue;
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
  ['dotL','ドット粗'],['dotM','ドット中'],['dotS','ドット細'],['sand','砂目'],
  ['hatch','斜線'],  ['cross','クロス'],['hline','横線'],
  ['focus','集中線'],['flashW','白フラッシュ'],['speedH','流線・横'],['speedV','流線・縦'],
  ['grad','グラデ'], ['gradT','グラデ（上が濃い）'], ['gradR','放射グラデ']
];

export const TONE_GROUPS = [
  ['地色',   ['none','white','gray','black','grad','gradT','gradR']],
  ['網・柄', ['dotL','dotM','dotS','sand','hatch','cross','hline']],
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
  ['slim',   '細身',          '"Zen Kaku Gothic New","Noto Sans JP",sans-serif']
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
  quiet: { label:'静寂',   font:'mincho', weight:500, fill:'#4b5563', edge:'',        ew:0,    edge2:'',        ew2:0,    rot:0,   sx:1,    sy:1,    layout:'h',    gap:0.28, ramp:0    }
};

export const OBJLABEL = { bubble:'吹き出し', rect:'四角吹き出し', think:'思考', flash:'爆発',
                   narration:'ナレーション枠', text:'テキスト', fx:'描き文字' };

export const FXWORDS = ['ドン','ドカーン','バキッ','ゴゴゴ','ザッ','ビュン','キラキラ','ドキッ','シーン','ズーン','ワァァ','ハッ'];

/* =========================================================================
   線種（吹き出し・コマ枠の見た目。要望。Issue #88 の後続）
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
   mode:'fill'（gpen）は points を塗りつぶしの輪郭として使う */
export function styledStrokePoints(poly, style, seed, width){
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
    const n = src.length;
    const half = i => {
      const t = n>1 ? i/(n-1) : 0;
      let h = (w/2) * (1 - 0.62*t);            // 幅が変わる（終わりへ細く）
      const end = Math.min(t, 1-t);
      if (end < 0.14) h *= (end/0.14);          // 末端を先細り（カスレ）
      return Math.max(0.3, h);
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

export function insetPolygon(poly, d){
  if (d<=0) return poly.slice();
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
    lines.push({ p:[a[0]+nx*d, a[1]+ny*d], d:[dx,dy] });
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
    3：作者名の大きさの単位を変えた／4：ページの要素配列 elements（Phase 5）／5：人形の体の回転の中心を腰からへそへ（#167） */
export const WORK_FORMAT_VERSION = 5;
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
/** API・仕様で渡された名前の問題を返す（問題が無ければ null）。null・空文字は「名前を消す」として受け付ける */
export function panelNameProblem(v){
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return 'name は文字列です';
  if (PANEL_NAME_CTRL.test(v)) return 'name に改行や制御文字は入れられません';
  if ([...v.trim()].length > PANEL_NAME_MAX) return `name は${PANEL_NAME_MAX}文字までです`;
  return null;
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

/* 画像層の拡大率（%）。ホイール・スライダー・2本指ピンチで共通の上下限 */
export const IMAGE_SCALE_MIN = RANGES.imageScale.min, IMAGE_SCALE_MAX = RANGES.imageScale.max;
/** 画像の拡大率を範囲（RANGES.imageScale）に丸める。数値でなければ既定の100へ */
export function clampImageScale(v){ return clampRange('imageScale', v); }
/* 2本指ピンチの拡大率。開始距離と初期scaleからの比率で求める。
   動いた量を足し込むのではなく毎回「開始時点」から計算するので誤差が積もらない */
export function pinchScale(baseScale, startDist, dist){
  const b = clampImageScale(baseScale);
  if (!(startDist > 0) || !(dist > 0)) return b;
  return clampImageScale(b * (dist / startDist));
}

/** 描画に使う実際のコマ形状（ミゾを適用したもの）。潰れていれば null */
export function panelShapeOf(panel, page, gutter){
  const pg = toPage(panel.poly, panel.bleed, page);
  const s = insetPolygon(pg, gutter/2);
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
export function movingShapes(cells, gutter){
  return cells.map(c => { const s = insetPolygon(c, gutter / 2); return polyArea(s) > 16 ? s : null; });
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
    shapes: sorted.map(p => panelShapeOf(p, page, gutter))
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
      { const bad = panelNameProblem(pl.name);
        if (bad) problems.push({ code:'BAD_PANEL_NAME', message:`${where} コマ${k+1}: ${bad}`, hint:`コマの呼び名です（${PANEL_NAME_MAX}文字まで・改行なし）。無ければ「コマ N」で呼びます` }); }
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
    google: { kind:'google-img', base:'https://generativelanguage.googleapis.com/v1beta', model:'gemini-3.1-flash-image' },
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
export const IMAGE_ALLOW = /image|dall-e|flux|stable|imagen|ideogram|recraft/i;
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
        items.sort((a, b) => ((/image|imagen/i.test(b)) - (/image|imagen/i.test(a))) || (a < b ? -1 : 1));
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
        const hit = data.map(d => d.id).filter(id => id && IMAGE_ALLOW.test(id)).sort();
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
    if ((pl.lines||[]).length > maxLines)
      return { ok:false, code:'TOO_MANY_LINES', message:`${i+1}コマ目の台詞が多すぎます（上限 ${maxLines} 行）`,
               hint:'台詞を減らしてからやり直してください' };
    for (const ln of pl.lines||[]){
      if (!ln || typeof ln!=='object' || Array.isArray(ln) ||
          (ln.kind!=null && typeof ln.kind!=='string') ||
          (ln.text!=null && typeof ln.text!=='string'))
        return { ok:false, code:'BAD_PLAN', message:`${i+1}コマ目の台詞が不正です`,
                 hint:'構成を作り直してください' };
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

/* 参照の末尾に足す文を、送る構成に合わせて選ぶ。番号は実際に送る配列に合わせる。
   - 見本あり・描き直し・別画像 → 見本が1枚目、元画像が2枚目、人物参照は3枚目以降
   - 見本と描き直し元が同一画像 → 1枚目が兼用、人物参照は2枚目以降（2枚目は無い）
   - 見本あり・通常生成 → 見本が1枚目、人物参照は2枚目以降
   - 見本なし → 従来どおり（人物参照のみ） */
export function imageRefInstruction({ styleRefIncluded, currentIsStyle, redraw, characterCount }){
  const chars = Math.max(0, characterCount | 0);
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
   戻り値: { ok, refs, styleRefIncluded, hasCurrent, characterCount, notices } または
           { ok:false, error:{code,message,hint}, ... } */
export function composeImageRefs({ styleSrc, currentSrc, assetSrcs, supportsRefs = true, maxRefs = MAX_REFS }){
  const notices = [];
  const cur = (typeof currentSrc === 'string' && currentSrc) ? currentSrc : null;
  const assets = (Array.isArray(assetSrcs) ? assetSrcs : []).filter(s => typeof s === 'string' && s);
  // 人物参照（元画像と重複するものは除く）
  const chars = [];
  for (const s of assets) if (s !== cur && !chars.includes(s)) chars.push(s);
  const base = (cur ? [cur] : []).concat(chars);

  if (base.length > maxRefs)
    return { ok:false, styleRefIncluded:false, currentIsStyle:false, hasCurrent:!!cur, characterCount:chars.length, refs:[],
             notices, supportsRefs,
             error:{ code:'TOO_MANY_REFS', message:`参照できるのは ${maxRefs} 枚までです（元画像と素材で ${base.length} 枚）`,
                     hint:'参照する素材を減らしてください' } };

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
  const characterCount = refs.filter(s => s !== style && s !== cur).length;
  // 参照を使えない提供元に素材の参照が残っていると、そのまま送れない（callImage が明示して止める）
  if (!supportsRefs && refs.length > 0 && !styleRefIncluded)
    notices.push({ code:'REFS_UNSUPPORTED',
      message:'この提供元では参照画像と描き直しを使えません（参照はGoogleのみ）。素材の参照も送れません' });
  return { ok:true, refs, styleRefIncluded, currentIsStyle, hasCurrent:!!cur, characterCount, notices, supportsRefs };
}

// refs は data URL（data:image/...;base64,xxx）の配列。不正な形は例外で教える。
// instruction を渡すと、参照があるときに末尾へ足す文をそれに差し替える（描き直し用）
export function googleImageBody(prompt, refs, instruction){
  const list = (Array.isArray(refs) ? refs : []).filter(r => r != null && r !== '');
  const tail = typeof instruction === 'string' && instruction ? instruction : referenceInstruction(list.length);
  const parts = [{ text: list.length ? prompt + joinSuffix([tail]) : String(prompt || '') }];
  for (const r of list){
    const m = /^data:([^;,]+)?;base64,([A-Za-z0-9+/=]+)$/s.exec(String(r));
    if (!m)
      throw new Error('参照画像は data:image/...;base64,… の形で渡してください: ' + String(r).slice(0, 40));
    parts.push({ inlineData: { mimeType: m[1] || 'image/png', data: m[2] } });
  }
  return { contents: [{ role: 'user', parts }] };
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
   人形（マネキン）#76
   ポーズは絵ではなく「関節の角度」のデータで持ち、描くたびに角度から形を組み立てる。
   ここは DOM に触れない。描画は「部品」（パスと色の役割）の配列で返し、
   画面・書き出し（canvas）と棚の見本（SVG）が同じ部品から描く。

   角度の約束（度）：0 = 真下、90 = 画面の右、180 = 真上。右向きのときの値で持つ。
   左向き（facing:'left'）は描くときに反転する（角度の符号と、肩・腰の付け根の左右を入れ替える）。
   腕と首は胴の傾き（torso）に連れて回る。脚は腰から独立。足先（foot）は絶対角。
   far = 奥側の手足、near = 手前側。長さの単位は頭の半径（=1）。
   試作は Issue #76。
   ========================================================================= */
const FIG_LEN = { head:1, neck:.45, spine:3.0, ua:2.05, fa:1.9, th:3.0, shin:2.85, foot:.85 };
// 身長は男女共通。違いは輪郭の形と手足の太さで出す（男性＝直線の逆三角形、女性＝曲線の砂時計形）
const FIG_BODY = {
  male:  { sh:1.55, waist:.86, hip:.7,  depth:.98, hipDepth:.8,  lim:1.12, thigh:1,    neck:.72, bust:0,   curve:false },
  female:{ sh:1.05, waist:.52, hip:1.02, depth:.82, hipDepth:.96, lim:.88,  thigh:1.12, neck:.48, bust:.34, curve:true } };
const FIG_WID = { ua:.62, fa:.52, th:.9, shin:.7, foot:.42 };

/** ポーズの棚。joints は右向きの角度。chair = 椅子の目安を描く、lift = 置くときに浮かせる高さ（頭の半径の倍数） */
export const FIG_POSES = [
  { id:'stand',  group:'daily', name:'立つ',     joints:{ torso:0,   neck:0,   armFar:[-10,4],   armNear:[6,-6],    legFar:[-5,0],   legNear:[5,0],     foot:[-70,70] },  turn:0,   faceYaw:0,   facePitch:0 },
  { id:'walk',   group:'daily', name:'歩く',     joints:{ torso:-4,  neck:-4,  armFar:[28,26],   armNear:[-26,22],  legFar:[-16,-22],legNear:[22,-6],   foot:[100,88] },  turn:.8,  faceYaw:.72, facePitch:0 },
  { id:'run',    group:'daily', name:'走る',     joints:{ torso:-20, neck:-6,  armFar:[62,78],   armNear:[-48,82],  legFar:[-30,-62],legNear:[52,-44],  foot:[20,96] },   turn:.85, faceYaw:.8,  facePitch:.1 },
  { id:'sit',    group:'daily', name:'座る',     joints:{ torso:4,   neck:-2,  armFar:[16,62],   armNear:[12,66],   legFar:[88,-88], legNear:[84,-84],  foot:[92,92] },   turn:.8,  faceYaw:.7,  facePitch:.15, chair:true },
  { id:'point',  group:'daily', name:'指差す',   joints:{ torso:-3,  neck:-6,  armFar:[-8,6],    armNear:[98,0],    legFar:[-6,0],   legNear:[8,0],     foot:[-60,80] },  turn:.35, faceYaw:.55, facePitch:0 },
  { id:'shock',  group:'daily', name:'驚く',     joints:{ torso:6,   neck:10,  armFar:[-138,-24],armNear:[140,26],  legFar:[-10,4],  legNear:[12,-4],   foot:[-70,70] },  turn:0,   faceYaw:0,   facePitch:-.35, marks:['surprise'] },
  { id:'look',   group:'daily', name:'振り向く', joints:{ torso:3,   neck:6,   armFar:[-6,-6],   armNear:[8,6],     legFar:[-6,2],   legNear:[4,0],     foot:[-92,-88] }, turn:-.75,faceYaw:.78, facePitch:0 },
  { id:'crouch', group:'daily', name:'しゃがむ', joints:{ torso:-34, neck:-12, armFar:[48,50],   armNear:[40,44],   legFar:[104,-118],legNear:[110,-124],foot:[88,92] },  turn:.8,  faceYaw:.7,  facePitch:.45, marks:['gloom'] },
  { id:'jump',   group:'daily', name:'跳ぶ',     joints:{ torso:0,   neck:-4,  armFar:[-150,-8], armNear:[150,8],   legFar:[-24,-40],legNear:[24,40],   foot:[-60,60] },  turn:0,   faceYaw:0,   facePitch:-.3, lift:2.2, marks:['sweat'] },
  { id:'supine', group:'daily', name:'あおむけ', joints:{ torso:0,   neck:-8,  armFar:[14,16],   armNear:[-6,-10],  legFar:[-6,10],  legNear:[8,-4],    foot:[94,86] },   turn:.8,  faceYaw:.85, facePitch:0, roll:90 },
  { id:'prone',  group:'daily', name:'うつぶせ', joints:{ torso:0,   neck:-24, armFar:[150,-40], armNear:[166,-54], legFar:[-4,4],   legNear:[6,-2],    foot:[176,178] }, turn:.8,  faceYaw:.8,  facePitch:0, roll:-90 },
  { id:'ready',  group:'fight', name:'構える',   joints:{ torso:-6,  neck:-4,  armFar:[62,78],   armNear:[34,112],  legFar:[-26,10], legNear:[24,-14],  foot:[92,88] },   turn:.6,  faceYaw:.72, facePitch:.1 },
  { id:'throw',  group:'fight', name:'投げる',   joints:{ torso:-18, neck:-6,  armFar:[118,0],   armNear:[-72,-92], legFar:[-40,-22],legNear:[38,-18],  foot:[120,92] },  turn:.6,  faceYaw:.8,  facePitch:0 },
  { id:'slash',  group:'fight', name:'斬る',     joints:{ torso:-24, neck:-8,  armFar:[66,18],   armNear:[58,26],   legFar:[48,-46], legNear:[-40,2],   foot:[92,110] },  turn:.7,  faceYaw:.78, facePitch:.2, props:['sword'], swordAngle:-34 },
  { id:'punch',  group:'fight', name:'殴る',     joints:{ torso:-10, neck:-4,  armFar:[-24,120], armNear:[92,-2],   legFar:[26,-10], legNear:[-30,0],   foot:[92,100] },  turn:.7,  faceYaw:.8,  facePitch:.05 },
  { id:'kick',   group:'fight', name:'蹴る',     joints:{ torso:22,  neck:-10, armFar:[70,50],   armNear:[-60,40],  legFar:[-4,0],   legNear:[96,4],    foot:[92,150] },  turn:.7,  faceYaw:.75, facePitch:.1 },
  { id:'block',  group:'fight', name:'防御する', joints:{ torso:12,  neck:-12, armFar:[40,128],  armNear:[30,140],  legFar:[22,-14], legNear:[-30,4],   foot:[92,100] },  turn:.6,  faceYaw:.7,  facePitch:.3, props:['shield'] },
  { id:'aim',    group:'fight', name:'銃を構える',joints:{ torso:-4, neck:-6,  armFar:[70,20],   armNear:[86,4],    legFar:[-18,4],  legNear:[20,-6],   foot:[92,88] },   turn:.7,  faceYaw:.82, facePitch:.05, props:['gun'] },
  { id:'down',   group:'fight', name:'倒れる',   joints:{ torso:10,  neck:14,  armFar:[40,30],   armNear:[-30,-40], legFar:[-20,30], legNear:[30,-50],  foot:[60,110] },  turn:.3,  faceYaw:-.3, facePitch:.2, roll:90, marks:['sweat'] },
];
export const FIG_GROUPS = [['daily','日常'],['fight','戦う']];
export const FIG_MARKS = [['sweat','汗'],['anger','怒り'],['surprise','驚き'],['blush','照れ'],['gloom','縦線']];
// 手前の手：剣・銃・花／奥の手：本・カバン／奥の前腕：盾
export const FIG_PROPS = [['sword','剣'],['gun','銃'],['flower','花'],['book','本'],['bag','カバン'],['shield','盾']];
export const FIG_PARTS = [['head','頭'],['armFar','奥の腕'],['armNear','手前の腕'],['foreFar','奥の前腕'],['foreNear','手前の前腕'],['legFar','奥の脚'],['legNear','手前の脚']];
export const FIG_BODIES = ['male','female'];
export const FIG_SWORD_ANGLE_DEFAULT = -40;   // 剣の向きの既定（前腕に対する角度）
/** 持ち物の向き（#167 の 2）。持ち物ごとの層の項目・持つ手（0=奥・1=手前）・先のつまみの位置（手元の座標 u,v）。
    剣は以前からの swordAngle（前腕に対する角度）。ほかは「以前の向きからどれだけ回すか」（度・0 で以前のまま・正で反時計回り。
    左向きは符号を変えて描く）。以前の向き：銃は前腕の向き、花は 150°、本は 90°、盾は前腕に沿う。カバンは真下に垂れるので持たない。
    （銃・花・本は以前から左向きでも腕の同じ側に描く作り。0 のときは以前と同じ絵になる） */
export const FIG_PROP_ANGLES = {
  sword: { field:'swordAngle', tip:[4.9, 0] },
  gun:   { field:'gunAngle',   base:0,   tip:[1.55, .36] },
  flower:{ field:'flowerAngle',base:150, tip:[2.3, 0] },
  book:  { field:'bookAngle',  base:90,  tip:[0, 1.05] },
  shield:{ field:'shieldAngle' },   // 盾は前腕の真ん中が中心。つまみは長い方の端
};
const FIG_PROP_FIELDS = ['gunAngle','flowerAngle','bookAngle','shieldAngle'];
/** 持つ手（#167 の 3）。初めの手（0=奥・1=手前。盾は前腕）。層の propHands で持ち物ごとに 'near'／'far'／'both'（両手）に変えられる */
export const FIG_PROP_HAND = { sword:1, gun:1, flower:1, book:0, bag:0, shield:0 };
/** 両手で持てる持ち物と、もう片方の手が握る所（持ち物の手元の座標 u,v。剣は柄・銃は銃身の下・本はもう片方の端） */
export const FIG_TWO_HANDED = { sword:[-.5, 0], gun:[1.0, .45], book:[0, .85] };
const FIG_PROP_ORDER = ['bag', 'book', 'shield', 'sword', 'gun', 'flower'];   // 同じ手の持ち物を描く順（以前と同じ）
// 持ち物の向き（前腕に対する角度）。剣は swordAngle そのもの、ほかは以前の向き＋回した角度
const figPropAngle = (P, k) => k === 'sword' ? (P.swordA == null ? FIG_SWORD_ANGLE_DEFAULT : P.swordA) : FIG_PROP_ANGLES[k].base + P[k + 'A'];
/* 人形の色の既定。accent は関節の点・持ち物の差し色（画面の関節の目印も同じ色） */
export const FIG_COLORS = { ink:'#1E2B4F', paper:'#FFFDF8', accent:'#E4533D' };
export const FIG_BODY_LABEL = { male:'男性', female:'女性' };
export const FIG_SCALE_MIN = RANGES.figScale.min, FIG_SCALE_MAX = RANGES.figScale.max;
// 関節の点（画面の操作用）。hip はつかむと体ごと動く
export const FIG_HANDLES = ['hip','chest','head','elbowFar','handFar','elbowNear','handNear','kneeFar','ankleFar','kneeNear','ankleNear'];
const FIG_JOINT_KEYS = ['armFar','armNear','legFar','legNear','foot'];
const FIG_STAND_RATIO = 0.8;   // scale 100 で、立ち姿の身長がコマの外接矩形の高さの 80%

const frad = a => a * Math.PI / 180, fdeg = r => r * 180 / Math.PI;
const fdir = a => [Math.sin(frad(a)), Math.cos(frad(a))];
const fadd = (p, d, l) => [p[0] + d[0] * l, p[1] + d[1] * l];
const fnorm = a => ((a + 180) % 360 + 360) % 360 - 180;
const fangTo = (s, q) => fdeg(Math.atan2(q[0] - s[0], q[1] - s[1]));
// 腰を中心に r 度回す（正で反時計回り。角度の約束と同じ向き）
const frot = (p, r) => { const c = Math.cos(frad(r)), s = Math.sin(frad(r)); return [p[0] * c + p[1] * s, p[1] * c - p[0] * s]; };
const fclamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const FIG_DEPTH = .18;   // 縦軸で回すときの、手足の奥行き（頭の半径単位。手前が +、奥が −）

/** 層の値を、描画用の内部形（試作の P）へ。左向きはここで反転する */
function figPoseOf(L){
  const j = L.joints;
  const P = { s:j.torso, n:j.neck, ua:[j.armFar[0], j.armNear[0]], fa:[j.armFar[1], j.armNear[1]],
    th:[j.legFar[0], j.legNear[0]], sh:[j.legFar[1], j.legNear[1]], ft:[j.foot[0], j.foot[1]],
    turn:L.turn, spin:L.bodyYaw || 0, yaw:L.faceYaw, pitch:L.facePitch, rot:L.roll, swordA:L.swordAngle, body:L.body, flip:false,
    gunA:L.gunAngle || 0, flowerA:L.flowerAngle || 0, bookA:L.bookAngle || 0, shieldA:L.shieldAngle || 0,
    marks:L.marks, prop:L.props, cut:L.missing, seat:L.chair };
  if (L.facing === 'left'){
    P.s = -P.s; P.n = -P.n; ['ua','fa','th','sh','ft'].forEach(k => { P[k] = P[k].map(v => -v); });
    P.turn = -P.turn; P.yaw = -P.yaw; P.rot = -P.rot; P.swordA = -P.swordA; P.flip = true;   // 縦軸の回転（spin）はそのまま（figBones）
    P.gunA = -P.gunA; P.flowerA = -P.flowerA; P.bookA = -P.bookA; P.shieldA = -P.shieldA;
  }
  // 持つ手（#167 の 3）。propHands に無い持ち物は初めの手。両手持ちは1つだけ（一覧の順で最初のもの）。左向きでも手前・奥は同じ
  const ph = L.propHands || {};
  P.hand = {}; P.both = null;
  for (const k of Object.keys(FIG_PROP_HAND)){
    const v = ph[k];
    P.hand[k] = v === 'near' ? 1 : v === 'far' ? 0 : FIG_PROP_HAND[k];
    if (v === 'both' && FIG_TWO_HANDED[k] && !P.both && (L.props || []).includes(k)) P.both = k;
  }
  return P;
}

/** 骨組み（頭の半径=1、腰が原点）。raw=true なら体全体の回転（roll）をかけない。
    縦軸の回転（spin。#167）：今の線画を基準の姿勢とし、へそを通る胴の縦軸のまわりに回して、正面から写す（正射影）。
    サイトの見本（komacut-site #10）と同じ方式。手足には奥・手前の小さな奥行き（FIG_DEPTH）を持たせ、
    胴は楕円の断面として幅だけ縮める（真横でも厚みが残る）。回していなければ、元の線画を1つも計算し直さない。
    左向きは、横の軸（side）と奥行きの符号（sg）が反転しているので、同じ spin で回すと右向きの姿を鏡に映した形になる
    （見本は左向きで spin の符号を変えていたが、それだと「左右反転」が鏡映しにならない）。
    体の回転（roll）の中心はへそ（以前は腰。作業ファイルの版 4 までは読み込むときに位置を直す：figureLegacyRollOffset） */
function figBones(P, raw){
  const b = FIG_BODY[P.body] || FIG_BODY.male, sg = P.flip ? -1 : 1;   // sg：奥側が画面のどちらにあるか
  const pel = [0, 0], up = fdir(180 + P.s), side = fdir(90 + P.s);
  const w = Math.max(.22, Math.cos(P.turn * Math.PI / 2 * .9)), w2 = Math.max(.34, w);
  const chest = fadd(pel, up, FIG_LEN.spine);
  const nd = fdir(180 + P.s + P.n), neckTop = fadd(chest, nd, FIG_LEN.neck), head = fadd(neckTop, nd, FIG_LEN.head * .9);
  const cw = Math.max(b.depth, b.sh * w + .35), tw = Math.max(b.depth * .72, b.waist * w + .3), hl = b.hip * w2, ho = Math.max(b.hipDepth, b.hip * w + .1);
  const S = [fadd(chest, side, -(cw - .3) * sg), fadd(chest, side, (cw - .3) * sg)];
  const H = [[-hl * sg, 0], [hl * sg, 0]];
  const E = [0, 1].map(i => fadd(S[i], fdir(P.s + P.ua[i]), FIG_LEN.ua));
  const W = [0, 1].map(i => fadd(E[i], fdir(P.s + P.ua[i] + P.fa[i]), FIG_LEN.fa));
  // 両手持ち（#167 の 3）：もう片方の腕は、持ち物の握る所へ手首が来るように肘を曲げる（2本の骨の逆算）。
  // 肘は胴の下の方へ曲げる。届かなければ握る所へ向けて腕を伸ばす。その腕の角度は P にも書き戻す（その手の持ち物の向きに使う）
  let ik = null;
  if (P.both){
    const m = P.hand[P.both], o = 1 - m, [u, v] = FIG_TWO_HANDED[P.both];
    const d = fdir(P.s + P.ua[m] + P.fa[m] + figPropAngle(P, P.both)), n = [-d[1], d[0]];
    const g = [W[m][0] + d[0] * u + n[0] * v, W[m][1] + d[1] * u + n[1] * v];
    const a = FIG_LEN.ua, bl = FIG_LEN.fa, s0 = S[o], dx = g[0] - s0[0], dy = g[1] - s0[1];
    const dd = fclamp(Math.hypot(dx, dy), Math.abs(a - bl) + 1e-6, a + bl - 1e-6);
    const base = Math.atan2(dx, dy), off = Math.acos(fclamp((a * a + dd * dd - bl * bl) / (2 * a * dd), -1, 1));
    const cand = [base + off, base - off].map(t => [s0[0] + a * Math.sin(t), s0[1] + a * Math.cos(t)]);
    const lift = q => (q[0] - s0[0]) * up[0] + (q[1] - s0[1]) * up[1];   // 胴の上向きの成分（小さいほど下）
    E[o] = lift(cand[0]) <= lift(cand[1]) ? cand[0] : cand[1];
    W[o] = fadd(E[o], fdir(fangTo(E[o], g)), bl);
    P.ua = [...P.ua]; P.fa = [...P.fa];
    P.ua[o] = fnorm(fangTo(s0, E[o]) - P.s); P.fa[o] = fnorm(fangTo(E[o], W[o]) - P.s - P.ua[o]);
    ik = o;
  }
  const K = [0, 1].map(i => fadd(H[i], fdir(P.th[i]), FIG_LEN.th));
  const A = [0, 1].map(i => fadd(K[i], fdir(P.th[i] + P.sh[i]), FIG_LEN.shin));
  const T = [0, 1].map(i => fadd(A[i], fdir(P.ft[i]), FIG_LEN.foot));
  const at = (d, x) => fadd(fadd(chest, up, -d), side, x), front = P.turn >= 0 ? 1 : -1, prof = Math.abs(P.turn) > .4;
  let torso;
  if (!b.curve){
    torso = [at(0, -cw), at(0, cw), at(1.0, cw * .93), at(1.95, tw), [ho + .18, .05], [0, .28], [-(ho + .18), .05], at(1.95, -tw), at(1.0, -cw * .93)];
  } else {
    const R2 = [at(.05, cw), at(.7, cw * .86), at(1.75, tw), at(2.45, ho * .9), [ho + .12, .12], [ho * .55, .6]];
    const Ls = [at(.05, -cw), at(.7, -cw * .86), at(1.75, -tw), at(2.45, -ho * .9), [-(ho + .12), .12], [-ho * .55, .6]];
    torso = [Ls[0], at(-.12, 0), R2[0], R2[1], R2[2], R2[3], R2[4], R2[5], Ls[5], Ls[4], Ls[3], Ls[2], Ls[1]];
    // 胸は2点でなだらかな丘にする（1点だと角が立つ）。横向きのときだけ出す
    if (b.bust && prof){
      const ua2 = at(.55, front * cw * .84), up2 = at(.95, front * (cw + b.bust)), lo2 = at(1.3, front * (cw + b.bust * .8));
      if (front > 0) torso.splice(3, 1, ua2, up2, lo2); else torso.splice(12, 1, lo2, up2, ua2);
    }
  }
  // へそ：腰から胴の向きへ背骨の 4 割。縦軸の回転と体の回転（roll）の中心
  const belly = fadd(pel, up, FIG_LEN.spine * .4);
  const spin = fnorm(P.spin || 0), spun = spin !== 0, co = Math.cos(frad(spin)), si = Math.sin(frad(spin));
  const sideX = p => (p[0] - belly[0]) * side[0] + (p[1] - belly[1]) * side[1];   // 胴の横の軸での位置
  const upY = p => (p[0] - belly[0]) * up[0] + (p[1] - belly[1]) * up[1];         // 胴の縦の軸での位置
  const place = (x, y) => [belly[0] + side[0] * x + up[0] * y, belly[1] + side[1] * x + up[1] * y];
  const project = (p, z) => spun ? place(sideX(p) * co + (z || 0) * si, upY(p)) : p;
  const zOf = i => (i ? 1 : -1) * sg * FIG_DEPTH;                  // 手前(1)・奥(0)の手足の奥行き
  const limb = pts => pts.map((p, i) => project(p, zOf(i)));
  // 両手持ちで自動で合わせる腕は、手首を持ち物と同じ奥行き（持つ手の側）で写す。肘はその間（k=.5）
  const limbIk = (pts, k) => pts.map((p, i) => project(p, i === ik ? zOf(i) + (zOf(1 - i) - zOf(i)) * k : zOf(i)));
  const view = (p, i) => sg * (zOf(i) * co - sideX(p) * si);     // 見る人への近さ（大きいほど手前）
  const wid = Math.hypot(co, b.depth / cw * si);                   // 胴の楕円の断面の、見かけの幅（正面で 1）
  let out = { pel, chest, neckTop, head, S, H, E, W, K, A, T, torso, b, side, up, cw,
    belly, rawS:S, rawE:E, rawW:W, ik, spun:false, near:1, front:true, centerOffset:P.turn * cw * .72 };
  if (spun) out = { ...out, pel:project(pel), chest:project(chest), neckTop:project(neckTop), head:project(head),
    S:limb(S), H:limb(H), E:limbIk(E, .5), W:limbIk(W, 1), K:limb(K), A:limb(A), T:limb(T), torso:torso.map(p => place(sideX(p) * wid, upY(p))),
    spun:true,
    near:view(S[1], 1) >= view(S[0], 0) ? 1 : 0,                  // 手前の腕が背中側へ回ったら 0（描く順を入れ替える）
    front:co >= 0,                                                  // 胸が見る人の側にあるか（背中なら胸の中心線を描かない）
    centerOffset:P.turn * cw * .72 * co + sg * b.depth * .7 * si };   // 胸の中心線は、回すと前の面と一緒に横へずれる
  const r = (!raw && P.rot) || 0;
  const f1 = r ? (p => { const q = frot([p[0] - belly[0], p[1] - belly[1]], r); return [q[0] + belly[0], q[1] + belly[1]]; }) : (p => p);
  // 基準の姿勢の点を、体と同じく回して写す（持ち物・椅子の目安）。z は奥行き
  out.at = (p, z) => f1(project(p, z));
  out.zOf = zOf;
  if (!r) return out;
  const fl = a => a.map(f1);
  return { ...out, pel:f1(out.pel), chest:f1(out.chest), neckTop:f1(out.neckTop), head:f1(out.head), S:fl(out.S), H:fl(out.H), E:fl(out.E), W:fl(out.W),
    K:fl(out.K), A:fl(out.A), T:fl(out.T), torso:fl(out.torso), side:frot(side, r), up:frot(up, r) };
}

/** 骨組みの外接範囲（頭の半径単位、腰が原点）。外した部位は数えない */
function figExtent(B, P){
  const cut = P.cut || [], ps = [...B.torso];
  if (!cut.includes('head')) ps.push([B.head[0] - 1, B.head[1] - 1], [B.head[0] + 1, B.head[1] + 1]);
  [0, 1].forEach(i => {
    const n = i ? 'Near' : 'Far';
    if (!cut.includes('arm' + n)){ ps.push(B.E[i]); if (!cut.includes('fore' + n)) ps.push(B.W[i]); }
    if (!cut.includes('leg' + n)) ps.push(B.K[i], B.A[i], B.T[i]);
  });
  const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]);
  return { minx:Math.min(...xs) - .6, maxx:Math.max(...xs) + .6, miny:Math.min(...ys) - .2, maxy:Math.max(...ys) + .25 };
}

// 立ち姿の身長（頭の半径単位）。scale の基準
const FIG_STAND_H = (() => { const e = figExtent(figBones(figPoseOf(figureFromPose('stand'))), { cut:[] }); return e.maxy - e.miny; })();

/** 棚のポーズから、人形の層の値（位置と id を除く）を作る。base の体型・向き・縦軸の回転・外した部位・大きさは保つ */
export function figureFromPose(id, base){
  const p = FIG_POSES.find(x => x.id === id) || FIG_POSES[0];
  const b = base || {};
  return {
    kind:'figure', pose:p.id, body:b.body || 'male', facing:b.facing || 'right',
    joints:structuredClone(p.joints), turn:p.turn || 0, bodyYaw:b.bodyYaw || 0, faceYaw:p.faceYaw || 0, facePitch:p.facePitch || 0, roll:p.roll || 0,
    marks:[...(p.marks || [])], props:[...(p.props || [])], missing:[...(b.missing || [])],
    chair:!!p.chair, swordAngle:p.swordAngle == null ? FIG_SWORD_ANGLE_DEFAULT : p.swordAngle,
    gunAngle:0, flowerAngle:0, bookAngle:0, shieldAngle:0,
    scale:b.scale == null ? 100 : b.scale, x:b.x || 0, y:b.y || 0,
    opacity:b.opacity == null ? 100 : b.opacity, visible:b.visible !== false, clip:b.clip !== false,
    ...(b.motion ? { motion:structuredClone(b.motion) } : {}),   // 棚のポーズを選び直しても、コマ撮りの記録は残す
  };
}

/** 置き場所：コマの外接矩形 box={x,y,w,h} に対する、腰のページ座標と頭の半径（px） */
export function figurePlacement(L, box){
  const R = (L.scale / 100) * FIG_STAND_RATIO * box.h / FIG_STAND_H;
  return { px:box.x + box.w / 2 + L.x, py:box.y + box.h / 2 + L.y, R };
}
/** 人形のページ上の外接矩形 */
export function figureBounds(L, box){
  const P = figPoseOf(L), e = figExtent(figBones(P), P), { px, py, R } = figurePlacement(L, box);
  return { x:px + e.minx * R, y:py + e.miny * R, w:(e.maxx - e.minx) * R, h:(e.maxy - e.miny) * R };
}
/** 足元をコマの下端近くに置き、左右は中央にそろえる位置（x, y）。lift があれば浮かせる */
export function figureGroundedOffset(L, box, lift){
  const P = figPoseOf(L), e = figExtent(figBones(P), P), R = figurePlacement(L, box).R;
  return { x:Math.round(-(e.minx + e.maxx) / 2 * R), y:Math.round(box.h / 2 - box.h * .04 - e.maxy * R - (lift || 0) * R) };
}
/** 形が変わっても、足元（外接矩形の下端）と左右の中心が動かない位置（x, y） */
export function figureKeepFeet(prev, next, box){
  const a = figureBounds(prev, box), b = figureBounds(next, box);
  return { x:Math.round(next.x + (a.x + a.w / 2) - (b.x + b.w / 2)), y:Math.round(next.y + (a.y + a.h) - (b.y + b.h)) };
}

const FIG_KEYS = ['pose','body','facing','joints','turn','bodyYaw','faceYaw','facePitch','roll','marks','props','propHands','missing','chair','swordAngle','gunAngle','flowerAngle','bookAngle','shieldAngle','scale','x','y','opacity','visible','clip','motion'];
/** 人形の層の値を検証して、完全な形にする。base があれば渡した項目だけ上書きする。
    返り値 {ok:true, layer} か {ok:false, code, message, hint}。検証だけで、何も書き換えない */
export function normalizeFigure(raw, base){
  const bad = (message, hint) => ({ ok:false, code:'BAD_FIGURE', message, hint:hint || 'describe の figure の args を確認してください' });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('人形の指定はオブジェクトです');
  const num = v => typeof v === 'number' && Number.isFinite(v);
  let L;
  if (raw.pose !== undefined){
    if (typeof raw.pose !== 'string' || !(raw.pose === 'custom' || FIG_POSES.some(p => p.id === raw.pose)))
      return bad(`不明なポーズ: ${raw.pose}`, `使えるのは ${FIG_POSES.map(p => p.id).join(', ')}`);
  }
  // 棚のポーズを指定したら、関節・向き・漫符・持ち物はそのポーズの値から始める（体型・向き・外した部位・大きさ・位置は保つ）
  if (raw.pose !== undefined && raw.pose !== 'custom' && (!base || raw.pose !== base.pose || raw.joints === undefined))
    L = figureFromPose(raw.pose, base);
  else L = base ? structuredClone(base) : figureFromPose('stand');
  if (raw.pose === 'custom') L.pose = 'custom';
  for (const k of Object.keys(raw)) if (!['id','kind', ...FIG_KEYS].includes(k)) return bad(`不明な項目: ${k}`, `使えるのは ${FIG_KEYS.join(', ')}`);
  if (raw.kind !== undefined && raw.kind !== 'figure') return bad('kind は figure です');
  if (raw.body !== undefined){ if (!FIG_BODIES.includes(raw.body)) return bad(`不明な体型: ${raw.body}`, 'male / female のどちらかです'); L.body = raw.body; }
  if (raw.facing !== undefined){ if (!['right','left'].includes(raw.facing)) return bad(`不明な向き: ${raw.facing}`, 'right / left のどちらかです'); L.facing = raw.facing; }
  if (raw.joints !== undefined){
    const j = raw.joints;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return bad('joints はオブジェクトです', '例: {armNear:[90,0]}（渡した関節だけ変わる）');
    const next = structuredClone(L.joints);
    for (const k of Object.keys(j)){
      if (k === 'torso' || k === 'neck'){ if (!num(j[k])) return bad(`joints.${k} は有限の数値（度）です`); next[k] = k === 'neck' ? fclamp(fnorm(j[k]), -70, 70) : fnorm(j[k]); }
      else if (FIG_JOINT_KEYS.includes(k)){
        if (!Array.isArray(j[k]) || j[k].length !== 2 || !j[k].every(num)) return bad(`joints.${k} は数値2つの配列（度）です`, '例: [90,0]');
        next[k] = j[k].map(fnorm);
      } else return bad(`不明な関節: ${k}`, `使えるのは torso, neck, ${FIG_JOINT_KEYS.join(', ')}`);
    }
    L.joints = next;
    if (raw.pose === undefined) L.pose = 'custom';
  }
  const range = (k, lo, hi) => { if (raw[k] === undefined) return null; if (!num(raw[k])) return `${k} は有限の数値です`; L[k] = fclamp(raw[k], lo, hi); return null; };
  const R = (k, key) => [k, RANGES[key].min, RANGES[key].max];
  for (const [k, lo, hi] of [R('turn','figTurn'),R('bodyYaw','figYaw'),R('faceYaw','figTurn'),R('facePitch','figTurn'),R('roll','figRoll'),R('scale','figScale'),R('opacity','opacity'),R('swordAngle','figRoll'),...FIG_PROP_FIELDS.map(k => R(k, 'figRoll')),['x',-1e5,1e5],['y',-1e5,1e5]]){
    const e = range(k, lo, hi); if (e) return bad(e);
  }
  for (const k of ['visible','clip','chair']){ if (raw[k] === undefined) continue; if (typeof raw[k] !== 'boolean') return bad(`${k} は真偽値です`); L[k] = raw[k]; }
  for (const [k, list] of [['marks',FIG_MARKS],['props',FIG_PROPS],['missing',FIG_PARTS]]){
    if (raw[k] === undefined) continue;
    const ids = list.map(x => x[0]);
    if (!Array.isArray(raw[k]) || raw[k].some(v => !ids.includes(v))) return bad(`${k} は ${ids.join(' / ')} の配列です`);
    L[k] = ids.filter(id => raw[k].includes(id));   // 重複を除き、一覧の順にそろえる
  }
  // 持つ手（#167 の 3）：{持ち物: 'near'|'far'|'both'}。渡した持ち物だけ変わり、null で初めの手に戻す（全部なら propHands:null）。
  // 初めの手と同じなら持たない。両手（both）は剣・銃・本だけ
  if (raw.propHands !== undefined){
    const v = raw.propHands;
    if (v === null) delete L.propHands;
    else {
      const hint = `例: {sword:'both', book:'near'}。持ち物は ${Object.keys(FIG_PROP_HAND).join(' / ')}、手は near（手前）/ far（奥）/ both（両手。${Object.keys(FIG_TWO_HANDED).join(' / ')} だけ）`;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return bad('propHands は {持ち物: 手} のオブジェクトです', hint);
      const next = { ...(L.propHands || {}) };
      for (const [k, h] of Object.entries(v)){
        if (!Object.hasOwn(FIG_PROP_HAND, k)) return bad(`propHands の不明な持ち物: ${k}`, hint);
        if (h === null){ delete next[k]; continue; }
        if (!['near', 'far', 'both'].includes(h)) return bad(`propHands.${k} の不明な手: ${h}`, hint);
        if (h === 'both' && !FIG_TWO_HANDED[k]) return bad(`${k} は両手で持てません`, hint);
        if ((h === 'near' ? 1 : h === 'far' ? 0 : -1) === FIG_PROP_HAND[k]) delete next[k]; else next[k] = h;
      }
      const keys = Object.keys(FIG_PROP_HAND).filter(k => next[k]);   // 持ち物の一覧の順にそろえる
      if (keys.length) L.propHands = Object.fromEntries(keys.map(k => [k, next[k]])); else delete L.propHands;
    }
  }
  if (raw.id !== undefined){ if (typeof raw.id !== 'string' || !raw.id) return bad('層のIDは空でない文字列です'); L.id = raw.id; }
  else if (base && base.id !== undefined) L.id = base.id;   // 棚のポーズから作り直しても、層のIDは保つ
  L.kind = 'figure';
  if (raw.motion !== undefined){
    const { motion:_, ...still } = L;
    const m = normalizeFigureMotion(raw.motion, still);
    if (!m.ok) return m;
    if (m.motion) L.motion = m.motion; else delete L.motion;
  }
  return { ok:true, layer:L };
}

/* ---- コマ撮り（#76 第3段階） ----
   人形の姿勢を「1枚」ずつ記録して、つないで動かす。記録は人形の層の motion に持つ：
   { keys:[姿勢…], smooth:true, step:500 }。姿勢は下の項目だけ（位置・大きさ・向き・関節・漫符など）。
   2枚以上あると動く。1枚の長さは step ミリ秒で、最後の1枚から最初の1枚へ戻って繰り返す。
   smooth は記録の間を補う（ゆっくり動き出して、ゆっくり止まる）。false なら1枚ずつ切り替える */
export const FIG_MOTION_MAX = 20;
const FIG_MOTION_FIELDS = ['pose','body','facing','joints','turn','bodyYaw','faceYaw','facePitch','roll','marks','props','propHands','missing','chair','swordAngle','gunAngle','flowerAngle','bookAngle','shieldAngle','scale','x','y','opacity'];
/** 人形の今の姿勢を、コマ撮りの1枚にする */
export function figureMotionKey(L){
  const k = {};
  for (const f of FIG_MOTION_FIELDS) if (L[f] !== undefined) k[f] = structuredClone(L[f]);
  return k;
}
/** コマ撮りの記録を検証して整える。null は「記録を消す」。各1枚は渡した項目だけ base（今の人形）から変わる */
export function normalizeFigureMotion(raw, base){
  const bad = (message, hint) => ({ ok:false, code:'BAD_FIGURE_MOTION', message, hint:hint || `{keys:[人形の値…], smooth:true, step:${RANGES.figMotionStep.def}} の形です。null で消します` });
  if (raw === null) return { ok:true, motion:null };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('motion はオブジェクトか null です');
  for (const k of Object.keys(raw)) if (!['keys','smooth','step'].includes(k)) return bad(`motion の不明な項目: ${k}`);
  if (!Array.isArray(raw.keys)) return bad('motion.keys は配列です');
  if (raw.keys.length > FIG_MOTION_MAX) return bad(`記録は${FIG_MOTION_MAX}枚までです（${raw.keys.length}枚）`, '減らしてください');
  if (raw.smooth !== undefined && typeof raw.smooth !== 'boolean') return bad('motion.smooth は真偽値です');
  const S = RANGES.figMotionStep;
  if (raw.step !== undefined && !(typeof raw.step === 'number' && Number.isFinite(raw.step))) return bad(`motion.step は数値（ミリ秒・${S.min}〜${S.max}）です`);
  const keys = [];
  for (let i = 0; i < raw.keys.length; i++){
    const k = raw.keys[i];
    if (!k || typeof k !== 'object' || Array.isArray(k)) return bad(`motion.keys[${i}] はオブジェクトです`);
    const extra = Object.keys(k).filter(f => !FIG_MOTION_FIELDS.includes(f));
    if (extra.length) return bad(`motion.keys[${i}] に使えない項目: ${extra.join(', ')}`, `使えるのは ${FIG_MOTION_FIELDS.join(', ')}`);
    const r = normalizeFigure(k, base);
    if (!r.ok) return bad(`motion.keys[${i}]: ${r.message}`, r.hint);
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
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + fnorm(b - a) * t;   // 近い向きへ回る
const FIG_ANGLE_FIELDS = ['roll','swordAngle', ...FIG_PROP_FIELDS];
/** ms の時点の姿勢（人形の層の形で返す）。動かない人形はそのまま返す。描くだけに使い、層は書き換えない */
export function figureAt(L, ms){
  const total = figureMotionTotal(L);
  if (!total) return L;
  const { keys, smooth, step } = L.motion;
  const u = (((ms % total) + total) % total) / step;
  const i = Math.floor(u), f = u - i;
  const A = keys[i], B = keys[(i + 1) % keys.length];
  const t = smooth ? (1 - Math.cos(Math.PI * f)) / 2 : 0;
  const out = { ...L, ...structuredClone(A) };
  if (t > 0){
    // 縦軸の回転は角度でも近い向きへ回さない（0→360 の記録で一周できるように）
    for (const k of ['turn','bodyYaw','faceYaw','facePitch','scale','x','y','opacity']) if (typeof A[k] === 'number' && typeof B[k] === 'number') out[k] = lerp(A[k], B[k], t);
    for (const k of FIG_ANGLE_FIELDS) if (typeof A[k] === 'number' && typeof B[k] === 'number') out[k] = lerpAngle(A[k], B[k], t);
    if (A.joints && B.joints){
      const j = {};
      for (const k of Object.keys(A.joints)){
        const a = A.joints[k], b = B.joints[k];
        j[k] = Array.isArray(a) ? a.map((v, n) => lerpAngle(v, Array.isArray(b) ? b[n] : v, t)) : lerpAngle(a, typeof b === 'number' ? b : a, t);
      }
      out.joints = j;
    }
    // 向き・体型・漫符・持ち物などの切り替わりは、真ん中で次の1枚にする
    if (t >= 0.5) for (const k of ['pose','body','facing','marks','props','propHands','missing','chair']) if (B[k] !== undefined) out[k] = structuredClone(B[k]);
  }
  return out;
}

/* ---- 描く部品 ----
   {t:'stroke', d, w, c}            … 線（丸い端）。c は色の役割 'ink' / 'paper' / 'accent'
   {t:'fill',   d, fill, c, w}      … 塗りと輪郭
   {t:'clip',   d, parts:[…]}       … d の内側だけに描く（頭の中の線）
   d は SVG のパス文字列。canvas では Path2D にそのまま渡せる */
const fp = n => (Math.round(n * 10) / 10).toString();
const fpt = p => fp(p[0]) + ' ' + fp(p[1]);
const circlePath = (c, r) => `M${fp(c[0] - r)} ${fp(c[1])}A${fp(r)} ${fp(r)} 0 1 0 ${fp(c[0] + r)} ${fp(c[1])}A${fp(r)} ${fp(r)} 0 1 0 ${fp(c[0] - r)} ${fp(c[1])}Z`;
const polyPath = pts => 'M' + pts.map(fpt).join('L') + 'Z';
function smoothPath(pts){
  const n = pts.length; let d = `M${fpt(pts[0])}`;
  for (let i = 0; i < n; i++){
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${fp(p1[0] + (p2[0] - p0[0]) / 6)} ${fp(p1[1] + (p2[1] - p0[1]) / 6)} ${fp(p2[0] - (p3[0] - p1[0]) / 6)} ${fp(p2[1] - (p3[1] - p1[1]) / 6)} ${fpt(p2)}`;
  }
  return d + 'Z';
}
function ellipsePts(c, rx, ry, rotDeg){
  const a = frad(rotDeg), co = Math.cos(a), si = Math.sin(a), pts = [];
  for (let i = 0; i < 48; i++){ const t = i / 48 * Math.PI * 2, x = Math.cos(t) * rx, y = Math.sin(t) * ry; pts.push([c[0] + x * co - y * si, c[1] + x * si + y * co]); }
  return pts;
}
const ellipsePath = (c, rx, ry, rotDeg) => polyPath(ellipsePts(c, rx, ry, rotDeg));

/** 人形を描く部品（ページ座標）。box はコマの外接矩形 */
export function figureParts(L, box){
  const P = figPoseOf(L), B = figBones(P), { px, py, R: Rk } = figurePlacement(L, box);
  const sc = Rk / 30, LW = 3 * sc;                 // 線の太さは試作（頭の半径30px）と同じ比率
  const T = p => [px + p[0] * Rk, py + p[1] * Rk];
  const m = P.marks || [], cut = P.cut || [], pr = P.prop || [], lim = B.b.lim, rot = P.rot || 0;
  const out = [];
  const cap = (a, b, wd) => { const d = `M${fpt(a)}L${fpt(b)}`; out.push({ t:'stroke', d, w:wd * Rk + LW * 2, c:'ink' }, { t:'stroke', d, w:wd * Rk, c:'paper' }); };
  const hand = i => out.push({ t:'fill', d:circlePath(T(B.W[i]), Rk * .36 * lim), fill:'paper', c:'ink', w:LW });
  const armOK = i => { const n = i ? 'Near' : 'Far'; return !cut.includes('arm' + n) && !cut.includes('fore' + n); };
  const arm = i => {
    const n = i ? 'Near' : 'Far'; if (cut.includes('arm' + n)) return;
    cap(T(B.S[i]), T(B.E[i]), FIG_WID.ua * lim);
    if (!cut.includes('fore' + n)){ cap(T(B.E[i]), T(B.W[i]), FIG_WID.fa * lim); hand(i); }
  };
  const leg = i => {
    if (cut.includes(i ? 'legNear' : 'legFar')) return;
    cap(T(B.K[i]), T(B.A[i]), FIG_WID.shin * lim); cap(T(B.A[i]), T(B.T[i]), FIG_WID.foot * lim);
    cap(T(B.H[i]), T(B.K[i]), FIG_WID.th * lim * B.b.thigh);
  };
  const foreAbs = i => P.s + P.ua[i] + P.fa[i] + rot;
  // 手元の座標系：u = 前腕の向き、v = それに直交。基準の姿勢（回す前）で置いてから、体と一緒に回して写す
  // （回した後の前腕から向きを求めると、真横で前腕が点になって向きが飛ぶ。見本 komacut-site #10 の不具合と同じ）
  const local = (i, a, pts) => { const d = fdir(P.s + P.ua[i] + P.fa[i] + a), n = [-d[1], d[0]], w = B.rawW[i];
    return pts.map(([u, v]) => T(B.at([w[0] + d[0] * u + n[0] * v, w[1] + d[1] * u + n[1] * v], B.zOf(i)))); };
  const poly = (pts, w, fill) => out.push({ t:'fill', d:polyPath(pts), fill:fill || 'paper', c:'ink', w:(w == null ? 2.4 : w) * sc });
  if (P.seat){   // 椅子の目安（破線）。脚の先は足元まで
    const hp = T(B.at([0, .5])), floor = py + Math.max(...[0, 1].map(i => Math.max(B.A[i][1], B.T[i][1]))) * Rk;
    out.push({ t:'stroke', d:`M${fp(hp[0] - Rk * 2.2)} ${fp(hp[1])}h${fp(Rk * 4.4)}M${fp(hp[0] - Rk * 1.8)} ${fp(hp[1])}V${fp(floor)}M${fp(hp[0] + Rk * 1.8)} ${fp(hp[1])}V${fp(floor)}`, w:LW, c:'ink', dash:[7 * sc, 6 * sc], butt:true });
  }
  // 持ち物を持つ手 i（0=奥・1=手前）で描く（#167 の 3。以前は持ち物ごとに手が決まっていた）
  const propFns = {
    bag: i => {
      const h = T(B.W[i]), bw = Rk * 1.7, bh = Rk * 1.25, top = h[1] + Rk * .75;   // カバンは常に画面の真下へ垂れる
      out.push({ t:'stroke', d:`M${fp(h[0] - bw * .3)} ${fp(top)}L${fpt(h)}L${fp(h[0] + bw * .3)} ${fp(top)}`, w:2.4 * sc, c:'ink' });
      out.push({ t:'fill', d:polyPath([[h[0] - bw / 2, top], [h[0] + bw / 2, top], [h[0] + bw / 2, top + bh], [h[0] - bw / 2, top + bh]]), fill:'paper', c:'ink', w:LW });
      out.push({ t:'stroke', d:`M${fp(h[0] - bw / 2)} ${fp(top + bh * .38)}H${fp(h[0] + bw / 2)}`, w:1.6 * sc, c:'ink', butt:true });
      hand(i);
    },
    book: i => {
      const ba = figPropAngle(P, 'book');
      poly(local(i, ba, [[-.75, -.2], [.75, -.2], [.75, 1.05], [-.75, 1.05]]), 3);
      poly(local(i, ba, [[-.75, -.2], [-.55, -.2], [-.55, 1.05], [-.75, 1.05]]), 1.6, 'ink');
      hand(i);
    },
    shield: i => {
      if (!B.spun){
        const c = T([(B.E[i][0] + B.W[i][0]) / 2, (B.E[i][1] + B.W[i][1]) / 2]), a = -(foreAbs(i) + P.shieldA);
        out.push({ t:'fill', d:ellipsePath(c, Rk * 1.05, Rk * 1.5, a), fill:'paper', c:'ink', w:LW });
        out.push({ t:'stroke', d:ellipsePath(c, Rk * .7, Rk * 1.1, a), w:1.5 * sc, c:'ink' });
      } else {   // 回したときは、盾も基準の姿勢で形を作ってから写す（横から見ると細くなる）
        const c0 = [(B.rawE[i][0] + B.rawW[i][0]) / 2, (B.rawE[i][1] + B.rawW[i][1]) / 2], a0 = -(P.s + P.ua[i] + P.fa[i] + P.shieldA);
        const ring = (rx, ry) => polyPath(ellipsePts(c0, rx, ry, a0).map(q => T(B.at(q, B.zOf(i)))));
        out.push({ t:'fill', d:ring(1.05, 1.5), fill:'paper', c:'ink', w:LW });
        out.push({ t:'stroke', d:ring(.7, 1.1), w:1.5 * sc, c:'ink' });
      }
    },
    sword: i => {
      const a = figPropAngle(P, 'sword');
      poly(local(i, a, [[.7, .2], [4.2, .2], [4.9, 0], [4.2, -.2], [.7, -.2]]));
      const g = local(i, a, [[-.6, 0], [.55, 0], [.6, .62], [.6, -.62]]);
      out.push({ t:'stroke', d:`M${fpt(g[0])}L${fpt(g[1])}`, w:Rk * .24, c:'ink' }, { t:'stroke', d:`M${fpt(g[2])}L${fpt(g[3])}`, w:4 * sc, c:'ink' });
      hand(i);
    },
    gun: i => {
      const ga = figPropAngle(P, 'gun');
      poly(local(i, ga, [[-.3, .1], [.2, .1], [.05, -.6], [-.42, -.6]]));
      poly(local(i, ga, [[-.35, .1], [1.55, .1], [1.55, .62], [-.35, .62]]));
      hand(i);
    },
    flower: i => {
      const fa = figPropAngle(P, 'flower');
      const st = local(i, fa, [[0, 0], [2.3, 0]]), c = st[1], r2 = Rk * .24;
      out.push({ t:'stroke', d:`M${fpt(st[0])}L${fpt(c)}`, w:2.4 * sc, c:'ink' });
      poly(local(i, fa, [[1.0, 0], [1.35, .45], [1.5, 0], [1.35, .12]]), 1.8);
      for (let j = 0; j < 5; j++){ const a = frad(j * 72); out.push({ t:'fill', d:circlePath([c[0] + Math.cos(a) * r2 * 1.25, c[1] + Math.sin(a) * r2 * 1.25], r2), fill:'paper', c:'ink', w:2 * sc }); }
      out.push({ t:'fill', d:circlePath(c, r2 * .7), fill:'accent', c:'ink', w:2 * sc });
      hand(i);
    },
  };
  // その手の持ち物をまとめて描く。奥の手の持ち物は体の前に見せる（以前と同じ）。手（腕か前腕）を外していれば描かない
  const held = i => { if (armOK(i)) for (const k of FIG_PROP_ORDER) if (pr.includes(k) && P.hand[k] === i) propFns[k](i); };
  const heldFar = () => held(0), heldNear = () => held(1);
  // 描く順（奥から）。正面では 奥の脚→手前の脚→奥の腕→首・胴→奥の手の持ち物→頭→手前の腕と持ち物（以前と同じ）。
  // 縦軸で回して手前の腕が背中側へ回ったら（near=0）、手足の奥と手前を入れ替え、手前の手の持ち物は胴の後ろにする
  const fr = B.near, bk = 1 - fr;
  leg(bk); leg(fr); arm(bk);
  if (!fr) heldNear();
  cap(T(B.chest), T(B.neckTop), B.b.neck);
  const tp = B.torso.map(T);
  out.push({ t:'fill', d:B.b.curve ? smoothPath(tp) : polyPath(tp), fill:'paper', c:'ink', w:LW });
  // 胸の中心線（破線）。体の向き（turn）に合わせて前の側へずらし、正面・斜め・横と、どちらを向いているかを見せる。
  // 以前は胴の真ん中に固定で、turn の正負で形が同じになり、向きを変えても違いが分からなかった。背中が見えているときは描かない
  if (B.front){ const off = B.centerOffset, top = fadd(B.chest, B.side, off), bot = fadd(fadd(B.pel, B.up, FIG_LEN.spine * .08), B.side, off * .82);
    out.push({ t:'stroke', d:`M${fpt(T(top))}L${fpt(T(bot))}`, w:1.4 * sc, c:'ink', dash:[3 * sc, 4 * sc], butt:true }); }
  if (fr) heldFar();
  if (!cut.includes('head')){
    if (!B.spun) figHeadParts(out, T(B.head), P.s + P.n + rot, P, m, Rk, sc);
    else {   // 顔の向き＝顔の左右（faceYaw）に体の縦軸の回転を足したもの。後ろを向いたら顔の線を描かない
      const fa = Math.asin(fclamp(P.yaw, -1, 1)) + (P.flip ? -1 : 1) * frad(P.spin);
      figHeadParts(out, T(B.head), fangTo(B.neckTop, B.head) - 180, { ...P, yaw:Math.sin(fa), back:Math.cos(fa) < 0 }, m, Rk, sc);
    }
  }
  arm(fr);
  if (fr) heldNear(); else heldFar();
  return out;
}

/** 頭（顔の向きの十字線と漫符）。tilt は頭の傾き（度） */
function figHeadParts(out, c, tilt, P, marks, r, sc){
  const a = frad(-tilt), co = Math.cos(a), si = Math.sin(a);
  const H = (x, y) => [c[0] + x * co - y * si, c[1] + x * si + y * co];
  const Hs = (x, y) => fpt(H(x, y));
  const y = P.yaw, p = P.pitch, sx = y >= 0 ? 1 : -1, lw = Math.max(1.2 * sc, 1.8 * r / 30);
  const y0 = p * r * .55, hx = Math.sqrt(Math.max(0, r * r - y0 * y0)) * .98, bulge = r * .2 * (1 - Math.abs(p) * .5);
  const fx = y * r * .78, fy = y0 + bulge * .5;
  out.push({ t:'fill', d:circlePath(c, r), fill:'paper', c:'ink', w:3 * sc });
  const sweat = () => { if (!marks.includes('sweat')) return;
    const x = -sx * r * 1.25, yy = -r * .45;
    out.push({ t:'fill', d:`M${Hs(x, yy - r * .42)}C${Hs(x + r * .34, yy)} ${Hs(x + r * .24, yy + r * .34)} ${Hs(x, yy + r * .34)}C${Hs(x - r * .24, yy + r * .34)} ${Hs(x - r * .34, yy)} ${Hs(x, yy - r * .42)}Z`, fill:'paper', c:'ink', w:2 * sc });
  };
  const surprise = () => { if (marks.includes('surprise')) for (const ang of [-40, 0, 40]){ const d = fdir(180 + ang); out.push({ t:'stroke', d:`M${Hs(d[0] * r * 1.3, d[1] * r * 1.3)}L${Hs(d[0] * r * 1.8, d[1] * r * 1.8)}`, w:2.4 * sc, c:'ink' }); } };
  // 後ろ姿（#167）：顔の十字線・鼻・照れ・縦線・怒りは描かない。頭の外に出る汗と驚きだけ描く
  if (P.back){ sweat(); surprise(); return; }
  const inner = [];
  inner.push({ t:'stroke', d:`M${Hs(0, -r)}Q${Hs(fx * 2, y0)} ${Hs(0, r)}`, w:lw, c:'ink' });
  inner.push({ t:'stroke', d:`M${Hs(-hx, y0)}Q${Hs(fx * .6, y0 + bulge * 2)} ${Hs(hx, y0)}`, w:lw, c:'ink' });
  if (marks.includes('gloom')) for (let i = -2; i <= 2; i++) inner.push({ t:'stroke', d:`M${Hs(fx + i * r * .2, -r)}L${Hs(fx + i * r * .2, y0 - r * .12)}`, w:lw, c:'ink' });
  if (marks.includes('blush')) for (let i = 0; i < 3; i++){ const bx = fx + sx * r * .18 + i * r * .13 - r * .18, by = fy + r * .32; inner.push({ t:'stroke', d:`M${Hs(bx, by + r * .1)}L${Hs(bx + r * .1, by - r * .1)}`, w:lw, c:'ink' }); }
  out.push({ t:'clip', d:circlePath(c, r), parts:inner });
  // 鼻（顔の向き）
  out.push({ t:'stroke', d:`M${Hs(fx, fy)}L${Hs(fx + sx * r * .16 * Math.abs(y) + .1, fy + r * .12)}`, w:2 * sc, c:'ink' });
  sweat();
  if (marks.includes('anger')){
    const ox = -sx * r * .55, oy = -r * .55, k = r * .2;
    for (const [s1, s2] of [[1, 1], [1, -1], [-1, 1], [-1, -1]])
      out.push({ t:'stroke', d:`M${Hs(ox + s1 * k * .25, oy + s2 * k)}Q${Hs(ox + s1 * k * .3, oy + s2 * k * .3)} ${Hs(ox + s1 * k, oy + s2 * k * .25)}`, w:2.4 * sc, c:'accent' });
  }
  surprise();
}

/** 関節の点のページ座標。外した部位の点は出さない */
export function figureHandles(L, box){
  const P = figPoseOf(L), B = figBones(P), { px, py, R } = figurePlacement(L, box), T = p => [px + p[0] * R, py + p[1] * R], cut = P.cut || [];
  // hip（紫の四角・体ごと動かす）は、回転の中心のへそに置く（#167。名前は以前のまま）
  const out = { hip:T(B.belly), chest:T(B.chest) };
  if (!cut.includes('head')) out.head = T(fadd(B.head, fdir(B.spun ? fangTo(B.neckTop, B.head) : 180 + P.s + P.n + (P.rot || 0)), 1.05));
  [0, 1].forEach(i => {
    const n = i ? 'Near' : 'Far';
    // 両手持ちで自動で合わせる腕（B.ik）の肘と手首は出さない（#167 の 3）
    if (!cut.includes('arm' + n) && B.ik !== i){ out['elbow' + n] = T(B.E[i]); if (!cut.includes('fore' + n)) out['hand' + n] = T(B.W[i]); }
    if (!cut.includes('leg' + n)){ out['knee' + n] = T(B.K[i]); out['ankle' + n] = T(B.A[i]); }
  });
  // 持ち物の先のつまみ（#167 の 2。キーは持ち物の名前）。持つ手（盾は前腕）を外していれば出さない
  for (const k of Object.keys(FIG_PROP_ANGLES)){
    const n = P.hand[k] ? 'Near' : 'Far';
    if ((P.prop || []).includes(k) && !cut.includes('arm' + n) && !cut.includes('fore' + n)) out[k] = T(figPropTip(P, B, k));
  }
  return out;
}

// 持ち物の先（つまみの位置。頭の半径単位）。描くときと同じく、回す前の姿勢で置いてから体と一緒に写す
function figPropTip(P, B, k){
  const g = FIG_PROP_ANGLES[k], i = P.hand[k], fore = P.s + P.ua[i] + P.fa[i];
  if (k === 'shield'){   // 盾は前腕の真ん中が中心。長い方の半径（1.5）の端
    const c0 = [(B.rawE[i][0] + B.rawW[i][0]) / 2, (B.rawE[i][1] + B.rawW[i][1]) / 2];
    return B.at(fadd(c0, fdir(fore + P.shieldA), 1.5), B.zOf(i));
  }
  const a = figPropAngle(P, k);
  const d = fdir(fore + a), n = [-d[1], d[0]], w = B.rawW[i], [u, v] = g.tip;
  return B.at([w[0] + d[0] * u + n[0] * v, w[1] + d[1] * u + n[1] * v], B.zOf(i));
}

/** 持ち物の先のつまみを pt（ページ座標）へ動かしたときの、その持ち物の角度（層の値。小数第1位まで）。
    1度ずつ試してから 0.1度で詰める（写したあとの点から逆算しにくい向きでも同じ方法。見本 komacut-site #10 と同じ）。
    持つ手（盾は前腕の真ん中）の上では向きが決まらないので、今の値のまま */
export function figureDragProp(L, key, pt, box){
  const g = FIG_PROP_ANGLES[key];
  if (!g || !Array.isArray(pt) || !pt.every(Number.isFinite)) return null;
  const H = figureHandles(L, box);
  if (!H[key]) return null;
  // 回す中心（持つ手の手首。盾は前腕の真ん中）。両手持ちで自動の腕でも、骨組みから求める
  const P = figPoseOf(L), B = figBones(P), { px, py, R } = figurePlacement(L, box), i = P.hand[key], T = p => [px + p[0] * R, py + p[1] * R];
  const pivot = key === 'shield' ? T([(B.E[i][0] + B.W[i][0]) / 2, (B.E[i][1] + B.W[i][1]) / 2]) : T(B.W[i]);
  const cur = typeof L[g.field] === 'number' ? L[g.field] : (key === 'sword' ? FIG_SWORD_ANGLE_DEFAULT : 0);
  if (Math.hypot(pt[0] - pivot[0], pt[1] - pivot[1]) < 1) return cur;
  const dist = a => { const h = figureHandles({ ...L, [g.field]:a }, box)[key]; return (h[0] - pt[0]) ** 2 + (h[1] - pt[1]) ** 2; };
  let best = cur, err = dist(cur);
  const tryA = a => { const e = dist(a); if (e < err - 1e-7 || (Math.abs(e - err) <= 1e-7 && Math.abs(fnorm(a - cur)) < Math.abs(fnorm(best - cur)))){ best = a; err = e; } };
  for (let a = -179; a <= 180; a++) tryA(a);
  const coarse = best;
  for (let k = -10; k <= 10; k++) tryA(coarse + k * .1);
  return Math.round(fnorm(best) * 10) / 10 || 0;
}

/** 関節の点を pt（ページ座標）へ動かしたときの、新しい joints（右向きの値）。hip は扱わない（位置の移動） */
export function figureDragJoint(L, key, pt, box){
  const P = figPoseOf(L);
  if (fnorm(P.spin || 0)) return figureFitJoint(L, key, pt, box);
  const B = figBones(P, true), { px, py, R } = figurePlacement(L, box), c = B.belly;
  // 体の回転（roll）はへそが中心なので、へそのまわりに戻してから角度を求める
  const v = frot([(pt[0] - px) / R - c[0], (pt[1] - py) / R - c[1]], -(P.rot || 0)), q = [v[0] + c[0], v[1] + c[1]];
  const i = /Near$/.test(key) ? 1 : 0;
  const s = P.flip ? -1 : 1;   // 左向きは描くときに反転しているので、右向きの値へ戻す
  const j = structuredClone(L.joints);
  const arm = i ? 'armNear' : 'armFar', lg = i ? 'legNear' : 'legFar';
  if (key === 'chest') j.torso = fnorm(fangTo(B.pel, q) - 180) * s;
  else if (key === 'head') j.neck = fclamp(fnorm(fangTo(B.chest, q) - 180 - P.s), -70, 70) * s;
  else if (key.startsWith('elbow')) j[arm] = [fnorm(fangTo(B.S[i], q) - P.s) * s, j[arm][1]];
  else if (key.startsWith('hand')) j[arm] = [j[arm][0], fnorm(fangTo(B.E[i], q) - P.s - P.ua[i]) * s];
  else if (key.startsWith('knee')) j[lg] = [fnorm(fangTo(B.H[i], q)) * s, j[lg][1]];
  else if (key.startsWith('ankle')) j[lg] = [j[lg][0], fnorm(fangTo(B.K[i], q) - P.th[i]) * s];
  else return null;
  for (const k of Object.keys(j)) j[k] = Array.isArray(j[k]) ? j[k].map(v => Math.round(fnorm(v))) : Math.round(fnorm(j[k]));
  return j;
}

// 縦軸で回した姿では、写したあとの点から角度を逆算しにくい（真横では横の長さが 0 になる）。
// 1度ずつ試して、点がいちばん近くなる角度を選ぶ（同じ近さなら今の角度に近い方）。見本 komacut-site #10 と同じ方法
function figureFitJoint(L, key, pt, box){
  const pair = /Near$/.test(key) ? 'Near' : 'Far';
  const k = key === 'chest' ? 'torso' : key === 'head' ? 'neck' : /^(elbow|hand)/.test(key) ? 'arm' + pair : /^(knee|ankle)/.test(key) ? 'leg' + pair : null;
  if (!k) return null;
  const idx = /^(hand|ankle)/.test(key) ? 1 : 0, arr = Array.isArray(L.joints[k]);
  const test = { ...L, joints:structuredClone(L.joints) };
  const set = a => { if (arr) test.joints[k][idx] = a; else test.joints[k] = a; };
  const cur = Math.round(fnorm(arr ? L.joints[k][idx] : L.joints[k]));
  const dist = a => { set(a); const h = figureHandles(test, box)[key]; return h ? (h[0] - pt[0]) ** 2 + (h[1] - pt[1]) ** 2 : Infinity; };
  let best = cur, err = dist(cur);
  const lo = k === 'neck' ? -70 : -179, hi = k === 'neck' ? 70 : 180;
  for (let a = lo; a <= hi; a++){
    const e = dist(a);
    if (e < err - 1e-6 || (Math.abs(e - err) <= 1e-6 && Math.abs(fnorm(a - cur)) < Math.abs(fnorm(best - cur)))){ best = a; err = e; }
  }
  const j = structuredClone(L.joints);
  if (arr) j[k][idx] = best; else j[k] = best;
  return j;
}

/** 両手持ち（#167 の 3）で、もう片方の手が握る所まで届かないとき、届くように曲げた持つ手の腕と、
    持ち物の向きを返す（{joints, swordAngle などその持ち物の角度}。もう届く・両手で持てない持ち物なら null）。
    画面の［両手］を押したときに使う（決定 2026-09-28）。持ち物の画面上の向きは変えない（腕を曲げた分だけ角度を戻す。
    銃を構えたまま両手で持てる）。今の腕の角度からの変わり方がいちばん小さい角度を 2度ずつ探し、
    少し曲がった腕で握れる所（腕の長さの 92%）まで寄せる */
export function figureTwoHandPatch(L, k){
  if (!FIG_TWO_HANDED[k]) return null;
  const P = figPoseOf({ ...L, propHands:{} }), B = figBones(P, true), m = P.hand[k], o = 1 - m, sg = P.flip ? -1 : 1;
  const Sm = B.rawS[m], So = B.rawS[o], [u, v] = FIG_TWO_HANDED[k], reach = (FIG_LEN.ua + FIG_LEN.fa) * .92;
  const key = m ? 'armNear' : 'armFar', [ua0, fa0] = L.joints[key];
  const d = fdir(P.s + P.ua[m] + P.fa[m] + figPropAngle(P, k)), n = [-d[1], d[0]];   // 持ち物の画面上の向き（変えない）
  const gap = (ua, fa) => {   // ua・fa は層の値（右向き）。握る所ともう片方の肩の距離
    const E = fadd(Sm, fdir(P.s + ua * sg), FIG_LEN.ua), W = fadd(E, fdir(P.s + (ua + fa) * sg), FIG_LEN.fa);
    return Math.hypot(W[0] + d[0] * u + n[0] * v - So[0], W[1] + d[1] * u + n[1] * v - So[1]);
  };
  if (gap(ua0, fa0) <= reach) return null;
  let best = null, cost = Infinity;
  for (let du = -150; du <= 150; du += 2) for (let fa = -20; fa <= 150; fa += 2){
    const c = Math.abs(du) + Math.abs(fa - fa0) * .7;
    if (c < cost && gap(ua0 + du, fa) <= reach){ best = [Math.round(fnorm(ua0 + du)), Math.round(fnorm(fa))]; cost = c; }
  }
  if (!best) return null;
  const field = FIG_PROP_ANGLES[k].field, cur = typeof L[field] === 'number' ? L[field] : (k === 'sword' ? FIG_SWORD_ANGLE_DEFAULT : 0);
  const turned = (best[0] - ua0) + (best[1] - fa0);   // 前腕が回った分（層の値）
  return { joints:{ ...structuredClone(L.joints), [key]:best }, [field]:Math.round(fnorm(cur - turned) * 10) / 10 || 0 };
}

/** 画面の「へそを中心に回転」の値（見た目のまま時計回りが正）。層の roll は右向きの値で、反時計回りが正（#167） */
export const figureClockwise = L => fnorm(-(L.roll || 0) * (L.facing === 'left' ? -1 : 1)) || 0;
/** 画面の値（時計回りが正）から、層の roll へ */
export const figureRollFromClockwise = (L, cw) => fnorm(-cw * (L.facing === 'left' ? -1 : 1)) || 0;

/** 作業ファイルの版 4 までの人形は、体の回転（roll）の中心が腰だった。今の描き方（へそが中心）で
    同じ見た目になる位置 {x, y} を返す（回していなければ今のまま）。box はコマの外接矩形 */
export function figureLegacyRollOffset(L, box){
  const P = figPoseOf(L), r = P.rot || 0;
  if (!r) return { x:L.x, y:L.y };
  const b = fadd([0, 0], fdir(180 + P.s), FIG_LEN.spine * .4), q = frot(b, r), R = figurePlacement(L, box).R;
  return { x:L.x + (q[0] - b[0]) * R, y:L.y + (q[1] - b[1]) * R };
}

/** pt（ページ座標）が人形の体に当たるか。tol は当たりの余裕（px） */
// 点 p と線分 AB の距離（人形の当たり判定で共通。#139 の 6：以前は腕・脚用と胴の輪郭用に同じ式を2回書いていた）
function segDist(p, A, B){
  const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy;
  const t = l2 ? fclamp(((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p[0] - A[0] - dx * t, p[1] - A[1] - dy * t);
}
export function figureHit(L, box, pt, tol){
  const P = figPoseOf(L), B = figBones(P), { px, py, R } = figurePlacement(L, box), cut = P.cut || [];
  const T = p => [px + p[0] * R, py + p[1] * R], e = tol || 0;
  const seg = (a, b, w) => segDist(pt, T(a), T(b)) <= w * R / 2 + e;
  // 胴：内側か、輪郭から余裕 e 以内（胸の点は輪郭の上端にあるので、余裕が無いと1pxずれただけで外れる）
  const tp = B.torso.map(T);
  if (pointInPoly(pt, tp)) return true;
  for (let i = 0; i < tp.length; i++){
    if (segDist(pt, tp[i], tp[(i + 1) % tp.length]) <= e) return true;
  }
  if (seg(B.chest, B.neckTop, B.b.neck)) return true;
  if (!cut.includes('head') && Math.hypot(pt[0] - T(B.head)[0], pt[1] - T(B.head)[1]) <= R + e) return true;
  const lim = B.b.lim;
  for (const i of [0, 1]){
    const n = i ? 'Near' : 'Far';
    if (!cut.includes('arm' + n)){ if (seg(B.S[i], B.E[i], FIG_WID.ua * lim)) return true; if (!cut.includes('fore' + n) && seg(B.E[i], B.W[i], FIG_WID.fa * lim * 1.4)) return true; }
    if (!cut.includes('leg' + n) && (seg(B.H[i], B.K[i], FIG_WID.th * lim) || seg(B.K[i], B.A[i], FIG_WID.shin * lim) || seg(B.A[i], B.T[i], FIG_WID.foot * lim))) return true;
  }
  return false;
}

// 文字列から短い id を作る（FNV-1a 32bit を36進に）
const svgIdHash = str => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
/** 部品を SVG の文字列にする（棚の見本など）。colors は色の役割の実際の色 */
export function figurePartsSvg(parts, colors){
  const col = k => (colors && colors[k]) || FIG_COLORS[k];
  let n = 0;
  const one = q => {
    if (q.t === 'stroke') return `<path d="${q.d}" fill="none" stroke="${col(q.c)}" stroke-width="${fp(q.w)}" stroke-linecap="${q.butt ? 'butt' : 'round'}" stroke-linejoin="round"${q.dash ? ` stroke-dasharray="${q.dash.map(fp).join(' ')}"` : ''}/>`;
    if (q.t === 'fill') return `<path d="${q.d}" fill="${col(q.fill)}" stroke="${col(q.c)}" stroke-width="${fp(q.w)}" stroke-linejoin="round"/>`;
    // id は形から決める（同じ入力なら同じ出力。以前は乱数で毎回変わった。#139 の 6）。
    // 同じページに並べても、形が違えば別の id になり、同じ形なら同じ切り抜きを指すので困らない
    if (q.t === 'clip'){ const id = 'fc' + (++n) + '-' + svgIdHash(q.d); return `<clipPath id="${id}"><path d="${q.d}"/></clipPath><g clip-path="url(#${id})">${q.parts.map(one).join('')}</g>`; }
    return '';
  };
  return parts.map(one).join('');
}

/** 棚の見本：ポーズを1枚の SVG にする（高さ h px の枠に収める） */
export function figurePoseSvg(id, base, colors){
  const L = { ...figureFromPose(id, base), x:0, y:0, scale:100 };
  const box = { x:0, y:0, w:100, h:100 };
  const b = figureBounds(L, box), pad = b.h * .06, w = Math.max(b.w, b.h * .8) + pad * 2, h = b.h + pad * 2;
  const vx = b.x + b.w / 2 - w / 2, vy = b.y - pad;
  return `<svg viewBox="${fp(vx)} ${fp(vy)} ${fp(w)} ${fp(h)}" aria-hidden="true">${figurePartsSvg(figureParts(L, box), colors)}</svg>`;
}

/** 人形の層の値（状態・仕様の出力用）。id・kind を含み、配列と joints は複製する */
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
