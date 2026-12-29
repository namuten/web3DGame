# 둥근 행성 도시 — 계획 A: 지면 규칙(surface) 기준 잡기와 평면 버전으로 옮기기

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 위치 계산(위쪽 방향, 땅 높이, 표면 이동, 표면 거리)을 `surface` 모듈 하나로 모으고, 서버·클라이언트·어드민 코드를 그 모듈을 쓰도록 옮긴다. **게임 동작은 바뀌지 않는다.**

**Architecture:** `server/src/surface/`에 의존성 없는 순수 TS 모듈을 두고, `client/src/surface/`에 똑같은 복사본을 둔다(서버 테스트가 동일성 확인). 맵 설정으로 `Surface` 객체를 만들고, 모든 위치 계산이 그 객체의 메서드를 부른다. 이번 계획에서는 평면 구현만 만든다. 행성 구현은 계획 B에서 같은 인터페이스로 끼운다.

**Tech Stack:** TypeScript, Node.js + Socket.IO + vitest(server), Three.js + Vite(client, admin), MySQL

**Spec:** `docs/superpowers/specs/2026-12-21-planet-city-design.md` (5.1, 5.2, 5.10, 6절의 0~1단계)

## Global Constraints

- 동작 변화 없음: 평면 맵에서 이동, 점프, 카메라, 총알, 스킬, 보스, 리스폰, PvP, 연습장이 지금과 같아야 한다.
- `surface` 모듈은 three.js 등 외부 패키지를 import하지 않는다. `{x,y,z}` 객체와 숫자만 쓴다.
- `surface` 모듈 안의 상대 import는 `.js` 확장자를 붙인다 (server `module: nodenext` 요구). client(`moduleResolution: bundler`)에서도 그대로 동작한다.
- client tsconfig는 `erasableSyntaxOnly`, `noUnusedLocals`, `noUnusedParameters`다. `surface` 모듈에 enum, 생성자 매개변수 프로퍼티, `namespace`를 쓰지 않는다.
- `client/src/surface/`는 직접 고치지 않는다. 항상 `scripts/sync-surface.sh`로 서버 폴더에서 복사한다.
- 담당 폴더: server-dev는 `server/`와 `scripts/sync-surface.sh`, client-dev는 `client/`(단 `client/src/surface/` 제외), admin-dev는 `admin/`. 남의 폴더를 고치지 않는다.
- **git commit/push는 하지 않는다** (사용자 규칙). 각 작업 끝에 커밋 메시지 제안(`<type>(<scope>): <subject>` 형식, 한국어 subject)을 리더에게 보고한다.
- DB 컬럼 추가는 기존 `ensureTable`의 `SHOW COLUMNS` → `ALTER TABLE` 패턴을 따른다. DB 서버는 220.85.41.214다.

## Review Focus

1. **맵 경계 근처**: 평면 맵 끝(±floorSize/2)에서 걷거나 넉백당했을 때 지금처럼 멈춰야 한다. 경계 밖으로 나가거나 -60으로 떨어지면 안 된다 → Task S1 `keepInside` 테스트, Task C2 확인 항목.
2. **보스가 플레이어와 같은 위치일 때**: 거리 0에서 방향 정규화가 NaN을 만들면 안 된다 → Task S1 `moveAlong`/`tangentToward` 0벡터 테스트.
3. **`shape`가 없거나 `'planet'`인 맵**: 계획 B 전에 DB에 `planet` 맵이 생겨도 게임이 멈추지 않고 평면으로 돈다 → Task S1 `createSurface` 테스트.
4. **연습장(workshop) 맵**: 허수아비와 초안 스킬이 그대로 동작한다 → Task Q1 확인 항목.
5. **두 브라우저 동기화**: 보스 위치, 리스폰 위치, 넉백 방향이 두 화면에서 같다 → Task Q1 확인 항목.

---

## 파일 구조

