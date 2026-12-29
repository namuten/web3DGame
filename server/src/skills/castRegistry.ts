import { v4 as uuidv4 } from 'uuid';
import { deriveStats } from './rules.js';
import type { SkillDef, DerivedStats } from './rules.js';

import type { Vec3 } from '../surface/index.js';
export type { Vec3 };

const distance3D = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const RANGE_TOLERANCE = 5;
export const ZONE_TICK_MS = 500;
export const ZONE_TICK_SLACK_MS = 100; // network/timer jitter allowance
export const HEAL_CAP_PER_CAST = 60;
export const MAX_ACTIVE_PER_PLAYER = 5;

interface CastRecord {
  casterId: string;
  def: SkillDef;
  derived: DerivedStats;
  origin: Vec3;
  startedAt: number;
  hits: Map<string, number>;
  healGiven: number;
}

type CastResult = { ok: true; castId: string } | { ok: false; reason: 'cooldown' | 'too_many_active' };
type HitFail = 'unknown_cast' | 'not_owner' | 'expired' | 'out_of_range' | 'already_hit' | 'too_soon'
  | 'target_limit' | 'self_not_allowed' | 'heal_cap';
type HitResult = { ok: true; def: SkillDef; amount: number } | { ok: false; reason: HitFail };

export class CastRegistry {
  private casts = new Map<string, CastRecord>();
  // casterId -> cooldownKey -> time the skill is ready again
  private readyAt = new Map<string, Map<string, number>>();

  tryCast(casterId: string, cooldownKey: string, def: SkillDef, origin: Vec3, now: number): CastResult {
    this.prune(now);
    const ready = this.readyAt.get(casterId)?.get(cooldownKey) ?? -Infinity;
    if (now < ready) return { ok: false, reason: 'cooldown' };

    let active = 0;
    for (const c of this.casts.values()) if (c.casterId === casterId) active++;
    if (active >= MAX_ACTIVE_PER_PLAYER) return { ok: false, reason: 'too_many_active' };

    const derived = deriveStats(def);
    const castId = uuidv4();
    this.casts.set(castId, {
      casterId, def, derived, origin: { ...origin }, startedAt: now, hits: new Map(), healGiven: 0,
    });
    let keys = this.readyAt.get(casterId);
    if (!keys) { keys = new Map(); this.readyAt.set(casterId, keys); }
    keys.set(cooldownKey, now + derived.cooldownMs);
    return { ok: true, castId };
  }

  registerHit(castId: string, casterId: string, targetId: string, targetPos: Vec3, now: number,
    distance: (a: Vec3, b: Vec3) => number = distance3D,
  ): HitResult {
    const c = this.casts.get(castId);
    if (!c) return { ok: false, reason: 'unknown_cast' };
    if (c.casterId !== casterId) return { ok: false, reason: 'not_owner' };
    if (now - c.startedAt > c.derived.lifetimeMs) return { ok: false, reason: 'expired' };
    const isHeal = c.def.effect === 'heal';
    if (targetId === casterId && !isHeal) return { ok: false, reason: 'self_not_allowed' };

    const dist = distance(targetPos, c.origin);
    if (dist > c.derived.reach + RANGE_TOLERANCE) return { ok: false, reason: 'out_of_range' };

    const last = c.hits.get(targetId);
    if (last !== undefined) {
      if (c.def.shape !== 'zone') return { ok: false, reason: 'already_hit' };
      if (now - last < ZONE_TICK_MS - ZONE_TICK_SLACK_MS) return { ok: false, reason: 'too_soon' };
    } else if (c.hits.size >= c.derived.maxTargets) {
      return { ok: false, reason: 'target_limit' };
    }

    let amount = c.derived.amount;
    if (isHeal) {
      amount = Math.min(amount, HEAL_CAP_PER_CAST - c.healGiven);
      if (amount <= 0) return { ok: false, reason: 'heal_cap' };
      c.healGiven += amount;
    }
    c.hits.set(targetId, now);
    return { ok: true, def: c.def, amount };
  }

  /** Removes the caster's active casts but keeps cooldowns (map switch / rejoin). */
  dropCasts(casterId: string): void {
    for (const [id, c] of this.casts) if (c.casterId === casterId) this.casts.delete(id);
  }

  /** Removes active casts and cooldowns (disconnect). */
  dropCaster(casterId: string): void {
    for (const [id, c] of this.casts) if (c.casterId === casterId) this.casts.delete(id);
    this.readyAt.delete(casterId);
  }

  prune(now: number): void {
    for (const [id, c] of this.casts) {
      if (now - c.startedAt > c.derived.lifetimeMs) this.casts.delete(id);
    }
  }
}
