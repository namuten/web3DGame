import express from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import { pool } from './db.js';
import { ensureTable as ensureCharacterTable } from './models/Character.js';
import { ensureTable as ensureMapTable } from './models/Map.js';
import characterRoutes from './routes/characters.js';
import mapRoutes from './routes/maps.js';
import * as MapModel from './models/Map.js';
import { ensureTable as ensureMonsterTermTable } from './models/MonsterTerm.js';
import * as MonsterTermModel from './models/MonsterTerm.js';
import monsterTermRoutes from './routes/monsterTerms.js';
import { ensureTable as ensureMonsterTable } from './models/Monster.js';
import * as MonsterModel from './models/Monster.js';
import monsterRoutes from './routes/monsters.js';
import { ensureTable as ensureSkillTable, seedDefaults as seedDefaultSkills } from './models/Skill.js';
import skillRoutes from './routes/skills.js';
import adminSkillRoutes from './routes/adminSkills.js';
import { requireAdmin } from './middleware/adminAuth.js';
import { CastRegistry } from './skills/castRegistry.js';
import { createDummies, stepDummies } from './skills/dummies.js';
import type { Dummy } from './skills/dummies.js';
import { effectiveSpeed } from './skills/monsterStatus.js';
import { registerSkillHandlers, pruneSkillState } from './skills/socketHandlers.js';
import type { SkillContext } from './skills/socketHandlers.js';
import {
  createRound, tickRound, bossKilled, wiped, isWipe, bossStatsFor, pickRespawnPos, toRoundState,
  syncDowned, shouldAutoRevive, damageAllowed, ROUND_TIMING, spawnFailed,
} from './game/round.js';
import type { RoomRound } from './game/round.js';
import { activeColliders, pushOutOfColliders, stepBoss, newBossNav, bossCanTouch } from './game/collision.js';
import type { BossNav } from './game/collision.js';
import {
  BOSS_AGGRO, newBossAggro, tickBossAggro, onBossStatus, onNoise, onBuildingCrush, onContact,
} from './game/bossAggro.js';
import type { AggroWorld, BossAggro, BossBody } from './game/bossAggro.js';
import { applyBossDamage } from './game/bossDamage.js';
import { vec } from './surface/index.js';
import type { Vec3 } from './surface/index.js';
import { buildingColliders, propColliders } from './surface/index.js';
import type { Obb } from './surface/index.js';
import { buildStateUpdate } from './game/moveRelay.js';
import { createSurface } from './surface/index.js';
import type { Surface } from './surface/index.js';
import { parseLayout } from './surface/index.js';
import { buildRoadGraph } from './game/roadGraph.js';
import { createResidents, tickResidents, hitResident, toResidentSnapshot, RESIDENT } from './game/residents.js';
import type { Resident, ResidentWorld } from './game/residents.js';
import { createBuildingStates, damageBuilding as hitBuilding, tickBuildings, crushBoss } from './game/buildingState.js';
import type { BuildingRuntime } from './game/buildingState.js';
import type { PlanetLayout } from './surface/index.js';
import { latLonToDir, footprintRadius } from './surface/index.js';
import * as CharacterModel from './models/Character.js';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));


app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));


// MySQL 연결 확인 및 테이블 초기화
pool.getConnection()
  .then(async (conn) => {
    console.log('✅ MySQL 연결 성공');
    conn.release();
    await ensureCharacterTable();
    console.log('✅ characters 테이블 준비 완료');
    await ensureMapTable();
    console.log('✅ maps 테이블 준비 완료');
    await ensureMonsterTermTable();
    console.log('✅ monster_terms 테이블 준비 완료');
    await ensureMonsterTable();
    console.log('✅ monsters 테이블 준비 완료');
    try {
      await ensureSkillTable();
      await seedDefaultSkills();
      console.log('✅ skills 테이블 준비 완료');
    } catch (err) {
      console.error('⚠️ skills 테이블 준비 실패:', err);
    }
    try {
      await MapModel.seedWorkshop();
    } catch (err) {
      console.warn('⚠️ 스킬 공방 맵 시드 실패:', err);
    }
  })

  .catch((err: any) => console.error('❌ MySQL 연결 실패:', err));

// API 라우터
app.use('/api/characters', characterRoutes);
app.use('/api/maps', mapRoutes);
app.use('/api/monster-terms', monsterTermRoutes);
app.use('/api/monsters', monsterRoutes);
app.use('/api/skills', skillRoutes);
app.use('/api/admin/skills', requireAdmin, adminSkillRoutes);


app.get('/', (_req, res) => res.send('OK'));

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*', // 개발 단계이므로 모든 origin 허용
    methods: ['GET', 'POST'],
  },
});

const PORT = process.env.PORT || 3000;

// 접속한 플레이어들의 상태를 메모리에 잠시 저장
const players: Record<string, any> = {};

// ─── 몬스터(슬라임) 상태 관리 ──────────────────────────
const monsters: Record<string, any> = {}; // mapId -> Monster object

