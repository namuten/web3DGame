// 건물 내구도·붕괴·재건 상태 (순수 로직). 서버 100ms 루프가 tickBuildings로 시각을 진행한다.
import type { Vec3, Surface, PlanetLayout } from '../surface/index.js';
import { buildingMaxHp, insideDangerZone } from '../surface/index.js';

// 놀아 보며 맞추는 수치. warnMs는 2000~3000 안에서 조정
// rebuildMs는 확인용으로 환경변수 BUILDING_REBUILD_MS(ms)로 줄일 수 있다. 기본값 60000
export const BUILDING = {
  warnMs: 2000, rebuildMs: Number(process.env.BUILDING_REBUILD_MS) || 60000, rebuildRetryMs: 1000,
  playerShrink: 1, bossDamageRatio: 0.25,
};

/** 깔린 보스: 최대 HP의 25% 피해. 0 이하가 되면 처치 처리를 한 번만 부른다 */
export function crushBoss(
  m: { hp: number; maxHp: number; alive: boolean },
  cb: { defeated(): void; damaged(): void },
): void {
  if (!m.alive) return;
  m.hp -= Math.ceil(m.maxHp * BUILDING.bossDamageRatio);
  if (m.hp <= 0) { m.hp = 0; cb.defeated(); } else cb.damaged();
}

export type BuildingPhase = 'standing' | 'collapsing' | 'rubble';

export interface BuildingRuntime {
  id: string; hp: number; maxHp: number; state: BuildingPhase; collapseAt?: number; rebuildAt?: number;
}

export function createBuildingStates(layout: PlanetLayout): Record<string, BuildingRuntime> {
  const out: Record<string, BuildingRuntime> = {};
  for (const b of layout.buildings) {
    const maxHp = buildingMaxHp(b);
    out[b.id] = { id: b.id, hp: maxHp, maxHp, state: 'standing' };
  }
  return out;
}

export function damageBuilding(b: BuildingRuntime, amount: number, now: number): 'hurt' | 'collapse' | 'ignored' {
  if (b.state !== 'standing') return 'ignored';
  b.hp -= amount;
  if (b.hp > 0) return 'hurt';
  b.hp = 0;
  b.state = 'collapsing';
  b.collapseAt = now + BUILDING.warnMs;
  return 'collapse';
}

export interface CrushTargets {
  players: { id: string; pos: Vec3; alive: boolean }[];
  residents: { id: string; pos: Vec3; down: boolean }[];
  boss: { pos: Vec3 } | null;
}
export interface CrushResult { players: string[]; residents: string[]; boss: boolean }
export type BuildingTickEvent =
  | { kind: 'impact'; id: string; crushed: CrushResult }
  | { kind: 'rebuilt'; id: string; hp: number };

export function tickBuildings(
  states: Record<string, BuildingRuntime>, layout: PlanetLayout, surface: Surface,
  targets: CrushTargets, canHurtPlayers: boolean, now: number,
): BuildingTickEvent[] {
  const events: BuildingTickEvent[] = [];
  for (const b of layout.buildings) {
    const st = states[b.id];
    if (!st) continue;

    if (st.state === 'collapsing' && (st.collapseAt ?? Infinity) <= now) {
      const crushed: CrushResult = {
        players: canHurtPlayers
          ? targets.players.filter(p => p.alive && insideDangerZone(b, surface, p.pos, BUILDING.playerShrink)).map(p => p.id)
          : [],
        residents: targets.residents.filter(r => !r.down && insideDangerZone(b, surface, r.pos)).map(r => r.id),
        boss: !!targets.boss && insideDangerZone(b, surface, targets.boss.pos),
      };
      st.state = 'rubble';
      st.rebuildAt = (st.collapseAt ?? now) + BUILDING.rebuildMs;
      events.push({ kind: 'impact', id: st.id, crushed });
    } else if (st.state === 'rubble' && (st.rebuildAt ?? Infinity) <= now) {
      // 쓰러진 플레이어도 갇히면 안 되므로 생존 여부와 상관없이 비어야 한다
      const occupied =
        targets.players.some(p => insideDangerZone(b, surface, p.pos)) ||
        targets.residents.some(r => !r.down && insideDangerZone(b, surface, r.pos)) ||
        (!!targets.boss && insideDangerZone(b, surface, targets.boss.pos));
      if (occupied) {
        st.rebuildAt = now + BUILDING.rebuildRetryMs;
      } else {
        st.state = 'standing';
        st.hp = st.maxHp;
        delete st.collapseAt;
        delete st.rebuildAt;
        events.push({ kind: 'rebuilt', id: st.id, hp: st.hp });
      }
    }
  }
  return events;
}
