import './style.css';
import * as THREE from 'three';
import { renderer, mountRenderer } from './engine/renderer';
import { scene } from './engine/scene';
import { setupEnvMap } from './engine/envMap';
import { camera } from './engine/camera';
import { soundManager } from './audio/soundManager';
import { initWorld, worldCollidables, updateWorld } from './game/world';
import { initPlayer, updatePlayer, playerMesh, characterModel, applyStatusEffect } from './game/player';
import {
  broadcastLocalPosition,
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
} from './network/socket';
import { initHUD } from './ui/hud';
import { initPartyUI, clearParty } from './ui/partyUI';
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

// HUD 초기화
initHUD();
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

const clock = new THREE.Clock();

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
  monsterManager.animate(time, deltaTime, camera);
  broadcastLocalPosition();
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
      initWorld(config);
      if (config.isWorkshop) initWorkshopPanel(localPlayerName);
      if (config.bgmFile) {
        soundManager.playBGM(config.bgmFile);
      } else {
        soundManager.stopBGM();
      }

      // 캐릭터 시작 위치 랜덤화 (로컬에서 즉시 반영)
      const pZone = config.playZone || 80;
      const rx = (Math.random() - 0.5) * pZone * 0.8;
      const rz = (Math.random() - 0.5) * pZone * 0.8;
      playerMesh.position.set(rx, 1, rz);

      // 탄환 충돌 대상 등록
      registerCollidables(worldCollidables);

      // 6. 게임 루프 시작
      animate();
    });

    // 7. JOIN_MAP 전송 (서버에서 MAP_CONFIG 화답 유도)
    joinMap(selectedMapId);
  });
});
