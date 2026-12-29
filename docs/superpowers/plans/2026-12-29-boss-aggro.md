# 보스 순찰·발견·어그로 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 보스가 순찰하다가 플레이어를 발견하면 어그로가 가장 높은 사람을 쫓고, 공격할 수 없는데 계속 맞으면 도망가 회복하게 한다.

**Architecture:** 판단은 모두 새 순수 모듈 `server/src/game/bossAggro.ts`가 한다. `index.ts`의 100ms 루프는 이 모듈에 월드 정보를 주고, 돌려받은 목적지와 속도로 기존 `stepBoss`를 부른다. 클라이언트는 서버가 보낸 상태를 표시하고 튕김만 직접 처리한다.

**Tech Stack:** TypeScript, Node, Socket.IO 4, vitest, Three.js, Vite

**Spec:** `docs/superpowers/specs/2026-12-29-boss-aggro-design.md`

## Global Constraints
- 기존 변경은 아직 커밋되지 않았다. 시작 전 상태는 `/Users/nagee/git/web3DGame-backup-2026-12-29.tgz`에 백업했다(기준 커밋 `e49814b`). `git checkout`, `git restore`, `git stash`, `git clean`, `git reset`을 쓰지 않는다. 쓰면 기존 작업이 사라진다.
- `git commit`과 `git push`를 실행하지 않는다. 각 작업이 끝나면 리더에게 보고하고, 커밋은 사용자가 한다.
- 담당 폴더 밖은 고치지 않는다. server-dev는 `server/`, client-dev는 `client/`, qa-tester는 읽기와 실행만, 문서는 리더.
- 로컬 서버는 운영 DB에 붙는다. 맵, 몬스터, 스킬, 캐릭터를 만들거나 고치거나 지우지 않는다.
- 브라우저 시험은 `--mute-audio`로 하고 `speechSynthesis`를 막는다.
- `server/src/surface/`와 그 복사본, `round.ts`, DB는 고치지 않는다. 새 의존성을 넣지 않는다.
- 새 `console.log`를 남기지 않는다.
- 수치는 모두 `BOSS_AGGRO` 상수에 둔다:
  시야 앞 30(좌우 60도), 뒤 8 / 게이지 8m 이내 300ms, 30m 1500ms, 비는 데 2000ms / 소리 25 / 발견 어그로 10, 상태 이상 20, 초당 5% 감소, 최소 1, 전환 1.2배, 놓침 5000ms / 기습 2배, 간격 10000ms / 접촉 40, 튕김 8, 보스 멈춤 1500ms, 재피해 방지 2000ms, 처치 회복 50 / 순찰 속도 0.5배, 막힘 20000ms, 찾아가기 90000ms / 의심 이동 최대 8000ms, 둘러보기 4000ms / 도망 조건 3000ms와 최대 체력 20%, 닿지 않는 높이 2.5 / 도망 속도 1.2배, 틱당 최대 1.08, 달리기 최대 15000ms, 쉬기 20000ms / 회복 초당 1%, 피해 뒤 3000ms 멈춤

## Review Focus
1. 보스가 노리던 사람이 접속을 끊는다: 오류 없이 다음 사람을 쫓거나 의심으로 바뀐다. (작업 1)
2. 추격 중 모두 쓰러지거나 라운드가 끝난다: 접촉 피해가 더 나오지 않고, 다음 보스는 깨끗한 `patrol`로 시작한다. (작업 2, 3)
3. 길이 없는 맵(평면): 순찰이 `randomPoint`로 돌고 멈추거나 오류가 나지 않는다. (작업 2)
4. 치명타가 기습이다: 처치가 한 번만 처리되고 라운드가 정상으로 끝난다. (작업 3)
5. 튕겨 나가는 쪽에 벽이 있다: 벽에서 멈추고 건물 안에 끼지 않는다. (작업 5, 6)

