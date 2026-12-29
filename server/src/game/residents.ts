// 주민 NPC 상태와 행동 (순수 로직). 서버가 주인이고 index.ts의 100ms 루프가 tickResidents를 부른다.
import type { Vec3, Surface } from '../surface/index.js';
import { nearestNode } from './roadGraph.js';
import type { RoadGraph } from './roadGraph.js';

export type ResidentState = 'walk' | 'flee' | 'fight' | 'down';

export interface ResidentLook {
  bodyColor: string; flowerColor: string; visorColor: string; flowerType: string; visorType: string;
}

export interface Resident {
  id: string;
  pos: Vec3;
  heading: Vec3;          // 접평면 단위벡터
  hp: number;
  state: ResidentState;
  brave: boolean;         // 맞으면 반격하는 주민
  look: ResidentLook;
  fromNode: number;
  toNode: number;
  targetId: string | null;
  stateUntil: number;
  lastAttackAt: number;
  downUntil: number;
}

// 놀아 보며 맞추는 수치
export const RESIDENT = {
  maxHp: 60, walkSpeed: 2.5, runSpeed: 6, attackRange: 2.5, attackDamage: 10, attackCooldownMs: 1000,
  fightGiveUpMs: 8000, fightGiveUpDist: 40, fleeMs: 6000, respawnMs: 5000,
} as const;

export interface ResidentWorld {
  surface: Surface;
  graph: RoadGraph;
  spawns: Vec3[];
  rand: () => number;
  players: { id: string; pos: Vec3; alive: boolean }[];
  /** 이동 뒤 위치를 건물·소품 밖으로 밀어내는 함수 (없으면 충돌 없음) */
  constrain?: (pos: Vec3) => Vec3;
}

export interface ResidentEvent {
  kind: 'attack' | 'down' | 'respawn';
  residentId: string;
  targetId?: string;
  damage?: number;
  direction?: Vec3;
  pos?: Vec3;
}

const DEFAULT_LOOKS: ResidentLook[] = ['#FFADAD', '#FFD6A5', '#FDFFB6', '#CAFFBF', '#9BF6FF'].map(c => ({
  bodyColor: c, flowerColor: '#FFFFFF', visorColor: '#333333', flowerType: 'daisy', visorType: 'round',
}));

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const ASSUMED_ARRIVE_DIST = 0.5;

function pickNeighbor(g: RoadGraph, cur: number, prev: number, rand: () => number): number {
  const nb = g.neighbors[cur] ?? [];
  const opts = nb.filter(n => n !== prev);
  if (opts.length > 0) return opts[Math.min(opts.length - 1, Math.floor(rand() * opts.length))]!;
  return nb[0] ?? cur; // 막다른 곳이면 온 길로 되돌아간다
}

function startAt(r: Resident, node: number, w: ResidentWorld) {
  r.pos = { ...w.graph.nodes[node]! };
  r.fromNode = node;
  r.toNode = pickNeighbor(w.graph, node, -1, w.rand);
  r.heading = w.surface.tangentToward(r.pos, w.graph.nodes[r.toNode]!) ?? w.surface.tangentBasis(r.pos).forward;
}

function spawnNode(w: ResidentWorld, i: number): number {
  const spawn = w.spawns.length > 0 ? w.spawns[i % w.spawns.length]! : w.graph.nodes[i % w.graph.nodes.length]!;
  return nearestNode(w.graph, spawn, w.surface);
}

export function createResidents(count: number, braveRatio: number, looks: ResidentLook[], w: ResidentWorld): Resident[] {
  const pool = looks.length > 0 ? looks : DEFAULT_LOOKS;
  const braveCount = Math.round(count * braveRatio);
  const list: Resident[] = [];
  if (w.graph.nodes.length === 0) return list; // 길이 없으면 주민도 없다
  for (let i = 0; i < count; i++) {
    const r: Resident = {
      id: `resident_${i}`, pos: ZERO, heading: ZERO, hp: RESIDENT.maxHp, state: 'walk', brave: i < braveCount,
      look: pool[i % pool.length]!, fromNode: 0, toNode: 0, targetId: null, stateUntil: 0,
      lastAttackAt: -Infinity, downUntil: 0,
    };
    startAt(r, spawnNode(w, i), w);
    list.push(r);
  }
  return list;
}