| 파일 | 역할 | 담당 |
|---|---|---|
| `server/src/surface/vec.ts` (생성) | `Vec3` 타입과 벡터 연산 | server-dev |
| `server/src/surface/types.ts` (생성) | `Surface` 인터페이스, `SurfaceConfig` | server-dev |
| `server/src/surface/flat.ts` (생성) | 평면 구현 (`createFlatSurface`) | server-dev |
| `server/src/surface/index.ts` (생성) | `createSurface(config)`와 re-export | server-dev |
| `server/test/surface.test.ts` (생성) | 평면 구현 테스트 | server-dev |
| `server/test/surfaceSync.test.ts` (생성) | client 복사본 동일성 테스트 | server-dev |
| `scripts/sync-surface.sh` (생성) | server → client 복사 | server-dev |
| `client/src/surface/*` (복사본) | 위와 같은 파일 | 스크립트 |
| `server/src/models/Map.ts`, `server/src/routes/maps.ts` | `shape`, `planet_radius`, `layout` | server-dev |
| `server/src/game/round.ts`, `skills/monsterStatus.ts`, `skills/socketHandlers.ts`, `skills/castRegistry.ts`, `index.ts` | surface 사용 | server-dev |
| `client/src/game/surfaceState.ts` (생성) | 현재 맵의 Surface 보관, three.js 변환 | client-dev |
| `client/src/game/world.ts`, `player.ts`, `bullets.ts`, `monster.ts`, `dummies.ts`, `main.ts`, `skills/runtime.ts`, `skills/visuals.ts`, `game/floatingText.ts`, `types/map.ts` | surface 사용 | client-dev |
| `admin/src/mapApi.ts`, `mapForm.ts`, `mapList.ts` | shape 필드 | admin-dev |

## 순서와 병렬

- **S1이 먼저** 끝나야 한다 (모두의 기준).
- S1 뒤: server-dev는 S2 → S3 → S4 → S5 순서. client-dev는 C1 → C2 → C3 → C4 순서. admin-dev는 S2가 끝나면 A1.
- 모두 끝나면 Q1 (qa-tester).

---

### Task S1: surface 모듈 (평면 구현) + 동기화  — server-dev

**Files:**
- Create: `server/src/surface/vec.ts`, `types.ts`, `flat.ts`, `index.ts`
- Create: `server/test/surface.test.ts`, `server/test/surfaceSync.test.ts`
- Create: `scripts/sync-surface.sh`, 그리고 실행 결과 `client/src/surface/*`

**Interfaces:**
- Produces (모든 후속 작업이 쓴다):

```ts
// vec.ts
export type Vec3 = { x: number; y: number; z: number };
export const vec: { add, sub, scale(a, s), dot, cross, length, normalize(a) /* 길이 0이면 {0,0,0} */ };

// types.ts
export type MapShape = 'flat' | 'planet';
export interface SurfaceConfig {
  shape?: MapShape;          // 없으면 'flat'
  floorSize: number;         // flat 전용
  playZone: number;          // flat 전용 (반경)
  seed: number;
  planetRadius?: number | null;  // planet 전용 (계획 B)
  layout?: unknown;              // planet 전용 (계획 B)
}
export interface TangentBasis { forward: Vec3; right: Vec3; up: Vec3 }
export interface Surface {
  readonly kind: MapShape;
  up(p: Vec3): Vec3;                                   // flat: {0,1,0}
  groundHeight(p: Vec3): number;                       // flat: world.ts의 기존 공식 (y값). planet: 중심에서 땅까지 반경
  snapToGround(p: Vec3, lift?: number): Vec3;          // 땅 위 lift(기본 0)만큼 위로
  tangentBasis(p: Vec3): TangentBasis;                 // flat: forward {0,0,-1}, right {1,0,0}, up {0,1,0}
  project(p: Vec3, v: Vec3): Vec3;                     // v에서 up 성분 제거 (정규화하지 않음)
  tangentToward(from: Vec3, to: Vec3): Vec3 | null;    // from에서 to로 향하는 접평면 단위벡터. 거리 ~0이면 null
  moveAlong(p: Vec3, dir: Vec3, dist: number): { pos: Vec3; dir: Vec3 }; // dir은 접평면 투영 후 정규화해서 사용. 투영 길이 0이면 p 그대로
  distance(a: Vec3, b: Vec3): number;                  // flat: XZ 거리
  randomPoint(rand: () => number): Vec3;               // flat: 기존 pickRespawnPos 공식, y=1
  farPointFrom(p: Vec3): Vec3;                         // flat: 기존 "보스 반대 사분면 모서리" 공식, y=1
  keepInside(p: Vec3, area: 'play' | 'floor'): Vec3;   // flat: x,z를 ±playZone/2 또는 ±floorSize/2로 클램프. planet: 그대로
}

// index.ts
export function createSurface(config: SurfaceConfig): Surface; // 계획 A: shape가 무엇이든 flat을 돌려준다 (planet이면 console.warn 1회)
export * from './vec.js'; export * from './types.js'; export { createFlatSurface } from './flat.js';
```

