import * as THREE from 'three';
import { scene } from '../engine/scene';
import { camera } from '../engine/camera';
import { buildingHandles } from './buildings';
import type { BuildingHandle } from './buildings';
import { setBuildingSolid, expandBuilding, releaseBuildingParts } from './buildings';
import { getSurface, toVec3, toThree } from './surfaceState';
import { dangerZone, buildingLocal, groundRect, insideDangerZone } from '../surface';
import { soundManager } from '../audio/soundManager';
import { playerMesh, requestCameraShake } from './player';

// 건물 부수기 연출: 맞음(조각·먼지·내구도 막대·어두워짐·금) 이 파일에 모은다.
// Sprite를 쓰면 총알 레이캐스트가 던지므로, 막대는 메시로 만들고 모든 장식은 raycast를 끈다.

const BAR_SHOW_MS = 3000;
const BAR_W = 6;
const BAR_H = 0.6;
const DEBRIS_MIN = 5;
const DEBRIS_MAX = 8;
const DEBRIS_LIFE = 1.0;
const DUST_COUNT = 4;
const TIER_COLOR = [1.0, 0.82, 0.62];     // 내구도 구간별 색 곱 (멀쩡 / 2/3 이하 / 1/3 이하)
const TIER_CRACKS = [0, 2, 5];
const DEBRIS_PER_BUILDING = 30;           // 붕괴 한 번에 만드는 조각 상한
const WARN_MS = 2000;                      // 서버 BUILDING.warnMs와 같은 값(늦게 들어온 사람의 흔들림 세기 계산용)
const SHAKE_MAX = 0.3;                     // 경고 끝 무렵 흔들림 진폭
const FALL_STAGGER = 0.15;                 // 위 덩어리부터 이 간격으로 떨어진다
const FALL_DUR = 0.5;
const COLLAPSE_TOTAL = 1.5;                // 붕괴 연출 길이(초)
const RISE_MS = 500;                       // 재건: 아래에서 솟아오르는 시간            // 덩어리당 금 개수

interface Bar { group: THREE.Group; fill: THREE.Mesh; hideAt: number }
type Phase = 'standing' | 'warning' | 'falling' | 'rubble' | 'rising';
interface FxState {
  tier: number; cracks: THREE.LineSegments[]; bar: Bar | null;
  phase: Phase; collapseAt: number; riseStart: number;
  rubble: THREE.Group | null; zone: THREE.Group | null;
  fall: { mesh: THREE.Mesh; tx: number; tz: number; sx: number; sz: number }[];
  landed: Set<number>; debrisLeft: number; othersGone: boolean; lastRumble: number; lastDust: number;
}
interface Particle { mesh: THREE.Mesh; vel: THREE.Vector3; life: number; maxLife: number; up: THREE.Vector3; gravity: number; fade: boolean }

const states = new Map<string, FxState>();
const particles: Particle[] = [];

const debrisGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
const dustGeo = new THREE.SphereGeometry(0.3, 8, 6);
const noRaycast = (o: THREE.Object3D): void => { o.raycast = () => {}; };

// 건물 id로 항상 같은 값을 만드는 작은 난수 (모든 화면에서 같은 모양의 금)
export const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
export const seededRandom = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const stateOf = (id: string): FxState => {
  let st = states.get(id);
  if (!st) {
    st = { tier: 0, cracks: [], bar: null, phase: 'standing', collapseAt: 0, riseStart: 0, rubble: null, zone: null,
      fall: [], landed: new Set(), debrisLeft: DEBRIS_PER_BUILDING, othersGone: false, lastRumble: 0, lastDust: 0 };
    states.set(id, st);
  }
  return st;
};

export const buildingTop = (h: BuildingHandle): number => {
  let top = 0;
  for (const c of h.def.chunks) top = Math.max(top, c.offset[1] + c.size[1]);
  return top;
};

