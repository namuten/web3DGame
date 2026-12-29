// 보스에게 닿았을 때 튕겨 나가는 거리 계산. 처음이 빠르고 점점 느려지며, 다 더하면 정확히 distance가 된다.
export const LAUNCH_MS = 400;

const progress = (ms: number): number => 1 - (1 - Math.min(ms, LAUNCH_MS) / LAUNCH_MS) ** 2;

/** elapsedMs까지 날아온 상태에서 이번 프레임(dtMs)에 갈 거리 */
export function launchStep(distance: number, elapsedMs: number, dtMs: number): number {
  return distance * (progress(elapsedMs + dtMs) - progress(elapsedMs));
}
