/** 直す前（main 6bcc772）の GIF の色の対応・圧縮・組み立て（#239 の比べる相手）。
 * paletteMapper・lzwEncode・encodeGIF の本文を、src/core.mjs からそのまま写した。直さないこと。
 * 変えていない buildPalette と定数は、試す側の core から受け取る（片方だけ変わって比べられなくならないように）。
 * 関数の文字列をブラウザへ渡して同じものを作れるよう、外の名前を使わない1つの関数にしてある。
 */
export function gifBefore239({ buildPalette, GIF_PALETTE_MAX, PALETTE_CACHE_MAX, GIF_DIM_MAX }) {
  function paletteMapper(pal){
    // palは1〜256色の [r,g,b] 配列。範囲外は重い走査の前に拒否する。
    if (!Array.isArray(pal) || pal.length<1 || pal.length>GIF_PALETTE_MAX)
      throw Object.assign(new RangeError(`パレットは1〜${GIF_PALETTE_MAX}色の配列で指定してください`), {
        code:'BAD_PALETTE_SIZE', hint:`buildPalette の戻り値を使うか、1〜${GIF_PALETTE_MAX}件の [r,g,b] 配列を渡してください`
      });
    const cache=new Map();
    // cacheは純粋なメモ化（パレットとRGB→最近傍）。上限超過時は最古を捨て再計算するので、
    // 削除・再計算で最近傍の選択や出力画素は変わらない。無制限に増やさないための上限。
    const fn=(r,g,b)=>{
      const key=(r<<16)|(g<<8)|b;
      let idx=cache.get(key);
      if (idx!==undefined) return idx;
      let bd=Infinity; idx=0;
      for(let i=0;i<pal.length;i++){
        const dr=r-pal[i][0], dg=g-pal[i][1], db=b-pal[i][2];
        const d=dr*dr+dg*dg+db*db;
        if(d<bd){ bd=d; idx=i; if(!d) break; }
      }
      if (cache.size>=PALETTE_CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key,idx); return idx;
    };
    fn.cache=cache;
    return fn;
  }

  function lzwEncode(indices, minCodeSize){
    const clear=1<<minCodeSize, end=clear+1;
    let dict=new Map(), next=end+1, size=minCodeSize+1;
    const out=[]; let cur=0, bits=0;
    const push=code=>{
      cur |= code<<bits; bits += size;
      while(bits>=8){ out.push(cur&255); cur>>=8; bits-=8; }
    };
    const reset=()=>{ dict=new Map(); next=end+1; size=minCodeSize+1; };
    push(clear); reset();
    let prev=String(indices[0]);
    for(let i=1;i<indices.length;i++){
      const c=indices[i], key=prev+','+c;
      if (dict.has(key)) { prev=key; continue; }
      push(prev.includes(',') ? dict.get(prev) : +prev);
      if (next < 4096){ dict.set(key, next++); if (next-1 === (1<<size) && size<12) size++; }
      else { push(clear); reset(); }
      prev=String(c);
    }
    push(prev.includes(',') ? dict.get(prev) : +prev);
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
  function encodeGIF(frames, w, h, delayCs, opts){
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
      const idx=new Uint8Array(w*h);
      for(let i=0,p=0;i<idx.length;i++,p+=4)
        idx[i] = clear && f.data[p+3] < 128 ? 0
               : map(f.data[p],f.data[p+1],f.data[p+2]) + (clear ? 1 : 0);
      const mcs=Math.max(2,bitsPerPixel);
      push(mcs);
      // Compressed frames can exceed the engine's function-argument limit.
      // Append bytes without spreading them into a call; GIF block order is unchanged.
      for (const byte of lzwEncode(idx, mcs)) bytes.push(byte);
    });
    push(0x3B);
    return new Blob([new Uint8Array(bytes)], {type:'image/gif'});
  }
  return { paletteMapper, lzwEncode, encodeGIF };
}
