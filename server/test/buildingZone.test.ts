import { test, expect } from 'vitest';
import { createPlanetSurface, buildingHeight, buildingMaxHp, dangerZone, insideDangerZone, buildingLocal } from '../src/surface/index.js';
import type { Building } from '../src/surface/index.js';
import { worldAt } from './fixtures/worldAt.js';

const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);
const b: Building = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'block', roof: false, climb: [],
  chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }] };

test('height, maxHp, zone', () => {
  expect(buildingHeight(b)).toBe(6);
  expect(buildingMaxHp(b)).toBe(150);
  expect(buildingMaxHp({ ...b, hp: 40 })).toBe(40);
  expect(dangerZone(b)).toEqual({ minX: -8, maxX: 8, minZ: -8, maxZ: 8 });
  expect(dangerZone(b, 1)).toEqual({ minX: -7, maxX: 7, minZ: -7, maxZ: 7 });
  const tall = { ...b, chunks: [{ id: 'c', size: [10, 20, 10] as [number, number, number], offset: [0, 0, 0] as [number, number, number] }] };
  expect(dangerZone(tall).maxX).toBeCloseTo(11, 9);
});
test('buildingLocal round trip and height', () => {
  const l = buildingLocal(b, surface, worldAt(b, 3, 2, -4));
  expect(l.x).toBeCloseTo(3, 3); expect(l.z).toBeCloseTo(-4, 3); expect(l.y).toBeCloseTo(2, 2);
});
test('insideDangerZone uses building-local frame', () => {
  expect(insideDangerZone(b, surface, worldAt(b, 7.5, 0, 0))).toBe(true);
  expect(insideDangerZone(b, surface, worldAt(b, 7.5, 0, 0), 1)).toBe(false);
  expect(insideDangerZone(b, surface, worldAt(b, 8.5, 0, 0))).toBe(false);
  expect(insideDangerZone(b, surface, worldAt(b, 0, 6, 0))).toBe(true);      // 옥상, 높이 제한 없음
  const rot = { ...b, heading: 45 };
  expect(insideDangerZone(rot, surface, worldAt(rot, 6.3, 0, 6.3))).toBe(true);
  expect(insideDangerZone(rot, surface, worldAt(rot, 9, 0, 0))).toBe(false);
});
