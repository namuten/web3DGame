import { io, Socket } from 'socket.io-client';
import { SERVER_URL } from './config';
import * as THREE from 'three';

import { scene } from '../engine/scene';
import { playerMesh, setPlayerColor, getUpperYaw, getUpperPitch, isGliding } from '../game/player';
import { createCharacterModel } from '../game/characterModel';
import { appendMessage } from '../ui/chat';
import { addRemoteBullet, setRemotePlayerColor } from '../game/bullets';
import { showChatBubble, removeChatBubble } from '../game/chatBubble';
import { createNameTag } from '../game/nameTag';
import { disposeTree } from '../game/disposeTree';
import { createGliderMesh, disposeGliderMesh } from '../game/gliderModel';
import { getSurface, toVec3 } from '../game/surfaceState';
import { otherPlayers } from './players';
import { toThreeColor } from '../utils';
import type { CharacterSelection } from '../ui/characterSelect';
import type { MapConfig } from '../types/map';
import type { SkillDef } from '../skills/rules';
import type { MonsterData } from '../game/monster';
import { monsterManager } from '../game/monster';
import { addPartyMember, updatePartyMemberHP, removePartyMember } from '../ui/partyUI';
import { renderSnapshot } from '../ui/characterSelect';
import { soundManager } from '../audio/soundManager';
import { tts } from '../tts/tts';
import { setRoundState, setBossName, setBossAlert, setBossHealing, bossBarBottom, bottomLimit, showDowned, hideDowned, setBossHp, hideBossHp } from '../ui/roundHUD';
import type { BossState } from '../ui/roundHUD';
import { showDamageText } from '../game/floatingText';
import { camera } from '../engine/camera';
import { ambushText } from '../ui/bossBarPlace';
import { showDownedTag, hideDownedTag, hideAllDownedTags } from '../game/downedTag';
import { registerPlayerVoice, getVoiceOptions, unregisterPlayerVoice } from '../tts/characterVoices';

// autoConnect: false → 이름 입력 후 수동 연결 (이름을 쿼리로 전달)
// autoConnect: false → 이름 입력 후 수동 연결 (이름을 쿼리로 전달)
export const socket: Socket = io(SERVER_URL, { autoConnect: false });


// 이름표 스프라이트 직접 참조 Map (getObjectByName 대신)
const nameTags: Record<string, THREE.Group | THREE.Mesh> = {};
const playerNames: Record<string, string> = {}; // 보스가 노리는 사람 이름 표시에 쓴다

socket.on('connect', () => {
  console.log('서버에 연결되었습니다!', socket.id);
});

let localPlayerName = '나';
let localSelection: CharacterSelection | null = null;

export const connectWithCharacter = (selection: CharacterSelection) => {
  localPlayerName = selection.playerName;
  localSelection = selection;
  socket.auth = {
    playerName: selection.playerName,
    characterId: selection.characterId,
    bodyColor: selection.bodyColor,
    flowerColor: selection.flowerColor,
    visorColor: selection.visorColor,
    flowerType: selection.flowerType,
    visorType: selection.visorType,
    voiceId: selection.voiceId,
  };
  registerPlayerVoice('local', selection.voiceId);
  socket.connect();
};

// 이미 있던 플레이어 정보 초기 수신
socket.on('current_players', (players: Record<string, any>) => {
  for (const id in players) {
    if (id !== socket.id) {
      addOtherPlayer(
        id,
        players[id].position,
        players[id].bodyColor,
        players[id].flowerColor,
        players[id].visorColor,
        players[id].name,
        players[id].flowerType,
        players[id].visorType,
        players[id].hp,
        players[id].gliding === true
      );
      registerPlayerVoice(id, players[id].voiceId || players[id].flowerType);
    } else {
      console.log(`[Socket] Setting local player info: Body=${players[id].bodyColor}, HP=${players[id].hp}`);
      setPlayerColor(
        toThreeColor(players[id].bodyColor),
        toThreeColor(players[id].flowerColor),
        toThreeColor(players[id].visorColor),
        players[id].flowerType,
        players[id].visorType
      );
      if (players[id].hp !== undefined) {
        import('../game/player').then(m => m.applyDamage(players[id].hp));
      }
      const myInfo = localSelection || players[id];
      renderSnapshot({
        bodyColor: myInfo.bodyColor,
        flowerColor: myInfo.flowerColor,
        visorColor: myInfo.visorColor,
        flowerType: myInfo.flowerType,
        visorType: myInfo.visorType
      }).then(imgUrl => {
        addPartyMember('local', localPlayerName, players[id].hp ?? 100, imgUrl);
      });
    }
  }
});

