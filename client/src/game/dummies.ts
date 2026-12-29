import * as THREE from 'three';
import { scene } from '../engine/scene';
import { getSurface, toThree } from './surfaceState';
import type { DummyStateEvent } from '../network/socket';

// 연습장 허수아비: 서버가 위치를 주기적으로 방송하고, 클라이언트는 부드럽게 따라간다.
interface DummyView {
  mesh: THREE.Group;
  target: THREE.Vector3;
}

const dummies = new Map<string, DummyView>();
const FOLLOW_SPEED = 12; // 클수록 서버 위치를 빨리 따라감

const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.9 });
const strawMat = new THREE.MeshStandardMaterial({ color: 0xe8c872, roughness: 1 });
const clothMat = new THREE.MeshStandardMaterial({ color: 0xb04a3a, roughness: 0.8 });

const createDummyMesh = (id: string): THREE.Group => {
  const group = new THREE.Group();

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.4, 8), woodMat);
  post.position.y = 1.2;
  const arms = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.8, 8), woodMat);
  arms.rotation.z = Math.PI / 2;
  arms.position.y = 1.7;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.4), clothMat);
  body.position.y = 1.45;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 12), strawMat);
  head.position.y = 2.35;

  for (const m of [post, arms, body, head]) {
    m.castShadow = true;
    group.add(m);
  }
  group.userData = { dummyId: id };
  return group;
};

const groundPos = (p: { x: number; z: number }): THREE.Vector3 =>
  toThree(getSurface().snapToGround({ x: p.x, y: 0, z: p.z }));

export const setDummyState = (ev: DummyStateEvent): void => {
  const seen = new Set<string>();
  for (const d of ev.dummies) {
    seen.add(d.id);
    const target = groundPos(d.position);
    const view = dummies.get(d.id);
    if (view) {
      view.target.copy(target);
    } else {
      const mesh = createDummyMesh(d.id);
      mesh.position.copy(target);
      scene.add(mesh);
      dummies.set(d.id, { mesh, target });
    }
  }
  for (const [id, view] of dummies) {
    if (!seen.has(id)) {
      scene.remove(view.mesh);
      dummies.delete(id);
    }
  }
};

export const getDummyMeshes = (): THREE.Object3D[] => [...dummies.values()].map(v => v.mesh);

export const updateDummies = (dt: number): void => {
  const t = Math.min(1, FOLLOW_SPEED * dt);
  for (const view of dummies.values()) view.mesh.position.lerp(view.target, t);
};

export const clearDummies = (): void => {
  for (const view of dummies.values()) {
    scene.remove(view.mesh);
    // 재질(woodMat 등)은 모든 허수아비가 공유하므로 geometry만 정리한다
    view.mesh.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
  dummies.clear();
};
