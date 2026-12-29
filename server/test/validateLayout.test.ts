import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateLayout } from '../src/maps/validateLayout.js';
import { parseLayout } from '../src/surface/index.js';

const R = 400;
const M = 180 / Math.PI / R; // 미터 → 도
const base: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 200 * M]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const bld = (id: string, eastM: number, northM: number, extra: any = {}) => ({
  id, lat: northM * M, lon: eastM * M, heading: 0, style: 'block', roof: false, climb: [],
  chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }], ...extra,
});
const L = (o: any) => ({ ...base, ...o });

test('겹치는 건물은 두 id를 포함해 보고한다', () => {
  const errs = validateLayout(L({ buildings: [bld('a', 0, 0), bld('b', 8, 0)] }), R);
  expect(errs.join()).toContain('a and b');
  expect(validateLayout(L({ buildings: [bld('a', 0, 0), bld('b', 30, 0)] }), R)).toEqual([]);
});
test('길이 건물을 통과하면 위반', () => {
  const road = { id: 'r', width: 4, points: [[0, -20 * M], [0, 20 * M]] };
  expect(validateLayout(L({ buildings: [bld('a', 0, 0)], roads: [road] }), R).join()).toContain('road r passes through building a');
  expect(validateLayout(L({ buildings: [bld('a', 30, 0)], roads: [road] }), R)).toEqual([]);
});
test('끊어진 길 두 개는 roads not connected', () => {
  const r1 = { id: 'r1', width: 4, points: [[0, 0], [0, 10 * M]] };
  const far = { id: 'r2', width: 4, points: [[0, 100 * M], [0, 110 * M]] };
  expect(validateLayout(L({ roads: [r1, far] }), R)).toContain('roads not connected');
  const joined = { id: 'r2', width: 4, points: [[0, 10 * M], [0, 20 * M]] };
  expect(validateLayout(L({ roads: [r1, joined] }), R)).toEqual([]);
});
test('물 위 스폰과 건물 안 스폰', () => {
  const lake = L({ terrain: [{ type: 'valley', lat: 0, lon: 200 * M, radius: 40, depth: 12 }] });
  expect(validateLayout(lake, R)).toContain('spawns.players[0] under sea');
  expect(validateLayout(L({ buildings: [bld('a', 200, 0)] }), R).join()).toContain('spawns.players[0] inside building a');
});
test('계단 없는 옥상', () => {
  expect(validateLayout(L({ buildings: [bld('a', 30, 0, { roof: true })] }), R)).toContain('a: no climb to roof');
  const low = { roof: true, climb: [{ type: 'stairs', from: [6, 0, 0], to: [6, 3, 3], width: 2 }] };
  expect(validateLayout(L({ buildings: [bld('a', 30, 0, low)] }), R)).toContain('a: no climb to roof');
  const ok = { roof: true, climb: [{ type: 'stairs', from: [6, 0, 0], to: [6, 6, 3], width: 2 }] };
  expect(validateLayout(L({ buildings: [bld('a', 30, 0, ok)] }), R)).toEqual([]);
});
test('시험용 행성 맵은 위반 0개', () => {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../maps/planets/test-planet.json', import.meta.url)), 'utf8'));
  const parsed = parseLayout(file.layout);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) expect(validateLayout(parsed.layout, file.meta.planetRadius)).toEqual([]);
});

const tower = (c1to: number[], c2: any, c3: any) => bld('t', 30, 0, {
  roof: true,
  chunks: [
    { id: 'c1', size: [16, 6, 16], offset: [0, 0, 0] },
    { id: 'c2', size: [12, 6, 12], offset: [0, 6, 0] },
    { id: 'c3', size: [6, 6, 6], offset: [0, 12, 0] },
  ],
  climb: [{ type: 'stairs', from: [9, -0.4, -14], to: c1to, width: 2 }, c2, c3],
});
const st = (x: number, y0: number, y1: number, z0: number, z1: number) => ({ type: 'stairs', from: [x, y0, z0], to: [x, y1, z1], width: 2 });

test('규칙 7: 옛 tower1 데이터는 계단 꼭대기 통로가 막혀 위반', () => {
  const old = tower([9, 6, 5], st(7, 6, 12, -7, 4.5), st(4, 12, 18, -5.5, 2));
  const errs = validateLayout(L({ buildings: [old] }), R);
  expect(errs.join()).toContain('t climb[0] landing blocked by climb[1]');
});
test('규칙 7: 고친 tower1 데이터는 통과', () => {
  const fixed = tower([9, 6, 5], st(7, 6, 12, -7, 1.5), st(-4, 12, 18, -5.5, 2));
  expect(validateLayout(L({ buildings: [fixed] }), R)).toEqual([]);
});

test('플레이어 스폰이 건물 위험 구역 안이면 위반 (건물 id 포함)', () => {
  // 건물 [10,6,10]: 구역 반폭 8. 동쪽 7m 점은 건물 밖이지만 구역 안
  const errs = validateLayout(L({ buildings: [bld('a', 0, 0)], spawns: { players: [[0, 7 * M]], boss: [], residents: [] } }), R);
  expect(errs.join()).toContain('spawns.players[0] inside danger zone of a');
  const ok = validateLayout(L({ buildings: [bld('a', 0, 0)], spawns: { players: [[0, 12 * M]], boss: [], residents: [] } }), R);
  expect(ok).toEqual([]);
});
test('hp must be >= 1 when present', () => {
  const raw: any = L({ buildings: [bld('a', 30, 0, { hp: 0 })] });
  const r = parseLayout(raw); expect(r.ok).toBe(false);
  if (!r.ok) expect(r.errors.join()).toContain('hp');
  expect(parseLayout(L({ buildings: [bld('a', 30, 0, { hp: 40 })] })).ok).toBe(true);
});

test('규칙 9: 땅에서 뜬 계단은 위반, 정상 계단은 통과', () => {
  // 건물 중심에서 멀어질수록 땅이 내려가는 언덕 위 건물 (hill 꼭대기에 건물)
  const hill = { type: 'hill', lat: 0, lon: 0, radius: 40, height: 20 };
  const mk = (startX: number) => bld('t', 0, 0, { roof: true, climb: [{ type: 'stairs', from: [startX, 0, 0], to: [startX, 6, 6], width: 2 }] });
  // 가까운 시작점(평탄화 반경 안쪽) → 통과
  expect(validateLayout(L({ terrain: [hill], buildings: [mk(6)], spawns: { players: [[0, 200 * M]], boss: [], residents: [] } }), R)).toEqual([]);
  // 먼 시작점(평탄화 밖, 땅이 내려감) → 위반, 메시지에 건물 id와 climb 인덱스
  const errs = validateLayout(L({ terrain: [hill], buildings: [mk(16)], spawns: { players: [[0, 200 * M]], boss: [], residents: [] } }), R);
  expect(errs.join()).toMatch(/climb start off ground: t\.climb\[0\] Δ=\+/);
});

test('규칙 10: 길 위의 소품은 위반', () => {
  const road = { id: 'r', width: 4, points: [[0, 0], [0, 40 * M]] };
  const onRoad = { type: 'tree', lat: 0, lon: 10 * M };
  const beside = { type: 'tree', lat: 8 * M, lon: 10 * M };
  expect(validateLayout(L({ roads: [road], props: [onRoad] }), R).join()).toContain('road r blocked by prop[0] (tree)');
  expect(validateLayout(L({ roads: [road], props: [beside] }), R)).toEqual([]);
});
