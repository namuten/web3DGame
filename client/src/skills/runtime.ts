import * as THREE from 'three';
import { deriveStats } from './rules';
import type { SkillDef, DerivedStats } from './rules';
import { getSkill, ensureSkill } from './library';
import { getSlots, getCooldownRemaining, getDraftCooldownRemaining, startCooldown, getDraft } from './loadout';
import { createBallMesh, createBurstMesh, createZoneMesh, disposeObject, setOpacity, showSkillNumber } from './visuals';
import { socket, sendUseSkill, sendSkillHit } from '../network/socket';
import type { SkillCastEvent } from '../network/socket';
import { otherPlayers } from '../network/players';
import { playerMesh, isLocalAlive, getSkillAim } from '../game/player';
import { monsterManager } from '../game/monster';
import { worldCollidables, currentMapConfig } from '../game/world';
import { getSurface, toVec3, toThree } from '../game/surfaceState';
import { residentPositions } from '../game/residents';
import { standingBuildingsWithin } from '../game/buildingFx';
import { getDummyMeshes } from '../game/dummies';

// ─── 상수 ──────────────────────────────────────────────────────
const MAX_CASTS_PER_PLAYER = 5;
const HOMING_RANGE = 20;
const HOMING_TURN_RATE = 3; // rad/s
const BURST_GROW_SEC = 0.3;
const BURST_FADE_SEC = 0.2;
const ZONE_MAX_PLACE_DIST = 15;
const ZONE_TICK_MS = 500;
const PENDING_TIMEOUT_MS = 3000;
const PLAYER_HIT_RADIUS = 0.8;
const BOSS_HIT_RADIUS = 5;
const AIM_FORWARD = 0.5;

type CastKind = 'ball' | 'burst' | 'zone';

interface ActiveCast {
  casterId: string;
  castId: string | null;
  skillKey: number | null; // skillId, draft면 null
  isLocal: boolean;
  pending: boolean;
  createdAt: number;
  def: SkillDef;
  stats: DerivedStats;
  kind: CastKind;
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  age: number; // 초
  traveled: number;
  hitOnce: Set<string>;
  zoneLastHit: Map<string, number>;
  queuedHits: string[];
}

interface Target { id: string; pos: THREE.Vector3; radius: number; isPlayer: boolean }

const casts: ActiveCast[] = [];
// 연출이 먼저 끝났지만 아직 SKILL_CAST를 못 받은 내 시전 (늦게 온 castId로 명중을 보내기 위해)
interface AwaitingCast { skillKey: number | null; createdAt: number; queuedHits: string[] }
let awaiting: AwaitingCast[] = [];
const knownHp = new Map<string, number>();
const lastSkillHitAt = new Map<string, number>();
const raycaster = new THREE.Raycaster();

const myId = (): string => socket.id ?? 'local';

// ─── 대상 목록 ────────────────────────────────────────────────
const collectTargets = (excludeId: string, includeSelf: boolean): Target[] => {
  const list: Target[] = [];
  for (const id in otherPlayers) {
    if (id === excludeId) continue;
    list.push({ id, pos: otherPlayers[id].position, radius: PLAYER_HIT_RADIUS, isPlayer: true });
  }
  const me = myId();
  if (me !== excludeId || includeSelf) {
    list.push({ id: me, pos: playerMesh.position, radius: PLAYER_HIT_RADIUS, isPlayer: true });
  }
  const boss = monsterManager.monsterMesh;
  if (boss) {
    const bossId = (boss.userData && boss.userData.monsterId) || 'boss_slime';
    list.push({ id: bossId, pos: boss.position, radius: BOSS_HIT_RADIUS, isPlayer: false });
  }
  for (const res of residentPositions()) {
    list.push({ id: res.id, pos: res.pos, radius: PLAYER_HIT_RADIUS, isPlayer: false });
  }
  for (const d of getDummyMeshes()) {
    list.push({ id: d.userData.dummyId, pos: d.position, radius: PLAYER_HIT_RADIUS, isPlayer: false });
  }
  return list;
};

