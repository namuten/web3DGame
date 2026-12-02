import * as THREE from 'three';
import { scene } from '../engine/scene';
import { showDamageText } from '../game/floatingText';

// 스킬 연출용 메쉬 생성/정리. 판정 로직은 runtime.ts에 있다.

export const createBallMesh = (color: string, radius: number): THREE.Mesh => {
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.8,
    transparent: true,
    opacity: 0.95,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 16), mat);
  scene.add(mesh);
  return mesh;
};

// 반지름 1짜리 구. scale로 크기를 키운다.
export const createBurstMesh = (color: string): THREE.Mesh => {
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat);
  mesh.scale.setScalar(0.01);
  scene.add(mesh);
  return mesh;
};

export const createZoneMesh = (color: string, radius: number): THREE.Group => {
  const group = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
  );
  disc.rotation.x = -Math.PI / 2;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.92, radius, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.01;
  group.add(disc, ring);
  scene.add(group);
  return group;
};

export const setOpacity = (obj: THREE.Object3D, factor: number): void => {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const mat = child.material as THREE.Material & { userData: { baseOpacity?: number } };
      if (mat.userData.baseOpacity === undefined) mat.userData.baseOpacity = mat.opacity;
      mat.opacity = mat.userData.baseOpacity * factor;
    }
  });
};

export const disposeObject = (obj: THREE.Object3D): void => {
  scene.remove(obj);
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) m.dispose();
    }
  });
};

const DAMAGE_COLOR = '#ff3333';
const HEAL_COLOR = '#33ff66';

/** 효과 숫자: 데미지는 빨강 "-n", 회복은 초록 "+n". */
export const showSkillNumber = (pos: THREE.Vector3, kind: 'damage' | 'heal', amount: number, offsetY = 3.5): void => {
  const n = Math.round(amount);
  if (n <= 0) return;
  if (kind === 'heal') showDamageText(pos, `+${n}`, HEAL_COLOR, offsetY);
  else showDamageText(pos, `-${n}`, DAMAGE_COLOR, offsetY);
};
