// 개발용 확인 스크립트: npx tsx client/src/game/collision.check.ts
// 어디에서도 import하지 않는다 (게임 코드에 포함되지 않음).
import * as THREE from 'three';
import { resolveOBB } from './collision';
import type { OBB } from './collision';

const UP = new THREE.Vector3(0, 1, 0);
const BODY = { radius: 0.45, height: 2.5 };
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const check = (name: string, ok: boolean) => {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('ok  ' + name);
};
const box = (center: THREE.Vector3, half: THREE.Vector3, quat = new THREE.Quaternion(), walkableTop = true): OBB =>
  ({ center, halfSize: half, quat, walkableTop });

// 10 x 4 x 10 상자 (윗면 y=4), 바닥 y=0에 놓임
const wall = box(v(0, 2, 0), v(5, 2, 5));

{ // 옆면 정면에서 밀려남
  const r = resolveOBB(v(5.2, 0, 0), UP, BODY, [wall], 0.6);
  check('옆면에서 밀려남', Math.abs(r.pos.x - 5.45) < 1e-6 && r.pos.y === 0 && r.groundedOn === null);
}
{ // 모서리 45도 (두 면 모두 겹침) → 상자 안에 남지 않음
  const r = resolveOBB(v(5.2, 0, 5.2), UP, BODY, [wall], 0.6);
  check('모서리에서 밀려남', r.pos.x >= 5.45 - 1e-6 || r.pos.z >= 5.45 - 1e-6);
}
{ // 0.5 높이 계단 위로 올라감
  const step = box(v(0, 0.25, 0), v(2, 0.25, 2));
  const r = resolveOBB(v(0.5, 0, 0.5), UP, BODY, [step], 0.6);
  check('0.5 계단 위로 올라감', Math.abs(r.pos.y - 0.5) < 1e-6 && r.groundedOn === step);
  check('topHeight', r.topHeight !== null && Math.abs(r.topHeight - 0.5) < 1e-6);
}
{ // 1.0 높이 벽은 못 오름
  const low = box(v(0, 0.5, 0), v(2, 0.5, 2));
  const r = resolveOBB(v(1.9, 0, 0), UP, BODY, [low], 0.6);
  check('1.0 벽은 못 오름', r.pos.y === 0 && r.groundedOn === null && r.pos.x >= 2.45 - 1e-6);
}
{ // 기울어진 상자(z축으로 30도): 로컬 기준으로 밀려남
  const q = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), Math.PI / 6);
  const tilted = box(v(0, 0, 0), v(5, 5, 5), q, false);
  const local = v(5.2, 0, 0);                       // 로컬 +x 면 근처
  const world = local.clone().applyQuaternion(q);
  const r = resolveOBB(world, v(0, 1, 0), BODY, [tilted], 0.6);
  const back = r.pos.clone().applyQuaternion(q.clone().invert());
  check('기울어진 상자 로컬 밀림', Math.abs(back.x - 5.45) < 1e-6);
}
{ // 윗면 착지
  const r = resolveOBB(v(0, 4.02, 0), UP, BODY, [wall], 0.6);
  check('윗면 착지 groundedOn', r.groundedOn === wall && r.topHeight !== null && Math.abs(r.topHeight - 4) < 1e-6);
}
{ // 상자 밖에서는 그대로
  const r = resolveOBB(v(20, 0, 20), UP, BODY, [wall], 0.6);
  check('밖에서는 그대로', r.pos.equals(v(20, 0, 20)) && r.groundedOn === null);
}
{ // 발 높이가 윗면과 같거나 ±0.02 차이일 때 옆에서 들어가면 올라서야 함 (계단 꼭대기 → 옥상)
  const roof = box(v(0, 2, 0), v(5, 2, 5)); // 윗면 y=4
  for (const dy of [0, -0.02, 0.02]) {
    const feet = v(5.4, 4 + dy, 0);
    for (let i = 0; i < 20; i++) feet.copy(resolveOBB(feet.clone().add(v(-0.1, 0, 0)), UP, BODY, [roof], 0.6).pos);
    check(`윗면 ${dy >= 0 ? '+' : ''}${dy}에서 옆으로 진입`, feet.x < 4 && Math.abs(feet.y - 4) <= 0.05); // 윗면 위 0.05 이내는 "서 있음"이라 높이를 바꾸지 않는다
  }
}
console.log('모든 확인 통과');
