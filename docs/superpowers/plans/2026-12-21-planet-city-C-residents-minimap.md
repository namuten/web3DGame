# 둥근 행성 도시 — 계획 C: 주민 NPC와 미니맵

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 행성 맵에 길을 따라 걷는 주민을 두고, 맞으면 도망가거나 반격하게 한다. 모든 친구 화면에서 같은 자리에 보인다. 화면 구석에 미니맵을 띄워 나·친구·보스·주민·건물·길을 보여 준다.

**Architecture:** 주민은 서버가 주인이다. 순수 로직 모듈 `server/src/game/residents.ts`가 상태를 갖고, `index.ts`의 100ms 루프가 `tickResidents`를 불러 위치를 방에 보낸다. 피해는 기존 `TAKE_DAMAGE`와 스킬 판정 경로에 `resident_` 대상을 더한다. 클라이언트는 받은 위치를 보간해 기존 캐릭터 모델로 그린다. 미니맵은 클라이언트 전용으로 `Surface`만 써서 그린다.

**Tech Stack:** TypeScript, Node.js + Socket.IO + vitest, Three.js, Canvas 2D

**Spec:** `docs/superpowers/specs/2026-12-21-planet-city-design.md` (5.7, 5.8, 6절 3단계)
**선행:** 계획 A 완료, 계획 B의 B-S2(행성 surface)와 B-S3(시험용 행성 맵). 클라이언트 주민 그리기는 B-C1·B-C2 뒤.

## Global Constraints

- 계획 A·B의 Global Constraints를 모두 따른다 (**git commit/push 금지**, 폴더 담당, surface 복사본 직접 수정 금지, 끝에 커밋 메시지 제안).
- 주민은 행성 맵(`surface.kind === 'planet'`)에만 있다. 평면 맵과 연습장에는 없다.
- 주민 수는 `layout.residents.count` (시험용 맵 15). 반격 비율은 `layout.residents.fightBackRatio` (시험용 0.4).
- 주민은 **아무 때나 맞는다**. 주민이 **플레이어에게 피해를 주는 것은 `damageAllowed(rounds[room])`가 참일 때만**이다.
- 주민 모습은 기존 캐릭터 외형 데이터(`bodyColor`, `flowerColor`, `visorColor`, `flowerType`, `visorType`)를 쓴다.
- 미니맵 반경 100유닛, 범위 밖 친구와 보스는 가장자리 화살표. 내가 보는 방향이 위.
- 주민 위치 전송은 방마다 100ms에 한 번, 한 이벤트에 모든 주민을 묶어서 보낸다.

## Review Focus

1. **방에 아무도 없을 때**: 마지막 플레이어가 나가면 주민 상태를 지우고 루프에서 돌지 않는다. 다시 들어오면 새로 만든다 → Task C-S2 확인 항목.
2. **때린 사람이 나감·쓰러짐**: 반격 중인 대상이 접속을 끊거나 쓰러지면 주민은 포기하고 다시 걷는다 (예외 없음) → Task C-S1 테스트.
3. **늦게 들어온 친구**: 나중에 들어온 사람도 기존 주민을 같은 자리·같은 모습으로 본다 → Task C-S2의 `RESIDENTS_INIT`, Task C-Q1 확인 항목.
4. **길 끝(막다른 곳)**: 길 끝 점에서 주민이 멈추거나 떨지 않고 돌아선다 → Task C-S1 테스트.
5. **주민이 많이 몰린 곳에서 스킬**: 범위 스킬이 주민 여럿을 맞혀도 `maxTargets` 규칙을 지키고 서버가 멈추지 않는다 → Task C-S2 테스트.

---

## 파일 구조

