# 협동 보스 라운드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 보스를 잡으면 승리 → 휴식 → 더 센 다음 라운드, 전멸하면 패배 → 같은 라운드 재도전, 쓰러지면 10초 뒤 자동 부활하는 협동 라운드 흐름을 만든다.

**Architecture:** 라운드 규칙은 순수 함수 모듈 `server/src/game/round.ts`에 모으고 vitest로 테스트한다. `server/src/index.ts`는 기존 100ms 루프에서 방마다 `tickRound`를 돌려 스폰·부활·방송만 한다 (`setTimeout` 스폰 타이머는 없앤다). 클라이언트는 `ROUND_STATE`, `PLAYER_DOWNED`를 받아 새 `roundHUD.ts`로 그린다.

**Tech Stack:** Node + TypeScript + Socket.IO (server, vitest), Vite + TypeScript + Three.js (client, 테스트 없음 → `npm run build` + 수동 확인)

**Spec:** `docs/superpowers/specs/2026-12-02-round-flow-design.md`

## Global Constraints

- 시간 값: 첫 스폰 대기 5초, 승리/패배 배너 3초, 휴식 10초, 자동 부활 10초
- 보스 HP = 기본 HP × (1 + 0.3 × (N−1)) × (1 + 0.5 × (인원−1)), 속도 = 기본 속도 × (1 + 0.1 × (N−1)), 최대 기본의 2배. 기본값이 없으면 HP 300, 속도 0.8
- 자동 부활 위치: play zone 안, 보스와 15칸 이상 떨어진 곳. 20번 뽑아도 안 되면 보스 반대편 가장자리
- 전투(`fighting`)가 아닐 때는 플레이어 피해(총, 스킬 damage/slow/knockback)를 무시한다. heal은 언제나 허용한다
- 쓰러진 사람(hp ≤ 0)이 보낸 `TAKE_DAMAGE`는 무시한다
- 연습장(`isWorkshop`) 방에는 라운드가 없다 (기존 동작 그대로)
- 클라이언트 DOM 텍스트는 `textContent`로만 넣는다 (`innerHTML` 금지)
- 기록은 메모리에만 둔다. 방이 비면 라운드, 보스, 기록을 모두 지운다
- Git: Claude는 `git commit`/`git push`를 실행하지 않는다. 각 태스크 끝에서 `git add` 후 커밋 메시지만 제안하고, 사용자가 커밋한다. 작업 브랜치는 `feature/round-flow`

## Review Focus

1. **맵을 옮긴 마지막 사람** — A맵의 마지막 사람이 `JOIN_MAP`으로 B맵에 가면, A맵의 라운드와 보스가 남아 100ms 루프에서 계속 돈다. 기대: 방이 비면 그 방 상태를 모두 지운다 (Task 2의 `releaseRoomIfEmpty` 확장).
2. **쓰러진 채 다른 맵으로 이동** — hp 0인 채로 새 맵에 들어가면 시작하자마자 전멸로 판정될 수 있다. 기대: `JOIN_MAP` 때 hp가 0 이하면 100으로 되돌린다 (Task 2).
3. **보스 스폰(DB 조회) 중 방 상태 변화** — `spawnBoss`가 await하는 동안 방이 비거나 전멸하면 보스가 엉뚱한 때 생길 수 있다. 기대: await 뒤에 라운드가 아직 같은 번호의 `fighting`이고 보스가 없을 때만 넣는다 (Task 2).
4. **같은 틱의 두 번 처치** — 총과 스킬이 동시에 막타를 치면 승리가 두 번 처리될 수 있다. 기대: 승리, 기록, 채팅은 한 번만 (Task 1 `bossKilled` 테스트, Task 2 `onBossDefeated` 가드).
5. **혼자 쓰러짐** — 혼자일 때 쓰러지면 부활 카운트다운이 뜬 채로 패배가 된다. 기대: phase가 `fighting`이 아니면 클라이언트가 쓰러짐 안내를 숨기고, 13초 뒤 휴식 시작과 함께 부활한다 (Task 4).

---

### Task 0: 브랜치

- [ ] `git checkout dev && git checkout -b feature/round-flow`
- [ ] 설계서를 스테이징한다: `git add docs/superpowers/specs/2026-12-02-round-flow-design.md docs/superpowers/plans/2026-12-02-round-flow.md`. 사용자에게 커밋 메시지 `docs(spec): 협동 보스 라운드 설계 및 구현 계획 추가`를 제안한다.

