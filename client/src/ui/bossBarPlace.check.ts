import * as THREE from 'three';
import { BAR_TOP, ambushText, placeBar, toNdc, type NdcPoint } from './bossBarPlace';

// 보스 체력 막대 화면 위치 계산 확인 스크립트: cd client && npx tsx src/ui/bossBarPlace.check.ts (앱에서 import하지 않는다)
const assert = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL: ' + msg);
};
const pt = (x: number, y: number, front = true): NdcPoint => ({ x, y, front });
const screen = { width: 1280, height: 720 };
const bar = { width: 220, height: 66 };
const place = (head: NdcPoint, body: NdcPoint, bodyHalf = 0.2, s = screen) => placeBar({ head, body, bodyHalf, screen: s, bar });

// 화면 안: 머리 위 점 그대로
const inside = place(pt(0, 0.2), pt(0, -0.3));
assert(inside !== null && inside.x === 640 && Math.abs(inside.y - 288) < 0.01, `화면 안 (${JSON.stringify(inside)})`);

// 위로 벗어남: 배지 아래에 막대 전체가 들어온다
const above = place(pt(0, 2.5), pt(0, -0.3));
assert(above !== null && above.y === BAR_TOP + bar.height, `위로 벗어남 (${JSON.stringify(above)})`);

// 옆으로 조금 걸침: 막대가 잘리지 않게 안으로 당긴다
const edge = place(pt(1.1, 2), pt(1.1, -0.3));
assert(edge !== null && edge.x + bar.width / 2 <= screen.width, `오른쪽 걸침 (${JSON.stringify(edge)})`);
const left = place(pt(-0.99, 0), pt(-0.99, -0.3));
assert(left !== null && left.x - bar.width / 2 >= 0, `왼쪽 끝 (${JSON.stringify(left)})`);

// 옆으로 완전히 벗어남, 카메라 뒤, 화면 아래
assert(place(pt(2, 0), pt(2, -0.3)) === null, '옆으로 벗어남');
assert(place(pt(-1.4, 0), pt(-1.4, -0.3)) === null, '왼쪽으로 벗어남');
assert(place(pt(0, 0, false), pt(0, 0, false)) === null, '카메라 뒤');
assert(place(pt(0, -1.5), pt(0, -2)) === null, '화면 아래');
// 머리만 카메라 뒤 평면으로 넘어감: 맨 위에
const over = place(pt(0, 0, false), pt(0.1, -0.5));
assert(over !== null && over.y === BAR_TOP + bar.height && over.x > 640, `머리가 넘어감 (${JSON.stringify(over)})`);

// 작은 창: 화면 안에 남는다
const small = place(pt(0.9, 2), pt(0.9, -0.3), 0.2, { width: 360, height: 300 });
assert(small !== null && small.x - 110 >= 0 && small.x + 110 <= 360 && small.y - bar.height >= BAR_TOP && small.y <= 300, `작은 창 (${JSON.stringify(small)})`);
const tiny = place(pt(0.5, 0), pt(0.5, -0.3), 0.2, { width: 200, height: 300 });
assert(tiny !== null && tiny.x === 100, `막대보다 좁은 창은 가운데 (${JSON.stringify(tiny)})`);

// 낮은 머리: 아래쪽 경고 문구·쓰러짐 상자 자리까지 내려가지 않는다
const low = place(pt(0, -0.9), pt(0, -0.95));
assert(low !== null && low.y <= screen.height * 0.55 + 0.01, `아래쪽 제한 (${JSON.stringify(low)})`);

// 실제 카메라로: 앞은 front, 뒤는 아님
const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
camera.updateMatrixWorld();
assert(toNdc(new THREE.Vector3(0, 0, -10), camera).front, '카메라 앞');
assert(!toNdc(new THREE.Vector3(0, 0, 10), camera).front, '카메라 뒤 점');

