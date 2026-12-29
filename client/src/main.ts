import './style.css';
import * as THREE from 'three';
import { renderer, mountRenderer } from './engine/renderer';
import { scene } from './engine/scene';
import { setupEnvMap } from './engine/envMap';
import { camera } from './engine/camera';
import { soundManager } from './audio/soundManager';
import { initWorld, worldCollidables, updateWorld } from './game/world';
import { updatePlanetWorld } from './game/planetWorld';
import { updateBuildingFx, initBuildings, onBuildingDamaged, onBuildingCollapse, onBuildingImpact, onBuildingRebuilt } from './game/buildingFx';
import { minimapCityData } from './game/buildings';
import { parseLayout } from './surface';
import { getSurface, toVec3, toThree } from './game/surfaceState';
import { needsNewZone, zoneOffset } from './ui/bossZone';
import { toNdc } from './ui/bossBarPlace';
import { initPlayer, updatePlayer, setGameInputEnabled, playerMesh, characterModel, applyStatusEffect, setGliding, setGliderHintVisible, clearLaunch } from './game/player';
import {
  broadcastLocalPosition,
  updateNameTagVisibility,
  sendChatMessage,
  sendShoot,
  connectWithCharacter,
  joinMap,
  onMapConfig,
  onMapPlayers,
  socket,
  onSkillCast,
  onSkillRejected,
  onStatusEffect,
  onDummyState,
  onDummyHit,
  isRemoteGliding,
  clearRemoteGliders,
} from './network/socket';
import { initHUD } from './ui/hud';
import { initMinimap, updateMinimap, setMinimapStatic, setMinimapHidden } from './ui/minimap';
import type { MinimapMarker } from './ui/minimap';
import { getRemotePlayerColor } from './game/bullets';
import {
  initResidents, applyResidentsUpdate, onResidentDamaged, onResidentDown, onResidentRespawn,
  updateResidents, residentPositions,
} from './game/residents';
import { otherPlayers } from './network/players';
import { initPartyUI, clearParty } from './ui/partyUI';
import { placeBossHp, isBossHpOn } from './ui/roundHUD';
import { initExitButton, setExitButtonEnabled } from './ui/exitButton';
import { resetRoundHUD } from './ui/roundHUD';
import { hideAllDownedTags } from './game/downedTag';
import { initChat } from './ui/chat';
import { showCharacterSelect } from './ui/characterSelect';
import { showLobby } from './ui/lobby';
import { createNameTag } from './game/nameTag';
import {
  initBulletInput,
  updateBullets,
  registerCollidables,
  setShootCallback,
  setDamageCallback,
} from './game/bullets';
import { showChatBubble, updateChatBubbles } from './game/chatBubble';
import { monsterManager } from './game/monster';
import { updateFloatingTexts } from './game/floatingText';
import { loadLibrary } from './skills/library';
import { pruneMissing } from './skills/loadout';
import {
  initSkillInput,
  spawnCast,
  cancelPendingCast,
  updateSkills,
  clearSkills,
  setKnownHp,
  showPlayerHpChange,
} from './skills/runtime';
import { initHotbar } from './skills/hotbar';
import { showSkillNumber } from './skills/visuals';
import { initWorkshopPanel } from './skills/workshopPanel';
import { setDummyState, getDummyMeshes, updateDummies, clearDummies } from './game/dummies';

// 화면에 렌더러 등록
mountRenderer('app');

// HDR 환경맵 설정 (슬라임 반사/굴절 품질 향상)
setupEnvMap(scene, renderer);

// 플레이어 초기 세팅
initPlayer();
initExitButton();

// HUD 초기화
initHUD();
initMinimap();
initPartyUI();

// 채팅 초기화
initChat((msg: string) => {
  sendChatMessage(msg);
  showChatBubble(playerMesh, msg);  // 로컬 플레이어 말풍선
});

// 탄환 발사 입력 초기화
initBulletInput();
setShootCallback((origin: THREE.Vector3, direction: THREE.Vector3) => {
  sendShoot(origin, direction);
});
setDamageCallback((targetId: string, damage: number, direction: THREE.Vector3) => {
  socket.emit('TAKE_DAMAGE', {
    targetId: targetId,
    damage: damage,
    shooterId: socket.id,
    direction: direction
  });
});

// ─── 커스텀 스킬 ──────────────────────────────────────────
// 소켓 구독은 여기서 한 번만 등록한다 (헬퍼들이 중복 제거를 하지 않음)
initSkillInput();
initHotbar();
loadLibrary()
  .then((list) => pruneMissing(new Set(list.map(s => s.id))))
  .catch((err) => console.warn('[Skills] library load failed:', err));

