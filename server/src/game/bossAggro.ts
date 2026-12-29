// 보스의 순찰·발견·어그로 판단 (순수 로직). 이동은 하지 않고 "어디로, 얼마나"만 정한다.
// 설계: docs/superpowers/specs/2026-12-29-boss-aggro-design.md
import type { Vec3, Surface, Obb } from '../surface/index.js';
import { vec } from '../surface/index.js';
import { segmentBlocked, bossCanTouch } from './collision.js';
import { nearestNode } from './roadGraph.js';
import { BOSS_AGGRO, lookAt, turn, arrived } from './bossAggroBase.js';
import type { AggroWorld, AggroPlayer, AggroOrder, BossAggro, BossBody } from './bossAggroBase.js';
import { enterPatrol, startRunning, tickFlee } from './bossFlee.js';

export { BOSS_AGGRO } from './bossAggroBase.js';
export type {
  BossState, AggroPlayer, AggroWorld, AggroOrder, ThreatEntry, BossAggro, BossBody,
} from './bossAggroBase.js';

export function newBossAggro(pos: Vec3, surface: Surface, now: number): BossAggro {
  return {
    state: 'patrol', heading: surface.tangentBasis(pos).forward, targetId: null,
    gauge: new Map(), threat: new Map(),
    dest: null, destSince: now, fromNode: -1, toNode: -1, lookSince: null,
    lastChaseAt: now, lastChasePos: null, pauseUntil: 0, contactImmune: new Map(),
    lastAmbushAt: -Infinity, lastDamagedAt: -Infinity,
    unreachableSince: null, unreachableDamage: 0, fleeSince: 0, restSince: null,
  };
}

const EPS = 1e-6;
const FRONT_COS = Math.cos((BOSS_AGGRO.frontHalfAngleDeg * Math.PI) / 180);

/** 거리·방향 안이고 사이에 서 있는 건물이 없으면 보인다 */
export function canSee(surface: Surface, boss: Vec3, heading: Vec3, target: Vec3, colliders: Obb[]): boolean {
  const d = surface.distance(boss, target);
  if (d > BOSS_AGGRO.frontRange + EPS) return false;
  if (d > BOSS_AGGRO.aroundRange + EPS) {
    const dir = surface.tangentToward(boss, target);
    if (dir && vec.dot(dir, heading) < FRONT_COS) return false;
  }
  return !segmentBlocked(boss, target, colliders);
}

/** 지붕·공중(땅에서 2.5m 이상)이거나 벽에 가림. 지금 접촉할 수 있으면 닿을 수 있는 것이다 */
export function isUnreachable(surface: Surface, boss: Vec3, target: Vec3, colliders: Obb[]): boolean {
  if (bossCanTouch(surface, boss, target, BOSS_AGGRO.contactRadius, colliders)) return false;
  const height = vec.dot(vec.sub(target, surface.snapToGround(target, 0)), surface.up(target));
  return height >= BOSS_AGGRO.unreachableHeight || segmentBlocked(boss, target, colliders);
}

/** 게이지가 다 차는 시간: 8m 이내 0.3초, 30m에서 1.5초 */
function gaugeFillMs(distance: number): number {
  const { aroundRange, frontRange, gaugeNearMs, gaugeFarMs } = BOSS_AGGRO;
  const t = Math.max(0, Math.min(1, (distance - aroundRange) / (frontRange - aroundRange)));
  return gaugeNearMs + (gaugeFarMs - gaugeNearMs) * t;
}

export function updateSight(a: BossAggro, boss: Vec3, w: AggroWorld, dtMs: number): void {
  for (const p of w.players) {
    const visible = p.alive && canSee(w.surface, boss, a.heading, p.pos, w.colliders);
    const before = a.gauge.get(p.id) ?? 0;
    const gauge = visible
      ? Math.min(1, before + dtMs / gaugeFillMs(w.surface.distance(boss, p.pos)))
      : Math.max(0, before - dtMs / BOSS_AGGRO.gaugeDrainMs);
    if (gauge > EPS) a.gauge.set(p.id, gauge); else a.gauge.delete(p.id);
    if (!visible) continue;

    const listed = a.threat.get(p.id);
    if (listed) {
      listed.lastSeenAt = w.now;
      listed.lastPos = { ...p.pos };
    } else if (gauge >= 1 - EPS) {
      a.threat.set(p.id, { threat: BOSS_AGGRO.noticeThreat, lastSeenAt: w.now, lastPos: { ...p.pos } });
    }
  }
}

