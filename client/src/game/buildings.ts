import * as THREE from 'three';
import type { Surface, PlanetLayout, Building, Prop } from '../surface';
import { latLonToDir, groundRect, propColliders } from '../surface';
import { toVec3, toThree } from './surfaceState';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OBB } from './collision';

// 행성 도시: 건물(덩어리·계단), 길, 소품 메시와 충돌용 OBB 목록을 만든다.

const CAP_LIFT = 0.04;     // 옥상 캡 윗면을 덩어리 윗면보다 올리는 높이 (z-fighting 방지). 충돌 상자는 덩어리 기준이라 그대로
const STEP_HEIGHT = 0.4;   // 계단 한 단 높이
const RAMP_STEP = 0.25;    // 경사로는 더 잘게 쪼갠다
const ROAD_LIFT = 0.15;    // 길 띠를 땅 위로 띄우는 높이 (땅 삼각형 보간 오차 대비)

const STYLE_COLORS: Record<string, number> = {
  tower: 0xffc4d6, house: 0xfff1a8, shop: 0xb8e6c1, hall: 0xc5b8f0,
  // 판타지 행성 맵용
  castle: 0xd8c3a0, stone: 0xaeb3ba, wood: 0xd9a066, ruin: 0xa8b89a, windmill: 0xf5e6c8,
};
// 지붕색을 따로 정하는 스타일 (없으면 건물색을 어둡게 한 색)
const ROOF_COLORS: Record<string, number> = { wood: 0xd0604c };
const FALLBACK_COLORS = [0xffd6a5, 0xcaffbf, 0xbdb2ff, 0xa0c4ff, 0xffc6ff];

// 충돌 상자를 3D 칸(GRID_CELL)으로 나눠 두고, nearbyOBBs는 가까운 칸만 훑는다 (소품까지 넣으면 수백 개라 전체 filter가 느려진다).
const GRID_CELL = 30;
let grid = new Map<string, OBB[]>();
const cellKey = (ix: number, iy: number, iz: number): string => `${ix},${iy},${iz}`;
const buildGrid = (list: OBB[]): void => {
  grid = new Map();
  for (const o of list) {
    const r = obbRadius.get(o) ?? 0;
    const c = o.center;
    for (let ix = Math.floor((c.x - r) / GRID_CELL); ix <= Math.floor((c.x + r) / GRID_CELL); ix++) {
      for (let iy = Math.floor((c.y - r) / GRID_CELL); iy <= Math.floor((c.y + r) / GRID_CELL); iy++) {
        for (let iz = Math.floor((c.z - r) / GRID_CELL); iz <= Math.floor((c.z + r) / GRID_CELL); iz++) {
          const k = cellKey(ix, iy, iz);
          const bucket = grid.get(k);
          if (bucket) bucket.push(o); else grid.set(k, [o]);
        }
      }
    }
  }
};
const disabledOBBs = new Set<OBB>(); // 무너진 건물의 상자 (충돌 없음)

/** 건물 하나의 메시·상자 묶음. 건물 부수기 연출(buildingFx)이 쓴다. */
export interface BuildingHandle {
  id: string;
  def: Building;               // layout의 건물 정의 (위험 구역 계산용)
  group: THREE.Group;          // 건물 루트 (위치·방향이 맞춰져 있고 로컬 y가 위쪽)
  merged: THREE.Mesh;          // 서 있을 때 건물 전체를 한 번에 그리는 합친 메시 (정점 색)
  baseColor: THREE.Color;      // 건물 기본색 (조각·잔해 색용)
  parts: BuildingPart[];       // 합쳐지기 전 상자 목록 (무너질 때 낱개 메시를 만드는 재료)
  chunkMeshes: THREE.Mesh[];   // 무너지는 동안에만 있는 덩어리 메시 (chunks 순서). 평소엔 비어 있다.
  otherMeshes: THREE.Mesh[];   // 무너지는 동안에만 있는 옥상 캡, 기초, 계단 단
  obbs: OBB[];
  frame: { origin: THREE.Vector3; forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 };
}
const handles = new Map<string, BuildingHandle>();

