# 둥근 행성 도시 — 계획 B: 행성

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `shape: 'planet'` 맵에서 둥근 행성 위를 걷고, 언덕을 오르고, 건물 계단으로 옥상에 올라가 뛰어내릴 수 있게 한다. 기존 보스전·PvP·스킬은 행성에서도 동작한다.

**Architecture:** 계획 A의 `Surface` 인터페이스에 행성 구현(`createPlanetSurface`)을 더한다. 지형은 layout의 특징 목록을 더해 계산하는 순수 함수(`terrainHeight`)이고, `server/src/surface/`에 두어 client·admin과 같은 파일을 쓴다. 클라이언트는 행성 땅·건물·길을 그리고, 플레이어 이동·카메라를 "위쪽 = 표면 법선" 기준으로 바꾸며, 건물은 건물 좌표계 상자(OBB)로 충돌한다.

**Tech Stack:** TypeScript, Three.js, Node.js + Socket.IO + vitest, tsx(스크립트), MySQL

**Spec:** `docs/superpowers/specs/2026-12-21-planet-city-design.md` (5.2~5.6, 5.9, 5.10, 6절 2단계)
**선행:** 계획 A (`docs/superpowers/plans/2026-12-21-planet-city-A-surface.md`) 완료

## Global Constraints

- 계획 A의 Global Constraints를 모두 따른다 (surface는 순수 TS, `.js` import, 클래스 매개변수 프로퍼티·enum 금지, client/admin의 surface 복사본은 직접 수정 금지, 폴더 담당, **git commit/push 금지**, 끝에 커밋 메시지 제안).
- 평면 맵(기존 맵, 연습장)의 동작은 바뀌지 않는다. 평면 경로 코드는 가능하면 건드리지 않는다.
- 행성 반지름 최소 300. 시험용 맵 반지름은 400.
- 낙하 피해 없음. 착지 때 먼지 파티클과 약한 카메라 흔들림만.
- 행성 땅 메시는 삼각형 30만 개 이하. 목표 프레임은 평범한 노트북 브라우저에서 평면 맵과 비슷한 수준.
- `Surface`의 메서드는 `this`에 의존하지 않는다 (서버가 `surface.distance`를 함수로 넘긴다). 클로저로 구현한다.
- 좌표 규약: 행성 중심은 원점. 위도·경도(도)는 `dir = (cos lat · sin lon, sin lat, cos lat · cos lon)`. 북극은 +y, (lat 0, lon 0)은 +z.
- 맵 JSON 위치: `server/maps/planets/<name>.json`. DB(220.85.41.214)에 넣는 것은 가져오기 스크립트로만 한다.

## Review Focus

1. **극점 통과**: 북극·남극을 지나 걸어도 카메라가 빙글 돌거나 이동 방향이 뒤집히지 않는다 → Task B-C2 확인 항목, Task B-S2 `tangentBasis` 극점 테스트.
2. **반대편 거리**: 행성 정반대 두 점의 거리·방향 계산에서 NaN이 나오지 않는다 (`tangentToward`가 null 또는 유효 벡터) → Task B-S2 테스트.
3. **잘못된 layout**: DB의 layout이 비었거나 형식이 틀린 행성 맵에 들어가도 게임이 멈추지 않는다 (평면으로 떨어지고 경고) → Task B-S1, B-S2 `createSurface` 테스트.
4. **건물 모서리·계단 끼임**: 계단 옆면, 건물 모서리, 옥상 가장자리에서 끼이거나 떨리지 않는다 → Task B-C3 테스트와 확인 항목.
5. **빠른 낙하**: 높은 옥상에서 떨어질 때 한 프레임에 땅을 뚫고 지나가지 않는다 → Task B-C2 확인 항목 (착지 판정은 반경 비교라 뚫림이 없어야 한다).

---

## 파일 구조

| 파일 | 역할 | 담당 |
|---|---|---|
| `server/src/surface/latlon.ts` (생성) | 위도·경도 ↔ 방향 벡터, 각도 거리 | server-dev |
| `server/src/surface/layout.ts` (생성) | `PlanetLayout` 타입, `parseLayout` | server-dev |
| `server/src/surface/terrain.ts` (생성) | `terrainHeight` | server-dev |
| `server/src/surface/planet.ts` (생성) | `createPlanetSurface` | server-dev |
| `server/src/surface/types.ts`, `flat.ts`, `index.ts` | `spawnPoints` 추가, `createSurface` 분기 | server-dev |
| `server/src/maps/validateLayout.ts` (생성) | 맵 규칙 검증 (서버 전용) | server-dev |
| `server/scripts/planet-map.ts` (생성) | validate / import CLI | server-dev |
| `server/maps/planets/test-planet.json` (생성) | 시험용 행성 맵 | server-dev |
| `scripts/sync-surface.sh`, `server/test/surfaceSync.test.ts` | admin 복사본 추가 | server-dev |
| `server/src/index.ts`, `server/src/game/round.ts` | 행성 스폰·리스폰·보스 | server-dev |
| `client/src/game/planetWorld.ts` (생성) | 행성 땅·물·하늘·조명 | client-dev |
| `client/src/game/buildings.ts` (생성) | 건물·계단·길·소품 메시와 OBB 목록 | client-dev |
| `client/src/game/collision.ts` (생성) | OBB 충돌 (순수 함수) | client-dev |
| `client/src/game/world.ts`, `player.ts`, `monster.ts`, `main.ts` | 행성 분기 | client-dev |
| `admin/src/surface/*` (복사본) | 스크립트 | — |
| `admin/src/planetPreview.ts` (생성), `admin/src/mapForm.ts` | 행성 미리보기 | admin-dev |

