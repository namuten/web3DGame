# 커스텀 스킬 시스템 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 친구들이 연습장 맵에서 부품을 조립해 스킬을 만들고, 공유 도서관에 저장하고, 1·2·3키로 장착해 쓰는 1차 스킬 시스템을 만든다.

**Architecture:** 스킬 규칙(부품 조합 검증, 포인트 → 수치 변환)은 순수 TS 모듈 하나로 만들고 서버를 기준으로 삼는다. 클라이언트에는 같은 파일을 복사하고, 테스트로 두 파일이 같은지 확인한다. 서버는 시전 기록(`CastRegistry`)으로 쿨타임·사거리·대상 수를 검사하고 효과 수치를 계산한다. 클라이언트는 연출과 명중 계산만 하고, 시전자 클라이언트만 `SKILL_HIT`를 보낸다. 연습장은 기존 맵 시스템에 `is_workshop` 플래그를 붙여 재사용하고, 허수아비는 서버가 관리한다.

**Tech Stack:** Node + Express 5 + Socket.IO 4 + mysql2 (server), Vite + TypeScript + Three.js (client, admin), Vitest (새로 추가, server만)

**Spec:** `docs/superpowers/specs/2026-12-02-custom-skills-design.md`

## Global Constraints

- **Claude는 `git commit`/`git push`를 실행하지 않는다.** 각 태스크의 마지막 단계는 `git add`와 커밋 메시지 제안까지만 한다. 커밋은 사용자가 직접 한다. 메시지 형식: `<type>(<scope>): <subject>`, subject는 50자 이내.
- 1차 범위: shape는 `ball`, `zone`만. motion은 `straight`, `homing`, `burst`만. effect는 `damage`, `heal`, `slow`, `knockback`. laser·wall·bounce는 만들지 않는다.
- 포인트 `power`, `speed`, `range`, `cooldown`은 각각 0 이상의 정수이고, **합계는 100 이하**.
- 모양별 가능한 움직임: `ball` → straight, homing, burst / `zone` → straight, burst.
- 이름은 trim 후 1~12자(`[...str].length` 기준), 색은 `#RRGGBB`, 크기는 `small` / `normal` / `large`.
- 데미지(및 회복 1회분) = `5 + power × 0.5` (최대 55). 쿨타임 = `max(2000, 8000 − cooldown × 60)` ms.
- slow = 이동속도 ×0.5, 2초. 장판 재판정 간격 500ms. 시전 1회당 회복 총량은 최대 60. 보스는 slow·knockback 후 3초 동안 같은 효과에 면역.
- 시전 1회당 대상 수 상한: ball straight / homing = 1, burst 또는 zone = 5.
- 소유 키당 스킬 최대 20개. 플레이어 1명당 동시에 활성인 스킬 개체는 최대 5개.
- 기본 공격 `TAKE_DAMAGE`의 데미지는 서버에서 10~40으로 clamp한다.
- 화면에 표시하는 사용자 입력(스킬 이름, 만든 사람)은 `textContent`로만 넣는다. 사용자 문자열에 `innerHTML`을 쓰지 않는다.
- 기본 스킬 4개(정확한 이름): `🔥 파이어볼`(ball·straight·damage), `💚 힐링 장판`(zone·burst·heal), `🧊 얼음 공`(ball·straight·slow), `💨 돌풍`(ball·burst·knockback).
- 대상 id 규칙: 플레이어 = socket id, 보스 = `'boss_slime'`, 허수아비 = `'dummy_0'`, `'dummy_1'`.
- DB 작업은 `220.85.41.214` MySQL에서 한다(기존 `.env`). 테이블은 기존 방식대로 `ensureTable`로 자동 생성한다.

## Review Focus

1. **쿨타임 중 연타 / 쓰러진 상태에서 1·2·3 입력** — 서버가 거절하고(`SKILL_REJECTED`), 클라이언트는 연출을 즉시 지운다. → Task 2(`CastRegistry` 테스트), Task 8(거절 시 연출 취소 확인)
2. **스킬 사용 중 시전자가 나가거나 다른 맵으로 이동** — 그 사람의 시전 기록은 정리되고, 늦게 도착한 `SKILL_HIT`는 무시된다. → Task 2(`dropCaster` 테스트), Task 6(disconnect·JOIN_MAP에서 호출)
3. **도서관에 없는(삭제된) skillId를 장착한 채 접속** — 칸이 비워지고 에러 없이 진행된다. 다른 사람이 삭제된 스킬을 쓰면 서버가 `unknown_skill`로 거절한다. → Task 7(`loadout` 정리), Task 6
4. **이름에 HTML(`<img onerror=…>`)이나 이모지가 있는 스킬** — 도서관, 처치 메시지, 어드민 목록에 글자 그대로 보인다. 이모지 1개는 1글자로 센다. → Task 1(이모지 길이 테스트), Task 9·10(textContent)
5. **어드민 비밀번호가 틀렸거나 서버에 `ADMIN_PASSWORD`가 없는 경우** — 쓰기 요청이 실패한다(fail closed). 어드민 화면은 비밀번호를 다시 묻는다. → Task 3(미들웨어 테스트)

---

## 파일 구조

**서버 (새로 만듦)**
- `server/src/skills/rules.ts` — 타입, enum, 조합표, `validateSkillDef`, `pointsUsed`, `deriveStats`, `containsBannedWord`. 순수 모듈이고 기준 원본.
- `server/src/skills/castRegistry.ts` — 쿨타임, 시전 기록, 명중 검증. 순수 모듈(시각 `now`를 인자로 받음).
- `server/src/skills/monsterStatus.ts` — 보스 slow·knockback 적용과 면역. 순수 모듈.
- `server/src/skills/dummies.ts` — 허수아비 생성과 이동. 순수 모듈.
- `server/src/skills/socketHandlers.ts` — `USE_SKILL` / `SKILL_HIT` 소켓 연결부.
- `server/src/middleware/adminAuth.ts` — `requireAdmin`.
- `server/src/models/Skill.ts`, `server/src/routes/skills.ts`, `server/src/routes/adminSkills.ts`
- `server/test/*.test.ts`, `server/vitest.config.ts`

