import * as THREE from 'three';
import { getSurface, toVec3, toThree } from '../game/surfaceState';
import { playerMesh, getCameraFrame } from '../game/player';
import { buildingFrame } from '../game/buildings';
import { dangerZonesForMinimap } from '../game/buildingFx';
import { BOSS_ZONE } from './bossZone';

// 화면 오른쪽 아래의 원형 미니맵. 내가 바라보는 방향이 위쪽이다.
// 정거방위도법: 나를 중심으로 표면 거리 d와 방향 t를 그대로 화면 (x, y)로 옮긴다 (평면 맵에서도 같은 식).

export interface MinimapMarker {
  pos: THREE.Vector3;
  kind: 'friend' | 'boss' | 'bossZone' | 'resident'; // bossZone의 pos는 원의 중심
  color?: string;
  gliding?: boolean; // 글라이더로 날고 있는 친구 (점 둘레에 하늘색 고리)
}

const SIZE = 180;
const RADIUS_PX = SIZE / 2;
const RANGE = 100;            // 원 반지름에 해당하는 월드 거리
const REDRAW_MS = 100;        // 10fps
const SCALE = (RADIUS_PX - 4) / RANGE;

interface StaticBuilding { pos: THREE.Vector3; halfSize: [number, number]; heading: number }

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let lastDraw = 0;
let staticBuildings: StaticBuilding[] = [];
let staticRoads: THREE.Vector3[][] = [];

export function initMinimap(): void {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  canvas.style.cssText = [
    'position:fixed', 'right:16px', 'bottom:16px', `width:${SIZE}px`, `height:${SIZE}px`,
    'border-radius:50%', 'border:4px solid #fff3d6', 'background:rgba(206,232,255,0.85)',
    'box-shadow:0 4px 14px rgba(0,0,0,0.3)', 'pointer-events:none', 'z-index:20', 'display:none',
  ].join(';');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
}

/** 스킬 공방은 오른쪽 아래를 편집 패널이 쓰므로 미니맵을 숨긴다 (setMinimapStatic 뒤에 부른다). */
export function setMinimapHidden(hidden: boolean): void {
  if (canvas && hidden) canvas.style.display = 'none';
}

/** 맵에 들어갈 때 한 번. 평면 맵은 빈 배열을 넘기면 된다. */
export function setMinimapStatic(buildings: StaticBuilding[], roads: THREE.Vector3[][]): void {
  staticBuildings = buildings;
  if (canvas) canvas.style.display = 'block'; // 맵에 들어오면 보인다
  staticRoads = roads;
}

interface Projected { x: number; y: number; d: number }

// 월드 위치 → 미니맵 좌표(유닛). F는 정면, R은 오른쪽.
const project = (me: THREE.Vector3, F: THREE.Vector3, R: THREE.Vector3, q: THREE.Vector3): Projected => {
  const surface = getSurface();
  const a = toVec3(me);
  const b = toVec3(q);
  const d = surface.distance(a, b);
  const t = surface.tangentToward(a, b);
  if (!t) return { x: 0, y: 0, d };
  const tv = toThree(t);
  return { x: tv.dot(R) * d, y: tv.dot(F) * d, d };
};

const toScreen = (p: Projected): [number, number] => [RADIUS_PX + p.x * SCALE, RADIUS_PX - p.y * SCALE];