// ─── 내구도 막대 ─────────────────────────────────────────────
const makeBar = (h: BuildingHandle): Bar => {
  const group = new THREE.Group();
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(BAR_W + 0.3, BAR_H + 0.3), new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false, transparent: true }));
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(BAR_W, BAR_H), new THREE.MeshBasicMaterial({ color: 0x66dd66, depthTest: false, transparent: true }));
  bg.renderOrder = 997;
  fill.renderOrder = 998;
  fill.position.z = 0.01;
  noRaycast(bg);
  noRaycast(fill);
  group.add(bg, fill);
  group.position.copy(h.frame.origin).addScaledVector(h.frame.up, buildingTop(h) + 3);
  scene.add(group);
  return { group, fill, hideAt: 0 };
};

const updateBar = (h: BuildingHandle, st: FxState, hp: number, maxHp: number): void => {
  if (!st.bar) st.bar = makeBar(h);
  const ratio = THREE.MathUtils.clamp(hp / Math.max(1, maxHp), 0, 1);
  st.bar.fill.scale.x = Math.max(0.001, ratio);
  st.bar.fill.position.x = -(BAR_W / 2) * (1 - ratio); // 왼쪽 기준으로 줄어든다
  (st.bar.fill.material as THREE.MeshBasicMaterial).color.setHex(ratio > 0.66 ? 0x66dd66 : ratio > 0.33 ? 0xffcc33 : 0xff5544);
  st.bar.group.visible = true;
  st.bar.hideAt = performance.now() + BAR_SHOW_MS;
};

// ─── 어두워짐 + 금 ──────────────────────────────────────────
const clearCracks = (st: FxState): void => {
  for (const c of st.cracks) { c.parent?.remove(c); c.geometry.dispose(); (c.material as THREE.Material).dispose(); }
  st.cracks = [];
};

const addCracks = (h: BuildingHandle, st: FxState, tier: number): void => {
  const rand = seededRandom(hashString(h.id) + tier);
  const mat = new THREE.LineBasicMaterial({ color: 0x2b2b2b });
  for (const [ci, c] of h.def.chunks.entries()) {
    const size = { width: c.size[0], height: c.size[1], depth: c.size[2] };
    const pos: number[] = [];
    for (let i = 0; i < TIER_CRACKS[tier]; i++) {
      // 옆면(±x, ±z) 하나를 고르고 그 면 위에서 지그재그로 내려가는 선
      const face = Math.floor(rand() * 4);
      const alongX = face < 2;
      const sign = face % 2 === 0 ? 1 : -1;
      const half = (alongX ? size.width : size.depth) / 2 + 0.03;
      const span = (alongX ? size.depth : size.width) / 2;
      let u = (rand() * 2 - 1) * span * 0.8;
      let y = (rand() * 0.5 + 0.2) * size.height / 2;
      for (let k = 0; k < 4; k++) {
        const nu = THREE.MathUtils.clamp(u + (rand() - 0.5) * 1.6, -span, span);
        const ny = y - (0.5 + rand() * 0.9);
        const a = alongX ? [sign * half, y, u] : [u, y, sign * half];
        const b = alongX ? [sign * half, ny, nu] : [nu, ny, sign * half];
        pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        u = nu; y = ny;
      }
    }
    if (pos.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(geo, mat.clone());
    noRaycast(lines);
    lines.userData.chunk = ci;
    lines.position.set(c.offset[0], c.offset[1] + c.size[1] / 2, c.offset[2]); // 덩어리 중심 (건물 로컬)
    h.group.add(lines);
    st.cracks.push(lines);
  }
  mat.dispose();
};

// 합친 메시의 재질 색(흰색 기준)에 곱한다. 무너지는 중이라 낱개 메시가 있으면 그것도 같이 어둡게.
const tintBuilding = (h: BuildingHandle, k: number): void => {
  (h.merged.material as THREE.MeshStandardMaterial).color.setScalar(k);
  for (const m of [...h.chunkMeshes, ...h.otherMeshes]) {
    const base = m.userData.baseColor as THREE.Color;
    (m.material as THREE.MeshStandardMaterial).color.copy(base).multiplyScalar(k);
  }
};

/** 내구도 비율에 맞춰 덩어리 색과 금을 정한다. 이미 같은 구간이면 아무것도 안 한다. */
export function applyDamageLook(h: BuildingHandle, hp: number, maxHp: number): void {
  const st = stateOf(h.id);
  const ratio = hp / Math.max(1, maxHp);
  const tier = ratio <= 1 / 3 ? 2 : ratio <= 2 / 3 ? 1 : 0;
  if (tier === st.tier) return;
  st.tier = tier;
  tintBuilding(h, TIER_COLOR[tier]);
  clearCracks(st);
  if (tier > 0) addCracks(h, st, tier);
}

/** 어두워짐·금·막대를 처음 상태로 돌린다 (재건, 맵 나감). */
export function resetDamageLook(h: BuildingHandle): void {
  const st = states.get(h.id);
  if (!st) return;
  st.tier = 0;
  tintBuilding(h, 1);
  clearCracks(st);
  if (st.bar) st.bar.group.visible = false;
}

// ─── 조각·먼지 ──────────────────────────────────────────────
export function spawnDebris(h: BuildingHandle, at: THREE.Vector3, count: number, color: THREE.Color): void {
  const up = h.frame.up;
  const right = h.frame.right;
  const fwd = h.frame.forward;
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(debrisGeo, new THREE.MeshStandardMaterial({ color }));
    mesh.position.copy(at);
    noRaycast(mesh);
    scene.add(mesh);
    const vel = right.clone().multiplyScalar((Math.random() - 0.5) * 8)
      .addScaledVector(fwd, (Math.random() - 0.5) * 8)
      .addScaledVector(up, 3 + Math.random() * 5);
    particles.push({ mesh, vel, life: DEBRIS_LIFE, maxLife: DEBRIS_LIFE, up, gravity: 20, fade: false });
  }
}