**클라이언트 (새로 만듦)** — `client/src/skills/` 아래
- `rules.ts`(서버 파일 복사본), `ownerKey.ts`, `library.ts`, `loadout.ts`, `runtime.ts`, `hotbar.ts`, `workshopPanel.ts`
- `client/src/game/dummies.ts`

**어드민 (새로 만듦)** — `admin/src/adminAuth.ts`, `admin/src/skillApi.ts`, `admin/src/skillList.ts`

**수정** — `server/src/index.ts`, `server/src/models/Map.ts`, `server/src/routes/{maps,monsters,monsterTerms,characters}.ts`, `docker-compose.yml`, `client/src/main.ts`, `client/src/network/socket.ts`, `client/src/game/player.ts`, `client/src/ui/lobby.ts`, `client/src/types/map.ts`, `admin/src/main.ts`, `admin/index.html`, `admin/src/*Api.ts`, `admin/src/mapForm.ts`, `docs/game-design.md`, `.gitignore`

---

### Task 1: 스킬 규칙 모듈 + 테스트 환경

**Files:**
- Create: `server/src/skills/rules.ts`, `server/vitest.config.ts`, `server/test/rules.test.ts`, `server/test/rulesSync.test.ts`, `client/src/skills/rules.ts`
- Modify: `server/package.json`(devDependency `vitest`, 스크립트 `"test": "vitest run"`), `.gitignore`(`.superpowers/` 추가)

**Interfaces:**
- Produces (`rules.ts`):
  - `type Shape = 'ball' | 'zone'`, `type Motion = 'straight' | 'homing' | 'burst'`, `type Effect = 'damage' | 'heal' | 'slow' | 'knockback'`, `type Size = 'small' | 'normal' | 'large'`
  - `interface SkillStats { power: number; speed: number; range: number; cooldown: number }`
  - `interface SkillDef { name: string; shape: Shape; motion: Motion; effect: Effect; color: string; size: Size; stats: SkillStats }`
  - `const POINT_BUDGET = 100`, `const MOTIONS_BY_SHAPE: Record<Shape, Motion[]>`
  - `pointsUsed(stats: SkillStats): number`
  - `validateSkillDef(input: unknown): { ok: true; def: SkillDef } | { ok: false; errors: string[] }` — 이름은 trim해서 돌려준다.
  - `interface DerivedStats { amount: number; cooldownMs: number; projectileSpeed: number; maxDistance: number; areaRadius: number; zoneDurationMs: number; knockbackForce: number; maxTargets: number; reach: number; lifetimeMs: number }`
  - `deriveStats(def: SkillDef): DerivedStats`
  - `containsBannedWord(name: string): boolean`, `const BANNED_WORDS: string[]`

- [ ] **Step 1: vitest 설치**

Run: `cd server && npm i -D vitest` — `vitest.config.ts`는 `test.include: ['test/**/*.test.ts']`. `tsconfig.json`의 `include: ["src"]`는 그대로 둔다(테스트는 빌드에서 제외).

- [ ] **Step 2: 실패하는 테스트 작성** (`server/test/rules.test.ts`)

```ts
const base = { name: '번개 추적탄', shape: 'ball', motion: 'homing', effect: 'damage',
  color: '#ff3300', size: 'normal', stats: { power: 40, speed: 20, range: 12, cooldown: 0 } };

test('valid def passes and trims name', () => {
  const r = validateSkillDef({ ...base, name: '  번개  ' });
  expect(r.ok && r.def.name).toBe('번개');
});
test('budget over 100 rejected', () =>
  expect(validateSkillDef({ ...base, stats: { power: 60, speed: 30, range: 11, cooldown: 0 } }).ok).toBe(false));
test('exactly 100 accepted', () =>
  expect(validateSkillDef({ ...base, stats: { power: 50, speed: 30, range: 20, cooldown: 0 } }).ok).toBe(true));
test('negative / non-integer stat rejected', () => {
  expect(validateSkillDef({ ...base, stats: { ...base.stats, power: -1 } }).ok).toBe(false);
  expect(validateSkillDef({ ...base, stats: { ...base.stats, power: 1.5 } }).ok).toBe(false);
});
test('zone + homing rejected, zone + burst accepted', () => {
  expect(validateSkillDef({ ...base, shape: 'zone', motion: 'homing' }).ok).toBe(false);
  expect(validateSkillDef({ ...base, shape: 'zone', motion: 'burst' }).ok).toBe(true);
});
test('v2 shapes rejected', () => expect(validateSkillDef({ ...base, shape: 'laser' }).ok).toBe(false));
test('name length counts emoji as one char', () => {
  expect(validateSkillDef({ ...base, name: '🔥'.repeat(12) }).ok).toBe(true);
  expect(validateSkillDef({ ...base, name: 'a'.repeat(13) }).ok).toBe(false);
  expect(validateSkillDef({ ...base, name: '   ' }).ok).toBe(false);
});
test('bad color rejected', () => expect(validateSkillDef({ ...base, color: 'red' }).ok).toBe(false));
test('deriveStats amount and cooldown', () => {
  const d = deriveStats({ ...base, stats: { power: 100, speed: 0, range: 0, cooldown: 0 } } as SkillDef);
  expect(d.amount).toBe(55); expect(d.cooldownMs).toBe(8000);
  const c = deriveStats({ ...base, stats: { power: 0, speed: 0, range: 0, cooldown: 100 } } as SkillDef);
  expect(c.amount).toBe(5); expect(c.cooldownMs).toBe(2000);
});
test('maxTargets 1 for single ball, 5 for burst/zone', () => {
  expect(deriveStats(base as SkillDef).maxTargets).toBe(1);
  expect(deriveStats({ ...base, motion: 'burst' } as SkillDef).maxTargets).toBe(5);
  expect(deriveStats({ ...base, shape: 'zone', motion: 'straight' } as SkillDef).maxTargets).toBe(5);
});
test('banned word detection is case-insensitive substring', () => {
  expect(containsBannedWord(`xx${BANNED_WORDS[0]!.toUpperCase()}xx`)).toBe(true);
});
```