// ─── 협동 보스 라운드 상태 ──────────────────────────────
const rounds: Record<string, RoomRound> = {};       // mapId -> 라운드 상태 (연습장 제외)
const roomMapConfig: Record<string, any> = {};      // mapId -> 맵 설정 (보스 스폰용)

// ─── 스킬 / 연습장(허수아비) 상태 ──────────────────────
const dummies: Record<string, Dummy[]> = {}; // workshop mapId -> dummies
const workshopRooms = new Set<string>();
const roomSurface: Record<string, Surface> = {};
const defaultSurface = createSurface({ floorSize: 400, playZone: 80, seed: 42 });
const surfaceOf = (room: string): Surface => roomSurface[room] ?? defaultSurface;
const registry = new CastRegistry();

// ─── 주민 NPC (행성 맵만) ─────────────────────────────
const RESIDENT_HIT_RANGE = 100; // 총알을 쏜 사람과 주민 사이 최대 표면 거리
const residents: Record<string, { list: Resident[]; world: ResidentWorld }> = {};

/** 행성 맵 방에 주민이 없으면 만든다. 마지막 플레이어가 나가면 releaseRoomIfEmpty가 지운다 */
const ensureResidents = async (room: string, mapConfig: any) => {
  const surface = roomSurface[room];
  if (!surface || surface.kind !== 'planet' || residents[room]) return;
  const parsed = parseLayout(mapConfig.layout);
  if (!parsed.ok) return;
  let looks: { bodyColor: string; flowerColor: string; visorColor: string; flowerType: string; visorType: string }[] = [];
  try {
    looks = (await CharacterModel.findAll()).map(c => ({
      bodyColor: c.bodyColor, flowerColor: c.flowerColor, visorColor: c.visorColor,
      flowerType: c.flowerType, visorType: c.visorType,
    }));
  } catch (err) {
    console.warn('[Residents] 캐릭터 외형 조회 실패, 기본 외형 사용:', err);
  }
  if (!roomSurface[room] || residents[room]) return; // 기다리는 사이 방이 비었거나 다른 입장이 먼저 만들었음
  const world: ResidentWorld = {
    surface, graph: buildRoadGraph(parsed.layout, surface), spawns: surface.spawnPoints('residents'),
    rand: Math.random, players: [],
    // 도망·반격으로 길을 벗어나도 건물·소품을 통과하지 않게 한다 (길 위는 검증 규칙이 막혀 있지 않음을 보장)
    constrain: (p) => pushOutOfColliders(p, 0.5, 2, blockersOf(room)),
  };
  const { count, fightBackRatio } = parsed.layout.residents;
  residents[room] = { list: createResidents(count, fightBackRatio, looks, world), world };
  console.log(`[Residents] 맵 ${room} 주민 ${residents[room]!.list.length}명 생성`);
};

// ─── 건물 부수기 (행성 맵만) ──────────────────────────
const BUILDING_HIT_RANGE = 100; // 쏜 사람과 건물 중심 사이 최대 표면 거리
const buildingsByRoom: Record<string, { layout: PlanetLayout; states: Record<string, BuildingRuntime>; colliders: Obb[] }> = {};
const bossAggros = new WeakMap<object, BossAggro>(); // 보스별 순찰·발견·어그로 상태. 보스가 사라지면 같이 사라진다
const bossHeals = new WeakMap<object, { since: number; amount: number }>(); // 도망 중 회복을 1초씩 모은다
const bossNav = new WeakMap<object, BossNav>(); // 보스별 길 막힘 우회 상태 (소켓으로 보내지 않는다)

/** 이 방에서 지금 길을 막는 상자들 (서 있는 건물 덩어리 + 소품). 무너진 건물은 통과 */
const blockersOf = (room: string): Obb[] => {
  const b = buildingsByRoom[room];
  return b ? activeColliders(b.colliders, b.states) : [];
};

/** 행성 맵 방에 건물 상태가 없으면 만든다 */
const ensureBuildings = (room: string, mapConfig: any) => {
  const surface = roomSurface[room];
  if (!surface || surface.kind !== 'planet' || buildingsByRoom[room]) return;
  const parsed = parseLayout(mapConfig.layout);
  if (!parsed.ok) return;
  buildingsByRoom[room] = {
    layout: parsed.layout, states: createBuildingStates(parsed.layout),
    colliders: [...buildingColliders(parsed.layout, surface), ...propColliders(parsed.layout, surface)],
  };
};

/** 건물이 맞았을 때 공통 처리 (총알·스킬 둘 다). 건물은 쉬는 시간에도 맞는다 */
const damageBuildingAndNotify = (room: string, state: BuildingRuntime, amount: number, by: string) => {
  const now = Date.now();
  const result = hitBuilding(state, amount, now);
  if (result === 'ignored') return;
  io.to(room).emit('BUILDING_DAMAGED', { id: state.id, hp: state.hp, maxHp: state.maxHp, by });
  if (result === 'collapse') {
    io.to(room).emit('BUILDING_COLLAPSE', { id: state.id, collapseAt: state.collapseAt, serverNow: now });
  }
};

