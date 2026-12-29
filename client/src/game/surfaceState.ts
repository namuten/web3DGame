import * as THREE from 'three';
import { createSurface } from '../surface';
import type { Surface, Vec3 } from '../surface';
import type { MapConfig } from '../types/map';

// 맵에 들어가기 전에 쓰는 기본 평면
const defaultSurface: Surface = createSurface({ floorSize: 400, playZone: 80, seed: 42 });
let currentSurface: Surface = defaultSurface;

/** 맵 설정으로 지면 규칙을 만든다. initWorld 맨 앞에서 부른다. */
export function setSurfaceFromConfig(config: MapConfig): void {
  currentSurface = createSurface({
    shape: config.shape,
    floorSize: config.floorSize,
    playZone: config.playZone,
    seed: config.seed,
    planetRadius: config.planetRadius,
    layout: config.layout,
  });
}

export function getSurface(): Surface {
  return currentSurface;
}

export function toVec3(v: THREE.Vector3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function toThree(p: Vec3, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
  return out.set(p.x, p.y, p.z);
}