`server/test/rulesSync.test.ts`: `server/src/skills/rules.ts`와 `client/src/skills/rules.ts`를 `fs.readFileSync`로 읽어서 두 내용이 같은지 `expect(a).toBe(b)`로 확인한다.

- [ ] **Step 3: 실패 확인** — Run: `cd server && npm test` / Expected: FAIL(모듈 없음)

- [ ] **Step 4: `server/src/skills/rules.ts` 구현** — 의존성 없는 순수 TS(Node·Three import 금지, 양쪽 tsconfig에서 컴파일되어야 함). 수치는 아래를 따른다.
  - `amount = 5 + power*0.5`, `cooldownMs = max(2000, 8000 - cooldown*60)`
  - `projectileSpeed = 10 + speed*0.3`, `maxDistance = 15 + range*0.5`
  - `areaRadius`: zone이면 `2 + range*0.06`, burst이면 `3 + range*0.07`, 그 외는 공 반지름(`small 0.3 / normal 0.5 / large 0.8`)
  - `zoneDurationMs = 3000`, `knockbackForce = 1 + power*0.05`
  - `reach`(서버 사거리 검사 기준): ball straight/homing = `maxDistance`, burst = `areaRadius`, zone straight = `maxDistance + areaRadius`, zone burst = `areaRadius`
  - `lifetimeMs`: 공은 `maxDistance/projectileSpeed*1000 + 1000`, burst는 `1000`, zone은 `zoneDurationMs + 1000`
  - `BANNED_WORDS`: 짧은 한국어·영어 욕설 목록(게임 주인이 수정할 상수)

- [ ] **Step 5: 클라이언트로 복사** — Run: `cp server/src/skills/rules.ts client/src/skills/rules.ts`

- [ ] **Step 6: 통과 확인** — Run: `cd server && npm test && npx tsc --noEmit && cd ../client && npx tsc --noEmit` / Expected: 모두 PASS, 타입 에러 없음

- [ ] **Step 7: 스테이징 + 커밋 메시지 제안**

```bash
git add server/package.json server/package-lock.json server/vitest.config.ts server/src/skills/rules.ts server/test client/src/skills/rules.ts .gitignore
# 제안: feat(skills): 스킬 규칙 모듈과 서버 테스트 환경 추가
```

---

### Task 2: 시전 기록(CastRegistry)과 보스 상태 효과

**Files:**
- Create: `server/src/skills/castRegistry.ts`, `server/src/skills/monsterStatus.ts`, `server/test/castRegistry.test.ts`, `server/test/monsterStatus.test.ts`

**Interfaces:**
- Consumes: `SkillDef`, `deriveStats` (Task 1)
- Produces:
  - `type Vec3 = { x: number; y: number; z: number }`
  - `class CastRegistry`
    - `tryCast(casterId: string, cooldownKey: string, def: SkillDef, origin: Vec3, now: number): { ok: true; castId: string } | { ok: false; reason: 'cooldown' | 'too_many_active' }`
    - `registerHit(castId: string, casterId: string, targetId: string, targetPos: Vec3, now: number): { ok: true; def: SkillDef; amount: number } | { ok: false; reason: 'unknown_cast' | 'not_owner' | 'expired' | 'out_of_range' | 'already_hit' | 'too_soon' | 'target_limit' | 'self_not_allowed' | 'heal_cap' }`
      - `amount`: 효과 적용량. heal이면 이 시전의 남은 회복 한도(60)로 깎은 값.
    - `dropCaster(casterId: string): void` — 그 사람의 시전 기록과 쿨타임을 지운다.
    - `prune(now: number): void` — 수명이 지난 시전 기록을 지운다.
  - `const RANGE_TOLERANCE = 5`, `const ZONE_TICK_MS = 500`, `const HEAL_CAP_PER_CAST = 60`, `const MAX_ACTIVE_PER_PLAYER = 5`
  - `monsterStatus.ts`: `interface MonsterLike { position: Vec3; speed: number; baseSpeed: number; slowUntil?: number; immuneUntil?: Partial<Record<'slow'|'knockback', number>> }`
    - `applyMonsterStatus(m: MonsterLike, kind: 'slow' | 'knockback', dir: Vec3, force: number, playZone: number, now: number): boolean` — 면역 중이면 false. slow는 `slowUntil = now+2000`, knockback은 수평 dir 방향으로 `force`만큼 이동한 뒤 `±playZone/2` 안으로 clamp. 둘 다 `immuneUntil[kind] = now + 3000`.
    - `effectiveSpeed(m: MonsterLike, now: number): number` — slow 중이면 `baseSpeed*0.5`.

- [ ] **Step 1: 실패하는 테스트 작성** (`castRegistry.test.ts`, `fireball` = power 40의 ball·straight·damage, `zoneHeal` = zone·burst·heal, power 100)

```ts
test('cooldown blocks second cast until cooldownMs passes', () => {
  const r = new CastRegistry(); const o = { x: 0, y: 0, z: 0 };
  expect(r.tryCast('p1', 's1', fireball, o, 0).ok).toBe(true);
  expect(r.tryCast('p1', 's1', fireball, o, 100)).toEqual({ ok: false, reason: 'cooldown' });
  expect(r.tryCast('p1', 's1', fireball, o, deriveStats(fireball).cooldownMs).ok).toBe(true);
});
test('cooldown is per player and per key; draft uses its own key', () => {
  const r = new CastRegistry(); const o = { x: 0, y: 0, z: 0 };
  r.tryCast('p1', 's1', fireball, o, 0);
  expect(r.tryCast('p2', 's1', fireball, o, 0).ok).toBe(true);
  expect(r.tryCast('p1', 'draft', fireball, o, 0).ok).toBe(true);
});
test('more than 5 active casts rejected', () => { /* 서로 다른 키 6개, 6번째는 too_many_active */ });
test('single-target ball: second target rejected with target_limit', () => {});
test('same target twice rejected with already_hit (non-zone)', () => {});
test('target beyond reach + RANGE_TOLERANCE rejected', () => {});
test('hit after lifetimeMs rejected as expired', () => {});
test('hit from non-caster rejected as not_owner', () => {});
test('self hit allowed only for heal', () => {});
test('zone re-hits same target only after ZONE_TICK_MS', () => {
  // t=0 ok, t=300 too_soon, t=500 ok
});
test('heal amount capped at 60 total per cast', () => {
  // zoneHeal amount 55: 1회 55, 2회 5, 3회 heal_cap
});
test('dropCaster invalidates pending casts', () => {
  // dropCaster('p1') 뒤 registerHit → unknown_cast
});
```