---

### Task 1: 라운드 규칙 순수 모듈

**Files:**
- Create: `server/src/game/round.ts`
- Test: `server/test/round.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type RoundPhase = 'waiting' | 'fighting' | 'victory' | 'defeat' | 'break';
  export interface RoomRound { phase: RoundPhase; round: number; best: number; phaseEndsAt: number } // fighting이면 phaseEndsAt = 0
  export type RoundAction = 'spawn' | 'startBreak' | null;
  export interface RoundStatePayload { phase: RoundPhase; round: number; best: number; phaseEndsAt: number; serverNow: number }
  export const ROUND_TIMING: { waitingMs: 5000; bannerMs: 3000; breakMs: 10000; autoReviveMs: 10000 };
  export const BOSS_GROWTH: { hpPerRound: 0.3; speedPerRound: 0.1; maxSpeedMul: 2; hpPerExtraPlayer: 0.5 };
  export const RESPAWN_MIN_BOSS_DIST = 15;
  export function createRound(now: number): RoomRound;
  export function tickRound(r: RoomRound, now: number): RoundAction;      // 시간이 다 된 단계를 넘긴다 (r을 직접 바꾼다)
  export function bossKilled(r: RoomRound, now: number): boolean;         // fighting일 때만 victory로, true 반환
  export function wiped(r: RoomRound, now: number): boolean;              // fighting일 때만 defeat로, true 반환
  export function isWipe(players: { hp: number }[]): boolean;             // 1명 이상이고 전원 hp ≤ 0
  export function damageAllowed(r: RoomRound | undefined): boolean;       // undefined(라운드 없는 방) → true
  export function bossStatsFor(round: number, playerCount: number, base: { hp: number; speed: number }): { hp: number; speed: number };
  export function syncDowned(p: { hp: number; downedAt?: number }, now: number): 'downed' | 'recovered' | null;
  export function shouldAutoRevive(p: { hp: number; downedAt?: number }, now: number): boolean;
  export function pickRespawnPos(playZone: number, boss: { x: number; z: number } | null, rand?: () => number): { x: number; y: number; z: number };
  export function toRoundState(r: RoomRound, now: number): RoundStatePayload;
  ```