- [ ] **Step 1: 실패하는 테스트 작성** — `server/test/surface.test.ts`

```ts
const cfg = { floorSize: 400, playZone: 80, seed: 42 };
const s = createSurface(cfg);
const oldGround = (x: number, z: number) => { // world.ts:18-31 원래 공식 복사
  if (Math.abs(x) > 200 || Math.abs(z) > 200) return -60;
  return Math.sin(x*0.04+42)*Math.cos(z*0.04+42)*4.5 + Math.sin(x*0.1+z*0.07)*2.0 + Math.cos(x*0.2)*Math.sin(z*0.2)*0.5;
};
test('kind and up', () => { expect(s.kind).toBe('flat'); expect(s.up({x:5,y:9,z:-3})).toEqual({x:0,y:1,z:0}); });
test('groundHeight matches old formula', () => {
  for (const [x,z] of [[0,0],[10,20],[-150,77],[199,-199]]) expect(s.groundHeight({x,y:0,z})).toBeCloseTo(oldGround(x,z), 10);
  expect(s.groundHeight({x:201,y:0,z:0})).toBe(-60);
});
test('snapToGround', () => { expect(s.snapToGround({x:10,y:99,z:20}, 0.5).y).toBeCloseTo(oldGround(10,20)+0.5, 10); });
test('tangentBasis', () => expect(s.tangentBasis({x:1,y:2,z:3})).toEqual({forward:{x:0,y:0,z:-1}, right:{x:1,y:0,z:0}, up:{x:0,y:1,z:0}}));
test('project removes y', () => expect(s.project({x:0,y:0,z:0},{x:1,y:2,z:3})).toEqual({x:1,y:0,z:3}));
test('distance ignores y', () => expect(s.distance({x:0,y:5,z:0},{x:3,y:0,z:4})).toBe(5));
test('tangentToward', () => {
  expect(s.tangentToward({x:0,y:0,z:0},{x:3,y:9,z:4})).toEqual({x:0.6,y:0,z:0.8});
  expect(s.tangentToward({x:1,y:0,z:1},{x:1,y:7,z:1})).toBeNull();
});
test('moveAlong', () => {
  expect(s.moveAlong({x:0,y:1,z:0},{x:1,y:0,z:0},2)).toEqual({pos:{x:2,y:1,z:0}, dir:{x:1,y:0,z:0}});
  const r = s.moveAlong({x:0,y:1,z:0},{x:0,y:5,z:2},3); expect(r.pos).toEqual({x:0,y:1,z:3});
  expect(s.moveAlong({x:4,y:1,z:4},{x:0,y:1,z:0},3).pos).toEqual({x:4,y:1,z:4}); // 투영 0 → 제자리, NaN 없음
});
test('randomPoint uses playZone*0.8 square', () => expect(s.randomPoint(() => 0.75)).toEqual({x:16,y:1,z:16}));
test('farPointFrom = opposite quadrant corner', () => expect(s.farPointFrom({x:10,y:0,z:-5})).toEqual({x:-32,y:1,z:32}));
test('keepInside', () => {
  expect(s.keepInside({x:500,y:3,z:-500},'floor')).toEqual({x:200,y:3,z:-200});
  expect(s.keepInside({x:500,y:3,z:-500},'play')).toEqual({x:40,y:3,z:-40});
});
test('createSurface falls back to flat', () => {
  expect(createSurface({ ...cfg, shape: 'planet', planetRadius: 300 }).kind).toBe('flat');
});
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/surface.test.ts` / Expected: FAIL (모듈 없음)
- [ ] **Step 3: `vec.ts`, `types.ts`, `flat.ts`, `index.ts` 구현** — 위 Interfaces 그대로. `createFlatSurface(config)`는 클로저로 config를 잡는다(클래스 매개변수 프로퍼티 금지). `farPointFrom`은 `round.ts:106-108`의 공식(`edge = playZone*0.4`, 부호는 `v >= 0 ? 1 : -1`)을 그대로 옮긴다.
- [ ] **Step 4: 통과 확인** — Run: `cd server && npx vitest run test/surface.test.ts` / Expected: PASS
- [ ] **Step 5: 동기화 스크립트와 테스트** — `scripts/sync-surface.sh`는 `client/src/surface/`를 비우고 `server/src/surface/*.ts`를 복사한다 (저장소 루트 기준 경로, 실행 위치 무관). `server/test/surfaceSync.test.ts`는 두 폴더의 파일 이름 목록이 같고 각 파일 내용이 바이트 단위로 같은지 검사한다 (`rulesSync.test.ts` 방식).
- [ ] **Step 6: 실행** — Run: `bash scripts/sync-surface.sh && cd server && npm test && npm run build && cd ../client && npx tsc --noEmit` / Expected: 서버 테스트 전부 PASS, 두 빌드 오류 없음
- [ ] **Step 7: 리더에게 보고** — 커밋 메시지 제안: `feat(surface): 평면 지면 규칙 모듈과 클라이언트 동기화 추가`. client-dev에게 "client/src/surface 준비됨"을 알린다.