## 파일
| 파일 | 담당 | 할 일 |
|---|---|---|
| `server/src/game/bossAggro.ts` (새로) | server-dev | 상태, 시야, 어그로, 도망 판단 |
| `server/test/bossAggro.test.ts` (새로) | server-dev | 위 모듈 테스트 |
| `server/src/index.ts`, `server/src/skills/socketHandlers.ts` | server-dev | 연결 |
| `server/src/game/bossThrow.ts`, `server/test/bossThrow.test.ts` | server-dev | 삭제 |
| `client/src/game/monster.ts`, `network/socket.ts`, `ui/roundHUD.ts`, `ui/minimap.ts`, `main.ts` | client-dev | 표시 |
| `client/src/game/player.ts` | client-dev | 튕김 |
| `client/src/game/bossThrow.ts` | client-dev | 삭제 |

작업 1→2→3은 server-dev가 차례로 한다. 작업 4→5는 client-dev가 서버와 **동시에** 한다. 설계서 7절이 둘 사이의 약속이다. 작업 6은 3과 5가 끝난 뒤 한다.

---

### Task 1: 시야와 어그로 (server-dev)

**Files:** Create `server/src/game/bossAggro.ts`, Test `server/test/bossAggro.test.ts`

**Interfaces — Produces:**
```ts
export type BossState = 'patrol' | 'suspicious' | 'chase' | 'flee';
export interface AggroPlayer { id: string; pos: Vec3; alive: boolean }
export interface AggroWorld {
  surface: Surface; graph: RoadGraph | null; colliders: Obb[]; // 무너진 건물은 빠진 목록
  players: AggroPlayer[]; rand: () => number; now: number;
}
export interface ThreatEntry { threat: number; lastSeenAt: number; lastPos: Vec3 }
export interface BossAggro {
  state: BossState; heading: Vec3; targetId: string | null;
  gauge: Map<string, number>; threat: Map<string, ThreatEntry>;
  // 그 밖의 시각·목적지 필드는 구현자가 정한다
}
export function newBossAggro(pos: Vec3, surface: Surface, now: number): BossAggro; // patrol, heading은 tangentBasis(pos).forward
export function canSee(surface: Surface, boss: Vec3, heading: Vec3, target: Vec3, colliders: Obb[]): boolean;
export function isUnreachable(surface: Surface, boss: Vec3, target: Vec3, colliders: Obb[]): boolean;
export function updateSight(a: BossAggro, boss: Vec3, w: AggroWorld, dtMs: number): void; // 게이지, 목록 추가, lastSeen
export function updateThreat(a: BossAggro, boss: Vec3, w: AggroWorld, dtMs: number): void; // 감소, 제거, targetId 선택
```
Consumes: `segmentBlocked`, `bossCanTouch`(`collision.ts`), `RoadGraph`(`roadGraph.ts`), `surface/index.js`. 테스트 지형은 `bossThrow.test.ts`의 건물 하나짜리 행성 설정을 가져다 쓴다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `canSee`: 정면 29 true, 31 false / 옆 90도 9 false, 7 true / 정면에서 59도 20 true, 61도 20 false / 벽 뒤 false, 같은 자리에서 `colliders=[]`이면 true / 지붕 위 6m 높이 정면 20 true
  - `isUnreachable`: 높이 6 true, 높이 1.5 false, 벽 뒤 true, 트인 땅 false. 높이 3이라도 거리 4이고 벽이 없으면 false (`bossCanTouch`가 true면 언제나 false), 거리 8이면 true
  - 게이지: 거리 8에서 300ms 뒤 목록에 threat 10으로 오르고 200ms에는 없다. 거리 30(정면)은 1500ms. 다 찬 게이지는 안 보이는 2000ms 뒤 0
  - 감소: threat 100이 1000ms 뒤 95(±0.5). 1은 1로 남는다
  - 전환: 대상 100, 다른 사람 119면 유지, 121이면 바뀐다
  - 닿을 수 없는 대상 200과 닿을 수 있는 사람 5가 있으면 5인 사람을 고른다
  - 제거: 안 보인 지 4900ms면 남고 5000ms면 빠진다. `alive: false`면 바로 빠진다
  - Review Focus 1: `players`에서 사라진 대상은 threat과 gauge에서 빠지고 `targetId`는 다음 사람, 없으면 null
