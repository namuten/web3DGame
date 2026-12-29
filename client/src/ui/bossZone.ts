// 미니맵에서 순찰·의심 중인 보스를 정확한 점 대신 "이 안 어딘가" 원으로 보여 준다.

export const BOSS_ZONE = { radius: 25, refreshMs: 5000 } as const;
const MAX_OFFSET = 20; // 원 반지름보다 작아야 새로 뽑은 원이 늘 보스를 포함한다

/** 보스 위치에서 원의 중심을 어느 방향(angle)으로 얼마나(dist) 비킬지 뽑는다 */
export function zoneOffset(rand: () => number): { angle: number; dist: number } {
  return { angle: rand() * Math.PI * 2, dist: rand() * MAX_OFFSET };
}

/** 원을 새로 뽑아야 하는지: 뽑은 지 5초가 지났거나, 보스가 원 밖으로 나갔을 때 */
export function needsNewZone(elapsedMs: number, distFromCenter: number): boolean {
  return elapsedMs >= BOSS_ZONE.refreshMs || distFromCenter > BOSS_ZONE.radius;
}