// 신규 접속 플레이어 알림 수신
socket.on('player_joined', (playerData: any) => {
  addOtherPlayer(
    playerData.id,
    playerData.position,
    playerData.bodyColor,
    playerData.flowerColor,
    playerData.visorColor,
    playerData.name,
    playerData.flowerType,
    playerData.visorType,
    playerData.hp,
    playerData.gliding === true
  );
  registerPlayerVoice(playerData.id, playerData.voiceId || playerData.flowerType);
});

// 각 플레이어 이동 정보 수신 (자신 제외)
socket.on('STATE_UPDATE', (updateInfo: { id: string, position: { x: number, y: number, z: number }, quaternion?: { _x: number, _y: number, _z: number, _w: number }, upperYaw?: number, upperPitch?: number, gliding?: boolean }) => {
  if (otherPlayers[updateInfo.id]) {
    if (updateInfo.gliding !== undefined) setRemoteGliding(updateInfo.id, updateInfo.gliding === true);
    otherPlayers[updateInfo.id].position.set(
      updateInfo.position.x,
      updateInfo.position.y,
      updateInfo.position.z
    );
    if (updateInfo.quaternion) {
      otherPlayers[updateInfo.id].quaternion.set(
        updateInfo.quaternion._x,
        updateInfo.quaternion._y,
        updateInfo.quaternion._z,
        updateInfo.quaternion._w
      );
    }
    if (updateInfo.upperYaw !== undefined && (otherPlayers[updateInfo.id] as any).setUpperRotation) {
      (otherPlayers[updateInfo.id] as any).setUpperRotation(updateInfo.upperYaw, updateInfo.upperPitch || 0);
    }
  }
});

// 채팅 메시지 수신
socket.on('CHAT_MESSAGE', (data: { sender: string, senderId: string, text: string }) => {
  appendMessage(data.sender, data.text, '#00ffaa');

  // TTS 재생 (활성화 시에만, 시스템/디버깅 메시지 제외)
  const senderUpper = data.sender.toUpperCase();
  const isSystemMsg = senderUpper.includes('SYSTEM') || senderUpper.includes('DEBUG');

  if (soundManager.isTTSEnabled() && !isSystemMsg) {
    const voiceId = data.senderId === socket.id ? 'local' : data.senderId;
    const opts = getVoiceOptions(voiceId);
    tts.speak(data.text, opts, voiceId); // senderId 전달
  }

  if (data.senderId && otherPlayers[data.senderId]) {
    showChatBubble(otherPlayers[data.senderId], data.text);
  }
});

// 원격 플레이어 탄환 수신
socket.on('SHOOT', (data: {
  id: string,
  origin: { x: number, y: number, z: number },
  direction: { x: number, y: number, z: number }
}) => {
  addRemoteBullet(data.origin, data.direction, data.id);
});

// ─── 친구의 글라이더 ──────────────────────────────────────────
// 친구 모델에 글라이더 메시를 붙였다 뗀다. 친구마다 하나, 천 색은 그 친구의 꽃 색.
const remoteGliders = new Map<string, THREE.Group>();
const remoteFlowerColors: Record<string, number> = {};

export const isRemoteGliding = (id: string): boolean => remoteGliders.has(id);

const setRemoteGliding = (id: string, on: boolean): void => {
  const model = otherPlayers[id];
  const has = remoteGliders.has(id);
  if (on && !has && model) {
    const mesh = createGliderMesh(remoteFlowerColors[id] ?? 0xffffff);
    model.add(mesh);
    remoteGliders.set(id, mesh);
  } else if (!on && has) {
    disposeGliderMesh(remoteGliders.get(id)!); // 모델에서 떼고 정리 (이후 disposeTree가 또 정리하지 않는다)
    remoteGliders.delete(id);
  }
};