---

### Task S2: 맵 shape·planet_radius·layout 컬럼  — server-dev

**Files:**
- Modify: `server/src/models/Map.ts` (GameMap 타입, ensureTable 마이그레이션, rowToMap, create, update)
- Modify: `server/src/routes/maps.ts:60-125` (검증)
- Test: `server/test/mapInput.test.ts` (생성)

**Interfaces:**
- Produces: `GameMap`에 `shape: 'flat' | 'planet'`, `planetRadius: number | null`, `layout: unknown | null` 추가. REST 응답과 `MAP_CONFIG`에 그대로 실린다 (camelCase).
- Produces: `routes/maps.ts`에서 검증 함수 `validateShapeFields(body): string | null` (오류 메시지 또는 null)를 export.

- [ ] **Step 1: 실패하는 테스트** — `server/test/mapInput.test.ts`

```ts
expect(validateShapeFields({})).toBeNull();                                   // 기본 flat
expect(validateShapeFields({ shape: 'flat' })).toBeNull();
expect(validateShapeFields({ shape: 'cube' })).toBe('shape must be flat or planet');
expect(validateShapeFields({ shape: 'planet', planetRadius: 299 })).toBe('planetRadius must be >= 300');
expect(validateShapeFields({ shape: 'planet' })).toBe('planetRadius must be >= 300');
expect(validateShapeFields({ shape: 'planet', planetRadius: 300 })).toBeNull();
expect(validateShapeFields({ layout: 'not-an-object' })).toBe('layout must be an object');
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/mapInput.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** — 컬럼: `shape VARCHAR(10) NOT NULL DEFAULT 'flat'`, `planet_radius INT DEFAULT NULL`, `layout JSON DEFAULT NULL`. 각각 `SHOW COLUMNS` → `ALTER TABLE` 마이그레이션을 추가하고 CREATE TABLE에도 넣는다. `rowToMap`은 layout이 문자열이면 `JSON.parse`. `update`는 layout을 `JSON.stringify` (obstacleColors와 같은 방식). POST/PUT 둘 다 `validateShapeFields`를 먼저 부른다. 행성 맵(shape=planet)일 때는 floorSize/playZone 검증을 건너뛴다.
- [ ] **Step 4: 통과 확인** — Run: `cd server && npm test && npm run build` / Expected: PASS, 빌드 오류 없음
- [ ] **Step 5: DB 확인** — Run: `cd server && npm run dev` 실행 후 로그에 마이그레이션 완료 문구, 그리고 `curl -s localhost:<PORT>/api/maps | head -c 400`에 `"shape":"flat"`이 보인다. 확인 후 dev 서버를 끈다.
- [ ] **Step 6: 리더에게 보고** — 커밋 메시지 제안: `feat(maps): 맵 모양·행성 반지름·레이아웃 컬럼 추가`. admin-dev에게 "API에 shape/planetRadius/layout 추가됨"을 알린다.

---

### Task S3: 리스폰과 몬스터 넉백을 surface로  — server-dev

**Files:**
- Modify: `server/src/game/round.ts:97-109` (`pickRespawnPos`)
- Modify: `server/src/skills/monsterStatus.ts` (`applyMonsterStatus`)
- Modify: `server/test/round.test.ts:80-90`, `server/test/monsterStatus.test.ts`

**Interfaces:**
- Consumes: S1 `Surface`
- Produces:
  - `pickRespawnPos(surface: Surface, boss: Vec3 | null, rand?: () => number): Vec3` — `RESPAWN_TRIES`번 `surface.randomPoint(rand)`를 뽑아 `surface.distance(p, boss) >= RESPAWN_MIN_BOSS_DIST`면 반환. 모두 실패하면 `surface.farPointFrom(boss)`.
  - `applyMonsterStatus(m, kind, dir: Vec3, force: number, surface: Surface, now: number): boolean` — 넉백은 `surface.moveAlong(m.position, dir, force).pos`를 `surface.keepInside(_, 'play')`로 클램프. **y는 바꾸지 않는다** (기존 테스트 기대).

- [ ] **Step 1: 테스트 수정** — 기존 기대값은 그대로 두고 첫 인자만 `createSurface({floorSize: 400, playZone: <기존 값>, seed: 42})`로 바꾼다. 예: `round.test.ts`의 `{x:-32,y:1,z:-32}` 기대, `monsterStatus.test.ts`의 49→50 클램프와 y 유지 기대가 그대로 남아야 한다.
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/round.test.ts test/monsterStatus.test.ts` / Expected: FAIL (시그니처 불일치)
- [ ] **Step 3: 구현** — 위 시그니처대로.
- [ ] **Step 4: 통과 확인** — Run: `cd server && npx vitest run test/round.test.ts test/monsterStatus.test.ts` / Expected: PASS (index.ts 호출부는 S5에서 고치므로 빌드는 아직 깨질 수 있다)
- [ ] **Step 5: 리더에게 보고** — 커밋 메시지 제안은 S5와 함께 한 번에 한다.

