import type { Vec3 } from './vec.js';
import { vec } from './vec.js';
import type { Surface, TangentBasis } from './types.js';
import type { PlanetLayout, LatLon } from './layout.js';
import { latLonToDir, angleBetween } from './latlon.js';
import { terrainHeight } from './terrain.js';

const NEAR_ZERO = 1e-6;
const Y_AXIS: Vec3 = { x: 0, y: 1, z: 0 };

/** 행성 구현. 중심은 원점. 메서드는 this를 쓰지 않는다 */
export function createPlanetSurface(planetRadius: number, layout: PlanetLayout): Surface {
  const up = (p: Vec3): Vec3 => {
    const n = vec.normalize(p);
    return n.x === 0 && n.y === 0 && n.z === 0 ? { ...Y_AXIS } : n;
  };
  const groundHeight = (p: Vec3): number => planetRadius + terrainHeight(layout, planetRadius, up(p));
  const snapToGround = (p: Vec3, lift = 0): Vec3 => vec.scale(up(p), groundHeight(p) + lift);
  const project = (p: Vec3, v: Vec3): Vec3 => {
    const u = up(p);
    return vec.sub(v, vec.scale(u, vec.dot(v, u)));
  };
  const tangentBasis = (p: Vec3): TangentBasis => {
    const u = up(p);
    const ref = Math.abs(u.y) > 0.999 ? { x: 0, y: 0, z: -1 } : Y_AXIS;
    const forward = vec.normalize(project(p, ref));
    return { forward, right: vec.cross(forward, u), up: u };
  };
  const rotate = (v: Vec3, k: Vec3, cos: number, sin: number): Vec3 => {
    const kv = vec.cross(k, v);
    const d = vec.dot(k, v) * (1 - cos);
    return {
      x: v.x * cos + kv.x * sin + k.x * d,
      y: v.y * cos + kv.y * sin + k.y * d,
      z: v.z * cos + kv.z * sin + k.z * d,
    };
  };
  const toPoints = (list: LatLon[]): Vec3[] =>
    list.map(([lat, lon]) => snapToGround(vec.scale(latLonToDir(lat, lon), planetRadius), 1));

  return {
    kind: 'planet',
    up,
    groundHeight,
    snapToGround,
    tangentBasis,
    project,
    tangentToward(from, to) {
      const u = up(from);
      const n = vec.normalize(to);
      const t = vec.sub(n, vec.scale(u, vec.dot(n, u)));
      if (vec.length(t) < NEAR_ZERO) return null;
      return vec.normalize(t);
    },
    moveAlong(p, dir, dist) {
      const t = vec.normalize(project(p, dir));
      if (t.x === 0 && t.y === 0 && t.z === 0) return { pos: { ...p }, dir: t };
      const u = up(p);
      const k = vec.normalize(vec.cross(u, t));
      const theta = dist / vec.length(p);
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      return { pos: rotate(p, k, cos, sin), dir: rotate(t, k, cos, sin) };
    },
    distance: (a, b) => angleBetween(a, b) * planetRadius,
    randomPoint(rand) {
      const y = 2 * rand() - 1;
      const phi = 2 * Math.PI * rand();
      const r = Math.sqrt(1 - y * y);
      return snapToGround({ x: r * Math.cos(phi) * planetRadius, y: y * planetRadius, z: r * Math.sin(phi) * planetRadius }, 1);
    },
    farPointFrom: (p) => snapToGround(vec.scale(p, -1), 1),
    keepInside: (p) => p,
    spawnPoints: (kind) => toPoints(layout.spawns[kind]),
  };
}