// 시전자 클라이언트가 명중 판정할 대상 (쓰러진 플레이어는 회복만 받는다)
const hitTargets = (c: ActiveCast): Target[] => {
  const selfAllowed = c.def.effect === 'heal' && c.kind !== 'ball';
  return collectTargets(c.casterId, selfAllowed).filter((t) => {
    if (!t.isPlayer) return c.def.effect !== 'heal';
    const hp = knownHp.get(t.id) ?? 100;
    // 회복은 hp가 가득 찬 대상에게 쓰지 않는다 (시전당 회복 상한을 낭비하지 않게)
    return c.def.effect === 'heal' ? hp < 100 : hp > 0;
  });
};

// 표면 거리 (평면에서는 XZ 거리)
const horizDist = (a: THREE.Vector3, b: THREE.Vector3): number => getSurface().distance(toVec3(a), toVec3(b));

// ─── 명중 보고 ────────────────────────────────────────────────
const reportHit = (c: ActiveCast, targetId: string): void => {
  lastSkillHitAt.set(targetId, Date.now());
  if (c.castId) sendSkillHit(c.castId, targetId);
  else c.queuedHits.push(targetId);
};

const distinctHits = (c: ActiveCast): number => (c.kind === 'zone' ? c.zoneLastHit.size : c.hitOnce.size);

const canHitNew = (c: ActiveCast, id: string): boolean =>
  c.kind === 'zone' ? c.zoneLastHit.has(id) || distinctHits(c) < c.stats.maxTargets
    : !c.hitOnce.has(id) && distinctHits(c) < c.stats.maxTargets;

// ─── 연출 생성 ────────────────────────────────────────────────
const castKindOf = (def: SkillDef): CastKind =>
  def.shape === 'zone' ? 'zone' : def.motion === 'burst' ? 'burst' : 'ball';

const createCast = (
  casterId: string,
  skillKey: number | null,
  def: SkillDef,
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  isLocal: boolean,
): ActiveCast => {
  const stats = deriveStats(def);
  const kind = castKindOf(def);
  const surface = getSurface();
  // 접평면에 투영한 방향. 길이가 0이면 접평면의 기본 앞쪽
  const dir = toThree(surface.project(toVec3(origin), toVec3(direction)));
  if (dir.lengthSq() < 1e-6) toThree(surface.tangentBasis(toVec3(origin)).forward, dir);
  dir.normalize();

  let mesh: THREE.Object3D;
  const pos = origin.clone();
  if (kind === 'ball') {
    mesh = createBallMesh(def.color, stats.areaRadius);
  } else if (kind === 'burst') {
    mesh = createBurstMesh(def.color);
  } else {
    // 발 위치 = aim origin에서 앞쪽 오프셋을 되돌린 지점
    const feet = origin.clone().addScaledVector(dir, -AIM_FORWARD);
    if (def.motion === 'straight') feet.addScaledVector(dir, Math.min(stats.maxDistance, ZONE_MAX_PLACE_DIST));
    // 행성은 땅 삼각형 보간 때문에 장판이 경사에 묻히기 쉬워 조금 더 띄운다
    toThree(surface.snapToGround(toVec3(feet), surface.kind === 'planet' ? 0.15 : 0.05), pos);
    mesh = createZoneMesh(def.color, stats.areaRadius);
    // 장판을 땅의 위쪽 방향에 맞춰 눕힌다 (평면에서는 회전 없음)
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toThree(surface.up(toVec3(pos))));
  }
  mesh.position.copy(pos);

  const c: ActiveCast = {
    casterId, castId: null, skillKey, isLocal, pending: isLocal, createdAt: Date.now(),
    def, stats, kind, mesh, pos, dir, age: 0, traveled: 0,
    hitOnce: new Set(), zoneLastHit: new Map(), queuedHits: [],
  };
  casts.push(c);

  // 플레이어 1명당 활성 연출 상한 — 가장 오래된 것부터 지운다
  const mine = casts.filter(x => x.casterId === casterId);
  for (let i = 0; i < mine.length - MAX_CASTS_PER_PLAYER; i++) removeCast(mine[i]);
  return c;
};

