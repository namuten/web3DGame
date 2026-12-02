import { test, expect } from 'vitest';
import { DEFAULT_SKILLS } from '../src/skills/defaultSkills.js';
import { validateSkillDef } from '../src/skills/rules.js';

const expected: Record<string, [string, string, string]> = {
  '🔥 파이어볼': ['ball', 'straight', 'damage'],
  '💚 힐링 장판': ['zone', 'burst', 'heal'],
  '🧊 얼음 공': ['ball', 'straight', 'slow'],
  '💨 돌풍': ['ball', 'burst', 'knockback'],
};

test('exactly the 4 default names', () => {
  expect(DEFAULT_SKILLS.map((d) => d.name)).toEqual(Object.keys(expected));
});

test.each(DEFAULT_SKILLS.map((d) => [d.name, d] as const))('%s is valid with expected shape/motion/effect', (name, def) => {
  expect(validateSkillDef(def).ok).toBe(true);
  expect([def.shape, def.motion, def.effect]).toEqual(expected[name]);
});
