// 행성 맵 규칙 검사 (서버 전용). 형식 검사는 surface/layout.ts 의 parseLayout.
import type { Surface } from '../surface/index.js';
import { latLonToDir, angleBetween, groundRect, footprintRadius, terrainHeight, createPlanetSurface, buildingLocal, buildingHeight, propColliders, insideDangerZone, vec } from '../surface/index.js';
import type { Vec3, Building, PlanetLayout, LatLon } from '../surface/index.js';

const STEP_UP = 0.6; // 클라이언트 플레이어가 자동으로 넘는 턱 높이
const STAIR_STEP = 0.4; // 계단 한 단 높이 (client buildings.ts). 경사로는 더 낮다

/**
 * 건물 로컬 (x, z)의 땅 높이를 건물 로컬 y(건물 중심 위쪽 방향 접평면 기준)로.
 * 건물은 접평면에 똑바로 서 있고 땅은 둥글게 휘어 있어서, 멀수록 땅이 접평면보다 낮다(거리²/2R).
 */
function groundYAtLocal(b: Building, surface: Surface, x: number, z: number): number {
  const c = surface.snapToGround(latLonToDir(b.lat, b.lon), 0);
  const { forward, right, up } = surface.tangentBasis(c);
  const h = (b.heading * Math.PI) / 180;
  // buildingLocal의 역변환: e = x cos h − z sin h,  n = −z cos h − x sin h
  const east = x * Math.cos(h) - z * Math.sin(h);
  const north = -z * Math.cos(h) - x * Math.sin(h);
  const p = vec.add(vec.add(c, vec.scale(right, east)), vec.scale(forward, north));
  return vec.dot(vec.sub(surface.snapToGround(p, 0), c), up);
}

function insideFootprint(b: Building, surface: Surface, dir: Vec3, margin: number, R: number): boolean {
  const rect = groundRect(b);
  const { x, z } = buildingLocal(b, surface, vec.scale(dir, R));
  return x >= rect.minX - margin && x <= rect.maxX + margin && z >= rect.minZ - margin && z <= rect.maxZ + margin;
}

// ── 규칙 7: 계단 꼭대기에서 다음 층으로 나가는 자리가 다른 계단 단 상자에 막히면 안 된다 ──
// 단 상자 계산은 client/src/game/buildings.ts 와 같다 (0.4 높이 단, 경사로 0.25, 깊이 최소 0.5)
const LANDING_ALONG = 1.5;        // 꼭대기 지점 앞뒤로 이만큼
const LANDING_SIDE_EXTRA = 2.5;   // 계단 폭 양옆으로 이만큼 (옥상으로 걸어 나갈 자리)
const BODY_HEIGHT = 2.5;

interface Rect { cx: number; cz: number; hAlong: number; hSide: number; yaw: number }
interface StepBox { rect: Rect; bottom: number; top: number }

function climbBoxes(c: Building['climb'][number]): StepBox[] {
  const rise = c.to[1] - c.from[1];
  if (rise <= 0) return [];
  const stepH = c.type === 'ramp' ? 0.25 : 0.4;
  const n = Math.max(1, Math.ceil(rise / stepH));
  const runX = c.to[0] - c.from[0];
  const runZ = c.to[2] - c.from[2];
  const run = Math.hypot(runX, runZ);
  const depth = Math.max(run / n, 0.5);
  const yaw = run > 1e-6 ? Math.atan2(runX, runZ) : 0;
  const boxes: StepBox[] = [];
  for (let i = 1; i <= n; i++) {
    boxes.push({
      rect: { cx: c.from[0] + (runX * (i - 0.5)) / n, cz: c.from[2] + (runZ * (i - 0.5)) / n, hAlong: depth / 2, hSide: c.width / 2, yaw },
      bottom: c.from[1], top: c.from[1] + (rise * i) / n,
    });
  }
  return boxes;
}

function corners(r: Rect): [number, number][] {
  const ax = Math.sin(r.yaw), az = Math.cos(r.yaw);   // 진행 방향
  const sx = az, sz = -ax;                            // 옆 방향
  return ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).map(([a, b]) => [
    r.cx + ax * a * r.hAlong + sx * b * r.hSide, r.cz + az * a * r.hAlong + sz * b * r.hSide,
  ]);
}

/** 두 회전 사각형이 겹치는지 (분리축 검사). 닿기만 하는 것은 겹침이 아니다 */
function rectsOverlap(a: Rect, b: Rect): boolean {
  const ca = corners(a), cb = corners(b);
  for (const yaw of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    const ax = Math.sin(yaw), az = Math.cos(yaw);
    const proj = (pts: [number, number][]) => pts.map(([x, z]) => x * ax + z * az);
    const pa = proj(ca), pb = proj(cb);
    if (Math.max(...pa) <= Math.min(...pb) + 1e-6 || Math.max(...pb) <= Math.min(...pa) + 1e-6) return false;
  }
  return true;
}

function landingErrors(b: Building): string[] {
  const errors: string[] = [];
  const all = b.climb.map(climbBoxes);
  b.climb.forEach((c, i) => {
    const dx = c.to[0] - c.from[0], dz = c.to[2] - c.from[2];
    const yaw = Math.hypot(dx, dz) > 1e-6 ? Math.atan2(dx, dz) : 0;
    const zone: Rect = { cx: c.to[0], cz: c.to[2], hAlong: LANDING_ALONG, hSide: c.width / 2 + LANDING_SIDE_EXTRA, yaw };
    all.forEach((boxes, j) => {
      if (j === i) return;
      const blocked = boxes.some(bx => bx.top > c.to[1] + 0.05 && bx.bottom < c.to[1] + BODY_HEIGHT && rectsOverlap(zone, bx.rect));
      if (blocked) errors.push(`${b.id} climb[${i}] landing blocked by climb[${j}]`);
    });
  });
  return errors;
}

