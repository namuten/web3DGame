// 서버 이동 충돌: 몸(원기둥)을 상자(Obb) 밖으로 밀어낸다. 벽에 막히면 벽을 따라 미끄러진다.
import type { Vec3, Obb } from '../surface/index.js';
import { vec } from '../surface/index.js';

/**
 * pos(발 위치)에 있는 반경 radius·높이 height의 몸이 상자와 겹치면 밖으로 민 위치를 돌려준다.
 * 이동한 위치를 넣으면 진행 방향 성분만 막히고 벽을 따라가는 성분은 남아서 미끄러진다.
 */
export function pushOutOfColliders(pos: Vec3, radius: number, height: number, colliders: Obb[]): Vec3 {
  let p = pos;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const o of colliders) {
      const rel = vec.sub(p, o.center);
      if (vec.length(rel) > vec.length(o.half) + radius + height) continue; // 멀리 있으면 건너뜀
      const lx = vec.dot(rel, o.axes[0]);
      const ly = vec.dot(rel, o.axes[1]);
      const lz = vec.dot(rel, o.axes[2]);
      // 발~머리가 상자의 높이 범위와 겹치지 않으면 (지붕 위, 한참 아래) 충돌 없음
      if (ly >= o.half.y || ly + height <= -o.half.y) continue;
      const cx = Math.max(-o.half.x, Math.min(o.half.x, lx));
      const cz = Math.max(-o.half.z, Math.min(o.half.z, lz));
      const dx = lx - cx;
      const dz = lz - cz;
      const dist = Math.hypot(dx, dz);
      if (dist >= radius) continue;
      let px: number, pz: number;
      if (dist > 1e-6) {
        px = (dx / dist) * (radius - dist);
        pz = (dz / dist) * (radius - dist);
      } else {
        // 중심이 상자 안: 가장 가까운 면 밖으로
        const ox = o.half.x - Math.abs(lx);
        const oz = o.half.z - Math.abs(lz);
        if (ox < oz) { px = (lx >= 0 ? 1 : -1) * (ox + radius); pz = 0; }
        else { px = 0; pz = (lz >= 0 ? 1 : -1) * (oz + radius); }
      }
      p = vec.add(p, vec.add(vec.scale(o.axes[0], px), vec.scale(o.axes[2], pz)));
      moved = true;
    }
    if (!moved) break;
  }
  return p;
}

/**
 * a에서 b까지의 선분이 서 있는 건물 상자를 가로지르면 true (벽 너머는 보이지 않음/닿지 않음).
 * 소품은 가림으로 치지 않는다. 눈높이(+1)로 재서 땅에 스치는 것은 걸리지 않게 한다.
 */
export function segmentBlocked(a: Vec3, b: Vec3, colliders: Obb[], eye = 1): boolean {
  for (const o of colliders) {
    if (o.kind !== 'building') continue;
    const up = o.axes[1];
    const pa = vec.sub(vec.add(a, vec.scale(up, eye)), o.center);
    const pb = vec.sub(vec.add(b, vec.scale(up, eye)), o.center);
    let t0 = 0, t1 = 1, hit = true;
    const half = [o.half.x, o.half.y, o.half.z];
    for (let k = 0; k < 3 && hit; k++) {
      const ax = o.axes[k]!;
      const s0 = vec.dot(pa, ax);
      const d = vec.dot(pb, ax) - s0;
      if (Math.abs(d) < 1e-9) { if (Math.abs(s0) > half[k]!) hit = false; continue; }
      let ta = (-half[k]! - s0) / d, tb = (half[k]! - s0) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) hit = false;
    }
    if (hit) return true;
  }
  return false;
}

/** 접촉 처치는 보스 바닥보다 이 높이 이상 떠 있는 플레이어에게는 닿지 않는다 (몸 높이 4 + 여유 1) */
export const TOUCH_MAX_HEIGHT = 5;

/**
 * 보스 접촉 처치: 표면 거리가 radius 미만이고, 보스 바닥 기준 높이가 TOUCH_MAX_HEIGHT 미만이며,
 * 사이에 서 있는 건물 벽이 없을 때. (닿지 않는 곳에서 계속 때리면 보스는 도망간다: bossAggro)
 */
