import * as THREE from 'three';

// 맵을 바꿀 때 씬에서 뗀 오브젝트의 GPU 자원(geometry, 재질, 텍스처)을 정리한다.
// InstancedMesh의 geometry·재질은 여러 맵이 함께 쓰는 공유 자원이라 건드리지 않는다.

const disposeMaterial = (mat: THREE.Material): void => {
  for (const value of Object.values(mat)) {
    if (value instanceof THREE.Texture) value.dispose();
  }
  mat.dispose();
};

export function disposeTree(root: THREE.Object3D): void {
  root.parent?.remove(root);
  root.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) { o.dispose(); return; }
    if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points) {
      o.geometry.dispose();
      const m = o.material as THREE.Material | THREE.Material[];
      if (Array.isArray(m)) m.forEach(disposeMaterial); else disposeMaterial(m);
    }
    if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
    if (o instanceof THREE.DirectionalLight) o.shadow.dispose(); // map과 mapPass(둘 다 2048² 렌더 타깃)를 함께 정리
  });
}