export function spawnDust(h: BuildingHandle, at: THREE.Vector3, count: number): void {
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(dustGeo, new THREE.MeshBasicMaterial({ color: 0xd8d0c0, transparent: true, opacity: 0.6, depthWrite: false }));
    mesh.position.copy(at);
    noRaycast(mesh);
    scene.add(mesh);
    const vel = h.frame.right.clone().multiplyScalar((Math.random() - 0.5) * 4)
      .addScaledVector(h.frame.forward, (Math.random() - 0.5) * 4)
      .addScaledVector(h.frame.up, 1 + Math.random() * 2);
    particles.push({ mesh, vel, life: 0.8, maxLife: 0.8, up: h.frame.up, gravity: 0, fade: true });
  }
}

/** 총알·스킬이 건물에 맞았을 때: 조각과 먼지, 내구도 막대, 어두워짐·금. */
export function showBuildingHit(id: string, hitPoint: THREE.Vector3 | null, hp: number, maxHp: number): void {
  const h = buildingHandles().get(id);
  if (!h) return;
  const st = stateOf(id);
  const at = hitPoint ?? h.frame.origin.clone().addScaledVector(h.frame.up, buildingTop(h) * 0.5);
  const base = h.baseColor;
  spawnDebris(h, at, DEBRIS_MIN + Math.floor(Math.random() * (DEBRIS_MAX - DEBRIS_MIN + 1)), base);
  spawnDust(h, at, DUST_COUNT);
  updateBar(h, st, hp, maxHp);
  applyDamageLook(h, hp, maxHp);
}


// ─── 서버 시각 ─────────────────────────────────────────────────
// 모든 화면이 같은 순간에 같은 움직임을 보도록, 연출은 서버 시각(collapseAt) 기준으로 계산한다.
let clockOffset = 0;
const fxNow = (): number => Date.now() + clockOffset;
const syncClock = (serverNow: number): void => { if (Number.isFinite(serverNow)) clockOffset = serverNow - Date.now(); };

const setRoot = (h: BuildingHandle, offset?: THREE.Vector3): void => {
  h.group.position.copy(h.frame.origin);
  if (offset) h.group.position.add(offset);
};
const worldAt = (h: BuildingHandle, x: number, z: number, y = 0): THREE.Vector3 =>
  h.frame.origin.clone().addScaledVector(h.frame.right, x).addScaledVector(h.frame.forward, -z).addScaledVector(h.frame.up, y);
const disposeGroup = (g: THREE.Object3D): void => {
  g.parent?.remove(g);
  g.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
};
const distanceToPlayer = (h: BuildingHandle): number => h.frame.origin.distanceTo(playerMesh.position);

