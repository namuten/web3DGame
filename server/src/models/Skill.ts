import { pool } from '../db.js';
import type { SkillDef } from '../skills/rules.js';
import { DEFAULT_SKILLS } from '../skills/defaultSkills.js';

export interface SkillRecord extends SkillDef {
  id: number;
  creatorName: string;
  isDefault: boolean;
  isMine?: boolean;
  createdAt: string;
}

export const ensureTable = async () => {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS skills (
      id             INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name           VARCHAR(40)  NOT NULL,
      creator_name   VARCHAR(40)  NOT NULL,
      owner_key_hash CHAR(64)     NULL,
      shape          VARCHAR(10)  NOT NULL,
      motion         VARCHAR(10)  NOT NULL,
      effect         VARCHAR(10)  NOT NULL,
      color          CHAR(7)      NOT NULL,
      size           VARCHAR(10)  NOT NULL,
      stats          JSON         NOT NULL,
      is_default     BOOLEAN      NOT NULL DEFAULT FALSE,
      created_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
      updated_at     TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_skills_owner (owner_key_hash)
    ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);
};

// Never include owner_key_hash here.
const rowToSkill = (row: any, withOwner = false): SkillRecord => ({
  id: row.id,
  name: row.name,
  creatorName: row.creator_name,
  shape: row.shape,
  motion: row.motion,
  effect: row.effect,
  color: row.color,
  size: row.size,
  stats: typeof row.stats === 'string' ? JSON.parse(row.stats) : row.stats,
  isDefault: !!row.is_default,
  ...(withOwner ? { isMine: !row.is_default && !!row.is_mine } : {}),
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
});

export const findAll = async (ownerHash?: string): Promise<SkillRecord[]> => {
  const order = 'ORDER BY is_default DESC, created_at DESC, id DESC LIMIT 500';
  if (ownerHash === undefined) {
    const [rows] = await pool.execute(`SELECT * FROM skills ${order}`);
    return (rows as any[]).map((r) => rowToSkill(r));
  }
  const [rows] = await pool.execute(
    `SELECT *, (owner_key_hash IS NOT NULL AND owner_key_hash = ?) AS is_mine FROM skills ${order}`,
    [ownerHash]
  );
  return (rows as any[]).map((r) => rowToSkill(r, true));
};

export const findById = async (id: number): Promise<SkillRecord | null> => {
  const [rows] = await pool.execute('SELECT * FROM skills WHERE id = ?', [id]);
  const list = rows as any[];
  return list.length ? rowToSkill(list[0]!) : null;
};

export const create = async (def: SkillDef, creatorName: string, ownerKeyHash: string): Promise<SkillRecord> => {
  const [result] = await pool.execute(
    `INSERT INTO skills (name, creator_name, owner_key_hash, shape, motion, effect, color, size, stats)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [def.name, creatorName, ownerKeyHash, def.shape, def.motion, def.effect, def.color, def.size, JSON.stringify(def.stats)]
  );
  return (await findById((result as any).insertId))!;
};

export const update = async (id: number, def: SkillDef): Promise<SkillRecord | null> => {
  await pool.execute(
    `UPDATE skills SET name = ?, shape = ?, motion = ?, effect = ?, color = ?, size = ?, stats = ? WHERE id = ?`,
    [def.name, def.shape, def.motion, def.effect, def.color, def.size, JSON.stringify(def.stats), id]
  );
  return findById(id);
};

export const remove = async (id: number): Promise<boolean> => {
  const [result] = await pool.execute('DELETE FROM skills WHERE id = ?', [id]);
  return (result as any).affectedRows > 0;
};

export const countByOwner = async (hash: string): Promise<number> => {
  const [rows] = await pool.execute('SELECT COUNT(*) AS c FROM skills WHERE owner_key_hash = ?', [hash]);
  return Number((rows as any[])[0]?.c ?? 0);
};

export const countCustom = async (): Promise<number> => {
  const [rows] = await pool.execute('SELECT COUNT(*) AS c FROM skills WHERE is_default = 0');
  return Number((rows as any[])[0]?.c ?? 0);
};

export const getOwnerHash = async (id: number): Promise<string | null> => {
  const [rows] = await pool.execute('SELECT owner_key_hash FROM skills WHERE id = ?', [id]);
  const list = rows as any[];
  return list.length ? (list[0].owner_key_hash ?? null) : null;
};

export const seedDefaults = async (): Promise<void> => {
  for (const d of DEFAULT_SKILLS) {
    const [rows] = await pool.execute('SELECT id FROM skills WHERE name = ? AND is_default = TRUE', [d.name]);
    if ((rows as any[]).length) continue;
    await pool.execute(
      `INSERT INTO skills (name, creator_name, owner_key_hash, shape, motion, effect, color, size, stats, is_default)
       VALUES (?, '기본', NULL, ?, ?, ?, ?, ?, ?, TRUE)`,
      [d.name, d.shape, d.motion, d.effect, d.color, d.size, JSON.stringify(d.stats)]
    );
  }
};
