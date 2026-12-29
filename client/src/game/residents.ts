import * as THREE from 'three';
import { disposeTree } from './disposeTree';
import { scene } from '../engine/scene';
import { createCharacterModel } from './characterModel';
import { getSurface, toVec3, toThree } from './surfaceState';
import { toThreeColor } from '../utils';
import { setKnownHp, showPlayerHpChange } from '../skills/runtime';

// 행성 도시의 주민 NPC. 서버가 주인이고, 클라이언트는 받은 위치를 보간해서 그리기만 한다.

export type ResidentState = 'walk' | 'flee' | 'fight' | 'down';

export interface ResidentLook {
  bodyColor: string; flowerColor: string; visorColor: string; flowerType: string; visorType: string;
}
export interface ResidentInit {
  id: string; p: [number, number, number]; h: [number, number, number];
  s: ResidentState; hp: number; maxHp: number; look: ResidentLook;
}
export interface ResidentSnap { id: string; p: [number, number, number]; h: [number, number, number]; s: ResidentState }

interface Resident {
  group: THREE.Group;
  model: THREE.Group;
  marker: THREE.Sprite;
  pos: THREE.Vector3;      // 보간 중인 현재 위치
  target: THREE.Vector3;   // 서버가 마지막으로 알려 준 위치
  heading: THREE.Vector3;  // 접평면 진행 방향
  state: ResidentState;
  hp: number;
  hitFlash: number;
  phase: number;
}

const SCALE = 0.9;             // 플레이어의 0.9배
const FOLLOW_RATE = 14;        // 위치 보간 속도 (클수록 빨리 따라간다)
const residents = new Map<string, Resident>();
const markerTextures = new Map<string, THREE.CanvasTexture>();

const markerTexture = (text: string): THREE.CanvasTexture => {
  let tex = markerTextures.get(text);
  if (tex) return tex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '900 90px "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#000';
  ctx.fillStyle = text === '!' ? '#ff4040' : '#ffffff';
  ctx.strokeText(text, 64, 70);
  ctx.fillText(text, 64, 70);
  tex = new THREE.CanvasTexture(canvas);
  markerTextures.set(text, tex);
  return tex;
};

// 머리 위 표시: 걷기는 모두 같은 색 점(반격 여부는 맞아 봐야 안다), 도망은 땀방울, 반격은 "!"
const markerFor = (state: ResidentState): string => (state === 'flee' ? '💦' : state === 'fight' ? '!' : state === 'down' ? '' : '•');

const applyState = (r: Resident, state: ResidentState): void => {
  r.state = state;
  const text = markerFor(state);
  r.marker.visible = text !== '';
  if (text) {
    (r.marker.material as THREE.SpriteMaterial).map = markerTexture(text);
    (r.marker.material as THREE.SpriteMaterial).needsUpdate = true;
  }
  // 쓰러지면 투명해지고 옆으로 눕는다
  const down = state === 'down';
  r.model.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) { m.transparent = true; m.opacity = down ? 0.3 : 1; }
    }
  });
  r.model.rotation.z = down ? Math.PI / 2.5 : 0;
};

const toVec = (a: [number, number, number]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);

const createResident = (init: ResidentInit): Resident => {
  const look = init.look;
  const model = createCharacterModel(toThreeColor(look.bodyColor), toThreeColor(look.flowerColor), look.flowerType, look.visorType) as THREE.Group;
  const visorNum = toThreeColor(look.visorColor);
  if ((model as any).setVisorStyle) (model as any).setVisorStyle(visorNum, look.visorType);
  else if ((model as any).setVisorColor) (model as any).setVisorColor(visorNum);

  const group = new THREE.Group();
  group.userData = { residentId: init.id };
  model.scale.setScalar(SCALE);
  group.add(model);

  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  marker.position.y = 2.7;
  marker.scale.set(0.9, 0.9, 1);
  marker.renderOrder = 998;
  marker.raycast = () => {}; // 총알 레이캐스트에서 제외 (카메라 없는 raycaster에서 Sprite가 예외를 던진다)
  group.add(marker);
  scene.add(group);

  const r: Resident = {
    group, model, marker,
    pos: toVec(init.p), target: toVec(init.p), heading: toVec(init.h),
    state: init.s, hp: init.hp, hitFlash: 0, phase: Math.random() * 10,
  };
  applyState(r, init.s);
  setKnownHp(init.id, init.hp);
  return r;
};