## 순서와 병렬

- server-dev: B-S1 → B-S2 → B-S3 → B-S4. **B-S2가 끝나면** client-dev와 admin-dev에게 알린다.
- client-dev: B-C3(충돌, surface 불필요)는 바로 시작. B-S2 알림 뒤 B-C1 → B-C2 → B-C4.
- admin-dev: B-S2 알림 뒤 B-A1.
- B-S4(시험용 맵 DB 반영)가 끝나야 client·admin이 실제 행성 맵으로 브라우저 확인을 할 수 있다. 그 전에는 `server/maps/planets/test-planet.json`을 직접 읽어 확인해도 된다.
- 모두 끝나면 B-Q1.

---

### Task B-S1: 위도·경도와 layout 형식  — server-dev

**Files:**
- Create: `server/src/surface/latlon.ts`, `server/src/surface/layout.ts`
- Test: `server/test/layout.test.ts`

**Interfaces:**
- Produces:

```ts
// latlon.ts
export function latLonToDir(lat: number, lon: number): Vec3;      // 단위벡터, 규약은 Global Constraints
export function dirToLatLon(d: Vec3): { lat: number; lon: number };
export function angleBetween(a: Vec3, b: Vec3): number;           // 라디안, 길이가 1이 아니어도 됨. acos 입력은 [-1,1]로 자른다

// layout.ts
export type LatLon = [number, number];
export type TerrainFeature =
  | { type: 'hill'; lat: number; lon: number; radius: number; height: number }
  | { type: 'valley'; lat: number; lon: number; radius: number; depth: number }
  | { type: 'plateau'; lat: number; lon: number; radius: number; height: number; edge: number }
  | { type: 'noise'; amplitude: number; scale: number; seed: number };
export interface Zone { kind: 'grass' | 'sand' | 'rock' | 'snow' | 'plaza'; lat: number; lon: number; radius: number }
export interface Road { id: string; width: number; points: LatLon[] }
export interface Chunk { id: string; size: [number, number, number]; offset: [number, number, number] } // 건물 로컬, offset은 덩어리 바닥 중심
export interface Climb { type: 'stairs' | 'ramp' | 'steps'; from: [number, number, number]; to: [number, number, number]; width: number }
export interface Building { id: string; lat: number; lon: number; heading: number; style: string; chunks: Chunk[]; climb: Climb[]; roof: boolean }
export interface Prop { type: 'tree' | 'rock' | 'lamp' | 'bench'; lat: number; lon: number; scale?: number }
export interface PlanetLayout {
  version: 1; seaLevel: number; terrain: TerrainFeature[]; zones: Zone[]; roads: Road[];
  buildings: Building[]; props: Prop[];
  spawns: { players: LatLon[]; boss: LatLon[]; residents: LatLon[] };
  residents: { count: number; fightBackRatio: number };
}
export function parseLayout(raw: unknown): { ok: true; layout: PlanetLayout } | { ok: false; errors: string[] };
```

- `parseLayout`은 **형식**만 본다 (필드 존재, 타입, 숫자 범위: radius > 0, edge ≥ 0, width > 0, chunk size 각 > 0, -90 ≤ lat ≤ 90, -180 ≤ lon ≤ 180, 0 ≤ fightBackRatio ≤ 1, count 0~50, spawns.players 1개 이상). 문자열 JSON이면 먼저 `JSON.parse`. 빠진 배열(`zones`, `props`, `climb`)은 빈 배열로 채운다. 맵 규칙(겹침, 연결)은 B-S4.

- [ ] **Step 1: 실패하는 테스트**