---

### Task S4: 스킬 판정을 surface로  — server-dev

**Files:**
- Modify: `server/src/skills/socketHandlers.ts:20-30, 68-73, 105-120, 195-210` (`SkillContext`, `horizontalUnit`, 원점 검증, 넉백 방향)
- Modify: `server/src/skills/castRegistry.ts:53-62` (`registerHit`)
- Modify: `server/test/castRegistry.test.ts` (필요 시)

**Interfaces:**
- Consumes: S1 `Surface`
- Produces:
  - `SkillContext.playZoneOf(room)`를 **`surfaceOf(room: string): Surface`로 교체**한다. `applyMonsterStatus` 호출에 `ctx.surfaceOf(room)`을 넘긴다.
  - `horizontalUnit(from, to)` 삭제 → `surface.tangentToward(from, to)`. 대체 경로(`meta.direction`)는 `surface.tangentToward(origin, vec.add(origin, meta.direction))`.
  - 원점 검증: `surface.distance(origin, pp) > MAX_ORIGIN_DIST`.
  - `CastRegistry.registerHit(castId, casterId, targetId, targetPos, now, distance?: (a: Vec3, b: Vec3) => number)` — 기본값은 지금의 3D 유클리드 거리. socketHandlers는 `surface.distance`를 넘긴다.

