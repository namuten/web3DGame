import { LAUNCH_MS, launchStep } from './knockback';

// 튕김 거리 계산 확인 스크립트: cd client && npx tsx src/game/knockback.check.ts (앱에서 import하지 않는다)
const assert = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL: ' + msg);
};

for (const dt of [16, 50]) {
  let sum = 0;
  let prev = Infinity;
  for (let t = 0; t < LAUNCH_MS; t += dt) {
    const step = launchStep(8, t, dt);
    assert(step >= 0, `${dt}ms: 뒤로 가지 않는다 (t=${t}, step=${step})`);
    if (t + dt <= LAUNCH_MS) {
      assert(step < prev, `${dt}ms: 처음이 빠르다 (t=${t}, step=${step})`);
      prev = step;
    }
    sum += step;
  }
  assert(Math.abs(sum - 8) <= 0.05, `${dt}ms 프레임 합 8 (sum=${sum})`);
}
assert(launchStep(8, LAUNCH_MS, 16) === 0, '400ms 뒤에는 0');
assert(launchStep(8, LAUNCH_MS + 100, 16) === 0, '그 뒤에도 0');

console.log('knockback.check: OK');