export function updateMinimap(markers: MinimapMarker[]): void {
  if (!ctx || !canvas) return;
  const now = performance.now();
  if (now - lastDraw < REDRAW_MS) return;
  lastDraw = now;

  const surface = getSurface();
  const me = playerMesh.position;
  const frame = getCameraFrame();
  // 접평면에 투영한 정면과 오른쪽 (R = F × up)
  const F = toThree(surface.project(toVec3(me), toVec3(frame.forward))).normalize();
  const R = new THREE.Vector3().crossVectors(F, frame.up).normalize();

  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.save();
  ctx.beginPath();
  ctx.arc(RADIUS_PX, RADIUS_PX, RADIUS_PX - 2, 0, Math.PI * 2);
  ctx.clip();

  // 길: 연한 선
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 3;
  for (const road of staticRoads) {
    ctx.beginPath();
    let started = false;
    for (const pt of road) {
      const p = project(me, F, R, pt);
      if (p.d > RANGE * 1.5) { started = false; continue; }
      const [sx, sy] = toScreen(p);
      if (!started) { ctx.moveTo(sx, sy); started = true; } else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }

  // 건물: 반투명 사각형 윤곽 (건물과 같은 기준 축)
  ctx.strokeStyle = 'rgba(120,100,160,0.9)';
  ctx.fillStyle = 'rgba(180,160,220,0.35)';
  ctx.lineWidth = 1.5;
  for (const b of staticBuildings) {
    const center = project(me, F, R, b.pos);
    if (center.d > RANGE * 1.3) continue;
    const { forward: bf, right: br } = buildingFrame(surface, b.pos, b.heading); // heading은 도 단위
    const [hx, hz] = b.halfSize;
    ctx.beginPath();
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz], i) => {
      const corner = b.pos.clone().addScaledVector(br, sx * hx).addScaledVector(bf, sz * hz);
      const [px, py] = toScreen(project(me, F, R, corner));
      if (i === 0) ctx!.moveTo(px, py); else ctx!.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 곧 무너질 건물의 위험 구역: 빨간 사각형 (깜빡임)
  const blink = 0.55 + 0.45 * Math.sin(performance.now() * 0.012);
  for (const zone of dangerZonesForMinimap()) {
    ctx.beginPath();
    zone.corners.forEach((c, i) => {
      const [px, py] = toScreen(project(me, F, R, c));
      if (i === 0) ctx!.moveTo(px, py); else ctx!.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = `rgba(255,40,40,${0.25 + 0.25 * blink})`;
    ctx.strokeStyle = `rgba(255,0,0,${blink})`;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
  }

  // 마커
  for (const m of markers) {
    const p = project(me, F, R, m.pos);
    if (p.d > RANGE) {
      if (m.kind === 'resident') continue;
      drawEdgeArrow(p, m);
      continue;
    }
    const [sx, sy] = toScreen(p);
    ctx.beginPath();
    if (m.kind === 'bossZone') {
      ctx.arc(sx, sy, BOSS_ZONE.radius * SCALE, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,59,59,0.28)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,59,59,0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      continue;
    }
    if (m.kind === 'boss') {
      ctx.fillStyle = '#ff3b3b';
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    } else if (m.kind === 'friend') {
      ctx.fillStyle = m.color ?? '#ffd93d';
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
    } else {
      ctx.fillStyle = 'rgba(110,110,120,0.9)';
      ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    }
    ctx.fill();
    if (m.kind !== 'resident') { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
    if (m.kind === 'friend' && m.gliding) {
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.strokeStyle = '#4fd8ff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // 나: 가운데 흰 삼각형 (위를 향함)
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#555';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(RADIUS_PX, RADIUS_PX - 8);
  ctx.lineTo(RADIUS_PX + 6, RADIUS_PX + 6);
  ctx.lineTo(RADIUS_PX - 6, RADIUS_PX + 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

// 범위 밖 친구·보스: 원 가장자리에 그 방향을 가리키는 화살표
function drawEdgeArrow(p: Projected, m: MinimapMarker): void {
  if (!ctx) return;
  const len = Math.hypot(p.x, p.y);
  if (len < 1e-6) return;
  const ux = p.x / len;
  const uy = -p.y / len; // 화면 y는 아래가 +
  const edge = RADIUS_PX - 9;
  const cx = RADIUS_PX + ux * edge;
  const cy = RADIUS_PX + uy * edge;
  const ang = Math.atan2(uy, ux);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  ctx.fillStyle = m.kind === 'boss' || m.kind === 'bossZone' ? '#ff3b3b' : (m.color ?? '#ffd93d');
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.lineTo(-5, -5);
  ctx.lineTo(-5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