/** 주민이 맞았을 때 공통 처리 (총알·스킬 둘 다). 주민은 싸움 단계와 상관없이 아무 때나 맞는다 */
const damageResident = (room: string, r: Resident, attackerId: string, attackerName: string, damage: number) => {
  const result = hitResident(r, attackerId, damage, Date.now());
  if (result === 'ignored') return;
  io.to(room).emit('RESIDENT_DAMAGED', { id: r.id, hp: r.hp, attackerId });
  if (result === 'down') io.to(room).emit('RESIDENT_DOWN', { id: r.id, by: attackerName });
};

// ─── 보스 어그로 ──────────────────────────────────────
const aggroOf = (room: string, monster: any): BossAggro => {
  let a = bossAggros.get(monster);
  if (!a) {
    a = newBossAggro(monster.position, surfaceOf(room), Date.now());
    bossAggros.set(monster, a);
  }
  return a;
};

const aggroWorld = (room: string): AggroWorld => ({
  surface: surfaceOf(room),
  graph: residents[room]?.world.graph ?? null,
  colliders: blockersOf(room),
  players: playersIn(room).filter(p => p.position).map(p => ({ id: p.id, pos: p.position, alive: p.hp > 0 })),
  rand: Math.random,
  now: Date.now(),
});

const bossBody = (monster: any): BossBody => ({
  pos: monster.position, hp: monster.hp, maxHp: monster.maxHp, baseSpeed: monster.baseSpeed,
  slowMul: effectiveSpeed(monster, Date.now()) / monster.baseSpeed,
});

/** MONSTER_SPAWN에 보내는 모양: 보스 정보 + 보는 방향·상태·노리는 사람 */
const monsterPayload = (room: string, monster: any) => {
  const { heading, state, targetId } = aggroOf(room, monster);
  return { ...monster, heading, state, targetId };
};

const emitBossHealed = (room: string, monster: any) =>
  io.to(room).emit('MONSTER_HEALED', { id: monster.id, hp: monster.hp, maxHp: monster.maxHp });

/** 총·스킬 공통 보스 피해 */
const damageBoss = (room: string, attackerId: string, amount: number, label: string) => {
  const monster = monsters[room];
  if (!monster || !monster.alive) return;
  const { dealt, ambush, killed } = applyBossDamage(
    monster, aggroOf(room, monster), bossBody(monster), aggroWorld(room), attackerId, amount,
  );
  if (ambush) io.to(room).emit('BOSS_AMBUSH', { playerId: attackerId, damage: dealt });
  if (killed) onBossDefeated(room, label);
  else io.to(room).emit('MONSTER_DAMAGED', { id: monster.id, hp: monster.hp, maxHp: monster.maxHp, scale: 1.0 });
};

const bossNoise = (room: string, pos: Vec3) => {
  const monster = monsters[room];
  if (!monster || !monster.alive || !pos) return;
  onNoise(aggroOf(room, monster), monster.position, pos, aggroWorld(room));
};

const skillCtx: SkillContext = {
  players, monsters, dummies, workshopRooms, registry,
  surfaceOf,
  residentsOf: (room) => residents[room]?.list,
  buildingTarget: (room, id) => {
    const st = buildingsByRoom[room];
    const state = st?.states[id];
    const b = st?.layout.buildings.find(x => x.id === id);
    if (!st || !state || !b || state.state !== 'standing') return null;
    return { ref: state, pos: surfaceOf(room).snapToGround(latLonToDir(b.lat, b.lon), 0), radius: footprintRadius(b) };
  },
  damageBuilding: (room, state, amount, attackerName) => damageBuildingAndNotify(room, state, amount, attackerName),
  damageResident: (room, r, attackerId, attackerName, damage) => damageResident(room, r, attackerId, attackerName, damage),
  onBossDefeated: (room, label) => onBossDefeated(room, label),
  damageAllowed: (room) => damageAllowed(rounds[room]),
  damageBoss: (room, attackerId, amount, label) => damageBoss(room, attackerId, amount, label),
  bossStatusApplied: (room, attackerId) => {
    const monster = monsters[room];
    if (monster && monster.alive) onBossStatus(aggroOf(room, monster), aggroWorld(room), attackerId);
  },
  noise: (room, pos) => bossNoise(room, pos),
};

const playersIn = (room: string) => Object.values(players).filter(p => p.mapId === room);

/** 방이 비었으면 그 방의 상태(연습장, 라운드, 보스)를 모두 정리한다 */
const releaseRoomIfEmpty = (room: string, leavingId: string) => {
  const remaining = Object.values(players).filter(p => p.id !== leavingId && p.mapId === room).length;
  if (remaining > 0) return;
  delete dummies[room];
  workshopRooms.delete(room);
  delete roomSurface[room];
  delete residents[room];
  delete buildingsByRoom[room];
  delete rounds[room];
  delete roomMapConfig[room];
  delete monsters[room];
  console.log(`[Round] 맵 ${room} 비어있음. 라운드/보스 정리.`);
};

const emitRound = (room: string) => {
  const r = rounds[room];
  if (r) io.to(room).emit('ROUND_STATE', toRoundState(r, Date.now()));
};

