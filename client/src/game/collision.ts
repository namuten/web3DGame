import * as THREE from 'three';

/** 건물 덩어리·계단 한 칸을 나타내는 회전된 상자 (건물 좌표계 기준 상자). */
export interface OBB {
  center: THREE.Vector3;
  halfSize: THREE.Vector3;
  quat: THREE.Quaternion;   // 상자 로컬 → 월드. 로컬 y축이 위쪽
  walkableTop: boolean;     // 윗면에 설 수 있음
}

export interface BodyShape { radius: number; height: number }

export interface CollideResult {
  pos: THREE.Vector3;        // 밀려난 뒤의 발 위치
  groundedOn: OBB | null;    // 윗면에 서 있는 상자
  topHeight: number | null;  // 서 있는 윗면의 up 방향 높이 (평면: y, 행성: 중심에서의 반경)
}

const STAND_TOLERANCE = 0.05; // 윗면 위 이만큼까지는 "서 있음"으로 본다
const PASSES = 2;             // 모서리에서 두 상자에 동시에 끼는 경우를 위해 두 번 돈다

const _inv = new THREE.Quaternion();
const _local = new THREE.Vector3();
const _push = new THREE.Vector3();

/**
 * 발 위치(feet)를 상자들 밖으로 밀어낸다.
 * 몸은 상자 로컬 y축에 맞춘 수직 상자(radius x height)로 근사한다.
 * boxes는 호출자가 근처(20유닛 이내 등)만 걸러서 넘긴다.
 */
export function resolveOBB(
  feet: THREE.Vector3,
  up: THREE.Vector3,
  body: BodyShape,
  boxes: OBB[],
  stepUp: number,
): CollideResult {
  const pos = feet.clone();
  let groundedOn: OBB | null = null;
  let topHeight: number | null = null;

  for (let pass = 0; pass < PASSES; pass++) {
    for (const box of boxes) {
      _inv.copy(box.quat).invert();
      _local.copy(pos).sub(box.center).applyQuaternion(_inv);
      const hx = box.halfSize.x, hy = box.halfSize.y, hz = box.halfSize.z;
      const r = body.radius;

      // 가로로 겹치지 않으면 상관없음
      if (Math.abs(_local.x) >= hx + r || Math.abs(_local.z) >= hz + r) continue;

      const feetY = _local.y;
      const headY = feetY + body.height;
      const aboveTop = feetY - hy; // 발이 윗면보다 위로 얼마나 높은가 (음수면 윗면 아래)

      // 윗면 위에 서 있음 (살짝 떠 있어도 포함)
      if (box.walkableTop && aboveTop >= 0 && aboveTop <= STAND_TOLERANCE) {
        groundedOn = box;
        topHeight = pos.dot(up) + (hy - feetY);
        continue;
      }
      // 윗면보다 위이거나 상자 아래로 완전히 벗어나면 상관없음
      if (aboveTop > 0 || headY <= -hy) continue;

      // 여기까지 오면 몸이 상자 안에 겹쳐 있다
      // 낮은 턱(계단)이면 밀어내지 않고 그 위로 올라선다
      if (box.walkableTop && -aboveTop <= stepUp) {
        _local.y = hy;
        groundedOn = box;
        topHeight = pos.dot(up) + (hy - feetY);
      } else {
        // 가장 얕게 겹친 방향으로 밀어낸다
        const penXpos = hx + r - _local.x;
        const penXneg = hx + r + _local.x;
        const penZpos = hz + r - _local.z;
        const penZneg = hz + r + _local.z;
        const penDown = headY + hy; // 천장에 머리를 부딪힘
        const penUp = hy - feetY;   // 윗면 위로 올라서기 (오를 수 없는 높이는 위로 밀지 않는다)
        let best = Math.min(penXpos, penXneg, penZpos, penZneg, penDown);
        if (box.walkableTop && penUp <= stepUp) best = Math.min(best, penUp);

        if (best === penXpos) _local.x += penXpos;
        else if (best === penXneg) _local.x -= penXneg;
        else if (best === penZpos) _local.z += penZpos;
        else if (best === penZneg) _local.z -= penZneg;
        else if (best === penDown) _local.y -= penDown;
        else _local.y += penUp;
      }

      // 로컬 결과를 월드로 되돌려 pos에 반영 (y만 바뀐 경우도 같은 식)
      _push.copy(_local).applyQuaternion(box.quat).add(box.center);
      pos.copy(_push);
    }
  }

  return { pos, groundedOn, topHeight };
}