export function updateThreat(a: BossAggro, boss: Vec3, w: AggroWorld, dtMs: number): void {
  const alive = new Map(w.players.filter(p => p.alive).map(p => [p.id, p]));
  for (const id of a.gauge.keys()) if (!alive.has(id)) a.gauge.delete(id);

  const decay = (1 - BOSS_AGGRO.decayPerSec) ** (dtMs / 1000);
  for (const [id, e] of a.threat) {
    if (!alive.has(id) || w.now - e.lastSeenAt >= BOSS_AGGRO.forgetMs) a.threat.delete(id);
    else e.threat = Math.max(BOSS_AGGRO.minThreat, e.threat * decay);
  }

  // 닿을 수 있는 사람이 있으면 그중에서 고른다
  const all = [...a.threat];
  const reachable = all.filter(([id]) => !isUnreachable(w.surface, boss, alive.get(id)!.pos, w.colliders));
  const pool = new Map(reachable.length > 0 ? reachable : all);

  let topId: string | null = null;
  for (const [id, e] of pool) if (topId === null || e.threat > pool.get(topId)!.threat) topId = id;
  const current = a.targetId !== null ? pool.get(a.targetId) : undefined;
  if (current && pool.get(topId!)!.threat <= current.threat * BOSS_AGGRO.switchRatio) return;
  a.targetId = topId;
}

// ─── 상태 바꾸기 ───

function enterChase(a: BossAggro, now: number): void {
  if (a.state !== 'chase') {
    a.state = 'chase';
    a.unreachableSince = null;
    a.unreachableDamage = 0;
  }
  a.lastChaseAt = now;
  a.lookSince = null;
}

function enterSuspicious(a: BossAggro, spot: Vec3, now: number): void {
  a.state = 'suspicious';
  a.dest = { ...spot };
  a.destSince = now;
  a.lookSince = null;
}

// ─── 바깥에서 알려 주는 일 ───

export function onBossHit(
  a: BossAggro, b: BossBody, w: AggroWorld, attackerId: string, damage: number,
): { damage: number; ambush: boolean } {
  const calm = a.state === 'patrol' || a.state === 'suspicious';
  const ambush = calm && w.now - a.lastAmbushAt >= BOSS_AGGRO.ambushCooldownMs;
  const dealt = ambush ? damage * BOSS_AGGRO.ambushMul : damage;
  if (ambush) a.lastAmbushAt = w.now;
  a.lastDamagedAt = w.now;

  const attacker = w.players.find(p => p.id === attackerId && p.alive);
  if (!attacker) return { damage: dealt, ambush };

  if (a.state === 'flee') {
    if (a.restSince === null) return { damage: dealt, ambush }; // 달리는 중에는 계속 달린다
    if (isUnreachable(w.surface, b.pos, attacker.pos, w.colliders)) {
      startRunning(a, b.pos, [attacker.pos], w);
      return { damage: dealt, ambush };
    }
  }
  if (a.state === 'chase' && a.unreachableSince !== null) a.unreachableDamage += dealt;

  const before = a.threat.get(attackerId)?.threat ?? 0;
  a.threat.set(attackerId, { threat: before + dealt, lastSeenAt: w.now, lastPos: { ...attacker.pos } });
  a.targetId ??= attackerId;
  a.lastChasePos = { ...attacker.pos };
  enterChase(a, w.now);
  return { damage: dealt, ambush };
}

export function onBossStatus(a: BossAggro, w: AggroWorld, attackerId: string): void {
  if (a.state === 'flee') return;
  const attacker = w.players.find(p => p.id === attackerId && p.alive);
  if (!attacker) return;
  const before = a.threat.get(attackerId)?.threat ?? 0;
  a.threat.set(attackerId, { threat: before + BOSS_AGGRO.statusThreat, lastSeenAt: w.now, lastPos: { ...attacker.pos } });
}

export function onNoise(a: BossAggro, boss: Vec3, pos: Vec3, w: AggroWorld): void {
  if (a.state !== 'patrol' && a.state !== 'suspicious') return;
  if (w.surface.distance(boss, pos) > BOSS_AGGRO.noiseRange) return;
  enterSuspicious(a, pos, w.now);
}

export function onBuildingCrush(a: BossAggro, boss: Vec3, damage: number, now: number): void {
  a.lastDamagedAt = now;
  if (a.state === 'chase' && a.unreachableSince !== null) a.unreachableDamage += damage;
  if (a.state === 'patrol' || a.state === 'suspicious') {
    enterSuspicious(a, boss, now);
    a.lookSince = now;
  }
}

export function onContact(a: BossAggro, targetId: string, now: number): void {
  a.pauseUntil = now + BOSS_AGGRO.contactPauseMs;
  a.contactImmune.set(targetId, now + BOSS_AGGRO.contactImmuneMs);
}

// ─── 100ms마다 ───