- [ ] **Step 1: 실패하는 테스트 작성** — `server/test/round.test.ts` (기존 `monsterStatus.test.ts`처럼 `import { test, expect } from 'vitest'`, `../src/game/round.js`에서 import)

  ```ts
  test('createRound waits 5s then spawns round 1', () => {
    const r = createRound(1000);
    expect(r).toEqual({ phase: 'waiting', round: 1, best: 0, phaseEndsAt: 6000 });
    expect(tickRound(r, 5999)).toBe(null);
    expect(tickRound(r, 6000)).toBe('spawn');
    expect(r.phase).toBe('fighting'); expect(r.phaseEndsAt).toBe(0);
    expect(tickRound(r, 999999)).toBe(null); // fighting은 시간으로 끝나지 않는다
  });
  test('victory → break → next round', () => {
    const r: RoomRound = { phase: 'fighting', round: 1, best: 0, phaseEndsAt: 0 };
    expect(bossKilled(r, 10000)).toBe(true);
    expect(r).toEqual({ phase: 'victory', round: 1, best: 1, phaseEndsAt: 13000 });
    expect(bossKilled(r, 10001)).toBe(false); // 같은 틱 두 번째 처치
    expect(tickRound(r, 13000)).toBe('startBreak');
    expect(r).toEqual({ phase: 'break', round: 2, best: 1, phaseEndsAt: 23000 });
    expect(tickRound(r, 23000)).toBe('spawn');
    expect(r.phase).toBe('fighting'); expect(r.round).toBe(2);
  });
  test('defeat retries the same round and keeps best', () => {
    const r: RoomRound = { phase: 'fighting', round: 3, best: 2, phaseEndsAt: 0 };
    expect(wiped(r, 0)).toBe(true);
    expect(r).toEqual({ phase: 'defeat', round: 3, best: 2, phaseEndsAt: 3000 });
    expect(wiped(r, 1)).toBe(false);
    expect(tickRound(r, 3000)).toBe('startBreak');
    expect(r).toEqual({ phase: 'break', round: 3, best: 2, phaseEndsAt: 13000 });
  });
  test('bossKilled/wiped ignored outside fighting', () => {
    for (const phase of ['waiting', 'victory', 'defeat', 'break'] as const) {
      const r: RoomRound = { phase, round: 2, best: 1, phaseEndsAt: 50 };
      expect(bossKilled(r, 0)).toBe(false); expect(wiped(r, 0)).toBe(false);
      expect(r.phase).toBe(phase);
    }
  });
  test('best never decreases', () => {
    const r: RoomRound = { phase: 'fighting', round: 2, best: 5, phaseEndsAt: 0 };
    bossKilled(r, 0); expect(r.best).toBe(5);
  });
  test('bossStatsFor scales by round and player count', () => {
    const base = { hp: 300, speed: 0.8 };
    expect(bossStatsFor(1, 1, base)).toEqual({ hp: 300, speed: 0.8 });
    expect(bossStatsFor(3, 1, base).hp).toBe(480);
    expect(bossStatsFor(3, 1, base).speed).toBeCloseTo(0.96);
    expect(bossStatsFor(3, 2, base).hp).toBe(720);
    expect(bossStatsFor(4, 4, base).hp).toBe(1425);
    expect(bossStatsFor(20, 1, base).speed).toBeCloseTo(1.6); // 2배 상한
    expect(bossStatsFor(1, 0, base).hp).toBe(300);            // 인원 0은 1명으로 본다
  });
  test('isWipe', () => {
    expect(isWipe([])).toBe(false);
    expect(isWipe([{ hp: 0 }])).toBe(true);
    expect(isWipe([{ hp: 0 }, { hp: 5 }])).toBe(false);
  });
  test('damageAllowed only while fighting or without a round', () => {
    expect(damageAllowed(undefined)).toBe(true);
    expect(damageAllowed({ phase: 'fighting', round: 1, best: 0, phaseEndsAt: 0 })).toBe(true);
    for (const phase of ['waiting', 'victory', 'defeat', 'break'] as const)
      expect(damageAllowed({ phase, round: 1, best: 0, phaseEndsAt: 0 })).toBe(false);
  });
  test('syncDowned tracks fall and recovery', () => {
    const p: { hp: number; downedAt?: number } = { hp: 0 };
    expect(syncDowned(p, 1000)).toBe('downed'); expect(p.downedAt).toBe(1000);
    expect(syncDowned(p, 1500)).toBe(null);     expect(p.downedAt).toBe(1000);
    p.hp = 10;
    expect(syncDowned(p, 1600)).toBe('recovered'); expect(p.downedAt).toBeUndefined();
    expect(syncDowned({ hp: 100 }, 0)).toBe(null);
  });
  test('shouldAutoRevive after 10s', () => {
    expect(shouldAutoRevive({ hp: 0, downedAt: 1000 }, 10999)).toBe(false);
    expect(shouldAutoRevive({ hp: 0, downedAt: 1000 }, 11000)).toBe(true);
    expect(shouldAutoRevive({ hp: 5, downedAt: 1000 }, 99999)).toBe(false);
    expect(shouldAutoRevive({ hp: 0 }, 99999)).toBe(false);
  });
  test('pickRespawnPos stays in zone and away from boss', () => {
    let s = 1; const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const p = pickRespawnPos(80, { x: 10, z: -5 }, rand);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(32); expect(Math.abs(p.z)).toBeLessThanOrEqual(32);
      expect(Math.hypot(p.x - 10, p.z + 5)).toBeGreaterThanOrEqual(15);
      expect(p.y).toBe(1);
    }
    // 항상 보스 위치만 뽑히면 반대편 가장자리
    expect(pickRespawnPos(80, { x: 0, z: 0 }, () => 0.5)).toEqual({ x: -32, y: 1, z: -32 });
    expect(pickRespawnPos(80, { x: -16, z: -16 }, () => 0.25)).toEqual({ x: 32, y: 1, z: 32 });
    expect(pickRespawnPos(80, null, () => 0.75)).toEqual({ x: 16, y: 1, z: 16 });
  });
  test('toRoundState adds serverNow', () => {
    const r = createRound(0);
    expect(toRoundState(r, 42)).toEqual({ phase: 'waiting', round: 1, best: 0, phaseEndsAt: 5000, serverNow: 42 });
  });
  ```

