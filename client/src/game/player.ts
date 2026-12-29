import * as THREE from 'three';
import { scene } from '../engine/scene';
import { camera } from '../engine/camera';
import { worldCollidables, currentMapConfig } from './world';
import { getSurface, toVec3, toThree } from './surfaceState';
import { resolveOBB } from './collision';
import { LAUNCH_MS, launchStep } from './knockback';
import { nearbyOBBs } from './buildings';
import { spawnLandingDust, updateLandingDust } from './landingEffects';
import { otherPlayers } from '../network/players';
import { updatePartyMemberHP } from '../ui/partyUI';

import { createCharacterModel } from './characterModel';
import { fireBullet } from './bullets';
import { residentPositions } from './residents';
import { getDummyMeshes } from './dummies';
import { soundManager } from '../audio/soundManager';
import { canDeploy, glideVerticalVelocity, glideForwardSpeed } from './glider';
import { createGliderMesh, disposeGliderMesh } from './gliderModel';

// ─── 플레이어 메시 초기 세팅 (2톤 세라믹 캡슐 + 데이지 꽃) ──────────
export const playerMesh = new THREE.Group();

// 신형 캐릭터 모델 생성 (하부/상부 분리)
export const characterModel = createCharacterModel();
playerMesh.add(characterModel);

let localBodyColor: number = 0xffb7b2;
let localFlowerColor: number = 0xffb7b2; // 글라이더 천 색
export const getLocalBodyColor = () => localBodyColor;

export const setPlayerColor = (bodyColor: number, flowerColor: number, visorColor?: number, flowerType: string = 'daisy', visorType: string = 'normal') => {
  localBodyColor = bodyColor;
  localFlowerColor = flowerColor;
  if ((characterModel as any).setBodyColor) {
    (characterModel as any).setBodyColor(bodyColor);
  }
  if ((characterModel as any).setFlowerStyle) {
    (characterModel as any).setFlowerStyle(flowerType, flowerColor);
  } else if ((characterModel as any).setFlowerColor) {
    (characterModel as any).setFlowerColor(flowerColor);
  }
  if (visorColor !== undefined && (characterModel as any).setVisorStyle) {
    (characterModel as any).setVisorStyle(visorColor, visorType);
  } else if (visorColor !== undefined && (characterModel as any).setVisorColor) {
    (characterModel as any).setVisorColor(visorColor);
  }
};

// ─── 키보드 상태 ───────────────────────────────────────────────
const keys = {
  w: false, a: false, s: false, d: false,
  space: false,
  arrowLeft: false, arrowRight: false,
  arrowUp: false, arrowDown: false,
};

// ─── 궤도 카메라 (Spherical Orbit) 파라미터 ───────────────────
export let cameraTheta = Math.PI;
export let cameraPhi = Math.PI / 2.8;
const CAMERA_DIST = 14;
const CAMERA_DIST_GLIDE = 20;     // 활공 중에는 경치가 넓게 보이도록 뒤로 물러난다
let cameraDist = CAMERA_DIST;

// 카메라 회전 관성 변수
let thetaVelocity = 0;
let phiVelocity = 0;
const ROTATION_ACCEL = 10.0;   // 회전 가속도 (조금 더 빠르게)
const ROTATION_FRICTION = 0.90; // 마찰력 (조금 더 묵직하게)

// 우클릭 드래그 상태
let isRightMouseDown = false;

const PHI_MIN = 0.2; // 너무 밑에서 보지 못하게 상향
export const PHI_MAX = Math.PI / 2.3; // 지면 뚫기 방지 강화

// 카메라 보간 변수
const currentCameraPos = new THREE.Vector3(0, 4, 14);
const smoothLookAtPos = new THREE.Vector3(0, 1.5, 0);

// ─── 점프 & 중력 ──────────────────────────────────────────────
const GRAVITY = -25;
const JUMP_FORCE = 12;
let verticalVelocity = 0;
let isOnGround = true;

// ─── 글라이더 활공 (행성 맵에서만) ─────────────────────────────
let gliding = false;
let gliderMesh: THREE.Group | null = null;
const GLIDE_SIDE = 0.5; // A/D 옆 보정 세기 (앞으로 가는 속도에 대한 비율)

/** 조작 안내의 글라이더 설명은 행성 맵에서만 보인다 (평면 맵에서는 글라이더가 동작하지 않는다). */
export const setGliderHintVisible = (visible: boolean): void => {
  const el = document.getElementById('glider-hint');
  if (el) el.style.display = visible ? '' : 'none';
};

export const isGliding = (): boolean => gliding;

/** 활공을 펼치거나 접는다. 착지·HP 0·맵 전환·쓰러짐에서는 false로 부른다. */
export const setGliding = (on: boolean): void => {
  if (on === gliding) return;
  gliding = on;
  if (on) {
    gliderMesh = createGliderMesh(localFlowerColor);
    characterModel.add(gliderMesh);
    soundManager.startWind();
  } else {
    if (gliderMesh) disposeGliderMesh(gliderMesh);
    gliderMesh = null;
    soundManager.stopWind();
  }
};

/** 발 아래 땅 또는 바로 아래 건물 지붕까지의 높이 (글라이더를 펼칠 수 있는지 판단용) */
const heightAboveSupport = (): number => {
  const pos = playerMesh.position;
  const surface = getSurface();
  let h = pos.length() - surface.groundHeight(toVec3(pos));
  const rel = new THREE.Vector3();
  const inv = new THREE.Quaternion();
  for (const o of nearbyOBBs(pos, 20)) {
    if (!o.walkableTop) continue;
    // 상자 로컬 좌표로 옮겨, 발이 상자 윗면 위(가로로는 상자 안)에 있으면 윗면까지 높이를 잰다
    rel.copy(pos).sub(o.center).applyQuaternion(inv.copy(o.quat).invert());
    if (Math.abs(rel.x) > o.halfSize.x + PLAYER_BODY.radius || Math.abs(rel.z) > o.halfSize.z + PLAYER_BODY.radius) continue;
    const above = rel.y - o.halfSize.y;
    if (above >= -0.05 && above < h) h = above;
  }
  return h;
};

// ─── HP & HUD ────────────────────────────────────────────────
let hp = 100;
(window as any).debugSetHP = (val: number) => {
  hp = val;
  updateHPHUD();
};
let hpHUD: HTMLDivElement | null = null;

