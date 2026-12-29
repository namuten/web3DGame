// 글라이더 활공의 순수 계산 (Three.js·화면과 무관). 확인: npx tsx src/game/glider.check.ts

export const GLIDE_MIN_HEIGHT = 3;     // 아래 땅·지붕까지 이 높이 이상일 때만 펼칠 수 있다
export const GLIDE_SINK = 3;           // 초당 하강
export const GLIDE_SPEED = 14;         // 초당 전진
export const GLIDE_SPEED_SLOW = 8;     // S로 감속했을 때 전진
const SINK_TIME = 0.1;                 // 하강 속도가 목표에 가까워지는 시간 상수 (약 0.4초면 거의 수렴)

export interface DeployState {
  onGround: boolean;
  verticalVelocity: number;
  heightAboveSupport: number; // 땅 또는 바로 아래 건물 지붕까지 높이
  hp: number;
}

/** 지금 글라이더를 펼칠 수 있는가: 공중에서 떨어지는 중이고, 땅·지붕에서 충분히 높고, 살아 있을 때 */
export function canDeploy(o: DeployState): boolean {
  return !o.onGround && o.verticalVelocity < 0 && o.heightAboveSupport >= GLIDE_MIN_HEIGHT && o.hp > 0;
}

/** 활공 중 수직 속도: 현재 속도에서 -GLIDE_SINK 쪽으로 부드럽게 맞춘다 (위로 가던 속도도 같은 방식으로 줄어든다). */
export function glideVerticalVelocity(current: number, dt: number): number {
  const k = 1 - Math.exp(-dt / SINK_TIME);
  return current + (-GLIDE_SINK - current) * k;
}

/** 활공 중 앞으로 가는 속도. slowMul은 둔화 같은 기존 속도 배율. */
export function glideForwardSpeed(braking: boolean, slowMul: number): number {
  return (braking ? GLIDE_SPEED_SLOW : GLIDE_SPEED) * slowMul;
}
