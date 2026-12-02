import { SERVER_URL } from '../network/config';
import { getOwnerKey } from './ownerKey';
import type { SkillDef, SkillStats } from './rules';

export interface SkillRecord extends SkillDef {
  id: number;
  stats: SkillStats;
  creatorName: string;
  isDefault: boolean;
  createdAt: string;
  isMine?: boolean;
}

const cache = new Map<number, SkillRecord>();

const request = async (path: string, init: RequestInit = {}): Promise<any> => {
  const res = await fetch(`${SERVER_URL}/api/skills${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Owner-Key': getOwnerKey(),
      ...(init.headers || {}),
    },
  });
  let body: any = null;
  try { body = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    throw new Error((body && typeof body.error === 'string') ? body.error : `http_${res.status}`);
  }
  return body;
};

export const loadLibrary = async (): Promise<SkillRecord[]> => {
  const list: SkillRecord[] = await request('');
  cache.clear();
  for (const s of list) cache.set(s.id, s);
  return list;
};

export const getSkill = (id: number): SkillRecord | undefined => cache.get(id);

export const ensureSkill = async (id: number): Promise<SkillRecord | undefined> => {
  const hit = cache.get(id);
  if (hit) return hit;
  try {
    const rec: SkillRecord = await request(`/${id}`);
    cache.set(rec.id, rec);
    return rec;
  } catch {
    return undefined;
  }
};

export const createSkill = async (def: SkillDef, creatorName: string): Promise<SkillRecord> => {
  const rec: SkillRecord = await request('', {
    method: 'POST',
    body: JSON.stringify({ ...def, creatorName }),
  });
  cache.set(rec.id, rec);
  return rec;
};

export const updateSkill = async (id: number, def: SkillDef): Promise<SkillRecord> => {
  const rec: SkillRecord = await request(`/${id}`, {
    method: 'PUT',
    body: JSON.stringify(def),
  });
  cache.set(rec.id, rec);
  return rec;
};

export const deleteSkill = async (id: number): Promise<void> => {
  await request(`/${id}`, { method: 'DELETE' });
  cache.delete(id);
};
