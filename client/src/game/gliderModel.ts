import * as THREE from 'three';

// 패러글라이더 모양: 머리 위 둥근 천과 어깨로 이어지는 줄. 캐릭터 모델의 로컬 좌표(발 = 0, 키 약 2.5).
// 총알 레이캐스트가 천에 막히거나 던지지 않도록 모든 메시의 raycast를 끈다.

const CANOPY_Y = 4.2;      // 천 가운데 높이
const CANOPY_R = 2.2;      // 천 반지름
const SHOULDER_Y = 1.9;    // 줄이 닿는 어깨 높이

const noRaycast = (o: THREE.Object3D): void => { o.raycast = () => {}; };

export function createGliderMesh(color: THREE.ColorRepresentation): THREE.Group {
  const group = new THREE.Group();
  group.userData.glider = true;

  // 천: 납작한 반구 (앞뒤로 조금 길게)
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }),
  );
  canopy.scale.set(CANOPY_R, 0.7, CANOPY_R * 1.25);
  canopy.position.y = CANOPY_Y - 0.35;
  canopy.castShadow = true;
  noRaycast(canopy);
  group.add(canopy);

  // 줄: 천 가장자리 네 점 → 어깨
  const pts: number[] = [];
  const edge: [number, number][] = [[1, 0.2], [-1, 0.2], [0.7, -0.9], [-0.7, -0.9]];
  for (const [ex, ez] of edge) {
    pts.push(ex * CANOPY_R * 0.85, CANOPY_Y - 0.35, ez * CANOPY_R * 1.25 * 0.85, ex * 0.25, SHOULDER_Y, ez * 0.1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf5f5f5 }));
  noRaycast(lines);
  group.add(lines);

  noRaycast(group);
  return group;
}

/** 글라이더를 모델에서 떼고 geometry·재질을 정리한다. 이미 뗀 것을 또 불러도 안전하다. */
export function disposeGliderMesh(g: THREE.Group): void {
  if (g.userData.disposed) return;
  g.userData.disposed = true;
  g.parent?.remove(g);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
}
