// 보스 도망: 목적지 고르기, 달리기 → 쉬기, 회복. 설계: 2026-12-29-boss-aggro-design.md 5-7
import type { Vec3 } from '../surface/index.js';
import { segmentBlocked } from './collision.js';
import { BOSS_AGGRO, lookAt, arrived } from './bossAggroBase.js';
import type { AggroWorld, AggroOrder, BossAggro, BossBody } from './bossAggroBase.js';

export function enterPatrol(a: BossAggro): void {
  a.state = 'patrol';
  a.dest = null; // 다음 틱에 가장 가까운 길 지점부터 다시 간다
  a.lookSince = null;
}

/** 도망 목적지: 위협에게서 건물로 가려지는 지점 중 가장 먼 곳, 없으면 가장 먼 곳 */
function pickFleeDest(boss: Vec3, threats: Vec3[], w: AggroWorld): Vec3 {
  const points = w.graph?.nodes.length
    ? w.graph.nodes
    : Array.from({ length: BOSS_AGGRO.randomFleeCandidates }, () => w.surface.randomPoint(w.rand));
  const hidden = points.filter(p => threats.every(t => segmentBlocked(t, p, w.colliders)));
  const distToThreats = (p: Vec3) => Math.min(...threats.map(t => w.surface.distance(t, p)), Infinity);
  let best = boss;
  let bestDist = -1;
  for (const p of hidden.length > 0 ? hidden : points) {
    const d = distToThreats(p);
    if (d > bestDist) { bestDist = d; best = p; }
  }
  return best;
}

export function startRunning(a: BossAggro, boss: Vec3, threats: Vec3[], w: AggroWorld): void {
  a.state = 'flee';
  a.dest = pickFleeDest(boss, threats, w);
  a.fleeSince = w.now;
  a.restSince = null;
  a.targetId = null;
  a.threat.clear();
  a.gauge.clear();
}

export function tickFlee(a: BossAggro, b: BossBody, w: AggroWorld, dtMs: number): AggroOrder {
  const rested = a.restSince !== null && w.now - a.restSince >= BOSS_AGGRO.restMs;
  if (rested || b.hp >= b.maxHp) enterPatrol(a);
  else if (a.restSince === null && (w.now - a.fleeSince >= BOSS_AGGRO.fleeRunMs || arrived(w, b.pos, a.dest!))) {
    a.restSince = w.now;
  }

  const moveTo = a.state === 'flee' && a.restSince === null ? a.dest : null;
  if (moveTo) lookAt(a, w.surface, b.pos, moveTo);
  const heal = a.state === 'flee' && w.now - a.lastDamagedAt >= BOSS_AGGRO.healDelayMs
    ? Math.max(0, Math.min(b.maxHp - b.hp, b.maxHp * BOSS_AGGRO.healPerSecRatio * (dtMs / 1000)))
    : 0;
  const step = Math.min(b.baseSpeed * BOSS_AGGRO.fleeSpeedMul, BOSS_AGGRO.fleeMaxStep) * b.slowMul;
  return { moveTo, step, contactTargetId: null, heal };
}
