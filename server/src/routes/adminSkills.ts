import { Router } from 'express';
import type { Request, Response } from 'express';
import * as Skill from '../models/Skill.js';
import { validateSkillDef, containsBannedWord } from '../skills/rules.js';

// Mounted behind requireAdmin in index.ts.
const router = Router();

const parseId = (req: Request): number | null => {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
};

router.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseId(req);
    if (id === null) return res.status(400).json({ error: 'Invalid id' });
    if (!(await Skill.findById(id))) return res.status(404).json({ error: 'Not found' });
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
    if (!(await Skill.remove(id))) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch {
    res.status(500).json({ error: 'Failed to delete skill' });
  }
});

export default router;
