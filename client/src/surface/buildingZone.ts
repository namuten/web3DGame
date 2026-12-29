// 건물 로컬 좌표와 붕괴 위험 구역. 서버·클라이언트가 같은 계산을 쓴다.
import type { Vec3 } from './vec.js';
import { vec } from './vec.js';
import type { Surface } from './types.js';
import type { Building } from './layout.js';
import { latLonToDir } from './latlon.js';
import { groundRect } from './terrain.js';

/** 건물 한 채의 기본 내구도: 덩어리 수 × 150. layout의 hp가 있으면 그 값 */
export function buildingMaxHp(b: Building): number {
  return b.hp ?? b.chunks.length * 150;
}

/** 덩어리 윗면 최대 높이 (건물 바닥 기준) */
export function buildingHeight(b: Building): number {
  return Math.max(...b.chunks.map(c => c.offset[1] + c.size[1]));
}

/**
 * 월드 위치 → 건물 로컬 좌표. 로컬 y는 위쪽, −z는 북쪽을 heading도만큼 동쪽으로 돌린 방향, x는 오른쪽.
 * 로컬 y는 건물 중심 땅높이 기준 높이.
 */
export function buildingLocal(b: Building, surface: Surface, p: Vec3): Vec3 {
  const c = surface.snapToGround(latLonToDir(b.lat, b.lon), 0);
  const { forward, right, up } = surface.tangentBasis(c);
  const rel = vec.sub(p, c);
  const e = vec.dot(rel, right);
  const n = vec.dot(rel, forward);
  const h = (b.heading * Math.PI) / 180;
  return { x: e * Math.cos(h) - n * Math.sin(h), y: vec.dot(rel, up), z: -(n * Math.cos(h) + e * Math.sin(h)) };
}

export interface DangerZone { minX: number; maxX: number; minZ: number; maxZ: number }

/** 건물 바닥 사각형 + 사방 max(3, 높이 × 0.3). shrink만큼 안쪽으로 줄인다 */
export function dangerZone(b: Building, shrink = 0): DangerZone {
  const r = groundRect(b);
  const m = Math.max(3, buildingHeight(b) * 0.3) - shrink;
  return { minX: r.minX - m, maxX: r.maxX + m, minZ: r.minZ - m, maxZ: r.maxZ + m };
}

/** 위험 구역 안인가 (높이 제한 없음 — 옥상도 포함) */
export function insideDangerZone(b: Building, surface: Surface, p: Vec3, shrink = 0): boolean {
  const z = dangerZone(b, shrink);
  const l = buildingLocal(b, surface, p);
  return l.x >= z.minX && l.x <= z.maxX && l.z >= z.minZ && l.z <= z.maxZ;
}