`monsterStatus.test.ts`: 면역 3초(2초 뒤 재적용 false, 3초 뒤 true), slow 동안 `effectiveSpeed`가 절반이고 2초 뒤 원래대로, knockback 결과가 `playZone/2` 밖으로 나가지 않음.

- [ ] **Step 2: 실패 확인** — Run: `cd server && npm test` / Expected: FAIL
- [ ] **Step 3: 두 모듈 구현** — castId는 `uuid` v4. 시전 기록에는 `{ casterId, def, derived, origin, startedAt, hits: Map<targetId, lastHitAt>, healGiven }`을 저장한다. 시전마다 `prune(now)`를 먼저 부른다.
- [ ] **Step 4: 통과 확인** — Run: `cd server && npm test` / Expected: PASS
- [ ] **Step 5: 스테이징 + 커밋 메시지 제안** — `feat(skills): 서버 시전 검증과 보스 상태 효과 추가`

---

### Task 3: 어드민 비밀번호

**Files:**
- Create: `server/src/middleware/adminAuth.ts`, `server/test/adminAuth.test.ts`, `admin/src/adminAuth.ts`
- Modify: `server/src/routes/maps.ts`, `monsters.ts`, `monsterTerms.ts`, `characters.ts`(POST/PUT/DELETE와 `/upload`에 `requireAdmin` 추가, GET은 그대로), `docker-compose.yml`(server environment에 `- ADMIN_PASSWORD=${ADMIN_PASSWORD}`), `admin/src/api.ts`, `mapApi.ts`, `monsterApi.ts`, `termApi.ts`(쓰기 요청 헤더에 `...adminHeaders()` 추가)

**Interfaces:**
- Produces: `requireAdmin(req: Request, res: Response, next: NextFunction): void` — `process.env.ADMIN_PASSWORD`가 비어 있으면 503 `{ error: 'admin password not configured' }`. 헤더 `x-admin-password`가 다르면 401. 비교는 `crypto.timingSafeEqual`(길이가 다르면 바로 401).
- Produces (admin): `adminHeaders(): Record<string, string>` — 저장된 비밀번호가 없으면 `prompt('어드민 비밀번호')`로 받아 `localStorage['adminPassword']`에 저장한다. `handleAuthFailure(res: Response): void` — 응답이 401이면 저장값을 지우고 `alert('비밀번호가 틀렸습니다. 다시 시도하세요.')`.

- [ ] **Step 1: 실패하는 테스트** — 가짜 req/res(`status()`가 체이닝되는 객체)로 4가지 경우: env 없음 → 503, 헤더 없음 → 401, 틀린 값 → 401, 맞는 값 → `next()` 호출.
- [ ] **Step 2: 실패 확인** — `cd server && npm test`
- [ ] **Step 3: 미들웨어 구현 + 라우트 적용 + compose env + 어드민 헤더**
- [ ] **Step 4: 통과 확인** — `npm test`, `npx tsc --noEmit`(server), `cd admin && npx vite build`
- [ ] **Step 5: 수동 확인** — 서버 `.env`에 `ADMIN_PASSWORD=test1234`를 넣고 `npm run dev` 실행.
  - `curl -X DELETE localhost:3000/api/monster-terms/999999` → 401
  - 같은 요청에 `-H 'x-admin-password: test1234'` → 404(인증 통과)
  - `curl localhost:3000/api/maps` → 200
- [ ] **Step 6: 스테이징 + 커밋 메시지 제안** — `fix(admin): 쓰기 API에 어드민 비밀번호 확인 추가`. 사용자에게 서버 `.env`와 배포 환경에 `ADMIN_PASSWORD`를 설정해야 한다고 안내한다.

---

### Task 4: 스킬 도서관 (DB + REST + 기본 스킬)

**Files:**
- Create: `server/src/models/Skill.ts`, `server/src/routes/skills.ts`, `server/src/routes/adminSkills.ts`, `server/test/skillInput.test.ts`
- Modify: `server/src/index.ts`(`ensureSkillTable()` 호출, `app.use('/api/skills', …)`, `app.use('/api/admin/skills', requireAdmin, …)`, CORS가 `X-Owner-Key`·`X-Admin-Password` 헤더를 허용하는지 확인 — 기본 `cors()`는 허용한다)

**Interfaces:**
- Consumes: `validateSkillDef`, `containsBannedWord`, `SkillDef` (Task 1), `requireAdmin` (Task 3)
- Produces:
  - 테이블 `skills`(spec 4.3의 컬럼, `id INT AUTO_INCREMENT`, `stats JSON`, `owner_key_hash CHAR(64) NULL`, `is_default BOOLEAN DEFAULT FALSE`)
  - `interface SkillRecord extends SkillDef { id: number; creatorName: string; isDefault: boolean; isMine?: boolean; createdAt: string }` — `owner_key_hash`는 절대 응답에 넣지 않는다.
  - Model: `findAll(): Promise<SkillRecord[]>`(기본 스킬 먼저, 그다음 `created_at DESC`), `findById(id)`, `create(def, creatorName, ownerKeyHash)`, `update(id, def)`, `remove(id)`, `countByOwner(hash)`, `getOwnerHash(id): Promise<string | null>`, `seedDefaults()`(기본 4개가 이름으로 없으면 넣음, `creator_name='기본'`)
  - `hashOwnerKey(key: string): string` — sha256 hex
  - `parseSkillInput(body: unknown): { ok: true; def: SkillDef; creatorName: string } | { ok: false; status: 400; error: string }` — `validateSkillDef` 결과 + 금칙어 검사 + `creatorName` 1~12자 trim
  - REST `/api/skills`
    - `GET /`: 요청에 `X-Owner-Key`가 있으면 각 항목에 `isMine`을 채운다.
    - `GET /:id`
    - `POST /`: `X-Owner-Key`(UUID 형식) 필수. 없거나 형식이 틀리면 400, 20개 이상이면 409 `{ error: 'limit' }`. 성공하면 201 + record.
    - `PUT /:id`, `DELETE /:id`: 기본 스킬이면 403. 해시가 다르면 403.
  - REST `/api/admin/skills`: `PUT /:id`(기본 스킬 포함 수정), `DELETE /:id`

