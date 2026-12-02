import { adminHeaders, handleAuthFailure } from './adminAuth';
const API_URL = import.meta.env.VITE_API_URL || 'https://namuten.duckdns.org';

export interface SkillStats {
  power: number;
  speed: number;
  range: number;
  cooldown: number;
}

export interface SkillDef {
  name: string;
  shape: string;
  motion: string;
  effect: string;
  color: string;
  size: string;
  stats: SkillStats;
}

export interface SkillRecord extends SkillDef {
  id: number;
  creatorName: string;
  isDefault: boolean;
  createdAt: string;
}

const errorText = async (res: Response): Promise<string> => {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string') return body.error;
  } catch { /* ignore */ }
  return `요청 실패 (${res.status})`;
};

export const fetchSkills = async (): Promise<SkillRecord[]> => {
  const res = await fetch(`${API_URL}/api/skills`);
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
};

export const adminDeleteSkill = async (id: number): Promise<void> => {
  const res = await fetch(`${API_URL}/api/admin/skills/${id}`, { method: 'DELETE', headers: adminHeaders() });
  if (!res.ok) handleAuthFailure(res);
  if (!res.ok) throw new Error(await errorText(res));
};

export const adminUpdateSkill = async (id: number, def: SkillDef): Promise<void> => {
  const res = await fetch(`${API_URL}/api/admin/skills/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...adminHeaders() },
    body: JSON.stringify(def),
  });
  if (!res.ok) handleAuthFailure(res);
  if (!res.ok) throw new Error(await errorText(res));
};