function moveToward(r: Resident, to: Vec3, speed: number, dt: number, w: ResidentWorld): number {
  const d = w.surface.distance(r.pos, to);
  const dir = w.surface.tangentToward(r.pos, to);
  if (!dir) return d;
  const step = Math.min(speed * dt, d);
  const moved = w.surface.moveAlong(r.pos, dir, step);
  r.pos = w.surface.snapToGround(moved.pos, 0);
  r.heading = moved.dir;
  return d - step;
}

function backToWalk(r: Resident, w: ResidentWorld) {
  const n = nearestNode(w.graph, r.pos, w.surface);
  r.state = 'walk';
  r.targetId = null;
  r.fromNode = n;
  r.toNode = n;
}

export function tickResidents(
  list: Resident[], w: ResidentWorld, dtSec: number, now: number, canHurtPlayers: boolean,
): ResidentEvent[] {
  const events: ResidentEvent[] = [];
  for (const r of list) {
    switch (r.state) {
      case 'walk': {
        const target = w.graph.nodes[r.toNode]!;
        const left = moveToward(r, target, RESIDENT.walkSpeed, dtSec, w);
        if (left < ASSUMED_ARRIVE_DIST) {
          const cur = r.toNode;
          r.toNode = pickNeighbor(w.graph, cur, r.fromNode, w.rand);
          r.fromNode = cur;
        }
        break;
      }
      case 'flee': {
        const attacker = w.players.find(p => p.id === r.targetId);
        if (now >= r.stateUntil) { backToWalk(r, w); break; }
        const away = attacker ? w.surface.tangentToward(attacker.pos, r.pos) : null;
        const dir = away ?? r.heading;
        const moved = w.surface.moveAlong(r.pos, dir, RESIDENT.runSpeed * dtSec);
        r.pos = w.surface.snapToGround(moved.pos, 0);
        r.heading = moved.dir;
        break;
      }
      case 'fight': {
        const target = w.players.find(p => p.id === r.targetId && p.alive);
        if (!target || now >= r.stateUntil || w.surface.distance(r.pos, target.pos) > RESIDENT.fightGiveUpDist) {
          backToWalk(r, w);
          break;
        }
        const d = w.surface.distance(r.pos, target.pos);
        if (d > RESIDENT.attackRange) {
          moveToward(r, target.pos, RESIDENT.runSpeed, dtSec, w);
        } else if (canHurtPlayers && now - r.lastAttackAt >= RESIDENT.attackCooldownMs) {
          r.lastAttackAt = now;
          events.push({
            kind: 'attack', residentId: r.id, targetId: target.id, damage: RESIDENT.attackDamage,
            direction: w.surface.tangentToward(r.pos, target.pos) ?? { ...ZERO },
          });
        }
        break;
      }
      case 'down': {
        if (now < r.downUntil) break;
        r.hp = RESIDENT.maxHp;
        r.state = 'walk';
        r.targetId = null;
        startAt(r, spawnNode(w, Math.floor(w.rand() * Math.max(1, w.spawns.length))), w);
        events.push({ kind: 'respawn', residentId: r.id, pos: { ...r.pos } });
        break;
      }
    }
    if (w.constrain && r.state !== 'down') r.pos = w.surface.snapToGround(w.constrain(r.pos), 0);
  }
  return events;
}

/** 맞았을 때. 쓰러진 주민은 무시한다 */
export function hitResident(r: Resident, attackerId: string, damage: number, now: number): 'hurt' | 'down' | 'ignored' {
  if (r.state === 'down') return 'ignored';
  r.hp -= damage;
  if (r.hp <= 0) {
    r.hp = 0;
    r.state = 'down';
    r.targetId = null;
    r.downUntil = now + RESIDENT.respawnMs;
    return 'down';
  }
  r.targetId = attackerId;
  if (r.brave) { r.state = 'fight'; r.stateUntil = now + RESIDENT.fightGiveUpMs; }
  else { r.state = 'flee'; r.stateUntil = now + RESIDENT.fleeMs; }
  return 'hurt';
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function toResidentSnapshot(r: Resident): { id: string; p: [number, number, number]; h: [number, number, number]; s: ResidentState } {
  return {
    id: r.id,
    p: [round2(r.pos.x), round2(r.pos.y), round2(r.pos.z)],
    h: [round3(r.heading.x), round3(r.heading.y), round3(r.heading.z)],
    s: r.state,
  };
}