- [ ] **Step 1: 실패하는 테스트** (`skillInput.test.ts`): 정상 입력 → ok, 금칙어 이름 → 400, creatorName 없음 → 400, 포인트 101 → 400, `hashOwnerKey`가 같은 입력에 같은 64자 hex를 돌려줌.
- [ ] **Step 2: 실패 확인** — `npm test`
- [ ] **Step 3: 모델·라우트 구현** — 기존 `MonsterTerm` 모델/라우트 스타일을 따른다. 기본 스킬 stats는 합계 100 이하로 정한다(예: 파이어볼 power 50, speed 30, range 20, cooldown 0).
- [ ] **Step 4: 통과 확인** — `npm test && npx tsc --noEmit`
- [ ] **Step 5: 수동 확인** — `npm run dev`
  - `curl localhost:3000/api/skills` → 기본 4개
  - `POST`(키 A) → 201
  - 키 B로 `PUT` → 403, 키 A로 `PUT` → 200
  - `POST`를 21번째까지 반복 → 409
  - 응답에 `owner_key_hash`, `ownerKeyHash`가 없는지 확인
- [ ] **Step 6: 스테이징 + 커밋 메시지 제안** — `feat(skills): 스킬 도서관 DB와 REST API 추가`

---

### Task 5: 연습장 맵

**Files:**
- Modify: `server/src/models/Map.ts`(`is_workshop BOOLEAN DEFAULT FALSE` 마이그레이션은 monster_id와 같은 방식, `GameMap.isWorkshop`, `rowToMap`, `colMap`, `create`, `findAllActive`는 `is_workshop = FALSE`만, 새 `findWorkshop(): Promise<GameMap | null>`, `seedWorkshop()`), `server/src/routes/maps.ts`(`GET /workshop`을 `/:id`보다 **위에** 등록, 없으면 404), `server/src/index.ts`(시작 시 `seedWorkshop()`), `client/src/types/map.ts`(`isWorkshop?: boolean`), `admin/src/mapApi.ts`, `admin/src/mapForm.ts`(체크박스 "스킬 공방 맵")
- Test: 수동

**Interfaces:**
- Produces: `GameMap.isWorkshop: boolean`, `MapModel.findWorkshop()`, `GET /api/maps/workshop → GameMap`
- `seedWorkshop()`: 활성 연습장 맵이 없으면 `name='🛠 스킬 공방', theme`은 기존 테마 중 하나, `playZone=40`, `obstacleCount=6`, `monsterId=null`, `isWorkshop=true`로 만든다.

- [ ] **Step 1: 구현**
- [ ] **Step 2: 확인** — `npx tsc --noEmit`, `npm run dev`
  - `curl localhost:3000/api/maps/workshop` → `isWorkshop: true`
  - `curl localhost:3000/api/maps`에 연습장이 없음
  - `cd admin && npx vite build`
- [ ] **Step 3: 스테이징 + 커밋 메시지 제안** — `feat(map): 스킬 공방 연습장 맵 추가`

---

### Task 6: 서버 소켓 — 기존 문제 수정, 허수아비, 스킬 판정

**Files:**
- Create: `server/src/skills/dummies.ts`, `server/src/skills/socketHandlers.ts`, `server/test/dummies.test.ts`
- Modify: `server/src/index.ts`

**Interfaces:**
- Consumes: `CastRegistry`, `applyMonsterStatus`, `effectiveSpeed` (Task 2), `validateSkillDef`, `deriveStats` (Task 1), `SkillModel.findById` (Task 4), `GameMap.isWorkshop` (Task 5)
- Produces (`dummies.ts`):
  - `interface Dummy { id: 'dummy_0' | 'dummy_1'; position: Vec3; moving: boolean; dir: 1 | -1 }`
  - `createDummies(): Dummy[]` — `dummy_0` 고정 `(0,0,-10)`, `dummy_1` 왕복 `(x, 0, -18)`
  - `stepDummies(d: Dummy[], dtMs: number): void` — 움직이는 허수아비는 초속 3, x가 −8~8 사이를 오간다.
- Produces (`socketHandlers.ts`): `registerSkillHandlers(io: Server, socket: Socket, ctx: SkillContext): void`
  - `interface SkillContext { players: Record<string, any>; monsters: Record<string, any>; dummies: Record<string, Dummy[]>; workshopRooms: Set<string>; registry: CastRegistry; playZoneOf(room: string): number }`
- 소켓 이벤트 (클라이언트 Task 7과 공유하는 규약)
  - C→S `USE_SKILL { skillId?: number; draft?: SkillDef; origin: Vec3; direction: Vec3 }`
  - S→room `SKILL_CAST { castId: string; casterId: string; skillId: number | null; draft: SkillDef | null; origin: Vec3; direction: Vec3; cooldownMs: number }`
  - S→caster `SKILL_REJECTED { reason: string; skillId: number | null }`
  - C→S `SKILL_HIT { castId: string; targetId: string }`
  - S→room `STATUS_EFFECT { targetId: string; kind: 'slow' | 'knockback'; durationMs: number; force: number; direction: Vec3 }`
  - S→room `DUMMY_STATE { dummies: { id: string; position: Vec3 }[] }`, `DUMMY_HIT { dummyId: string; kind: 'damage' | 'heal'; amount: number }`
  - damage·heal을 플레이어에게 적용하면 기존 `PLAYER_DAMAGED`(heal은 `shooterId: 'system_heal'`)를 쓰고, 보스에게는 기존 `MONSTER_DAMAGED` / `MONSTER_DEFEATED`를 쓴다.

