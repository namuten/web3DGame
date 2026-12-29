import { canDeploy, glideVerticalVelocity, glideForwardSpeed } from './glider';

// 글라이더 계산 확인 스크립트: cd client && npx tsx src/game/glider.check.ts (앱에서 import하지 않는다)
const assert = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL: ' + msg);
};

assert(canDeploy({ onGround: false, verticalVelocity: -5, heightAboveSupport: 10, hp: 100 }) === true, '공중에서 떨어지는 중 → 펼침');
assert(canDeploy({ onGround: false, verticalVelocity: -5, heightAboveSupport: 2.9, hp: 100 }) === false, '땅·지붕 가까움');
assert(canDeploy({ onGround: false, verticalVelocity: -5, heightAboveSupport: 3, hp: 100 }) === true, '정확히 3은 펼침');
assert(canDeploy({ onGround: false, verticalVelocity: 4, heightAboveSupport: 10, hp: 100 }) === false, '올라가는 중');
assert(canDeploy({ onGround: true, verticalVelocity: 0, heightAboveSupport: 10, hp: 100 }) === false, '땅 위');
assert(canDeploy({ onGround: false, verticalVelocity: -5, heightAboveSupport: 10, hp: 0 }) === false, 'HP 0');

let v = -20;
for (let i = 0; i < 30; i++) v = glideVerticalVelocity(v, 1 / 60); // 0.5초
assert(Math.abs(v - -3) < 0.3, `0.5초 뒤 하강 속도 -3 근처 (v=${v})`);
assert(glideVerticalVelocity(-2, 1 / 60) >= -3, '느리게 떨어지던 것은 -3보다 빨라지지 않는다');
assert(glideVerticalVelocity(-2, 1 / 60) <= -2 + 1e-9 || glideVerticalVelocity(-2, 1 / 60) >= -3, '범위');
let up = 6;
for (let i = 0; i < 60; i++) up = glideVerticalVelocity(up, 1 / 60);
assert(up <= 0.0001 && up >= -3, `위로 가던 속도는 0 쪽으로 줄어든다 (up=${up})`);

assert(glideForwardSpeed(false, 1) === 14, '기본 전진 14');
assert(glideForwardSpeed(true, 1) === 8, '감속 8');
assert(glideForwardSpeed(false, 0.5) === 7, '둔화 곱');

console.log('glider.check: OK');