- [ ] **Step 1: 테스트 추가** — `castRegistry.test.ts`에 "distance 인자를 주면 그것으로 사거리를 판정한다" 테스트: y만 100 떨어진 대상이 기본값에서는 `out_of_range`, `(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)`를 넘기면 `ok: true`.
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/castRegistry.test.ts` / Expected: 새 테스트 FAIL
- [ ] **Step 3: 구현** — 위 Interfaces대로. `Vec3`는 `castRegistry.ts`에서 `../surface/index.js`의 것을 re-export해 한 타입으로 맞춘다.
- [ ] **Step 4: 통과 확인** — Run: `cd server && npx vitest run test/castRegistry.test.ts` / Expected: PASS
- [ ] **Step 5: 리더에게 보고** — S5와 함께.

---

### Task S5: index.ts 보스·회복·입장 루프를 surface로  — server-dev

**Files:**
- Modify: `server/src/index.ts:105-120` (상태), `:143-200` (spawnBoss, reviveAll), `:268-310` (JOIN_MAP), `:485-495` (리스폰), `:500-560` (보스 추적·접촉), `:578-595` (근접 회복)

**Interfaces:**
- Consumes: S1 `createSurface`, S3 `pickRespawnPos`, S4 `SkillContext.surfaceOf`
- Produces: `roomSurface: Record<string, Surface>` (JOIN_MAP에서 `createSurface(mapConfig)`로 채움, `roomPlayZone` 대체). 방이 비면 `releaseRoomIfEmpty`에서 같이 지운다.

- [ ] **Step 1: 구현**
  - `roomPlayZone` → `roomSurface`. 없을 때의 기본값은 `createSurface({floorSize: 400, playZone: 80, seed: 42})`를 한 번 만들어 쓴다.
  - spawnBoss: `position: { ...surface.randomPoint(Math.random), y: 5 }`.
  - 보스 추적: 가장 가까운 플레이어는 `surface.distance`로 고른다. 이동은 `dir = surface.tangentToward(boss, target)`가 null이 아니고 거리 > 0.1일 때 `surface.moveAlong(boss.position, dir, speed).pos`로 하되 **y는 기존 값 유지**. 접촉 킬은 `distance < 5.0`, 피격 방향은 `dir ?? {x:0,y:0,z:0}`.
  - 근접 회복: `surface.distance(p1.position, p2.position) < 2.5`.
  - `pickRespawnPos(surface, boss?.position ?? null)`.
- [ ] **Step 2: 전체 확인** — Run: `cd server && npm test && npm run build` / Expected: 테스트 전부 PASS, 빌드 오류 없음. `grep -n "playZoneOf\|roomPlayZone\|horizontalUnit" server/src -r` 결과가 없어야 한다.
- [ ] **Step 3: 리더에게 보고** — 커밋 메시지 제안: `refactor(server): 거리·이동·리스폰 계산을 surface 모듈로 통일`

---

### Task C1: 클라이언트 surface 상태와 월드 높이  — client-dev

**Files:**
- Create: `client/src/game/surfaceState.ts`
- Modify: `client/src/types/map.ts` (`shape?`, `planetRadius?`, `layout?` 추가)
- Modify: `client/src/game/world.ts:18-31, 72` (`getGroundHeight`, `initWorld`)

**Interfaces:**
- Consumes: `client/src/surface` (S1 복사본)
- Produces:

```ts
// surfaceState.ts
export function setSurfaceFromConfig(config: MapConfig): void;   // initWorld 맨 앞에서 호출
export function getSurface(): Surface;                           // 맵 입장 전에는 기본 flat(400/80/42)
export function toVec3(v: THREE.Vector3): Vec3;
export function toThree(p: Vec3, out?: THREE.Vector3): THREE.Vector3;
```

- `getGroundHeight(x, z)`는 이름과 시그니처를 유지하고 `getSurface().groundHeight({x, y: 0, z})`를 돌려준다 (호출처가 많아서 C2~C4에서 차례로 줄인다).

- [ ] **Step 1: 구현**
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. `npm run dev`로 평면 맵에 들어가 지형 모양과 장애물 위치가 이전과 같은지 본다 (시드 42 맵 스크린샷을 작업 전후로 비교).
- [ ] **Step 3: 리더에게 보고** — C2~C4와 함께.

---

### Task C2: 플레이어 이동·중력·카메라를 surface 기준으로  — client-dev

**Files:**
- Modify: `client/src/game/player.ts` — `:69-72`(중력), `:311-313`(점프), `:416-426`(전방·우측), `:449-451`(몸 회전), `:466-496`(이동·경계), `:499-556`(착지), `:560-568, 658-660`(카메라), `:686-690`(넉백), `:699-706`(`getSkillAim`)

**Interfaces:**
- Consumes: C1 `getSurface`, `toVec3`, `toThree`
- Produces: `getSkillAim()`의 반환 형식은 그대로 유지한다 (runtime.ts가 쓴다).

- [ ] **Step 1: 구현** — 원칙: "월드 y축" 대신 `surface.up(pos)`, "XZ 평면 축" 대신 `surface.tangentBasis(pos)`, 경계 클램프는 `surface.keepInside(pos, 'floor')`, 지면 높이는 `surface.groundHeight(pos)`. 평면에서는 모든 값이 지금과 같아야 한다.
  - 전방·우측: 카메라 theta를 `tangentBasis`의 forward/right 위에서 회전해 만든다 (평면에서 기존 `(sin θ, 0, cos θ)` 계산과 같은 결과가 나오는지 숫자로 확인).
  - 몸 회전: `setFromAxisAngle(up, angle)`.
  - 카메라: 오프셋의 수직 성분을 `up` 방향으로, 매 프레임 `camera.up.copy(up)`.
  - 축 분리 벽 슬라이딩(X만/Z만 시도)은 `right`/`forward` 축으로 나눠 시도한다.
  - AABB 충돌(`checkCollision`)과 장애물 윗면 착지는 **이번에는 그대로 둔다** (계획 B에서 OBB로 바꾼다).
  - 메모: 총알 방향은 cameraTheta를 직접 쓴다 (slerp 지연된 쿼터니언을 쓰지 않는다).
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 평면 맵에서 확인: WASD 이동 방향, 마우스 카메라 회전, 점프 높이, 장애물 위 착지, 맵 끝 경계에서 멈춤, 넉백.

---

### Task C3: 총알·스킬·장식을 surface 기준으로  — client-dev

**Files:**
- Modify: `client/src/game/bullets.ts:21, 90-102, 151, 274, 289`
- Modify: `client/src/skills/runtime.ts:95, 124-138, 280-332, 352, 367`
- Modify: `client/src/skills/visuals.ts:42-48`
- Modify: `client/src/game/floatingText.ts:55, 64, 93`

**Interfaces:**
- Consumes: C1

- [ ] **Step 1: 구현**
  - 총알 중력: `velocity += -up * BULLET_GRAVITY * dt` (평면에서 `velocity.y`만 바뀌는 것과 같음). 발사 원점 오프셋 2.8은 `up` 방향.
  - `horizDist(a, b)` → `surface.distance`. `setY(0)` → `surface.project`. 기본 방향 `(0,0,-1)` → `tangentBasis(pos).forward`.
  - 호밍: 회전축 `(0,1,0)` → `up`. 공의 직선 이동 → `surface.moveAlong` (pos와 dir 모두 갱신).
  - `ballHitsTarget`: 점-선분 거리를 접평면 투영 좌표로 계산 (평면에서 기존 XZ 계산과 같음).
  - 장판 메시: `rotation.x = -PI/2` 대신 메시의 법선을 `up`에 맞추는 쿼터니언 (평면에서 같은 결과).
  - 데미지 숫자: `+offsetY`와 `velocity.y -= 10`을 `up` 방향으로.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 평면 맵에서 총알 곡선, 스킬 ball/zone/homing/burst 모양과 사거리, 데미지 숫자가 이전과 같다.

---

### Task C4: 몬스터·허수아비·시작 위치  — client-dev

**Files:**
- Modify: `client/src/game/monster.ts:96-100, 237-247, 269-276`
- Modify: `client/src/game/dummies.ts:40-41, 70`
- Modify: `client/src/main.ts:184-187`
- Modify: `client/src/game/world.ts:169, 327` (`getGroundHeight` 남은 호출)

- [ ] **Step 1: 구현** — 지면 맞추기는 `surface.snapToGround(p, baseYOffset)`, 몬스터 진행 방향은 `tangentBasis` 기준 각도 + `up` 축 회전, 시작 위치는 `surface.randomPoint(Math.random)`. 끝나면 `getGroundHeight`의 남은 호출을 모두 `getSurface()`로 바꾸고 함수를 지운다.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build && grep -rn "getGroundHeight\|setY(0)" src` / Expected: 빌드 오류 없음, grep 결과 없음.
- [ ] **Step 3: 리더에게 보고** — 커밋 메시지 제안: `refactor(client): 이동·카메라·투사체 계산을 surface 모듈로 통일`