const removeCast = (c: ActiveCast, cancelled = false): void => {
  const idx = casts.indexOf(c);
  if (idx < 0) return;
  casts.splice(idx, 1);
  disposeObject(c.mesh);
  if (c.pending && !cancelled) {
    awaiting.push({ skillKey: c.skillKey, createdAt: c.createdAt, queuedHits: c.queuedHits });
  }
};

// ─── 입력 ─────────────────────────────────────────────────────
const isFresh = (x: { createdAt: number }): boolean => Date.now() - x.createdAt < PENDING_TIMEOUT_MS;

const hasPending = (skillKey: number | null): boolean => {
  awaiting = awaiting.filter(isFresh);
  return casts.some(c => c.pending && c.skillKey === skillKey && isFresh(c))
    || awaiting.some(a => a.skillKey === skillKey);
};

const castLocal = (skillKey: number | null, def: SkillDef): void => {
  if (hasPending(skillKey)) return;
  const aim = getSkillAim();
  const base = { origin: { x: aim.origin.x, y: aim.origin.y, z: aim.origin.z }, direction: { x: aim.direction.x, y: aim.direction.y, z: aim.direction.z } };
  if (skillKey === null) sendUseSkill({ ...base, draft: def });
  else sendUseSkill({ ...base, skillId: skillKey });
  createCast(myId(), skillKey, def, aim.origin, aim.direction, true);
};

export const initSkillInput = (): void => {
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Digit1' && e.code !== 'Digit2' && e.code !== 'Digit3') return;
    if (e.repeat) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (!currentMapConfig || !isLocalAlive()) return;

    const slot = Number(e.code.slice(5)) - 1;
    const draft = getDraft();
    if (slot === 0 && currentMapConfig.isWorkshop && draft) {
      if (getDraftCooldownRemaining() > 0) return;
      castLocal(null, draft);
      return;
    }

    const id = getSlots()[slot];
    if (id === null || id === undefined) return;
    if (getCooldownRemaining(slot) > 0) return;
    const rec = getSkill(id);
    if (!rec) { void ensureSkill(id); return; }
    castLocal(id, rec);
  });
};

// ─── 네트워크 이벤트 ──────────────────────────────────────────
export const spawnCast = (ev: SkillCastEvent): void => {
  if (ev.casterId === socket.id) {
    startCooldown(ev.skillId ?? 'draft', ev.cooldownMs);
    const c = casts.find(x => x.pending && x.skillKey === ev.skillId);
    if (!c) {
      const a = awaiting.find(x => x.skillKey === ev.skillId);
      if (a) {
        awaiting.splice(awaiting.indexOf(a), 1);
        for (const t of a.queuedHits) sendSkillHit(ev.castId, t);
      }
      return;
    }
    c.pending = false;
    c.castId = ev.castId;
    for (const t of c.queuedHits) sendSkillHit(ev.castId, t);
    c.queuedHits.length = 0;
    return;
  }

  const origin = new THREE.Vector3(ev.origin.x, ev.origin.y, ev.origin.z);
  const dir = new THREE.Vector3(ev.direction.x, ev.direction.y, ev.direction.z);
  if (ev.draft) {
    createCast(ev.casterId, null, ev.draft, origin, dir, false);
    return;
  }
  if (ev.skillId === null) return;
  if (ev.def) {
    createCast(ev.casterId, ev.skillId, ev.def, origin, dir, false);
    return;
  }
  const cached = getSkill(ev.skillId);
  if (cached) {
    createCast(ev.casterId, ev.skillId, cached, origin, dir, false);
    return;
  }
  void ensureSkill(ev.skillId).then((rec) => {
    if (rec) createCast(ev.casterId, rec.id, rec, origin, dir, false);
  });
};

export const cancelPendingCast = (skillId: number | null): void => {
  const c = casts.find(x => x.pending && x.skillKey === skillId);
  if (c) { removeCast(c, true); return; }
  const a = awaiting.find(x => x.skillKey === skillId);
  if (a) awaiting.splice(awaiting.indexOf(a), 1);
};

export const clearSkills = (): void => {
  for (const c of casts.slice()) removeCast(c, true);
  awaiting = [];
};