```ts
test('latLon round trip', () => {
  expect(latLonToDir(0, 0)).toEqual({ x: 0, y: 0, z: 1 });
  expect(latLonToDir(90, 0).y).toBeCloseTo(1, 10);
  const d = latLonToDir(33, -120); const ll = dirToLatLon(d);
  expect(ll.lat).toBeCloseTo(33, 9); expect(ll.lon).toBeCloseTo(-120, 9);
});
test('angleBetween', () => {
  expect(angleBetween({x:0,y:0,z:1},{x:0,y:0,z:-1})).toBeCloseTo(Math.PI, 10);
  expect(angleBetween({x:0,y:0,z:5},{x:0,y:0,z:5})).toBe(0);
});
test('parseLayout accepts minimal layout and fills defaults', () => {
  const r = parseLayout({ version: 1, seaLevel: -2, terrain: [], roads: [], buildings: [],
    spawns: { players: [[0,0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } });
  expect(r.ok).toBe(true); if (r.ok) { expect(r.layout.zones).toEqual([]); expect(r.layout.props).toEqual([]); }
});
test('parseLayout rejects bad input with messages', () => {
  expect(parseLayout(null).ok).toBe(false);
  const r = parseLayout({ version: 2 }); expect(r.ok).toBe(false);
  if (!r.ok) expect(r.errors.join()).toContain('version');
  const r2 = parseLayout({ version: 1, seaLevel: 0, terrain: [{ type: 'hill', lat: 95, lon: 0, radius: 10, height: 3 }], roads: [], buildings: [], spawns: { players: [[0,0]], boss: [], residents: [] }, residents: { count: 0, fightBackRatio: 0 } });
  expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.errors.join()).toContain('lat');
});
test('parseLayout accepts JSON string', () => { /* 위 최소 layout을 JSON.stringify해서 ok:true */ });
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/layout.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** — 위 시그니처대로. 오류 메시지에는 경로를 넣는다 (예: `terrain[0].lat out of range`).
- [ ] **Step 4: 통과 확인** — 같은 명령 / Expected: PASS
- [ ] **Step 5: 동기화** — `bash scripts/sync-surface.sh && cd server && npm test` / Expected: 전부 PASS

---

### Task B-S2: 지형 높이와 행성 Surface  — server-dev

**Files:**
- Create: `server/src/surface/terrain.ts`, `server/src/surface/planet.ts`
- Modify: `server/src/surface/types.ts` (`spawnPoints` 추가), `flat.ts` (`spawnPoints` → `[]`), `index.ts` (`createSurface` 분기)
- Modify: `scripts/sync-surface.sh` (admin/src/surface에도 복사), `server/test/surfaceSync.test.ts` (admin 복사본도 검사)
- Test: `server/test/terrain.test.ts`, `server/test/planetSurface.test.ts`

**Interfaces:**
- Consumes: B-S1
- Produces:

```ts
// terrain.ts
export function terrainHeight(layout: PlanetLayout, planetRadius: number, dir: Vec3): number; // 해수면 기준이 아니라 planetRadius 기준 높이(+면 위)

// types.ts — Surface에 추가
spawnPoints(kind: 'players' | 'boss' | 'residents'): Vec3[];   // flat: [], planet: layout.spawns를 땅 위(lift 1)로

// planet.ts
export function createPlanetSurface(planetRadius: number, layout: PlanetLayout): Surface;

// index.ts
// createSurface: shape==='planet' && planetRadius >= 300 && parseLayout(layout).ok → createPlanetSurface
//                아니면 flat + console.warn 1회 (이유 포함)
```

**지형 공식** (서버·클라이언트·어드민이 같은 결과를 내야 하므로 여기서 고정한다):
- 각도 거리 `a = angleBetween(dir, center)`, 호 길이 `s = a × planetRadius` (월드 유닛).
- `bump(s, r) = s < r ? 0.5 × (1 + cos(π s / r)) : 0`
- hill: `+height × bump(s, radius)` / valley: `−depth × bump(s, radius)`
- plateau: `s ≤ radius − edge`면 `height`, `s ≥ radius`면 0, 그 사이는 `height × 0.5 × (1 + cos(π (s − (radius − edge)) / edge))`. edge가 0이면 계단처럼 끊긴다.
- noise: `p = dir × planetRadius × scale`일 때 `amplitude × 0.5 × (sin(p.x + seed) × cos(p.z + 1.3 seed) + sin(1.7 p.y + 0.7 seed))`
- 위 특징들을 목록 순서대로 더해 `base(dir)`를 얻는다.
- **건물 아래 평탄화**: 건물마다 `fr = 바닥 덩어리들이 차지하는 (x,z) 사각형 대각선 길이의 절반 + 2`, 중심 높이 `hc = base(건물 중심 방향)`. `w = s ≤ fr ? 1 : s ≥ fr + 4 ? 0 : 0.5 × (1 + cos(π (s − fr) / 4))`. 결과는 `h = h + (hc − h) × w` (건물 순서대로 적용).

**행성 Surface 규칙:**
- `up(p) = normalize(p)` (p가 원점이면 `{0,1,0}`)
- `groundHeight(p) = planetRadius + terrainHeight(dir)` — **중심에서 땅까지 반경**
- `snapToGround(p, lift)` = `dir × (groundHeight + lift)`
- `tangentBasis(p)`: `forward = normalize(project(p, {0,1,0}))` (북쪽), `|up.y| > 0.999`이면 북쪽 대신 `{0,0,-1}`을 투영. `right = cross(forward, up)`. 평면 규약(forward (0,0,-1), right (1,0,0), up (0,1,0))과 손잡이 방향이 같아야 한다: `cross(forward, up) = right`.
- `project(p, v) = v − up × dot(v, up)`
- `tangentToward(from, to)`: `t = project(from, normalize(to) − up × dot(normalize(to), up))`를 정규화. 길이가 1e-6 미만이면 null (같은 점 또는 정반대 점).
- `moveAlong(p, dir, dist)`: `t = normalize(project(p, dir))`, 길이 0이면 `{pos: p, dir}` 그대로. 회전축 `k = normalize(cross(up, t))`, 각도 `θ = dist / |p|`. Rodrigues 회전으로 p와 t를 함께 돌린다. |p|는 유지된다 (땅에 붙이는 것은 호출자 책임).
- `distance(a, b) = angleBetween(a, b) × planetRadius`
- `randomPoint(rand)`: `z = 2 rand() − 1`, `φ = 2π rand()`, 구 위 균등 점을 `snapToGround(_, 1)`.
- `farPointFrom(p)`: `snapToGround(−p, 1)`.
- `keepInside(p)`: 그대로 반환.

- [ ] **Step 1: 실패하는 테스트**

```ts
// terrain.test.ts — R = 400
const L = (terrain: any[], buildings: any[] = []) => ({ ...minimalLayout, terrain, buildings });
test('hill peak, edge, outside', () => {
  const l = L([{ type: 'hill', lat: 0, lon: 0, radius: 40, height: 10 }]);
  expect(terrainHeight(l, 400, latLonToDir(0, 0))).toBeCloseTo(10, 9);
  const half = (20 / 400) * 180 / Math.PI;           // 호 길이 20 = 반경의 절반
  expect(terrainHeight(l, 400, latLonToDir(half, 0))).toBeCloseTo(5, 6);
  expect(terrainHeight(l, 400, latLonToDir(30, 0))).toBe(0);
});
test('valley and plateau', () => {
  expect(terrainHeight(L([{ type: 'valley', lat: 0, lon: 0, radius: 40, depth: 6 }]), 400, latLonToDir(0,0))).toBeCloseTo(-6, 9);
  const p = L([{ type: 'plateau', lat: 0, lon: 0, radius: 50, height: 4, edge: 10 }]);
  const deg = (s: number) => (s / 400) * 180 / Math.PI;
  expect(terrainHeight(p, 400, latLonToDir(deg(39), 0))).toBeCloseTo(4, 9);
  expect(terrainHeight(p, 400, latLonToDir(deg(45), 0))).toBeCloseTo(2, 6);
  expect(terrainHeight(p, 400, latLonToDir(deg(51), 0))).toBe(0);
});
test('noise is deterministic', () => { /* 같은 입력 두 번 → 같은 값, |값| ≤ amplitude */ });
test('ground flattened under building', () => {
  const hill = { type: 'hill', lat: 0, lon: 0, radius: 60, height: 20 };
  const b = { id: 'b', lat: 0, lon: 0, heading: 0, style: 'tower', roof: false, climb: [], chunks: [{ id: 'c', size: [10, 6, 10], offset: [0, 0, 0] }] };
  const l = L([hill], [b]); const deg = (s: number) => (s / 400) * 180 / Math.PI;
  const center = terrainHeight(l, 400, latLonToDir(0, 0));
  expect(terrainHeight(l, 400, latLonToDir(deg(5), 0))).toBeCloseTo(center, 6);   // 건물 안쪽은 평평
});