/** 현재 라운드에 맞는 보스를 스폰한다. DB 조회 중 상태가 바뀌면 포기한다. */
/** 보스 시작 위치. 행성이면 boss 스폰 지점 중 하나(땅 위), 평면이면 기존처럼 무작위 */
const bossSpawnPos = (surface: Surface) => {
  const points = surface.spawnPoints('boss');
  if (points.length === 0) return { ...surface.randomPoint(Math.random), y: 5 };
  const p = points[Math.floor(Math.random() * points.length)]!;
  return surface.snapToGround(p, 0);
};

const spawnBoss = async (room: string) => {
  const roundNo = rounds[room]?.round;
  const config = roomMapConfig[room];
  if (!roundNo || !config) return;
  try {
    const termRecord = await MonsterTermModel.findRandom();
    const monsterConfig = config.monsterId ? await MonsterModel.findById(config.monsterId) : null;

    const r = rounds[room];
    if (!r || r.phase !== 'fighting' || r.round !== roundNo || monsters[room]) return;

    const stats = bossStatsFor(roundNo, playersIn(room).length, {
      hp: monsterConfig?.hp || 300,
      speed: monsterConfig?.speed || 0.8,
    });
    const monster = {
      id: 'boss_slime',
      mapId: room,
      name: monsterConfig?.name || 'Boss Slime',
      glbFile: monsterConfig?.glbFile || 'monster.glb',
      position: bossSpawnPos(surfaceOf(room)),
      targetId: null,
      speed: stats.speed,
      baseSpeed: stats.speed,
      alive: true,
      hp: stats.hp,
      maxHp: stats.hp,
      scale: monsterConfig?.scale || 1.0,
      term: termRecord?.term,
      termDesc: termRecord?.description,
    };
    monsters[room] = monster;
    bossAggros.set(monster, newBossAggro(monster.position, surfaceOf(room), Date.now()));
    console.log(`[MonsterSpawn] Map:${room}, Round:${roundNo}, Name:${monster.name}, HP:${monster.hp}`);
    io.to(room).emit('MONSTER_SPAWN', monsterPayload(room, monster));
  } catch (err) {
    console.error('[SPAWN] Failed to spawn monster:', err);
    const r = rounds[room];
    if (r && spawnFailed(r, roundNo, Date.now())) emitRound(room); // 3초 뒤 다시 시도
  }
};

/** 휴식 시작: 방 전원을 HP 100으로. 쓰러진 사람은 랜덤 위치에서 부활 */
const reviveAll = (room: string) => {
  for (const p of playersIn(room)) {
    if (!(p.hp > 0)) {
      p.hp = 100;
      delete p.downedAt;
      p.position = pickRespawnPos(surfaceOf(room), null);
      io.to(room).emit('PLAYER_RESPAWN', { id: p.id, hp: p.hp, position: p.position });
    } else if (p.hp < 100) {
      p.hp = 100;
      io.to(room).emit('PLAYER_DAMAGED', {
        targetId: p.id, hp: p.hp, shooterId: 'system_heal', direction: { x: 0, y: 0, z: 0 },
      });
    }
  }
};

/** 보스 처치 공통 처리 (총/스킬). 같은 틱에 두 번 불려도 한 번만 처리된다. */
function onBossDefeated(room: string, label: string) {
  const m = monsters[room];
  if (!m) return;
  m.alive = false;
  m.hp = 0;
  delete monsters[room];
  io.to(room).emit('MONSTER_DEFEATED', { id: m.id });

  const r = rounds[room];
  if (!r) {
    io.to(room).emit('CHAT_MESSAGE', { sender: 'System', text: '보스 슬라임을 물리쳤습니다!' });
    return;
  }
  if (bossKilled(r, Date.now())) {
    io.to(room).emit('CHAT_MESSAGE', {
      sender: 'System',
      text: `★ 라운드 ${r.round} 클리어! 마지막 한 방: ${label} · 최고 기록 라운드 ${r.best}`,
    });
    emitRound(room);
  }
}

/** 맵별 접속자 수를 전체 소켓에 broadcast */
const broadcastMapPlayers = () => {
  const counts: Record<string, number> = {};
  for (const pid in players) {
    const mapId = players[pid].mapId;
    if (mapId) {
      counts[mapId] = (counts[mapId] || 0) + 1;
    }
  }
  io.emit('MAP_PLAYERS', counts);
};

