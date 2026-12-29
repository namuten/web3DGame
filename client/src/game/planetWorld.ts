import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scene } from '../engine/scene';
import { camera } from '../engine/camera';
import type { MapConfig } from '../types/map';
import type { Surface, PlanetLayout, Zone } from '../surface';
import { latLonToDir, angleBetween } from '../surface';
import { toVec3 } from './surfaceState';
import { buildPlanetCity } from './buildings';
import { worldCollidables } from './world';

// 행성 맵의 땅·물·하늘·조명. 평면 맵 경로(world.ts의 기존 코드)와 따로 둔다.

// 그림자는 플레이어 둘레 이 반경 안에서만 그린다 (그림자 카메라가 플레이어를 따라다닌다)
const SHADOW_RANGE = 80;
const SHADOW_MAP = 2048;
const ICO_DETAIL = 64; // 삼각형 20 × (64+1)² ≈ 8만 4천 개

const THEME_GRASS: Record<string, number> = { pastel: 0x9bd88a, candy: 0xffb3d9, neon: 0x3a2f6b };
const ZONE_COLORS: Record<Zone['kind'], number> = {
  grass: 0x9bd88a, sand: 0xf3e3a0, rock: 0x9b948c, snow: 0xf5f8ff, plaza: 0xd9d9de,
};
const SAND_COLOR = 0xf3e3a0;

let hemi: THREE.HemisphereLight | null = null;
let sun: THREE.DirectionalLight | null = null;
let cloudPivot: THREE.Group | null = null;
const SUN_DIR = new THREE.Vector3(0.5, 0.8, 0.3).normalize();

const mark = <T extends THREE.Object3D>(o: T): T => {
  o.userData.isWorldObj = true;
  scene.add(o);
  return o;
};

function groundColor(config: MapConfig, layout: PlanetLayout, dir: THREE.Vector3, radius: number, heightAbs: number): THREE.Color {
  // 가까운 zone이 있으면 그 색
  for (const z of layout.zones) {
    const arc = angleBetween(toVec3(dir), latLonToDir(z.lat, z.lon)) * radius;
    if (arc <= z.radius) return new THREE.Color(ZONE_COLORS[z.kind]);
  }
  // 해수면 근처는 모래
  const rel = heightAbs - radius; // planetRadius 기준 높이
  if (rel < layout.seaLevel + 0.8) return new THREE.Color(SAND_COLOR);
  const base = new THREE.Color(THEME_GRASS[config.theme] ?? THEME_GRASS.pastel);
  // 높을수록 살짝 밝게/바위색 쪽으로
  const t = THREE.MathUtils.clamp((rel - 6) / 20, 0, 1);
  return base.lerp(new THREE.Color(ZONE_COLORS.rock), t * 0.6);
}

function buildGround(config: MapConfig, layout: PlanetLayout, surface: Surface, radius: number): THREE.Mesh {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(radius, ICO_DETAIL);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo); // 겹치는 정점을 합쳐 부드러운 음영을 만든다
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const dir = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    const h = surface.groundHeight(toVec3(dir)); // 중심에서 땅까지 반경
    p.copy(dir).multiplyScalar(h);
    pos.setXYZ(i, p.x, p.y, p.z);
    const c = groundColor(config, layout, dir, radius, h);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  mesh.userData.isFloor = true;
  return mesh;
}

function buildClouds(radius: number): THREE.Group {
  const pivot = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, roughness: 1 });
  const geo = new THREE.SphereGeometry(1, 10, 8);
  for (let i = 0; i < 40; i++) {
    const cloud = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const puff = new THREE.Mesh(geo, mat);
      puff.position.set((k - 1.5) * 9 + Math.random() * 3, Math.random() * 3, Math.random() * 6);
      puff.scale.set(8 + Math.random() * 5, 4 + Math.random() * 2, 6 + Math.random() * 3);
      cloud.add(puff);
    }
    const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    cloud.position.copy(dir).multiplyScalar(radius + 80 + Math.random() * 40);
    cloud.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    pivot.add(cloud);
  }
  return pivot;
}

export function initPlanetWorld(config: MapConfig, surface: Surface, layout: PlanetLayout): void {
  const radius = Number(config.planetRadius);

  const bg = new THREE.Color(config.bgColor);
  scene.background = bg;
  scene.fog = new THREE.FogExp2(bg.getHex(), config.fogDensity);
  camera.far = Math.max(1000, radius * 3);
  camera.updateProjectionMatrix();

  // 조명: 플레이어 위치에 맞춰 updatePlanetWorld가 방향을 갱신한다
  scene.children.filter(c => c instanceof THREE.Light).forEach(l => scene.remove(l));
  hemi = new THREE.HemisphereLight(0xcfe8ff, 0x8a9a7a, 1.1);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_RANGE; sc.right = SHADOW_RANGE; sc.top = SHADOW_RANGE; sc.bottom = -SHADOW_RANGE; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  sun.target.userData.isWorldObj = true;
  scene.add(sun.target);

  const ground = mark(buildGround(config, layout, surface, radius));
  worldCollidables.push(ground);

  // 물: 해수면 높이의 반투명 구
  mark(new THREE.Mesh(
    new THREE.SphereGeometry(radius + layout.seaLevel, 64, 48),
    new THREE.MeshStandardMaterial({ color: 0x5fb4e8, transparent: true, opacity: 0.6, roughness: 0.2 }),
  ));

  const city = mark(buildPlanetCity(layout, surface).group);
  worldCollidables.push(city);

  cloudPivot = mark(buildClouds(radius));
}

export function updatePlanetWorld(_time: number, playerPos: THREE.Vector3): void {
  if (cloudPivot) cloudPivot.rotation.y += 0.0004;
  if (!hemi || !sun) return;
  const up = playerPos.clone().normalize();
  hemi.position.copy(up);
  // 해: 고정 방향에 플레이어 위쪽을 섞어 어디서나 밝게. 그림자 카메라는 플레이어를 따라간다.
  const lightDir = up.clone().multiplyScalar(2).add(SUN_DIR).normalize();
  // 그림자 카메라를 텍셀 크기 단위로 옮겨, 걸을 때 그림자 가장자리가 떨리지 않게 한다
  const texel = (SHADOW_RANGE * 2) / SHADOW_MAP;
  const ref = Math.abs(lightDir.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const lx = new THREE.Vector3().crossVectors(lightDir, ref).normalize();
  const ly = new THREE.Vector3().crossVectors(lx, lightDir);
  const snapped = playerPos.clone();
  const px = playerPos.dot(lx);
  const py = playerPos.dot(ly);
  snapped.addScaledVector(lx, Math.round(px / texel) * texel - px).addScaledVector(ly, Math.round(py / texel) * texel - py);
  sun.position.copy(snapped).addScaledVector(lightDir, 200);
  sun.target.position.copy(snapped);
  sun.target.updateMatrixWorld();
}

export function clearPlanetWorld(): void {
  hemi = null;
  sun = null;
  cloudPivot = null;
}
