import type { Vec3 } from './vec.js';

export type MapShape = 'flat' | 'planet';

export interface SurfaceConfig {
  shape?: MapShape;              // 없으면 'flat'
  floorSize: number;             // flat 전용
  playZone: number;              // flat 전용
  seed: number;
  planetRadius?: number | null;  // planet 전용
  layout?: unknown;              // planet 전용
}

export interface TangentBasis { forward: Vec3; right: Vec3; up: Vec3 }

/** 모든 위치 계산(위쪽 방향, 땅 높이, 표면 이동, 표면 거리)의 기준 */
export interface Surface {
  readonly kind: MapShape;
  up(p: Vec3): Vec3;
  groundHeight(p: Vec3): number;
  snapToGround(p: Vec3, lift?: number): Vec3;
  tangentBasis(p: Vec3): TangentBasis;
  /** v에서 up 성분을 뺀다 (정규화하지 않음) */
  project(p: Vec3, v: Vec3): Vec3;
  /** from에서 to로 향하는 접평면 단위벡터. 거리가 거의 0이면 null */
  tangentToward(from: Vec3, to: Vec3): Vec3 | null;
  /** dir을 접평면에 투영·정규화해서 dist만큼 이동. 투영 길이 0이면 제자리 */
  moveAlong(p: Vec3, dir: Vec3, dist: number): { pos: Vec3; dir: Vec3 };
  distance(a: Vec3, b: Vec3): number;
  randomPoint(rand: () => number): Vec3;
  farPointFrom(p: Vec3): Vec3;
  keepInside(p: Vec3, area: 'play' | 'floor'): Vec3;
  /** 맵에 정해 둔 스폰 지점(땅 위 lift 1). flat은 [] */
  spawnPoints(kind: 'players' | 'boss' | 'residents'): Vec3[];
}
