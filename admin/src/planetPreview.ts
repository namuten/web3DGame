import * as THREE from 'three';
import { parseLayout, createPlanetSurface, latLonToDir } from './surface';
import type { Vec3 } from './surface';

const v3 = (v: Vec3) => new THREE.Vector3(v.x, v.y, v.z);

/** 행성 맵 3D 미리보기. layout이 잘못되면 오류 목록을 글로 보여 준다. */
export const renderPlanetPreview = (
  container: HTMLElement,
  planetRadius: number,
  layout: unknown,
): { dispose(): void } => {
  container.innerHTML = '';
  const parsed = parseLayout(layout);
  if (!parsed.ok) {
    const box = document.createElement('div');
    box.className = 'p-4 text-xs text-error font-semibold overflow-auto h-full';
    box.innerHTML = '<p class="mb-2">레이아웃을 그릴 수 없습니다</p>';
    const ul = document.createElement('ul');
    ul.className = 'list-disc pl-4 space-y-1';
    parsed.errors.slice(0, 20).forEach(e => {
      const li = document.createElement('li');
      li.textContent = e;
      ul.appendChild(li);
    });
    box.appendChild(ul);
    container.appendChild(box);
    return { dispose() { container.innerHTML = ''; } };
  }

  const lay = parsed.layout;
  const R = planetRadius;
  const surface = createPlanetSurface(R, lay);

  const canvas = document.createElement('canvas');
  canvas.className = 'w-full h-full outline-none';
  container.appendChild(canvas);
  const w = container.clientWidth || 400;
  const h = container.clientHeight || w;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1020');
  const camera = new THREE.PerspectiveCamera(45, w / h, 1, R * 10);
  let dist = R * 3;
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(R * 2, R * 2, R * 2);
  scene.add(sun);

  const world = new THREE.Group();
  scene.add(world);

  // 땅: 정이십면체를 지형 높이만큼 밀고 높이별로 색을 칠한다
  const geo = new THREE.IcosahedronGeometry(1, 32);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const sea = lay.seaLevel;
  const range = Math.max(1, ...lay.terrain.map(t => ('height' in t ? t.height : 0)));
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const d = { x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) };
    const g = surface.groundHeight(d);
    pos.setXYZ(i, d.x * g, d.y * g, d.z * g);
    const rel = g - R;
    if (rel < sea) tmp.set('#d8c690');
    else tmp.set('#4f9a3c').lerp(new THREE.Color('#e8e8e8'), Math.min(1, Math.max(0, (rel - sea) / range)));
    colors.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  world.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true })));

  // 물
  world.add(new THREE.Mesh(
    new THREE.SphereGeometry(R + sea, 48, 32),
    new THREE.MeshStandardMaterial({ color: '#3a7bd5', transparent: true, opacity: 0.6, roughness: 0.3 }),
  ));

  // 건물: 로컬 y=위, -z=heading 방향(북쪽에서 동쪽으로 회전), x=cross(forward, up)
  const bMat = new THREE.MeshStandardMaterial({ color: '#d9c2a3', roughness: 0.9 });
  lay.buildings.forEach(b => {
    const base = surface.snapToGround(vec(latLonToDir(b.lat, b.lon), R));
    const { forward: north, right: east, up } = surface.tangentBasis(base);
    const fwd = v3(north).multiplyScalar(Math.cos(b.heading)).addScaledVector(v3(east), Math.sin(b.heading));
    const upV = v3(up);
    const xAxis = new THREE.Vector3().crossVectors(fwd, upV).normalize();
    const m = new THREE.Matrix4().makeBasis(xAxis, upV, fwd.clone().negate());
    m.setPosition(v3(base));
    b.chunks.forEach(c => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(c.size[0], c.size[1], c.size[2]), bMat);
      mesh.applyMatrix4(m);
      const local = new THREE.Vector3(c.offset[0], c.offset[1] + c.size[1] / 2, c.offset[2]).applyMatrix4(m);
      mesh.position.copy(local);
      world.add(mesh);
    });
  });

  // 길
  lay.roads.forEach(r => {
    const pts = r.points.map(([la, lo]) => v3(surface.snapToGround(vec(latLonToDir(la, lo), R), 0.8)));
    if (pts.length < 2) return;
    world.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: '#f2e6c8' }),
    ));
  });

  // 스폰 지점: 플레이어 파랑, 보스 빨강, 주민 회색
  const spawnDefs: Array<['players' | 'boss' | 'residents', string, number]> = [
    ['players', '#2f7bff', 4], ['boss', '#ff3b30', 6], ['residents', '#9a9a9a', 2.5],
  ];
  spawnDefs.forEach(([kind, color, size]) => {
    const mat = new THREE.MeshBasicMaterial({ color });
    surface.spawnPoints(kind).forEach(p => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), mat);
      s.position.copy(v3(p));
      world.add(s);
    });
  });

  // 드래그로 돌리고 휠로 확대
  let dragging = false, px = 0, py = 0;
  const onDown = (e: MouseEvent) => { dragging = true; px = e.clientX; py = e.clientY; };
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    world.rotation.y += (e.clientX - px) * 0.008;
    world.rotation.x = Math.max(-1.5, Math.min(1.5, world.rotation.x + (e.clientY - py) * 0.008));
    px = e.clientX; py = e.clientY;
  };
  const onUp = () => { dragging = false; };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    dist = Math.min(R * 6, Math.max(R * 1.3, dist * (e.deltaY > 0 ? 1.1 : 0.9)));
  };
  canvas.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  let anim = 0;
  const loop = () => {
    anim = requestAnimationFrame(loop);
    camera.position.set(0, 0, dist);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  };
  loop();

  return {
    dispose() {
      cancelAnimationFrame(anim);
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      geo.dispose();
      renderer.dispose();
      container.innerHTML = '';
    },
  };
};

const vec = (d: Vec3, s: number): Vec3 => ({ x: d.x * s, y: d.y * s, z: d.z * s });