/** 맵 전환 때 남은 친구 글라이더를 모두 정리한다 */
export const clearRemoteGliders = (): void => {
  for (const id of [...remoteGliders.keys()]) setRemoteGliding(id, false);
};

// 접속 종료 플레이어 수신 (월드에서 삭제)
socket.on('player_left', (id: string) => {
  if (otherPlayers[id]) {
    removeChatBubble(otherPlayers[id]);
    hideDownedTag(otherPlayers[id]);
    setRemoteGliding(id, false); // 글라이더를 먼저 떼어 이중 dispose를 막는다
    delete remoteFlowerColors[id];
    disposeTree(otherPlayers[id]);
    delete otherPlayers[id];
    delete nameTags[id];
    delete playerNames[id];
    removePartyMember(id);
    unregisterPlayerVoice(id);
  }
});

// 데미지 수신 처리
socket.on('PLAYER_DAMAGED', (data: { targetId: string, hp: number, shooterId: string, direction: { x: number, y: number, z: number }, knockback?: number }) => {
  const dir = new THREE.Vector3(data.direction.x, data.direction.y, data.direction.z);

  if (data.targetId === socket.id) {
    // 내가 맞았을 때
    import('../game/player').then(m => m.applyDamage(data.hp, dir, data.knockback));
    updatePartyMemberHP('local', data.hp);
    if (data.hp > 0) hideDowned(); // 친구가 살려줌
  } else if (otherPlayers[data.targetId]) {
    // 남이 맞았을 때
    updatePartyMemberHP(data.targetId, data.hp);
    if (data.hp > 0) hideDownedTag(otherPlayers[data.targetId]);
  }
});

// 리스폰 수신 처리
socket.on('PLAYER_RESPAWN', (data: { id: string, hp: number, position: { x: number, y: number, z: number } }) => {
  if (data.id === socket.id) {
    import('../game/player').then(m => m.respawnPlayer(data.hp, data.position));
    updatePartyMemberHP('local', data.hp);
    hideDowned();
  } else if (otherPlayers[data.id]) {
    otherPlayers[data.id].position.set(data.position.x, data.position.y, data.position.z);
    updatePartyMemberHP(data.id, data.hp);
    hideDownedTag(otherPlayers[data.id]);
  }
});

function addOtherPlayer(
  id: string,
  initialPos: { x: number; y: number; z: number },
  bodyColor: string = '#FFB7B2',
  flowerColor: string = '#FFB7B2',
  visorColor: string = '#333333',
  name: string = '익명',
  flowerType: string = 'daisy',
  visorType: string = 'normal',
  hp: number = 100,
  gliding: boolean = false
) {
  if (otherPlayers[id]) return;

  const bodyNum = toThreeColor(bodyColor);
  const flowerNum = toThreeColor(flowerColor);
  const visorNum = toThreeColor(visorColor);

  setRemotePlayerColor(id, bodyNum);
  remoteFlowerColors[id] = flowerNum;

  const model = createCharacterModel(bodyNum, flowerNum, flowerType, visorType);
  if ((model as any).setVisorStyle) {
    (model as any).setVisorStyle(visorNum, visorType);
  } else if ((model as any).setVisorColor) {
    (model as any).setVisorColor(visorNum);
  }
  model.position.set(initialPos.x, initialPos.y, initialPos.z);
  model.userData = { playerId: id };

  const tag = createNameTag(name);
  if ((model as any).addNameTag) {
    (model as any).addNameTag(tag);
  } else {
    model.add(tag);
  }
  nameTags[id] = tag;
  playerNames[id] = name;

  scene.add(model);
  otherPlayers[id] = model;
  if (gliding) setRemoteGliding(id, true); // 날고 있을 때 늦게 들어온 경우

  renderSnapshot({
    bodyColor, flowerColor, visorColor, flowerType, visorType
  }).then(imgUrl => {
    addPartyMember(id, name, hp, imgUrl);
  });
}

// 초당 20회 강제 전송 (딜레이 최소화)
const BROADCAST_INTERVAL = 1000 / 20;
let lastBroadcastTime = 0;

