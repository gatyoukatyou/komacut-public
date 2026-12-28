"""3Dデッサン人形の骨格の計算を、core（src/core.mjs）とは別のやり方で行う（試験 figure3d-pose.mjs の照合用）。

core はクォータニオンの積と「点を回す式」で計算する。ここでは回転行列で計算し、
カメラも「世界を yaw・pitch で回してから、決まった位置から見る」組み立て方にして、同じ答えになるかを見る。

入力（標準入力の JSON）：{ bones:[[骨, 親], ...], tips:{末端: 骨}, target:[x,y,z], frame:高さ,
                          cases:[{ rest:{骨:[x,y,z]}, tipsRest:{末端:[x,y,z]}, bones:{骨:[x,y,z,w]}, root:[x,y,z],
                                   camera:{yaw, pitch, fov} }] }
出力（標準出力の JSON）：[{ joints:{骨:[x,y,z]}, tips:{末端:[x,y,z]}, proj:{名前:[x,y,z]} }]
"""
import json
import math
import sys


def quat_matrix(q):
    x, y, z, w = q
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def mat_vec(a, v):
    return [sum(a[i][k] * v[k] for k in range(3)) for i in range(3)]


def rot_x(t):
    c, s = math.cos(t), math.sin(t)
    return [[1, 0, 0], [0, c, -s], [0, s, c]]


def rot_y(t):
    c, s = math.cos(t), math.sin(t)
    return [[c, 0, s], [0, 1, 0], [-s, 0, c]]


IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]


def solve(job, case):
    rest, world, joints = case['rest'], {}, {}
    for bone, parent in job['bones']:
        local = quat_matrix(case['bones'][bone]) if bone in case['bones'] else IDENTITY
        if parent is None:
            world[bone] = local
            joints[bone] = [rest[bone][i] + case['root'][i] for i in range(3)]
            continue
        offset = [rest[bone][i] - rest[parent][i] for i in range(3)]
        moved = mat_vec(world[parent], offset)
        joints[bone] = [joints[parent][i] + moved[i] for i in range(3)]
        world[bone] = mat_mul(world[parent], local)
    tips = {}
    for tip, bone in job['tips'].items():
        offset = [case['tipsRest'][tip][i] - rest[bone][i] for i in range(3)]
        moved = mat_vec(world[bone], offset)
        tips[tip] = [joints[bone][i] + moved[i] for i in range(3)]

    cam = case['camera']
    fov = cam['fov']
    dist = job['frame'] / 2 / math.tan(math.radians(fov) / 2) if fov > 0 else 10.0
    # 世界を -yaw だけ縦軸で回し、+pitch だけ横軸で回すと、カメラは +Z の上（距離 dist）に来て、-Z の向きを見る
    view = mat_mul(rot_x(math.radians(cam['pitch'])), rot_y(-math.radians(cam['yaw'])))
    proj = {}
    for name, p in list(joints.items()) + list(tips.items()):
        c = mat_vec(view, [p[i] - job['target'][i] for i in range(3)])
        depth = dist - c[2]
        scale = dist / max(depth, 1e-3) if fov > 0 else 1.0
        proj[name] = [c[0] * scale, -c[1] * scale, depth]
    return {'joints': joints, 'tips': tips, 'proj': proj}


def main():
    job = json.load(sys.stdin)
    json.dump([solve(job, case) for case in job['cases']], sys.stdout)


if __name__ == '__main__':
    main()