onSkillCast(spawnCast);
onSkillRejected((ev) => cancelPendingCast(ev.skillId));
onStatusEffect((ev) => {
  if (ev.targetId !== socket.id) return;
  const dir = new THREE.Vector3(ev.direction.x, ev.direction.y, ev.direction.z);
  applyStatusEffect(ev.kind, ev.durationMs, ev.force, dir);
});
onDummyState(setDummyState);
onDummyHit((ev) => {
  const mesh = getDummyMeshes().find(m => m.userData.dummyId === ev.dummyId);
  if (mesh) showSkillNumber(mesh.position, ev.kind, ev.amount, 3);
});

// HP 변화 숫자 표시용으로 알려진 HP를 추적
socket.on('current_players', (players: Record<string, { hp?: number }>) => {
  for (const id in players) if (typeof players[id].hp === 'number') setKnownHp(id, players[id].hp!);
});
socket.on('player_joined', (p: { id: string; hp?: number }) => {
  if (typeof p.hp === 'number') setKnownHp(p.id, p.hp);
});
socket.on('PLAYER_RESPAWN', (d: { id: string; hp: number }) => setKnownHp(d.id, d.hp));
socket.on('PLAYER_DAMAGED', (d: { targetId: string; hp: number; shooterId: string }) => {
  showPlayerHpChange(d.targetId, d.hp, d.shooterId);
});

const hpHead = new THREE.Vector3();
/** 보스 위치를 화면 좌표로 바꿔 HP 막대를 놓는다. 150보다 멀면 숨긴다 (건물에 가려져도 그대로 보인다) */
function updateBossHpBar(): void {
  if (!isBossHpOn()) return;
  const head = monsterManager.getHeadPos(hpHead);
  const boss = monsterManager.monsterMesh;
  if (!head || !boss) { placeBossHp(null); return; }
  const dist = camera.position.distanceTo(boss.position);
  if (dist > 150) { placeBossHp(null); return; }
  const depth = Math.max(camera.near, -boss.position.clone().applyMatrix4(camera.matrixWorldInverse).z);
  placeBossHp({
    head: toNdc(head, camera),
    body: toNdc(boss.position, camera),
    bodyHalf: monsterManager.getHalfWidth() * camera.projectionMatrix.elements[0] / depth,
    scale: Math.min(1.3, Math.max(0.55, 90 / dist)),
  });
}

// 주민 이벤트 (행성 맵에서만 온다)
socket.on('RESIDENTS_INIT', (d: { residents: Parameters<typeof initResidents>[0] }) => initResidents(d.residents));
socket.on('RESIDENTS_UPDATE', applyResidentsUpdate);
socket.on('RESIDENT_DAMAGED', onResidentDamaged);
socket.on('RESIDENT_DOWN', onResidentDown);
socket.on('RESIDENT_RESPAWN', onResidentRespawn);

// 건물 부수기 이벤트 (행성 맵에서만 온다)
socket.on('BUILDINGS_INIT', initBuildings);
socket.on('BUILDING_DAMAGED', onBuildingDamaged);
socket.on('BUILDING_COLLAPSE', onBuildingCollapse);
socket.on('BUILDING_IMPACT', onBuildingImpact);
socket.on('BUILDING_REBUILT', onBuildingRebuilt);

// 순찰·의심 중인 보스의 미니맵 구역 원
let zoneCenter: THREE.Vector3 | null = null;
let zoneAt = 0;
/** 5초마다 중심을 새로 뽑는다. 그 전에 보스가 원 밖으로 나가도 새로 뽑아, 원 안에는 늘 보스가 있다 */
const bossZoneCenter = (boss: THREE.Vector3): THREE.Vector3 => {
  const surface = getSurface();
  const now = performance.now();
  if (!zoneCenter || needsNewZone(now - zoneAt, surface.distance(toVec3(boss), toVec3(zoneCenter)))) {
    const { angle, dist } = zoneOffset(Math.random);
    const basis = surface.tangentBasis(toVec3(boss));
    const dir = toThree(basis.forward).multiplyScalar(Math.cos(angle)).addScaledVector(toThree(basis.right), Math.sin(angle));
    zoneCenter = toThree(surface.moveAlong(toVec3(boss), toVec3(dir), dist).pos);
    zoneAt = now;
  }
  return zoneCenter;
};

