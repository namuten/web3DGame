import { test, expect } from 'vitest';
import { terrainHeight } from '../src/surface/terrain.js';
import { latLonToDir } from '../src/surface/latlon.js';

const minimalLayout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const L = (terrain: any[], buildings: any[] = []) => ({ ...minimalLayout, terrain, buildings });
const deg = (s: number) => (s / 400) * 180 / Math.PI;

test('hill peak, edge, outside', () => {
  const l = L([{ type: 'hill', lat: 0, lon: 0, radius: 40, height: 10 }]);
  expect(terrainHeight(l, 400, latLonToDir(0, 0))).toBeCloseTo(10, 9);
  expect(terrainHeight(l, 400, latLonToDir(deg(20), 0))).toBeCloseTo(5, 6);
  expect(terrainHeight(l, 400, latLonToDir(30, 0))).toBe(0);
});
test('valley and plateau', () => {
  expect(terrainHeight(L([{ type: 'valley', lat: 0, lon: 0, radius: 40, depth: 6 }]), 400, latLonToDir(0, 0))).toBeCloseTo(-6, 9);
  const p = L([{ type: 'plateau', lat: 0, lon: 0, radius: 50, height: 4, edge: 10 }]);
  expect(terrainHeight(p, 400, latLonToDir(deg(39), 0))).toBeCloseTo(4, 9);
  expect(terrainHeight(p, 400, latLonToDir(deg(45), 0))).toBeCloseTo(2, 6);
  expect(terrainHeight(p, 400, latLonToDir(deg(51), 0))).toBe(0);
});
test('noise is deterministic and bounded', () => {
  const l = L([{ type: 'noise', amplitude: 1.5, scale: 0.05, seed: 7 }]);
  for (const [a, b] of [[0, 0], [20, 40], [-70, 130]]) {
    const d = latLonToDir(a!, b!);
    const h = terrainHeight(l, 400, d);
    expect(terrainHeight(l, 400, d)).toBe(h);
    expect(Math.abs(h)).toBeLessThanOrEqual(1.5);
  }
});
test('ground flattened under building', () => {
  const hill = { type: 'hill', lat: 0, lon: 0, radius: 60, height: 20 };
  const b = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'tower', roof: false, climb: [], chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }] };
  const l = L([hill], [b]);
  const center = terrainHeight(l, 400, latLonToDir(0, 0));
  expect(terrainHeight(l, 400, latLonToDir(deg(5), 0))).toBeCloseTo(center, 6);
});