- [ ] **Step 2: 실패 확인** — `cd server && npx vitest run test/round.test.ts` → 모듈이 없어서 FAIL

- [ ] **Step 3: `server/src/game/round.ts` 구현** — 위 Interfaces 시그니처대로 만든다.
  - `pickRespawnPos`: 좌표는 `(rand() - 0.5) * playZone * 0.8`(기존 보스 스폰과 같은 범위). boss가 null이면 첫 샘플을 쓴다. 최대 20번 뽑고, 그래도 15칸 안이면 `x = -s(boss.x) * 0.4 * playZone`, `z = -s(boss.z) * 0.4 * playZone`을 쓴다. 여기서 `s(v) = v >= 0 ? 1 : -1`이다.
  - `bossStatsFor`: hp는 `Math.round`, 인원은 `Math.max(1, playerCount)`.
  - `bossKilled`는 `best = Math.max(best, round)`.

- [ ] **Step 4: 통과 확인** — `cd server && npx vitest run` → 전체 PASS

- [ ] **Step 5: 스테이징 + 커밋 메시지 제안** — `git add server/src/game/round.ts server/test/round.test.ts`. 제안할 메시지: `feat(round): 협동 라운드 상태 규칙 모듈 추가`

---

### Task 2: 서버 라운드 흐름 연결 (스폰·승리·패배·휴식)

**Files:**
- Modify: `server/src/index.ts` (상태 선언부 ~99-120, `JOIN_MAP` 스폰 블록 ~207-268, `TAKE_DAMAGE` 보스 분기 ~306-323, `disconnect` ~385-405, 100ms 루프 ~410-480)
- Modify: `server/src/skills/socketHandlers.ts` (`SkillContext` 11-18, `case 'boss'` 처치 분기 ~234-243)

**Interfaces:**
- Consumes: Task 1의 `createRound`, `tickRound`, `bossKilled`, `wiped`, `isWipe`, `bossStatsFor`, `pickRespawnPos`, `toRoundState`, `RoomRound`
- Produces:
  - `SkillContext.onBossDefeated(room: string, label: string): void` (`socketHandlers.ts`)
  - 서버 → 클라이언트 `ROUND_STATE: RoundStatePayload`. 상태가 바뀔 때마다 방 전체에, `JOIN_MAP` 직후에는 입장한 소켓에 보낸다
  - 보스 제거는 기존 `MONSTER_DEFEATED { id }`를 재사용한다 (승리, 패배 둘 다)
  - 휴식 시작 일괄 부활: 쓰러진 사람은 `PLAYER_RESPAWN { id, hp: 100, position }`, 살아 있지만 다친 사람은 `PLAYER_DAMAGED { targetId, hp: 100, shooterId: 'system_heal', direction: {0,0,0} }`
  - `MONSTER_WIN`은 더 이상 보내지 않는다

- [ ] **Step 1: 상태 추가** — `const rounds: Record<string, RoomRound> = {};`, `const roomMapConfig: Record<string, any> = {};`. `spawnTimers`와 그 사용처를 모두 지운다.

- [ ] **Step 2: `releaseRoomIfEmpty(room, leavingId)` 확장** — 방이 비면 기존 정리에 더해 `rounds[room]`, `roomMapConfig[room]`, `monsters[room]`도 지운다. `disconnect` 안의 따로 있던 몬스터/타이머 정리 블록은 지운다 (이 함수가 대신한다). `JOIN_MAP`의 이전 방 정리는 이미 이 함수를 부르므로 Review Focus 1이 해결된다.