---

### Task A1: 어드민 맵 폼에 shape  — admin-dev

**Files:**
- Modify: `admin/src/mapApi.ts:9-10` (타입에 `shape`, `planetRadius`, `layout`)
- Modify: `admin/src/mapForm.ts` (입력 UI)
- Modify: `admin/src/mapList.ts` (목록 표시)

**Interfaces:**
- Consumes: S2 REST 필드 (`shape: 'flat' | 'planet'`, `planetRadius: number | null`, `layout: unknown | null`)

- [ ] **Step 1: 구현**
  - 폼 맨 위에 "맵 모양" 선택(평면/행성). 기본은 평면.
  - 행성을 고르면 floorSize, playZone, obstacleCount, seed 입력을 숨기고 "행성 반지름"(최소 300, 기본 400) 입력을 보인다. 평면을 고르면 반대.
  - layout은 편집하지 않는다. 있으면 "레이아웃 있음 · 건물 N개 · 주민 N명"(layout.buildings 길이, layout.residents.count), 없으면 "레이아웃 없음 (Claude가 만들어 넣습니다)".
  - 목록에 모양 배지(평면/행성).
  - 서버가 400을 돌려주면 그 `error` 메시지를 폼에 보인다.
- [ ] **Step 2: 확인** — Run: `cd admin && npm run build` / Expected: 오류 없음. `npm run dev`로 기존 맵을 열어 "평면"으로 표시되고, 저장해도 다른 값이 바뀌지 않는지 확인한다.
- [ ] **Step 3: 리더에게 보고** — 커밋 메시지 제안: `feat(admin): 맵 폼에 평면·행성 모양 선택 추가`

