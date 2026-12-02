// Skill rules shared by server and client. Keep dependency-free.
// The client copy (client/src/skills/rules.ts) must stay byte-identical.

export type Shape = 'ball' | 'zone';
export type Motion = 'straight' | 'homing' | 'burst';
export type Effect = 'damage' | 'heal' | 'slow' | 'knockback';
export type Size = 'small' | 'normal' | 'large';

export interface SkillStats { power: number; speed: number; range: number; cooldown: number }
export interface SkillDef {
  name: string;
  shape: Shape;
  motion: Motion;
  effect: Effect;
  color: string;
  size: Size;
  stats: SkillStats;
}

export const POINT_BUDGET = 100;

export const MOTIONS_BY_SHAPE: Record<Shape, Motion[]> = {
  ball: ['straight', 'homing', 'burst'],
  zone: ['straight', 'burst'],
};

const SHAPES: Shape[] = ['ball', 'zone'];
const EFFECTS: Effect[] = ['damage', 'heal', 'slow', 'knockback'];
const SIZES: Size[] = ['small', 'normal', 'large'];
const STAT_KEYS = ['power', 'speed', 'range', 'cooldown'] as const;
const NAME_MAX = 12;

// Editable by the game owner.
export const BANNED_WORDS: string[] = [
  '씨발', '시발', '병신', '개새끼', '좆', '지랄', '썅', 'fuck', 'shit', 'bitch', 'asshole',
];

export function pointsUsed(stats: SkillStats): number {
  return stats.power + stats.speed + stats.range + stats.cooldown;
}

export function containsBannedWord(name: string): boolean {
  const lower = name.toLowerCase();
  return BANNED_WORDS.some((w) => lower.includes(w.toLowerCase()));
}

export function validateSkillDef(input: unknown): { ok: true; def: SkillDef } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { ok: false, errors: ['invalid input'] };
  const o = input as Record<string, unknown>;

  const rawName = typeof o.name === 'string' ? o.name.trim() : '';
  const nameLen = [...rawName].length;
  if (nameLen < 1 || nameLen > NAME_MAX) errors.push(`name must be 1-${NAME_MAX} characters`);

  const shape = SHAPES.find((s) => s === o.shape);
  if (!shape) errors.push('invalid shape');
  const motion = (['straight', 'homing', 'burst'] as Motion[]).find((m) => m === o.motion);
  if (!motion) errors.push('invalid motion');
  if (shape && motion && !MOTIONS_BY_SHAPE[shape].includes(motion)) errors.push('motion not allowed for shape');
  const effect = EFFECTS.find((e) => e === o.effect);
  if (!effect) errors.push('invalid effect');
  const size = SIZES.find((s) => s === o.size);
  if (!size) errors.push('invalid size');
  const color = typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : null;
  if (color === null) errors.push('invalid color');

  const stats: SkillStats = { power: 0, speed: 0, range: 0, cooldown: 0 };
  const rawStats = o.stats;
  if (typeof rawStats !== 'object' || rawStats === null) {
    errors.push('invalid stats');
  } else {
    const s = rawStats as Record<string, unknown>;
    let statsOk = true;
    for (const k of STAT_KEYS) {
      const v = s[k];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
        errors.push(`stat ${k} must be a non-negative integer`);
        statsOk = false;
      } else {
        stats[k] = v;
      }
    }
    if (statsOk && pointsUsed(stats) > POINT_BUDGET) errors.push(`stat points exceed ${POINT_BUDGET}`);
  }

  if (errors.length > 0 || !shape || !motion || !effect || !size || color === null) return { ok: false, errors };
  return { ok: true, def: { name: rawName, shape, motion, effect, color, size, stats } };
}

export interface DerivedStats {
  amount: number;
  cooldownMs: number;
  projectileSpeed: number;
  maxDistance: number;
  areaRadius: number;
  zoneDurationMs: number;
  knockbackForce: number;
  maxTargets: number;
  reach: number;
  lifetimeMs: number;
}

const BALL_RADIUS: Record<Size, number> = { small: 0.3, normal: 0.5, large: 0.8 };

export function deriveStats(def: SkillDef): DerivedStats {
  const { stats, shape, motion } = def;
  const amount = 5 + stats.power * 0.5;
  const cooldownMs = Math.max(2000, 8000 - stats.cooldown * 60);
  const projectileSpeed = 10 + stats.speed * 0.3;
  const maxDistance = 15 + stats.range * 0.5;
  const areaRadius = shape === 'zone' ? 2 + stats.range * 0.06
    : motion === 'burst' ? 3 + stats.range * 0.07
    : BALL_RADIUS[def.size];
  const zoneDurationMs = 3000;
  const knockbackForce = 1 + stats.power * 0.05;
  const maxTargets = motion === 'burst' || shape === 'zone' ? 5 : 1;

  let reach: number;
  if (motion === 'burst') reach = areaRadius;
  else if (shape === 'zone') reach = maxDistance + areaRadius;
  else reach = maxDistance;

  let lifetimeMs: number;
  if (shape === 'zone') lifetimeMs = zoneDurationMs + 1000;
  else if (motion === 'burst') lifetimeMs = 1000;
  else lifetimeMs = (maxDistance / projectileSpeed) * 1000 + 1000;

  return { amount, cooldownMs, projectileSpeed, maxDistance, areaRadius, zoneDurationMs, knockbackForce, maxTargets, reach, lifetimeMs };
}