// ─── HP 숫자 표시 (PLAYER_DAMAGED) ───────────────────────────
export const setKnownHp = (id: string, hp: number): void => {
  if (typeof hp === 'number') knownHp.set(id, hp);
};

export const showPlayerHpChange = (targetId: string, hp: number, shooterId: string, targetObj?: THREE.Object3D): void => {
  const prev = knownHp.get(targetId) ?? 100;
  knownHp.set(targetId, hp);
  const delta = Math.round(hp - prev);
  if (delta === 0) return;
  // 내 기본 공격은 bullets.ts가 이미 숫자를 띄운다 — 스킬로 맞힌 직후일 때만 표시
  if (delta < 0 && shooterId === socket.id && Date.now() - (lastSkillHitAt.get(targetId) ?? 0) > 1500) return;
  const obj = targetObj ?? (targetId === socket.id ? playerMesh : otherPlayers[targetId]);
  if (!obj) return;
  showSkillNumber(obj.position, delta > 0 ? 'heal' : 'damage', Math.abs(delta));
};

// ─── 매 프레임 ────────────────────────────────────────────────
const nearestHomingTarget = (c: ActiveCast): THREE.Vector3 | null => {
  let best: THREE.Vector3 | null = null;
  let bestD = HOMING_RANGE;
  for (const t of collectTargets(c.casterId, false)) {
    const d = horizDist(c.pos, t.pos);
    if (d < bestD) { bestD = d; best = t.pos; }
  }
  return best;
};

const steerHoming = (c: ActiveCast, dt: number): void => {
  const target = nearestHomingTarget(c);
  if (!target) return;
  const surface = getSurface();
  const up = toThree(surface.up(toVec3(c.pos)));
  const want = toThree(surface.project(toVec3(c.pos), { x: target.x - c.pos.x, y: target.y - c.pos.y, z: target.z - c.pos.z }));
  if (want.lengthSq() < 1e-6) return;
  want.normalize();
  const angle = c.dir.angleTo(want);
  if (angle < 1e-4) return;
  const maxTurn = HOMING_TURN_RATE * dt;
  const side = new THREE.Vector3().crossVectors(c.dir, want).dot(up); // up축 기준 회전 방향
  const turn = Math.min(angle, maxTurn) * (side <= 0 ? -1 : 1);
  c.dir.applyAxisAngle(up, turn);
  toThree(surface.project(toVec3(c.pos), toVec3(c.dir)), c.dir).normalize();
};

// 공이 부딪힌 벽 메시 (없으면 null). 건물이면 userData.buildingId가 있다.
const hitsWall = (c: ActiveCast, step: number): THREE.Object3D | null => {
  const walls = worldCollidables.filter(o => !o.userData.isFloor);
  if (walls.length === 0) return null;
  raycaster.set(c.pos, c.dir);
  raycaster.far = step + c.stats.areaRadius;
  const hits = raycaster.intersectObjects(walls, true);
  return hits.length > 0 ? hits[0].object : null;
};

// 공: 발 기준 높이 띠 안에서 수평 거리로 판정
// 이번 프레임 이동 구간(from→to)과 대상 사이의 수평 최단 거리로 판정 (프레임이 느려도 관통하지 않게).
// 공은 수평으로만 날고 지형 높이가 제각각이라 높이는 보지 않는다.
const ballHitsTarget = (c: ActiveCast, from: THREE.Vector3, t: Target): boolean => {
  // 접평면에 투영한 이동 구간 위에서 대상과 가장 가까운 점을 찾는다
  const surface = getSurface();
  const f = toVec3(from);
  const seg = toThree(surface.project(f, toVec3(c.pos.clone().sub(from))));
  const rel = toThree(surface.project(f, toVec3(t.pos.clone().sub(from))));
  const len2 = seg.lengthSq();
  const k = len2 > 0 ? Math.max(0, Math.min(1, rel.dot(seg) / len2)) : 0;
  const closest = from.clone().addScaledVector(seg, k);
  const d = surface.distance(toVec3(closest), toVec3(t.pos));
  return d <= c.stats.areaRadius + t.radius;
};

