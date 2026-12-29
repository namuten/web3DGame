import { createPlanetSurface, vec, latLonToDir } from '../../src/surface/index.js';
import type { Building } from '../../src/surface/index.js';

const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);

/** 건물 로컬 (x, y, z)에 있는 월드 점 (건물이 lat0/lon0, heading 0일 때: x=동쪽, −z=북쪽) */
export function worldAt(bld: Building, x: number, y: number, z: number) {
  const c = surface.snapToGround(latLonToDir(bld.lat, bld.lon), 0);
  const { forward, right, up } = surface.tangentBasis(c);
  const h = (bld.heading * Math.PI) / 180;
  // buildingLocal의 역변환: lx = e cos h − n sin h, lz = −(n cos h + e sin h)
  const east = x * Math.cos(h) - z * Math.sin(h);
  const north = -z * Math.cos(h) - x * Math.sin(h);
  return vec.add(vec.add(vec.add(c, vec.scale(right, east)), vec.scale(forward, north)), vec.scale(up, y));
}

