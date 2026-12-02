import type { Vec3 } from './castRegistry.js';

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
  m: MonsterLike, kind: 'slow' | 'knockback', dir: Vec3, force: number, playZone: number, now: number,
): boolean {
  if (now < (m.immuneUntil?.[kind] ?? 0)) return false;

  if (kind === 'slow') {
    m.slowUntil = now + SLOW_MS;
  } else {
    const len = Math.hypot(dir.x, dir.z);
    if (len > 0) {
      const half = playZone / 2;
      m.position.x = Math.max(-half, Math.min(half, m.position.x + (dir.x / len) * force));
      m.position.z = Math.max(-half, Math.min(half, m.position.z + (dir.z / len) * force));
    }
  }
  m.immuneUntil = { ...m.immuneUntil, [kind]: now + IMMUNE_MS };
  return true;
}

export function effectiveSpeed(m: MonsterLike, now: number): number {
  return now < (m.slowUntil ?? 0) ? m.baseSpeed * 0.5 : m.baseSpeed;
}