// 미니맵에 보여 줄 친구·보스·주민 위치
const collectMinimapMarkers = (): MinimapMarker[] => {
  const markers: MinimapMarker[] = [];
  const boss = monsterManager.monsterMesh;
  // 숨어 있는(순찰·의심) 보스는 원으로만. 친구 점이 가려지지 않게 맨 먼저 그린다
  if (boss && (monsterManager.state === 'patrol' || monsterManager.state === 'suspicious')) {
    markers.push({ pos: bossZoneCenter(boss.position), kind: 'bossZone' });
  } else {
    zoneCenter = null;
    if (boss) markers.push({ pos: boss.position, kind: 'boss' });
  }
  for (const id in otherPlayers) {
    const c = getRemotePlayerColor(id);
    markers.push({
      pos: otherPlayers[id].position,
      kind: 'friend',
      gliding: isRemoteGliding(id),
      color: c === undefined ? undefined : '#' + c.toString(16).padStart(6, '0'),
    });
  }
  for (const r of residentPositions()) markers.push({ pos: r.pos, kind: 'resident' });
  return markers;
};

const clock = new THREE.Clock();

let animating = false; // 맵 설정이 여러 번 와도 게임 루프는 하나만 돈다
const animate = () => {
  requestAnimationFrame(animate);
  const deltaTime = clock.getDelta();
  const time = clock.getElapsedTime();
  updatePlayer(deltaTime);
  updateBullets(deltaTime);
  updateSkills(deltaTime);
  updateDummies(deltaTime);
  updateChatBubbles(deltaTime);
  updateFloatingTexts(deltaTime);
  updateWorld(time);
  if (getSurface().kind === 'planet') updatePlanetWorld(time, playerMesh.position);
  monsterManager.animate(time, deltaTime, camera);
  broadcastLocalPosition();
  updateNameTagVisibility();
  updateResidents(deltaTime);
  updateBuildingFx(deltaTime);
  updateBossHpBar();
  updateMinimap(collectMinimapMarkers());
  renderer.render(scene, camera);
};

// ─── 시작 흐름 ────────────────────────────────────────
// 1. 캐릭터 선택
let localPlayerName = '';
showCharacterSelect().then((selection) => {
  localPlayerName = selection.playerName;
  // 2. 소켓 연결 (캐릭터 auth 포함)
  const myTag = createNameTag(selection.playerName);
  myTag.name = 'nameTag';
  if ((characterModel as any).addNameTag) {
    (characterModel as any).addNameTag(myTag);
  } else {
    playerMesh.add(myTag);
  }
  connectWithCharacter(selection);

  // MAP_PLAYERS 수신 시 로비 UI 갱신
  onMapPlayers((counts) => {
    if ((window as any).__updateLobbyMapPlayers) {
      (window as any).__updateLobbyMapPlayers(counts);
    }
  });

  // 3. 로비 표시 (맵 선택)
  showLobby().then((selectedMapId) => {
    // 4. MAP_CONFIG 수신 대기 등록
    onMapConfig((config) => {
      // 5. 맵 초기화
      clearParty(); // 클리어 파티
      resetRoundHUD();
      hideAllDownedTags();
      clearSkills();
      clearDummies();
      setGliding(false); // 날던 중 맵이 바뀌면 접는다
      clearRemoteGliders();
      clearLaunch(); // 튕기던 중이었으면 멈춘다
      monsterManager.remove(); // 이전 맵의 보스 (새 맵 보스는 MONSTER_SPAWN으로 온다)
      initWorld(config);
      setGliderHintVisible(getSurface().kind === 'planet');
      if (config.isWorkshop) initWorkshopPanel(localPlayerName);
      if (config.bgmFile) {
        soundManager.playBGM(config.bgmFile);
      } else {
        soundManager.stopBGM();
      }

      // 캐릭터 시작 위치 랜덤화 (로컬에서 즉시 반영)
      const startSurface = getSurface();
      const spawns = startSurface.spawnPoints('players');
      // 행성: 맵에 정해 둔 플레이어 스폰 중 하나, 평면: 기존처럼 무작위 (서버 PLAYER_RESPAWN이 오면 그 위치로 덮는다)
      const start = spawns.length > 0 ? spawns[Math.floor(Math.random() * spawns.length)] : startSurface.randomPoint(Math.random);
      playerMesh.position.set(start.x, start.y, start.z);

      // 탄환 충돌 대상 등록
      registerCollidables(worldCollidables);
      // 평면 맵은 마커만, 행성은 건물·길도 그린다
      const parsedLayout = getSurface().kind === 'planet' ? parseLayout(config.layout) : null;
      if (parsedLayout && parsedLayout.ok) {
        const city = minimapCityData(parsedLayout.layout, getSurface());
        setMinimapStatic(city.buildings, city.roads);
      } else {
        setMinimapStatic([], []);
      }
      setMinimapHidden(!!config.isWorkshop);
      setExitButtonEnabled(!config.isWorkshop); // 공방은 자기 "로비로" 버튼을 쓴다

      // 6. 게임 루프 시작
      setGameInputEnabled(true);
      if (!animating) { animating = true; animate(); }
    });

    // 7. JOIN_MAP 전송 (서버에서 MAP_CONFIG 화답 유도)
    joinMap(selectedMapId);
  });
});
