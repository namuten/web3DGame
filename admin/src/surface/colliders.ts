// 건물 덩어리와 소품의 충돌 상자(OBB). 서버(보스·주민 이동)와 클라이언트(플레이어 이동)가 같은 상자를 쓴다.
// 상자 모양은 client/src/game/buildings.ts 가 그리는 모양과 같다. three.js 없이 {x,y,z}만 쓴다.
import type { Vec3 } from './vec.js';
import { vec } from './vec.js';
import type { Surface } from './types.js';
import type { PlanetLayout, Prop } from './layout.js';
import { latLonToDir } from './latlon.js';

export interface Obb {
  /** 건물이면 건물 id(무너진 건물을 걸러낼 때 씀), 소품이면 `prop_<번호>` */
  id: string;
  kind: 'building' | 'prop';
  center: Vec3;
  /** 길이 1짜리 세 축 (서로 수직). 건물은 [오른쪽, 위, 뒤쪽(= −앞)] */
  axes: [Vec3, Vec3, Vec3];
  /** 각 축 방향의 반 크기 */
  half: Vec3;
}

/** 소품 종류별 상자 (크기는 전체 길이, y는 바닥에서 올라간 높이). prop.scale을 곱한다 */
const PROP_BOX: Record<Prop['type'], { size: [number, number, number] }> = {
  tree: { size: [0.7, 2.0, 0.7] },   // 줄기만 (잎은 머리 위라 통과해도 됨)
  rock: { size: [1.6, 1.4, 1.6] },
  lamp: { size: [0.3, 4.2, 0.3] },
  bench: { size: [2.0, 1.2, 0.7] },
};

/** three.js Quaternion.setFromUnitVectors(from, to) 와 같은 회전 (쿼터니언 x,y,z,w) */
function quatFromUnitVectors(from: Vec3, to: Vec3): [number, number, number, number] {
  let r = vec.dot(from, to) + 1;
  let q: [number, number, number, number];
  if (r < 1e-6) {
    r = 0;
    q = Math.abs(from.x) > Math.abs(from.z) ? [-from.y, from.x, 0, 0] : [0, -from.z, from.y, 0];
  } else {
    const c = vec.cross(from, to);
    q = [c.x, c.y, c.z, r];
  }
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function rotate(q: [number, number, number, number], v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

/** 소품마다 땅에 붙은 상자. 클라이언트처럼 up에 맞춰 최소 회전만 한다(heading 없음) */
export function propColliders(layout: PlanetLayout, surface: Surface): Obb[] {
  return layout.props.map((p, i) => {
    const dir = latLonToDir(p.lat, p.lon);
    const base = surface.snapToGround(dir, 0);
    const up = surface.up(dir);
    const q = quatFromUnitVectors({ x: 0, y: 1, z: 0 }, up);
    const axes: [Vec3, Vec3, Vec3] = [
      rotate(q, { x: 1, y: 0, z: 0 }), rotate(q, { x: 0, y: 1, z: 0 }), rotate(q, { x: 0, y: 0, z: 1 }),
    ];
    const s = p.scale ?? 1;
    const [sx, sy, sz] = PROP_BOX[p.type].size;
    return {
      id: `prop_${i}`, kind: 'prop' as const,
      center: vec.add(base, vec.scale(axes[1], (sy * s) / 2)),   // 바닥이 땅에 닿게
      axes, half: { x: (sx * s) / 2, y: (sy * s) / 2, z: (sz * s) / 2 },
    };
  });
}

/** 건물 덩어리(chunks)마다 상자 하나. 클라이언트 buildOneBuilding이 만드는 덩어리 상자와 같다 */
export function buildingColliders(layout: PlanetLayout, surface: Surface): Obb[] {
  const out: Obb[] = [];
  for (const b of layout.buildings) {
    const base = surface.snapToGround(latLonToDir(b.lat, b.lon), 0);
    const t = surface.tangentBasis(base);
    const h = (b.heading * Math.PI) / 180;
    const forward = vec.add(vec.scale(t.forward, Math.cos(h)), vec.scale(t.right, Math.sin(h)));
    const right = vec.sub(vec.scale(t.right, Math.cos(h)), vec.scale(t.forward, Math.sin(h)));
    const axes: [Vec3, Vec3, Vec3] = [right, t.up, vec.scale(forward, -1)]; // 로컬 x, y, z
    for (const c of b.chunks) {
      const local = { x: c.offset[0], y: c.offset[1] + c.size[1] / 2, z: c.offset[2] };
      const center = vec.add(base, vec.add(vec.scale(axes[0], local.x), vec.add(vec.scale(axes[1], local.y), vec.scale(axes[2], local.z))));
      out.push({ id: b.id, kind: 'building', center, axes, half: { x: c.size[0] / 2, y: c.size[1] / 2, z: c.size[2] / 2 } });
    }
  }
  return out;
}