// 좌우 패널: 파티 목록(왼쪽)과 조작 안내(오른쪽) 밑으로 들어가지 않는다
const panels = (x: number, limits: { left: number; right: number }, width = 1280) =>
  placeBar({ head: pt(x, 0), body: pt(x, -0.3), bodyHalf: 0.2, screen: { width, height: 720 }, bar, limits });
const underParty = panels(-0.95, { left: 250, right: 1000 });
assert(underParty !== null && underParty.x - 110 >= 250, `파티 목록 오른쪽 (${JSON.stringify(underParty)})`);
const underHint = panels(0.95, { left: 250, right: 1000 });
assert(underHint !== null && underHint.x + 110 <= 1000, `조작 안내 왼쪽 (${JSON.stringify(underHint)})`);
const middle = panels(0, { left: 250, right: 1000 });
assert(middle !== null && middle.x === 640, '가운데 보스는 그대로');
const noRoom = panels(-0.9, { left: 250, right: 420 }, 640);
assert(noRoom !== null && noRoom.x === 320, `자리가 없으면 가운데 (${JSON.stringify(noRoom)})`);

// 기습 글자: 화면에서 글자 윗변(튀어 오른 2.45m + 글자 반높이)과 아랫변을 잰다. 글자 높이 = 1.03 x size (m)
const measure = (d: number, phi: number, height: number, barBottom: number | null, bottomLimit = height) => {
  camera.position.set(0, 14 * Math.cos(phi), 14 * Math.sin(phi));
  camera.lookAt(0, 1.5, 0);
  camera.updateMatrixWorld();
  const t = ambushText(new THREE.Vector3(0, 0, -d), camera, height, barBottom, bottomLimit);
  if (!t) return null;
  const depth = -t.at.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const pxPerM = height / 2 / (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * depth);
  const y = (-toNdc(t.at, camera).y * 0.5 + 0.5) * height;
  const glyph = 1.03 * t.size * pxPerM;
  return { y, glyph, top: y - 2.45 * pxPerM - glyph / 2, bottom: y + glyph / 2, size: t.size };
};
const PHI = Math.PI / 2.8;
for (const height of [600, 720]) {
  for (const d of [5, 12, 30, 60]) {
    for (const barBottom of [null, 150, 275, height * 0.55]) {
      const m = measure(d, PHI, height, barBottom);
      assert(m !== null, `${d}m 글자가 있어야 한다`);
      const at = `H=${height} ${d}m bar=${barBottom}: ${JSON.stringify(m)}`;
      if (barBottom !== null) assert(m!.top >= barBottom, `막대에 안 가린다 ${at}`);
      assert(m!.glyph >= 47.9, `최소 글자 크기 ${at}`);
      assert(m!.bottom <= height, `화면 안 ${at}`);
      assert(m!.y >= height * 0.38 - 0.5, `38%보다 위로는 안 간다 ${at}`);
    }
  }
}
for (const phi of [0.2, Math.PI / 4, Math.PI / 2.3]) {
  const m = measure(30, phi, 720, null);
  if (m) assert(Math.abs(m.y - 720 * 0.38) < 1, `막대가 없으면 38% (phi ${phi.toFixed(2)}, y=${m.y})`);
}
const topBar = measure(12, PHI, 720, 150);
assert(topBar !== null && Math.abs(topBar.y - 720 * 0.38) < 1, `막대가 위에 있으면 38% (${topBar?.y})`);
const downedUp = measure(30, PHI, 720, 396, 480);
assert(downedUp !== null && downedUp.bottom <= 480.5, `쓰러짐 상자 위 (${JSON.stringify(downedUp)})`);
camera.position.set(0, 8, 12);
camera.lookAt(0, 1.5, 0);
camera.updateMatrixWorld();
assert(ambushText(new THREE.Vector3(0, 0, 60), camera, 720, null, 720) === null, '뒤의 보스는 띄우지 않는다');
const side = ambushText(new THREE.Vector3(30, 0, -12), camera, 720, null, 720);
assert(side !== null && Math.abs(toNdc(side.at, camera).x) <= 0.61, '옆으로 치우친 보스도 글자는 잘리지 않게');

console.log('bossBarPlace.check: OK');
