# 건물 부수기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 행성 맵 건물을 총알·피해 스킬로 부수고, 2초 경고 뒤 무너지며, 위험 구역 안의 플레이어(싸움 라운드에서만)·주민(언제든)·보스(최대 HP 25%)가 깔리게 한다. 모든 화면에서 같게 보이고 60초 뒤 재건한다.

**Architecture:** 서버가 방별 건물 상태(standing → collapsing → rubble → standing)를 순수 로직 모듈로 관리하고 100ms 루프에서 시각을 진행한다. 위험 구역 계산은 `server/src/surface/`에 두어 클라이언트와 같은 파일을 쓴다. 클라이언트는 이벤트를 받아 정해진 움직임으로 흔들림·붕괴·잔해·재건을 그리고 OBB를 끄고 켠다.

**Tech Stack:** TypeScript, Node.js + Socket.IO + vitest, Three.js

**Spec:** `docs/superpowers/specs/2026-12-21-building-destruction-design.md`

## Global Constraints

- 행성 맵 건물만 대상이다. 평면 맵·연습장 동작은 바뀌지 않는다.
- 기본 내구도 = 덩어리 수 × 150. layout 건물의 선택 필드 `hp`가 있으면 그 값.
- 피해: 총알(기존 10~40 클램프), `damage` 효과 스킬의 피해량. 회복·감속·넉백 스킬은 건물에 영향 없음.
- 맞힘 검증: 쏜 사람 생존, 같은 방, 건물 `standing`, 쏜 사람과 건물 중심 표면 거리 ≤ 100.
- 건물은 쉬는 시간에도 맞고 무너진다.
- 경고 시간 2000ms (상수 하나로, 2000~3000 안에서 조정 가능).
- 위험 구역 = 건물 바닥 사각형(`groundRect`) + 사방 `max(3, 건물 높이 × 0.3)`. 높이 제한 없음.
- 깔림 판정은 붕괴 시각 한 번: 플레이어는 `damageAllowed(rounds[room])`일 때만 hp 0, 판정 구역은 사방 1유닛 줄임. 주민은 언제든 `down`. 보스는 최대 HP의 25% 피해(0 이하면 기존 처치 처리).
- 재건: 붕괴 시각 + 60000ms. 그때 위험 구역 안에 플레이어(생존 여부 무관)·주민(down 제외)·보스가 있으면 1000ms마다 다시 확인하며 미룸.
- 방의 마지막 사람이 나가면 건물 상태를 지운다.
- 파편은 건물당 30개 이하, 붕괴 연출 약 1.5초, 끝나면 정리.
- 건물 피해 숫자는 띄우지 않는다. 내구도 막대 3초.
- **git commit/push 금지** (사용자 규칙). 작업 끝에 커밋 메시지 제안(`<type>(<scope>): <subject>`, 한국어 subject)을 리더에게 보고.
- 폴더 담당: server-dev는 `server/`·`scripts/`, client-dev는 `client/`(단 `client/src/surface/`는 sync 스크립트로만), admin은 이번에 작업 없음.
- 공용 DB(220.85.41.214)는 시험용 맵 id 8만 import로 갱신할 수 있다. 다른 행은 건드리지 않는다.

## Review Focus

1. **경고 중에 방이 비거나 붕괴 직전에 들어온 사람**: 늦게 들어온 사람도 남은 경고 시간만큼 흔들림을 보고, 붕괴 시각에 같이 무너지는 것을 본다 → Task D-C2 확인 항목, Task D-S2 입장 상태 테스트.
2. **옥상에 서 있다가 무너질 때**: 싸움 라운드면 쓰러지고, 쉬는 시간이면 쓰러지지 않고 OBB가 사라져 땅으로 떨어진다(낙하 피해 없음) → Task D-S1 테스트, Task D-C2 확인 항목.
3. **재건 자리에 쓰러진 플레이어가 누워 있을 때**: 쓰러진 사람도 갇히면 안 되므로 재건을 미룬다 → Task D-S1 테스트.
4. **같은 순간 여러 발이 내구도를 0 아래로 만들 때**: 붕괴는 한 번만 시작되고 경고 시각이 바뀌지 않는다 → Task D-S1 테스트.
5. **보스가 깔림 피해로 죽을 때**: 기존 처치 흐름이 한 번만 돈다(중복 처치 없음) → Task D-S2 테스트.