// ─── 위험 구역 (땅 위 빨간 표시) ───────────────────────────────
const gridMesh = (h: BuildingHandle, minX: number, maxX: number, minZ: number, maxZ: number, cell: number, mat: THREE.Material): THREE.Mesh => {
  const surface = getSurface();
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell));
  const nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const pos: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let ix = 0; ix <= nx; ix++) {
      const x = minX + ((maxX - minX) * ix) / nx;
      const z = minZ + ((maxZ - minZ) * iz) / nz;
      const g = surface.snapToGround(toVec3(worldAt(h, x, z)), 0.12); // 땅 위 0.1 정도
      pos.push(g.x, g.y, g.z);
    }
  }
  const idx: number[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * (nx + 1) + ix;
      const b = a + 1;
      const c = a + (nx + 1);
      idx.push(a, c, b, b, c, c + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, mat);
  noRaycast(mesh);
  mesh.frustumCulled = false;
  return mesh;
};

const buildZone = (h: BuildingHandle): THREE.Group => {
  const z = dangerZone(h.def);
  const common = { transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 } as const;
  const fillMat = new THREE.MeshBasicMaterial({ color: 0xff2200, opacity: 0.25, ...common });
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xff0000, opacity: 0.85, ...common });
  const group = new THREE.Group();
  const bw = 0.9; // 테두리 띠 두께
  group.add(gridMesh(h, z.minX, z.maxX, z.minZ, z.maxZ, 2.5, fillMat));
  group.add(gridMesh(h, z.minX, z.maxX, z.minZ, z.minZ + bw, 1.5, edgeMat));
  group.add(gridMesh(h, z.minX, z.maxX, z.maxZ - bw, z.maxZ, 1.5, edgeMat));
  group.add(gridMesh(h, z.minX, z.minX + bw, z.minZ, z.maxZ, 1.5, edgeMat));
  group.add(gridMesh(h, z.maxX - bw, z.maxX, z.minZ, z.maxZ, 1.5, edgeMat));
  group.userData.fillMat = fillMat;
  group.userData.edgeMat = edgeMat;
  group.userData.phase = (hashString(h.id) % 1000) / 1000 * Math.PI * 2;
  scene.add(group);
  return group;
};

// ─── 잔해 더미 (높이 1 이하, 충돌 없음) ─────────────────────────
const buildRubble = (h: BuildingHandle): THREE.Group => {
  const rand = seededRandom(hashString(h.id) + 99);
  const rect = footprint(h);
  const base = h.baseColor;
  const group = new THREE.Group();
  for (let i = 0; i < 9; i++) {
    const w = 0.8 + rand() * 1.6;
    const ht = 0.3 + rand() * 0.6;
    const d = 0.8 + rand() * 1.6;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, ht, d), new THREE.MeshStandardMaterial({ color: base.clone().multiplyScalar(0.55 + rand() * 0.25), roughness: 0.95 }));
    m.position.set(rect.minX + rand() * (rect.maxX - rect.minX), ht / 2 - 0.1, rect.minZ + rand() * (rect.maxZ - rect.minZ));
    m.rotation.set((rand() - 0.5) * 0.5, rand() * Math.PI, (rand() - 0.5) * 0.5);
    m.castShadow = true;
    m.receiveShadow = true;
    noRaycast(m);
    group.add(m);
  }
  h.group.add(group);
  return group;
};

const footprint = (h: BuildingHandle): { minX: number; maxX: number; minZ: number; maxZ: number } => {
  const lowest = Math.min(...h.def.chunks.map(c => c.offset[1]));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const c of h.def.chunks) {
    if (c.offset[1] !== lowest) continue;
    minX = Math.min(minX, c.offset[0] - c.size[0] / 2); maxX = Math.max(maxX, c.offset[0] + c.size[0] / 2);
    minZ = Math.min(minZ, c.offset[2] - c.size[2] / 2); maxZ = Math.max(maxZ, c.offset[2] + c.size[2] / 2);
  }
  return { minX, maxX, minZ, maxZ };
};

