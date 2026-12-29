import type { Server, Socket } from 'socket.io';
import { CastRegistry } from './castRegistry.js';
import type { Vec3 } from './castRegistry.js';
import { vec } from '../surface/index.js';
import type { Surface } from '../surface/index.js';
import { validateSkillDef, deriveStats } from './rules.js';
import type { SkillDef } from './rules.js';
import { applyMonsterStatus } from './monsterStatus.js';
import type { Dummy } from './dummies.js';
import type { Resident } from '../game/residents.js';
import type { BuildingRuntime } from '../game/buildingState.js';
import * as SkillModel from '../models/Skill.js';
import type { SkillRecord } from '../models/Skill.js';

export interface SkillContext {
  players: Record<string, any>;
  monsters: Record<string, any>;
  dummies: Record<string, Dummy[]>;
  workshopRooms: Set<string>;
  registry: CastRegistry;
  surfaceOf(room: string): Surface;
  /** 보스 처치 공통 처리 (라운드 승리 판정 포함). label은 채팅에 쓰는 막타 표시 */
  onBossDefeated(room: string, label: string): void;
  /** 이 방에서 지금 플레이어 피해(damage/slow/knockback)가 허용되는지 */
  damageAllowed(room: string): boolean;
  /** 이 방의 주민 목록 (행성 맵만. 없으면 undefined) */
  residentsOf(room: string): Resident[] | undefined;
  /** 서 있는 건물을 대상으로 찾는다 (행성 맵만). pos는 건물 중심 */
  buildingTarget(room: string, buildingId: string): { ref: BuildingRuntime; pos: Vec3; radius: number } | null;
  /** 건물에 피해를 준다 (알림·붕괴 시작은 호출된 쪽이 한다) */
  damageBuilding(room: string, building: BuildingRuntime, amount: number, attackerName: string): void;
  /** 주민에게 피해를 준다 (도망·반격·쓰러짐 처리와 알림은 호출된 쪽이 한다) */
  damageResident(room: string, resident: Resident, attackerId: string, attackerName: string, damage: number): void;
  /** 보스에게 피해를 준다 (기습·어그로·알림·처치까지). label은 처치 때 채팅에 쓴다. 총도 같은 함수를 쓴다 */
  damageBoss(room: string, attackerId: string, amount: number, label: string): void;
  /** 보스에게 둔화·밀치기가 실제로 걸렸다 (어그로) */
  bossStatusApplied(room: string, attackerId: string): void;
  /** 총이나 스킬 소리가 났다 */
  noise(room: string, pos: Vec3): void;
}

const SLOW_DURATION_MS = 2000;
const MAX_ORIGIN_DIST = 6; // client origin (flower) may be slightly ahead of the player; compare surface distance only
const SKILL_CACHE_TTL_MS = 10_000;
const MAX_ID_LEN = 64;

// Extra per-cast info the registry does not keep (needed for knockback direction and kill messages).
interface CastMeta {
  casterId: string;
  origin: Vec3;
  direction: Vec3;
  label: string; // "{creatorName}" or, for drafts, the caster's name
  effect: SkillDef['effect'];
  expiresAt: number;
}
const castMeta = new Map<string, CastMeta>();

const skillCache = new Map<number, { rec: SkillRecord | null; at: number }>();

async function getSkill(id: number, now: number): Promise<SkillRecord | null> {
  const hit = skillCache.get(id);
  if (hit && now - hit.at < SKILL_CACHE_TTL_MS) return hit.rec;
  const rec = await SkillModel.findById(id);
  skillCache.set(id, { rec, at: Date.now() });
  return rec;
}

/** Called once per second from the server loop. */
export function pruneSkillState(registry: CastRegistry, now: number): void {
  registry.prune(now);
  for (const [id, m] of castMeta) if (now > m.expiresAt) castMeta.delete(id);
  for (const [id, c] of skillCache) if (now - c.at >= SKILL_CACHE_TTL_MS) skillCache.delete(id);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LEN;

function parseVec3(v: unknown): Vec3 | null {
  if (!isObj(v)) return null;
  const { x, y, z } = v;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(z)) return null;
  return { x, y, z };
}

type Target =
  | { kind: 'player'; ref: any; pos: Vec3 }
  | { kind: 'boss'; ref: any; pos: Vec3 }
  | { kind: 'dummy'; ref: Dummy; pos: Vec3 }
  | { kind: 'resident'; ref: Resident; pos: Vec3 }
  | { kind: 'building'; ref: BuildingRuntime; pos: Vec3; radius: number };