io.on('connection', (socket: Socket) => {
  console.log(`플레이어 접속: ${socket.id}`);

  // 새로운 플레이어 생성 (캐릭터 선택 화면에서 전달된 데이터 사용)
  const auth = socket.handshake.auth as any;
  const playerName = String(auth?.playerName || '익명').slice(0, 12);

  players[socket.id] = {
    id:          socket.id,
    name:        playerName,
    mapId:       null,            // JOIN_MAP 전까지 null
    position:    { x: 0, y: 1, z: 0 },
    quaternion:  { _x: 0, _y: 0, _z: 0, _w: 1 },
    bodyColor:   auth?.bodyColor   ?? '#FFB7B2',
    flowerColor: auth?.flowerColor ?? '#FFB7B2',
    visorColor:  auth?.visorColor  ?? '#333333',
    flowerType:  auth?.flowerType  ?? 'daisy',
    visorType:   auth?.visorType   ?? 'normal',
    voiceId:     auth?.voiceId     ?? 'default',
    characterId: auth?.characterId ?? null,
    hp: 100,
    gliding: false,   // 글라이더를 펼친 상태 (current_players로 늦게 들어온 사람에게도 전달)
  };

  // 로비에 있는 클라이언트들에게 맵별 접속자 수 전송
  broadcastMapPlayers();

  registerSkillHandlers(io, socket, skillCtx);

  // ─── JOIN_MAP: 맵 선택 후 입장 ─────────────────────
  socket.on('JOIN_MAP', async (data: { mapId: any }) => {
    const mapId = Number(data.mapId);
    console.log(`[Socket] JOIN_MAP 요청: ID=${data.mapId} (Converted to: ${mapId})`);

    // DB에서 맵 설정 조회
    const mapConfig = await MapModel.findById(mapId);
    if (!mapConfig) {
      console.error(`[Socket] 맵을 찾을 수 없음: ID=${mapId}`);
      socket.emit('MAP_ERROR', { message: 'Map not found' });
      return;
    }

    console.log(`[Socket] 맵 발견: "${mapConfig.name}", 클라이언트에 MAP_CONFIG 전송`);
    const mapIdStr = String(mapConfig.id);
    if (!players[socket.id]) return; // 조회 중 접속 해제됨

    // 기존 룸이 있다면 나가기 (안전장치)
    if (players[socket.id].mapId) {
        const prevRoom = players[socket.id].mapId;
        socket.leave(prevRoom);
        registry.dropCasts(socket.id); // 쿨타임은 유지 (재입장으로 쿨타임 초기화 방지)
        if (prevRoom !== mapIdStr) releaseRoomIfEmpty(prevRoom, socket.id);
    }

    // 룸 입장
    socket.join(mapIdStr);
    players[socket.id].mapId = mapIdStr;
    players[socket.id].gliding = false; // 맵에 들어올 때는 접힌 상태
    // 쓰러진 채로 맵을 옮기면 시작하자마자 전멸 판정되지 않도록 되살린다
    if (!(players[socket.id].hp > 0)) {
      players[socket.id].hp = 100;
      delete players[socket.id].downedAt;
    }
    roomSurface[mapIdStr] = createSurface({
      shape: mapConfig.shape,
      floorSize: mapConfig.floorSize || 400,
      playZone: mapConfig.playZone || 80,
      seed: mapConfig.seed,
      planetRadius: mapConfig.planetRadius,
      layout: mapConfig.layout,
    });

    // 행성 맵은 스폰 지점에서 시작한다 (평면은 지금처럼 클라이언트가 정한다)
    const joinSurface = roomSurface[mapIdStr]!;
    if (joinSurface.kind === 'planet') {
      players[socket.id].position = pickRespawnPos(joinSurface, monsters[mapIdStr]?.position ?? null);
    }

    // 1. MAP_CONFIG 먼저 전송
    socket.emit('MAP_CONFIG', mapConfig);

    // 2. 현재 맵의 플레이어 목록 전송
    const roomPlayers: Record<string, any> = {};
    for (const pid in players) {
      if (players[pid].mapId === mapIdStr) {
        roomPlayers[pid] = players[pid];
      }
    }
    socket.emit('current_players', roomPlayers);

    // 3. 같은 맵 다른 플레이어들에게 신규 입장 알림
    socket.to(mapIdStr).emit('player_joined', players[socket.id]);
    if (joinSurface.kind === 'planet') {
      const me = players[socket.id];
      io.to(mapIdStr).emit('PLAYER_RESPAWN', { id: me.id, hp: me.hp, position: me.position });
    }

    // 맵별 접속자 수 갱신 브로드캐스트
    broadcastMapPlayers();

    // 4. 라운드 / 연습장 처리
    if (!mapConfig.isWorkshop && workshopRooms.has(mapIdStr)) {
      // 어드민이 연습장 설정을 끈 경우
      workshopRooms.delete(mapIdStr);
      delete dummies[mapIdStr];
    }

    if (mapConfig.isWorkshop) {
      // 연습장: 보스와 라운드 대신 허수아비
      delete rounds[mapIdStr];
      delete monsters[mapIdStr];
      workshopRooms.add(mapIdStr);
      dummies[mapIdStr] ??= createDummies();
      socket.emit('DUMMY_STATE', {
        dummies: dummies[mapIdStr].map(d => ({ id: d.id, position: d.position })),
      });
    } else {
      roomMapConfig[mapIdStr] = mapConfig;
      const round = (rounds[mapIdStr] ??= createRound(Date.now()));
      socket.emit('ROUND_STATE', toRoundState(round, Date.now()));
      if (monsters[mapIdStr]) socket.emit('MONSTER_SPAWN', monsterPayload(mapIdStr, monsters[mapIdStr]));
    }

    // 행성 맵이면 건물 상태를 만들고(첫 입장) 지금 상태를 보낸다
    ensureBuildings(mapIdStr, mapConfig);
    const bs = buildingsByRoom[mapIdStr];
    if (bs) socket.emit('BUILDINGS_INIT', { serverNow: Date.now(), buildings: Object.values(bs.states) });

    // 행성 맵이면 주민을 만들고(첫 입장) 지금 주민 상태를 보낸다
    await ensureResidents(mapIdStr, mapConfig);
    const rs = residents[mapIdStr];
    if (rs) {
      socket.emit('RESIDENTS_INIT', {
        residents: rs.list.map(r => ({ ...toResidentSnapshot(r), hp: r.hp, maxHp: RESIDENT.maxHp, look: r.look })),
      });
    }

    console.log(`플레이어 ${socket.id} → 맵 ${mapIdStr} 입장`);
  });

  // 위치 이동 시 상태 업데이트 (상태 동기화 모델)
  socket.on('MOVE', (data) => {
    const player = players[socket.id];
    if (!player || !player.mapId) return;
    
    player.position = data.position;
    if (data.quaternion) {
      player.quaternion = data.quaternion;
    }
    
    const update = buildStateUpdate(socket.id, data);
    player.gliding = update.gliding;

    // 해당 맵의 클라이언트에게만 브로드캐스팅
    socket.to(player.mapId).emit('STATE_UPDATE', update);
  });

  // 데미지 처리 이벤트
  socket.on('TAKE_DAMAGE', (data: { targetId: string, damage: number, shooterId: string, direction: {x: number, y: number, z: number} }) => {
    const player = players[socket.id];
    if (!player || !player.mapId) return;
    const room = player.mapId;
    if (!(player.hp > 0)) return; // 쓰러진 사람의 총알은 무효
    const damage = Math.min(40, Math.max(10, Number(data.damage) || 0));

    if (data.targetId === 'boss_slime') {
      damageBoss(room, socket.id, damage, String(player.name || '익명'));
      return;
    }

    if (data.targetId.startsWith('building_')) {
      // 건물은 아무 때나 맞는다 (damageAllowed 검사 없음). 거리만 확인한다
      const id = data.targetId.slice('building_'.length);
      const st = buildingsByRoom[room];
      const b = st?.layout.buildings.find(x => x.id === id);
      const state = st?.states[id];
      const pos = player.position;
      if (!st || !b || !state || !pos) return;
      const surface = surfaceOf(room);
      if (surface.distance(pos, surface.snapToGround(latLonToDir(b.lat, b.lon), 0)) > BUILDING_HIT_RANGE) return;
      damageBuildingAndNotify(room, state, damage, String(player.name || '익명'));
      return;
    }

    if (data.targetId.startsWith('resident_')) {
      // 주민은 아무 때나 맞는다 (damageAllowed 검사 없음). 거리만 확인한다
      const r = residents[room]?.list.find(x => x.id === data.targetId);
      const pos = player.position;
      if (!r || !pos || surfaceOf(room).distance(pos, r.pos) > RESIDENT_HIT_RANGE) return;
      damageResident(room, r, socket.id, String(player.name || '익명'), damage);
      return;
    }

    if (!damageAllowed(rounds[room])) return; // 휴식/배너 중에는 PvP 피해 없음
    const target = players[data.targetId];
    if (target && target.hp > 0 && target.mapId === room) {
      target.hp -= damage;
      if (target.hp <= 0) target.hp = 0;

      // 데미지 발생 알림 브로드캐스트 (해당 룸에만)
      io.to(room).emit('PLAYER_DAMAGED', {
        targetId: data.targetId,
        hp: target.hp,
        shooterId: data.shooterId,
        direction: data.direction
      });
    }
  });

  // 채팅 메시지 수신 및 전달
  socket.on('CHAT_MESSAGE', (data: { text: string }) => {
    const player = players[socket.id];
    if (!player || !player.mapId) return;
    const text = String(data?.text ?? '').slice(0, 200);
    if (!text.trim()) return;
    
    socket.to(player.mapId).emit('CHAT_MESSAGE', {
        sender: player.name || '익명',
        senderId: socket.id,
        text
    });
  });

  // 탄환 발사 이벤트 중계 (같은 맵 플레이어들에게만 전달)
  socket.on('SHOOT', (data: {
    origin: { x: number, y: number, z: number };
    direction: { x: number, y: number, z: number };
  }) => {
    const player = players[socket.id];
    if (!player || !player.mapId) return;
    
    socket.to(player.mapId).emit('SHOOT', {
      id: socket.id,
      origin: data.origin,
      direction: data.direction,
    });
    if (player.hp > 0) bossNoise(player.mapId, player.position);
  });

  socket.on('disconnect', () => {
    console.log(`플레이어 접속 해제: ${socket.id}`);
    const mapId = players[socket.id]?.mapId;
    registry.dropCaster(socket.id);
    if (mapId) {
      io.to(mapId).emit('player_left', socket.id);
      releaseRoomIfEmpty(mapId, socket.id);
    }
    delete players[socket.id];
    broadcastMapPlayers();
  });
});