// 행성에서 반대편 친구의 이름표가 땅 너머로 비쳐 보이지 않게, 표면 거리 150 넘으면 숨긴다
const NAME_TAG_MAX_DIST = 150;
export const updateNameTagVisibility = () => {
  const surface = getSurface();
  if (surface.kind !== 'planet') return;
  for (const id in nameTags) {
    const other = otherPlayers[id];
    if (!other) continue;
    nameTags[id].visible = surface.distance(toVec3(playerMesh.position), toVec3(other.position)) <= NAME_TAG_MAX_DIST;
  }
};

export const broadcastLocalPosition = () => {
  const now = performance.now();
  if (now - lastBroadcastTime < BROADCAST_INTERVAL) return;
  lastBroadcastTime = now;

  socket.emit('MOVE', {
    position: {
      x: playerMesh.position.x,
      y: playerMesh.position.y,
      z: playerMesh.position.z
    },
    quaternion: {
      _x: playerMesh.quaternion.x,
      _y: playerMesh.quaternion.y,
      _z: playerMesh.quaternion.z,
      _w: playerMesh.quaternion.w
    },
    upperYaw: getUpperYaw(),
    upperPitch: getUpperPitch(),
    gliding: isGliding()
  });
};

export const sendChatMessage = (text: string) => {
  socket.emit('CHAT_MESSAGE', { text });
  appendMessage(localPlayerName, text, '#ffcc00');

  // 내 메시지 TTS (자청해서 듣기 - 활성화 시에만)
  if (soundManager.isTTSEnabled()) {
    const opts = getVoiceOptions('local');
    tts.speak(text, opts, 'local'); // 자신은 'local'로 구분
  }
};

export const sendShoot = (origin: THREE.Vector3, direction: THREE.Vector3) => {
  socket.emit('SHOOT', {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    direction: { x: direction.x, y: direction.y, z: direction.z },
  });
};

// ─── 몬스터 시스템 추가 ───────────────────────────────────
let bossState: BossState | null = null;
let healTimer: ReturnType<typeof setTimeout> | undefined;

const stopBossHealing = () => {
  clearTimeout(healTimer);
  setBossHealing(false);
};

const showBossSense = (data: { state?: BossState; targetId?: string | null }) => {
  if (!data.state) return;
  const targetId = data.targetId ?? null;
  const name = targetId ? playerNames[targetId] ?? null : null;
  setBossAlert(data.state, name, targetId !== null && targetId === socket.id);
  if (data.state === 'chase' && bossState !== null && bossState !== 'chase') soundManager.playRumble(); // 추격 시작
  bossState = data.state;
};

socket.on('MONSTER_SPAWN', (data: MonsterData) => {
  monsterManager.spawn(data);
  setBossName(data.name ?? '');
  if (data.maxHp) setBossHp(data.hp ?? data.maxHp, data.maxHp, data.name ?? '보스');
  stopBossHealing();
  bossState = null; // 도중에 들어와 이미 추격 중이어도 효과음은 내지 않는다
  showBossSense(data);
  const msg = '보스가 돌아다녀요. 몰래 다가가 보세요!';
  appendMessage('Boss Slime', msg, '#ff0000');

  // 시스템 음성 안내
  tts.speak(msg, { voice: 'Grandpa', rate: 0.8, pitch: 0.5 });

  // 몬스터 등장 오버레이 표시
  const banner = document.createElement('div');
  banner.style.cssText = `
        position: fixed; top: 20%; left: 50%; translate: -50% -50%;
        color: #ff0000; font-size: 60px; font-weight: bold; font-family: sans-serif;
        text-shadow: 0 0 20px black; pointer-events: none; z-index: 10000;
        animation: blink 0.5s infinite alternate;
    `;
  banner.innerText = "⚠️ WARNING: BOSS SLIME SPAWNED!";
  document.body.appendChild(banner);

  const style = document.createElement('style');
  style.textContent = `@keyframes blink { from { opacity: 1; } to { opacity: 0.5; } }`;
  document.head.appendChild(style);

  setTimeout(() => { if (banner.parentNode) banner.remove(); }, 5000);
});

