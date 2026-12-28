"""試験用の GLB を書く（試験 figure3d-glb.mjs・figure3d-bench.mjs の照合用）。

core（src/core.mjs）の GLB の読み込み（readGlb・fig3dModelFromGlb）とは別に、glTF 2.0 の仕様どおりに Python で書く。
正しいモデルと、受け入れ規約から外れたモデル（opt で指定）を作る。

入力（標準入力の JSON）：
  { parts:[{ name, origin:[x,y,z], pos:[世界の座標…], idx:[…] }],
    lines:[{ name, origin, pos:[線分の両端…], nrm:[…] または null }],
    empties:[{ name, translation }],
    opt:{ nested, parents, uint32, stride, split, rotate, rotate_parent, quantize, draco, uri, materials, image, skin, anim, extra, big,
          body（体型の表を extras.komacut.body に）, body_at（'root'・'scene'）, body_text（JSON の文字で入れる）, morph（部品に morph target を足す） } }
出力（標準出力）：GLB のバイト列
"""
import json
import struct
import sys
import zlib


def png_bytes(w, h):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    raw = b''.join(b'\0' + b'\x80' * w for _ in range(h))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


def jpeg_bytes(w, h):
    # 見出しだけの JPEG（SOI・APP0・SOF0・EOI）。大きさを読む試験に使う
    app0 = b'\xff\xe0' + struct.pack('>H', 16) + b'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'
    sof0 = b'\xff\xc0' + struct.pack('>HBHHB', 17, 8, h, w, 3) + b'\x01\x11\0\x02\x11\0\x03\x11\0'
    return b'\xff\xd8' + app0 + sof0 + b'\xff\xd9'