/** 건물을 이루는 상자 하나 (건물 로컬 좌표). chunk는 덩어리 번호, 캡·기초·계단은 -1. */
export interface BuildingPart { size: THREE.Vector3; pos: THREE.Vector3; quat: THREE.Quaternion; color: THREE.Color; chunk: number }

// 합친 메시와 낱개 메시 모두 같은 raycast: solid가 아니면(무너짐) 총알에 안 맞는다.
function solidRaycast(this: THREE.Mesh, rc: THREE.Raycaster, hits: THREE.Intersection[]): void {
  if (this.userData.solid) THREE.Mesh.prototype.raycast.call(this, rc, hits);
}

/** 마지막 buildPlanetCity 결과의 건물별 묶음 */
export function buildingHandles(): Map<string, BuildingHandle> {
  return handles;
}

/** false면 nearbyOBBs에서 빠지고 레이캐스트에도 안 맞는다 (무너짐), true면 되돌린다 (재건). */
export function setBuildingSolid(id: string, solid: boolean): void {
  const h = handles.get(id);
  if (!h) return;
  for (const o of h.obbs) { if (solid) disabledOBBs.delete(o); else disabledOBBs.add(o); }
  const all = [h.merged, ...h.chunkMeshes, ...h.otherMeshes];
  for (const m of all) m.userData.solid = solid;
}

/** 무너지기 시작: 합친 메시를 숨기고 상자마다 낱개 메시를 만든다 (현재 어두운 정도 그대로). */
export function expandBuilding(h: BuildingHandle): void {
  if (h.chunkMeshes.length > 0 || h.otherMeshes.length > 0) return;
  const tint = (h.merged.material as THREE.MeshStandardMaterial).color;
  h.chunkMeshes = h.def.chunks.map(() => null as unknown as THREE.Mesh);
  for (const p of h.parts) {
    const m = boxMesh(p.size, p.color.clone().multiply(tint));
    m.position.copy(p.pos);
    m.quaternion.copy(p.quat);
    m.userData.buildingId = h.id;
    m.userData.solid = h.merged.userData.solid;
    m.userData.baseColor = p.color;
    m.userData.rest = { pos: p.pos.clone(), quat: p.quat.clone() };
    m.raycast = solidRaycast;
    h.group.add(m);
    if (p.chunk >= 0) h.chunkMeshes[p.chunk] = m; else h.otherMeshes.push(m);
  }
  h.chunkMeshes = h.chunkMeshes.filter(Boolean);
  h.merged.visible = false;
}

/** 낱개 메시를 치운다 (잔해·재건). 합친 메시를 보일지는 부른 쪽이 정한다. */
export function releaseBuildingParts(h: BuildingHandle): void {
  for (const m of [...h.chunkMeshes, ...h.otherMeshes]) {
    m.parent?.remove(m);
    m.children.slice().forEach((c) => m.remove(c));
    m.geometry.dispose();
    (m.material as THREE.Material).dispose();
  }
  h.chunkMeshes = [];
  h.otherMeshes = [];
}
const obbRadius = new WeakMap<OBB, number>();

/**
 * 건물 자리의 기준 축. 위쪽 = 땅의 up, 앞쪽 = 북쪽을 heading(도, 북쪽 기준 시계 방향=동쪽)만큼 돌린 방향.
 * 건물 로컬 +x = right, +y = up, -z = forward.
 */
export function buildingFrame(surface: Surface, pos: THREE.Vector3, headingDeg: number): { forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } {
  const b = surface.tangentBasis(toVec3(pos));
  const f0 = toThree(b.forward);
  const r0 = toThree(b.right);
  const h = THREE.MathUtils.degToRad(headingDeg);
  const forward = f0.clone().multiplyScalar(Math.cos(h)).addScaledVector(r0, Math.sin(h));
  const right = r0.clone().multiplyScalar(Math.cos(h)).addScaledVector(f0, -Math.sin(h));
  return { forward, right, up: toThree(b.up) };
}

const shade = (color: number, k: number): THREE.Color => new THREE.Color(color).multiplyScalar(k);

