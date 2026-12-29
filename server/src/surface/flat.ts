import type { Vec3 } from './vec.js';
import { vec } from './vec.js';
import type { Surface, SurfaceConfig } from './types.js';

const UP: Vec3 = { x: 0, y: 1, z: 0 };
const NEAR_ZERO = 1e-6;

export function createFlatSurface(config: SurfaceConfig): Surface {
  const half = config.floorSize / 2;

  const groundHeight = (p: Vec3): number => {
    if (Math.abs(p.x) > half || Math.abs(p.z) > half) return -60;
    const s = config.seed;
    return (Math.sin(p.x * 0.04 + s) * Math.cos(p.z * 0.04 + s) * 4.5) +
           (Math.sin(p.x * 0.1 + p.z * 0.07) * 2.0) +
           (Math.cos(p.x * 0.2) * Math.sin(p.z * 0.2) * 0.5);
  };
  const project = (_p: Vec3, v: Vec3): Vec3 => ({ x: v.x, y: 0, z: v.z });
  const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));

  return {
    kind: 'flat',
    up: () => ({ ...UP }),
    groundHeight,
    snapToGround: (p, lift = 0) => ({ x: p.x, y: groundHeight(p) + lift, z: p.z }),
    tangentBasis: () => ({ forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { ...UP } }),
    project,
    tangentToward(from, to) {
      const d = project(from, vec.sub(to, from));
      if (vec.length(d) < NEAR_ZERO) return null;
      return vec.normalize(d);
    },
    moveAlong(p, dir, dist) {
      const d = vec.normalize(project(p, dir));
      if (d.x === 0 && d.z === 0) return { pos: { ...p }, dir: d };
      return { pos: { x: p.x + d.x * dist, y: p.y, z: p.z + d.z * dist }, dir: d };
    },
    distance: (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
    randomPoint(rand) {
      const range = config.playZone * 0.8;
      return { x: (rand() - 0.5) * range, y: 1, z: (rand() - 0.5) * range };
    },
    farPointFrom(p) {
      const sign = (v: number) => (v >= 0 ? 1 : -1);
      const edge = config.playZone * 0.4;
      return { x: -sign(p.x) * edge, y: 1, z: -sign(p.z) * edge };
    },
    spawnPoints: () => [],
    keepInside(p, area) {
      const lim = (area === 'play' ? config.playZone : config.floorSize) / 2;
      return { x: clamp(p.x, lim), y: p.y, z: clamp(p.z, lim) };
    },
  };
}