export function clearResidents(): void {
  for (const r of residents.values()) {
    scene.remove(r.group);
    (r.marker.material as THREE.SpriteMaterial).dispose(); // 표시 텍스처는 공유라 남긴다
    r.group.remove(r.marker);
    disposeTree(r.model);
  }
  residents.clear();
}

/** RESIDENTS_INIT: 입장할 때 모든 주민을 한꺼번에 받는다 */
export function initResidents(list: ResidentInit[]): void {
  clearResidents();
  for (const init of list) residents.set(init.id, createResident(init));
}

/** RESIDENTS_UPDATE: 100ms마다 위치·방향·상태 스냅샷 */
export function applyResidentsUpdate(msg: { t: number; r: ResidentSnap[] }): void {
  for (const s of msg.r) {
    const r = residents.get(s.id);
    if (!r) continue;
    r.target.set(s.p[0], s.p[1], s.p[2]);
    r.heading.set(s.h[0], s.h[1], s.h[2]);
    if (s.s !== r.state) applyState(r, s.s);
  }
}

export function onResidentDamaged(msg: { id: string; hp: number; attackerId?: string }): void {
  const r = residents.get(msg.id);
  if (!r) return;
  r.hp = msg.hp;
  r.hitFlash = 0.2;
  showPlayerHpChange(msg.id, msg.hp, msg.attackerId ?? '', r.group);
}

export function onResidentDown(msg: { id: string }): void {
  const r = residents.get(msg.id);
  if (r) applyState(r, 'down');
}

export function onResidentRespawn(msg: { id: string; p: [number, number, number]; hp: number }): void {
  const r = residents.get(msg.id);
  if (!r) return;
  r.pos.set(msg.p[0], msg.p[1], msg.p[2]);
  r.target.copy(r.pos);
  r.hp = msg.hp;
  setKnownHp(msg.id, msg.hp);
  applyState(r, 'walk');
}

/** 매 프레임: 위치 보간, 땅에 붙이기, 자세, 걷기·달리기 흔들림 */
export function updateResidents(dt: number): void {
  if (residents.size === 0) return;
  const surface = getSurface();
  const k = 1 - Math.exp(-FOLLOW_RATE * dt);
  const time = performance.now() / 1000;
  for (const r of residents.values()) {
    r.pos.lerp(r.target, k);
    toThree(surface.snapToGround(toVec3(r.pos), 0), r.group.position);

    // 자세: 몸의 y축을 up에, 앞(+z)을 진행 방향(접평면에 투영)에
    const up = toThree(surface.up(toVec3(r.group.position)));
    const h = toThree(surface.project(toVec3(r.group.position), toVec3(r.heading)));
    if (h.lengthSq() > 1e-6) {
      h.normalize();
      r.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, h), up, h));
    }

    // 상태별 움직임: 걷기는 느린 통통, 도망·반격은 빠른 통통
    const speed = r.state === 'walk' ? 7 : r.state === 'down' ? 0 : 16;
    const bob = r.state === 'down' ? 0 : Math.abs(Math.sin(time * speed + r.phase)) * (r.state === 'walk' ? 0.08 : 0.18);
    r.model.position.y = bob;
    // 맞으면 짧게 부풀었다 돌아온다
    if (r.hitFlash > 0) r.hitFlash -= dt;
    r.model.scale.setScalar(SCALE * (1 + Math.max(0, r.hitFlash) * 0.8));
  }
}

/** 총알 레이캐스트 대상 (쓰러진 주민 제외). userData.residentId */
export function residentMeshes(): THREE.Object3D[] {
  const list: THREE.Object3D[] = [];
  for (const r of residents.values()) if (r.state !== 'down') list.push(r.group);
  return list;
}

/** 스킬 대상·미니맵용 위치 (쓰러진 주민 제외) */
export function residentPositions(): { id: string; pos: THREE.Vector3 }[] {
  const list: { id: string; pos: THREE.Vector3 }[] = [];
  for (const [id, r] of residents) if (r.state !== 'down') list.push({ id, pos: r.group.position });
  return list;
}