const styleColor = (b: Building): number => {
  if (STYLE_COLORS[b.style] !== undefined) return STYLE_COLORS[b.style];
  let hash = 0;
  for (const ch of b.id) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length];
};

const boxMesh = (size: THREE.Vector3, color: THREE.Color): THREE.Mesh => {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(size.x, size.y, size.z),
    new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.0 }),
  );
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};

const makeOBB = (center: THREE.Vector3, half: THREE.Vector3, quat: THREE.Quaternion): OBB => {
  const obb: OBB = { center, halfSize: half, quat, walkableTop: true };
  obbRadius.set(obb, half.length());
  return obb;
};

function buildOneBuilding(b: Building, surface: Surface, group: THREE.Group, obbs: OBB[]): void {
  const obbStart = obbs.length;
  const parts: BuildingPart[] = [];
  const addPart = (size: THREE.Vector3, pos: THREE.Vector3, color: THREE.Color, chunk: number, q?: THREE.Quaternion): void => {
    parts.push({ size, pos, quat: q ?? new THREE.Quaternion(), color, chunk });
  };
  const dir = latLonToDir(b.lat, b.lon);
  const base = toThree(surface.snapToGround(dir, 0));
  const frame = buildingFrame(surface, base, b.heading);
  const quat = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(frame.right, frame.up, frame.forward.clone().negate()),
  );
  const root = new THREE.Group();
  root.position.copy(base);
  root.quaternion.copy(quat);
  group.add(root);

  // 로컬 → 월드
  const toWorld = (local: THREE.Vector3): THREE.Vector3 => local.clone().applyQuaternion(quat).add(base);

  const color = styleColor(b);
  const maxTop = Math.max(...b.chunks.map(c => c.offset[1] + c.size[1]));

  for (const [ci, c] of b.chunks.entries()) {
    const size = new THREE.Vector3(...c.size);
    const centerLocal = new THREE.Vector3(c.offset[0], c.offset[1] + size.y / 2, c.offset[2]);
    addPart(size, centerLocal.clone(), new THREE.Color(color), ci);
    // 맨 위 덩어리는 옥상 캡을 얹는다 (지붕색)
    if (c.offset[1] + c.size[1] === maxTop) {
      addPart(
        new THREE.Vector3(size.x + 0.3, 0.3, size.z + 0.3),
        new THREE.Vector3(centerLocal.x, c.offset[1] + size.y - 0.15 + CAP_LIFT, centerLocal.z), // 덩어리 윗면보다 살짝 위 (같은 평면이면 GPU에서 두 색이 깜박인다), 가장자리는 튀어나옴
        ROOF_COLORS[b.style] !== undefined ? new THREE.Color(ROOF_COLORS[b.style]) : shade(color, 0.7), -1);
    }
    // 덩어리 바닥 아래로 기초를 늘려 경사에서 떠 보이지 않게 한다
    if (c.offset[1] <= 0) {
      addPart(new THREE.Vector3(size.x, 3, size.z), new THREE.Vector3(centerLocal.x, c.offset[1] - 1.5, centerLocal.z), shade(color, 0.85), -1);
    }
    obbs.push(makeOBB(toWorld(centerLocal), size.clone().multiplyScalar(0.5), quat.clone()));
  }

  // 계단·경사로·발판: from→to를 작은 단으로 쪼갠 속이 찬 상자들
  for (const cl of b.climb) {
    const from = new THREE.Vector3(...cl.from);
    const to = new THREE.Vector3(...cl.to);
    const rise = to.y - from.y;
    if (rise <= 0) continue;
    const stepH = cl.type === 'ramp' ? RAMP_STEP : STEP_HEIGHT;
    const n = Math.max(1, Math.ceil(rise / stepH));
    const runX = to.x - from.x;
    const runZ = to.z - from.z;
    const run = Math.hypot(runX, runZ);
    const depth = Math.max(run / n, 0.5);
    const yaw = run > 1e-6 ? Math.atan2(runX, runZ) : 0;
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const boxQuat = quat.clone().multiply(yawQuat);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const top = from.y + rise * t;
      const h = top - from.y;
      const px = from.x + runX * (i - 0.5) / n;
      const pz = from.z + runZ * (i - 0.5) / n;
      const size = new THREE.Vector3(cl.width, h, depth);
      const centerLocal = new THREE.Vector3(px, from.y + h / 2, pz);
      addPart(size, centerLocal.clone(), shade(color, 0.92), -1, yawQuat.clone());
      obbs.push(makeOBB(toWorld(centerLocal), size.clone().multiplyScalar(0.5), boxQuat.clone()));
    }
  }

  // 모든 상자를 정점 색이 있는 메시 하나로 합친다 (서 있는 건물은 그리기 1번). 총알이 맞은 메시에서 건물 id를 알 수 있다.
  const geos = parts.map((p) => {
    const g = new THREE.BoxGeometry(p.size.x, p.size.y, p.size.z);
    g.applyMatrix4(new THREE.Matrix4().compose(p.pos, p.quat, new THREE.Vector3(1, 1, 1)));
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { col[k * 3] = p.color.r; col[k * 3 + 1] = p.color.g; col[k * 3 + 2] = p.color.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const mergedGeo = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const merged = new THREE.Mesh(mergedGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.0 }));
  merged.castShadow = true;
  merged.receiveShadow = true;
  merged.userData.buildingId = b.id;
  merged.userData.solid = true;
  merged.raycast = solidRaycast;
  root.add(merged);
  handles.set(b.id, {
    id: b.id, def: b, group: root, merged, baseColor: new THREE.Color(color), parts, chunkMeshes: [], otherMeshes: [], obbs: obbs.slice(obbStart),
    frame: { origin: base.clone(), forward: frame.forward.clone(), right: frame.right.clone(), up: frame.up.clone() },
  });
}

