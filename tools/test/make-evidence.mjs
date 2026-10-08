/**
 * 切り抜きの比較画像を作る（docs/evidence/ に置いてあるものの作り直し用）。
 *
 * 黒髪・細い線・純マゼンタに近いピンクの服・腕と体のあいだの閉じた隙間を
 * 含む見本を作り、抜いた結果を「市松・白・黒」に合成して並べる。
 * 数字だけでは分からない「縁が汚くないか・必要な部分が消えていないか」を
 * 人が目で確かめるための材料。
 *
 * 使い方: node tools/test/make-evidence.mjs [出力先]
 * 必要なもの: python3 と Pillow（PNGの読み書きと合成に使う。自前実装しない）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { cutout } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const OUT = path.resolve(process.argv[2] || path.join(HERE, '../../docs/evidence'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-evidence-'));
fs.mkdirSync(OUT, { recursive: true });

const PY_MAKE = `
from PIL import Image, ImageDraw
import sys
d0 = sys.argv[1]
S = 4                       # 4倍で描いて縮小＝アンチエイリアス（実際の生成画像と同じく境目が混ざる）
W = H = 256
im = Image.new('RGB', (W*S, H*S), (255, 0, 255))
d = ImageDraw.Draw(im)
def P(pts): return [(x*S, y*S) for x, y in pts]
d.ellipse([80*S, 20*S, 176*S, 110*S], fill=(18, 18, 22))            # 黒髪
d.ellipse([92*S, 60*S, 164*S, 140*S], fill=(252, 220, 196))         # 顔
for x in range(96, 160, 8):                                          # 前髪の細い線
    d.line(P([(x, 62), (x+3, 96)]), fill=(18, 18, 22), width=S)
d.polygon(P([(76,150),(180,150),(196,244),(60,244)]), fill=(255, 20, 200))  # 服（下端に接する）
d.polygon(P([(76,158),(30,196),(38,208),(84,176)]), fill=(252, 220, 196))   # 腕（体との間に隙間ができる）
d.polygon(P([(30,196),(38,208),(78,226),(82,212)]), fill=(252, 220, 196))
d.line(P([(76,150),(180,150)]), fill=(18,18,22), width=S)            # 細い輪郭線
im = im.resize((W, H), Image.LANCZOS)
# 実機で起きたこと：背景色に合わせた縁の光（リムライト）をモデルが描いてしまう。
# 境目のにじみだけでなく、この「絵として塗られたマゼンタ」も再現して試す。
# シルエットの内側 4px の帯にだけマゼンタを 45% 重ねる
from PIL import ImageFilter, ImageChops
mask = Image.new('L', (W, H), 0)
md = ImageDraw.Draw(mask)
md.ellipse([80, 20, 176, 110], fill=255)
md.polygon([(76,150),(180,150),(196,244),(60,244)], fill=255)
eroded = mask.filter(ImageFilter.MinFilter(9))
band = ImageChops.subtract(mask, eroded).filter(ImageFilter.GaussianBlur(1.2))
im = Image.composite(Image.new('RGB', (W, H), (255, 0, 255)), im,
                     band.point(lambda v: int(v * 0.45)))
im.save(d0 + '/original.png')
im.convert('RGBA').tobytes()
open(d0 + '/raw.bin', 'wb').write(im.convert('RGBA').tobytes())
print(W, H)
`;
const [w, h] = execFileSync('python3', ['-c', PY_MAKE, TMP], { encoding: 'utf8' }).trim().split(' ').map(Number);

const buf = fs.readFileSync(TMP + '/raw.bin');
const run = (strength) => {
  const a = new Uint8ClampedArray(buf.length);
  a.set(new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length));
  const r = cutout(a, w, h, strength ? { strength } : {});
  return { a, r };
};
const normal = run(null);
const strong = run('strong');
const report = normal.r;
fs.writeFileSync(TMP + '/out.bin', Buffer.from(normal.a.buffer, normal.a.byteOffset, normal.a.length));
fs.writeFileSync(TMP + '/out-strong.bin', Buffer.from(strong.a.buffer, strong.a.byteOffset, strong.a.length));

const PY_SHEET = `
from PIL import Image, ImageDraw
import sys
d0, out, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
chk = Image.new('RGB', (w, h), (255,255,255)); dr = ImageDraw.Draw(chk)
for y in range(0, h, 16):
    for x in range(0, w, 16):
        if (x//16 + y//16) % 2: dr.rectangle([x, y, x+15, y+15], fill=(205,205,215))
def load(name):
    return Image.frombytes('RGBA', (w, h), open(d0 + '/' + name, 'rb').read())
def comp(im, bg):
    c = (chk.convert('RGBA') if bg == 'chk' else Image.new('RGBA', (w, h), bg))
    c = c.copy(); c.alpha_composite(im); return c.convert('RGB')
im  = load('out.bin')
ims = load('out-strong.bin')
halos = []
for tag, pic in (('', im), ('-strong', ims)):
    comp(pic, (255,255,255,255)).save(d0 + f'/on-white{tag}.png')
    comp(pic, (0,0,0,255)).save(d0 + f'/on-black{tag}.png')
    comp(pic, 'chk').save(d0 + f'/on-checker{tag}.png')
    px = pic.load()
    halos.append(sum(1 for y in range(h) for x in range(w)
        if px[x,y][3] > 16 and min(px[x,y][0], px[x,y][2]) - px[x,y][1] > 60))
rows = [('original.png','1. moto (magenta bg)'), ('on-checker.png','2. cut (normal)'),
        ('on-white.png','3. normal / white'), ('on-checker-strong.png','4. cut (strong)'),
        ('on-white-strong.png','5. strong / white')]
sheet = Image.new('RGB', (w*len(rows)+8*(len(rows)+1), h+40), (28,32,42)); ds = ImageDraw.Draw(sheet)
for i, (f, label) in enumerate(rows):
    sheet.paste(Image.open(d0 + '/' + f).convert('RGB'), (8 + i*(w+8), 8))
    ds.text((10 + i*(w+8), h+16), label, fill=(220,225,235))
sheet.save(out + '/cutout-compare.png')
z = Image.new('RGB', (976, 404), (28,32,42))
for i, f in enumerate(['on-white.png', 'on-white-strong.png']):
    z.paste(Image.open(d0 + '/' + f).crop((70,20,190,120)).resize((480,400), Image.NEAREST), (i*496, 2))
z.save(out + '/cutout-edge-zoom.png')
px = im.load()
print(halos[0], halos[1], list(px[128,210]), list(px[128,30]), list(px[52,200]))
`;
const line = execFileSync('python3', ['-c', PY_SHEET, TMP, OUT, String(w), String(h)], { encoding: 'utf8' }).trim();
const [halo, haloStrong, ...rest] = line.split(' ');
fs.rmSync(TMP, { recursive: true, force: true });

console.log('切り抜きの報告:', JSON.stringify(report));
console.log('縁に残った背景色の画素: 通常', halo, ' / 強め', haloStrong);
console.log('強めの報告:', JSON.stringify(strong.r));
console.log('服・黒髪・腕の隙間:', rest.join(' '));
console.log('書き出し先:', OUT);
