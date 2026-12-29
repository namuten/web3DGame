// 행성 지형 높이. 서버·클라이언트·어드민이 같은 값을 내야 하므로 공식을 바꾸지 않는다.
import type { Vec3 } from './vec.js';
import { vec } from './vec.js';
import { latLonToDir, angleBetween } from './latlon.js';
import type { Building, PlanetLayout } from './layout.js';

/** 건물 바닥 덩어리들(가장 낮은 offset[1])이 차지하는 로컬 (x,z) 사각형 */
export function groundRect(b: Building): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const lowest = Math.min(...b.chunks.map(c => c.offset[1]));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const c of b.chunks) {
    if (c.offset[1] !== lowest) continue;
    minX = Math.min(minX, c.offset[0] - c.size[0] / 2);
    maxX = Math.max(maxX, c.offset[0] + c.size[0] / 2);
    minZ = Math.min(minZ, c.offset[2] - c.size[2] / 2);
    maxZ = Math.max(maxZ, c.offset[2] + c.size[2] / 2);
  }
  return { minX, maxX, minZ, maxZ };
}

/** 바닥 사각형 대각선 길이의 절반 */
export function footprintRadius(b: Building): number {
  const r = groundRect(b);
  return Math.hypot(r.maxX - r.minX, r.maxZ - r.minZ) / 2;
}

const bump = (s: number, r: number) => (s < r ? 0.5 * (1 + Math.cos(Math.PI * s / r)) : 0);

function baseHeight(layout: PlanetLayout, R: number, dir: Vec3): number {
  let h = 0;
  for (const f of layout.terrain) {
    if (f.type === 'noise') {
      const p = vec.scale(dir, R * f.scale);
      h += f.amplitude * 0.5 * (Math.sin(p.x + f.seed) * Math.cos(p.z + 1.3 * f.seed) + Math.sin(1.7 * p.y + 0.7 * f.seed));
      continue;
    }
    const s = angleBetween(dir, latLonToDir(f.lat, f.lon)) * R;
    if (f.type === 'hill') h += f.height * bump(s, f.radius);
    else if (f.type === 'valley') h -= f.depth * bump(s, f.radius);
    else {
      const inner = f.radius - f.edge;
      if (s <= inner) h += f.height;
      else if (s < f.radius) h += f.height * 0.5 * (1 + Math.cos(Math.PI * (s - inner) / f.edge));
    }
  }
  return h;
}

/** planetRadius 기준 높이 (+면 위). dir은 단위벡터 */
export function terrainHeight(layout: PlanetLayout, planetRadius: number, dir: Vec3): number {
  let h = baseHeight(layout, planetRadius, dir);
  for (const b of layout.buildings) {
    const center = latLonToDir(b.lat, b.lon);
    const s = angleBetween(dir, center) * planetRadius;
    const fr = footprintRadius(b) + 2;
    const w = s <= fr ? 1 : s >= fr + 4 ? 0 : 0.5 * (1 + Math.cos(Math.PI * (s - fr) / 4));
    if (w === 0) continue;
    const hc = baseHeight(layout, planetRadius, center);
    h = h + (hc - h) * w;
  }
  return h;
}