const updateHPHUD = () => {
  if (hpHUD) {
    hpHUD.innerText = `HP: ${Math.max(0, Math.round(hp))}`;
    hpHUD.style.width = `${Math.max(0, hp)}%`;
    if (hp < 30) hpHUD.style.backgroundColor = '#ff4d4d';
    else if (hp < 60) hpHUD.style.backgroundColor = '#ffd93d';
    else hpHUD.style.backgroundColor = '#6bcb77';
  }
  updatePartyMemberHP('local', hp);
};

// ─── 넉백 물리 ───────────────────────────────────────────────
const knockbackVelocity = new THREE.Vector3();
const KNOCKBACK_DECAY = 0.92;

// ─── 데미지 시각 효과 ──────────────────────────────────────────
let damageFlashTimer = 0;
const flashMaterial = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 2 });
let originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]> = new Map();

let currentUpperYaw = 0;
let currentUpperPitch = 0;
export const getUpperYaw = () => currentUpperYaw;
export const getUpperPitch = () => currentUpperPitch;
const UPPER_LERP_SPEED = 3.5;

// 꽃 스프링 물리 변수
let flowerSpringFwd = 0, flowerSpringFwdVel = 0;
let flowerSpringSide = 0, flowerSpringSideVel = 0;
const SPRING_K = 18;   // 탄성 (클수록 빠르게 복원)
const SPRING_D = 5.5;  // 감쇠 (클수록 빨리 멈춤)

// 모델 반동 물리 변수 (Scale Squash & Stretch)
let modelScaleY = 1.0;
let modelScaleYVel = 0;
const RECOIL_K = 220;  // 반동 탄성
const RECOIL_D = 12;   // 반동 감쇠

// 기 모으기 (Charge) 상태
let isCharging = false;
// 맵에 들어와 게임 루프가 돌기 전(캐릭터 선택·로비)에는 발사 입력을 무시한다
let gameInputEnabled = false;
export const setGameInputEnabled = (on: boolean) => { gameInputEnabled = on; };
let chargeAmount = 0;
const MAX_CHARGE_TIME = 1.2; // 1.2초면 풀강

// ─── 이동 속도 ────────────────────────────────────────────────
const BASE_SPEED = 12;
let _footstepTimer = 0;
const playerVelocity = new THREE.Vector3();
const targetRotation = new THREE.Quaternion();

// ─── 행성 이동 상태 ───────────────────────────────────────────
// 기준 프레임 운반: 접평면의 "기준 앞쪽(planetRef)"을 위치가 바뀔 때마다 같이 굴려 준다.
// 극점을 지나도 카메라·이동 방향이 튀지 않는다 (평면 맵에서는 쓰지 않는다).
const PLAYER_BODY = { radius: 0.45, height: 2.5 };
const STEP_UP = 0.6;
const planetRef = new THREE.Vector3();
let planetLastUp: THREE.Vector3 | null = null;
const planetBodyQuat = new THREE.Quaternion();
let planetBodyInit = false;
let shakeTimer = 0;
const SHAKE_TIME = 0.15;
let shakeAmp = 0.15;
/** 카메라를 잠깐 흔든다 (건물 붕괴 등). amp는 흔들림 크기(유닛). */
export const requestCameraShake = (amp: number): void => {
  if (amp <= 0) return;
  shakeAmp = Math.max(shakeTimer > 0 ? shakeAmp : 0, amp);
  shakeTimer = SHAKE_TIME * 2;
};

// up에 투영한 기준 앞쪽. 길이가 거의 0이면 null
const projectedRef = (up: THREE.Vector3): THREE.Vector3 | null => {
  const f = planetRef.clone().addScaledVector(up, -planetRef.dot(up));
  return f.lengthSq() < 1e-6 ? null : f.normalize();
};

const planetFrameAt = (pos: THREE.Vector3): { forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } => {
  const up = pos.clone().normalize();
  let forward = projectedRef(up);
  if (!forward) {
    forward = toThree(getSurface().tangentBasis(toVec3(pos)).forward);
    planetRef.copy(forward);
  }
  return { forward, right: new THREE.Vector3().crossVectors(forward, up), up };
};

// 위치가 바뀐 만큼(최단 호 회전) 기준 앞쪽도 같이 굴린 뒤 새 프레임을 돌려준다
const advancePlanetFrame = (pos: THREE.Vector3) => {
  // 행성 중심(원점) 근처에서는 위쪽을 정할 수 없다. 접속 직후 스폰 위치를 받기 전에 있을 수 있어 NaN이 퍼지지 않게 막는다.
  if (pos.lengthSq() < 1) return { forward: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };
  if (!Number.isFinite(planetRef.x + planetRef.y + planetRef.z)) { planetRef.set(0, 0, 0); planetLastUp = null; }
  const up = pos.clone().normalize();
  if (planetLastUp && planetRef.lengthSq() > 0) {
    planetRef.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(planetLastUp, up));
  }
  planetLastUp = up;
  const frame = planetFrameAt(pos);
  planetRef.copy(frame.forward);
  return frame;
};

// -- 충돌 감지 헬퍼 --
const playerBox = new THREE.Box3();
const obstacleBox = new THREE.Box3();

/** 
 * 특정 위치에서 충돌 여부 확인 
 */
const checkCollision = (position: THREE.Vector3): boolean => hitsWall(position) || collidesWithOtherPlayers(position);

const hitsWall = (position: THREE.Vector3): boolean => {
  // 벽/장애물 충돌 (AABB)
  // 플레이어의 바운딩 박스 설정 (캡슐 형태이므로 약간의 마진)
  // 박스 하단을 발바닥보다 0.25 올려서, 딛고 서 있는 면과 겹치지 않도록
  playerBox.setFromCenterAndSize(
    position.clone().add(new THREE.Vector3(0, 1.25, 0)),
    new THREE.Vector3(0.75, 1.5, 0.75)
  );

  for (const obj of worldCollidables) {
    if (obj instanceof THREE.Mesh) {
      // 윗면 지형은 충돌 제외 (탄환 용도)
      if (obj.userData && obj.userData.isFloor) continue;
      
      obstacleBox.setFromObject(obj);
      if (playerBox.intersectsBox(obstacleBox)) return true;
    }
  }
  return false;
};