---

### Task Q1: 동작 변화 없음 검증  — qa-tester

**Consumes:** S1~S5, C1~C4, A1 완료

- [ ] **Step 1: 자동 확인** — Run: `cd server && npm test && npm run build; cd ../client && npm run build; cd ../admin && npm run build` / Expected: 모두 성공
- [ ] **Step 2: 브라우저 확인 (두 창)** — `./run.sh` 또는 각 폴더 `npm run dev`. 평면 맵 하나와 연습장 맵에서:
  1. 이동·점프·카메라·장애물 위 착지·맵 경계에서 멈춤
  2. 총알 곡선과 명중, 스킬 4종(ball/zone/homing/burst) 모양·사거리
  3. 보스 라운드: 보스 스폰, 추적, 접촉 킬, 두 창에서 보스 위치 같음
  4. 쓰러짐 → 자동 부활 위치가 보스와 떨어져 있음, 두 창에서 같음
  5. PvP 피해와 넉백 방향, 근접 회복
  6. 연습장: 허수아비 왕복, 초안 스킬
  7. 어드민: 맵 목록 배지, 폼의 모양 전환, 저장 후 값 유지
- [ ] **Step 3: 보고** — 항목별 통과/실패, 실패는 재현 순서와 콘솔 오류를 리더에게 보낸다. 코드는 고치지 않는다.

---

## 다음 계획

- **계획 B (행성)**: `createPlanetSurface`와 layout 높이 계산, 행성 땅·하늘 그리기, OBB 건물 충돌·옥상·계단, 보스·리스폰 행성 대응, 어드민 행성 미리보기, layout 검증기·가져오기 스크립트, 시험용 행성 맵.
- **계획 C (주민·미니맵)**: 서버 주민 AI와 이벤트, 클라이언트 주민 그리기, 미니맵.
- 두 계획은 계획 A에서 실제로 확정된 `Surface` 인터페이스를 기준으로 쓴다.
