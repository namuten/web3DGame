import type { Vec3 } from './castRegistry.js';

export interface Dummy {
  id: 'dummy_0' | 'dummy_1';
  position: Vec3;
  moving: boolean;
  dir: 1 | -1;
}

const MOVE_SPEED = 3; // units per second
const X_MIN = -8;
const X_MAX = 8;

export function createDummies(): Dummy[] {
  return [
    { id: 'dummy_0', position: { x: 0, y: 0, z: -10 }, moving: false, dir: 1 },
    { id: 'dummy_1', position: { x: 0, y: 0, z: -18 }, moving: true, dir: 1 },
  ];
}

export function stepDummies(d: Dummy[], dtMs: number): void {
  const step = (MOVE_SPEED * dtMs) / 1000;
  for (const dummy of d) {
    if (!dummy.moving) continue;
    let x = dummy.position.x + dummy.dir * step;
    if (x > X_MAX) { x = X_MAX - (x - X_MAX); dummy.dir = -1; }
    else if (x < X_MIN) { x = X_MIN + (X_MIN - x); dummy.dir = 1; }
    dummy.position.x = Math.max(X_MIN, Math.min(X_MAX, x));
  }
}