- [ ] **Step 1: 실패하는 테스트** (`dummies.test.ts`): 고정 허수아비는 움직이지 않고, 왕복 허수아비는 10초 동안 x가 [−8, 8] 범위를 벗어나지 않으며 방향을 최소 1번 바꾼다.
- [ ] **Step 2: 실패 확인 → `dummies.ts` 구현 → 통과 확인** — `npm test`
- [ ] **Step 3: `index.ts`의 기존 문제 수정**
  - `SYSTEM_DEBUG` emit 4곳을 지운다(서버 콘솔 로그는 남김).
  - `TAKE_DAMAGE`: `const damage = Math.min(40, Math.max(10, Number(data.damage) || 0))`
  - 근접 회복 루프: `p2.hp > 0` 조건을 추가한다.
  - `JOIN_MAP`: `mapConfig.isWorkshop`이면 보스 소환 블록을 건너뛰고, `workshopRooms.add(room)`, `dummies[room] ??= createDummies()`, 입장한 소켓에 `DUMMY_STATE`를 보낸다. 다른 맵으로 옮기거나 disconnect하면 `registry.dropCaster(socket.id)`를 부른다. 방이 비면 `dummies[room]`을 지운다.
  - 몬스터 루프: 이동 속도는 `effectiveSpeed(monster, Date.now())`를 쓴다. 몬스터 스폰 시 `baseSpeed`를 넣는다.
  - 100ms 루프에서 `stepDummies` 후 각 연습장 방에 `DUMMY_STATE`를 보낸다.
- [ ] **Step 4: `socketHandlers.ts` 구현** (규칙)
  - `USE_SKILL`: 시전자가 방에 있고 hp > 0이어야 한다. `draft`는 그 방이 `workshopRooms`에 있을 때만 허용하고, `validateSkillDef`를 통과해야 한다. 쿨타임 키는 `'draft'`이다. `skillId`는 DB 조회 결과로 판정하고, 없으면 `unknown_skill`. 그다음 `registry.tryCast`. 성공하면 방 전체(시전자 포함)에 `SKILL_CAST`, 실패하면 `SKILL_REJECTED`.
  - `SKILL_HIT`: 대상 위치를 조회한다(같은 방의 플레이어 / `monsters[room]` / `dummies[room]`). 없으면 무시한다. `registry.registerHit`를 통과하면 효과를 적용한다.
    - damage: 플레이어 hp를 깎고 `PLAYER_DAMAGED`. 보스 hp를 깎고 0이 되면 `MONSTER_DEFEATED` + 채팅 `"{creatorName}의 '{name}'이 보스를 쓰러뜨렸다!"`(draft이면 `"{시전자 이름}의 '{name}'"`), 아니면 `MONSTER_DAMAGED`. 허수아비면 `DUMMY_HIT`.
    - heal: 플레이어는 `hp = min(100, hp+amount)` 후 `PLAYER_DAMAGED`(`shooterId:'system_heal'`). 보스는 무시. 허수아비면 `DUMMY_HIT kind:'heal'`.
    - slow / knockback: 플레이어는 `STATUS_EFFECT`(slow `durationMs=2000`, knockback `force=knockbackForce`, `direction` = 시전 origin → 대상 수평 단위벡터). 보스는 `applyMonsterStatus`. 허수아비는 `DUMMY_HIT`에 `amount 0`.
  - 1초마다 `registry.prune(Date.now())`.
- [ ] **Step 5: 확인** — `npm test && npx tsc --noEmit`, `npm run dev`가 에러 없이 뜨는지 확인. 동작 확인은 Task 8에서 브라우저로 한다.
- [ ] **Step 6: 스테이징 + 커밋 메시지 제안** — `feat(skills): 스킬 시전·명중 서버 판정과 허수아비 추가`

---

### Task 7: 클라이언트 기반 — 도서관 캐시, 장착, 소켓 API, 플레이어 상태

**Files:**
- Create: `client/src/skills/ownerKey.ts`, `client/src/skills/library.ts`, `client/src/skills/loadout.ts`
- Modify: `client/src/network/socket.ts`, `client/src/game/player.ts`

**Interfaces:**
- Consumes: Task 6의 소켓 규약, Task 4의 REST
- Produces:
  - `getOwnerKey(): string` — `localStorage['skillOwnerKey']`, 없으면 `crypto.randomUUID()`로 만들어 저장
  - `library.ts`: `type SkillRecord`(Task 4와 같은 모양), `loadLibrary(): Promise<SkillRecord[]>`, `getSkill(id: number): SkillRecord | undefined`, `ensureSkill(id: number): Promise<SkillRecord | undefined>`(캐시에 없으면 `GET /:id`), `createSkill(def, creatorName)`, `updateSkill(id, def)`, `deleteSkill(id)` — 모두 `X-Owner-Key` 헤더, 실패하면 서버 `error` 문자열로 throw
  - `loadout.ts`: `getSlots(): (number | null)[]`(길이 3, `localStorage['skillSlots']`), `setSlot(i: 0|1|2, id: number | null)`, `pruneMissing(validIds: Set<number>)`, `getCooldownRemaining(i): number`(ms), `startCooldown(skillId: number | 'draft', ms: number)`, `getDraft(): SkillDef | null`, `setDraft(def: SkillDef | null)`, `onSlotsChanged(cb)`
  - `socket.ts`: `sendUseSkill(payload)`, `sendSkillHit(castId, targetId)`, `onSkillCast(cb)`, `onSkillRejected(cb)`, `onStatusEffect(cb)`, `onDummyState(cb)`, `onDummyHit(cb)`
  - `player.ts`: `isLocalAlive(): boolean`, `getSkillAim(): { origin: THREE.Vector3; direction: THREE.Vector3 }`(곡사 보정 없이 cameraTheta 기준 수평 정면, origin은 기존 꽃 위치 계산과 같음 — 메모리 규칙: slerp된 quaternion이 아니라 `cameraTheta`를 쓴다), `applyStatusEffect(kind: 'slow' | 'knockback', durationMs: number, force: number, direction: THREE.Vector3): void` — slow는 이동속도 배수 0.5를 `durationMs` 동안, knockback은 기존 `knockbackVelocity`에 `direction*force` 추가