| 파일 | 역할 | 담당 |
|---|---|---|
| `server/src/game/roadGraph.ts` (생성) | layout 길 → 이동 그래프 | server-dev |
| `server/src/game/residents.ts` (생성) | 주민 상태·행동 (순수 로직) | server-dev |
| `server/src/index.ts` | 방별 주민 생성·루프·이벤트·피해 | server-dev |
| `server/src/skills/socketHandlers.ts` | 스킬 대상에 주민 추가 | server-dev |
| `client/src/game/residents.ts` (생성) | 주민 메시·보간·애니메이션 | client-dev |
| `client/src/network/socket.ts`, `client/src/game/bullets.ts`, `client/src/skills/runtime.ts` | 주민 이벤트 수신, 명중 대상 | client-dev |
| `client/src/ui/minimap.ts` (생성) | 미니맵 | client-dev |
| `admin/src/mapForm.ts` | 주민 요약(이미 A1에서 표시) 확인만 | admin-dev |

## 순서와 병렬

- server-dev: (계획 B 작업 뒤) C-S1 → C-S2. C-S2의 이벤트 형식이 정해지면 client-dev에게 알린다.
- client-dev: (계획 B 작업 뒤) C-C2(미니맵)는 서버와 무관하니 먼저, 그다음 서버 알림 뒤 C-C1.
- admin-dev: 새 작업 없음. 계획 B가 끝나면 C-A1(확인만).
- 모두 끝나면 C-Q1.

---

### Task C-S1: 길 그래프와 주민 로직  — server-dev

**Files:**
- Create: `server/src/game/roadGraph.ts`, `server/src/game/residents.ts`
- Test: `server/test/roadGraph.test.ts`, `server/test/residents.test.ts`

**Interfaces:**
- Consumes: `Surface`, `PlanetLayout`, `latLonToDir` (`server/src/surface`)
- Produces:

```ts
// roadGraph.ts
export interface RoadGraph { nodes: Vec3[]; neighbors: number[][] }   // nodes는 땅 위 월드 좌표
export function buildRoadGraph(layout: PlanetLayout, surface: Surface): RoadGraph;
export function nearestNode(g: RoadGraph, p: Vec3, surface: Surface): number;

// residents.ts
export type ResidentState = 'walk' | 'flee' | 'fight' | 'down';
export interface ResidentLook { bodyColor: string; flowerColor: string; visorColor: string; flowerType: string; visorType: string }
export interface Resident {
  id: string;              // 'resident_0' ...
  pos: Vec3; heading: Vec3; // heading: 접평면 단위벡터
  hp: number; state: ResidentState; brave: boolean; look: ResidentLook;
  fromNode: number; toNode: number;
  targetId: string | null; stateUntil: number; lastAttackAt: number; downUntil: number;
}
export const RESIDENT = {
  maxHp: 60, walkSpeed: 2.5, runSpeed: 6, attackRange: 2.5, attackDamage: 10, attackCooldownMs: 1000,
  fightGiveUpMs: 8000, fightGiveUpDist: 40, fleeMs: 6000, respawnMs: 5000,
} as const;
export interface ResidentWorld {
  surface: Surface; graph: RoadGraph; spawns: Vec3[]; rand: () => number;
  players: { id: string; pos: Vec3; alive: boolean }[];
}
export interface ResidentEvent {
  kind: 'attack' | 'down' | 'respawn';
  residentId: string; targetId?: string; damage?: number; direction?: Vec3; pos?: Vec3;
}
export function createResidents(count: number, braveRatio: number, looks: ResidentLook[], w: ResidentWorld): Resident[];
export function tickResidents(list: Resident[], w: ResidentWorld, dtSec: number, now: number, canHurtPlayers: boolean): ResidentEvent[];
export function hitResident(r: Resident, attackerId: string, damage: number, now: number): 'hurt' | 'down' | 'ignored';
export function toResidentSnapshot(r: Resident): { id: string; p: [number, number, number]; h: [number, number, number]; s: ResidentState };
```