// ─── 붕괴 경고 문구 ────────────────────────────────────────────
// 경고 중인 건물이 가까이 있으면 화면 아래쪽 가운데(스킬 칸 바로 위)에 글자를 하나만 띄운다.
// 위쪽·양옆은 조작 안내, 파티 목록, 라운드 배지, 보스 경고 배너가 쓰므로 피했고, 폭은 좁게 줄바꿈한다. 구역 안이면 빨갛게 더 강하게.
// 깔림은 높이와 상관없이 건물 바닥 범위로 정해지므로, 공중에 있어도 안전하지 않다는 것을 알려 준다.
const WARN_TEXT_RANGE = 80;     // 이 거리 안의 건물 경고만 알린다
const WARN_PLAYER_SHRINK = 1;   // 서버 BUILDING.playerShrink와 같은 값 (깔림 판정과 같은 구역)
let warnEl: HTMLDivElement | null = null;
let warnMode: 'none' | 'near' | 'inside' = 'none';
let warnCompact = false;   // 쓰러짐 안내가 같이 떠 있을 때는 한 줄로 줄인다
const WARN_BOTTOM = 142;   // 기본 위치: 스킬 칸 바로 위

const ensureWarnEl = (): HTMLDivElement => {
  if (warnEl) return warnEl;
  warnEl = document.createElement('div');
  warnEl.style.cssText = `
    position:fixed; bottom:${WARN_BOTTOM}px; left:50%; transform:translateX(-50%); z-index:9001; pointer-events:none;
    width:max-content; max-width:min(340px, calc(100vw - 660px)); box-sizing:border-box;
    text-align:center; font-family:sans-serif; font-weight:900; display:none;
    padding:8px 14px; border-radius:14px; text-shadow:0 2px 6px rgba(0,0,0,0.8);
  `;
  document.body.appendChild(warnEl);
  return warnEl;
};

const updateWarningText = (handles: Map<string, BuildingHandle>): void => {
  let mode: 'none' | 'near' | 'inside' = 'none';
  const me = playerMesh.position;
  const surface = getSurface();
  for (const [id, st] of states) {
    if (st.phase !== 'warning') continue;
    const h = handles.get(id);
    if (!h) continue;
    if (insideDangerZone(h.def, surface, toVec3(me), WARN_PLAYER_SHRINK)) { mode = 'inside'; break; }
    if (h.frame.origin.distanceTo(me) <= WARN_TEXT_RANGE) mode = 'near';
  }
  // 쓰러짐 안내(roundHUD)가 보이면 그 위로 올라가고, 내용도 한 줄로 줄인다
  const downed = document.getElementById('round-downed');
  const downedRect = downed && downed.style.display !== 'none' ? downed.getBoundingClientRect() : null;
  const compact = downedRect !== null && downedRect.height > 0;
  if (mode === 'none') {
    warnMode = 'none';
    if (warnEl) warnEl.style.display = 'none';
    return;
  }
  const el = ensureWarnEl();
  el.style.bottom = `${compact ? Math.max(WARN_BOTTOM, window.innerHeight - downedRect!.top + 8) : WARN_BOTTOM}px`;
  if (mode === warnMode && compact === warnCompact) return;
  warnMode = mode;
  warnCompact = compact;
  el.style.display = 'block';
  if (mode === 'inside') {
    el.style.background = 'rgba(120,0,0,0.75)';
    el.style.color = '#ff5a4a';
    el.innerHTML = compact
      ? '<div style="font-size:18px">빨간 구역 밖으로! 공중에서도 깔려요!</div>'
      : '<div style="font-size:22px">건물이 무너져요! 빨간 구역 밖으로 피하세요!</div><div style="font-size:17px;margin-top:4px;color:#fff">공중에 떠 있어도 깔려요!</div>';
  } else {
    el.style.background = 'rgba(20,20,30,0.6)';
    el.style.color = '#ffd93d';
    el.innerHTML = `<div style="font-size:${compact ? 18 : 20}px">건물이 무너져요! 건물 범위 밖으로 피하세요!</div>`;
  }
};

// ─── 단계 전환 ─────────────────────────────────────────────────
const removeZone = (st: FxState): void => { if (st.zone) { disposeGroup(st.zone); st.zone = null; } };
const removeRubble = (st: FxState): void => { if (st.rubble) { disposeGroup(st.rubble); st.rubble = null; } };

