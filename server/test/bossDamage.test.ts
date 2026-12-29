import { test, expect } from 'vitest';
import { createPlanetSurface } from '../src/surface/index.js';
import { newBossAggro } from '../src/game/bossAggro.js';
import type { AggroWorld, BossBody } from '../src/game/bossAggro.js';
import { applyBossDamage } from '../src/game/bossDamage.js';

const layout: any = { version: 1, seaLevel: -2, terrain: [], zones: [], roads: [], buildings: [], props: [],
  spawns: { players: [[0, 0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } };
const surface = createPlanetSurface(400, layout);
const pos = surface.spawnPoints('players')[0]!;

const setup = (hp: number) => {
  const monster = { hp };
  const a = newBossAggro(pos, surface, 0);
  const b: BossBody = { pos, hp, maxHp: 300, baseSpeed: 0.8, slowMul: 1 };
  const w: AggroWorld = {
    surface, graph: null, colliders: [], players: [{ id: 'p', pos, alive: true }], rand: () => 0, now: 100,
  };
  return { monster, a, b, w };
};

test('순찰 중에 맞으면 기습 2배로 깎인다', () => {
  const { monster, a, b, w } = setup(300);
  expect(applyBossDamage(monster, a, b, w, 'p', 40)).toEqual({ dealt: 80, ambush: true, killed: false });
  expect(monster.hp).toBe(220);
  expect(a.state).toBe('chase');
});

test('치명타가 기습이어도 처치는 한 번만', () => {
  const { monster, a, b, w } = setup(50);
  expect(applyBossDamage(monster, a, b, w, 'p', 40)).toEqual({ dealt: 80, ambush: true, killed: true });
  expect(monster.hp).toBe(0);
  expect(applyBossDamage(monster, a, b, w, 'p', 40)).toEqual({ dealt: 0, ambush: false, killed: false });
});