/** 스킬 사거리 거리. 건물은 중심이 아니라 가장자리(바닥 대각선 반지름만큼 안쪽) 기준 */
export function rangeDistanceFor(surface: Surface, target: { kind: string; radius?: number }) {
  const radius = target.kind === 'building' ? (target.radius ?? 0) : 0;
  return (a: Vec3, b: Vec3) => Math.max(0, surface.distance(a, b) - radius);
}

export function resolveTarget(ctx: SkillContext, room: string, targetId: string): Target | null {
  if (Object.prototype.hasOwnProperty.call(ctx.players, targetId)) {
    const p = ctx.players[targetId];
    if (p && p.mapId === room) {
      const pos = parseVec3(p.position);
      return pos ? { kind: 'player', ref: p, pos } : null;
    }
    return null;
  }
  const m = ctx.monsters[room];
  if (m && m.alive && m.id === targetId) {
    const pos = parseVec3(m.position);
    return pos ? { kind: 'boss', ref: m, pos } : null;
  }
  if (targetId.startsWith('building_')) {
    const t = ctx.buildingTarget(room, targetId.slice('building_'.length));
    return t ? { kind: 'building', ref: t.ref, pos: t.pos, radius: t.radius } : null;
  }
  if (targetId.startsWith('resident_')) {
    const r = ctx.residentsOf(room)?.find((x) => x.id === targetId);
    return r && r.state !== 'down' ? { kind: 'resident', ref: r, pos: r.pos } : null;
  }
  const d = ctx.dummies[room]?.find((x) => x.id === targetId);
  if (d) return { kind: 'dummy', ref: d, pos: d.position };
  return null;
}

/** 건물은 damage 효과만 받는다 (회복·감속·넉백은 영향 없음) */
export function applyBuildingEffect(
  ctx: SkillContext, room: string, building: BuildingRuntime, effect: SkillDef['effect'], amount: number, attackerName: string,
): void {
  if (effect === 'damage') ctx.damageBuilding(room, building, amount, attackerName);
}