const startWarning = (h: BuildingHandle, st: FxState, collapseAt: number): void => {
  setRoot(h); // 솟아오르던 중이었다면 위치를 땅 위 원래 자리로
  st.phase = 'warning';
  st.collapseAt = collapseAt;
  st.lastRumble = 0;
  st.lastDust = 0;
  if (!st.zone) st.zone = buildZone(h);
};

const startCollapse = (h: BuildingHandle, st: FxState): void => {
  expandBuilding(h); // 이제부터 덩어리 낱개 메시가 움직인다
  for (const c of st.cracks) { // 금은 자기 덩어리와 함께 떨어진다
    c.position.set(0, 0, 0);
    h.chunkMeshes[c.userData.chunk as number]?.add(c);
  }
  st.phase = 'falling';
  removeZone(st);
  setBuildingSolid(h.id, false);
  setRoot(h);
  // 위 덩어리부터 떨어지는 순서와 기울기·밀림은 건물 id로 정해 둔다 (모든 화면이 같은 움직임)
  const order = [...h.chunkMeshes].sort((a, b) => (b.userData.rest.pos.y - a.userData.rest.pos.y));
  const rand = seededRandom(hashString(h.id) + 7);
  st.fall = order.map((mesh) => ({ mesh, tx: (rand() - 0.5) * 0.8, tz: (rand() - 0.5) * 0.8, sx: (rand() - 0.5) * 2, sz: (rand() - 0.5) * 2 }));
  st.landed.clear();
  st.debrisLeft = DEBRIS_PER_BUILDING;
  st.othersGone = false;
  soundManager.playCrash();
  requestCameraShake(0.3 * Math.max(0, 1 - distanceToPlayer(h) / 100));
};

const finishRubble = (h: BuildingHandle, st: FxState): void => {
  releaseBuildingParts(h);
  h.merged.visible = false;
  clearCracks(st);
  setBuildingSolid(h.id, false);
  setRoot(h);
  removeZone(st);
  removeRubble(st);
  st.rubble = buildRubble(h);
  st.phase = 'rubble';
  if (st.bar) st.bar.group.visible = false;
};

const startRebuild = (h: BuildingHandle, st: FxState): void => {
  removeRubble(st);
  removeZone(st);
  releaseBuildingParts(h);
  h.merged.visible = true;
  resetDamageLook(h);
  setBuildingSolid(h.id, true);
  st.phase = 'rising';
  st.riseStart = fxNow();
  st.othersGone = false;
};

const updateWarning = (h: BuildingHandle, st: FxState, now: number): void => {
  const remaining = st.collapseAt - now;
  if (remaining <= 0) { startCollapse(h, st); updateFalling(h, st, 0); return; }
  const ratio = THREE.MathUtils.clamp(1 - remaining / WARN_MS, 0, 1);
  const amp = SHAKE_MAX * ratio;
  const ph = hashString(h.id) % 1000;
  const dx = amp * (Math.sin(now * 0.061 + ph) + 0.5 * Math.sin(now * 0.137 + ph * 2));
  const dz = amp * (Math.sin(now * 0.053 + ph * 3) + 0.5 * Math.sin(now * 0.149 + ph));
  setRoot(h, h.frame.right.clone().multiplyScalar(dx).addScaledVector(h.frame.forward, dz));
  if (now - st.lastDust > 150) {
    st.lastDust = now;
    const r = footprint(h);
    spawnDust(h, worldAt(h, r.minX + Math.random() * (r.maxX - r.minX), r.minZ + Math.random() * (r.maxZ - r.minZ), 0.3), 2);
  }
  if (now - st.lastRumble > 700) { st.lastRumble = now; soundManager.playRumble(); }
  if (st.zone) {
    const p = st.zone.userData.phase as number;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.02 + p); // 깜빡임
    (st.zone.userData.fillMat as THREE.MeshBasicMaterial).opacity = 0.18 + 0.2 * pulse;
    (st.zone.userData.edgeMat as THREE.MeshBasicMaterial).opacity = 0.55 + 0.4 * pulse;
  }
};