- [ ] **Step 3: 헬퍼 추가 (`index.ts`, `io.on` 바깥)**
  - `emitRound(room: string): void` — `rounds[room]`가 있으면 `io.to(room).emit('ROUND_STATE', toRoundState(r, Date.now()))`
  - `spawnBoss(room: string): Promise<void>` — 기존 `setTimeout` 콜백의 몸통을 옮긴다. 시작할 때 `const roundNo = rounds[room]?.round`를 기억한다. HP와 속도는 `bossStatsFor(roundNo, 방 인원 수, { hp: monsterConfig?.hp || 300, speed: monsterConfig?.speed || 0.8 })`로 정하고, `hp`/`maxHp`/`speed`/`baseSpeed`에 넣는다. await가 끝난 뒤 `rounds[room]?.phase === 'fighting' && rounds[room].round === roundNo && !monsters[room]`일 때만 등록하고 `MONSTER_SPAWN`을 보낸다 (Review Focus 3).
  - `reviveAll(room: string): void` — 방의 모든 플레이어를 위 Produces 규칙대로 hp 100으로 만든다. 쓰러졌던 사람은 `delete p.downedAt`, `p.position = pickRespawnPos(roomPlayZone[room] ?? 80, null)`.
  - `onBossDefeated(room: string, label: string): void` — `const m = monsters[room]; if (!m) return;` → `m.alive = false; delete monsters[room]; MONSTER_DEFEATED 방송`. `rounds[room]`가 있고 `bossKilled(r, now)`가 true면 채팅 `{ sender: 'System', text: \`★ 라운드 ${r.round} 클리어! 마지막 한 방: ${label} · 최고 기록 라운드 ${r.best}\` }`와 `emitRound(room)`. 라운드가 없는 방이면 기존 채팅 `'보스 슬라임을 물리쳤습니다!'`.

- [ ] **Step 4: `JOIN_MAP` 스폰 블록 교체** — 연습장 분기는 그대로 둔다. 그 밖의 맵은 다음 순서로 바꾼다.
  1. `roomMapConfig[room] = mapConfig`
  2. `rounds[room] ??= createRound(Date.now())`
  3. `socket.emit('ROUND_STATE', toRoundState(...))`
  4. `monsters[room]`가 있으면 `socket.emit('MONSTER_SPAWN', ...)`

  입장하는 플레이어의 hp가 0 이하이면 `hp = 100`으로 되돌리고 `delete downedAt` (Review Focus 2). 이 처리는 `current_players` 전송보다 앞에 둔다.

- [ ] **Step 5: 처치 경로 통합**
  - `TAKE_DAMAGE` 보스 분기: hp가 0 이하가 되면 `onBossDefeated(room, player.name || '익명')`을 부른다 (기존 MONSTER_DEFEATED, 채팅, delete 코드는 지운다).
  - `SkillContext`에 `onBossDefeated`를 추가한다. 스킬 `case 'boss'`의 처치 분기는 `ctx.onBossDefeated(room, \`${label}의 '${def.name}'\`)` 한 줄로 바꾼다. `skillCtx` 생성부에 `onBossDefeated`를 넘긴다 (함수 선언 순서에 주의: 화살표 함수로 감싸서 넘긴다).

- [ ] **Step 6: 100ms 루프에 라운드 단계 추가** (몬스터 AI 루프 앞)
  ```
  for room in rounds:
    action = tickRound(r, now)
    if action === 'spawn'      → emitRound(room); void spawnBoss(room)
    if action === 'startBreak' → reviveAll(room); emitRound(room)
    if r.phase === 'fighting' && isWipe(방 플레이어) && wiped(r, now):
        보스가 있으면 delete + MONSTER_DEFEATED
        채팅 { sender: 'System', text: `모두 쓰러졌어요… 라운드 ${r.round} 다시 도전!` }
        emitRound(room)
  ```
  몬스터 AI 루프의 "모든 플레이어가 죽음 → MONSTER_WIN" 블록은 지우고 `continue`만 남긴다.

- [ ] **Step 7: 빌드와 테스트** — `cd server && npm run build && npx vitest run` → 에러 없이 전체 PASS

- [ ] **Step 8: 수동 확인** — `cd server && npm run dev`와 클라이언트 dev 서버를 띄운다. 일반 맵에 혼자 들어가서 브라우저 콘솔에 `ROUND_STATE`가 찍히는지 본다 (클라이언트 UI는 Task 4). 5초 뒤 보스가 나오는지, 보스를 잡으면 채팅에 "★ 라운드 1 클리어!"가 뜨고 13초 뒤 보스가 다시 나오는지(HP 390), 보스에 닿아 쓰러지면 "모두 쓰러졌어요…" 뒤 13초 만에 부활하고 보스가 HP 300으로 다시 나오는지 확인한다.

