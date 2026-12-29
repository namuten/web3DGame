import { createFlatSurface } from './flat.js';
import { createPlanetSurface } from './planet.js';
import { parseLayout } from './layout.js';
import type { Surface, SurfaceConfig } from './types.js';

export * from './vec.js';
export * from './types.js';
export * from './latlon.js';
export * from './layout.js';
export { terrainHeight, groundRect, footprintRadius } from './terrain.js';
export * from './buildingZone.js';
export * from './colliders.js';
export { createFlatSurface } from './flat.js';
export { createPlanetSurface } from './planet.js';

const warned = new Set<string>();
function warnOnce(reason: string) {
  if (warned.has(reason)) return;
  warned.add(reason);
  console.warn(`[surface] planet 맵을 쓸 수 없어 flat으로 동작합니다: ${reason}`);
}

/** 맵 설정으로 Surface를 만든다. planet 설정이 올바르지 않으면 flat으로 떨어진다. */
export function createSurface(config: SurfaceConfig): Surface {
  if (config.shape === 'planet') {
    const radius = Number(config.planetRadius);
    if (!(radius >= 300)) {
      warnOnce('planetRadius가 300 미만이거나 없음');
    } else {
      const parsed = parseLayout(config.layout);
      if (parsed.ok) return createPlanetSurface(radius, parsed.layout);
      warnOnce(`layout 오류: ${parsed.errors.slice(0, 3).join('; ')}`);
    }
  }
  return createFlatSurface(config);
}