const updateFalling = (h: BuildingHandle, st: FxState, tt: number): void => {
  if (tt >= COLLAPSE_TOTAL) { finishRubble(h, st); return; }
  const base = h.baseColor;
  const e = new THREE.Euler();
  st.fall.forEach((f, i) => {
    const m = f.mesh;
    const rest = m.userData.rest as { pos: THREE.Vector3; quat: THREE.Quaternion };
    const size = (m.geometry as THREE.BoxGeometry).parameters;
    const u = THREE.MathUtils.clamp((tt - i * FALL_STAGGER) / FALL_DUR, 0, 1);
    const eased = u * u;
    const drop = rest.pos.y - size.height / 2; // 덩어리 바닥이 땅(건물 로컬 y=0)에 닿는 만큼
    m.position.set(rest.pos.x + f.sx * eased, rest.pos.y - drop * eased, rest.pos.z + f.sz * eased);
    e.set(f.tx * u, 0, f.tz * u);
    m.quaternion.copy(rest.quat).multiply(new THREE.Quaternion().setFromEuler(e));
    if (u >= 1 && !st.landed.has(i)) {
      st.landed.add(i);
      const n = Math.min(st.debrisLeft, 6);
      st.debrisLeft -= n;
      const at = worldAt(h, rest.pos.x + f.sx, rest.pos.z + f.sz, 0.3);
      if (n > 0) spawnDebris(h, at, n, base);
      spawnDust(h, at, 3);
      requestCameraShake(0.35 * Math.max(0, 1 - distanceToPlayer(h) / 100));
    }
  });
  if (!st.othersGone && tt >= 0.25) {
    st.othersGone = true;
    for (const m of h.otherMeshes) m.visible = false; // 옥상 캡·기초·계단은 부서지며 사라진다
    const n = Math.min(st.debrisLeft, 6);
    st.debrisLeft -= n;
    if (n > 0) spawnDebris(h, worldAt(h, 0, 0, 1), n, base);
  }
};

const updateRising = (h: BuildingHandle, st: FxState, now: number): void => {
  const k = THREE.MathUtils.clamp((now - st.riseStart) / RISE_MS, 0, 1);
  const eased = 1 - (1 - k) * (1 - k);
  setRoot(h, h.frame.up.clone().multiplyScalar(-buildingTop(h) * (1 - eased)));
  if (k >= 1) { st.phase = 'standing'; setRoot(h); }
};

// ─── 서버 이벤트 ───────────────────────────────────────────────
export interface BuildingRuntimeMsg { id: string; hp: number; maxHp: number; state: 'standing' | 'collapsing' | 'rubble'; collapseAt?: number; rebuildAt?: number }

/** BUILDINGS_INIT: 입장할 때 모든 건물 상태. 잔해는 바로 잔해, 무너지는 중이면 남은 시간만큼 경고. */
export function initBuildings(msg: { serverNow: number; buildings: BuildingRuntimeMsg[] }): void {
  syncClock(msg.serverNow);
  const handles = buildingHandles();
  for (const b of msg.buildings) {
    const h = handles.get(b.id);
    if (!h) continue;
    const st = stateOf(b.id);
    applyDamageLook(h, b.hp, b.maxHp);
    if (b.state === 'rubble') finishRubble(h, st);
    else if (b.state === 'collapsing' && b.collapseAt !== undefined) startWarning(h, st, b.collapseAt);
  }
}

export function onBuildingDamaged(msg: { id: string; hp: number; maxHp: number }): void {
  showBuildingHit(msg.id, null, msg.hp, msg.maxHp);
}

export function onBuildingCollapse(msg: { id: string; collapseAt: number; serverNow: number }): void {
  const h = buildingHandles().get(msg.id);
  if (!h) return;
  syncClock(msg.serverNow);
  const st = stateOf(msg.id);
  applyDamageLook(h, 0, 1);
  // 재건 직후(솟아오르는 중)에 바로 무너져도 경고를 띄운다. 솟아오르던 위치는 startWarning의 setRoot가 원래대로 돌린다.
  if (st.phase === 'standing' || st.phase === 'rising') startWarning(h, st, msg.collapseAt);
}