- [ ] **Step 9: 스테이징 + 커밋 메시지 제안** — `git add server/src/index.ts server/src/skills/socketHandlers.ts`. 제안할 메시지: `feat(round): 보스 처치 후 다음 라운드와 전멸 재도전 흐름 연결`

---

### Task 3: 서버 쓰러짐·자동 부활·피해 제한 + 문서

**Files:**
- Modify: `server/src/index.ts` (Task 2의 라운드 루프, `TAKE_DAMAGE`)
- Modify: `server/src/skills/socketHandlers.ts` (`SkillContext`, `case 'player'`)
- Modify: `docs/game-design.md` (§1, §4-3, §5, §8)

**Interfaces:**
- Consumes: Task 1의 `syncDowned`, `shouldAutoRevive`, `damageAllowed`, `pickRespawnPos`, `ROUND_TIMING`. Task 2의 `rounds`와 라운드 루프
- Produces:
  - 서버 → 클라이언트 `PLAYER_DOWNED { id: string; respawnAt: number; serverNow: number }`. `respawnAt = downedAt + ROUND_TIMING.autoReviveMs`
  - 자동 부활은 기존 `PLAYER_RESPAWN { id, hp: 100, position }`을 쓴다
  - `SkillContext.damageAllowed(room: string): boolean`

- [ ] **Step 1: 라운드 루프에 쓰러짐 처리 추가** — 방마다 다음 순서로 처리한다.
  1. 모든 플레이어에 `syncDowned(p, now)`. `'downed'`이고 `r.phase === 'fighting'`이면 `PLAYER_DOWNED`를 방송한다.
  2. Task 2의 전멸 판정.
  3. 아직 `fighting`이면 `shouldAutoRevive(p, now)`인 사람을 `hp = 100`, `delete downedAt`, `position = pickRespawnPos(roomPlayZone[room] ?? 80, monsters[room]?.position ?? null)`로 바꾸고 `PLAYER_RESPAWN`을 방송한다.

  전멸 판정을 자동 부활보다 먼저 해서 혼자일 때는 패배가 된다 (설계서 4-3).

- [ ] **Step 2: `TAKE_DAMAGE` 제한** — 핸들러 맨 앞(room 계산 직후)에 `if (!(player.hp > 0)) return;`를 넣는다. 플레이어 대상 분기에는 `if (!damageAllowed(rounds[room])) return;`를 넣는다.

- [ ] **Step 3: 스킬 피해 제한** — `SkillContext`에 `damageAllowed(room: string): boolean`를 추가하고, `skillCtx`에 `(room) => damageAllowed(rounds[room])`를 넘긴다. `case 'player'`에서 heal 분기 바로 다음에 `if (!ctx.damageAllowed(room)) return;`를 넣는다.

- [ ] **Step 4: 빌드와 테스트** — `cd server && npm run build && npx vitest run` → 전체 PASS

- [ ] **Step 5: 수동 확인 (브라우저 두 개)** — 다음을 차례로 확인한다.
  - 한 명이 쓰러지면 10초 뒤 보스에서 15칸 이상 떨어진 곳에서 일어난다.
  - 다른 한 명이 옆에 붙으면 10초 전에 제자리에서 일어나고, 그 뒤 자동 부활 이동이 없다.
  - 휴식 중에는 서로 쏴도 HP가 줄지 않는다.
  - 쓰러진 사람의 총알은 보스 HP를 깎지 않는다.

- [ ] **Step 6: `docs/game-design.md` 갱신** — 아래 네 곳을 실제 동작에 맞춘다.
  - §1 승리 조건: "협동 보스 라운드. 보스 처치 = 라운드 클리어, 전멸 = 같은 라운드 재도전"
  - §4-3: 리스폰 행을 "자동 부활 10초 (보스와 15칸 이상) / 친구 구조 / 휴식 시작 시 전원 HP 100"으로 고친다. 보스 성장 공식 표를 추가한다.
  - §5 서버→클라이언트: `ROUND_STATE`, `PLAYER_DOWNED`를 추가하고 `PLAYER_RESPAWN` 설명을 고친다.
  - §8: 게임 모드에 "[x] 협동 보스 라운드"를 추가한다.

- [ ] **Step 7: 스테이징 + 커밋 메시지 제안** — `git add server/src/index.ts server/src/skills/socketHandlers.ts docs/game-design.md`. 제안할 메시지: `feat(round): 쓰러짐 자동 부활과 휴식 중 피해 무시 추가`

