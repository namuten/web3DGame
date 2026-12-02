import { Router } from 'express';
import type { Request, Response } from 'express';
import * as Skill from '../models/Skill.js';
import { parseSkillInput, hashOwnerKey, OWNER_KEY_RE } from '../skills/skillInput.js';
import { validateSkillDef, containsBannedWord } from '../skills/rules.js';

const MAX_PER_OWNER = 20;
const MAX_TOTAL_CUSTOM = 500;
const router = Router();

function ownerKey(req: Request): string | null {
  const h = req.headers['x-owner-key'];
  return typeof h === 'string' && OWNER_KEY_RE.test(h) ? h : null;
}

function parseId(req: Request): number | null {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

router.get('/', async (req: Request, res: Response) => {
  try {
    const key = ownerKey(req);
    res.json(await Skill.findAll(key ? hashOwnerKey(key) : undefined));
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch skills' });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseId(req);
    if (id === null) return res.status(400).json({ error: 'Invalid id' });
    const s = await Skill.findById(id);
    if (!s) return res.status(404).json({ error: 'Not found' });
    res.json(s);
  } catch {
    res.status(500).json({ error: 'Failed to fetch skill' });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const key = ownerKey(req);
    if (!key) return res.status(400).json({ error: 'invalid_owner_key' });
    const parsed = parseSkillInput(req.body);
    if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
    const hash = hashOwnerKey(key);
    if ((await Skill.countByOwner(hash)) >= MAX_PER_OWNER) return res.status(409).json({ error: 'limit' });
    if ((await Skill.countCustom()) >= MAX_TOTAL_CUSTOM) return res.status(409).json({ error: 'library_full' });
    const created = await Skill.create(parsed.def, parsed.creatorName, hash);
    res.status(201).json(created);
  } catch {
    res.status(500).json({ error: 'Failed to create skill' });
  }
});

router.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseId(req);
    if (id === null) return res.status(400).json({ error: 'Invalid id' });
    const key = ownerKey(req);
    if (!key) return res.status(400).json({ error: 'invalid_owner_key' });
    const existing = await Skill.findById(id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (existing.isDefault) return res.status(403).json({ error: 'forbidden' });
    if ((await Skill.getOwnerHash(id)) !== hashOwnerKey(key)) return res.status(403).json({ error: 'forbidden' });
    const v = validateSkillDef(req.body);
    if (!v.ok) return res.status(400).json({ error: v.errors.join('; ') });
    if (containsBannedWord(v.def.name)) return res.status(400).json({ error: 'banned_word' });
    res.json(await Skill.update(id, v.def));
  } catch {
    res.status(500).json({ error: 'Failed to update skill' });
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseId(req);
    if (id === null) return res.status(400).json({ error: 'Invalid id' });
    const key = ownerKey(req);
    if (!key) return res.status(400).json({ error: 'invalid_owner_key' });
    const existing = await Skill.findById(id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    if (existing.isDefault) return res.status(403).json({ error: 'forbidden' });
    if ((await Skill.getOwnerHash(id)) !== hashOwnerKey(key)) return res.status(403).json({ error: 'forbidden' });
    await Skill.remove(id);
    res.json({ message: 'Deleted' });
  } catch {
    res.status(500).json({ error: 'Failed to delete skill' });
  }
});

export default router;