---

## 파일 구조

| 파일 | 역할 | 담당 |
|---|---|---|
| `server/src/surface/buildingZone.ts` (생성) | 건물 로컬 좌표, 높이, 위험 구역 판정 (공유) | server-dev |
| `server/src/maps/validateLayout.ts` | `toBuildingLocal`을 위 모듈로 교체, 스폰 위험 구역 규칙, `hp` 검사 | server-dev |
| `server/src/surface/layout.ts` | `Building.hp?` 형식 검사 | server-dev |
| `server/src/game/buildingState.ts` (생성) | 건물 상태 순수 로직 | server-dev |
| `server/src/index.ts`, `server/src/skills/socketHandlers.ts` | 방별 상태, 이벤트, 피해 연결, 판정 실행 | server-dev |
| `server/maps/planets/test-planet.json` | 검증 규칙에 걸리면 스폰 지점 이동 | server-dev |
| `client/src/game/buildingFx.ts` (생성) | 맞음·경고·붕괴·잔해·재건 연출 | client-dev |
| `client/src/game/buildings.ts` | 건물별 메시·OBB 묶음 노출, OBB 끄기/켜기 | client-dev |
| `client/src/ui/roundHUD.ts` | `serverNow()` export | client-dev |
| `client/src/network/socket.ts`, `client/src/main.ts`, `client/src/game/bullets.ts`, `client/src/skills/runtime.ts`, `client/src/ui/minimap.ts` | 이벤트 수신, 맞힘 대상, 미니맵 위험 구역 | client-dev |

## 순서와 병렬

- server-dev: D-S1 → D-S2. D-S1의 `buildingZone.ts` sync가 끝나면 client-dev에게, D-S2 이벤트 형식이 정해지면 다시 알린다.
- client-dev: D-C1(맞음 연출, 건물별 묶음)은 바로 시작. 서버 알림 뒤 D-C2.
- 모두 끝나면 D-Q1.

---

### Task D-S1: 위험 구역 공유 함수, 건물 상태 로직, 검증 규칙  — server-dev

**Files:**
- Create: `server/src/surface/buildingZone.ts`, `server/src/game/buildingState.ts`
- Modify: `server/src/surface/index.ts`(re-export), `server/src/surface/layout.ts`(`hp?`), `server/src/maps/validateLayout.ts`
- Test: `server/test/buildingZone.test.ts`, `server/test/buildingState.test.ts`, `server/test/validateLayout.test.ts`

**Interfaces:**
- Produces:

```ts
// buildingZone.ts (공유 — sync로 client/admin에 복사)
export function buildingLocal(b: Building, surface: Surface, planetRadius: number, p: Vec3): { x: number; y: number; z: number }; // y는 건물 바닥(중심 땅높이) 기준 높이
export function buildingHeight(b: Building): number;              // 덩어리 offset[1]+size[1] 최댓값
export function buildingMaxHp(b: Building): number;               // b.hp ?? chunks.length * 150
export interface DangerZone { minX: number; maxX: number; minZ: number; maxZ: number } // 건물 로컬
export function dangerZone(b: Building, shrink?: number): DangerZone; // groundRect ± (max(3, height*0.3) - shrink)
export function insideDangerZone(b: Building, surface: Surface, planetRadius: number, p: Vec3, shrink?: number): boolean;

// buildingState.ts
export const BUILDING = { warnMs: 2000, rebuildMs: 60000, rebuildRetryMs: 1000, playerShrink: 1, bossDamageRatio: 0.25 } as const;
export type BuildingPhase = 'standing' | 'collapsing' | 'rubble';
export interface BuildingRuntime { id: string; hp: number; maxHp: number; state: BuildingPhase; collapseAt?: number; rebuildAt?: number }
export function createBuildingStates(layout: PlanetLayout): Record<string, BuildingRuntime>;
export function damageBuilding(b: BuildingRuntime, amount: number, now: number): 'hurt' | 'collapse' | 'ignored';
export interface CrushTargets { players: { id: string; pos: Vec3; alive: boolean }[]; residents: { id: string; pos: Vec3; down: boolean }[]; boss: { pos: Vec3 } | null }
export interface CrushResult { players: string[]; residents: string[]; boss: boolean }
export type BuildingTickEvent =
  | { kind: 'impact'; id: string; crushed: CrushResult }
  | { kind: 'rebuilt'; id: string; hp: number };
export function tickBuildings(states: Record<string, BuildingRuntime>, layout: PlanetLayout, surface: Surface, R: number,
  targets: CrushTargets, canHurtPlayers: boolean, now: number): BuildingTickEvent[];
```

