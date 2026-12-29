import { createSurface } from '../../src/surface/index.js';

const R = 400;
export const M = 180 / Math.PI / R;
export const layoutWithRoads: any = {
  version: 1, seaLevel: -2, terrain: [], zones: [], buildings: [], props: [],
  roads: [
    { id: 'main', width: 4, points: [[0, 0], [0, 20 * M], [0, 40 * M]] },          // 동쪽으로 40m
    { id: 'branch', width: 4, points: [[0, 20 * M], [20 * M, 20 * M]] },            // 가운데에서 북쪽으로 갈라짐
  ],
  spawns: { players: [[0, 0]], boss: [], residents: [[0, 0]] }, residents: { count: 3, fightBackRatio: 0.5 },
};
export const surface = createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: R, layout: layoutWithRoads });

