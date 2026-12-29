import * as THREE from 'three';
import { scene } from '../engine/scene';

// 높은 곳에서 착지할 때 나는 먼지. 피해는 없고 눈에 보이는 연출뿐이다.

interface Puff { mesh: THREE.Mesh; vel: THREE.Vector3; life: number }

const puffs: Puff[] = [];
const geo = new THREE.SphereGeometry(0.25, 8, 6);
const PUFF_LIFE = 0.5;

/** pos 둘레에 접평면으로 퍼지는 먼지 고리를 만든다. */
export function spawnLandingDust(pos: THREE.Vector3, up: THREE.Vector3): void {
  const a = new THREE.Vector3().crossVectors(up, Math.abs(up.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)).normalize();
  const b = new THREE.Vector3().crossVectors(up, a);
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2;
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe8e0d0, transparent: true, opacity: 0.7 }));
    mesh.position.copy(pos).addScaledVector(up, 0.2);
    scene.add(mesh);
    const vel = a.clone().multiplyScalar(Math.cos(ang) * 4).addScaledVector(b, Math.sin(ang) * 4).addScaledVector(up, 1.2);
    puffs.push({ mesh, vel, life: PUFF_LIFE });
  }
}

export function updateLandingDust(dt: number): void {
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i];
    p.life -= dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
      puffs.splice(i, 1);
      continue;
    }
    p.mesh.position.addScaledVector(p.vel, dt);
    p.vel.multiplyScalar(0.92);
    (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.7 * (p.life / PUFF_LIFE);
  }
}