**그래프 규칙:** 길의 각 점(위도·경도)을 `surface.snapToGround(latLonToDir × R, 0)`으로 노드화. 같은 길의 이웃 점끼리 연결. 다른 길의 점끼리는 표면 거리가 `max(두 길 width)` 이내면 같은 노드로 합친다.

**행동 규칙:**
- `createResidents`: 주민 i는 `spawns[i % spawns.length]`에서 가장 가까운 노드에서 시작. `brave`는 앞에서부터 `round(count × braveRatio)`명. 외형은 `looks`에서 순서대로 돌려 쓴다 (`looks`가 비면 기본 파스텔 5색).
- `walk`: `toNode`로 `walkSpeed`만큼 `moveAlong` 후 `snapToGround`. 도착(거리 < 0.5)하면 이웃 중 `fromNode`가 아닌 곳을 무작위로 고른다. 이웃이 `fromNode`뿐이면(막다른 곳) 되돌아간다.
- `hitResident`: `down`이면 `ignored`. hp 감소. 0 이하면 `down`(`downUntil = now + respawnMs`). 아니면 `brave`면 `fight`(`targetId = attackerId`, `stateUntil = now + fightGiveUpMs`), 아니면 `flee`(`targetId = attackerId`, `stateUntil = now + fleeMs`).
- `flee`: 공격자에게서 멀어지는 방향(`tangentToward(공격자, 주민)`)으로 `runSpeed`. `stateUntil`이 지나면 가장 가까운 노드로 돌아가 `walk`.
- `fight`: 대상에게 `runSpeed`로 다가간다. 거리 ≤ `attackRange`이고 쿨다운이 지났으며 `canHurtPlayers`면 `attack` 이벤트(`damage = attackDamage`, `direction = tangentToward(주민, 대상)`). 대상이 없음·쓰러짐·거리 > `fightGiveUpDist`·`stateUntil` 지남이면 `walk`로 돌아간다.
- `down`: `downUntil`이 지나면 무작위 스폰 지점 근처 노드에서 hp 가득으로 `walk`, `respawn` 이벤트.
- `down`이 될 때 `down` 이벤트.

- [ ] **Step 1: 실패하는 테스트** — 행성 surface(반지름 400)와 작은 layout(직선 길 하나 + 갈라지는 길 하나)으로:

