import { test, expect } from 'vitest';
import { createDummies, stepDummies } from '../src/skills/dummies.js';

test('creates a fixed dummy and a moving dummy', () => {
  const d = createDummies();
  expect(d.map((x) => x.id)).toEqual(['dummy_0', 'dummy_1']);
  expect(d[0]!.position).toEqual({ x: 0, y: 0, z: -10 });
  expect(d[0]!.moving).toBe(false);
  expect(d[1]!.moving).toBe(true);
  expect(d[1]!.position.z).toBe(-18);
});

test('fixed dummy does not move', () => {
  const d = createDummies();
  for (let i = 0; i < 100; i++) stepDummies(d, 100);
  expect(d[0]!.position).toEqual({ x: 0, y: 0, z: -10 });
});

test('moving dummy stays within [-8, 8] for 10s and reverses at least once', () => {
  const d = createDummies();
  const startDir = d[1]!.dir;
  let reversals = 0;
  let prevDir = startDir;
  for (let i = 0; i < 100; i++) {
    stepDummies(d, 100);
    const m = d[1]!;
    expect(m.position.x).toBeGreaterThanOrEqual(-8);
    expect(m.position.x).toBeLessThanOrEqual(8);
    expect(m.position.z).toBe(-18);
    if (m.dir !== prevDir) { reversals++; prevDir = m.dir; }
  }
  expect(reversals).toBeGreaterThanOrEqual(1);
});

test('moving dummy moves at 3 units per second', () => {
  const d = createDummies();
  const x0 = d[1]!.position.x;
  stepDummies(d, 500);
  expect(Math.abs(d[1]!.position.x - x0)).toBeCloseTo(1.5);
});
