import type { Vec3, Surface } from '../surface/index.js';

export interface MonsterLike {
  position: Vec3;
  speed: number;
  baseSpeed: number;
  slowUntil?: number;
  immuneUntil?: Partial<Record<'slow' | 'knockback', number>>;
}

const SLOW_MS = 2000;
const IMMUNE_MS = 3000;

export function applyMonsterStatus(
  m: MonsterLike, kind: 'slow' | 'knockback', dir: Vec3, force: number, surface: Surface, now: number,
): boolean {
  if (now < (m.immuneUntil?.[kind] ?? 0)) return false;

  if (kind === 'slow') {
    m.slowUntil = now + SLOW_MS;
  } else {
    const moved = surface.keepInside(surface.moveAlong(m.position, dir, force).pos, 'play');
    // 행성에서는 위치 전체가 바뀌므로 땅에 다시 붙인다. 평면은 y가 그대로다
    const final = surface.kind === 'planet' ? surface.snapToGround(moved, 0) : moved;
    m.position.x = final.x;
    m.position.y = final.y;
    m.position.z = final.z;
  }
  m.immuneUntil = { ...m.immuneUntil, [kind]: now + IMMUNE_MS };
  return true;
}

export function effectiveSpeed(m: MonsterLike, now: number): number {
  return now < (m.slowUntil ?? 0) ? m.baseSpeed * 0.5 : m.baseSpeed;
}
