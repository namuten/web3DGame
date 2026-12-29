import { test, expect } from 'vitest';
import { createPlanetSurface, createSurface, latLonToDir, vec } from '../src/surface/index.js';

const minimalLayout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0], [10, 20], [-30, 90]], boss: [[0, 180]], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const s = createPlanetSurface(400, minimalLayout);

test('up and ground', () => {
  expect(s.up({ x: 0, y: 0, z: 10 })).toEqual({ x: 0, y: 0, z: 1 });
  expect(s.groundHeight({ x: 0, y: 0, z: 1 })).toBeCloseTo(400, 9);
  const g = s.snapToGround({ x: 0, y: 3, z: 4 }, 2); expect(Math.hypot(g.x, g.y, g.z)).toBeCloseTo(402, 9);
});
test('tangentBasis is orthonormal, right-handed like flat, stable at poles', () => {
  for (const p of [latLonToDir(0, 0), latLonToDir(45, 120), latLonToDir(89.99, 0), latLonToDir(-90, 0)]) {
    const { forward: f, right: r, up: u } = s.tangentBasis(vec.scale(p, 400));
    expect(vec.dot(f, u)).toBeCloseTo(0, 9); expect(vec.dot(r, u)).toBeCloseTo(0, 9); expect(vec.length(f)).toBeCloseTo(1, 9);
    const c = vec.cross(f, u);
    expect(c.x).toBeCloseTo(r.x, 9); expect(c.y).toBeCloseTo(r.y, 9); expect(c.z).toBeCloseTo(r.z, 9);
    expect(Number.isNaN(f.x + r.x)).toBe(false);
  }
});
test('moveAlong goes around the planet', () => {
  const start = { x: 0, y: 0, z: 400 };
  const quarter = s.moveAlong(start, { x: 0, y: 1, z: 0 }, Math.PI * 400 / 2);
  expect(quarter.pos.y).toBeCloseTo(400, 6); expect(quarter.dir.z).toBeCloseTo(-1, 6);
  const full = s.moveAlong(start, { x: 0, y: 1, z: 0 }, Math.PI * 2 * 400);
  expect(full.pos.z).toBeCloseTo(400, 6);
  expect(s.moveAlong(start, { x: 0, y: 0, z: 1 }, 10).pos).toEqual(start);
});
test('distance and tangentToward edge cases', () => {
  expect(s.distance({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: -400 })).toBeCloseTo(Math.PI * 400, 6);
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: 400 })).toBeNull();
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: -400 })).toBeNull();
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 400, y: 0, z: 0 })).toEqual({ x: 1, y: 0, z: expect.closeTo(0, 9) });
});
test('randomPoint, farPointFrom, keepInside, spawnPoints', () => {
  const r = s.randomPoint(() => 0.3); expect(vec.length(r)).toBeCloseTo(401, 9);
  const p = { x: 0, y: 0, z: 401 }; const far = s.farPointFrom(p);
  expect(far.z).toBeCloseTo(-401, 6);
  const q = { x: 1, y: 2, z: 3 }; expect(s.keepInside(q, 'play')).toEqual(q);
  expect(s.spawnPoints('players')).toHaveLength(3);
  expect(vec.length(s.spawnPoints('players')[0]!)).toBeCloseTo(401, 9);
  expect(createSurface({ floorSize: 400, playZone: 80, seed: 1 }).spawnPoints('boss')).toEqual([]);
});
test('createSurface picks planet only when valid', () => {
  const c = { floorSize: 400, playZone: 80, seed: 1, shape: 'planet' as const };
  expect(createSurface({ ...c, planetRadius: 400, layout: minimalLayout }).kind).toBe('planet');
  expect(createSurface({ ...c, planetRadius: 400, layout: null }).kind).toBe('flat');
  expect(createSurface({ ...c, planetRadius: 200, layout: minimalLayout }).kind).toBe('flat');
});