// 주민·허수아비는 지나갈 수 없다. 이미 겹쳐 있을 때(상대가 걸어와 붙었을 때)는 멀어지는 쪽으로는 걸을 수 있게,
// "더 가까워지는 걸음"만 막는다 (그래야 붙잡혀서 못 움직이는 일이 없다). 보스 몸은 겹쳐야 처치 판정이 나서 막지 않는다.
const CREATURE_RADIUS = 0.9;
const blockedByCreatures = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
  const sq = CREATURE_RADIUS * CREATURE_RADIUS;
  for (const r of residentPositions()) {
    const dNew = to.distanceToSquared(r.pos);
    if (dNew < sq && dNew < from.distanceToSquared(r.pos)) return true;
  }
  for (const d of getDummyMeshes()) {
    const dNew = to.distanceToSquared(d.position);
    if (dNew < sq && dNew < from.distanceToSquared(d.position)) return true;
  }
  return false;
};

const collidesWithOtherPlayers = (position: THREE.Vector3): boolean => {
  for (const id in otherPlayers) {
    const other = otherPlayers[id];
    const distSq = position.distanceToSquared(other.position);
    // 두 플레이어 사이의 거리가 지름(1.0) 보다 작으면 충돌
    if (distSq < 0.9) return true; // 1.0 보다는 약간 여유를 줌
  }
  return false;
};

// ─── 보스에게 튕겨 나가기 ──────────────────────────────────────
// 걷기 속도(체력에 따라 느려짐)와 상관없이 정해진 거리를 가야 해서 별도 이동으로 만든다. 보스 몸은 막지 않는다.
let launch: { dir: THREE.Vector3; distance: number; elapsedMs: number } | null = null;

export const clearLaunch = (): void => { launch = null; };

// 튕길 때는 친구와 "더 가까워지는 걸음"만 막는다. 이미 붙어 있어도 빠져나오고, 친구 몸속에 내려서 갇히지 않는다
const launchBlocked = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
  for (const id in otherPlayers) {
    const other = otherPlayers[id].position;
    const dNew = to.distanceToSquared(other);
    if (dNew < 0.9 && dNew < from.distanceToSquared(other)) return true;
  }
  return blockedByCreatures(from, to);
};

// 걷기와 같은 충돌 처리를 0.3 유닛 이하로 쪼개서 거친다 (빠르게 날아도 벽을 뚫지 않게)
const updateLaunch = (deltaTime: number): void => {
  if (!launch) return;
  const surface = getSurface();
  const dtMs = deltaTime * 1000;
  const total = launchStep(launch.distance, launch.elapsedMs, dtMs);
  launch.elapsedMs += dtMs;
  const parts = Math.max(1, Math.ceil(total / 0.3));
  const step = total / parts;
  for (let i = 0; i < parts; i++) {
    const moved = surface.moveAlong(toVec3(playerMesh.position), toVec3(launch.dir), step);
    const cand = toThree(moved.pos);
    if (surface.kind === 'planet') {
      const res = resolveOBB(cand, cand.clone().normalize(), PLAYER_BODY, nearbyOBBs(cand, 20), STEP_UP);
      if (launchBlocked(playerMesh.position, res.pos)) break;
      playerMesh.position.copy(res.pos);
    } else {
      // 평면: 벽에 막히면 x, z 한 축씩 미끄러진다
      const pos = playerMesh.position;
      const free = (to: THREE.Vector3) => !hitsWall(to) && !launchBlocked(pos, to);
      if (free(cand)) pos.copy(cand);
      else {
        const onlyX = new THREE.Vector3(cand.x, pos.y, pos.z);
        if (free(onlyX)) pos.copy(onlyX);
        const onlyZ = new THREE.Vector3(pos.x, pos.y, cand.z);
        if (free(onlyZ)) pos.copy(onlyZ);
      }
    }
    launch.dir.copy(toThree(moved.dir));
  }
  if (launch.elapsedMs >= LAUNCH_MS) launch = null;
};

