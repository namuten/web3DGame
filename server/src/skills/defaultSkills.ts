import type { SkillDef } from './rules.js';

// DB-free so tests can validate them. Seeding keys on the name.
export const DEFAULT_SKILLS: SkillDef[] = [
  { name: '🔥 파이어볼', shape: 'ball', motion: 'straight', effect: 'damage', color: '#ff5a1f', size: 'normal',
    stats: { power: 50, speed: 30, range: 20, cooldown: 0 } },
  { name: '💚 힐링 장판', shape: 'zone', motion: 'burst', effect: 'heal', color: '#3ddc84', size: 'normal',
    stats: { power: 40, speed: 0, range: 30, cooldown: 30 } },
  { name: '🧊 얼음 공', shape: 'ball', motion: 'straight', effect: 'slow', color: '#6ec6ff', size: 'normal',
    stats: { power: 20, speed: 30, range: 20, cooldown: 30 } },
  { name: '💨 돌풍', shape: 'ball', motion: 'burst', effect: 'knockback', color: '#d0d0d0', size: 'normal',
    stats: { power: 40, speed: 0, range: 40, cooldown: 20 } },
];