- 규칙: `damageBuilding`은 `standing`이 아니면 `ignored`. hp가 0 이하가 되면 hp=0, `collapsing`, `collapseAt = now + warnMs`, `'collapse'`. `tickBuildings`는 `collapseAt ≤ now`인 건물을 `rubble`로 바꾸고 `rebuildAt = collapseAt + rebuildMs`, 깔림 판정 결과로 `impact` 이벤트. 플레이어는 `canHurtPlayers && alive && insideDangerZone(..., playerShrink)`, 주민은 `!down && insideDangerZone(...)`, 보스는 `insideDangerZone(...)`. `rebuildAt ≤ now`인 `rubble`은 위험 구역(줄이지 않음) 안에 플레이어(생존 무관)·주민(down 제외)·보스가 없으면 `standing`, hp 가득, `rebuilt` 이벤트. 있으면 `rebuildAt = now + rebuildRetryMs`.

- [ ] **Step 1: 실패하는 테스트**

```ts
// buildingZone.test.ts — 반지름 400, 건물 b = { lat 0, lon 0, heading 0, chunks: [{size:[10,6,10], offset:[0,0,0]}] }
test('height, maxHp, zone', () => {
  expect(buildingHeight(b)).toBe(6); expect(buildingMaxHp(b)).toBe(150); expect(buildingMaxHp({ ...b, hp: 40 })).toBe(40);
  expect(dangerZone(b)).toEqual({ minX: -8, maxX: 8, minZ: -8, maxZ: 8 });           // 5 + max(3, 1.8)
  expect(dangerZone(b, 1)).toEqual({ minX: -7, maxX: 7, minZ: -7, maxZ: 7 });
  const tall = { ...b, chunks: [{ size: [10, 20, 10], offset: [0, 0, 0] }] }; expect(dangerZone(tall).maxX).toBeCloseTo(11, 9); // 5 + 6
});
test('insideDangerZone uses building-local frame with heading', () => {
  // 건물 중심에서 동쪽 7.5유닛 점: heading 0이면 안(≤8), shrink 1이면 밖(>7)
  // heading 45로 돌린 건물은 대각선 9유닛 점이 안쪽 (|x|,|z| ≈ 6.36)
  // 옥상 높이(중심 위 6)의 점도 안쪽 (높이 제한 없음)
});
test('validateLayout uses shared buildingLocal (기존 테스트 전부 그대로 통과)', () => {});

// buildingState.test.ts
test('damage until collapse, extra hits ignored, collapseAt fixed', () => {
  const s = createBuildingStates(layoutWith(b)); const st = s[b.id];
  expect(damageBuilding(st, 100, 0)).toBe('hurt'); expect(st.hp).toBe(50);
  expect(damageBuilding(st, 80, 10)).toBe('collapse'); expect(st).toMatchObject({ hp: 0, state: 'collapsing', collapseAt: 2010 });
  expect(damageBuilding(st, 80, 20)).toBe('ignored'); expect(st.collapseAt).toBe(2010);
});
test('impact crushes players only when allowed, shrink applied, residents always, boss flagged', () => {
  // 플레이어 A: 건물 로컬 (7.5, 0) → shrink 1이면 밖 → 안 깔림. 플레이어 B: (0, 옥상 6) → 깔림 (canHurtPlayers=true)
  // 같은 상황 canHurtPlayers=false → players []
  // 주민 down=false 안쪽 → residents에 포함, down=true → 제외. 보스 안쪽 → boss true
  // impact 뒤 state 'rubble', rebuildAt = 2010 + 60000
});
test('rebuild waits while someone (even downed player) is inside', () => {
  // now=62010, 쓰러진(alive=false) 플레이어가 안쪽 → 이벤트 없음, rebuildAt 63010
  // 비운 뒤 63010 → 'rebuilt', hp 150, state 'standing'
});
// validateLayout.test.ts
test('player spawn inside a danger zone is a violation', () => { /* 메시지에 'spawns.players[i]'와 건물 id */ });
test('hp must be >= 1 when present', () => {});
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/buildingZone.test.ts test/buildingState.test.ts test/validateLayout.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** — `buildingLocal`은 `validateLayout.ts`의 `toBuildingLocal` 식을 옮기고 y(=|p| − 건물 중심 땅 반경)를 더한다. `validateLayout.ts`는 이 함수를 쓰도록 바꾼다(기존 규칙 결과 불변). 스폰 규칙: `spawns.players` 각 점이 어떤 건물의 `dangerZone`(shrink 0) 안이면 위반.
- [ ] **Step 4: 통과 확인** — Run: `bash scripts/sync-surface.sh && cd server && npm test && npm run build && npm run planet-map -- validate maps/planets/test-planet.json` / Expected: 전부 PASS, 빌드 OK. validate가 스폰 위반을 내면 test-planet.json의 스폰 지점을 옮겨 위반 0개로 만들고 `npm run planet-map -- import maps/planets/test-planet.json`(맵 8만 갱신).
- [ ] **Step 5: 알림** — client-dev에게 `buildingZone.ts` 함수 목록과 "client/src/surface 갱신됨".

---

### Task D-S2: 방별 건물 상태·이벤트·피해·판정 연결  — server-dev

**Files:**
- Modify: `server/src/index.ts` (방 상태, JOIN_MAP 전체 상태, 100ms 루프, TAKE_DAMAGE, releaseRoomIfEmpty), `server/src/skills/socketHandlers.ts` (`resolveTarget`에 `building`)
- Test: `server/test/buildingSkills.test.ts`

**Interfaces:**
- Consumes: D-S1
- Produces (이름은 아래로 고정, 필드가 바뀌면 client-dev에게 알림):

| 이벤트 | 방향 | 내용 |
|---|---|---|
| `BUILDINGS_INIT` | 서버 → 입장자 | `{ serverNow, buildings: BuildingRuntime[] }` (`MAP_CONFIG` 뒤, 행성 맵만) |
| `BUILDING_DAMAGED` | 서버 → 방 | `{ id, hp, maxHp, by }` |
| `BUILDING_COLLAPSE` | 서버 → 방 | `{ id, collapseAt, serverNow }` |
| `BUILDING_IMPACT` | 서버 → 방 | `{ id, crushed: CrushResult }` |
| `BUILDING_REBUILT` | 서버 → 방 | `{ id, hp }` |
| 맞힘 | 클라 → 서버 | 총알 `TAKE_DAMAGE { targetId: 'building_<id>' }`, 스킬 `SKILL_HIT` 대상 `building_<id>` |

- [ ] **Step 1: 실패하는 테스트** — `resolveTarget(ctx, room, 'building_tower1')`이 `{ kind: 'building', ref, pos: 건물 중심 }`, 없는 id는 null. `damage` 효과 스킬은 `damageBuilding` 호출, `heal`/`slow`/`knockback`은 호출 안 함. 보스 깔림으로 hp ≤ 0이면 `onBossDefeated`가 한 번만 불림 (ctx를 mock해서 호출 횟수 확인).
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/buildingSkills.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현**
  - `buildingsByRoom: Record<string, Record<string, BuildingRuntime>>`. 행성 맵 첫 입장 때 `createBuildingStates(layout)`, 입장자에게 `BUILDINGS_INIT`. 마지막 사람이 나가면 삭제 (주민과 같은 자리).
  - `TAKE_DAMAGE`의 `building_` 경로: `damageAllowed` 검사 없음, 거리 ≤ 100, `damageBuilding` 결과에 따라 `BUILDING_DAMAGED`, `collapse`면 이어서 `BUILDING_COLLAPSE`.
  - 스킬 `resolveTarget`에 `building`, `damage` 효과만 `damageBuilding`.
  - 100ms 루프: `tickBuildings(..., damageAllowed(rounds[room]), now)`. `impact`면 깔린 플레이어 hp 0 + 기존 `PLAYER_DAMAGED`(`shooterId: 'building_<id>'`), 주민은 `damageResident(room, r, 'building_<id>', '무너진 건물', r.hp)`, 보스는 `maxHp × 0.25` 피해 후 `MONSTER_DAMAGED` 또는 `onBossDefeated(room, '무너진 건물')`. 그다음 `BUILDING_IMPACT`. `rebuilt`면 `BUILDING_REBUILT`.
- [ ] **Step 4: 확인** — Run: `cd server && npm test && npm run build` / Expected: 전부 PASS. dev 서버로 맵 8에 소켓 클라이언트 두 개 입장 → `BUILDINGS_INIT` 7채, 한쪽이 `TAKE_DAMAGE building_houseA`를 반복 → `BUILDING_DAMAGED` → `BUILDING_COLLAPSE` → 약 2초 뒤 `BUILDING_IMPACT` → 60초 뒤 `BUILDING_REBUILT`(재건 시간은 확인용으로만 환경변수 등으로 줄여도 됨, 코드 기본값은 60000). 켠 서버는 끈다.
- [ ] **Step 5: 알림·보고** — client-dev에게 이벤트 표. 커밋 메시지 제안: `feat(server): 행성 맵 건물 내구도·붕괴·깔림·재건 추가`

---

### Task D-C1: 건물별 묶음과 맞음 연출  — client-dev (바로 시작)

**Files:**
- Modify: `client/src/game/buildings.ts`, `client/src/ui/roundHUD.ts`
- Create: `client/src/game/buildingFx.ts`

**Interfaces:**
- Produces:

```ts
// buildings.ts
export interface BuildingHandle { id: string; group: THREE.Group; chunkMeshes: THREE.Mesh[]; obbs: OBB[]; frame: { origin: THREE.Vector3; forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } }
export function buildingHandles(): Map<string, BuildingHandle>;      // 마지막 buildPlanetCity 결과
export function setBuildingSolid(id: string, solid: boolean): void;  // false면 nearbyOBBs에서 빠지고 레이캐스트도 안 맞음
// 덩어리·계단 메시 userData.buildingId = id (총알 레이캐스트에서 대상 id로 씀)
// roundHUD.ts
export function serverNow(): number;
// buildingFx.ts
export function showBuildingHit(id: string, hitPoint: THREE.Vector3 | null, hp: number, maxHp: number): void; // 조각·먼지, 내구도 막대 3초, 2/3·1/3 아래 어두워짐+금
export function updateBuildingFx(dt: number): void;
export function clearBuildingFx(): void;
```

- [ ] **Step 1: 구현** — 내구도 막대는 건물 꼭대기 위 Sprite가 아닌 메시(또는 Sprite면 `raycast = () => {}` 필수). 어두워짐은 덩어리 재질 색에 곱하기, 금은 단순한 선 텍스처나 정점 색. 조각은 작은 상자 5~8개, 1초 뒤 정리.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음.

---

### Task D-C2: 이벤트 수신, 경고·붕괴·잔해·재건 연출, 맞힘 대상  — client-dev

**Files:**
- Modify: `client/src/game/buildingFx.ts`, `client/src/network/socket.ts`, `client/src/main.ts`, `client/src/game/bullets.ts`, `client/src/skills/runtime.ts`, `client/src/ui/minimap.ts`, `client/src/game/world.ts` (`initWorld`에서 `clearBuildingFx`)

**Interfaces:**
- Consumes: D-S1 `dangerZone`, `buildingHeight` (`client/src/surface`), D-S2 이벤트, D-C1
- Produces:

```ts
export function initBuildings(msg: { serverNow: number; buildings: BuildingRuntime[] }): void; // rubble은 바로 잔해, collapsing은 남은 시간만큼 경고
export function onBuildingDamaged(msg): void; export function onBuildingCollapse(msg): void;
export function onBuildingImpact(msg): void; export function onBuildingRebuilt(msg): void;
export function dangerZonesForMinimap(): { center: THREE.Vector3; corners: THREE.Vector3[] }[]; // collapsing 중인 건물만
```

- [ ] **Step 1: 구현**
  - 경고(`collapseAt − serverNow()` 동안): 흔들림 진폭이 0 → 0.3까지 커짐, 바닥 먼지, 우르르 소리(`soundManager`), `dangerZone(b)` 테두리를 땅 위 0.1에 빨간 선/띠로 깜빡임(시드 = 건물 id 해시).
  - `collapseAt` 도달(서버 시간 기준, `BUILDING_IMPACT`를 기다리지 않음): `setBuildingSolid(id, false)`, 위 덩어리부터 0.15초 간격으로 떨어지며 기울고 땅에 닿으면 조각(건물당 ≤ 30)과 먼지, 거리 비례 카메라 흔들림. 약 1.5초 뒤 덩어리 숨김, 높이 1 이하 잔해 더미 표시(충돌 없음 또는 stepUp 이하 낮은 상자).
  - `BUILDING_IMPACT`: 화면 연출은 이미 시작됐으므로 추가 연출 없음(깔린 처리는 기존 `PLAYER_DAMAGED`·주민 이벤트가 함). `BUILDING_COLLAPSE`를 못 받고 `IMPACT`만 받으면 즉시 잔해로.
  - `BUILDING_REBUILT`: 잔해 숨김, 덩어리 0.5초 동안 아래에서 솟아오름, 어두워짐·금 초기화, `setBuildingSolid(id, true)`.
  - 총알: 레이캐스트 결과가 `userData.buildingId`면 `TAKE_DAMAGE { targetId: 'building_<id>' }`. 스킬: 기존 벽 판정(`hitsWall`)에서 맞은 메시가 건물이면 `SKILL_HIT` 대상 `building_<id>`(damage 효과일 때만).
  - 미니맵: `dangerZonesForMinimap()`을 빨간 사각형으로.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 서버·클라이언트 dev(3000·5173·5180 피해 다른 포트)로 맵 8에서 집 하나를 쏴서 막대·어두워짐 → 경고 → 붕괴 → 잔해 → (재건 시간을 서버 확인용으로 줄였다면) 재건까지 콘솔 오류 없이 도는지. 켠 프로세스는 끈다.
- [ ] **Step 3: 보고** — 커밋 메시지 제안: `feat(client): 건물 맞음·붕괴·잔해·재건 연출과 맞힘 처리 추가`

---

### Task D-Q1: 건물 부수기 검증  — qa-tester

- [ ] **Step 1: 자동 확인** — Run: `cd server && npm test && npm run build && npm run planet-map -- validate maps/planets/test-planet.json; cd ../client && npm run build; cd ../admin && npm run build` / Expected: 모두 성공, 위반 0개
- [ ] **Step 2: 브라우저 확인 (두 창 + 늦게 들어오는 창, 맵 8)**
  1. 집을 쏘면 내구도 막대·조각, 2/3·1/3에서 어두워짐. 두 창 막대 값 같음
  2. 두 명이 쏘면 집 약 10초, 큰 탑 약 30초 (실측 시간 기록)
  3. 경고 2초: 흔들림·먼지·소리·땅과 미니맵의 빨간 구역. 경고 중 늦게 들어온 창도 같은 시각에 무너짐
  4. 싸움 라운드: 구역 안 플레이어 쓰러짐, 구역 가장자리 1유닛 안쪽까지는 살아남음, 옥상 위 플레이어 쓰러짐. 모두 깔리면 기존 전멸 처리
  5. 쉬는 시간: 무너져도 아무도 쓰러지지 않음, 옥상 위 사람은 떨어지기만 함
  6. 주민: 쉬는 시간·싸움 라운드 모두 깔림 → 5초 뒤 재등장
  7. 보스를 구역 안에 두고 무너뜨리면 최대 HP 25% 감소. 보스 HP가 낮으면 처치 처리 한 번
  8. 잔해 위 걷기 끼임 없음, 60초 뒤 재건, 재건 자리에 서 있거나 쓰러져 누워 있으면 비킬 때까지 미뤄짐
  9. 모두 나갔다 다시 들어오면 건물 전부 멀쩡
  10. 평면 맵·연습장 회귀 짧게, 행성 이동·주민·미니맵 회귀 짧게
  11. 프레임: 붕괴 순간 렌더 시간
- [ ] **Step 3: 보고** — 항목별 통과/실패/확인 못 함, 재현 순서, 콘솔 오류, 스크린샷 전체 절대 경로. 공용 DB를 바꾸는 행동은 하지 않는다.
