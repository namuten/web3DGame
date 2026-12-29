import type { Vec3 } from './vec.js';
import { vec } from './vec.js';

const DEG = Math.PI / 180;

/** 위도·경도(도) → 단위 방향. 북극 +y, (lat 0, lon 0) = +z */
export function latLonToDir(lat: number, lon: number): Vec3 {
  const la = lat * DEG;
  const lo = lon * DEG;
  return { x: Math.cos(la) * Math.sin(lo), y: Math.sin(la), z: Math.cos(la) * Math.cos(lo) };
}

export function dirToLatLon(d: Vec3): { lat: number; lon: number } {
  const n = vec.normalize(d);
  return {
    lat: Math.asin(Math.max(-1, Math.min(1, n.y))) / DEG,
    lon: Math.atan2(n.x, n.z) / DEG,
  };
}

/** 두 방향 사이 각도(라디안). 길이가 1이 아니어도 된다 */
export function angleBetween(a: Vec3, b: Vec3): number {
  const la = vec.length(a);
  const lb = vec.length(b);
  if (la === 0 || lb === 0) return 0;
  const c = vec.dot(a, b) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, c)));
}
