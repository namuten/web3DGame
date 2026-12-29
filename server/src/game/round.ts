// 협동 보스 라운드 규칙 (순수 함수). 설계: docs/superpowers/specs/2026-12-02-round-flow-design.md
import type { Surface, Vec3 } from '../surface/index.js';

export type RoundPhase = 'waiting' | 'fighting' | 'victory' | 'defeat' | 'break';

export interface RoomRound {
  phase: RoundPhase;
  round: number;       // 지금 도전 중인 라운드 (1부터)
  best: number;        // 이번 판 최고 클리어 라운드
  phaseEndsAt: number; // 단계 종료 시각(ms). fighting이면 0
}

export type RoundAction = 'spawn' | 'startBreak' | null;

export interface RoundStatePayload {
  phase: RoundPhase;
  round: number;
  best: number;
  phaseEndsAt: number;
  serverNow: number;
}

export const ROUND_TIMING = { waitingMs: 5000, bannerMs: 3000, breakMs: 10000, autoReviveMs: 10000 } as const;
export const BOSS_GROWTH = { hpPerRound: 0.3, speedPerRound: 0.1, maxSpeedMul: 2, hpPerExtraPlayer: 0.5 } as const;
export const RESPAWN_MIN_BOSS_DIST = 15;
const RESPAWN_TRIES = 20;

export function createRound(now: number): RoomRound {
  return { phase: 'waiting', round: 1, best: 0, phaseEndsAt: now + ROUND_TIMING.waitingMs };
}

/** 시간이 다 된 단계를 다음으로 넘긴다. r을 직접 바꾼다. */
export function tickRound(r: RoomRound, now: number): RoundAction {
  if (r.phase === 'fighting' || now < r.phaseEndsAt) return null;
  switch (r.phase) {
    case 'waiting':
    case 'break':
      r.phase = 'fighting';
      r.phaseEndsAt = 0;
      return 'spawn';
    case 'victory':
      r.round += 1;
      r.phase = 'break';
      r.phaseEndsAt = now + ROUND_TIMING.breakMs;
      return 'startBreak';
    case 'defeat':
      r.phase = 'break';
      r.phaseEndsAt = now + ROUND_TIMING.breakMs;
      return 'startBreak';
  }
}

export function bossKilled(r: RoomRound, now: number): boolean {
  if (r.phase !== 'fighting') return false;
  r.phase = 'victory';
  r.best = Math.max(r.best, r.round);
  r.phaseEndsAt = now + ROUND_TIMING.bannerMs;
  return true;
}

export function wiped(r: RoomRound, now: number): boolean {
  if (r.phase !== 'fighting') return false;
  r.phase = 'defeat';
  r.phaseEndsAt = now + ROUND_TIMING.bannerMs;
  return true;
}

export function isWipe(players: { hp: number }[]): boolean {
  return players.length > 0 && players.every(p => !(p.hp > 0));
}

/** 라운드가 없는 방(연습장 등)은 언제나 허용 */
export function damageAllowed(r: RoomRound | undefined): boolean {
  return !r || r.phase === 'fighting';
}

export function bossStatsFor(
  round: number, playerCount: number, base: { hp: number; speed: number },
): { hp: number; speed: number } {
  const n = Math.max(1, round);
  const players = Math.max(1, playerCount);
  const hpMul = (1 + BOSS_GROWTH.hpPerRound * (n - 1)) * (1 + BOSS_GROWTH.hpPerExtraPlayer * (players - 1));
  const speedMul = Math.min(BOSS_GROWTH.maxSpeedMul, 1 + BOSS_GROWTH.speedPerRound * (n - 1));
  return { hp: Math.round(base.hp * hpMul), speed: base.speed * speedMul };
}

export function syncDowned(p: { hp: number; downedAt?: number }, now: number): 'downed' | 'recovered' | null {
  const down = !(p.hp > 0);
  if (down && p.downedAt === undefined) { p.downedAt = now; return 'downed'; }
  if (!down && p.downedAt !== undefined) { delete p.downedAt; return 'recovered'; }
  return null;
}

export function shouldAutoRevive(p: { hp: number; downedAt?: number }, now: number): boolean {
  return !(p.hp > 0) && p.downedAt !== undefined && now - p.downedAt >= ROUND_TIMING.autoReviveMs;
}

export function pickRespawnPos(
  surface: Surface, boss: Vec3 | null, rand: () => number = Math.random,
): Vec3 {
  // 맵에 정해 둔 스폰 지점이 있으면(행성) 그중에서 고른다
  const spawns = surface.spawnPoints('players');
  if (spawns.length > 0) {
    const far = boss ? spawns.filter(p => surface.distance(p, boss) >= RESPAWN_MIN_BOSS_DIST) : spawns;
    if (far.length > 0) return far[Math.min(far.length - 1, Math.floor(rand() * far.length))]!;
    let best = spawns[0]!;
    let bestDist = -1;
    for (const p of spawns) {
      const d = surface.distance(p, boss!);
      if (d > bestDist) { bestDist = d; best = p; }
    }
    return best;
  }
  for (let i = 0; i < RESPAWN_TRIES; i++) {
    const p = surface.randomPoint(rand);
    if (!boss || surface.distance(p, boss) >= RESPAWN_MIN_BOSS_DIST) return p;
  }
  return surface.farPointFrom(boss!);
}

export function toRoundState(r: RoomRound, now: number): RoundStatePayload {
  return { phase: r.phase, round: r.round, best: r.best, phaseEndsAt: r.phaseEndsAt, serverNow: now };
}

export const SPAWN_RETRY_MS = 3000;

/** 보스 스폰이 실패하면(DB 오류 등) 짧은 휴식으로 돌려서 다시 시도하게 한다. 지난 라운드의 실패는 무시 */
export function spawnFailed(r: RoomRound, roundNo: number, now: number): boolean {
  if (r.phase !== 'fighting' || r.round !== roundNo) return false;
  r.phase = 'break';
  r.phaseEndsAt = now + SPAWN_RETRY_MS;
  return true;
}