function patrolDest(a: BossAggro, boss: Vec3, w: AggroWorld): Vec3 {
  if (w.now - a.lastChaseAt >= BOSS_AGGRO.seekAfterMs) {
    // 너무 오래 조용하면 가장 가까운 사람 쪽으로 간다
    let near: Vec3 | null = null;
    for (const p of w.players) {
      if (p.alive && (!near || w.surface.distance(boss, p.pos) < w.surface.distance(boss, near))) near = p.pos;
    }
    if (near) { a.dest = null; return near; }
  }

  const stuck = a.dest !== null && w.now - a.destSince >= BOSS_AGGRO.stuckMs;
  if (a.dest !== null && !stuck && !arrived(w, boss, a.dest)) return a.dest;
  a.destSince = w.now;

  const g = w.graph;
  if (!g || g.nodes.length === 0) return (a.dest = w.surface.randomPoint(w.rand));

  if (a.dest === null) {
    a.fromNode = -1;
    a.toNode = nearestNode(g, boss, w.surface);
  } else {
    const around = g.neighbors[a.toNode] ?? [];
    // 도착했으면 온 길이 아닌 쪽으로, 막혔으면 아무 이웃이나
    const onward = around.filter(n => n !== a.fromNode);
    const options = stuck || onward.length === 0 ? around : onward;
    const next = options[Math.min(options.length - 1, Math.floor(w.rand() * options.length))];
    if (next === undefined) return (a.dest = w.surface.randomPoint(w.rand));
    a.fromNode = a.toNode;
    a.toNode = next;
  }
  return (a.dest = g.nodes[a.toNode]!);
}

export function tickBossAggro(a: BossAggro, b: BossBody, w: AggroWorld, dtMs: number): AggroOrder {
  const flat = vec.normalize(w.surface.project(b.pos, a.heading)); // 행성에서는 움직이면 접평면이 바뀐다
  if (vec.length(flat) > 0) a.heading = flat;
  if (a.state === 'flee') return tickFlee(a, b, w, dtMs);

  updateSight(a, b.pos, w, dtMs);
  updateThreat(a, b.pos, w, dtMs);
  if (a.threat.size > 0) enterChase(a, w.now);
  else if (a.state === 'chase') enterSuspicious(a, a.lastChasePos ?? b.pos, w.now);

  const paused = w.now < a.pauseUntil;
  const order: AggroOrder = { moveTo: null, step: b.baseSpeed * b.slowMul, contactTargetId: null, heal: 0 };

  if (a.state === 'chase') {
    const target = w.players.find(p => p.id === a.targetId)!;
    const entry = a.threat.get(target.id)!;
    a.lastChasePos = { ...entry.lastPos };

    // 누구에게도 닿을 수 없는데 계속 맞으면 도망간다
    const stuckOut = [...a.threat.keys()].every(id =>
      isUnreachable(w.surface, b.pos, w.players.find(p => p.id === id)!.pos, w.colliders));
    if (!stuckOut) {
      a.unreachableSince = null;
      a.unreachableDamage = 0;
    } else {
      a.unreachableSince ??= w.now;
      if (w.now - a.unreachableSince >= BOSS_AGGRO.fleeAfterMs
        && a.unreachableDamage * 100 >= b.maxHp * BOSS_AGGRO.fleeDamagePct) {
        startRunning(a, b.pos, [...a.threat.values()].map(e => e.lastPos), w);
        return tickFlee(a, b, w, dtMs);
      }
    }

    const visible = canSee(w.surface, b.pos, a.heading, target.pos, w.colliders);
    const goal = visible ? target.pos : entry.lastPos;
    if (paused) lookAt(a, w.surface, b.pos, target.pos);
    else if (visible || !arrived(w, b.pos, goal)) {
      order.moveTo = goal;
      lookAt(a, w.surface, b.pos, goal);
    } else turn(a, w.surface, b.pos, dtMs);

    if (!paused && w.now >= (a.contactImmune.get(target.id) ?? 0)) order.contactTargetId = target.id;
    return order;
  }

  order.step *= BOSS_AGGRO.patrolSpeedMul;

  // 보이는 사람이 있으면 그쪽을 확인한다 (게이지가 가장 많이 찬 사람)
  let seen: AggroPlayer | null = null;
  for (const p of w.players) {
    if (!p.alive || !canSee(w.surface, b.pos, a.heading, p.pos, w.colliders)) continue;
    if (!seen || (a.gauge.get(p.id) ?? 0) > (a.gauge.get(seen.id) ?? 0)) seen = p;
  }
  if (seen) enterSuspicious(a, seen.pos, w.now);
  if (paused) return order;

  if (a.state === 'patrol') {
    order.moveTo = patrolDest(a, b.pos, w);
    lookAt(a, w.surface, b.pos, order.moveTo);
    return order;
  }

  const spot = a.dest!;
  if (a.lookSince === null && (arrived(w, b.pos, spot) || w.now - a.destSince >= BOSS_AGGRO.investigateMs)) {
    a.lookSince = w.now;
    lookAt(a, w.surface, b.pos, spot);
  }
  if (a.lookSince === null) {
    order.moveTo = spot;
    lookAt(a, w.surface, b.pos, spot);
  } else if (w.now - a.lookSince >= BOSS_AGGRO.lookMs) {
    enterPatrol(a);
  } else if (seen) {
    lookAt(a, w.surface, b.pos, seen.pos);
  } else {
    turn(a, w.surface, b.pos, dtMs);
  }
  return order;
}