- [ ] **Step 2:** `cd server && npx vitest run test/bossAggro.test.ts` → 모듈이 없어 FAIL
- [ ] **Step 3:** 위 시그니처대로 구현한다. 앞쪽 각도는 `tangentToward(boss, target)`과 `heading`의 내적으로 잰다.
- [ ] **Step 4:** 같은 명령 → PASS. `npx tsc --noEmit` → 오류 없음
- [ ] **Step 5:** 리더에게 보고한다

### Task 2: 상태와 행동 (server-dev)

**Files:** Modify `server/src/game/bossAggro.ts`, Test `server/test/bossAggro.test.ts`

**Interfaces — Consumes:** 작업 1 전체. **Produces:**
```ts
export interface BossBody { pos: Vec3; hp: number; maxHp: number; baseSpeed: number; slowMul: number } // slowMul 1 또는 0.5
export interface AggroOrder {
  moveTo: Vec3 | null;          // null이면 제자리
  step: number;                 // 이번 틱에 갈 거리 (slowMul 적용됨)
  contactTargetId: string | null; // chase이고 멈춤·재피해 방지에 걸리지 않을 때만. 거리 판정은 호출자가 bossCanTouch로 한다
  heal: number;                 // 이번 틱 회복량, 0 이상
}
export function tickBossAggro(a: BossAggro, b: BossBody, w: AggroWorld, dtMs: number): AggroOrder; // updateSight, updateThreat 포함
export function onBossHit(a: BossAggro, b: BossBody, w: AggroWorld, attackerId: string, damage: number): { damage: number; ambush: boolean };
export function onBossStatus(a: BossAggro, w: AggroWorld, attackerId: string): void;
export function onNoise(a: BossAggro, boss: Vec3, pos: Vec3, w: AggroWorld): void;
export function onBuildingCrush(a: BossAggro, boss: Vec3, damage: number, now: number): void;
export function onContact(a: BossAggro, targetId: string, now: number): void;
```
`tickBossAggro`는 `a.heading`도 갱신한다. 움직이면 이동 방향, 둘러볼 때는 천천히 회전, 접촉 뒤 멈춤이면 대상 쪽이다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - 순찰: 처음 `patrol`, `step`은 `baseSpeed*0.5`, 목적지는 가장 가까운 길 지점. 도착하면 온 길이 아닌 이웃. 20000ms 못 가면 목적지가 바뀐다
  - Review Focus 3: `graph: null`이거나 노드 0개이면 `randomPoint`가 목적지이고 오류가 없다
  - 90000ms 추격이 없으면 목적지가 가장 가까운 살아 있는 플레이어 위치다. 추격이 한 번 시작되면 시계가 처음으로 돌아간다
  - 보이면 `suspicious`, 게이지가 차면 `chase`. 도착 뒤 아무도 안 보이고 4000ms면 `patrol`, 이동만 8000ms면 둘러보기를 시작한다
  - 소리: 24에서 `suspicious`이고 목적지가 소리 위치, 26은 무시, `chase`와 `flee`는 그대로
  - 추격: 대상이 보이면 목적지는 실제 위치, 안 보이면 `lastPos`. 목록이 비면 `lastPos`를 향한 `suspicious`
  - 기습: `patrol`과 `suspicious`에서 20 → `{damage: 40, ambush: true}`, threat 40, `chase`. `chase`와 `flee`에서는 20. 마지막 기습 9999ms 뒤에는 1배지만 `chase`가 되고 10000ms 뒤에는 2배
  - `onBossStatus`: `flee`가 아니면 threat +20
  - `onBuildingCrush`: `patrol`이면 `suspicious`, threat 변화 없음
  - 접촉: `onContact` 뒤 1500ms 동안 `moveTo` null. 같은 사람은 2000ms 동안 `contactTargetId`가 null. `chase`가 아니면 항상 null
  - 도망 시작: 지붕 위 한 명만 있고 3000ms가 지났고 그 사이 피해 30/300이면 `flee`, threat 비움. 피해 29면 아니다. 땅 위에서 멀리 뛰는 한 명이면 피해 100이어도 `chase`
  - 도망 이동: `baseSpeed` 0.8이면 `step` 0.96, 1.6이면 1.08, `slowMul` 0.5면 절반. 목적지는 도망을 시작할 때의 어그로 목록 위치들에서 가려지는 길 지점 중 가장 먼 곳, 없으면 전체에서 가장 먼 곳
  - 회복: 마지막 피해 3000ms 전에는 `heal` 0, 뒤에는 100ms 틱에 `maxHp*0.001`. `maxHp`를 넘지 않는다
  - 도망 끝: 도착하거나 15000ms면 쉰다. 쉰 지 20000ms 또는 체력이 가득 차면 `patrol`. 쉬는 중 닿을 수 있는 사람에게 맞으면 `chase`, 지붕 위 사람에게 맞으면 다시 달린다. 달리는 중 맞으면 계속 달린다
  - Review Focus 2: `players`가 모두 `alive: false`이면 `contactTargetId`는 null이고 오류가 없다