---

### Task 4: 클라이언트 라운드 HUD

**Files:**
- Create: `client/src/ui/roundHUD.ts`
- Modify: `client/src/network/socket.ts` (`MONSTER_SPAWN` ~294, `MONSTER_WIN` ~333 삭제, `PLAYER_RESPAWN` ~192, `PLAYER_DAMAGED` ~178, 새 핸들러)

**Interfaces:**
- Consumes: Task 2·3의 `ROUND_STATE: RoundStatePayload`, `PLAYER_DOWNED { id, respawnAt, serverNow }`, `PLAYER_RESPAWN`, `PLAYER_DAMAGED`
- Produces (`roundHUD.ts`. DOM은 첫 호출 때 만든다):
  ```ts
  export function setRoundState(s: { phase: string; round: number; best: number; phaseEndsAt: number; serverNow: number }): void;
  export function setBossName(name: string): void;
  export function showDowned(respawnAt: number, serverNow: number): void;
  export function hideDowned(): void;
  ```

- [ ] **Step 1: `roundHUD.ts` 작성** — 남은 시간은 `phaseEndsAt - (Date.now() + (serverNow - 받은 시각의 Date.now()))`로 계산한다. 화면은 `requestAnimationFrame`이나 250ms `setInterval`로 갱신한다. 문구는 아래로 고정한다.
  - 상단 배지 `fighting`: `라운드 ${round} · ${bossName}` (보스 이름이 아직 없으면 `라운드 ${round}`)
  - 상단 배지 `waiting`/`break`/`victory`/`defeat`: `다음 보스까지 ${초}초 · 라운드 ${round}`. 단 `victory`/`defeat` 중에는 중앙 배너만 보여 주고 배지는 숨겨도 된다.
  - 중앙 배너 `victory`: 큰 글씨 `★ 라운드 ${round} 클리어! ★`, 작은 글씨 `최고 기록 라운드 ${best}`. 3초 뒤 사라진다 (phase가 바뀌면 지운다).
  - 중앙 배너 `defeat`: 큰 글씨 `모두 쓰러졌어요…`, 작은 글씨 `라운드 ${round} 다시 도전!`
  - 쓰러짐 안내: `쓰러졌어요 — ${초}초 후 부활`, 아래 줄 `(친구가 옆에 오면 바로 일어나요)`. phase가 `fighting`이 아니면 항상 숨긴다 (Review Focus 5).
  - `pointer-events: none`, `textContent`만 사용한다. 색과 위치는 기존 HUD 톤에 맞춰 자유롭게 정한다.
  - phase가 바뀌는 순간 소리를 낸다: `victory` → `soundManager.playImpact()`, `defeat` → `soundManager.playDeath()`.

- [ ] **Step 2: `socket.ts` 연결** — 다음을 차례로 처리한다.
  - `ROUND_STATE` → `setRoundState`
  - `PLAYER_DOWNED`이고 `id === socket.id`이면 `showDowned`
  - `PLAYER_RESPAWN`이 나에게 오면 `hideDowned()`
  - `PLAYER_DAMAGED`가 나에게 오고 `hp > 0`이면 `hideDowned()`
  - `MONSTER_SPAWN`이면 `setBossName(data.name)`
  - `MONSTER_WIN` 핸들러는 통째로 지운다.

- [ ] **Step 3: 빌드** — `cd client && npm run build` → 타입 에러 없음

- [ ] **Step 4: 수동 확인** — Task 2·3의 시나리오를 화면으로 다시 확인한다.
  - 배지 카운트다운이 5에서 0으로 줄어든다.
  - 클리어 배너가 3초 뒤 사라진다.
  - 혼자 쓰러지면 쓰러짐 안내 대신 패배 배너가 나오고, 휴식 카운트다운 뒤 부활한다.
  - 브라우저 두 개일 때 쓰러진 쪽에만 "N초 후 부활"이 보인다.
  - 남은 화면 오버레이가 하나도 없다.

- [ ] **Step 5: 스테이징 + 커밋 메시지 제안** — `git add client/src/ui/roundHUD.ts client/src/network/socket.ts`. 제안할 메시지: `feat(round): 라운드 배지와 승리·패배·부활 안내 화면 추가`
