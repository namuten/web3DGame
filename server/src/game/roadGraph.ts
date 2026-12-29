// layout의 길(roads)을 주민이 걷는 이동 그래프로 바꾼다.
import { latLonToDir } from '../surface/index.js';
import type { Vec3, Surface, PlanetLayout } from '../surface/index.js';

export interface RoadGraph { nodes: Vec3[]; neighbors: number[][] }

const SAME_POINT_DIST = 0.01;

export function buildRoadGraph(layout: PlanetLayout, surface: Surface): RoadGraph {
  // 1. 길의 모든 점을 임시 노드로
  const pts: { pos: Vec3; road: number; width: number }[] = [];
  const seq: number[][] = []; // 길마다 점 번호 순서
  layout.roads.forEach((road, ri) => {
    const ids: number[] = [];
    for (const [lat, lon] of road.points) {
      ids.push(pts.length);
      pts.push({ pos: surface.snapToGround(latLonToDir(lat, lon), 0), road: ri, width: road.width });
    }
    seq.push(ids);
  });

  // 2. 가까운 점끼리 합치기 (다른 길은 max(width) 이내, 같은 길은 같은 자리일 때만 — 닫힌 고리)
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i]!, b = pts[j]!;
      const d = surface.distance(a.pos, b.pos);
      const limit = a.road === b.road ? SAME_POINT_DIST : Math.max(a.width, b.width);
      if (d <= limit) parent[find(i)] = find(j);
    }
  }

  // 3. 대표 점으로 노드 번호 매기기
  const nodeOf = new Map<number, number>();
  const nodes: Vec3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const root = find(i);
    if (!nodeOf.has(root)) { nodeOf.set(root, nodes.length); nodes.push(pts[root]!.pos); }
  }

  // 4. 같은 길의 이웃 점끼리 연결
  const sets: Set<number>[] = nodes.map(() => new Set<number>());
  for (const ids of seq) {
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = nodeOf.get(find(ids[k]!))!;
      const b = nodeOf.get(find(ids[k + 1]!))!;
      if (a === b) continue;
      sets[a]!.add(b);
      sets[b]!.add(a);
    }
  }
  return { nodes, neighbors: sets.map(s => [...s]) };
}

export function nearestNode(g: RoadGraph, p: Vec3, surface: Surface): number {
  let best = 0;
  let bestDist = Infinity;
  g.nodes.forEach((n, i) => {
    const d = surface.distance(n, p);
    if (d < bestDist) { bestDist = d; best = i; }
  });
  return best;
}
