// bossAggro.ts와 bossFlee.ts가 같이 쓰는 수치, 자료 모양, 작은 도우미.
import type { Vec3, Surface, Obb } from '../surface/index.js';
import { vec } from '../surface/index.js';
import type { RoadGraph } from './roadGraph.js';

// 놀아 보며 맞추는 수치 (거리 m, 시간 ms)
export const BOSS_AGGRO = {
  // 시야
  frontRange: 30, frontHalfAngleDeg: 60, aroundRange: 8,
  // 발견 게이지
  gaugeNearMs: 300, gaugeFarMs: 1500, gaugeDrainMs: 2000,
  // 어그로
  noticeThreat: 10, statusThreat: 20, decayPerSec: 0.05, minThreat: 1, switchRatio: 1.2, forgetMs: 5000,
  // 닿을 수 없음
  unreachableHeight: 2.5, contactRadius: 5,
  // 소리, 순찰, 의심
  noiseRange: 25, patrolSpeedMul: 0.5, stuckMs: 20000, seekAfterMs: 90000, arriveDist: 2,
  investigateMs: 8000, lookMs: 4000, lookTurnPerSec: Math.PI / 2,
  // 기습, 접촉
  ambushMul: 2, ambushCooldownMs: 10000,
  contactDamage: 40, knockback: 8, contactPauseMs: 1500, contactImmuneMs: 2000, contactHeal: 50,
  // 도망, 회복
  fleeAfterMs: 3000, fleeDamagePct: 20, fleeSpeedMul: 1.2, fleeMaxStep: 1.08, fleeRunMs: 15000, restMs: 20000,
  randomFleeCandidates: 30, healPerSecRatio: 0.01, healDelayMs: 3000,
} as const;

export type BossState = 'patrol' | 'suspicious' | 'chase' | 'flee';
export interface AggroPlayer { id: string; pos: Vec3; alive: boolean }
export interface AggroWorld {
  surface: Surface;
  graph: RoadGraph | null;
  colliders: Obb[];       // 무너진 건물은 빠진 목록
  players: AggroPlayer[];
  rand: () => number;
  now: number;
}
export interface ThreatEntry { threat: number; lastSeenAt: number; lastPos: Vec3 }
export interface BossAggro {
  state: BossState;
  heading: Vec3;                      // 보는 방향 (접평면 단위벡터)
  targetId: string | null;
  gauge: Map<string, number>;         // 플레이어별 발견 게이지 0~1
  threat: Map<string, ThreatEntry>;   // 어그로 목록
  dest: Vec3 | null;                  // 순찰·의심·도망 목적지
  destSince: number;                  // 목적지를 정한 시각
  fromNode: number;                   // 순찰 중인 길
  toNode: number;
  lookSince: number | null;           // 의심: 둘러보기 시작한 시각
  lastChaseAt: number;
  lastChasePos: Vec3 | null;
  pauseUntil: number;                 // 접촉 뒤 멈춤
  contactImmune: Map<string, number>; // 플레이어별 다시 맞을 수 있는 시각
  lastAmbushAt: number;
  lastDamagedAt: number;
  unreachableSince: number | null;    // 아무에게도 닿을 수 없게 된 시각
  unreachableDamage: number;          // 그 뒤로 받은 피해
  fleeSince: number;
  restSince: number | null;           // 도망: null이면 달리는 중
}

export interface BossBody { pos: Vec3; hp: number; maxHp: number; baseSpeed: number; slowMul: number } // slowMul 1 또는 0.5
export interface AggroOrder {
  moveTo: Vec3 | null;            // null이면 제자리
  step: number;                   // 이번 틱에 갈 거리 (slowMul 적용됨)
  contactTargetId: string | null; // 거리 판정은 호출자가 bossCanTouch로 한다
  heal: number;                   // 이번 틱 회복량
}

export function lookAt(a: BossAggro, surface: Surface, boss: Vec3, pos: Vec3): void {
  a.heading = surface.tangentToward(boss, pos) ?? a.heading;
}

/** 제자리에서 천천히 돌며 둘러본다 */
export function turn(a: BossAggro, surface: Surface, boss: Vec3, dtMs: number): void {
  const angle = BOSS_AGGRO.lookTurnPerSec * (dtMs / 1000);
  const side = vec.cross(surface.up(boss), a.heading);
  a.heading = vec.normalize(vec.add(vec.scale(a.heading, Math.cos(angle)), vec.scale(side, Math.sin(angle))));
}

export const arrived = (w: AggroWorld, boss: Vec3, pos: Vec3) => w.surface.distance(boss, pos) <= BOSS_AGGRO.arriveDist;