- [ ] **Step 1: 구현**
- [ ] **Step 2: 확인** — Run: `cd client && npx tsc --noEmit` / Expected: 에러 없음
- [ ] **Step 3: 스테이징 + 커밋 메시지 제안** — `feat(skills): 클라이언트 스킬 도서관·장착·소켓 API 추가`

---

### Task 8: 클라이언트 스킬 실행 + 핫바 + 허수아비 렌더링

**Files:**
- Create: `client/src/skills/runtime.ts`, `client/src/skills/hotbar.ts`, `client/src/game/dummies.ts`
- Modify: `client/src/main.ts`(초기화, `animate`에서 `updateSkills(dt)`·`updateDummies(dt)` 호출, `onStatusEffect` → `applyStatusEffect`, `onSkillRejected` → 연출 취소, 시작할 때 `loadLibrary()` 후 `pruneMissing`)

**Interfaces:**
- Consumes: Task 7 전체, `showDamageText` (`floatingText.ts`), `otherPlayers`, `monsterManager.monsterMesh`, `worldCollidables`
- Produces:
  - `runtime.ts`: `initSkillInput(): void`(Digit1~3, INPUT 포커스 중이거나 `!isLocalAlive()`이거나 쿨타임 중이면 무시. draft 모드에서는 1키가 draft를 시전), `spawnCast(ev: SkillCastEvent): void`, `cancelPendingCast(skillId: number | null): void`, `updateSkills(dt: number): void`
  - `dummies.ts`: `getDummyMeshes(): THREE.Object3D[]`(`userData.dummyId`), `updateDummies(dt)`, `clearDummies()`
  - `hotbar.ts`: `initHotbar(): void` — 화면 아래 가운데에 칸 3개(번호, 스킬 이름, 쿨타임 오버레이). 다른 곳에서 바뀌면 `onSlotsChanged`로 다시 그린다.
- 동작 규칙
  - 로컬 시전: `getSkillAim()`으로 방향을 정해 `sendUseSkill`. 연출은 **즉시** 시작하고 "대기 중"으로 표시한다. 자기 `SKILL_CAST`가 오면 그 연출에 `castId`를 붙이고 `startCooldown`. `SKILL_REJECTED`가 오면 대기 연출을 지운다.
  - 원격 `SKILL_CAST`: `ensureSkill(skillId)` 또는 `draft`로 정의를 얻어 연출만 한다. 명중 계산은 하지 않는다.
  - 공 straight: `projectileSpeed`로 직진, `maxDistance`에서 소멸. homing: 매 프레임 가장 가까운 대상(다른 플레이어, 보스, 허수아비, 거리 20 이내) 쪽으로 초당 최대 3rad 회전. burst: 시전 위치에서 `areaRadius`까지 커지는 구(0.3초).
  - zone straight: 조준 방향 `min(maxDistance, 15)` 지점의 바닥에, burst: 내 발밑에 반지름 `areaRadius`의 원판을 `zoneDurationMs` 동안 둔다.
  - 명중(시전자만): 공은 반지름 기반 거리 검사, burst·zone은 원 안의 대상. 같은 대상은 공·burst는 1번, zone은 500ms마다 `sendSkillHit`. 공은 `worldCollidables`에 부딪히면 소멸.
  - 플레이어 1명당 활성 연출이 5개를 넘으면 가장 오래된 것부터 지운다.
  - 연출 색은 `def.color`, 크기는 `def.size`. 효과별 숫자 표시: damage 빨강, heal 초록 `+n`(`DUMMY_HIT`와 `PLAYER_DAMAGED`로 표시).
- [ ] **Step 1: 구현**
- [ ] **Step 2: 빌드 확인** — `cd client && npx tsc --noEmit`
- [ ] **Step 3: 브라우저 확인** (서버 `npm run dev` + 클라이언트 `npm run dev`, 탭 2개로 서로 다른 이름 접속, 둘 다 연습장 입장. 임시로 `setSlot(0, 파이어볼id)`를 콘솔에서 실행)
  - 1키 → 공이 날아가 허수아비에 맞으면 빨간 숫자 `-25`(power 40 기준), 다른 탭에서도 공이 보임
  - 쿨타임 동안 1키 → 아무 일 없음, 핫바에 쿨타임 표시
  - 다른 탭 캐릭터에 맞으면 그 탭의 HP가 감소
  - 얼음 공에 맞은 탭은 2초간 느려짐, 돌풍은 밀려남
  - 힐링 장판: hp가 0인 탭 옆에서 쓰면 일어남. 총 회복량이 60을 넘지 않음
  - 쓰러진 상태에서 1키 → 아무 일 없음
  - 일반 맵에서 쓰러진 사람 둘만 붙어 있으면 회복되지 않음(기존 버그 수정 확인)
- [ ] **Step 4: 스테이징 + 커밋 메시지 제안** — `feat(skills): 스킬 연출·명중과 핫바, 허수아비 렌더링 추가`

---

### Task 9: 스킬 공방 패널 + 로비 버튼

**Files:**
- Create: `client/src/skills/workshopPanel.ts`
- Modify: `client/src/ui/lobby.ts`(맵 목록 아래 `🛠 스킬 공방` 버튼 → `GET /api/maps/workshop`의 id로 resolve, 실패하면 버튼 비활성), `client/src/main.ts`(`config.isWorkshop`이면 `initWorkshopPanel(playerName)`)