export function registerSkillHandlers(io: Server, socket: Socket, ctx: SkillContext): void {
  const reject = (reason: string, skillId: number | null) => {
    socket.emit('SKILL_REJECTED', { reason, skillId });
  };

  socket.on('USE_SKILL', async (data: unknown) => {
    let skillId: number | null = null;
    try {
      if (!isObj(data)) return;
      const origin = parseVec3(data.origin);
      const direction = parseVec3(data.direction);
      if (!origin || !direction) return;

      const player = ctx.players[socket.id];
      if (!player || !player.mapId) return;
      const room: string = player.mapId;
      const pp = parseVec3(player.position);
      if (pp && ctx.surfaceOf(room).distance(origin, pp) > MAX_ORIGIN_DIST) return reject('bad_origin', typeof data.skillId === 'number' && data.draft == null ? data.skillId : null);

      const isDraft = data.draft !== undefined && data.draft !== null;
      let def: SkillDef;
      let cooldownKey: string;
      let label: string;

      if (isDraft) {
        if (!ctx.workshopRooms.has(room)) return reject('draft_not_allowed', null);
        const v = validateSkillDef(data.draft);
        if (!v.ok) return reject('invalid_draft', null);
        def = v.def;
        cooldownKey = 'draft';
        label = String(player.name || '익명');
      } else {
        const raw = data.skillId;
        if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0) return;
        skillId = raw;
        if (!(player.hp > 0)) return reject('dead', skillId);

        let rec: SkillRecord | null;
        try {
          rec = await getSkill(skillId, Date.now());
        } catch (err) {
          console.error('[Skill] findById failed:', err);
          return reject('server_error', skillId);
        }
        if (!rec) return reject('unknown_skill', skillId);
        const v = validateSkillDef(rec);
        if (!v.ok) return reject('unknown_skill', skillId);
        def = v.def;
        cooldownKey = String(skillId);
        label = String(rec.creatorName || '익명');

        // State may have changed while waiting for the DB.
        if (ctx.players[socket.id] !== player || player.mapId !== room) return;
      }

      if (!(player.hp > 0)) return reject('dead', skillId);

      const now = Date.now();
      const r = ctx.registry.tryCast(socket.id, cooldownKey, def, origin, now);
      if (!r.ok) return reject(r.reason, skillId);

      const derived = deriveStats(def);
      castMeta.set(r.castId, {
        casterId: socket.id, origin, direction, label, effect: def.effect, expiresAt: now + derived.lifetimeMs,
      });
      io.to(room).emit('SKILL_CAST', {
        castId: r.castId,
        casterId: socket.id,
        skillId,
        draft: isDraft ? def : null,
        def,
        origin,
        direction,
        cooldownMs: derived.cooldownMs,
      });
      ctx.noise(room, origin);
    } catch (err) {
      console.error('[Skill] USE_SKILL failed:', err);
      reject('server_error', skillId);
    }
  });

  socket.on('SKILL_HIT', (data: unknown) => {
    try {
      if (!isObj(data)) return;
      const { castId, targetId } = data;
      if (!isId(castId) || !isId(targetId)) return;

      const caster = ctx.players[socket.id];
      // A downed caster's in-flight skills no longer land (prevents self-revive).
      if (!caster || !caster.mapId || !(caster.hp > 0)) return;
      const room: string = caster.mapId;

      const target = resolveTarget(ctx, room, targetId);
      if (!target) return;

      const meta = castMeta.get(castId);
      // Downed players can only be healed (revive). Skip other hits before they use up a target slot.
      if (target.kind === 'player' && !(target.ref.hp > 0) && meta && meta.effect !== 'heal') return;

      const now = Date.now();
      const surface = ctx.surfaceOf(room);
      const r = ctx.registry.registerHit(castId, socket.id, targetId, target.pos, now, rangeDistanceFor(surface, target));
      if (!r.ok) return;
      const { def, amount } = r;
      const derived = deriveStats(def);
      const origin = meta?.origin ?? target.pos;
      const dir = surface.tangentToward(origin, target.pos)
        ?? (meta ? surface.tangentToward(origin, vec.add(origin, meta.direction)) : null)
        ?? { x: 0, y: 0, z: 0 };

      switch (target.kind) {
        case 'player': {
          const p = target.ref;
          if (def.effect === 'heal') {
            p.hp = Math.min(100, p.hp + amount);
            io.to(room).emit('PLAYER_DAMAGED', {
              targetId, hp: p.hp, shooterId: 'system_heal', direction: { x: 0, y: 0, z: 0 },
            });
            return;
          }
          if (!ctx.damageAllowed(room)) return;
          if (!(p.hp > 0)) return;
          if (def.effect === 'damage') {
            p.hp = Math.max(0, p.hp - amount);
            io.to(room).emit('PLAYER_DAMAGED', { targetId, hp: p.hp, shooterId: socket.id, direction: dir });
          } else if (def.effect === 'slow') {
            io.to(room).emit('STATUS_EFFECT', {
              targetId, kind: 'slow', durationMs: SLOW_DURATION_MS, force: 0, direction: dir,
            });
          } else {
            io.to(room).emit('STATUS_EFFECT', {
              targetId, kind: 'knockback', durationMs: 0, force: derived.knockbackForce, direction: dir,
            });
          }
          return;
        }
        case 'boss': {
          const m = target.ref;
          if (def.effect === 'heal') return;
          if (def.effect === 'damage') {
            const label = meta?.label ?? String(caster.name || '익명');
            ctx.damageBoss(room, socket.id, amount, `${label}의 '${def.name}'`);
          } else if (applyMonsterStatus(m, def.effect, dir, derived.knockbackForce, surface, now)) {
            ctx.bossStatusApplied(room, socket.id);
          }
          return;
        }
        case 'building': {
          applyBuildingEffect(ctx, room, target.ref, def.effect, amount, meta?.label ?? String(caster.name || '익명'));
          return;
        }
        case 'resident': {
          // 주민은 아무 때나 맞는다. 피해 효과만 적용하고 slow/knockback/heal은 이번 범위 밖
          if (def.effect === 'damage') {
            ctx.damageResident(room, target.ref, socket.id, meta?.label ?? String(caster.name || '익명'), amount);
          }
          return;
        }
        case 'dummy': {
          const kind = def.effect === 'heal' ? 'heal' : 'damage';
          const shown = def.effect === 'damage' || def.effect === 'heal' ? amount : 0;
          io.to(room).emit('DUMMY_HIT', { dummyId: target.ref.id, kind, amount: shown });
          return;
        }
      }
    } catch (err) {
      console.error('[Skill] SKILL_HIT failed:', err);
    }
  });

  socket.on('disconnect', () => {
    for (const [id, m] of castMeta) if (m.casterId === socket.id) castMeta.delete(id);
  });
}