// ─── 라운드 진행 + 몬스터 AI 및 충돌감지 루프 (약 100ms 마다) ─────────────
setInterval(() => {
  const now = Date.now();
  for (const room in rounds) {
    const r = rounds[room];
    if (!r) continue;
    const action = tickRound(r, now);
    if (action === 'spawn') {
      emitRound(room);
      void spawnBoss(room);
    } else if (action === 'startBreak') {
      reviveAll(room);
      emitRound(room);
    }

    // 쓰러짐 추적 (총/스킬/보스 접촉 등 모든 경로를 한 곳에서)
    const inRoom = playersIn(room);
    for (const p of inRoom) {
      if (syncDowned(p, now) === 'downed' && r.phase === 'fighting') {
        io.to(room).emit('PLAYER_DOWNED', {
          id: p.id, respawnAt: p.downedAt + ROUND_TIMING.autoReviveMs, serverNow: now,
        });
      }
    }

    if (r.phase === 'fighting' && isWipe(inRoom) && wiped(r, now)) {
      const m = monsters[room];
      if (m) {
        m.alive = false;
        delete monsters[room];
        io.to(room).emit('MONSTER_DEFEATED', { id: m.id });
      }
      io.to(room).emit('CHAT_MESSAGE', { sender: 'System', text: `모두 쓰러졌어요… 라운드 ${r.round} 다시 도전!` });
      emitRound(room);
    }

    // 자동 부활 (전멸 판정 뒤에 해야 혼자일 때는 패배가 된다)
    if (r.phase === 'fighting') {
      for (const p of inRoom) {
        if (!shouldAutoRevive(p, now)) continue;
        p.hp = 100;
        delete p.downedAt;
        p.position = pickRespawnPos(surfaceOf(room), monsters[room]?.position ?? null);
        io.to(room).emit('PLAYER_RESPAWN', { id: p.id, hp: p.hp, position: p.position });
      }
    }
  }

  // 주민 NPC: 방마다 이동·반격을 돌리고 위치를 한 번에 묶어 보낸다
  for (const room in residents) {
    const st = residents[room]!;
    const now = Date.now();
    st.world.players = playersIn(room).filter(p => p.position).map(p => ({ id: p.id, pos: p.position, alive: p.hp > 0 }));
    const events = tickResidents(st.list, st.world, 0.1, now, damageAllowed(rounds[room]));
    for (const e of events) {
      if (e.kind === 'attack') {
        const target = players[e.targetId!];
        if (!target || !(target.hp > 0) || target.mapId !== room) continue;
        target.hp = Math.max(0, target.hp - (e.damage ?? 0));
        io.to(room).emit('PLAYER_DAMAGED', { targetId: target.id, hp: target.hp, shooterId: e.residentId, direction: e.direction });
      } else if (e.kind === 'respawn') {
        const r = st.list.find(x => x.id === e.residentId)!;
        io.to(room).emit('RESIDENT_RESPAWN', { id: r.id, p: toResidentSnapshot(r).p, hp: r.hp });
      }
    }
    io.to(room).emit('RESIDENTS_UPDATE', { t: now, r: st.list.map(toResidentSnapshot) });
  }

  // 건물: 경고 시간이 끝나면 무너져 깔림 판정, 60초 뒤 재건
  for (const room in buildingsByRoom) {
    const st = buildingsByRoom[room]!;
    const surface = surfaceOf(room);
    const inRoom = playersIn(room).filter(p => p.position);
    const monster = monsters[room];
    const events = tickBuildings(
      st.states, st.layout, surface,
      {
        players: inRoom.map(p => ({ id: p.id, pos: p.position, alive: p.hp > 0 })),
        residents: (residents[room]?.list ?? []).map(r => ({ id: r.id, pos: r.pos, down: r.state === 'down' })),
        boss: monster && monster.alive ? { pos: monster.position } : null,
      },
      damageAllowed(rounds[room]), Date.now(),
    );
    for (const e of events) {
      if (e.kind === 'rebuilt') { io.to(room).emit('BUILDING_REBUILT', { id: e.id, hp: e.hp }); continue; }
      const shooterId = `building_${e.id}`;
      for (const pid of e.crushed.players) {
        const target = players[pid];
        if (!target || !(target.hp > 0)) continue;
        target.hp = 0;
        io.to(room).emit('PLAYER_DAMAGED', { targetId: pid, hp: 0, shooterId, direction: { x: 0, y: 0, z: 0 } });
      }
      for (const rid of e.crushed.residents) {
        const r = residents[room]?.list.find(x => x.id === rid);
        if (r) damageResident(room, r, shooterId, '무너진 건물', r.hp);
      }
      const boss = monsters[room];
      if (e.crushed.boss && boss) {
        const before = boss.hp;
        crushBoss(boss, {
          defeated: () => onBossDefeated(room, '무너진 건물'),
          damaged: () => {
            onBuildingCrush(aggroOf(room, boss), boss.position, before - boss.hp, Date.now());
            io.to(room).emit('MONSTER_DAMAGED', { id: boss.id, hp: boss.hp, maxHp: boss.maxHp, scale: 1.0 });
          },
        });
      }
      io.to(room).emit('BUILDING_IMPACT', { id: e.id, crushed: e.crushed });
    }
  }

  for (const mapId in monsters) {
    const monster = monsters[mapId];
    if (!monster || !monster.alive) continue;

    if (!playersIn(mapId).some(p => p.hp > 0)) continue; // 전멸 처리는 위 라운드 루프가 한다

    // 1. 순찰·발견·어그로 판단 (bossAggro)
    const surface = surfaceOf(mapId);
    const world = aggroWorld(mapId);
    const aggro = aggroOf(mapId, monster);
    const order = tickBossAggro(aggro, bossBody(monster), world, 100);

    // 2. 이동: 건물·소품에 막히면 벽을 따라 미끄러지고, 계속 막히면 옆으로 돌아간다
    if (order.moveTo) {
      const dist = surface.distance(monster.position, order.moveTo);
      const dir = surface.tangentToward(monster.position, order.moveTo);
      if (dir && dist > 0.1) {
        let nav = bossNav.get(monster);
        if (!nav) { nav = newBossNav(); bossNav.set(monster, nav); }
        const moved = stepBoss(surface, monster.position, dir, order.step, world.colliders, nav, world.now, dist);
        // 평면은 y를 그대로 둔다 (moveAlong이 y를 바꾸지 않음)
        monster.position = surface.kind === 'planet' ? surface.snapToGround(moved, 0) : moved;
      }
    }

    // 3. 접촉: 큰 피해를 주고 튕겨 낸다
    const target = order.contactTargetId ? players[order.contactTargetId] : null;
    if (target && target.hp > 0 && damageAllowed(rounds[mapId])
      && bossCanTouch(surface, monster.position, target.position, BOSS_AGGRO.contactRadius, world.colliders)) {
      target.hp = Math.max(0, target.hp - BOSS_AGGRO.contactDamage);
      const toBoss = surface.tangentToward(target.position, monster.position);
      io.to(mapId).emit('PLAYER_DAMAGED', {
        targetId: target.id,
        hp: target.hp,
        shooterId: 'boss_slime',
        direction: toBoss ? vec.scale(toBoss, -1) : aggro.heading, // 보스에서 멀어지는 방향
        knockback: BOSS_AGGRO.knockback,
      });
      onContact(aggro, target.id, world.now);
      if (target.hp === 0) {
        console.log(`[Monster] 슬라임이 ${target.id}를 처치함!`);
        monster.hp = Math.min(monster.maxHp, monster.hp + BOSS_AGGRO.contactHeal);
        emitBossHealed(mapId, monster);
      }
    }

    // 4. 도망 중 회복: 1초마다 모아서 알린다
    if (order.heal > 0) {
      const h = bossHeals.get(monster) ?? { since: world.now - 100, amount: 0 };
      h.amount += order.heal;
      bossHeals.set(monster, h);
      if (world.now - h.since >= 1000) {
        monster.hp = Math.min(monster.maxHp, monster.hp + h.amount);
        bossHeals.delete(monster);
        emitBossHealed(mapId, monster);
      }
    } else {
      bossHeals.delete(monster);
    }

    // 모든 플레이어에게 위치 전송
    io.to(mapId).emit('MONSTER_UPDATE', {
      id: monster.id,
      position: monster.position,
      heading: aggro.heading,
      state: aggro.state,
      targetId: aggro.targetId,
    });
  }

  // 연습장 허수아비 (연습장 방에는 몬스터가 없으므로 따로 돈다)
  for (const room in dummies) {
    const list = dummies[room];
    if (!list) continue;
    stepDummies(list, 100);
    io.to(room).emit('DUMMY_STATE', {
      dummies: list.map(d => ({ id: d.id, position: d.position })),
    });
  }
}, 100);

