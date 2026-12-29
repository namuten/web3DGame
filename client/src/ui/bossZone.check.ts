import { BOSS_ZONE, needsNewZone, zoneOffset } from './bossZone';

// 미니맵 보스 구역 계산 확인 스크립트: cd client && npx tsx src/ui/bossZone.check.ts (앱에서 import하지 않는다)
const assert = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL: ' + msg);
};

for (const r of [0, 0.5, 0.999]) {
  const o = zoneOffset(() => r);
  assert(o.dist >= 0 && o.dist <= 20, `rand ${r}: dist 0~20 (dist=${o.dist})`);
  assert(o.dist < BOSS_ZONE.radius, `rand ${r}: 원이 보스를 포함`);
  assert(o.angle >= 0 && o.angle < Math.PI * 2, `rand ${r}: angle 범위 (angle=${o.angle})`);
}

assert(needsNewZone(0, 0) === false, '막 뽑은 원은 그대로');
assert(needsNewZone(4999, 25) === false, '5초 전이고 반경 끝까지는 그대로');
assert(needsNewZone(5000, 0) === true, '5초가 지나면 다시 뽑는다');
assert(needsNewZone(100, 25.1) === true, '보스가 원을 벗어나면 바로 다시 뽑는다');

console.log('bossZone.check: OK');