- [ ] **Step 2:** `npx vitest run test/bossAggro.test.ts` → 새 테스트 FAIL
- [ ] **Step 3:** 시그니처대로 구현한다. 파일이 400줄을 넘으면 도망 부분을 `bossFlee.ts`로 나눈다.
- [ ] **Step 4:** 같은 명령 → PASS, `npx tsc --noEmit` → 오류 없음
- [ ] **Step 5:** 리더에게 보고한다

### Task 3: 서버 연결과 던지기 제거 (server-dev)

**Files:** Modify `server/src/index.ts`(보스 루프 719~810, `TAKE_DAMAGE` 516~528, `SHOOT` 585, `spawnBoss` 273~291, 건물 깔림 708~714, 입장 471), `server/src/skills/socketHandlers.ts`(boss 분기, `SkillContext`). Delete `server/src/game/bossThrow.ts`, `server/test/bossThrow.test.ts`. Test `server/test/bossDamage.test.ts`

**Interfaces — Consumes:** 작업 2 전체. **Produces:** 설계서 7절의 이벤트와 아래.
```ts
// SkillContext에 추가. index.ts가 구현하고 총도 같은 함수를 쓴다
damageBoss(room: string, attackerId: string, amount: number, label: string): void;
bossStatusApplied(room: string, attackerId: string): void;   // applyMonsterStatus가 true일 때만 부른다
noise(room: string, pos: Vec3): void;                        // SKILL_CAST를 보낸 직후 부른다
// server/src/game/bossDamage.ts (새 순수 함수, 테스트용)
export function applyBossDamage(monster: { hp: number }, a: BossAggro, b: BossBody, w: AggroWorld, attackerId: string, amount: number):
  { dealt: number; ambush: boolean; killed: boolean };
```

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`bossDamage.test.ts`)
  - 순찰 중 hp 300에 40 → hp 220, `ambush` true, `killed` false
  - Review Focus 4: hp 50에 기습 40 → `killed` true, hp 0. 같은 보스에 다시 부르면 `killed` false
- [ ] **Step 2:** `npx vitest run test/bossDamage.test.ts` → FAIL
- [ ] **Step 3:** `applyBossDamage`를 구현하고 `damageBoss`가 이것을 부르게 한다. 결과에 따라 `BOSS_AMBUSH`, `MONSTER_DAMAGED`, `onBossDefeated`를 보낸다.
- [ ] **Step 4:** 보스 루프를 바꾼다.
  - 보스별 `BossAggro`를 WeakMap에 둔다 (`spawnBoss`에서 만든다). 길은 주민 월드의 `graph`를 쓰고 없으면 null
  - `tickBossAggro` 결과의 `moveTo`로 기존 `stepBoss`와 `snapToGround`를 부른다. `slowMul`은 `effectiveSpeed / baseSpeed`
  - `contactTargetId`가 있고 `damageAllowed`이고 `bossCanTouch(…, 5.0, …)`이면 피해 40, `PLAYER_DAMAGED`에 `knockback: 8`과 보스에서 멀어지는 `direction`, 그리고 `onContact`. 체력이 0이 되면 보스 체력 +50과 `MONSTER_HEALED`
  - `heal`은 소수로 쌓고 1초마다 `MONSTER_HEALED`
  - `MONSTER_UPDATE`와 두 곳의 `MONSTER_SPAWN`에 `heading`, `state`, `targetId`를 넣는다
  - 살아 있는 플레이어가 없으면 지금처럼 건너뛴다