// ─── 주기적으로 플레이어 간 거리 체크 및 HP 회복 (1초 간격) ──────────
setInterval(() => {
  pruneSkillState(registry, Date.now());

  const playerIds = Object.keys(players);
  for (const id1 of playerIds) {
    const p1 = players[id1];
    if (!p1 || p1.hp >= 100) continue;

    let hasHealer = false;
    for (const id2 of playerIds) {
      if (id1 === id2) continue;
      const p2 = players[id2];
      if (!p2 || !(p2.hp > 0)) continue; // 쓰러진 플레이어는 회복해 줄 수 없다

      if (p1.mapId && p1.mapId === p2.mapId && surfaceOf(p1.mapId).distance(p1.position, p2.position) < 2.5) { // 동일 맵 내 표면 거리 2.5유닛 이내면 회복
        hasHealer = true;
        break;
      }
    }

    if (hasHealer) {
      p1.hp = Math.min(100, p1.hp + 10);
      io.to(p1.mapId).emit('PLAYER_DAMAGED', {
        targetId: p1.id,
        hp: p1.hp,
        shooterId: 'system_heal',
        direction: { x: 0, y: 0, z: 0 }
      });
    }
  }
}, 1000);

server.listen(PORT, () => {
  console.log(`🚀 웹소켓 게임 서버 가동 중 (포트 ${PORT})...`);
});