// ─── 초기화 ───────────────────────────────────────────────────
export const initPlayer = () => {
  scene.add(playerMesh);

  // 조작 안내 HUD
  const hint = document.createElement('div');
  hint.id = 'controls-hint';
  hint.style.cssText = `
    position: absolute; top: 20px; right: 20px;
    color: #333; font-family: 'Inter', sans-serif; font-size: 13px;
    background: rgba(255, 255, 255, 0.85); 
    backdrop-filter: blur(10px);
    padding: 12px 18px;
    border-radius: 12px; border: 1px solid rgba(0, 0, 0, 0.1);
    box-shadow: 0 4px 15px rgba(0,0,0,0.1);
    pointer-events: auto; line-height: 1.8;
    z-index: 1000;
  `;
  hint.innerHTML = `
    <b style="color:#000; font-size: 14px; display: block; margin-bottom: 8px; border-bottom: 1px solid #ddd;">CONTROLS</b>
    WASD &nbsp;&nbsp;: 이동<br>
    ↑↓←→ &nbsp;: 카메라 회전<br>
    Space : 점프<br>
    <span id="glider-hint" style="display:none;">
      공중에서 Space : 글라이더 펼치기/접기<br>
      활공 중 S : 감속, A/D : 방향 전환<br>
    </span>
    F / 클릭 : 발사<br>
    Enter : 채팅
    <div id="audio-controls-container" style="margin-top: 12px; padding-top: 8px; border-top: 1px dashed #ccc; display: flex; flex-direction: column; gap: 8px;">
      <div style="display: flex; align-items: center; justify-content: space-between;">
        <span>BGM Audio</span>
        <button id="bgm-toggle-btn" style="
          background: ${soundManager.isBGMEnabled() ? '#4da655' : '#888'};
          color: white; border: none; padding: 4px 10px; border-radius: 20px;
          font-size: 11px; font-weight: bold; cursor: pointer; transition: all 0.2s ease;
          box-shadow: 0 2px 5px rgba(0,0,0,0.2);
        ">
          ${soundManager.isBGMEnabled() ? 'ON' : 'OFF'}
        </button>
      </div>
      <div style="display: flex; align-items: center; justify-content: space-between;">
        <span>SFX Audio</span>
        <button id="sfx-toggle-btn" style="
          background: ${soundManager.isSFXEnabled() ? '#4da655' : '#888'};
          color: white; border: none; padding: 4px 10px; border-radius: 20px;
          font-size: 11px; font-weight: bold; cursor: pointer; transition: all 0.2s ease;
          box-shadow: 0 2px 5px rgba(0,0,0,0.2);
        ">
          ${soundManager.isSFXEnabled() ? 'ON' : 'OFF'}
        </button>
      </div>
      <div style="display: flex; align-items: center; justify-content: space-between;">
        <span>TTS Audio</span>
        <button id="tts-toggle-btn" style="
          background: ${soundManager.isTTSEnabled() ? '#4da655' : '#888'};
          color: white; border: none; padding: 4px 10px; border-radius: 20px;
          font-size: 11px; font-weight: bold; cursor: pointer; transition: all 0.2s ease;
          box-shadow: 0 2px 5px rgba(0,0,0,0.2);
        ">
          ${soundManager.isTTSEnabled() ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(hint);

  // BGM 토글 이벤트 핸들러
  const bgmBtn = hint.querySelector('#bgm-toggle-btn') as HTMLElement;
  if (bgmBtn) {
    bgmBtn.addEventListener('click', () => {
      const isEnabled = soundManager.toggleBGM();
      bgmBtn.style.background = isEnabled ? '#4da655' : '#888';
      bgmBtn.innerText = isEnabled ? 'ON' : 'OFF';
      bgmBtn.style.transform = 'scale(0.95)';
      setTimeout(() => { bgmBtn.style.transform = 'scale(1)'; }, 100);
    });
  }

  // SFX 토글 이벤트 핸들러
  const sfxBtn = hint.querySelector('#sfx-toggle-btn') as HTMLElement;
  if (sfxBtn) {
    sfxBtn.addEventListener('click', () => {
      const isEnabled = soundManager.toggleSFX();
      sfxBtn.style.background = isEnabled ? '#4da655' : '#888';
      sfxBtn.innerText = isEnabled ? 'ON' : 'OFF';
      sfxBtn.style.transform = 'scale(0.95)';
      setTimeout(() => { sfxBtn.style.transform = 'scale(1)'; }, 100);
      
      // 토글 리액션으로 짧은 소리 효과 (켜졌을 때만)
      if (isEnabled) soundManager.playJump();
    });
  }

  // TTS 토글 이벤트 핸들러
  const ttsBtn = hint.querySelector('#tts-toggle-btn') as HTMLElement;
  if (ttsBtn) {
    ttsBtn.addEventListener('click', () => {
      const isEnabled = soundManager.toggleTTS();
      ttsBtn.style.background = isEnabled ? '#4da655' : '#888';
      ttsBtn.innerText = isEnabled ? 'ON' : 'OFF';
      ttsBtn.style.transform = 'scale(0.95)';
      setTimeout(() => { ttsBtn.style.transform = 'scale(1)'; }, 100);
      
      // 토글 리액션으로 짧은 안내 음성 (켜졌을 때만)
      if (isEnabled) {
          import('../tts/tts').then(m => m.tts.speak("티티에스가 활성화되었습니다.", { voice: "유나", rate: 1.2 }));
      }
    });
  }

  // HP HUD 생성
  const hpContainer = document.createElement('div');
  hpContainer.style.cssText = `
    position: absolute; bottom: 30px; left: 50%;
    transform: translateX(-50%);
    width: 250px; height: 24px;
    background: rgba(0, 0, 0, 0.5);
    border: 2px solid #fff; border-radius: 12px;
    overflow: hidden;
  `;
  hpHUD = document.createElement('div');
  hpHUD.style.cssText = `
    width: 100%; height: 100%;
    background: #6bcb77;
    transition: width 0.3s ease, background-color 0.3s ease;
    display: flex; align-items: center; justify-content: center;
    color: white; font-weight: bold; font-family: sans-serif;
    font-size: 14px; text-shadow: 1px 1px 2px rgba(0,0,0,0.5);
  `;
  hpHUD.innerText = `HP: 100`;
  hpContainer.appendChild(hpHUD);
  document.body.appendChild(hpContainer);

  // 키 이벤트 등록
  window.addEventListener('keydown', (e) => {
    if (document.activeElement?.tagName === 'INPUT') return;

    if (e.code === 'KeyW') keys.w = true;
    if (e.code === 'KeyA') keys.a = true;
    if (e.code === 'KeyS') keys.s = true;
    if (e.code === 'KeyD') keys.d = true;
    if (e.code === 'ArrowLeft') keys.arrowLeft = true;
    if (e.code === 'ArrowRight') keys.arrowRight = true;
    if (e.code === 'ArrowUp') keys.arrowUp = true;
    if (e.code === 'ArrowDown') keys.arrowDown = true;

    if (hp > 0 && e.code === 'Space' && isOnGround) {
      verticalVelocity = JUMP_FORCE;
      isOnGround = false;
      modelScaleYVel = 1.5;
      soundManager.playJump();
      e.preventDefault();
    } else if (hp > 0 && e.code === 'Space' && !e.repeat && getSurface().kind === 'planet') {
      // 공중에서 Space: 활공 중이면 접고, 아니면 조건이 되면 펼친다
      if (gliding) setGliding(false);
      else if (!launch && canDeploy({ onGround: isOnGround, verticalVelocity, heightAboveSupport: heightAboveSupport(), hp })) setGliding(true);
      e.preventDefault();
    }

    if (e.code === 'KeyF') startCharge();
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW') keys.w = false;
    if (e.code === 'KeyA') keys.a = false;
    if (e.code === 'KeyS') keys.s = false;
    if (e.code === 'KeyD') keys.d = false;
    if (e.code === 'ArrowLeft') keys.arrowLeft = false;
    if (e.code === 'ArrowRight') keys.arrowRight = false;
    if (e.code === 'ArrowUp') keys.arrowUp = false;
    if (e.code === 'ArrowDown') keys.arrowDown = false;

    if (e.code === 'KeyF') releaseCharge();
  });

  // 기 모으기 관련 함수
  const startCharge = () => {
    if (hp > 0 && gameInputEnabled) isCharging = true;
  };
  const releaseCharge = () => {
    if (isCharging) {
      isCharging = false;
      const strength = Math.min(chargeAmount, 1.0);
      fireBullet(strength);
      if ((characterModel as any).triggerShoot) {
        (characterModel as any).triggerShoot(strength);
      }
      chargeAmount = 0;
      if ((characterModel as any).setChargeAmount) {
          (characterModel as any).setChargeAmount(0);
      }
    }
  };

  window.addEventListener('mousedown', (e) => {
    if (e.button === 2) {
      isRightMouseDown = true;
    }
    // 버튼·입력창 같은 UI를 누른 클릭은 발사로 이어지지 않게 한다
    const onUi = e.target instanceof Element && e.target.closest('button, input, textarea, select, a');
    if (e.button === 0 && document.activeElement?.tagName !== 'INPUT' && !onUi) startCharge();
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 2) {
      isRightMouseDown = false;
    }
    if (e.button === 0) releaseCharge();
  });

  window.addEventListener('mousemove', (e) => {
    if (isRightMouseDown) {
      // 마우스 감도 (임의 조정 가능)
      const sensitivity = 0.005;
      cameraTheta -= e.movementX * sensitivity;
      cameraPhi += e.movementY * sensitivity;
    }
  });

  // 우클릭 컨텍스트 메뉴 방지
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });
};

// 행성의 수직 이동: 높이는 중심에서의 거리(반경). 위쪽 = 중심에서 바깥쪽.
// 빠르게 떨어져도 땅·건물 윗면을 뚫지 않도록 한 프레임을 0.3 유닛 이하로 쪼개서 반경을 비교한다.
const updatePlanetVertical = (dt: number): void => {
  const surface = getSurface();
  const pos = playerMesh.position;

  // 걷는 중에는 땅·계단에 붙어 다닌다 (내리막에서 떠다니지 않게)
  if (isOnGround && verticalVelocity <= 0) {
    const dir = pos.clone().normalize();
    const probe = dir.clone().multiplyScalar(pos.length() - 0.45);
    const res = resolveOBB(probe, dir, PLAYER_BODY, nearbyOBBs(probe, 20), STEP_UP);
    if (res.groundedOn) {
      pos.copy(res.pos);
    } else {
      const gap = pos.length() - surface.groundHeight(toVec3(pos));
      if (gap > 0 && gap <= 0.5) pos.copy(dir).multiplyScalar(pos.length() - gap);
    }
  }

  verticalVelocity = gliding ? glideVerticalVelocity(verticalVelocity, dt) : verticalVelocity + GRAVITY * dt;
  const dr = verticalVelocity * dt;
  const n = Math.max(1, Math.ceil(Math.abs(dr) / 0.3));
  let landed = false;
  for (let i = 0; i < n; i++) {
    const dir = pos.clone().normalize();
    const r = pos.length() + dr / n;
    pos.copy(dir).multiplyScalar(r);
    const res = resolveOBB(pos, dir, PLAYER_BODY, nearbyOBBs(pos, 20), STEP_UP);
    pos.copy(res.pos);
    if (verticalVelocity > 0 && pos.length() < r - 1e-4) verticalVelocity = 0; // 천장에 머리를 부딪힘
    const ground = surface.groundHeight(toVec3(pos));
    const onTop = res.groundedOn !== null && res.topHeight !== null;
    const support = onTop ? Math.max(ground, res.topHeight as number) : ground;
    if (verticalVelocity <= 0 && (onTop || pos.length() <= ground + 1e-4)) {
      const impact = -verticalVelocity;
      pos.copy(pos.clone().normalize()).multiplyScalar(support);
      if (!isOnGround) modelScaleYVel = -3.5;
      if (impact >= 8) {
        spawnLandingDust(pos, pos.clone().normalize());
        requestCameraShake(0.15);
      }
      verticalVelocity = 0;
      isOnGround = true;
      landed = true;
      setGliding(false); // 땅·지붕에 내려앉으면 접힌다
      break;
    }
  }
  if (!landed && verticalVelocity < -0.5) isOnGround = false;
};

// ─── 매 프레임 업데이트 ───────────────────────────────────────
export const updatePlayer = (deltaTime: number) => {
  // -- 데미지 이펙트 타이머 업데이트 --
  if (damageFlashTimer > 0) {
    damageFlashTimer -= deltaTime;
    if (damageFlashTimer <= 0) {
      // 원래 머티리얼로 복구
      playerMesh.traverse((child) => {
        if (child instanceof THREE.Mesh && originalMaterials.has(child)) {
          child.material = originalMaterials.get(child)!;
        }
      });
    }
  }

  // -- 카메라 회전 가속도 적용 (관성 시스템) --
  if (keys.arrowLeft) thetaVelocity += ROTATION_ACCEL * deltaTime;
  if (keys.arrowRight) thetaVelocity -= ROTATION_ACCEL * deltaTime;
  if (keys.arrowUp) phiVelocity -= ROTATION_ACCEL * deltaTime;
  if (keys.arrowDown) phiVelocity += ROTATION_ACCEL * deltaTime;

  // 값 갱신
  cameraTheta += thetaVelocity * deltaTime;
  cameraPhi += phiVelocity * deltaTime;

  // 마찰력 적용 (자연스럽게 감속)
  thetaVelocity *= ROTATION_FRICTION;
  phiVelocity *= ROTATION_FRICTION;

  // 범위 제한
  cameraPhi = Math.max(PHI_MIN, Math.min(PHI_MAX, cameraPhi));

  // -- 카메라의 현재 수평 방향 벡터 계산 --
  // cameraTheta 기준으로 카메라가 바라보는 수평 방향 (플레이어 → 카메라 반대 = 플레이어 전방)
  // 접평면 축(앞·오른쪽·위) 위에서 cameraTheta만큼 돌린다. 평면에서는 기존 (-sinθ,0,-cosθ) / (cosθ,0,-sinθ)와 같다.
  const surface = getSurface();
  const isPlanet = surface.kind === 'planet';
  let baseFwd: THREE.Vector3, baseRight: THREE.Vector3, up: THREE.Vector3;
  if (isPlanet) {
    ({ forward: baseFwd, right: baseRight, up } = advancePlanetFrame(playerMesh.position));
  } else {
    const basis = surface.tangentBasis(toVec3(playerMesh.position));
    baseFwd = toThree(basis.forward);
    baseRight = toThree(basis.right);
    up = toThree(basis.up);
  }
  const sinT = Math.sin(cameraTheta);
  const cosT = Math.cos(cameraTheta);
  const camHorizontalForward = baseFwd.clone().multiplyScalar(cosT).addScaledVector(baseRight, -sinT);
  const camHorizontalRight = baseRight.clone().multiplyScalar(cosT).addScaledVector(baseFwd, sinT);

  // -- WASD 이동 (카메라 수평 방향 기준) --
  playerVelocity.set(0, 0, 0);

  // HP가 0이면 이동 차단 (시선 회전만 가능)
  if (gliding && isPlanet && hp > 0) {
    // 활공: 앞으로 자동 비행, A/D는 옆 보정 (S는 아래에서 속도를 줄인다)
    playerVelocity.copy(camHorizontalForward);
    if (keys.a) playerVelocity.addScaledVector(camHorizontalRight, -GLIDE_SIDE);
    if (keys.d) playerVelocity.addScaledVector(camHorizontalRight, GLIDE_SIDE);
  } else if (hp > 0) {
    if (keys.w) playerVelocity.add(camHorizontalForward);
    if (keys.s) playerVelocity.sub(camHorizontalForward);
    if (keys.a) playerVelocity.sub(camHorizontalRight);
    if (keys.d) playerVelocity.add(camHorizontalRight);
  }

  // 튕겨 나가는 동안에는 입력과 약한 넉백으로 움직이지 않는다
  if (launch) {
    playerVelocity.set(0, 0, 0);
    knockbackVelocity.set(0, 0, 0);
  }

  // -- 넉백 처리 및 최종 속력 계산 --
  if (knockbackVelocity.lengthSq() > 0.01) {
    playerVelocity.add(knockbackVelocity);
    knockbackVelocity.multiplyScalar(KNOCKBACK_DECAY);
  } else {
    knockbackVelocity.set(0, 0, 0);
  }

  // -- 캐릭터 회전 (항상 카메라의 수평 정면을 바라보도록 고정) --
  // 이를 통해 'S'키를 눌러 뒤로 갈 때 몸을 돌리지 않고 뒷걸음질(뒷모습 유지)을 치게 됩니다.
  // 기본 모델은 접평면의 -forward(평면에서 +z)를 향한다. up 축 기준 각도로 돌린다.
  const lookAtAngle = Math.atan2(camHorizontalForward.dot(baseRight), -camHorizontalForward.dot(baseFwd));
  if (isPlanet) {
    // 몸의 y축을 up에, 앞(+z)을 카메라 정면에 맞춘 자세
    targetRotation.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, camHorizontalForward), up, camHorizontalForward),
    );
    if (!planetBodyInit) { planetBodyQuat.copy(targetRotation); planetBodyInit = true; }
    planetBodyQuat.slerp(targetRotation, Math.min(10 * deltaTime, 1.0));
  } else {
    targetRotation.setFromAxisAngle(up, lookAtAngle);
    playerMesh.quaternion.slerp(targetRotation, Math.min(10 * deltaTime, 1.0));
  }

  if (playerVelocity.lengthSq() > 0) {
    playerVelocity.normalize();

    // 걸음 소리 (0.35초 간격)
    _footstepTimer -= deltaTime;
    if (_footstepTimer <= 0 && isOnGround) {
      soundManager.playFootstep();
      _footstepTimer = 0.35;
    }

    // HP에 따른 동적 속도 계산 (HP 100 = 100%, HP 50 = 50%)
    const slowMul = Date.now() < slowUntil ? 0.5 : 1;
    const currentSpeed = gliding ? glideForwardSpeed(keys.s, slowMul) : BASE_SPEED * (hp / 100) * slowMul;

    if (isPlanet) {
      // 행성: 접평면 위로 대원을 따라 이동하고, 건물 상자는 밀어내기로 처리한다 (밀어내기가 곧 벽 슬라이딩)
      const moveStepP = playerVelocity.clone().multiplyScalar(currentSpeed * deltaTime);
      const tangentStep = moveStepP.addScaledVector(up, -moveStepP.dot(up));
      const stepLen = tangentStep.length();
      if (stepLen > 1e-6) {
        // 프레임이 길어져도 계단·벽을 건너뛰지 않도록 0.3 유닛 이하로 쪼개서 옮긴다
        const parts = Math.max(1, Math.ceil(stepLen / 0.3));
        let dirNow = tangentStep.clone().normalize();
        for (let i = 0; i < parts; i++) {
          const moved = surface.moveAlong(toVec3(playerMesh.position), toVec3(dirNow), stepLen / parts);
          const cand = toThree(moved.pos);
          const upNow = cand.clone().normalize();
          const res = resolveOBB(cand, upNow, PLAYER_BODY, nearbyOBBs(cand, 20), STEP_UP);
          if (collidesWithOtherPlayers(res.pos) || blockedByCreatures(playerMesh.position, res.pos)) break;
          playerMesh.position.copy(res.pos);
          dirNow = toThree(moved.dir);
        }
      }
    } else {
      // 이동 위치 계산 및 충돌 처리 (슬라이딩 로직)
      const moveStep = playerVelocity.clone().multiplyScalar(currentSpeed * deltaTime);

      // 1. 앞·오른쪽 동시 이동 시도
      const testPosAll = playerMesh.position.clone().add(moveStep);
      if (!checkCollision(testPosAll) && !blockedByCreatures(playerMesh.position, testPosAll)) {
        playerMesh.position.copy(testPosAll);
      } else {
        // 2. 오른쪽 축만 이동 시도 (벽 타고 미끄러지기)
        const testPosX = playerMesh.position.clone().addScaledVector(baseRight, moveStep.dot(baseRight));
        if (!checkCollision(testPosX) && !blockedByCreatures(playerMesh.position, testPosX)) {
          playerMesh.position.copy(testPosX);
        }

        // 3. 앞 축만 이동 시도
        const testPosZ = playerMesh.position.clone().addScaledVector(baseFwd, moveStep.dot(baseFwd));
        if (!checkCollision(testPosZ) && !blockedByCreatures(playerMesh.position, testPosZ)) {
          playerMesh.position.copy(testPosZ);
        }
      }
    }
  }

  updateLaunch(deltaTime);

  // -- 맵 경계 제한 (Clamp Position) --
  // (keepInside는 여유 간격이 없어서, 평면에서는 기존처럼 0.5 안쪽까지만 허용한다)
  if (currentMapConfig && surface.kind === 'flat') {
    const halfSize = currentMapConfig.floorSize / 2;
    const margin = 0.5;
    playerMesh.position.x = THREE.MathUtils.clamp(playerMesh.position.x, -halfSize + margin, halfSize - margin);
    playerMesh.position.z = THREE.MathUtils.clamp(playerMesh.position.z, -halfSize + margin, halfSize - margin);
  }

  // -- 수직 이동 (중력 + 점프 + 장애물 착지) --
  if (isPlanet) {
    updatePlanetVertical(deltaTime);
  } else {
    verticalVelocity += GRAVITY * deltaTime;
    const newY = playerMesh.position.y + verticalVelocity * deltaTime;

    // 현재 위치의 지면 높이 계산
    const currentGroundY = surface.groundHeight(toVec3(playerMesh.position));

    if (newY <= currentGroundY) {
      // 바닥 착지
      if (!isOnGround) {
        modelScaleYVel = -3.5;
      }
      playerMesh.position.y = currentGroundY;
      verticalVelocity = 0;
      isOnGround = true;
    } else {
      const px = playerMesh.position.x;
      const pz = playerMesh.position.z;
      const halfW = 0.38;
      const prevBottom = playerMesh.position.y + 0.1;
      const prevTop = playerMesh.position.y + 1.9;
      const newBottom = newY + 0.1;
      const newTop = newY + 1.9;

      let blocked = false;

      for (const obj of worldCollidables) {
        if (!(obj instanceof THREE.Mesh)) continue;
        if (obj.userData && obj.userData.isFloor) continue;
        obstacleBox.setFromObject(obj);

        // XZ 범위 밖이면 스킵
        if (px + halfW <= obstacleBox.min.x || px - halfW >= obstacleBox.max.x) continue;
        if (pz + halfW <= obstacleBox.min.z || pz - halfW >= obstacleBox.max.z) continue;

        if (verticalVelocity <= 0) {
          // 낙하 중: 장애물 위면에 착지
          if (prevBottom >= obstacleBox.max.y - 0.05 && newBottom <= obstacleBox.max.y) {
            playerMesh.position.y = obstacleBox.max.y - 0.1;
            verticalVelocity = 0;
            isOnGround = true;
            blocked = true;
            break;
          }
        } else {
          // 점프 중: 장애물 아랫면에 머리 충돌
          if (prevTop <= obstacleBox.min.y + 0.05 && newTop >= obstacleBox.min.y) {
            verticalVelocity = 0;
            blocked = true;
            break;
          }
        }
      }

      if (!blocked) {
        playerMesh.position.y = newY;
        // 공중에 뜬 경우 isOnGround 해제 (장애물 위에서 걸어나갔을 때)
        if (verticalVelocity < -0.5) isOnGround = false;
      }
    }
  }

  // -- 궤도 카메라 위치 계산 (구면 좌표 → 데카르트 좌표) --
  // 수평 성분은 플레이어 전방의 반대쪽, 수직 성분은 up 방향
  cameraDist += ((gliding ? CAMERA_DIST_GLIDE : CAMERA_DIST) - cameraDist) * (1 - Math.exp(-deltaTime / 0.2)); // 약 0.5초에 걸쳐 거리 변경
  const camOffset = camHorizontalForward.clone().multiplyScalar(-cameraDist * Math.sin(cameraPhi))
    .addScaledVector(up, cameraDist * Math.cos(cameraPhi));
  const idealCameraPos = playerMesh.position.clone().add(camOffset);

  // 부드럽게 보간
  currentCameraPos.lerp(idealCameraPos, Math.min(7 * deltaTime, 1.0));
  camera.position.copy(currentCameraPos);
  // 착지 때 약한 카메라 흔들림 (행성에서 높은 곳에서 떨어졌을 때만)
  updateLandingDust(deltaTime);
  if (shakeTimer > 0) {
    shakeTimer -= deltaTime;
    const k = Math.max(0, Math.min(1, shakeTimer / SHAKE_TIME)) * shakeAmp;
    camera.position.addScaledVector(baseRight, (Math.random() - 0.5) * 2 * k).addScaledVector(up, (Math.random() - 0.5) * 2 * k);
  }

  // -- 꽃 스프링 물리 (이동 방향 반대로 쏠림) --
  // 이동 벡터를 캐릭터 로컬 좌표로 변환 (앞뒤/좌우)
  const movingFwd = playerVelocity.lengthSq() > 0
    ? playerVelocity.dot(camHorizontalForward)
    : 0;
  const movingSide = playerVelocity.lengthSq() > 0
    ? playerVelocity.dot(camHorizontalRight)
    : 0;

  // 목표: 이동 반대 방향으로 쏠림
  const targetFwd = -movingFwd * 0.9;
  const targetSide = movingSide * 0.6;

  // 스프링 공식: F = -k*(x - target) - d*v
  const forceFwd = (targetFwd - flowerSpringFwd) * SPRING_K - flowerSpringFwdVel * SPRING_D;
  const forceSide = (targetSide - flowerSpringSide) * SPRING_K - flowerSpringSideVel * SPRING_D;

  flowerSpringFwdVel += forceFwd * deltaTime;
  flowerSpringSideVel += forceSide * deltaTime;
  flowerSpringFwd += flowerSpringFwdVel * deltaTime;
  flowerSpringSide += flowerSpringSideVel * deltaTime;

  if ((characterModel as any).updateFlowerPhysics) {
    (characterModel as any).updateFlowerPhysics(flowerSpringFwd, flowerSpringSide, deltaTime);
  }

  // -- 모델 반동 물리 업데이트 (Scale Y) --
  const recoilAcc = (1.0 - modelScaleY) * RECOIL_K - modelScaleYVel * RECOIL_D;
  modelScaleYVel += recoilAcc * deltaTime;
  modelScaleY += modelScaleYVel * deltaTime;
  
  if ((characterModel as any).setVisualEffects) {
    // 바닥에 붙어 있도록 offsetY 조정 (1.0 - scaleY) * 모델높이/2
    const offsetY = (1.0 - modelScaleY) * 0.75; 
    (characterModel as any).setVisualEffects(modelScaleY, offsetY);
  }

  // 기 모으기 업데이트
  if (isCharging) {
    chargeAmount += deltaTime / MAX_CHARGE_TIME;
    if (chargeAmount > 1.0) chargeAmount = 1.0;
    if ((characterModel as any).setChargeAmount) {
      (characterModel as any).setChargeAmount(chargeAmount);
    }
  }

  // 카메라가 바라보는 방향과 캐릭터 몸체 방향 사이의 차이 계산
  const cameraYaw = cameraTheta - Math.PI;
  let bodyYaw: number;
  if (isPlanet) {
    // 몸의 앞(+z)이 기준 프레임에서 몇 도 돌아 있는지 (평면의 Euler y와 같은 의미)
    const bodyFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(planetBodyQuat);
    bodyYaw = Math.atan2(bodyFwd.dot(baseRight), -bodyFwd.dot(baseFwd));
  } else {
    bodyYaw = new THREE.Euler().setFromQuaternion(playerMesh.quaternion, 'YXZ').y;
  }
  let relativeYaw = cameraYaw - bodyYaw;

  // 각도 정규화 (-PI ~ PI)
  while (relativeYaw > Math.PI) relativeYaw -= Math.PI * 2;
  while (relativeYaw < -Math.PI) relativeYaw += Math.PI * 2;

  // 상체 회전 범위를 -70도 ~ 70도로 제한 (허리가 꼬이지 않게)
  const clampedYaw = Math.max(-Math.PI * 0.4, Math.min(Math.PI * 0.4, relativeYaw));
  
  // 상하 시선 (Pitch) 계산: cameraPhi가 작을수록(위에서 볼수록) 고개를 숙임
  // 기본 Phi = PI/2.8(약 1.12)
  const targetPitch = (cameraPhi - Math.PI / 2.8) * 0.7;

  // 부드럽게 보간 (Snap 방지)
  currentUpperYaw = THREE.MathUtils.lerp(currentUpperYaw, clampedYaw, Math.min(UPPER_LERP_SPEED * deltaTime, 1.0));
  currentUpperPitch = targetPitch; // 피치는 즉각적으로 반영해도 무방

  if ((characterModel as any).setUpperRotation) {
    (characterModel as any).setUpperRotation(currentUpperYaw, currentUpperPitch);
  }

  // -- HP 기반 시각 효과 (Shake/Tilt) --
  let tiltX = 0;
  let tiltZ = 0;
  if (hp <= 40 && hp > 0) {
    // 셰이크 강도: HP가 낮을수록 더 심하게 떰
    const shakeIntensity = (1 - hp / 40) * 0.05;
    tiltZ = Math.sin(performance.now() * 0.03) * shakeIntensity;
    tiltX = Math.cos(performance.now() * 0.02) * shakeIntensity;
  } else if (hp <= 0) {
    // 사망 시 옆으로 약간 기울어짐 (무력화된 느낌)
    tiltZ = Math.PI / 2.5;
  }
  if (isPlanet) {
    // 행성: 몸 자세(up 정렬) 위에 기울기를 곱한다
    playerMesh.quaternion.copy(planetBodyQuat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, 0, tiltZ)));
  } else {
    playerMesh.rotation.z = tiltZ;
    if (hp > 0) playerMesh.rotation.x = tiltX; // 쓰러졌을 때는 x를 건드리지 않는 기존 동작 유지
  }

  // 카메라가 플레이어를 부드럽게 주시
  camera.up.copy(up);
  const idealLookAt = playerMesh.position.clone().addScaledVector(up, 1.5);
  smoothLookAtPos.lerp(idealLookAt, Math.min(10 * deltaTime, 1.0));
  camera.lookAt(smoothLookAtPos);
};

// ─── 데미지 및 외부 상태 제어 API ──────────────────────────────
export const applyDamage = (newHP: number, direction?: THREE.Vector3, knockback?: number) => {
  const isDamage = newHP < hp;
  hp = newHP;
  updateHPHUD();

  if (hp <= 0) { setGliding(false); clearLaunch(); }
  if (isDamage) {
    if (hp <= 0) {
      soundManager.playDeath();
    } else {
      soundManager.playHit();
    }
    // 데미지를 입었을 때만 빨간색 깜빡임 효과
    damageFlashTimer = 0.15;
    originalMaterials.clear();
    playerMesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        originalMaterials.set(child, child.material);
        child.material = flashMaterial;
      }
    });

    if (knockback && direction && hp > 0) {
      // 보스 접촉: 땅을 따라 knockback 미터 튕겨 나간다
      setGliding(false);
      const dir = toThree(getSurface().project(toVec3(playerMesh.position), toVec3(direction)));
      // 방향이 위아래뿐이면 뒤로 물러난다
      if (dir.lengthSq() < 1e-6) dir.copy(getCameraFrame().forward).negate();
      launch = { dir: dir.normalize(), distance: knockback, elapsedMs: 0 };
    } else if (direction) {
      // 그 밖의 피해: 약한 넉백
      const upDir = toThree(getSurface().up(toVec3(playerMesh.position)));
      const kb = direction.clone().normalize().multiplyScalar(1.5); // 넉백 강도
      kb.addScaledVector(upDir, -kb.dot(upDir) + 0.5); // 접평면 방향으로 밀고, 약간 위로 뜨게
      knockbackVelocity.add(kb);
    }
  }
};

// ─── 커스텀 스킬 연동 API ─────────────────────────────────────
let slowUntil = 0;

export const isLocalAlive = (): boolean => hp > 0;

// cameraTheta로 만든 접평면 위의 정면(forward)과 위쪽(up). 총알·스킬 방향에 쓴다.
export const getCameraFrame = (): { forward: THREE.Vector3; up: THREE.Vector3 } => {
  const surface = getSurface();
  // 행성에서는 운반 중인 기준 프레임을, 평면에서는 고정 축을 쓴다
  const b = surface.kind === 'planet' ? planetFrameAt(playerMesh.position) : surface.tangentBasis(toVec3(playerMesh.position));
  const forward = toThree(b.forward).multiplyScalar(Math.cos(cameraTheta))
    .addScaledVector(toThree(b.right), -Math.sin(cameraTheta)).normalize();
  return { forward, up: toThree(b.up) };
};

// 곡사 보정 없이 cameraTheta 기준 수평 정면 (slerp된 quaternion 사용 금지)
export const getSkillAim = (): { origin: THREE.Vector3; direction: THREE.Vector3 } => {
  const { forward, up } = getCameraFrame();
  return {
    origin: playerMesh.position.clone().addScaledVector(forward, 0.5).addScaledVector(up, 2.8),
    direction: forward,
  };
};

export const applyStatusEffect = (kind: 'slow' | 'knockback', durationMs: number, force: number, direction: THREE.Vector3): void => {
  if (kind === 'slow') {
    slowUntil = Math.max(slowUntil, Date.now() + durationMs);
  } else {
    knockbackVelocity.add(direction.clone().normalize().multiplyScalar(force));
  }
};

export const respawnPlayer = (newHP: number, position: { x: number, y: number, z: number }) => {
  hp = newHP;
  updateHPHUD();
  playerMesh.position.set(position.x, position.y, position.z);
  knockbackVelocity.set(0, 0, 0);
  clearLaunch();
  slowUntil = 0;
  verticalVelocity = 0;
  setGliding(false);
};

