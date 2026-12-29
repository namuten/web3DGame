import { test, expect } from 'vitest';
import { createPlanetSurface, buildingColliders, propColliders, vec } from '../src/surface/index.js';
import type { Obb, Vec3 } from '../src/surface/index.js';
import { pushOutOfColliders, activeColliders, stepBoss, newBossNav, BOSS_BODY } from '../src/game/collision.js';
import { worldAt } from './fixtures/worldAt.js';

const bld: any = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'block', roof: false, climb: [],
  chunks: [{ id: 'c1', size: [10, 6, 10], offset: [0, 0, 0] }, { id: 'c2', size: [4, 4, 4], offset: [0, 6, 0] }] };
const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [bld], props: [
  { type: 'tree', lat: 0, lon: 20, scale: 1 }, { type: 'rock', lat: 0, lon: 22, scale: 2 },
  { type: 'lamp', lat: 0, lon: 24 }, { type: 'bench', lat: 5, lon: 20 } ],
  spawns: { players: [[30, 90]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);

const ortho = (o: Obb) => {
  for (const a of o.axes) expect(vec.length(a)).toBeCloseTo(1, 9);
  expect(vec.dot(o.axes[0], o.axes[1])).toBeCloseTo(0, 9);
  expect(vec.dot(o.axes[1], o.axes[2])).toBeCloseTo(0, 9);
};

test('propColliders: 크기·위치·축', () => {
  const props = propColliders(layout, surface);
  expect(props).toHaveLength(4);
  const [tree, rock, lamp, bench] = props as [Obb, Obb, Obb, Obb];
  expect(tree.half).toEqual({ x: 0.35, y: 1, z: 0.35 });
  expect(rock.half).toEqual({ x: 1.6, y: 1.4, z: 1.6 });                    // scale 2
  expect(lamp.half.y).toBeCloseTo(2.1, 9); expect(bench.half).toEqual({ x: 1, y: 0.6, z: 0.35 });
  for (const o of props) { expect(o.kind).toBe('prop'); ortho(o); }
  // 바닥이 땅에 닿는다: 중심 − up×half.y = 땅
  const ground = surface.snapToGround(tree.center, 0);
  const bottom = vec.sub(tree.center, vec.scale(tree.axes[1], tree.half.y));
  expect(vec.length(vec.sub(bottom, ground))).toBeLessThan(0.02);
  expect(tree.id).toBe('prop_0');
});
test('buildingColliders: 덩어리마다 하나, 건물 id', () => {
  const bs = buildingColliders(layout, surface);
  expect(bs.map(o => o.id)).toEqual(['b', 'b']);
  expect(bs[0]!.half).toEqual({ x: 5, y: 3, z: 5 }); expect(bs[1]!.half).toEqual({ x: 2, y: 2, z: 2 });
  ortho(bs[0]!);
  // c2 중심은 c1 위: 로컬 y = 6 + 2 = 8
  const up = bs[0]!.axes[1];
  const d = vec.dot(vec.sub(bs[1]!.center, bs[0]!.center), up);
  expect(d).toBeCloseTo(5, 6);                                               // (6+2) − 3
});

test('pushOut: 벽 앞에서 밖으로 밀려나고, 멀면 그대로', () => {
  const [c1] = buildingColliders(layout, surface) as [Obb];
  const inside = worldAt(bld, 4.5, 0, 0);                                    // 벽(x=5)에서 0.5 안쪽
  const out = pushOutOfColliders(inside, 2, 4, [c1]);
  const l = vec.dot(vec.sub(out, c1.center), c1.axes[0]);
  expect(l).toBeGreaterThanOrEqual(5 + 2 - 1e-6);
  const far = worldAt(bld, 20, 0, 0);
  expect(pushOutOfColliders(far, 2, 4, [c1])).toEqual(far);
  const roof = worldAt(bld, 0, 7, 0);                                        // 지붕 위에 서 있으면 충돌 없음
  expect(pushOutOfColliders(roof, 2, 4, [c1])).toEqual(roof);
});

/** 보스가 서쪽(−x)에서 동쪽 목표로 가는 시뮬레이션. 건물 안으로 들어가면 실패 */
function runBoss(colliders: Obb[], ticks = 400) {
  const nav = newBossNav();
  const target = worldAt(bld, 40, 0, 0);
  let pos = surface.snapToGround(worldAt(bld, -30, 0, 0), 0);
  let minInside = Infinity; let passed = false; let now = 0;
  const c1 = buildingColliders(layout, surface)[0]!;
  for (let i = 0; i < ticks; i++, now += 100) {
    const dir = surface.tangentToward(pos, target)!;
    const moved = stepBoss(surface, pos, dir, 0.8, colliders, nav, now, surface.distance(pos, target));
    pos = surface.snapToGround(moved, 0);
    const rel = vec.sub(pos, c1.center);
    const lx = vec.dot(rel, c1.axes[0]), lz = vec.dot(rel, c1.axes[2]);
    // c1(건물 몸통) 안쪽으로 얼마나 들어갔는지 (음수면 바깥)
    // 몸통 바깥 거리 (안쪽이면 음수)
    const ox = Math.abs(lx) - c1.half.x, oz = Math.abs(lz) - c1.half.z;
    minInside = Math.min(minInside, ox > 0 || oz > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : Math.max(ox, oz));
    if (lx > 12) passed = true;
  }
  return { minInside, passed };
}

test('보스는 건물 안으로 들어가지 않고 돌아서 목표 쪽으로 간다', () => {
  const blockers = buildingColliders(layout, surface);
  const r = runBoss(blockers);
  expect(r.minInside).toBeGreaterThanOrEqual(BOSS_BODY.radius - 0.05);       // 항상 몸통 밖(반경만큼 떨어짐)
  expect(r.passed).toBe(true);                                               // 정면으로 막혀도 우회해서 건물 반대편에 도달
});
test('무너진 건물은 통과한다', () => {
  const all = buildingColliders(layout, surface);
  const rubble = activeColliders(all, { b: { state: 'rubble' } });
  expect(rubble).toEqual([]);
  expect(activeColliders(all, { b: { state: 'collapsing' } })).toHaveLength(2);
  const r = runBoss(rubble);
  expect(r.minInside).toBeLessThan(-4);                                   // 몸통 한가운데를 지나감
  expect(r.passed).toBe(true);
});
test('소품 상자도 막는다 (숲 한가운데 나무 줄)', () => {
  // 목표 방향 한 줄로 나무 기둥 여러 개: 몸통 반경 2.2 안으로 못 들어옴
  const trunks: Obb[] = Array.from({ length: 5 }, (_, i) => ({
    id: `prop_${i}`, kind: 'prop' as const, center: worldAt(bld, -10 + i * 0.4, 1, 0 + (i - 2) * 1.0),
    axes: buildingColliders(layout, surface)[0]!.axes, half: { x: 0.35, y: 1, z: 0.35 },
  }));
  const start: Vec3 = worldAt(bld, -9.9, 0, 0);
  const out = pushOutOfColliders(start, BOSS_BODY.radius, BOSS_BODY.height, trunks);
  for (const t of trunks) {
    const rel = vec.sub(out, t.center);
    const d = Math.hypot(vec.dot(rel, t.axes[0]), vec.dot(rel, t.axes[2]));
    expect(d).toBeGreaterThanOrEqual(BOSS_BODY.radius + 0.35 - 0.6);         // 가장자리 반경 근처 (여러 기둥 사이에서 약간 오차 허용)
  }
});

import { segmentBlocked, bossCanTouch } from '../src/game/collision.js';

const thin: any = { id: 'w', lat: 0, lon: 0, heading: 0, style: 'block', roof: false, climb: [],
  chunks: [{ id: 'c', size: [2, 6, 10], offset: [0, 0, 0] }] };
const thinLayout: any = { ...layout, buildings: [thin], props: [] };
const thinSurf = createPlanetSurface(400, thinLayout);
const wall = buildingColliders(thinLayout, thinSurf);
const at = (x: number, y: number, z: number) => worldAt(thin, x, y, z);

test('벽 너머는 처치되지 않고 트인 곳은 처치된다', () => {
  const boss = at(-2.5, 0, 0), behind = at(2.5, 0, 0);               // 거리 5 미만(벽 두께 2 → 4.5 안팎)
  expect(bossCanTouch(thinSurf, boss, at(2, 0, 0), 5, [])).toBe(true);        // 가림이 없으면 처치
  expect(bossCanTouch(thinSurf, boss, at(2, 0, 0), 5, wall)).toBe(false);     // 벽이 가리면 처치 안 함
  void behind;
  expect(bossCanTouch(thinSurf, boss, at(-2.5, 0, 4), 5, wall)).toBe(true);   // 같은 쪽·트인 곳
  expect(bossCanTouch(thinSurf, at(-2, 0, 8), at(2, 0, 8), 5, wall)).toBe(true); // 벽 끝(z=5)을 돌아간 쪽은 트임
});
test('segmentBlocked: 소품은 무시, 무너진 건물(목록에서 빠짐)은 통과', () => {
  const tree: Obb = { id: 'prop_0', kind: 'prop', center: at(0, 1, 0), axes: wall[0]!.axes, half: { x: 1, y: 1, z: 1 } };
  expect(segmentBlocked(at(-3, 0, 0), at(3, 0, 0), [tree])).toBe(false);
  expect(segmentBlocked(at(-3, 0, 0), at(3, 0, 0), wall)).toBe(true);
  expect(segmentBlocked(at(-3, 0, 0), at(3, 0, 0), activeColliders(wall, { w: { state: 'rubble' } }))).toBe(false);
});

test('보스 접촉 처치: 높이 떠 있는 플레이어는 처치되지 않고, 지면·낮은 점프는 처치된다', () => {
  const boss = at(-2.5, 0, 0);
  const side = at(-2.5, 0, 4);                                  // 수평 4m
  expect(bossCanTouch(thinSurf, boss, side, 5, [])).toBe(true);                     // 지면
  expect(bossCanTouch(thinSurf, boss, at(-2.5, 2.8, 4), 5, [])).toBe(true);         // 낮은 점프(약 2.8)
  expect(bossCanTouch(thinSurf, boss, at(-2.5, 4.9, 4), 5, [])).toBe(true);         // 경계 바로 아래
  expect(bossCanTouch(thinSurf, boss, at(-2.5, 12, 4), 5, [])).toBe(false);         // 보스 위 12m 상공(글라이더)
  expect(bossCanTouch(thinSurf, boss, at(-2.5, 12, 0), 5, [])).toBe(false);         // 바로 위
});