// ─── 길 ──────────────────────────────────────────────────────
function buildRoads(layout: PlanetLayout, surface: Surface, group: THREE.Group): void {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xe8dcc8, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  for (const road of layout.roads) {
    // 점 사이를 1유닛 간격으로 샘플링 (방향 벡터를 섞어 구 위에 놓는다)
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < road.points.length; i++) {
      const cur = toThree(latLonToDir(road.points[i][0], road.points[i][1]));
      if (i === 0) { pts.push(toThree(surface.snapToGround(cur, ROAD_LIFT))); continue; }
      const prev = toThree(latLonToDir(road.points[i - 1][0], road.points[i - 1][1]));
      const first = toThree(surface.snapToGround(prev, 0));
      const second = toThree(surface.snapToGround(cur, 0));
      const steps = Math.max(1, Math.ceil(first.distanceTo(second)));
      for (let s = 1; s <= steps; s++) {
        const d = prev.clone().lerp(cur, s / steps).normalize();
        pts.push(toThree(surface.snapToGround(toVec3(d), ROAD_LIFT)));
      }
    }
    if (pts.length < 2) continue;
    const positions: number[] = [];
    const index: number[] = [];
    const half = road.width / 2;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const c = pts[Math.min(pts.length - 1, i + 1)];
      const tangent = c.clone().sub(a).normalize();
      const up = toThree(surface.up(toVec3(pts[i])));
      const side = new THREE.Vector3().crossVectors(up, tangent).normalize();
      const l = pts[i].clone().addScaledVector(side, half);
      const r = pts[i].clone().addScaledVector(side, -half);
      positions.push(l.x, l.y, l.z, r.x, r.y, r.z);
      if (i > 0) {
        const k = (i - 1) * 2;
        index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// ─── 소품 ────────────────────────────────────────────────────
const propMats = {
  trunk: new THREE.MeshStandardMaterial({ color: 0x8d6e63 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x7bc67b }),
  rock: new THREE.MeshStandardMaterial({ color: 0x9e9e9e, flatShading: true }),
  pole: new THREE.MeshStandardMaterial({ color: 0x555a66 }),
  light: new THREE.MeshStandardMaterial({ color: 0xfff2a8, emissive: 0xffe680, emissiveIntensity: 0.8 }),
  bench: new THREE.MeshStandardMaterial({ color: 0xb08968 }),
};

// 소품 종류별 부품: geometry는 종류마다 한 번만 만들고, 부품마다 InstancedMesh 하나로 그린다.
// y는 소품 바닥 기준 높이 (기존 makeProp의 위치와 같다).
interface PropPart { geo: THREE.BufferGeometry; mat: THREE.Material; y: number }
const propParts: Record<Prop['type'], PropPart[]> = {
  tree: [
    { geo: new THREE.CylinderGeometry(0.25, 0.35, 2, 8), mat: propMats.trunk, y: 1 },
    { geo: new THREE.SphereGeometry(1.4, 12, 10), mat: propMats.leaf, y: 3.2 },
  ],
  rock: [{ geo: new THREE.DodecahedronGeometry(1, 0), mat: propMats.rock, y: 0.6 }],
  lamp: [
    { geo: new THREE.CylinderGeometry(0.08, 0.1, 4, 6), mat: propMats.pole, y: 2 },
    { geo: new THREE.SphereGeometry(0.35, 10, 8), mat: propMats.light, y: 4.1 },
  ],
  bench: [
    { geo: new THREE.BoxGeometry(2, 0.2, 0.7), mat: propMats.bench, y: 0.6 },
    { geo: new THREE.BoxGeometry(2, 0.6, 0.15), mat: propMats.bench, y: 1.0 },
  ],
};

// 마지막으로 만든 소품 InstancedMesh들 (맵을 바꿀 때 dispose)
let propMeshes: THREE.InstancedMesh[] = [];
export function disposePlanetProps(): void {
  for (const m of propMeshes) { m.parent?.remove(m); m.dispose(); }
  propMeshes = [];
}

// 소품을 구역(3D 격자 칸)별로 나눠 InstancedMesh를 따로 만든다.
// 하나로 합치면 행성 전체를 덮는 경계 구가 되어 화면 밖·그림자 범위 밖에서도 빠지지 않는다.
// 칸이 너무 잘으면 드로콜이 늘어나므로, 그림자 범위(반경 80)와 비슷한 크기로 잡는다.
const PROP_CELL = 80;

function buildProps(layout: PlanetLayout, surface: Surface, group: THREE.Group): void {
  disposePlanetProps();
  const types: Prop['type'][] = ['tree', 'rock', 'lamp', 'bench'];
  const yAxis = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const partM = new THREE.Matrix4();
  for (const type of types) {
    // 종류별로, 땅 위 위치가 같은 칸에 들어가는 소품끼리 묶는다
    const cells = new Map<string, { prop: Prop; pos: THREE.Vector3; up: THREE.Vector3 }[]>();
    for (const p of layout.props) {
      if (p.type !== type) continue;
      const dir = latLonToDir(p.lat, p.lon);
      const pos = toThree(surface.snapToGround(dir, 0));
      const key = `${Math.floor(pos.x / PROP_CELL)},${Math.floor(pos.y / PROP_CELL)},${Math.floor(pos.z / PROP_CELL)}`;
      let list = cells.get(key);
      if (!list) { list = []; cells.set(key, list); }
      list.push({ prop: p, pos, up: toThree(surface.up(dir)) });
    }
    for (const list of cells.values()) {
      // 부품마다 InstancedMesh 하나. 위치·up 정렬·scale은 인스턴스 행렬에 넣는다.
      const meshes = propParts[type].map((part) => {
        const im = new THREE.InstancedMesh(part.geo, part.mat, list.length);
        im.castShadow = true;
        im.receiveShadow = true;
        return im;
      });
      list.forEach((item, i) => {
        q.setFromUnitVectors(yAxis, item.up);
        sc.setScalar(item.prop.scale ?? 1);
        m.compose(item.pos, q, sc);
        propParts[type].forEach((part, k) => {
          partM.makeTranslation(0, part.y, 0);      // 소품 로컬에서 부품 높이
          meshes[k].setMatrixAt(i, m.clone().multiply(partM));
        });
      });
      for (const im of meshes) {
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere(); // 이 칸의 소품들만 덮는 경계 구
        group.add(im);
        propMeshes.push(im);
      }
    }
  }
}

// 소품 충돌 상자: 서버와 같은 propColliders의 상자를 쓴다 (나무는 줄기만, 잎은 통과).
// 바위·벤치는 윗면에 올라설 수 있고, 나무·가로등은 올라서지 않는다 (가는 기둥 위에 서는 일이 없게).
const PROP_WALKABLE: Record<Prop['type'], boolean> = { tree: false, rock: true, lamp: false, bench: true };
function addPropOBBs(layout: PlanetLayout, surface: Surface, obbs: OBB[]): void {
  const boxes = propColliders(layout, surface);
  boxes.forEach((pc, i) => {
    const quat = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(toThree(pc.axes[0]), toThree(pc.axes[1]), toThree(pc.axes[2])),
    );
    const obb = makeOBB(toThree(pc.center), toThree(pc.half), quat);
    obb.walkableTop = PROP_WALKABLE[layout.props[i].type];
    obbs.push(obb);
  });
}

/** 건물·길·소품을 만들고, 충돌용 OBB 목록은 nearbyOBBs가 쓰도록 보관한다. */
export function buildPlanetCity(layout: PlanetLayout, surface: Surface): { group: THREE.Group; obbs: OBB[] } {
  const group = new THREE.Group();
  const obbs: OBB[] = [];
  handles.clear();
  for (const b of layout.buildings) buildOneBuilding(b, surface, group, obbs);
  buildRoads(layout, surface, group);
  buildProps(layout, surface, group);
  addPropOBBs(layout, surface, obbs);
  buildGrid(obbs);
  disabledOBBs.clear();
  return { group, obbs };
}

/** 마지막으로 만든 도시에서 pos 근처(range 이내)의 상자만 걸러서 돌려준다. */
export function nearbyOBBs(pos: THREE.Vector3, range: number): OBB[] {
  const out: OBB[] = [];
  const seen = new Set<OBB>(); // 큰 상자는 여러 칸에 들어 있어 한 번만 담는다
  for (let ix = Math.floor((pos.x - range) / GRID_CELL); ix <= Math.floor((pos.x + range) / GRID_CELL); ix++) {
    for (let iy = Math.floor((pos.y - range) / GRID_CELL); iy <= Math.floor((pos.y + range) / GRID_CELL); iy++) {
      for (let iz = Math.floor((pos.z - range) / GRID_CELL); iz <= Math.floor((pos.z + range) / GRID_CELL); iz++) {
        const bucket = grid.get(cellKey(ix, iy, iz));
        if (!bucket) continue;
        for (const o of bucket) {
          if (seen.has(o)) continue;
          seen.add(o);
          if (!disabledOBBs.has(o) && o.center.distanceTo(pos) - (obbRadius.get(o) ?? 0) <= range) out.push(o);
        }
      }
    }
  }
  return out;
}

export function clearPlanetCity(): void {
  disposePlanetProps();
  for (const h of handles.values()) {
    releaseBuildingParts(h);
    h.merged.geometry.dispose();
    (h.merged.material as THREE.Material).dispose();
  }
  grid = new Map();
  disabledOBBs.clear();
  handles.clear();
}

/** 미니맵용: 건물 바닥 사각형(중심·절반 크기·heading)과 길의 점들 */
export function minimapCityData(layout: PlanetLayout, surface: Surface): {
  buildings: { pos: THREE.Vector3; halfSize: [number, number]; heading: number }[];
  roads: THREE.Vector3[][];
} {
  const buildings = layout.buildings.map(b => {
    const base = toThree(surface.snapToGround(latLonToDir(b.lat, b.lon), 0));
    const f = buildingFrame(surface, base, b.heading);
    const r = groundRect(b);
    const cx = (r.minX + r.maxX) / 2;
    const cz = (r.minZ + r.maxZ) / 2;
    const pos = base.clone().addScaledVector(f.right, cx).addScaledVector(f.forward, -cz); // 로컬 +z는 뒤쪽
    return { pos, halfSize: [(r.maxX - r.minX) / 2, (r.maxZ - r.minZ) / 2] as [number, number], heading: b.heading };
  });
  const roads = layout.roads.map(road => road.points.map(([lat, lon]) => toThree(surface.snapToGround(latLonToDir(lat, lon), 0))));
  return { buildings, roads };
}
