// 보스 체력 막대를 화면 어디에 놓을지 정한다. 보스는 키가 커서 가까우면 머리가 화면 위로 벗어난다.
import * as THREE from 'three';

/** 화면 좌표(-1~1, y는 위가 +). front가 false면 카메라 뒤라 x, y를 쓸 수 없다 */
export interface NdcPoint { x: number; y: number; front: boolean }

export const BAR_TOP = 64;        // 상단 라운드 배지 아래
const BAR_SIDE = 8;               // 좌우 여백
const BAR_LOWEST = 0.55;          // 막대 아래 끝이 내려갈 수 있는 화면 높이 비율. 그 아래는 경고 문구·쓰러짐 상자 자리

export function toNdc(world: THREE.Vector3, camera: THREE.PerspectiveCamera): NdcPoint {
  const v = world.clone().applyMatrix4(camera.matrixWorldInverse);
  const front = v.z < -camera.near;
  v.applyMatrix4(camera.projectionMatrix);
  return { x: v.x, y: v.y, front };
}

/**
 * 막대의 아래쪽 가운데 위치(px). 보스가 카메라 뒤·옆·화면 아래로 벗어났으면 null.
 * bodyHalf는 보스 몸 반너비를 화면 좌표로 바꾼 값: 몸이 조금이라도 걸쳐 있으면 보여 준다.
 */
export function placeBar(v: {
  head: NdcPoint;
  body: NdcPoint;
  bodyHalf: number;
  screen: { width: number; height: number };
  bar: { width: number; height: number };
  limits?: { left: number; right: number }; // 좌우 패널(파티 목록·조작 안내) 사이의 빈 곳(px)
}): { x: number; y: number } | null {
  const { head, body, screen, bar } = v;
  if (!body.front || Math.abs(body.x) - v.bodyHalf > 1) return null;
  if (head.front && head.y < -1) return null;

  const half = bar.width / 2 + BAR_SIDE;
  const left = (v.limits?.left ?? 0) + half;
  const right = (v.limits?.right ?? screen.width) - half;
  const ndcX = head.front && Math.abs(head.x) <= 1 ? head.x : body.x;
  const x = right < left
    ? screen.width / 2
    : THREE.MathUtils.clamp((ndcX * 0.5 + 0.5) * screen.width, left, right);

  const top = BAR_TOP + bar.height;
  const headY = head.front ? (-head.y * 0.5 + 0.5) * screen.height : top;
  const y = THREE.MathUtils.clamp(headY, top, Math.max(top, screen.height * BAR_LOWEST));
  return { x, y };
}

const AMBUSH_Y = 0.38;        // 기습 글자가 시작하는 높이(화면 위에서부터의 비율)
const AMBUSH_X_MAX = 0.6;     // 긴 글자가 화면 옆에서 잘리지 않게
const AMBUSH_GAP = 8;         // 막대와 글자 사이(px)
const AMBUSH_MIN_PX = 48;     // 멀어도 읽히는 화면에서의 최소 글자 높이
const AMBUSH_SIZE = 3;        // showDamageText의 기본 크기 배율
const GLYPH_M = 1.03;         // 크기 배율 1일 때 가장 커진 순간의 글자 높이(m). floatingText.ts의 그림·애니메이션에서 나온 값
const RISE_M = 2.45;          // 글자가 튀어 오르는 가장 큰 높이(m)

/**
 * 기습 글자를 띄울 월드 위치와 크기. 보스와 같은 깊이에서, 화면 기준으로 높이를 고른다
 * (월드 높이로 정하면 카메라 각도에 따라 화면 밖이나 막대 뒤로 간다). 보스가 뒤에 있으면 null.
 * barBottom은 지금 보스 막대의 아래 끝(px, 없으면 null), bottomLimit은 글자가 내려갈 수 있는 끝(px).
 */
export function ambushText(
  boss: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  screenHeight: number,
  barBottom: number | null,
  bottomLimit: number,
): { at: THREE.Vector3; size: number } | null {
  const body = toNdc(boss, camera);
  if (!body.front) return null;
  const depth = -boss.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const pxPerM = screenHeight / 2 / (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * depth);
  const size = Math.max(AMBUSH_SIZE, AMBUSH_MIN_PX / (GLYPH_M * pxPerM));
  const half = GLYPH_M * size * pxPerM / 2;

  let y = screenHeight * AMBUSH_Y;
  // 튀어 올라도 윗변이 막대 아래에 남게
  if (barBottom !== null) y = Math.max(y, barBottom + AMBUSH_GAP + RISE_M * pxPerM + half);
  y = Math.min(y, bottomLimit - half); // 자리가 모자라면 아래쪽 한계가 먼저다

  const x = THREE.MathUtils.clamp(body.x, -AMBUSH_X_MAX, AMBUSH_X_MAX);
  const dir = new THREE.Vector3(x, 1 - (y / screenHeight) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  const forward = camera.getWorldDirection(new THREE.Vector3());
  return { at: dir.multiplyScalar(depth / dir.dot(forward)).add(camera.position), size };
}