const updateBall = (c: ActiveCast, dt: number): boolean => {
  if (c.def.motion === 'homing') steerHoming(c, dt);
  const step = c.stats.projectileSpeed * dt;
  const wall = hitsWall(c, step);
  if (wall) {
    // 피해 스킬이 건물에 맞으면 건물에 피해를 준다 (회복·감속·넉백은 영향 없음)
    if (c.isLocal && c.def.effect === 'damage' && wall.userData.buildingId) reportHit(c, 'building_' + wall.userData.buildingId);
    return false;
  }
  const from = c.pos.clone();
  const moved = getSurface().moveAlong(toVec3(c.pos), toVec3(c.dir), step);
  toThree(moved.pos, c.pos);
  toThree(moved.dir, c.dir);
  c.traveled += step;
  c.mesh.position.copy(c.pos);
  if (c.isLocal) {
    for (const t of hitTargets(c)) {
      if (canHitNew(c, t.id) && ballHitsTarget(c, from, t)) {
        c.hitOnce.add(t.id);
        reportHit(c, t.id);
        return false; // 공은 한 대상만 맞히고 사라진다
      }
    }
  }
  return c.traveled < c.stats.maxDistance;
};

const updateBurst = (c: ActiveCast): boolean => {
  const grow = Math.min(1, c.age / BURST_GROW_SEC);
  const radius = Math.max(0.01, c.stats.areaRadius * grow);
  c.mesh.scale.setScalar(radius);
  if (c.age > BURST_GROW_SEC) setOpacity(c.mesh, Math.max(0, 1 - (c.age - BURST_GROW_SEC) / BURST_FADE_SEC));
  if (c.isLocal && grow > 0) {
    for (const t of hitTargets(c)) {
      if (canHitNew(c, t.id) && horizDist(c.pos, t.pos) <= radius + t.radius * 0.5) {
        c.hitOnce.add(t.id);
        reportHit(c, t.id);
      }
    }
    // 피해 스킬이 건물 바닥 사각형에 닿으면 건물마다 한 번 (maxTargets 규칙은 hitOnce를 같이 쓴다)
    if (c.def.effect === 'damage') {
      for (const id of standingBuildingsWithin(c.pos, radius)) {
        const tid = 'building_' + id;
        if (!canHitNew(c, tid)) continue;
        c.hitOnce.add(tid);
        reportHit(c, tid);
      }
    }
  }
  return c.age < BURST_GROW_SEC + BURST_FADE_SEC;
};

const updateZone = (c: ActiveCast): boolean => {
  const durSec = c.stats.zoneDurationMs / 1000;
  if (c.age > durSec - 0.3) setOpacity(c.mesh, Math.max(0, (durSec - c.age) / 0.3));
  if (c.isLocal) {
    const now = Date.now();
    for (const t of hitTargets(c)) {
      if (horizDist(c.pos, t.pos) > c.stats.areaRadius) continue;
      if (!canHitNew(c, t.id)) continue;
      const last = c.zoneLastHit.get(t.id);
      if (last !== undefined && now - last < ZONE_TICK_MS) continue;
      c.zoneLastHit.set(t.id, now);
      reportHit(c, t.id);
    }
    // 피해 장판이 건물 바닥 사각형에 닿으면 같은 틱 주기로 건물에도 (maxTargets 규칙 공유)
    if (c.def.effect === 'damage') {
      for (const id of standingBuildingsWithin(c.pos, c.stats.areaRadius)) {
        const tid = 'building_' + id;
        if (!canHitNew(c, tid)) continue;
        const last = c.zoneLastHit.get(tid);
        if (last !== undefined && now - last < ZONE_TICK_MS) continue;
        c.zoneLastHit.set(tid, now);
        reportHit(c, tid);
      }
    }
  }
  return c.age < durSec;
};

export const updateSkills = (dt: number): void => {
  for (const c of casts.slice()) {
    c.age += dt;
    let alive: boolean;
    if (c.kind === 'ball') alive = updateBall(c, dt);
    else if (c.kind === 'burst') alive = updateBurst(c);
    else alive = updateZone(c);
    if (!alive) removeCast(c);
  }
};