- [ ] **Step 5:** `SHOOT`에서 `onNoise`, 건물 깔림에서 `onBuildingCrush`를 부른다.
- [ ] **Step 6:** 던지기 파일 두 개와 `index.ts`의 던지기 코드를 지운다. `grep -rnE 'bossThrow|BOSS_THROW' src test` → 결과 없음
- [ ] **Step 7:** `npx vitest run && npx tsc --noEmit` → 모두 통과. `SkillContext`를 만드는 기존 테스트에는 새 함수 세 개를 채운다
- [ ] **Step 8:** 리더에게 보고한다

### Task 4: 보스 상태 표시 (client-dev, 서버와 동시에)

**Files:** Modify `client/src/network/socket.ts`, `client/src/game/monster.ts`, `client/src/ui/roundHUD.ts`, `client/src/ui/minimap.ts`, `client/src/main.ts`. Create `client/src/ui/bossZone.ts`, `client/src/ui/bossZone.check.ts`

**Interfaces — Consumes:** 설계서 7절. **Produces:**
```ts
// roundHUD.ts
export type BossState = 'patrol' | 'suspicious' | 'chase' | 'flee';
export function setBossAlert(state: BossState, targetName: string | null, targetIsMe: boolean): void;
export function setBossHealing(on: boolean): void;
// bossZone.ts (순수)
export const BOSS_ZONE = { radius: 25, refreshMs: 5000 } as const;
export function zoneOffset(rand: () => number): { angle: number; dist: number }; // dist 0~20, 원이 늘 보스를 포함한다
// minimap.ts: MinimapMarker.kind에 'bossZone' 추가
```

- [ ] **Step 1:** `bossZone.check.ts`를 쓴다. `glider.check.ts` 형식을 따른다. `rand`가 0, 0.5, 0.999일 때 `dist`가 0 이상 20 이하인지 확인한다. `npx tsx src/ui/bossZone.check.ts` → FAIL
- [ ] **Step 2:** `bossZone.ts`를 구현한다. 같은 명령 → 통과
- [ ] **Step 3:** `monster.ts`: `update`가 `heading`을 받으면 속도 대신 그 방향으로 부드럽게 돈다. 없으면 기존 동작. 던지기 동작(`throwAge`, `playThrowAnim`)은 지운다
- [ ] **Step 4:** `roundHUD.ts`: 막대 위에 의심 노란 `?`, 추격 빨간 `! {이름}`, 내가 대상이면 `! 나를 노려요!`, 도망 파란 `도망 중`, 회복 초록 `+`. 이름은 `textContent`로 넣는다. `hideBossHp`에서 함께 지운다
- [ ] **Step 5:** `socket.ts`: `MONSTER_SPAWN`과 `MONSTER_UPDATE`에서 `setBossAlert`를 부르고, 상태가 `chase`로 바뀌는 순간에만 기존 효과음을 낸다. `MONSTER_HEALED`는 `setBossHp`와 `setBossHealing(true)`만 부른다(피격 소리와 번쩍임 없음). 1.5초 동안 오지 않으면 `setBossHealing(false)`. `BOSS_AMBUSH`는 기존 `floatingText`로 `기습! 피해 2배`를 보스 위에 띄운다. 등장 문구와 음성은 `보스가 돌아다녀요. 몰래 다가가 보세요!`
- [ ] **Step 6:** `minimap.ts`와 `main.ts`: `patrol`과 `suspicious`는 `bossZone` 원, `chase`와 `flee`는 기존 점. 원의 중심은 5초마다 `zoneOffset`으로 바꾸고, 범위 밖이면 화살표가 그 중심을 가리킨다
- [ ] **Step 7:** `cd client && npx tsc --noEmit && npm run build` → 성공
- [ ] **Step 8:** 리더에게 보고한다