**Interfaces:**
- Consumes: `validateSkillDef`, `pointsUsed`, `MOTIONS_BY_SHAPE`, `POINT_BUDGET` (Task 1 클라이언트 복사본), Task 7의 library/loadout
- Produces: `initWorkshopPanel(playerName: string): void`
- 화면 (spec 4.6의 스케치)
  - 아래쪽 패널, 접기/펴기 버튼. 탭 2개: **만들기**, **📚 도서관**.
  - 만들기: 모양 칩(공/장판) → 움직임 칩(`MOTIONS_BY_SHAPE`에 있는 것만, 모양을 바꾸면 맞지 않는 움직임은 첫 번째로 초기화) → 효과 칩 4개 → 슬라이더 4개(세기/속도/범위/쿨타임↓, 각각 0~100, 합계가 100을 넘으면 마지막으로 움직인 슬라이더를 남은 만큼으로 되돌림, `사용 72/100` 표시) → 이름 입력(최대 12자), 색 선택(`<input type=color>`), 크기 칩.
  - 값이 바뀔 때마다 `setDraft(def)`를 부른다. 연습장에서 **1키는 항상 지금의 초안을 시전**한다(핫바 1번 칸에 "초안" 표시). 2·3키는 장착한 스킬.
  - `[저장]`: 새 초안이면 `createSkill`, 내 스킬을 고치는 중이면 `updateSkill`. 서버 에러(`limit`, 금칙어 등)는 패널 안에 한국어로 표시한다(`limit` → "스킬은 20개까지 만들 수 있어요").
  - 도서관: `loadLibrary()` 목록. 각 줄은 이름, 만든 사람, 부품 요약, 버튼 `써보기`(초안으로 불러옴), `장착▾`(1·2·3칸 선택), `복사해서 고치기`(초안으로 불러오고 "새 스킬"로 저장), `isMine`이면 `수정`/`삭제`(confirm). 이름과 만든 사람은 `textContent`로 넣는다.
  - `[로비로]`: `location.reload()`. 장착은 `localStorage`라 유지된다. *(내 판단: 지금 게임에는 맵을 나가는 흐름이 없어서 가장 단순한 방법)*
  - 패널 안의 입력에 포커스가 있으면 WASD·1~3이 게임에 먹히지 않는다(기존 `activeElement === INPUT` 검사가 range·color input에도 적용되는지 확인).
- [ ] **Step 1: 구현**
- [ ] **Step 2: 빌드 확인** — `cd client && npx tsc --noEmit && npx vite build`
- [ ] **Step 3: 브라우저 확인** (탭 2개)
  - 로비 → 스킬 공방 → 두 탭이 같은 연습장에 있음
  - 장판 선택 → 움직임에 유도가 보이지 않음
  - 슬라이더 합계가 100을 넘지 않음
  - 부품을 바꾸고 1키 → 바뀐 모양으로 발사됨
  - 저장 → 다른 탭 도서관에 "만든 사람: 이름"으로 보임. 다른 탭에는 수정/삭제 버튼이 없음
  - 이름 `<b>x</b>` → 글자 그대로 보임
  - 21번째 저장 → 한도 메시지
  - 장착 → 로비로 → 일반 맵에서 2키로 사용
- [ ] **Step 4: 스테이징 + 커밋 메시지 제안** — `feat(skills): 스킬 공방 편집 패널과 로비 입구 추가`

---

### Task 10: 어드민 스킬 메뉴

**Files:**
- Create: `admin/src/skillApi.ts`, `admin/src/skillList.ts`
- Modify: `admin/index.html`(`tab-skills` 버튼, `skills-section`), `admin/src/main.ts`(`showTab`에 `'skills'` 추가, 제목 "스킬 관리")

**Interfaces:**
- Consumes: `GET /api/skills`, `PUT|DELETE /api/admin/skills/:id` (Task 4), `adminHeaders`, `handleAuthFailure` (Task 3)
- Produces: `fetchSkills()`, `adminDeleteSkill(id)`, `adminUpdateSkill(id, def)`, `renderSkillList(container: HTMLElement, skills, onChanged)`
- 목록: 이름, 만든 사람, 모양·움직임·효과, 만든 날, `삭제` 버튼(confirm). 기본 스킬은 `기본` 뱃지와 stats 숫자 4개 수정 칸(+`저장`). 문자열은 `textContent`로 넣는다.
- [ ] **Step 1: 구현**
- [ ] **Step 2: 확인** — `cd admin && npx vite build`, 그다음 `npm run dev`로 확인
  - 스킬 탭에 목록이 보임
  - 삭제 → 게임 도서관에서 사라짐
  - 비밀번호가 틀리면 다시 물어봄
  - 기본 스킬 power 수정 → 게임에서 데미지가 바뀜
- [ ] **Step 3: 스테이징 + 커밋 메시지 제안** — `feat(admin): 스킬 관리 메뉴 추가`

---

### Task 11: 문서 갱신과 최종 점검

**Files:**
- Modify: `docs/game-design.md`(새 절 "스킬 시스템": 키, 포인트 공식, 기본 스킬 4개, 이벤트 목록), `docker-compose.yml` 확인
- Test: 전체

- [ ] **Step 1: 문서 작성** — spec의 수치를 그대로 옮긴다. 게임 주인이 숫자를 고칠 위치(`server/src/skills/rules.ts`; 고친 뒤 client로 복사)를 적는다.
- [ ] **Step 2: 전체 확인**
  - Run: `cd server && npm test && npm run build && cd ../client && npm run build && cd ../admin && npx vite build`
  - Expected: 테스트 전부 PASS, 빌드 3개 성공
- [ ] **Step 3: 브라우저 통합 점검** — Task 8·9의 확인 목록을 일반 맵에서 다시 한 번 확인한다. 보스를 스킬로 쓰러뜨리면 채팅에 `"…의 '…'이 보스를 쓰러뜨렸다!"`가 뜨는지, 보스를 연속으로 밀치면 3초 면역이 동작하는지도 본다.
- [ ] **Step 4: 스테이징 + 커밋 메시지 제안** — `docs(game): 스킬 시스템 수치와 규칙 문서화`
