import { test, expect } from 'vitest';
import { latLonToDir, dirToLatLon, angleBetween } from '../src/surface/latlon.js';
import { parseLayout } from '../src/surface/layout.js';

const min = { version: 1, seaLevel: -2, terrain: [], roads: [], buildings: [],
  spawns: { players: [[0,0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };

test('latLon round trip', () => {
  expect(latLonToDir(0, 0)).toEqual({ x: 0, y: 0, z: 1 });
  expect(latLonToDir(90, 0).y).toBeCloseTo(1, 10);
  const ll = dirToLatLon(latLonToDir(33, -120));
  expect(ll.lat).toBeCloseTo(33, 9); expect(ll.lon).toBeCloseTo(-120, 9);
});
test('angleBetween', () => {
  expect(angleBetween({x:0,y:0,z:1},{x:0,y:0,z:-1})).toBeCloseTo(Math.PI, 10);
  expect(angleBetween({x:0,y:0,z:5},{x:0,y:0,z:5})).toBe(0);
});
test('parseLayout accepts minimal layout and fills defaults', () => {
  const r = parseLayout(min);
  expect(r.ok).toBe(true);
  if (r.ok) { expect(r.layout.zones).toEqual([]); expect(r.layout.props).toEqual([]); }
});
test('parseLayout rejects bad input with messages', () => {
  expect(parseLayout(null).ok).toBe(false);
  const r = parseLayout({ version: 2 }); expect(r.ok).toBe(false);
  if (!r.ok) expect(r.errors.join()).toContain('version');
  const r2 = parseLayout({ ...min, terrain: [{ type: 'hill', lat: 95, lon: 0, radius: 10, height: 3 }] });
  expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.errors.join()).toContain('lat');
});
test('parseLayout accepts JSON string', () => {
  expect(parseLayout(JSON.stringify(min)).ok).toBe(true);
  expect(parseLayout('{nope').ok).toBe(false);
});