socket.on('MONSTER_UPDATE', (data: MonsterData) => {
  monsterManager.update(data);
  showBossSense(data);
});

// 회복은 피격 소리·번쩍임 없이 막대만 채운다
socket.on('MONSTER_HEALED', (data: { id: string, hp: number, maxHp: number }) => {
  setBossHp(data.hp, data.maxHp);
  setBossHealing(true);
  clearTimeout(healTimer);
  healTimer = setTimeout(() => setBossHealing(false), 1500);
});

socket.on('BOSS_AMBUSH', (_data: { playerId: string, damage: number }) => {
  const boss = monsterManager.monsterMesh;
  const text = boss && ambushText(boss.position, camera, window.innerHeight, bossBarBottom(), bottomLimit());
  if (text) showDamageText(text.at, '기습! 피해 2배', '#ffd93d', 0, text.size);
});

socket.on('MONSTER_DAMAGED', (data: { id: string, hp: number, maxHp: number, scale?: number }) => {
  monsterManager.damage(data.hp, data.maxHp, data.scale || 1.0);
  setBossHp(data.hp, data.maxHp);
});

socket.on('MONSTER_DEFEATED', (_data: { id: string }) => {
  monsterManager.remove();
  stopBossHealing();
  bossState = null;
  hideBossHp();
  // 이펙트나 UI 처리가 필요하다면 추가
});

// 협동 보스 라운드 상태 / 쓰러짐 안내
socket.on('ROUND_STATE', (data: { phase: string; round: number; best: number; phaseEndsAt: number; serverNow: number }) => {
  setRoundState(data);
  if (data.phase !== 'fighting') hideAllDownedTags();
});

socket.on('PLAYER_DOWNED', (data: { id: string; respawnAt: number; serverNow: number }) => {
  if (data.id === socket.id) showDowned(data.respawnAt, data.serverNow);
  else if (otherPlayers[data.id]) showDownedTag(otherPlayers[data.id], data.respawnAt, data.serverNow);
});

export const joinMap = (mapId: number) => {
  socket.emit('JOIN_MAP', { mapId });
};

export const onMapConfig = (callback: (config: MapConfig) => void) => {
  socket.on('MAP_CONFIG', callback);
};

export const onMapPlayers = (callback: (counts: Record<string, number>) => void) => {
  socket.on('MAP_PLAYERS', callback);
};

// ─── 커스텀 스킬 ──────────────────────────────────────────────
type Vec3 = { x: number; y: number; z: number };

export interface UseSkillPayload {
  skillId?: number;
  draft?: SkillDef;
  origin: Vec3;
  direction: Vec3;
}
export interface SkillCastEvent {
  castId: string;
  casterId: string;
  skillId: number | null;
  draft: SkillDef | null;
  def?: SkillDef;
  origin: Vec3;
  direction: Vec3;
  cooldownMs: number;
}
export interface StatusEffectEvent {
  targetId: string;
  kind: 'slow' | 'knockback';
  durationMs: number;
  force: number;
  direction: Vec3;
}
export interface DummyStateEvent { dummies: { id: string; position: Vec3 }[] }
export interface DummyHitEvent { dummyId: string; kind: 'damage' | 'heal'; amount: number }

export const sendUseSkill = (payload: UseSkillPayload) => {
  socket.emit('USE_SKILL', payload);
};

export const sendSkillHit = (castId: string, targetId: string) => {
  socket.emit('SKILL_HIT', { castId, targetId });
};

export const onSkillCast = (callback: (e: SkillCastEvent) => void) => {
  socket.on('SKILL_CAST', callback);
};

export const onSkillRejected = (callback: (e: { reason: string; skillId: number | null }) => void) => {
  socket.on('SKILL_REJECTED', callback);
};

export const onStatusEffect = (callback: (e: StatusEffectEvent) => void) => {
  socket.on('STATUS_EFFECT', callback);
};

export const onDummyState = (callback: (e: DummyStateEvent) => void) => {
  socket.on('DUMMY_STATE', callback);
};

export const onDummyHit = (callback: (e: DummyHitEvent) => void) => {
  socket.on('DUMMY_HIT', callback);
};