def main():
    job = json.load(sys.stdin)
    o = job.get('opt', {})
    binary, views, accs, nodes, meshes, by_name = bytearray(), [], [], [], [], {}

    def view(data, target=None, stride=None):
        while len(binary) % 4:
            binary.append(0)
        v = {'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)}
        if stride:
            v['byteStride'] = stride
        if target:
            v['target'] = target
        binary.extend(data)
        views.append(v)
        return len(views) - 1

    def acc(vi, ctype, count, kind, **kw):
        a = {'bufferView': vi, 'componentType': ctype, 'count': count, 'type': kind}
        a.update(kw)
        accs.append(a)
        return len(accs) - 1

    def positions(local, quant=False):
        n = len(local) // 3
        if quant:  # 16ビットの正規化（量子化）。規約では読めない
            return acc(view(struct.pack('<%dh' % len(local), *[int(max(-1, min(1, v)) * 32767) for v in local])), 5122, n, 'VEC3', normalized=True)
        if o.get('stride'):  # 1つの頂点を 16 バイトおきに置く（byteStride）
            return acc(view(b''.join(struct.pack('<3f', *local[3 * i:3 * i + 3]) + b'\0' * 4 for i in range(n)), 34962, 16), 5126, n, 'VEC3')
        return acc(view(struct.pack('<%df' % len(local), *local), 34962), 5126, n, 'VEC3',
                   min=[min(local[k::3]) for k in range(3)], max=[max(local[k::3]) for k in range(3)])

    def indices(idx):
        if o.get('uint32'):
            return acc(view(struct.pack('<%dI' % len(idx), *idx), 34963), 5125, len(idx), 'SCALAR')
        return acc(view(struct.pack('<%dH' % len(idx), *idx), 34963), 5123, len(idx), 'SCALAR')

    for p in job['parts']:
        org = p['origin']
        local = [v - org[i % 3] for i, v in enumerate(p['pos'])]
        idx = p['idx']
        if o.get('split'):  # 三角形ごとに頂点を分ける（UV の継ぎ目で分かれた頂点と同じ形）
            local = [c for t in idx for c in local[3 * t:3 * t + 3]]
            idx = list(range(len(idx)))
        prim = {'attributes': {'POSITION': positions(local, o.get('quantize') == p['name'])}, 'indices': indices(idx), 'mode': 4}
        if o.get('morph') == p['name']:  # 体型の morph target（body_full）。点の数と並びは元の形と同じ
            prim['targets'] = [{'POSITION': positions([v * 0.05 for v in local])}]
            meshes_extras = {'targetNames': ['body_full']}
        else:
            meshes_extras = None
        if o.get('materials'):
            prim['material'] = 0
        meshes.append({'primitives': [prim], **({'extras': meshes_extras} if meshes_extras else {})})
        node = {'name': p['name'], 'mesh': len(meshes) - 1, 'translation': org}
        if o.get('rotate') == p['name']:
            node['rotation'] = [0, 0.3826834, 0, 0.9238795]
        nodes.append(node)
        by_name[p['name']] = len(nodes) - 1
    for line in job.get('lines', []):
        org = line['origin']
        attrs = {'POSITION': positions([v - org[i % 3] for i, v in enumerate(line['pos'])])}
        if line.get('nrm'):
            attrs['NORMAL'] = acc(view(struct.pack('<%df' % len(line['nrm']), *line['nrm']), 34962), 5126, len(line['nrm']) // 3, 'VEC3')
        meshes.append({'primitives': [{'attributes': attrs, 'mode': 1}]})
        nodes.append({'name': line['name'], 'mesh': len(meshes) - 1, 'translation': org})
        by_name[line['name']] = len(nodes) - 1
    for e in job.get('empties', []):
        nodes.append({'name': e['name'], 'translation': e.get('translation', [0, 0, 0])})
    for x in o.get('extra', []):
        nodes.append({'name': x})

    roots = list(range(len(nodes)))
    if o.get('nested'):  # 部品を親子にし、位置は親からの相対にする
        world = {name: list(nodes[i]['translation']) for name, i in by_name.items()}
        for bone, parent in o['parents'].items():
            if parent is None:
                continue
            c, pn = by_name['part_' + bone], by_name['part_' + parent]
            nodes[pn].setdefault('children', []).append(c)
            nodes[c]['translation'] = [world['part_' + bone][i] - world['part_' + parent][i] for i in range(3)]
        children = {c for n in nodes for c in n.get('children', [])}
        roots = [i for i in range(len(nodes)) if i not in children]
    if o.get('rotate_parent'):  # すべてを回転のある親の下に入れる（FBX から変換したモデルによくある形）
        nodes.append({'name': 'Armature', 'rotation': [0.7071068, 0, 0, 0.7071068], 'children': roots})
        roots = [len(nodes) - 1]

    gltf = {'asset': {'version': '2.0', 'generator': 'komacut test'}, 'scene': 0, 'scenes': [{'nodes': roots}],
            'nodes': nodes, 'meshes': meshes, 'accessors': accs, 'bufferViews': views}
    if o.get('materials'):
        gltf['materials'] = [{'name': 'm%d' % i} for i in range(o['materials'])]
    if o.get('image'):
        img = png_bytes(64, 32) if o['image'] == 'png' else jpeg_bytes(48, 24)
        gltf['images'] = [{'bufferView': view(img), 'mimeType': 'image/png' if o['image'] == 'png' else 'image/jpeg'}]
        gltf['textures'] = [{'source': 0}]
    if o.get('skin'):
        gltf['skins'] = [{'joints': [0]}]
    if o.get('anim'):
        gltf['animations'] = [{'channels': [], 'samplers': []}]
    if o.get('draco'):
        gltf['extensionsUsed'] = ['KHR_draco_mesh_compression']
    if 'body' in o:
        table = json.dumps(o['body']) if o.get('body_text') else o['body']
        (gltf['scenes'][0] if o.get('body_at') == 'scene' else gltf).setdefault('extras', {})['komacut'] = {'body': table}
    if o.get('big'):
        view(bytes(o['big']))
    while len(binary) % 4:
        binary.append(0)
    buf = {'byteLength': len(binary)}
    if o.get('uri'):
        buf['uri'] = 'model.bin'
    gltf['buffers'] = [buf]
    js = json.dumps(gltf, separators=(',', ':')).encode()
    while len(js) % 4:
        js += b' '
    head = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary))
    sys.stdout.buffer.write(head + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binary), 0x004E4942) + bytes(binary))


if __name__ == '__main__':
    main()
