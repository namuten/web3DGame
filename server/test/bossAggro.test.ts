import { test, expect } from 'vitest';
import { createPlanetSurface, buildingColliders, vec } from '../src/surface/index.js';
import type { Vec3 } from '../src/surface/index.js';
import {
  newBossAggro, canSee, isUnreachable, updateSight, updateThreat,
  tickBossAggro, onBossHit, onBossStatus, onNoise, onBuildingCrush, onContact,
} from '../src/game/bossAggro.js';
import type { AggroWorld, AggroPlayer, BossAggro, BossBody, AggroOrder } from '../src/game/bossAggro.js';
import { worldAt } from './fixtures/worldAt.js';

const bld: any = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'block', roof: true, climb: [],
  chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }] };
const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [bld], props: [],
  spawns: { players: [[30, 90]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);
const walls = buildingColliders(layout, surface);

// 건물에서 멀리 떨어진 트인 땅
const HOME = surface.spawnPoints('players')[0]!;
const BOSS = surface.snapToGround(HOME, 0);
const HEADING = surface.tangentBasis(BOSS).forward;
/** from에서 보스 앞쪽 기준 deg도 방향으로 dist만큼, 지면에서 height 위 */
const pt = (deg: number, dist: number, height = 0, from: Vec3 = BOSS): Vec3 => {
  const { forward, right } = surface.tangentBasis(from);
  const r = (deg * Math.PI) / 180;
  const dir = vec.add(vec.scale(forward, Math.cos(r)), vec.scale(right, Math.sin(r)));
  return surface.snapToGround(surface.moveAlong(from, dir, dist).pos, height);
};
// 건물 앞뒤
const nearWall = (x: number, y = 0, z = 0): Vec3 => surface.snapToGround(worldAt(bld, x, 0, z), y);

const P = (id: string, pos: Vec3, alive = true): AggroPlayer => ({ id, pos, alive });
const W = (players: AggroPlayer[], now = 0, over: Partial<AggroWorld> = {}): AggroWorld =>
  ({ surface, graph: null, colliders: [], players, rand: () => 0, now, ...over });
/** now부터 100ms씩 ms 동안 시야·어그로를 돌린다. 마지막 시각을 돌려준다 */
const run = (a: BossAggro, w: AggroWorld, ms: number): number => {
  for (let t = 100; t <= ms; t += 100) {
    const tick = { ...w, now: w.now + t };
    updateSight(a, BOSS, tick, 100);
    updateThreat(a, BOSS, tick, 100);
  }
  return w.now + ms;
};
const fresh = () => newBossAggro(BOSS, surface, 0);
const entry = (threat: number, pos: Vec3, lastSeenAt = 0) => ({ threat, lastSeenAt, lastPos: pos });

test('새 보스는 patrol이고 앞을 본다', () => {
  const a = fresh();
  expect(a.state).toBe('patrol');
  expect(a.heading).toEqual(HEADING);
  expect(a.targetId).toBeNull();
});

// ─── 시야 ───
const see = (target: Vec3, colliders = [] as typeof walls) => canSee(surface, BOSS, HEADING, target, colliders);

test('앞은 30m까지 보인다', () => {
  expect(see(pt(0, 29))).toBe(true);
  expect(see(pt(0, 31))).toBe(false);
});
test('옆과 뒤는 8m까지만 보인다', () => {
  expect(see(pt(90, 9))).toBe(false);
  expect(see(pt(90, 7))).toBe(true);
  expect(see(pt(180, 7))).toBe(true);
  expect(see(pt(180, 9))).toBe(false);
});
test('앞쪽은 좌우 60도씩이다', () => {
  expect(see(pt(59, 20))).toBe(true);
  expect(see(pt(-59, 20))).toBe(true);
  expect(see(pt(61, 20))).toBe(false);
});
test('건물 뒤는 안 보이고, 무너지면(목록에서 빠지면) 보인다', () => {
  const boss = nearWall(-12);
  const target = nearWall(12);
  const heading = surface.tangentToward(boss, target)!;
  expect(canSee(surface, boss, heading, target, walls)).toBe(false);
  expect(canSee(surface, boss, heading, target, [])).toBe(true);
});
test('지붕 위·공중도 거리 안이면 보인다', () => {
  expect(see(pt(0, 20, 6))).toBe(true);
});

// ─── 닿을 수 있는가 ───
test('높이 2.5 이상이면 닿을 수 없다', () => {
  expect(isUnreachable(surface, BOSS, pt(0, 10, 6), [])).toBe(true);
  expect(isUnreachable(surface, BOSS, pt(0, 10, 1.5), [])).toBe(false);
  expect(isUnreachable(surface, BOSS, pt(0, 10), [])).toBe(false);
});
test('건물에 가리면 닿을 수 없다', () => {
  expect(isUnreachable(surface, nearWall(-12), nearWall(12), walls)).toBe(true);
});
test('지금 접촉할 수 있으면 낮은 지붕 가장자리라도 닿을 수 있다', () => {
  expect(isUnreachable(surface, BOSS, pt(0, 4, 3), [])).toBe(false);
  expect(isUnreachable(surface, BOSS, pt(0, 8, 3), [])).toBe(true);
});

// ─── 발견 게이지 ───
test('8m에서는 300ms 만에 어그로 10으로 목록에 오른다', () => {
  const a = fresh();
  const w = W([P('p', pt(0, 8))]);
  run(a, w, 200);
  expect(a.threat.has('p')).toBe(false);
  run(a, { ...w, now: 200 }, 100);
  expect(a.threat.get('p')?.threat).toBeCloseTo(10, 0);
  expect(a.threat.get('p')?.lastPos).toEqual(w.players[0]!.pos);
  expect(a.targetId).toBe('p');
});
test('30m에서는 1500ms 걸린다', () => {
  const a = fresh();
  const w = W([P('p', pt(0, 30))]);
  run(a, w, 1400);
  expect(a.threat.has('p')).toBe(false);
  run(a, { ...w, now: 1400 }, 100);
  expect(a.threat.has('p')).toBe(true);
});
test('게이지는 안 보이면 2000ms에 걸쳐 빈다', () => {
  const a = fresh();
  run(a, W([P('p', pt(0, 8))]), 300);
  expect(a.gauge.get('p')).toBeCloseTo(1, 6);
  run(a, W([P('p', pt(0, 60))], 300), 1900);
  expect(a.gauge.get('p')!).toBeGreaterThan(0);
  run(a, W([P('p', pt(0, 60))], 2200), 100);
  expect(a.gauge.get('p') ?? 0).toBe(0);
});

// ─── 어그로 ───
test('매초 5% 줄고 1 밑으로는 안 내려간다', () => {
  const a = fresh();
  const pos = pt(0, 10);
  a.threat.set('p', entry(100, pos));
  a.threat.set('q', entry(1, pos));
  run(a, W([P('p', pos), P('q', pos)]), 1000);
  expect(a.threat.get('p')!.threat).toBeCloseTo(95, 0);
  expect(a.threat.get('q')!.threat).toBe(1);
});
test('대상은 1.2배를 넘을 때만 바뀐다', () => {
  const pos = pt(0, 10);
  const players = [P('p', pos), P('q', pt(10, 10))];
  for (const [other, expected] of [[119, 'p'], [121, 'q']] as const) {
    const a = fresh();
    a.targetId = 'p';
    a.threat.set('p', entry(100, pos));
    a.threat.set('q', entry(other, pos));
    updateThreat(a, BOSS, W(players, 100), 100);
    expect(a.targetId).toBe(expected);
  }
});
test('닿을 수 있는 사람이 있으면 닿을 수 없는 대상 대신 그 사람을 고른다', () => {
  const a = fresh();
  const roof = pt(0, 10, 6);
  const ground = pt(20, 15);
  a.targetId = 'roof';
  a.threat.set('roof', entry(200, roof));
  a.threat.set('ground', entry(5, ground));
  updateThreat(a, BOSS, W([P('roof', roof), P('ground', ground)], 100), 100);
  expect(a.targetId).toBe('ground');
});
test('5초 안 보이면 목록에서 빠지고, 쓰러지면 바로 빠진다', () => {
  const a = fresh();
  const far = pt(180, 60);
  a.threat.set('p', entry(50, far, 0));
  updateThreat(a, BOSS, W([P('p', far)], 4900), 100);
  expect(a.threat.has('p')).toBe(true);
  updateThreat(a, BOSS, W([P('p', far)], 5000), 100);
  expect(a.threat.has('p')).toBe(false);
  a.threat.set('p', entry(50, far, 5000));
  a.gauge.set('p', 1);
  updateThreat(a, BOSS, W([P('p', far, false)], 5100), 100);
  expect(a.threat.has('p')).toBe(false);
  expect(a.gauge.has('p')).toBe(false);
});
test('접속을 끊은 대상은 빠지고 다음 사람, 없으면 null', () => {
  const a = fresh();
  const pos = pt(0, 10);
  a.targetId = 'gone';
  a.threat.set('gone', entry(100, pos));
  a.gauge.set('gone', 1);
  a.threat.set('p', entry(10, pos));
  updateThreat(a, BOSS, W([P('p', pos)], 100), 100);
  expect(a.threat.has('gone')).toBe(false);
  expect(a.gauge.has('gone')).toBe(false);
  expect(a.targetId).toBe('p');
  updateThreat(a, BOSS, W([], 200), 100);
  expect(a.targetId).toBeNull();
});

// ─── 상태와 행동 ───
const body = (over: Partial<BossBody> = {}): BossBody =>
  ({ pos: BOSS, hp: 200, maxHp: 300, baseSpeed: 0.8, slowMul: 1, ...over });
/** 보스는 제자리에 두고 from+100ms부터 to까지 틱을 돌린다. 마지막 지시를 돌려준다 */
const ticks = (a: BossAggro, b: BossBody, w: AggroWorld, from: number, to: number): AggroOrder => {
  let order!: AggroOrder;
  for (let t = from + 100; t <= to; t += 100) order = tickBossAggro(a, b, { ...w, now: t }, 100);
  return order;
};
const HIDDEN = pt(180, 60);     // 안 보이고 안 들리는 곳
const AHEAD = pt(0, 20);        // 정면
const ROOF = pt(0, 10, 6);      // 닿을 수 없는 곳

const node0 = pt(0, 10);
const node1 = pt(90, 10);
const node2 = pt(0, 20);
const graph = { nodes: [node0, node1, node2], neighbors: [[1], [0, 2], [1]] };

test('순찰: 절반 속도로 가장 가까운 길 지점에 간다', () => {
  const a = fresh();
  const o = tickBossAggro(a, body(), W([P('p', HIDDEN)], 100, { graph }), 100);
  expect(a.state).toBe('patrol');
  expect(o.step).toBeCloseTo(0.4, 6);
  expect(o.moveTo).toEqual(node0);
  expect(vec.dot(a.heading, surface.tangentToward(BOSS, node0)!)).toBeCloseTo(1, 6);
  expect(tickBossAggro(a, body({ slowMul: 0.5 }), W([P('p', HIDDEN)], 200, { graph }), 100).step).toBeCloseTo(0.2, 6);
});
test('순찰: 도착하면 온 길이 아닌 이웃으로 간다', () => {
  const a = fresh();
  const w = W([P('p', HIDDEN)], 0, { graph });
  tickBossAggro(a, body(), { ...w, now: 100 }, 100);
  expect(tickBossAggro(a, body({ pos: node0 }), { ...w, now: 200 }, 100).moveTo).toEqual(node1);
  expect(tickBossAggro(a, body({ pos: node1 }), { ...w, now: 300 }, 100).moveTo).toEqual(node2);
  expect(tickBossAggro(a, body({ pos: node2 }), { ...w, now: 400 }, 100).moveTo).toEqual(node1);
});
test('순찰: 20초 안에 못 가면 다른 곳을 고른다', () => {
  const a = fresh();
  const w = W([P('p', HIDDEN)], 0, { graph });
  expect(ticks(a, body(), w, 0, 20000).moveTo).toEqual(node0);
  expect(tickBossAggro(a, body(), { ...w, now: 20100 }, 100).moveTo).not.toEqual(node0);
});
test('순찰: 길이 없으면 randomPoint가 목적지다', () => {
  for (const g of [null, { nodes: [], neighbors: [] }]) {
    const a = fresh();
    const o = tickBossAggro(a, body(), W([P('p', HIDDEN)], 100, { graph: g }), 100);
    expect(o.moveTo).toEqual(surface.randomPoint(() => 0));
  }
});
test('순찰: 90초 동안 추격이 없으면 가장 가까운 살아 있는 플레이어 쪽으로 간다', () => {
  const a = fresh();
  const w = W([P('far', pt(180, 90)), P('near', HIDDEN), P('down', pt(180, 40), false)], 0, { graph });
  expect(tickBossAggro(a, body(), { ...w, now: 89900 }, 100).moveTo).toEqual(node0);
  expect(tickBossAggro(a, body(), { ...w, now: 90000 }, 100).moveTo).toEqual(HIDDEN);
});
test('순찰: 추격이 있었으면 90초를 다시 센다', () => {
  const a = fresh();
  onBossHit(a, body(), W([P('p', HIDDEN)], 80000), 'p', 10);
  tickBossAggro(a, body(), W([P('p', HIDDEN)], 80100), 100);
  expect(a.state).toBe('chase');
  const w = W([P('p', HIDDEN)], 0, { graph });
  tickBossAggro(a, body(), { ...w, now: 86000 }, 100);   // 놓쳐서 의심
  ticks(a, body(), w, 86000, 100000);                   // 다시 순찰
  expect(a.state).toBe('patrol');
  expect(tickBossAggro(a, body(), { ...w, now: 120000 }, 100).moveTo).not.toEqual(HIDDEN);
});

test('보이면 suspicious, 게이지가 차면 chase', () => {
  const a = fresh();
  const w = W([P('p', AHEAD)]);
  const first = tickBossAggro(a, body(), { ...w, now: 100 }, 100);
  expect(a.state).toBe('suspicious');
  expect(first.moveTo).toEqual(AHEAD);
  expect(first.step).toBeCloseTo(0.4, 6);
  expect(first.contactTargetId).toBeNull();
  const o = ticks(a, body(), w, 100, 1100);
  expect(a.state).toBe('chase');
  expect(a.targetId).toBe('p');
  expect(o.step).toBeCloseTo(0.8, 6);
});
test('의심: 도착해서 4초 동안 아무도 안 보이면 patrol, 둘러보며 방향이 돈다', () => {
  const a = fresh();
  const w = W([P('p', HIDDEN)], 0, { graph });
  const spot = pt(0, 1);
  onNoise(a, BOSS, spot, w);
  expect(tickBossAggro(a, body(), { ...w, now: 100 }, 100).moveTo).toBeNull();   // 이미 도착
  const before = { ...a.heading };
  ticks(a, body(), w, 100, 1100);
  expect(vec.dot(before, a.heading)).toBeLessThan(0.5);
  ticks(a, body(), w, 1100, 4000);
  expect(a.state).toBe('suspicious');
  ticks(a, body(), w, 4000, 4200);
  expect(a.state).toBe('patrol');
});
test('의심: 8초 동안 못 가면 그 자리에서 둘러본다', () => {
  const a = fresh();
  const w = W([P('p', HIDDEN)]);
  const spot = pt(0, 20);
  onNoise(a, BOSS, spot, w);
  expect(ticks(a, body(), w, 0, 7900).moveTo).toEqual(spot);
  expect(ticks(a, body(), w, 7900, 8100).moveTo).toBeNull();
  ticks(a, body(), w, 8100, 12200);
  expect(a.state).toBe('patrol');
});
test('소리: 25m 안이면 확인하러 가고, 밖이면 무시한다', () => {
  const w = W([P('p', HIDDEN)], 100);
  const near = fresh();
  onNoise(near, BOSS, pt(180, 24), w);
  expect(near.state).toBe('suspicious');
  expect(tickBossAggro(near, body(), w, 100).moveTo).toEqual(pt(180, 24));
  const far = fresh();
  onNoise(far, BOSS, pt(180, 26), w);
  expect(far.state).toBe('patrol');
  for (const state of ['chase', 'flee'] as const) {
    const a = fresh();
    a.state = state;
    onNoise(a, BOSS, pt(180, 10), w);
    expect(a.state).toBe(state);
  }
});

test('추격: 보이면 실제 위치로, 안 보이면 마지막으로 본 곳으로', () => {
  const a = fresh();
  ticks(a, body(), W([P('p', AHEAD)]), 0, 1200);
  const moved = pt(10, 22);
  expect(tickBossAggro(a, body(), W([P('p', moved)], 1300), 100).moveTo).toEqual(moved);
  expect(tickBossAggro(a, body(), W([P('p', HIDDEN)], 1400), 100).moveTo).toEqual(moved);
});
test('추격: 목록이 비면 마지막으로 본 곳을 의심한다', () => {
  const a = fresh();
  ticks(a, body(), W([P('p', AHEAD)]), 0, 1200);
  const o = tickBossAggro(a, body(), W([P('p', HIDDEN)], 6200), 100);
  expect(a.state).toBe('suspicious');
  expect(a.targetId).toBeNull();
  expect(o.moveTo).toEqual(AHEAD);
});
test('추격: 대상이 접속을 끊으면 다음 사람, 없으면 의심', () => {
  const a = fresh();
  const w = W([P('p', AHEAD), P('q', pt(10, 20))]);
  ticks(a, body(), w, 0, 1200);
  const first = a.targetId!;
  const rest = w.players.filter(p => p.id !== first);
  tickBossAggro(a, body(), { ...w, players: rest, now: 1300 }, 100);
  expect(a.targetId).toBe(rest[0]!.id);
  tickBossAggro(a, body(), { ...w, players: [], now: 1400 }, 100);
  expect(a.state).toBe('suspicious');
  expect(a.targetId).toBeNull();
});

// ─── 기습·상태 이상·건물 ───
test('기습: patrol과 suspicious에서 2배, 그 피해만큼 어그로', () => {
  for (const state of ['patrol', 'suspicious'] as const) {
    const a = fresh();
    a.state = state;
    const w = W([P('p', HIDDEN)], 100);
    expect(onBossHit(a, body(), w, 'p', 20)).toEqual({ damage: 40, ambush: true });
    expect(a.threat.get('p')!.threat).toBe(40);
    expect(a.state).toBe('chase');
    expect(a.targetId).toBe('p');
  }
});
test('기습: chase와 flee에서는 1배', () => {
  for (const state of ['chase', 'flee'] as const) {
    const a = fresh();
    a.state = state;
    expect(onBossHit(a, body(), W([P('p', HIDDEN)], 100), 'p', 20)).toEqual({ damage: 20, ambush: false });
  }
});
test('기습: 마지막 기습부터 10초에 한 번', () => {
  const a = fresh();
  const hit = (now: number) => onBossHit(a, body(), W([P('p', HIDDEN)], now), 'p', 20);
  hit(1000);
  a.state = 'patrol';
  expect(hit(10999)).toEqual({ damage: 20, ambush: false });
  expect(a.state).toBe('chase');
  a.state = 'patrol';
  expect(hit(11000)).toEqual({ damage: 40, ambush: true });
});
test('상태 이상은 어그로 +20 (flee 제외)', () => {
  const w = W([P('p', HIDDEN)], 100);
  const a = fresh();
  onBossStatus(a, w, 'p');
  expect(a.threat.get('p')!.threat).toBe(20);
  onBossStatus(a, w, 'p');
  expect(a.threat.get('p')!.threat).toBe(40);
  const f = fresh();
  f.state = 'flee';
  onBossStatus(f, w, 'p');
  expect(f.threat.size).toBe(0);
});
test('건물에 깔리면 patrol은 그 자리에서 의심, 어그로는 그대로', () => {
  const a = fresh();
  onBuildingCrush(a, BOSS, 30, 100);
  expect(a.state).toBe('suspicious');
  expect(a.threat.size).toBe(0);
  expect(tickBossAggro(a, body(), W([P('p', HIDDEN)], 200), 100).moveTo).toBeNull();
});

// ─── 접촉 ───
test('접촉 뒤 보스는 1.5초 멈추고, 같은 사람은 2초 동안 다시 안 맞는다', () => {
  const a = fresh();
  const target = pt(0, 3);
  const w = W([P('p', target)]);
  expect(ticks(a, body(), w, 0, 500).contactTargetId).toBe('p');
  onContact(a, 'p', 500);
  const paused = ticks(a, body(), w, 500, 1900);
  expect(paused.moveTo).toBeNull();
  expect(paused.contactTargetId).toBeNull();
  expect(vec.dot(a.heading, surface.tangentToward(BOSS, target)!)).toBeCloseTo(1, 6);
  const resumed = ticks(a, body(), w, 1900, 2000);
  expect(resumed.moveTo).toEqual(target);
  expect(resumed.contactTargetId).toBeNull();
  expect(ticks(a, body(), w, 2000, 2500).contactTargetId).toBe('p');
});
test('chase가 아니면 접촉 대상이 없고, 모두 쓰러져도 괜찮다', () => {
  const a = fresh();
  expect(ticks(a, body(), W([P('p', pt(0, 3))]), 0, 100).contactTargetId).toBeNull();   // 의심 중
  ticks(a, body(), W([P('p', pt(0, 3))]), 100, 600);
  const o = tickBossAggro(a, body(), W([P('p', pt(0, 3), false)], 700), 100);
  expect(o.contactTargetId).toBeNull();
});

// ─── 도망과 회복 ───
/** 지붕 위 한 명에게 damage를 맞고 to까지 흐른 보스 */
const shotFromRoof = (damage: number, to = 3200, pos = ROOF) => {
  const a = fresh();
  const w = W([P('p', pos)], 0, { graph });
  onBossHit(a, body(), w, 'p', 1);              // 추격 시작
  tickBossAggro(a, body(), { ...w, now: 100 }, 100);
  onBossHit(a, body(), { ...w, now: 100 }, 'p', damage);
  const order = ticks(a, body(), w, 100, to);
  return { a, w, order };
};

test('도망 시작: 닿을 수 없는 채 3초, 피해 20% 이상', () => {
  expect(shotFromRoof(60, 3000).a.state).toBe('chase');
  const { a } = shotFromRoof(60);
  expect(a.state).toBe('flee');
  expect(a.threat.size).toBe(0);
  expect(a.targetId).toBeNull();
  expect(shotFromRoof(59, 6000).a.state).toBe('chase');
});
test('땅에서 멀리 뛰며 때리는 것은 도망 조건이 아니다', () => {
  expect(shotFromRoof(100, 6000, pt(0, 25)).a.state).toBe('chase');
});
test('도망 속도는 1.2배, 틱당 1.08까지, 둔화는 절반', () => {
  const { a, w } = shotFromRoof(60);
  const step = (over: Partial<BossBody>) => tickBossAggro(a, body(over), { ...w, now: 3300 }, 100).step;
  expect(step({})).toBeCloseTo(0.96, 6);
  expect(step({ baseSpeed: 1.6 })).toBeCloseTo(1.08, 6);
  expect(step({ slowMul: 0.5 })).toBeCloseTo(0.48, 6);
});
test('도망 목적지: 가려지는 길 지점 중 가장 먼 곳, 없으면 가장 먼 곳', () => {
  // 가릴 건물이 없으면 가장 먼 지점
  const open = shotFromRoof(60);
  const far = [node0, node1, node2].reduce((x, y) =>
    surface.distance(y, ROOF) > surface.distance(x, ROOF) ? y : x);
  expect(open.order.moveTo).toEqual(far);
  // 건물 뒤 지점이 있으면 더 먼 트인 지점 대신 고른다
  const boss = nearWall(-12);
  const shooter = nearWall(-14, 6, 8);
  const hidden = nearWall(12);
  const openFar = nearWall(-60);
  const a = fresh();
  const w = W([P('p', shooter)], 0, {
    colliders: walls, graph: { nodes: [openFar, hidden], neighbors: [[1], [0]] },
  });
  const b = body({ pos: boss });
  onBossHit(a, b, w, 'p', 1);
  tickBossAggro(a, b, { ...w, now: 100 }, 100);
  onBossHit(a, b, { ...w, now: 100 }, 'p', 60);
  expect(ticks(a, b, w, 100, 3200).moveTo).toEqual(hidden);
});
test('회복: 마지막 피해 3초 뒤부터 초당 1%, 최대 체력까지만', () => {
  const { a, w } = shotFromRoof(60, 3200);           // 마지막 피해는 100ms
  const heal = (now: number, hp: number) => tickBossAggro(a, body({ hp }), { ...w, now }, 100).heal;
  onBossHit(a, body(), { ...w, now: 4000 }, 'p', 5);
  expect(a.state).toBe('flee');                       // 달리는 중 맞아도 계속 달림
  expect(heal(6900, 200)).toBe(0);
  expect(heal(7000, 200)).toBeCloseTo(0.3, 6);
  expect(heal(7100, 299.9)).toBeCloseTo(0.1, 6);
});
test('도망 끝: 15초 뒤 쉬고, 20초 뒤 patrol', () => {
  const { a, w } = shotFromRoof(60);                  // 3100에 도망 시작
  expect(ticks(a, body(), w, 3200, 18000).moveTo).not.toBeNull();
  expect(ticks(a, body(), w, 18000, 18200).moveTo).toBeNull();
  ticks(a, body(), w, 18200, 38000);
  expect(a.state).toBe('flee');
  ticks(a, body(), w, 38000, 38200);
  expect(a.state).toBe('patrol');
});
test('도망 끝: 도착해도 쉬고, 체력이 가득 차면 patrol', () => {
  const { a, w, order } = shotFromRoof(60);
  const arrived = body({ pos: order.moveTo!, hp: 200 });
  expect(tickBossAggro(a, arrived, { ...w, now: 3300 }, 100).moveTo).toBeNull();
  tickBossAggro(a, body({ hp: 300 }), { ...w, now: 3400 }, 100);
  expect(a.state).toBe('patrol');
});
test('쉬는 중 맞으면: 닿을 수 있는 사람이면 chase, 지붕 위면 다시 달린다', () => {
  const rest = () => {
    const s = shotFromRoof(60);
    ticks(s.a, body(), s.w, 3200, 19000);
    return s;
  };
  const ground = rest();
  const w = { ...ground.w, players: [P('q', pt(0, 10))], now: 19100 };
  expect(onBossHit(ground.a, body(), w, 'q', 20)).toEqual({ damage: 20, ambush: false });
  expect(ground.a.state).toBe('chase');
  expect(ground.a.targetId).toBe('q');

  const roof = rest();
  onBossHit(roof.a, body(), { ...roof.w, now: 19100 }, 'p', 20);
  expect(roof.a.state).toBe('flee');
  expect(tickBossAggro(roof.a, body(), { ...roof.w, now: 19200 }, 100).moveTo).not.toBeNull();
});
