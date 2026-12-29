import { test, expect } from 'vitest';
import { createSurface } from '../src/surface/index.js';
import {
  createRound, tickRound, bossKilled, wiped, isWipe, damageAllowed, bossStatsFor,
  syncDowned, shouldAutoRevive, pickRespawnPos, toRoundState, spawnFailed,
} from '../src/game/round.js';
import type { RoomRound } from '../src/game/round.js';

test('createRound waits 5s then spawns round 1', () => {
  const r = createRound(1000);
  expect(r).toEqual({ phase: 'waiting', round: 1, best: 0, phaseEndsAt: 6000 });
  expect(tickRound(r, 5999)).toBe(null);
  expect(tickRound(r, 6000)).toBe('spawn');
  expect(r.phase).toBe('fighting'); expect(r.phaseEndsAt).toBe(0);
  expect(tickRound(r, 999999)).toBe(null);
});
test('victory → break → next round', () => {
  const r: RoomRound = { phase: 'fighting', round: 1, best: 0, phaseEndsAt: 0 };
  expect(bossKilled(r, 10000)).toBe(true);
  expect(r).toEqual({ phase: 'victory', round: 1, best: 1, phaseEndsAt: 13000 });
  expect(bossKilled(r, 10001)).toBe(false);
  expect(tickRound(r, 13000)).toBe('startBreak');
  expect(r).toEqual({ phase: 'break', round: 2, best: 1, phaseEndsAt: 23000 });
  expect(tickRound(r, 23000)).toBe('spawn');
  expect(r.phase).toBe('fighting'); expect(r.round).toBe(2);
});
test('defeat retries the same round and keeps best', () => {
  const r: RoomRound = { phase: 'fighting', round: 3, best: 2, phaseEndsAt: 0 };
  expect(wiped(r, 0)).toBe(true);
  expect(r).toEqual({ phase: 'defeat', round: 3, best: 2, phaseEndsAt: 3000 });
  expect(wiped(r, 1)).toBe(false);
  expect(tickRound(r, 3000)).toBe('startBreak');
  expect(r).toEqual({ phase: 'break', round: 3, best: 2, phaseEndsAt: 13000 });
});
test('bossKilled/wiped ignored outside fighting', () => {
  for (const phase of ['waiting', 'victory', 'defeat', 'break'] as const) {
    const r: RoomRound = { phase, round: 2, best: 1, phaseEndsAt: 50 };
    expect(bossKilled(r, 0)).toBe(false); expect(wiped(r, 0)).toBe(false);
    expect(r.phase).toBe(phase);
  }
});
test('best never decreases', () => {
  const r: RoomRound = { phase: 'fighting', round: 2, best: 5, phaseEndsAt: 0 };
  bossKilled(r, 0); expect(r.best).toBe(5);
});
test('bossStatsFor scales by round and player count', () => {
  const base = { hp: 300, speed: 0.8 };
  expect(bossStatsFor(1, 1, base)).toEqual({ hp: 300, speed: 0.8 });
  expect(bossStatsFor(3, 1, base).hp).toBe(480);
  expect(bossStatsFor(3, 1, base).speed).toBeCloseTo(0.96);
  expect(bossStatsFor(3, 2, base).hp).toBe(720);
  expect(bossStatsFor(4, 4, base).hp).toBe(1425);
  expect(bossStatsFor(20, 1, base).speed).toBeCloseTo(1.6);
  expect(bossStatsFor(1, 0, base).hp).toBe(300);
});
test('isWipe', () => {
  expect(isWipe([])).toBe(false);
  expect(isWipe([{ hp: 0 }])).toBe(true);
  expect(isWipe([{ hp: 0 }, { hp: 5 }])).toBe(false);
});
test('damageAllowed only while fighting or without a round', () => {
  expect(damageAllowed(undefined)).toBe(true);
  expect(damageAllowed({ phase: 'fighting', round: 1, best: 0, phaseEndsAt: 0 })).toBe(true);
  for (const phase of ['waiting', 'victory', 'defeat', 'break'] as const)
    expect(damageAllowed({ phase, round: 1, best: 0, phaseEndsAt: 0 })).toBe(false);
});
test('syncDowned tracks fall and recovery', () => {
  const p: { hp: number; downedAt?: number } = { hp: 0 };
  expect(syncDowned(p, 1000)).toBe('downed'); expect(p.downedAt).toBe(1000);
  expect(syncDowned(p, 1500)).toBe(null); expect(p.downedAt).toBe(1000);
  p.hp = 10;
  expect(syncDowned(p, 1600)).toBe('recovered'); expect(p.downedAt).toBeUndefined();
  expect(syncDowned({ hp: 100 }, 0)).toBe(null);
});
test('shouldAutoRevive after 10s', () => {
  expect(shouldAutoRevive({ hp: 0, downedAt: 1000 }, 10999)).toBe(false);
  expect(shouldAutoRevive({ hp: 0, downedAt: 1000 }, 11000)).toBe(true);
  expect(shouldAutoRevive({ hp: 5, downedAt: 1000 }, 99999)).toBe(false);
  expect(shouldAutoRevive({ hp: 0 }, 99999)).toBe(false);
});
const surface = createSurface({ floorSize: 400, playZone: 80, seed: 42 });
test('pickRespawnPos stays in zone and away from boss', () => {
  let s = 1; const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 200; i++) {
    const p = pickRespawnPos(surface, { x: 10, y: 0, z: -5 }, rand);
    expect(Math.abs(p.x)).toBeLessThanOrEqual(32); expect(Math.abs(p.z)).toBeLessThanOrEqual(32);
    expect(Math.hypot(p.x - 10, p.z + 5)).toBeGreaterThanOrEqual(15);
    expect(p.y).toBe(1);
  }
  expect(pickRespawnPos(surface, { x: 0, y: 0, z: 0 }, () => 0.5)).toEqual({ x: -32, y: 1, z: -32 });
  expect(pickRespawnPos(surface, { x: -16, y: 0, z: -16 }, () => 0.25)).toEqual({ x: 32, y: 1, z: 32 });
  expect(pickRespawnPos(surface, null, () => 0.75)).toEqual({ x: 16, y: 1, z: 16 });
});
test('toRoundState adds serverNow', () => {
  const r = createRound(0);
  expect(toRoundState(r, 42)).toEqual({ phase: 'waiting', round: 1, best: 0, phaseEndsAt: 5000, serverNow: 42 });
});
test('spawnFailed sends the round back to a short break so it retries', () => {
  const r: RoomRound = { phase: 'fighting', round: 2, best: 1, phaseEndsAt: 0 };
  expect(spawnFailed(r, 2, 1000)).toBe(true);
  expect(r).toEqual({ phase: 'break', round: 2, best: 1, phaseEndsAt: 4000 });
  expect(tickRound(r, 4000)).toBe('spawn');
  // stale failure (round moved on or phase changed) is ignored
  const s: RoomRound = { phase: 'fighting', round: 3, best: 2, phaseEndsAt: 0 };
  expect(spawnFailed(s, 2, 0)).toBe(false);
  const v: RoomRound = { phase: 'defeat', round: 2, best: 1, phaseEndsAt: 50 };
  expect(spawnFailed(v, 2, 0)).toBe(false); expect(v.phase).toBe('defeat');
});

const planetLayout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0], [0, 90], [0, 180]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const planet = createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: 400, layout: planetLayout });
const spawnList = planet.spawnPoints('players');

test('pickRespawnPos on planet uses spawn points', () => {
  expect(spawnList).toContainEqual(pickRespawnPos(planet, null, () => 0.1));
  expect(spawnList).toContainEqual(pickRespawnPos(planet, null, () => 0.99));
  // 보스가 스폰 0 바로 위면 그곳은 고르지 않는다
  for (const r of [0, 0.4, 0.99]) {
    const p = pickRespawnPos(planet, spawnList[0]!, () => r);
    expect(p).not.toEqual(spawnList[0]);
  }
});
test('pickRespawnPos on planet falls back to farthest spawn when all are near the boss', () => {
  // 보스를 스폰들의 가운데(경도 90)에 두면 0·1·2 중 가장 먼 곳이 선택된다. 모두 가까우면 먼 곳.
  const tiny = createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: 400,
    layout: { ...planetLayout, spawns: { ...planetLayout.spawns, players: [[0, 0], [0, 0.5], [0, 1]] } } });
  const pts = tiny.spawnPoints('players');
  expect(pickRespawnPos(tiny, pts[0]!, () => 0.5)).toEqual(pts[2]);
});