export function onBuildingImpact(msg: { id: string }): void {
  const h = buildingHandles().get(msg.id);
  if (!h) return;
  const st = stateOf(msg.id);
  // 연출은 collapseAt에 이미 시작됐다. COLLAPSE를 못 받았으면 즉시 잔해로, 경고가 남아 있으면 지금 무너뜨린다.
  if (st.phase === 'standing' || st.phase === 'rising') finishRubble(h, st);
  else if (st.phase === 'warning') { st.collapseAt = fxNow(); }
}

export function onBuildingRebuilt(msg: { id: string; hp: number }): void {
  const h = buildingHandles().get(msg.id);
  if (!h) return;
  const st = stateOf(msg.id);
  if (st.phase === 'standing') return;
  startRebuild(h, st);
}

/** 서 있는 건물(경고·붕괴·잔해 중이 아닌 것)을 가리키는지 */
const isStanding = (id: string): boolean => (states.get(id)?.phase ?? 'standing') === 'standing';

/**
 * 점 pos에서 건물 바닥 사각형까지의 최단 거리가 radius 이내인 서 있는 건물 id 목록.
 * burst·zone 같은 범위 피해 스킬이 건물에 닿는지 볼 때 쓴다 (건물 로컬 좌표로 바꿔 사각형까지 거리).
 */
export function standingBuildingsWithin(pos: THREE.Vector3, radius: number): string[] {
  const surface = getSurface();
  const ids: string[] = [];
  for (const [id, h] of buildingHandles()) {
    if (!isStanding(id)) continue;
    const r = groundRect(h.def);
    const l = buildingLocal(h.def, surface, toVec3(pos));
    const dx = Math.max(r.minX - l.x, 0, l.x - r.maxX);
    const dz = Math.max(r.minZ - l.z, 0, l.z - r.maxZ);
    if (Math.hypot(dx, dz) <= radius) ids.push(id);
  }
  return ids;
}

/** 미니맵: 경고 중인 건물의 위험 구역 (땅 위 네 모서리) */
export function dangerZonesForMinimap(): { center: THREE.Vector3; corners: THREE.Vector3[] }[] {
  const list: { center: THREE.Vector3; corners: THREE.Vector3[] }[] = [];
  const surface = getSurface();
  const handles = buildingHandles();
  for (const [id, st] of states) {
    if (st.phase !== 'warning') continue;
    const h = handles.get(id);
    if (!h) continue;
    const z = dangerZone(h.def);
    const corners = [[z.minX, z.minZ], [z.maxX, z.minZ], [z.maxX, z.maxZ], [z.minX, z.maxZ]]
      .map(([x, zz]) => toThree(surface.snapToGround(toVec3(worldAt(h, x, zz)), 0)));
    list.push({ center: h.frame.origin.clone(), corners });
  }
  return list;
}

export function updateBuildingFx(dt: number): void {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
      particles.splice(i, 1);
      continue;
    }
    p.vel.addScaledVector(p.up, -p.gravity * dt);
    p.mesh.position.addScaledVector(p.vel, dt);
    if (p.fade) (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.6 * (p.life / p.maxLife);
  }
  const perf = performance.now();
  const now = fxNow();
  const handles = buildingHandles();
  for (const [id, st] of states) {
    const bar = st.bar;
    if (bar && bar.group.visible) {
      if (perf > bar.hideAt) bar.group.visible = false;
      else bar.group.quaternion.copy(camera.quaternion); // 항상 카메라를 보게
    }
    const h = handles.get(id);
    if (!h) continue;
    if (st.phase === 'warning') updateWarning(h, st, now);
    else if (st.phase === 'falling') updateFalling(h, st, (now - st.collapseAt) / 1000);
    else if (st.phase === 'rising') updateRising(h, st, now);
  }
  updateWarningText(handles);
}

export function clearBuildingFx(): void {
  for (const p of particles) { scene.remove(p.mesh); (p.mesh.material as THREE.Material).dispose(); }
  particles.length = 0;
  for (const st of states.values()) {
    clearCracks(st);
    removeZone(st);
    removeRubble(st);
    if (st.bar) disposeGroup(st.bar.group);
  }
  states.clear();
  warnMode = 'none';
  warnCompact = false;
  if (warnEl) { warnEl.remove(); warnEl = null; }
}