export function bossCanTouch(
  surface: { distance(a: Vec3, b: Vec3): number; up(p: Vec3): Vec3 }, boss: Vec3, target: Vec3, radius: number, colliders: Obb[],
): boolean {
  if (surface.distance(boss, target) >= radius) return false;
  if (vec.dot(vec.sub(target, boss), surface.up(boss)) >= TOUCH_MAX_HEIGHT) return false;
  return !segmentBlocked(boss, target, colliders);
}

/** 무너진 건물(rubble)의 상자는 빼고 돌려준다. 경고 중(collapsing)은 아직 서 있다 */
export function activeColliders(
  all: Obb[], states: Record<string, { state: string }> | undefined,
): Obb[] {
  if (!states) return all;
  return all.filter(o => o.kind !== 'building' || states[o.id]?.state !== 'rubble');
}

// 숲 나무 간격(약 3.3m, 줄기 0.7)을 지나갈 수 있는 크기
export const BOSS_BODY = { radius: 1.2, height: 4 } as const;

/** 보스가 길이 막혔을 때 옆으로 돌아가기 위한 상태 */
export interface BossNav {
  stuckTicks: number;
  sideSign: 1 | -1;
  sideUntil: number;
  lastSideAt: number;
  level: number;          // 연속으로 막힌 횟수 (옆걸음 시간이 두 배씩 늘어남)
  episodeStartDist: number;
}

const STUCK_TICKS = 3;
const SIDE_MS = 1500;
const SIDE_MAX_MS = 12000;
const EPISODE_GAP_MS = 4000;   // 옆걸음이 끝나고 이만큼 안 막히면 새 상황으로 본다

/**
 * 보스 한 걸음. dir(목표 방향) 쪽으로 speed만큼 가고 상자를 밀어낸다(벽을 따라 미끄러짐).
 * 진행이 거의 없는 틱이 이어지면 옆으로 비껴 걷는다. 계속 막히면 시간을 두 배씩 늘리고,
 * 그래도 목표에 가까워지지 못하면 반대쪽으로 돈다. 정면이 다시 뚫리면 옆걸음을 멈춘다.
 * 반환: 새 위치(땅 붙임은 호출자가 한다), nav는 제자리에서 갱신.
 */
export function stepBoss(
  surface: { up(p: Vec3): Vec3; moveAlong(p: Vec3, d: Vec3, s: number): { pos: Vec3; dir: Vec3 }; distance(a: Vec3, b: Vec3): number },
  pos: Vec3, dir: Vec3, speed: number, colliders: Obb[], nav: BossNav, now: number, targetDist = 0,
): Vec3 {
  const body = BOSS_BODY;
  const direct = pushOutOfColliders(surface.moveAlong(pos, dir, speed).pos, body.radius, body.height, colliders);
  const directProgress = surface.distance(pos, direct);

  if (now < nav.sideUntil && directProgress >= speed * 0.8) nav.sideUntil = 0; // 정면이 뚫림
  if (now < nav.sideUntil) {
    const side = vec.normalize(vec.scale(vec.cross(surface.up(pos), dir), nav.sideSign));
    const d = vec.normalize(vec.add(vec.scale(dir, 0.35), vec.scale(side, 0.94)));
    return pushOutOfColliders(surface.moveAlong(pos, d, speed).pos, body.radius, body.height, colliders);
  }

  if (speed > 0) {
    if (directProgress < speed * 0.35) nav.stuckTicks++; else nav.stuckTicks = 0;
    if (nav.stuckTicks >= STUCK_TICKS) {
      nav.stuckTicks = 0;
      if (now - nav.sideUntil > EPISODE_GAP_MS) { nav.level = 0; nav.episodeStartDist = targetDist; }
      else if (nav.level >= 3 && targetDist >= nav.episodeStartDist - 1) {
        nav.sideSign = nav.sideSign === 1 ? -1 : 1;   // 한참 돌았는데 가까워지지 않음 → 반대쪽
        nav.level = 0; nav.episodeStartDist = targetDist;
      }
      nav.level++;
      nav.lastSideAt = now;
      nav.sideUntil = now + Math.min(SIDE_MAX_MS, SIDE_MS * 2 ** (nav.level - 1));
    }
  }
  return direct;
}

export const newBossNav = (): BossNav =>
  ({ stuckTicks: 0, sideSign: 1, sideUntil: 0, lastSideAt: -Infinity, level: 0, episodeStartDist: 0 });