// planetSurface.test.ts — s = createPlanetSurface(400, 언덕 없는 최소 layout)
test('up and ground', () => {
  expect(s.up({ x: 0, y: 0, z: 10 })).toEqual({ x: 0, y: 0, z: 1 });
  expect(s.groundHeight({ x: 0, y: 0, z: 1 })).toBeCloseTo(400, 9);
  const g = s.snapToGround({ x: 0, y: 3, z: 4 }, 2); expect(Math.hypot(g.x, g.y, g.z)).toBeCloseTo(402, 9);
});
test('tangentBasis is orthonormal, right-handed like flat, stable at poles', () => {
  for (const p of [latLonToDir(0, 0), latLonToDir(45, 120), latLonToDir(89.99, 0), latLonToDir(-90, 0)]) {
    const { forward: f, right: r, up: u } = s.tangentBasis(vec.scale(p, 400));
    expect(vec.dot(f, u)).toBeCloseTo(0, 9); expect(vec.dot(r, u)).toBeCloseTo(0, 9); expect(vec.length(f)).toBeCloseTo(1, 9);
    expect(vec.cross(f, u)).toEqual(expect.objectContaining({ x: expect.closeTo(r.x, 9) }));
    expect(Number.isNaN(f.x + r.x)).toBe(false);
  }
});
test('moveAlong goes around the planet', () => {
  const start = { x: 0, y: 0, z: 400 };
  const quarter = s.moveAlong(start, { x: 0, y: 1, z: 0 }, Math.PI * 400 / 2);
  expect(quarter.pos.y).toBeCloseTo(400, 6); expect(quarter.dir.z).toBeCloseTo(-1, 6);
  const full = s.moveAlong(start, { x: 0, y: 1, z: 0 }, Math.PI * 2 * 400);
  expect(full.pos.z).toBeCloseTo(400, 6);
  expect(s.moveAlong(start, { x: 0, y: 0, z: 1 }, 10).pos).toEqual(start);   // 위쪽 방향만 → 제자리
});
test('distance and tangentToward edge cases', () => {
  expect(s.distance({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: -400 })).toBeCloseTo(Math.PI * 400, 6);
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: 400 })).toBeNull();
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: -400 })).toBeNull();
  expect(s.tangentToward({ x: 0, y: 0, z: 400 }, { x: 400, y: 0, z: 0 })).toEqual({ x: 1, y: 0, z: expect.closeTo(0, 9) });
});
test('randomPoint, farPointFrom, keepInside, spawnPoints', () => { /* randomPoint 반경 = 401(언덕 없음), farPointFrom은 반대편, keepInside는 같은 값, spawnPoints('players') 길이 = layout과 같음 */ });
test('createSurface picks planet only when valid', () => {
  expect(createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: 400, layout: minimalLayout }).kind).toBe('planet');
  expect(createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: 400, layout: null }).kind).toBe('flat');
  expect(createSurface({ floorSize: 400, playZone: 80, seed: 1, shape: 'planet', planetRadius: 200, layout: minimalLayout }).kind).toBe('flat');
});
```

- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/terrain.test.ts test/planetSurface.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** — 위 공식과 규칙대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 / Expected: PASS
- [ ] **Step 5: 동기화와 전체 확인** — Run: `bash scripts/sync-surface.sh && cd server && npm test && npm run build && cd ../client && npx tsc --noEmit && cd ../admin && npx tsc --noEmit -p . 2>&1 | grep -v preview3d` / Expected: 테스트 전부 PASS, 빌드 오류 없음 (admin은 기존 preview3d.ts 오류 외 새 오류 없음)
- [ ] **Step 6: 알림** — client-dev와 admin-dev에게 "행성 surface 준비됨"과 `spawnPoints`, 좌표 규약, `groundHeight`가 행성에서는 반경이라는 점을 알린다.

---

### Task B-S3: 맵 검증기, 가져오기 스크립트, 시험용 행성  — server-dev

**Files:**
- Create: `server/src/maps/validateLayout.ts`, `server/scripts/planet-map.ts`, `server/maps/planets/test-planet.json`
- Modify: `server/package.json` (`"planet-map": "tsx --env-file=.env scripts/planet-map.ts"`)
- Test: `server/test/validateLayout.test.ts`

**Interfaces:**
- Consumes: B-S1, B-S2
- Produces:
  - `validateLayout(layout: PlanetLayout, planetRadius: number): string[]` — 규칙 위반 메시지 목록 (빈 배열이면 통과).
  - CLI: `npm run planet-map -- validate <file>` (DB 안 씀, 위반 출력, 위반 있으면 exit 1), `npm run planet-map -- import <file>` (validate 통과 시 `maps`에 이름 기준 upsert: `shape='planet'`, `planet_radius`, `layout`, 그리고 파일의 `meta`(name, theme, bgColor, fogDensity, bgmFile, monsterId, obstacleColors)).
  - 맵 JSON 파일 형식: `{ "meta": { "name", "planetRadius", "theme", "bgColor", "fogDensity", "obstacleColors", "bgmFile"?, "monsterId"? }, "layout": PlanetLayout }`

**검증 규칙** (설계서 5.9):
1. `parseLayout` 통과
2. 건물 겹침: 두 건물 중심 표면 거리 < 두 건물 바닥 사각형 대각선 길이 절반의 합이면 위반
3. 길이 건물을 통과: 길 선분을 2유닛 간격으로 샘플링한 점이 건물 바닥 사각형(heading 반영)에서 `width/2` 이내면 위반
4. 길 연결: 한 길의 점이 다른 길의 선분에서 `max(width)` 이내면 연결. 모든 길이 하나로 이어져야 한다 (길이 있을 때)
5. 스폰 지점: `terrainHeight < seaLevel`(물 위)이거나 건물 바닥 사각형 안이면 위반
6. `roof: true`인 건물은 `climb`이 1개 이상, 그리고 가장 높은 climb의 `to[1]`이 건물 높이(덩어리 `offset[1] + size[1]` 최댓값) − 0.5 이상

- [ ] **Step 1: 실패하는 테스트** — 규칙마다 위반 layout 하나와 통과 layout 하나. 예: 겹치는 두 건물 → 메시지에 두 건물 id 포함, 끊어진 길 두 개 → `roads not connected`, 물 위 스폰 → `spawns.players[0] under sea`, 계단 없는 옥상 → 건물 id와 `no climb to roof`. 그리고 `server/maps/planets/test-planet.json`의 layout은 위반 0개.
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/validateLayout.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현과 시험용 맵 작성** — 시험용 맵(반지름 400): 적도 (0,0) 근처 평지(plateau) 위 도시, 건물 6~8개(높이 다양, 하나는 4층 이상 탑, 옥상 있는 건물은 모두 계단), 도시를 도는 순환 길과 바깥으로 뻗는 길 하나, 언덕 3개 이상, 골짜기 1개, 해수면 아래 물가 1곳, noise 1개, 나무 20개 이상, 플레이어 스폰 4곳, 보스 스폰 2곳(도시에서 먼 곳), 주민 스폰 4곳, `residents: { count: 15, fightBackRatio: 0.4 }`. 극점 근처(lat > 80)에도 언덕 하나를 둔다 (극점 통과 확인용).
- [ ] **Step 4: 통과 확인** — Run: `cd server && npx vitest run test/validateLayout.test.ts && npm run planet-map -- validate maps/planets/test-planet.json` / Expected: PASS, "위반 0개"
- [ ] **Step 5: DB 반영** — Run: `cd server && npm run planet-map -- import maps/planets/test-planet.json` / Expected: "inserted" 또는 "updated"와 맵 id 출력. `curl -s localhost:<PORT>/api/maps`(dev 서버 켠 경우)에 shape planet 맵이 보인다. 켠 서버는 끈다.
- [ ] **Step 6: 알림** — client-dev, admin-dev에게 시험용 행성 맵 id를 알린다.

---

### Task B-S4: 행성에서 스폰·리스폰·보스  — server-dev

**Files:**
- Modify: `server/src/game/round.ts` (`pickRespawnPos`), `server/src/index.ts` (JOIN_MAP 초기 위치, spawnBoss, 보스 이동)
- Test: `server/test/round.test.ts`

**Interfaces:**
- Consumes: B-S2 `spawnPoints`
- Produces: `pickRespawnPos(surface, boss, rand)` 시그니처는 그대로. 동작: `surface.spawnPoints('players')`가 비어 있지 않으면 그중 보스와 `RESPAWN_MIN_BOSS_DIST` 이상 떨어진 점들 중 무작위, 없으면 보스에서 가장 먼 점. 비어 있으면 계획 A 동작 그대로.

- [ ] **Step 1: 실패하는 테스트** — 행성 surface(스폰 3곳)로: 보스가 없으면 3곳 중 하나, 보스가 한 곳 바로 위면 그곳은 고르지 않음, 모두 가까우면 가장 먼 곳. 평면 테스트는 그대로 통과해야 한다.
- [ ] **Step 2: 실패 확인** — Run: `cd server && npx vitest run test/round.test.ts` / Expected: 새 테스트 FAIL
- [ ] **Step 3: 구현**
  - `pickRespawnPos` 위 동작.
  - JOIN_MAP: 행성 맵에 들어오면 서버의 플레이어 위치를 `pickRespawnPos(surface, boss)`로 정하고 `MAP_CONFIG` 다음에 오는 기존 흐름에서 클라이언트가 그 위치를 쓰도록 `PLAYER_RESPAWN`(hp 유지)으로 보낸다. 평면은 지금 그대로.
  - spawnBoss: `spawnPoints('boss')`가 있으면 그중 무작위, 없으면 계획 A 방식. 위치는 `surface.snapToGround(_, 0)`.
  - 보스 이동: `moveAlong` 뒤 `surface.snapToGround(pos, 0)` (평면에서는 클라이언트가 보스 y를 무시하므로 영향 없음).
- [ ] **Step 4: 통과 확인** — Run: `cd server && npm test && npm run build` / Expected: 전부 PASS, 빌드 오류 없음
- [ ] **Step 5: 보고** — 커밋 메시지 제안: `feat(surface): 행성 지면 규칙과 레이아웃 지형 계산 추가`, `feat(maps): 행성 맵 검증·가져오기 스크립트와 시험용 행성 추가`, `feat(server): 행성 맵 스폰·리스폰·보스 이동 지원`

---

### Task B-C3: OBB 충돌 모듈  — client-dev (바로 시작 가능)

**Files:**
- Create: `client/src/game/collision.ts`
- Test: 클라이언트에 테스트 러너가 없으므로 `client/src/game/collision.check.ts`(개발용, `npx tsx client/src/game/collision.check.ts`로 실행하는 assert 스크립트, 빌드에 포함되지 않게 어디서도 import하지 않는다)

**Interfaces:**
- Produces:

```ts
export interface OBB { center: THREE.Vector3; halfSize: THREE.Vector3; quat: THREE.Quaternion; walkableTop: boolean } // walkableTop: 윗면에 설 수 있음
export interface BodyShape { radius: number; height: number }      // 플레이어: radius 0.45, height 2.5
export interface CollideResult { pos: THREE.Vector3; groundedOn: OBB | null; topHeight: number | null } // topHeight: 서 있는 윗면의 up 방향 높이(월드 반경 또는 y)
export function resolveOBB(feet: THREE.Vector3, up: THREE.Vector3, body: BodyShape, boxes: OBB[], stepUp: number): CollideResult;
```

- 방식: 발 위치를 각 상자의 로컬 좌표로 바꿔, 몸(수직 캡슐을 로컬 y축 정렬 상자로 근사)과 겹치면 가장 얕은 축으로 밀어낸다. 상자 윗면이 발보다 `stepUp`(0.6) 이하로 높고 `walkableTop`이면 밀어내지 않고 그 위로 올린다 (계단). 윗면 착지는 발이 윗면 위 0.05 이내이고 아래로 움직이는 중일 때.
- 충돌 대상 상자 수가 많으므로 `boxes`는 호출자가 근처(예: 20유닛 이내)만 걸러서 넘긴다.

- [ ] **Step 1: 확인 스크립트 작성** — 경우: 상자 옆면에서 밀려남(정면, 모서리 45도), 0.5 높이 계단 위로 올라감, 1.0 높이 벽은 못 올라감, 기울어진 상자(quat로 30도 기울임)에서도 로컬 기준으로 밀려남, 윗면 착지 시 `groundedOn`이 그 상자, 상자 밖에서는 pos 그대로.
- [ ] **Step 2: 실패 확인** — Run: `npx tsx client/src/game/collision.check.ts` / Expected: 함수 없음으로 실패
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령 / Expected: 모든 assert 통과 출력. `cd client && npm run build` 오류 없음.

---

### Task B-C1: 행성 땅·물·하늘과 건물·길 그리기  — client-dev

**Files:**
- Create: `client/src/game/planetWorld.ts`, `client/src/game/buildings.ts`
- Modify: `client/src/game/world.ts` (`initWorld`에서 `getSurface().kind === 'planet'`이면 `initPlanetWorld`, 아니면 기존 경로), `client/src/engine/camera.ts`(필요 시 far)

**Interfaces:**
- Consumes: B-S2 (client/src/surface의 `terrainHeight`, `latLonToDir`, `PlanetLayout`), B-C3 `OBB`
- Produces:

```ts
// planetWorld.ts
export function initPlanetWorld(config: MapConfig, surface: Surface, layout: PlanetLayout): void;
export function updatePlanetWorld(time: number, playerPos: THREE.Vector3): void;   // 구름 회전, 그림자 카메라가 플레이어 따라가기
// buildings.ts
export function buildPlanetCity(layout: PlanetLayout, surface: Surface): { group: THREE.Group; obbs: OBB[] };
export function nearbyOBBs(pos: THREE.Vector3, range: number): OBB[];               // 마지막 buildPlanetCity 결과에서 걸러 줌
```

- [ ] **Step 1: 구현**
  - 땅: `IcosahedronGeometry(planetRadius, 64)`의 정점을 방향 × `surface.groundHeight`로 민다. 정점 색은 `zones`(가까운 zone의 색, plaza는 밝은 회색, sand 노랑, rock 회갈색, snow 흰색, 기본 grass)와 높이로. 테마(`pastel`/`candy`/`neon`)는 기본 색 팔레트에 반영.
  - 물: 반경 `planetRadius + seaLevel`의 반투명 구.
  - 하늘: `bgColor` 배경, 안개 `fogDensity`, 구름은 반경 `planetRadius + 80~120`에서 행성 축을 중심으로 천천히 돈다. 해는 고정 방향 DirectionalLight이고, 그림자 카메라는 플레이어 위치를 따라가며 플레이어 위쪽 방향에서 비춘다 (범위 ±60).
  - 건물: 건물마다 Group을 `snapToGround(중심, 0)`에 두고, 로컬 y를 `up`에, 로컬 −z를 `tangentBasis().forward`를 `up` 축으로 `heading`도 돌린 방향에 맞춘다. 덩어리마다 Box 메시 (`style`별 파스텔 색, 지붕색). 계단은 `from`→`to`를 0.4 높이 단으로 나눈 상자들. 덩어리와 계단 단마다 `OBB`를 만든다 (덩어리 윗면 `walkableTop: true`, 계단 단 `true`).
  - 길: 점 사이를 1유닛 간격으로 샘플링해 땅 위 0.05에 띠 메시. 소품: 나무(줄기+구), 바위, 가로등, 벤치를 단순 도형으로.
  - 기존 평면 장애물(테마 장애물 흩뿌리기)은 행성에서는 만들지 않는다.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 시험용 행성 맵(B-S3 알림 후)에 들어가 행성 전체, 건물, 길, 물이 보이는지 스크린샷. 땅 삼각형 수를 콘솔에 한 번 찍어 30만 이하인지 확인.

---

### Task B-C2: 행성 위 이동·중력·카메라  — client-dev

**Files:**
- Modify: `client/src/game/player.ts`

**Interfaces:**
- Consumes: B-S2, B-C1 `nearbyOBBs`, B-C3 `resolveOBB`
- Produces: `getCameraFrame()`, `getSkillAim()` 반환 형식 유지.

- [ ] **Step 1: 구현** — 행성(`surface.kind === 'planet'`)일 때만 새 경로, 평면은 지금 코드 그대로.
  - **기준 프레임 운반**: 플레이어가 지니는 `refForward`(접평면 단위벡터)를 둔다. 매 프레임 새 위치의 `up`에 대해 `refForward = normalize(project(up, refForward))`로 다시 투영한다 (투영 길이가 0에 가까우면 `tangentBasis().forward`로 초기화). `refRight = cross(refForward, up)`. 카메라 θ와 이동 방향 계산은 계획 A의 식에서 `f, r` 대신 `refForward, refRight`를 쓴다. 이렇게 하면 극점을 지나도 θ가 튀지 않는다. 처음 입장할 때 `refForward = tangentBasis(pos).forward`.
  - **수평 이동**: `surface.moveAlong(pos, moveDir, speed × dt)`로 옮기고, `refForward`도 같은 회전으로 돌린다 (`moveAlong`이 돌려준 dir과 이동 방향의 각도 차를 유지하는 방식 또는 같은 Rodrigues 회전 적용).
  - **수직 이동**: 높이 `h = |pos| − surface.groundHeight(pos)`. 수직 속도는 `up` 방향 스칼라, 중력 −25, 점프 12 (지금 값). `h ≤ 0`이고 내려가는 중이면 착지 (`pos = snapToGround(pos, 0)`). 건물 윗면은 `resolveOBB` 결과의 `topHeight`를 땅 대신 쓴다. 반경 비교라 빠른 낙하에도 뚫리지 않는다.
  - **충돌**: `resolveOBB(feet, up, {radius: 0.45, height: 2.5}, nearbyOBBs(pos, 20), 0.6)`.
  - **몸 자세**: 쿼터니언 = (월드 y → `up` 정렬) × (`up` 축으로 heading 회전). 네트워크에는 그대로 쿼터니언 전체를 보낸다.
  - **카메라**: 오프셋은 `−정면 × D sinφ + up × D cosφ`, `camera.up = up`, lookAt은 `pos + up × 1.5`.
  - **착지 연출**: 낙하 속도 8 이상으로 착지하면 먼지 파티클(접평면에 퍼짐)과 0.15초 카메라 흔들림. 피해는 없다.
  - 맵 경계 클램프 없음.
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 시험용 행성에서: 한 방향으로 계속 걸어 한 바퀴 돌아옴, 극점 언덕을 넘어도 카메라·이동 방향이 튀지 않음, 언덕 오르내리기, 계단으로 탑 옥상, 옥상에서 뛰어내려 착지 연출, 건물 모서리·계단 옆에서 끼이지 않음. 평면 맵에서 이동이 계획 A와 같음.

---

### Task B-C4: 행성에서 몬스터·원격 플레이어·스폰·투사체 마무리  — client-dev

**Files:**
- Modify: `client/src/game/monster.ts`, `client/src/main.ts`, `client/src/network/socket.ts`(원격 플레이어 초기 위치), 필요 시 `client/src/game/bullets.ts`, `client/src/skills/runtime.ts`

- [ ] **Step 1: 구현**
  - 보스: `snapToGround(serverPos, baseYOffset)`, 자세는 `up` 정렬 + 진행 방향 회전.
  - 시작 위치: 행성에서는 `surface.spawnPoints('players')` 중 무작위 (서버의 `PLAYER_RESPAWN`이 오면 그 위치로 덮는다).
  - 총알·스킬: 계획 A에서 이미 `up` 기준이므로 행성에서 실제로 쏴 보고 땅을 뚫거나 엉뚱한 방향으로 가는 곳만 고친다. 장판이 땅 경사에 묻히면 lift를 0.1로.
  - 원격 플레이어 이름표·말풍선은 부모 로컬이라 그대로 둔다. 행성 반대편에서 땅 너머로 이름표가 보이면 거리 기반으로 숨긴다 (표면 거리 > 150).
- [ ] **Step 2: 확인** — Run: `cd client && npm run build` / Expected: 오류 없음. 두 창으로 행성에서 서로 보이기, 보스가 땅에 붙어 쫓아오기, 총알 곡선, 스킬 4종.
- [ ] **Step 3: 보고** — 커밋 메시지 제안: `feat(client): 행성 땅·건물 그리기와 행성 이동·카메라 추가`

---

### Task B-A1: 어드민 행성 미리보기  — admin-dev

**Files:**
- Create: `admin/src/planetPreview.ts`
- Modify: `admin/src/mapForm.ts` (행성 맵이면 기존 평면 미리보기 대신 행성 미리보기)

**Interfaces:**
- Consumes: `admin/src/surface`(B-S2에서 스크립트가 복사): `parseLayout`, `createPlanetSurface`, `latLonToDir`
- Produces: `renderPlanetPreview(container: HTMLElement, planetRadius: number, layout: unknown): { dispose(): void }`

- [ ] **Step 1: 구현** — `parseLayout` 실패면 오류 목록을 글로 보여 준다. 성공이면 `IcosahedronGeometry(R, 32)`를 `groundHeight`로 민 행성(높이별 색), 물 구, 건물(덩어리 상자, 위쪽 정렬), 길(선), 스폰 지점(플레이어 파랑, 보스 빨강, 주민 회색 작은 구)을 그리고, 마우스 드래그로 돌리고 휠로 확대한다. 폼 요약 줄에 "건물 N개 · 길 N개 · 주민 N명"을 보여 준다.
- [ ] **Step 2: 확인** — Run: `cd admin && npm run build` / Expected: 오류 없음. 시험용 행성 맵(B-S3 알림 후)을 열어 미리보기가 보이고 돌아가는지, 평면 맵은 기존 미리보기 그대로인지. 저장 확인은 값을 바꾸지 않고 한다.
- [ ] **Step 3: 보고** — 커밋 메시지 제안: `feat(admin): 행성 맵 3D 미리보기 추가`

---

### Task B-Q1: 행성 검증  — qa-tester

**Consumes:** B-S1~S4, B-C1~C4, B-A1 완료

- [ ] **Step 1: 자동 확인** — Run: `cd server && npm test && npm run build && npm run planet-map -- validate maps/planets/test-planet.json; cd ../client && npm run build; cd ../admin && npm run build` / Expected: 모두 성공, 위반 0개
- [ ] **Step 2: 브라우저 확인 (두 창, 시험용 행성 맵)**
  1. 한 방향으로 계속 걸어 한 바퀴 돌아옴. 극점을 지나도 카메라가 튀지 않음
  2. 언덕·골짜기 오르내리기, 물가
  3. 계단으로 탑 옥상, 옥상에서 경치(지평선이 둥글게), 뛰어내려 착지 연출, 피해 없음
  4. 건물 모서리·계단 옆·옥상 가장자리에서 끼임·떨림 없음
  5. 두 창에서 서로 같은 위치에 보임, 이름표가 땅 너머로 보이지 않음
  6. 보스 라운드: 보스가 땅에 붙어 쫓아옴, 접촉 킬, 부활 위치가 스폰 지점 중 보스와 먼 곳
  7. 총알·스킬 4종·PvP 넉백
  8. 프레임: 평면 맵과 비교해 체감 차이 기록 (가능하면 FPS 숫자)
  9. 평면 맵과 연습장 회귀: 계획 A Q1의 1~6번을 짧게 다시
  10. 어드민: 행성 맵 미리보기, 평면 맵 미리보기 그대로
- [ ] **Step 3: 보고** — 항목별 통과/실패/확인 못 함, 재현 순서, 콘솔 오류, 스크린샷 전체 절대 경로.

---

## 다음 계획

- **계획 C (주민·미니맵)**: 서버 주민 AI(길 따라 걷기, 도망·반격, 쓰러짐·재등장)와 소켓 이벤트, 클라이언트 주민 그리기, 미니맵. layout의 `roads`, `spawns.residents`, `residents`를 쓴다.
