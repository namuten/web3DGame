import { createHash } from 'crypto';
import { validateSkillDef, containsBannedWord } from './rules.js';
import type { SkillDef } from './rules.js';

export const OWNER_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CREATOR_MAX = 12;

export function hashOwnerKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export type ParsedSkillInput =
  | { ok: true; def: SkillDef; creatorName: string }
  | { ok: false; status: 400; error: string };

export function parseSkillInput(body: unknown): ParsedSkillInput {
  const v = validateSkillDef(body);
  if (!v.ok) return { ok: false, status: 400, error: v.errors.join('; ') };
  if (containsBannedWord(v.def.name)) return { ok: false, status: 400, error: 'banned_word' };
  const raw = (body as Record<string, unknown>).creatorName;
  const creatorName = typeof raw === 'string' ? raw.trim() : '';
  const len = [...creatorName].length;
  if (len < 1 || len > CREATOR_MAX) return { ok: false, status: 400, error: `creatorName must be 1-${CREATOR_MAX} characters` };
  if (containsBannedWord(creatorName)) return { ok: false, status: 400, error: 'banned_word' };
  return { ok: true, def: v.def, creatorName };
}