function sampleRoad(points: LatLon[], R: number, spacing: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = latLonToDir(points[i]![0], points[i]![1]);
    const b = latLonToDir(points[i + 1]![0], points[i + 1]![1]);
    const steps = Math.max(1, Math.ceil((angleBetween(a, b) * R) / spacing));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      out.push(vec.normalize(vec.add(vec.scale(a, 1 - t), vec.scale(b, t))));
    }
  }
  if (points.length === 1) out.push(latLonToDir(points[0]![0], points[0]![1]));
  return out;
}

function pointToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = vec.sub(b, a);
  const len2 = vec.dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, vec.dot(vec.sub(p, a), ab) / len2));
  return vec.length(vec.sub(p, vec.add(a, vec.scale(ab, t))));
}

/** 규칙 위반 메시지 목록. 빈 배열이면 통과 */
export function validateLayout(layout: PlanetLayout, R: number): string[] {
  const errors: string[] = [];
  const bs = layout.buildings;
  const surface = createPlanetSurface(R, layout);

  // 2. 건물 겹침
  for (let i = 0; i < bs.length; i++) {
    for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i]!, b = bs[j]!;
      const d = angleBetween(latLonToDir(a.lat, a.lon), latLonToDir(b.lat, b.lon)) * R;
      if (d < footprintRadius(a) + footprintRadius(b)) errors.push(`buildings overlap: ${a.id} and ${b.id}`);
    }
  }

  // 3. 길이 건물을 통과
  for (const road of layout.roads) {
    const samples = sampleRoad(road.points, R, 2);
    for (const b of bs) {
      if (samples.some(s => insideFootprint(b, surface, s, road.width / 2, R))) {
        errors.push(`road ${road.id} passes through building ${b.id}`);
      }
    }
  }

  // 3b. 길 위(길 폭의 절반 안)에 소품 충돌 상자가 있으면 주민이 걸리므로 위반
  const props = propColliders(layout, surface);
  for (const road of layout.roads) {
    const samples = sampleRoad(road.points, R, 2).map(d => surface.snapToGround(d, 0));
    props.forEach((o, i) => {
      const reach = Math.max(o.half.x, o.half.z) + road.width / 2;
      if (samples.some(s => surface.distance(s, o.center) < reach)) {
        errors.push(`road ${road.id} blocked by prop[${i}] (${layout.props[i]!.type})`);
      }
    });
  }

  // 4. 길 연결
  if (layout.roads.length > 1) {
    const samples = layout.roads.map(r => sampleRoad(r.points, R, 2).map(d => vec.scale(d, R)));
    const parent = layout.roads.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < layout.roads.length; i++) {
      for (let j = i + 1; j < layout.roads.length; j++) {
        const reach = Math.max(layout.roads[i]!.width, layout.roads[j]!.width);
        const sj = samples[j]!;
        const near = samples[i]!.some(p => {
          if (sj.length === 1) return vec.length(vec.sub(p, sj[0]!)) <= reach;
          for (let k = 0; k + 1 < sj.length; k++) if (pointToSegment(p, sj[k]!, sj[k + 1]!) <= reach) return true;
          return false;
        });
        if (near) parent[find(i)] = find(j);
      }
    }
    if (new Set(layout.roads.map((_, i) => find(i))).size > 1) errors.push('roads not connected');
  }

  // 5. 스폰 지점
  for (const kind of ['players', 'boss', 'residents'] as const) {
    layout.spawns[kind].forEach(([lat, lon], i) => {
      const dir = latLonToDir(lat, lon);
      const name = `spawns.${kind}[${i}]`;
      if (terrainHeight(layout, R, dir) < layout.seaLevel) errors.push(`${name} under sea`);
      for (const b of bs) if (insideFootprint(b, surface, dir, 0, R)) errors.push(`${name} inside building ${b.id}`);
    });
  }

  // 8. 플레이어 스폰은 건물 붕괴 위험 구역 밖
  layout.spawns.players.forEach(([lat, lon], i) => {
    const p = surface.snapToGround(latLonToDir(lat, lon), 0);
    for (const b of bs) if (insideDangerZone(b, surface, p)) errors.push(`spawns.players[${i}] inside danger zone of ${b.id}`);
  });

  // 9. 땅에서 시작하는 계단은 시작점이 실제 땅 높이(평탄화·땅의 휘어짐 반영)와 맞아야 한다.
  //    땅이 시작점보다 낮으면 첫 단(0.4) + 틈이 STEP_UP(0.6)을 넘어 못 오르므로 틈은 0.2까지만 허용
  for (const b of bs) {
    b.climb.forEach((c, i) => {
      if (c.from[1] >= 1) return; // 지붕·덩어리 위에서 시작하는 계단은 규칙 7이 본다
      const delta = c.from[1] - groundYAtLocal(b, surface, c.from[0], c.from[2]); // +면 계단이 땅에서 뜸
      const firstStep = c.type === 'ramp' ? 0.25 : STAIR_STEP;
      if (delta > STEP_UP - firstStep || delta < -STEP_UP) {
        errors.push(`climb start off ground: ${b.id}.climb[${i}] Δ=${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`);
      }
    });
  }

  // 6. 옥상에 오를 길
  for (const b of bs) {
    if (!b.roof) continue;
    if (b.climb.length === 0 || Math.max(...b.climb.map(c => c.to[1])) < buildingHeight(b) - 0.5) {
      errors.push(`${b.id}: no climb to roof`);
    }
  }

  // 7. 계단 꼭대기에서 다음 층으로 나가는 통로
  for (const b of bs) errors.push(...landingErrors(b));
  return errors;
}
