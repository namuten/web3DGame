import { test, expect } from 'vitest';
import { buildRoadGraph, nearestNode } from '../src/game/roadGraph.js';

import { layoutWithRoads, surface, M } from './fixtures/roadLayout.js';

test('graph merges junction and connects consecutive points', () => {
  const g = buildRoadGraph(layoutWithRoads, surface);
  expect(g.nodes).toHaveLength(4);                 // main 3점 + branch 끝점 (교차점은 합쳐짐)
  const junction = nearestNode(g, g.nodes[1]!, surface);
  expect(g.neighbors[junction]).toHaveLength(3);
  const end = nearestNode(g, surface.snapToGround({ x: 0, y: 0, z: 400 }, 0), surface);
  expect(g.neighbors[end]).toHaveLength(1);
});
test('closed loop road joins its first and last point', () => {
  const loop: any = { ...layoutWithRoads, roads: [{ id: 'ring', width: 4, points: [[0, 0], [0, 10 * M], [10 * M, 10 * M], [0, 0]] }] };
  const g = buildRoadGraph(loop, surface);
  expect(g.nodes).toHaveLength(3);
  expect(g.neighbors.every(n => n.length === 2)).toBe(true);
});