```ts
test('graph merges junction and connects consecutive points', () => { /* 노드 수, 교차점 노드의 이웃 3개 */ });
test('walk moves along road and turns back at dead end', () => {
  // 20번 tick(dt 0.1) 뒤 이동 거리 ≈ 2.5 × 2 = 5 (±0.5), 막다른 노드 도착 후 toNode가 이전 노드
});
test('brave resident fights back and attacks only when allowed', () => {
  // hitResident(brave, 'p1', 10) → 'hurt', state 'fight'
  // 플레이어 p1을 2유닛 앞에 두고 tick: canHurtPlayers=false → 이벤트 없음, true → attack 이벤트 1개(damage 10), 1초 안에 두 번째 tick → 없음
});
test('coward flees and returns to walk after fleeMs', () => { /* 공격자와의 거리가 늘어남, 6초 뒤 state 'walk' */ });
test('fight gives up when target leaves or dies', () => {
  // players 목록에서 p1 제거 → 다음 tick에 'walk'. alive=false도 같음
});
test('down and respawn', () => {
  // hp 60에 hitResident 40, 30 → 'hurt','down', 이벤트 'down'; down 중 hit → 'ignored'; 5초 뒤 tick → hp 60, 'walk', 'respawn' 이벤트
});
test('snapshot is compact', () => { /* toResidentSnapshot 키가 id,p,h,s 뿐 */ });
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/roadGraph.test.ts test/residents.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** — 위 규칙대로. `Math.random` 대신 `w.rand`를 쓴다 (테스트 재현성).
- [ ] **Step 4: 통과 확인** — 같은 명령 / Expected: PASS

---

### Task C-S2: 방별 주민 연결·이벤트·피해  — server-dev

**Files:**
- Modify: `server/src/index.ts` (JOIN_MAP, 100ms 루프, TAKE_DAMAGE, `releaseRoomIfEmpty`)
- Modify: `server/src/skills/socketHandlers.ts` (`resolveTarget`에 주민)
- Test: `server/test/residentSkills.test.ts` (socketHandlers 대상 해석 단위 테스트)

**Interfaces:**
- Consumes: C-S1
- Produces (소켓 이벤트, client-dev에게 알린다):

| 이벤트 | 방향 | 내용 |
|---|---|---|
| `RESIDENTS_INIT` | 서버 → 입장한 소켓 | `{ residents: { id, p, h, s, hp, maxHp, look }[] }` (`MAP_CONFIG` 뒤, 행성 맵만) |
| `RESIDENTS_UPDATE` | 서버 → 방 | `{ t: serverNow, r: { id, p, h, s }[] }` 100ms마다 |
| `RESIDENT_DAMAGED` | 서버 → 방 | `{ id, hp, attackerId }` |
| `RESIDENT_DOWN` | 서버 → 방 | `{ id, by: 공격자 이름 }` |
| `RESIDENT_RESPAWN` | 서버 → 방 | `{ id, p, hp }` |
| 주민의 공격 | 서버 → 방 | 기존 `PLAYER_DAMAGED`를 그대로 쓴다 (`shooterId: 'resident_N'`, `direction`) |

- 클라이언트 → 서버: 총알은 기존 `TAKE_DAMAGE`에 `targetId: 'resident_N'`. 스킬은 기존 `SKILL_HIT`(현재 이름 그대로) 대상 id에 `resident_N`.

- [ ] **Step 1: 실패하는 테스트** — `resolveTarget`가 `resident_3`을 `{ kind: 'resident', ref, pos }`로 돌려주고, 없는 id는 null. 주민 대상 스킬 피해가 `hitResident`를 부르고 `maxTargets`를 지킨다 (주민 5명을 같은 cast로 맞히면 `maxTargets`까지만 피해).
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/residentSkills.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현**
  - `residents: Record<string, { list: Resident[]; world: ResidentWorld }>` 방별 상태. 행성 맵에 첫 플레이어가 들어올 때 `createResidents(layout.residents.count, layout.residents.fightBackRatio, looks, world)`로 만든다. `looks`는 `CharacterModel.findAll()`의 외형 필드 (실패하면 빈 배열). 마지막 플레이어가 나가면 지운다.
  - 100ms 루프: 방마다 `world.players`를 그 방의 플레이어로 갱신하고 `tickResidents(list, world, 0.1, now, damageAllowed(rounds[room]))`. `attack` 이벤트는 대상 hp를 줄이고 `PLAYER_DAMAGED`를 보낸다 (PvP와 같은 후처리. 쓰러짐은 기존 루프의 `syncDowned`가 처리). 이어서 `RESIDENTS_UPDATE`.
  - `TAKE_DAMAGE`: `targetId`가 `resident_`로 시작하면 피해량 검증(기존 10~40 클램프) 후 `hitResident`. 쏜 사람과 주민의 표면 거리가 100 넘으면 무시. 결과에 따라 `RESIDENT_DAMAGED` / `RESIDENT_DOWN`. **`damageAllowed` 검사를 하지 않는다** (주민은 아무 때나 맞는다).
  - 스킬: `resolveTarget`에 `resident` 종류, 피해 효과는 `hitResident`. slow/knockback은 주민에게 적용하지 않는다 (이번 범위 밖).
- [ ] **Step 4: 확인** — Run: `cd server && npm test && npm run build` / Expected: 전부 PASS, 빌드 오류 없음. dev 서버를 켜고 시험용 행성 맵에 소켓 클라이언트로 들어가(간단한 node 스크립트 또는 브라우저) `RESIDENTS_INIT` 15명, `RESIDENTS_UPDATE`가 초당 약 10번 오는지 확인. 켠 서버는 끈다.
- [ ] **Step 5: 알림과 보고** — client-dev에게 이벤트 표와 실제 필드 이름. 커밋 메시지 제안: `feat(server): 행성 맵 주민 NPC 이동·반격·재등장 추가`

---

### Task C-C2: 미니맵  — client-dev (서버와 무관, 먼저)

**Files:**
- Create: `client/src/ui/minimap.ts`
- Modify: `client/src/main.ts` (게임 루프에서 갱신), 미니맵 마커 데이터를 줄 수 있게 기존 모듈에서 읽기만

**Interfaces:**
- Consumes: `getSurface()`, `playerMesh`, `getCameraFrame()`, 원격 플레이어 목록(socket.ts), `monsterManager`, `buildPlanetCity` 결과(건물 중심·바닥 크기), layout `roads`
- Produces:

```ts
export function initMinimap(): void;                    // 화면 오른쪽 아래 지름 180px 원형 캔버스
export interface MinimapMarker { pos: THREE.Vector3; kind: 'friend' | 'boss' | 'resident'; color?: string }
export function updateMinimap(markers: MinimapMarker[]): void;  // 매 프레임 (내부에서 10fps로 다시 그림)
export function setMinimapStatic(buildings: { pos: THREE.Vector3; halfSize: [number, number]; heading: number }[], roads: THREE.Vector3[][]): void; // 맵 입장 때 1번
```

- **그리는 법 (정거방위도법)**: 대상 위치 q에 대해 `d = surface.distance(나, q)`, `t = surface.tangentToward(나, q)`. 화면 좌표: 정면 `F = 카메라 정면을 접평면에 투영·정규화`, 오른쪽 `R = cross(F, up)`. `x = dot(t, R) × d`, `y = dot(t, F) × d`를 100유닛 = 원 반지름으로 축척. 화면 위쪽이 +y(정면). 평면 맵에서도 같은 식이 동작한다.
- `d > 100`인 친구·보스는 원 가장자리에 그 방향 화살표. 주민·건물·길은 범위 밖이면 그리지 않는다.
- 색: 나 흰 삼각형(가운데, 위를 향함), 친구 각자의 `bodyColor` 점, 보스 빨간 큰 점, 주민 회색 작은 점, 건물 반투명 사각형 윤곽, 길 연한 선. 테두리와 배경은 파스텔 톤.
- 평면 맵: 건물·길 없이 마커만.

- [ ] **Step 1: 구현**
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 평면 맵과 시험용 행성 맵에서: 두 창으로 친구 점이 맞는 방향에 보임, 카메라를 돌리면 지도가 같이 돎, 멀리 가면 가장자리 화살표, 보스 표시, 행성에서 건물·길 윤곽.

---

### Task C-C1: 주민 그리기와 명중  — client-dev

**Files:**
- Create: `client/src/game/residents.ts`
- Modify: `client/src/network/socket.ts` (이벤트 수신), `client/src/game/bullets.ts` (레이캐스트 대상), `client/src/skills/runtime.ts` (스킬 대상 후보), `client/src/main.ts` (갱신, 미니맵 마커)

**Interfaces:**
- Consumes: C-S2 이벤트, `createCharacterModel`(기존), `getSurface()`
- Produces:

```ts
export function initResidents(list: ResidentInit[]): void;   // RESIDENTS_INIT
export function applyResidentsUpdate(msg: { t: number; r: ResidentSnap[] }): void;
export function onResidentDamaged(msg): void; export function onResidentDown(msg): void; export function onResidentRespawn(msg): void;
export function updateResidents(dt: number): void;           // 보간·애니메이션
export function residentMeshes(): THREE.Object3D[];          // 총알 레이캐스트 대상, userData.residentId
export function residentPositions(): { id: string; pos: THREE.Vector3 }[]; // 스킬·미니맵
export function clearResidents(): void;                      // 맵 나갈 때
```

- [ ] **Step 1: 구현**
  - 주민마다 기존 캐릭터 모델을 `look`으로 만든다. 크기는 플레이어의 0.9배, 이름표 대신 머리 위 작은 점(용감한 주민은 빨강이 아니라 모두 같은 색. 반격 여부는 맞아 봐야 안다).
  - 위치는 100ms 스냅샷 사이를 보간하고 `snapToGround`. 자세는 `up` 정렬 + `h` 방향.
  - 상태 표현: walk 걷기 애니메이션, flee 빠른 달리기 + 머리 위 땀방울, fight 달리기 + 머리 위 "!" , down 쓰러져 투명해짐.
  - 맞으면 기존 데미지 숫자와 흔들림. 총알 명중은 `TAKE_DAMAGE { targetId: residentId }`, 스킬 명중은 기존 스킬 명중 이벤트에 `residentId`.
  - 주민에게 맞으면 기존 `PLAYER_DAMAGED` 처리로 충분하다 (shooterId가 `resident_`면 킬 메시지에 "주민"이라고 표시).
  - 미니맵 마커에 주민 추가.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 두 창으로 주민이 같은 자리에서 걷는지, 총알·스킬로 맞히면 도망 또는 반격, 반격 주민이 싸움 라운드에서만 피해를 주는지, 쓰러짐과 다른 곳 재등장.
- [ ] **Step 3: 보고** — 커밋 메시지 제안: `feat(client): 주민 NPC 표시와 미니맵 추가`

---

### Task C-A1: 어드민 주민 요약 확인  — admin-dev

- [ ] **Step 1: 확인** — 시험용 행성 맵 폼에 "주민 15명"이 보이고, 미리보기에 주민 스폰 지점(회색)이 보이는지 확인. 고칠 것이 있으면 `admin/src/mapForm.ts`, `admin/src/planetPreview.ts`만 고친다. Run: `cd admin && npm run build` / Expected: 오류 없음.

---

### Task C-Q1: 주민·미니맵 검증  — qa-tester

- [ ] **Step 1: 자동 확인** — Run: `cd server && npm test && npm run build; cd ../client && npm run build; cd ../admin && npm run build` / Expected: 모두 성공
- [ ] **Step 2: 브라우저 확인 (두 창 + 늦게 들어오는 세 번째 창)**
  1. 시험용 행성에서 주민 15명이 길을 따라 걷고, 두 창에서 같은 자리에 보임
  2. 늦게 들어온 창에서도 같은 자리·같은 모습
  3. 맞히면 도망(약 60%) 또는 반격(약 40%). 반격은 싸움 라운드에서만 피해, 휴식 중에는 다가오기만 함
  4. 반격 중 창을 닫거나 쓰러지면 주민이 포기하고 걸음
  5. 쓰러짐 → 약 5초 뒤 다른 곳에서 재등장
  6. 길 끝에서 돌아섬, 끼임·떨림 없음
  7. 미니맵: 나·친구·보스·주민·건물·길, 카메라 회전에 따라 돎, 먼 친구 화살표, 평면 맵에서도 동작
  8. 모든 플레이어가 나갔다가 다시 들어오면 주민이 새로 생김 (서버 로그나 위치로 확인)
  9. 평면 맵·연습장에는 주민이 없음, 기존 기능 회귀 짧게
  10. 프레임: 주민이 있을 때와 없을 때 체감 차이
- [ ] **Step 3: 보고** — 항목별 통과/실패/확인 못 함, 재현 순서, 콘솔 오류, 스크린샷 전체 절대 경로.

---

## 이후

- 레퍼런스 맵: 사용자가 이미지를 주면 리더(Claude)가 `server/maps/planets/<name>.json`을 쓰고 `npm run planet-map -- validate/import`로 넣는다 (설계서 5.9, 6절 4단계).
- 다음 작업(2번): 건물 부수기. layout의 `chunks`를 쓴다.