### Task 5: 튕김과 던지기 제거 (client-dev)

**Files:** Modify `client/src/game/player.ts`(`applyDamage`, 넉백 처리 643~, 행성·평면 이동), `client/src/network/socket.ts`, `client/src/main.ts`. Delete `client/src/game/bossThrow.ts`. Create `client/src/game/knockback.ts`, `client/src/game/knockback.check.ts`

**Interfaces — Produces:**
```ts
// knockback.ts (순수)
export const LAUNCH_MS = 400;
export function launchStep(distance: number, elapsedMs: number, dtMs: number): number; // 이번 프레임에 갈 거리. 처음이 빠르고 합은 distance
// player.ts
export const applyDamage: (newHP: number, direction?: THREE.Vector3, knockback?: number) => void;
```
기존 넉백은 이동 방향에 섞인 뒤 정규화되고 체력에 따라 느려져 8m를 보장하지 못한다. 그래서 별도 이동으로 만든다.

- [ ] **Step 1:** `knockback.check.ts`: `distance` 8을 16ms 프레임과 50ms 프레임으로 400ms까지 더한 합이 8±0.05, 400ms 뒤에는 0. `npx tsx src/game/knockback.check.ts` → FAIL
- [ ] **Step 2:** `launchStep`을 구현한다 → 통과
- [ ] **Step 3:** `applyDamage`에 `knockback`이 오고 살아 있으면 튕김을 시작하고 기존 약한 넉백은 쓰지 않는다. 튕기는 동안 입력 이동은 막고 글라이더는 접는다. 이동은 걷기와 같은 충돌 처리(행성은 0.3 이하로 쪼갠 `resolveOBB`, 평면은 `checkCollision`)를 거치되 **보스 몸과의 충돌은 무시한다.** 그러지 않으면 보스에 붙어 있을 때 움직이지 못한다. 리스폰하면 튕김을 지운다 (Review Focus 5)
- [ ] **Step 4:** `socket.ts`의 `PLAYER_DAMAGED`가 `data.knockback`을 넘긴다
- [ ] **Step 5:** `client/src/game/bossThrow.ts`와 연결 코드를 지운다. `grep -rnE 'bossThrow|BOSS_THROW|BossThrow|playThrowAnim' src` → 결과 없음
- [ ] **Step 6:** `npx tsc --noEmit && npm run build` → 성공. 리더에게 보고한다

### Task 6: 전체 확인과 문서 (qa-tester, 문서는 리더)

- [ ] **Step 1:** 서버 테스트와 타입 검사, 클라이언트 빌드, `*.check.ts` 전부 → 통과
- [ ] **Step 2:** `./run.sh`로 로컬에서 띄우고 브라우저 두 개로 맵 3에 들어간다. 끝나면 자기가 띄운 프로세스만 끈다
- [ ] **Step 3:** 확인하고 화면을 남긴다
  - 앞을 피해 가면 보스가 공격하지 않고, 미니맵에 구역 원이 보인다
  - 뒤에서 쏘면 기습 글자와 2배 피해
  - 건물 뒤로 숨으면 약 5초 뒤 추격이 풀린다
  - 두 번째 사람이 더 때리면 대상과 이름이 바뀐다
  - 접촉하면 체력 60, 약 8m 튕김, 도망칠 틈이 있다. 벽 옆에서 닿아도 끼지 않는다
  - 지붕에서 계속 쏘면 보스가 도망가 회복하고, 쫓아가 때리면 회복이 멈춘다
  - 대상이 접속을 끊어도 계속 돌아간다. 보스를 잡으면 다음 라운드가 온다
- [ ] **Step 4:** 문제는 재현 방법과 함께 담당 팀원에게 돌려보내고, 고친 뒤 다시 확인한다
- [ ] **Step 5 (리더):** `docs/game-design.md`의 보스 규칙을 고치고, `2026-12-23-boss-slime-throw-design.md` 맨 위에 대체되었다고 적는다
