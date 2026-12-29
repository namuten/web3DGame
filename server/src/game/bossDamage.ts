// 총과 스킬이 같이 쓰는 보스 피해 처리: 기습 배수·어그로를 반영하고 체력을 깎는다.
import { onBossHit } from './bossAggro.js';
import type { AggroWorld, BossAggro, BossBody } from './bossAggro.js';

export function applyBossDamage(
  monster: { hp: number }, a: BossAggro, b: BossBody, w: AggroWorld, attackerId: string, amount: number,
): { dealt: number; ambush: boolean; killed: boolean } {
  if (monster.hp <= 0) return { dealt: 0, ambush: false, killed: false };
  const { damage, ambush } = onBossHit(a, b, w, attackerId, amount);
  monster.hp = Math.max(0, monster.hp - damage);
  return { dealt: damage, ambush, killed: monster.hp === 0 };
}
