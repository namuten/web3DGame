import type { Server, Socket } from 'socket.io';
import { CastRegistry } from './castRegistry.js';
import type { Vec3 } from './castRegistry.js';
import { validateSkillDef, deriveStats } from './rules.js';
import type { SkillDef } from './rules.js';
import { applyMonsterStatus } from './monsterStatus.js';
import type { Dummy } from './dummies.js';
import * as SkillModel from '../models/Skill.js';
import type { SkillRecord } from '../models/Skill.js';

export interface SkillContext {
  players: Record<string, any>;
  monsters: Record<string, any>;
  dummies: Record<string, Dummy[]>;
  workshopRooms: Set<string>;
  registry: CastRegistry;
  playZoneOf(room: string): number;
}

const SLOW_DURATION_MS = 2000;
const MAX_ORIGIN_DIST = 6; // client origin (flower) may be slightly ahead of the player; compare x/z only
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

function horizontalUnit(from: Vec3, to: Vec3): Vec3 | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  return len > 1e-6 ? { x: dx / len, y: 0, z: dz / len } : null;
}

type Target =
  | { kind: 'player'; ref: any; pos: Vec3 }
  | { kind: 'boss'; ref: any; pos: Vec3 }
  | { kind: 'dummy'; ref: Dummy; pos: Vec3 };

function resolveTarget(ctx: SkillContext, room: string, targetId: string): Target | null {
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
  const d = ctx.dummies[room]?.find((x) => x.id === targetId);
  if (d) return { kind: 'dummy', ref: d, pos: d.position };
  return null;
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
      if (pp && Math.hypot(origin.x - pp.x, origin.z - pp.z) > MAX_ORIGIN_DIST) return reject('bad_origin', typeof data.skillId === 'number' && data.draft == null ? data.skillId : null);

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
      const r = ctx.registry.registerHit(castId, socket.id, targetId, target.pos, now);
      if (!r.ok) return;
      const { def, amount } = r;
      const derived = deriveStats(def);
      const origin = meta?.origin ?? target.pos;
      const dir = horizontalUnit(origin, target.pos)
        ?? (meta ? horizontalUnit({ x: 0, y: 0, z: 0 }, meta.direction) : null)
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
            m.hp -= amount;
            if (m.hp <= 0) {
              m.hp = 0;
              m.alive = false;
              io.to(room).emit('MONSTER_DEFEATED', { id: m.id });
              if (ctx.monsters[room] === m) delete ctx.monsters[room];
              const label = meta?.label ?? String(caster.name || '익명');
              io.to(room).emit('CHAT_MESSAGE', {
                sender: 'System', text: `${label}의 '${def.name}'이 보스를 쓰러뜨렸다!`,
              });
            } else {
              io.to(room).emit('MONSTER_DAMAGED', { id: m.id, hp: m.hp, maxHp: m.maxHp, scale: 1.0 });
            }
          } else {
            applyMonsterStatus(m, def.effect, dir, derived.knockbackForce, ctx.playZoneOf(room), now);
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
