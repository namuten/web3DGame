import { test, expect } from 'vitest';
import { buildRoadGraph } from '../src/game/roadGraph.js';
import { createResidents, tickResidents, hitResident, toResidentSnapshot, RESIDENT } from '../src/game/residents.js';
import type { ResidentWorld } from '../src/game/residents.js';
import { layoutWithRoads, surface } from './fixtures/roadLayout.js';
import { vec } from '../src/surface/index.js';

const graph = buildRoadGraph(layoutWithRoads, surface);
const mkWorld = (players: ResidentWorld['players'] = []): ResidentWorld => {
  let s = 7; const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return { surface, graph, spawns: surface.spawnPoints('residents'), rand, players };
};
const make = (brave: boolean, w = mkWorld()) => {
  const r = createResidents(1, brave ? 1 : 0, [], w)[0]!;
  return { r, w };
};
const near = (r: { pos: any }) => surface.snapToGround(vec.add(r.pos, vec.scale(surface.tangentBasis(r.pos).right, 2)), 0);

test('createResidents: count, brave ratio, looks fallback', () => {
  const w = mkWorld();
  const list = createResidents(4, 0.5, [], w);
  expect(list.map(r => r.brave)).toEqual([true, true, false, false]);
  expect(list[0]!.look.bodyColor).toMatch(/^#/);
  expect(createResidents(2, 0, [], { ...w, graph: { nodes: [], neighbors: [] } })).toEqual([]);
});
test('walk moves along road at walkSpeed', () => {
  const { r, w } = make(false);
  const start = { ...r.pos };
  for (let i = 0; i < 20; i++) tickResidents([r], w, 0.1, i * 100, false);
  const d = surface.distance(start, r.pos);
  expect(d).toBeGreaterThan(4.5); expect(d).toBeLessThan(5.5);
});
test('walk turns back at a dead end without NaN', () => {
  const w = mkWorld();
  const { r } = make(false, w);
  const end = graph.nodes.findIndex((_, i) => graph.neighbors[i]!.length === 1);
  r.pos = { ...graph.nodes[end]! };
  r.toNode = end; r.fromNode = graph.neighbors[end]![0]!;
  tickResidents([r], w, 0.1, 0, false);
  expect(r.fromNode).toBe(end);
  expect(r.toNode).toBe(graph.neighbors[end]![0]);
  tickResidents([r], w, 0.1, 100, false);
  expect(Number.isNaN(r.pos.x + r.pos.y + r.pos.z)).toBe(false);
});
test('brave resident fights back and attacks only when allowed', () => {
  const { r, w } = make(true);
  expect(hitResident(r, 'p1', 10, 1000)).toBe('hurt');
  expect(r.state).toBe('fight');
  w.players = [{ id: 'p1', pos: near(r), alive: true }];
  expect(tickResidents([r], w, 0.1, 1100, false)).toEqual([]);
  const ev = tickResidents([r], w, 0.1, 1200, true);
  expect(ev).toHaveLength(1);
  expect(ev[0]).toMatchObject({ kind: 'attack', residentId: r.id, targetId: 'p1', damage: RESIDENT.attackDamage });
  expect(tickResidents([r], w, 0.1, 1300, true)).toEqual([]);          // 쿨다운
  expect(tickResidents([r], w, 0.1, 2300, true)).toHaveLength(1);
});
test('coward flees and returns to walk after fleeMs', () => {
  const { r, w } = make(false);
  w.players = [{ id: 'p1', pos: near(r), alive: true }];
  expect(hitResident(r, 'p1', 10, 0)).toBe('hurt');
  expect(r.state).toBe('flee');
  const before = surface.distance(r.pos, w.players[0]!.pos);
  for (let i = 0; i < 10; i++) tickResidents([r], w, 0.1, i * 100, true);
  expect(surface.distance(r.pos, w.players[0]!.pos)).toBeGreaterThan(before + 3);
  tickResidents([r], w, 0.1, RESIDENT.fleeMs, true);
  expect(r.state).toBe('walk');
});
test('fight gives up when target leaves or dies', () => {
  for (const mutate of [(w: ResidentWorld) => { w.players = []; }, (w: ResidentWorld) => { w.players[0]!.alive = false; }]) {
    const { r, w } = make(true);
    w.players = [{ id: 'p1', pos: near(r), alive: true }];
    hitResident(r, 'p1', 10, 0);
    mutate(w);
    tickResidents([r], w, 0.1, 100, true);
    expect(r.state).toBe('walk');
  }
});
test('fight gives up when target is too far', () => {
  const { r, w } = make(true);
  const far = surface.snapToGround(vec.scale(vec.normalize({ x: 0, y: 1, z: 0 }), 400), 0);
  w.players = [{ id: 'p1', pos: far, alive: true }];
  hitResident(r, 'p1', 10, 0);
  tickResidents([r], w, 0.1, 100, true);
  expect(r.state).toBe('walk');
});
test('down and respawn', () => {
  const { r, w } = make(false);
  expect(hitResident(r, 'p1', 40, 0)).toBe('hurt');
  expect(hitResident(r, 'p1', 30, 100)).toBe('down');
  expect(r.state).toBe('down');
  expect(hitResident(r, 'p1', 30, 200)).toBe('ignored');
  expect(tickResidents([r], w, 0.1, 4000, true)).toEqual([]);
  const ev = tickResidents([r], w, 0.1, 100 + RESIDENT.respawnMs, true);
  expect(ev).toHaveLength(1); expect(ev[0]!.kind).toBe('respawn');
  expect(r.hp).toBe(RESIDENT.maxHp); expect(r.state).toBe('walk');
});
test('snapshot is compact', () => {
  const { r } = make(false);
  expect(Object.keys(toResidentSnapshot(r)).sort()).toEqual(['h', 'id', 'p', 's']);
});

test('constrain이 있으면 이동 뒤 위치를 그 함수로 보정한다', () => {
  const { r, w } = make(false);
  let calls = 0;
  w.constrain = (p) => { calls++; return p; };
  tickResidents([r], w, 0.1, 0, false);
  expect(calls).toBe(1);
});
