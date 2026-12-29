import { test, expect } from 'vitest';
import { createPlanetSurface } from '../src/surface/index.js';
import { createBuildingStates, damageBuilding, tickBuildings, BUILDING } from '../src/game/buildingState.js';
import { worldAt } from './fixtures/worldAt.js';

const b: any = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'block', roof: false, climb: [],
  chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }] };
const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [b], props: [],
  spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);
const empty = { players: [], residents: [], boss: null };

test('damage until collapse, extra hits ignored, collapseAt fixed', () => {
  const st = createBuildingStates(layout)['b']!;
  expect(damageBuilding(st, 100, 0)).toBe('hurt'); expect(st.hp).toBe(50);
  expect(damageBuilding(st, 80, 10)).toBe('collapse');
  expect(st).toMatchObject({ hp: 0, state: 'collapsing', collapseAt: 10 + BUILDING.warnMs });
  expect(damageBuilding(st, 80, 20)).toBe('ignored');
  expect(st.collapseAt).toBe(10 + BUILDING.warnMs);
});

const collapsed = () => {
  const states = createBuildingStates(layout);
  damageBuilding(states['b']!, 999, 10);
  return states;
};
const targets = () => ({
  players: [
    { id: 'edge', pos: worldAt(b, 7.5, 0, 0), alive: true },   // 구역 안이지만 shrink 1이면 밖
    { id: 'roof', pos: worldAt(b, 0, 6, 0), alive: true },
    { id: 'far', pos: worldAt(b, 30, 0, 0), alive: true },
  ],
  residents: [
    { id: 'resident_0', pos: worldAt(b, 2, 0, 2), down: false },
    { id: 'resident_1', pos: worldAt(b, 2, 0, 2), down: true },
  ],
  boss: { pos: worldAt(b, 0, 0, 3) },
});

test('impact crushes players only when allowed, shrink applied, residents always, boss flagged', () => {
  const states = collapsed();
  expect(tickBuildings(states, layout, surface, targets(), true, 1000)).toEqual([]);   // 아직 경고 중
  const ev = tickBuildings(states, layout, surface, targets(), true, 2010);
  expect(ev).toEqual([{ kind: 'impact', id: 'b', crushed: { players: ['roof'], residents: ['resident_0'], boss: true } }]);
  expect(states['b']).toMatchObject({ state: 'rubble', rebuildAt: 2010 + BUILDING.rebuildMs });

  const s2 = collapsed();
  const ev2 = tickBuildings(s2, layout, surface, targets(), false, 2010);
  expect(ev2[0]).toMatchObject({ crushed: { players: [], residents: ['resident_0'], boss: true } });
});
test('impact happens once', () => {
  const states = collapsed();
  tickBuildings(states, layout, surface, empty, true, 2010);
  expect(tickBuildings(states, layout, surface, empty, true, 2110)).toEqual([]);
});
test('rebuild waits while someone (even downed player) is inside', () => {
  const states = collapsed();
  tickBuildings(states, layout, surface, empty, true, 2010);
  const at = 2010 + BUILDING.rebuildMs;
  const downed = { players: [{ id: 'p', pos: worldAt(b, 1, 0, 1), alive: false }], residents: [], boss: null };
  expect(tickBuildings(states, layout, surface, downed, true, at)).toEqual([]);
  expect(states['b']!.rebuildAt).toBe(at + BUILDING.rebuildRetryMs);
  expect(tickBuildings(states, layout, surface, empty, true, at + BUILDING.rebuildRetryMs))
    .toEqual([{ kind: 'rebuilt', id: 'b', hp: 150 }]);
  expect(states['b']).toMatchObject({ state: 'standing', hp: 150 });
});
test('a downed resident does not block rebuild', () => {
  const states = collapsed();
  tickBuildings(states, layout, surface, empty, true, 2010);
  const t = { players: [], residents: [{ id: 'r', pos: worldAt(b, 1, 0, 1), down: true }], boss: null };
  expect(tickBuildings(states, layout, surface, t, true, 2010 + BUILDING.rebuildMs)).toHaveLength(1);
});
