# 게임 디자인 문서 — 전투 & 게임 루프

> 이 문서는 web3DGame의 게임 메카닉, 전투 수치, 물리 스펙을 정의합니다.
> 주요 구현 파일: `client/src/game/player.ts`, `client/src/game/bullets.ts`, `server/src/index.ts`

---

## 1. 게임 개요

| 항목 | 내용 |
|---|---|
| 장르 | 3인칭 멀티플레이어 TPS (Third-Person Shooter) |
| 플레이어 수 | 제한 없음 (단일 Lobby 룸) |
| 승리 조건 | **협동 보스 라운드.** 보스 처치 = 라운드 클리어 → 휴식 → 더 센 다음 라운드. 전멸 = 같은 라운드 재도전 ([4-6](#4-6-협동-보스-라운드) 참고). 보스는 기본 공격이나 스킬로 쓰러뜨린다 ([9. 스킬 시스템](#9-스킬-시스템)) |
| 시점 | 3인칭 오비탈 카메라 |

---

## 2. 플레이어 물리 스펙

### 이동

| 항목 | 값 | 파일:변수 |
|---|---|---|
| 이동 속도 | 12 유닛/초 | `player.ts: speed` |
| 이동 방식 | 카메라 수평 기준 상대적 이동 | - |
| S키 동작 | 뒷걸음질 (몸 방향 고정) | - |
| 충돌 처리 | AABB 슬라이딩 (X축/Z축 분리) | `player.ts: checkCollision` |

### 점프 & 중력

| 항목 | 값 | 파일:변수 |
|---|---|---|
| 중력 | -25 유닛/초² | `player.ts: GRAVITY` |
| 점프 초속 | 12 유닛/초 | `player.ts: JUMP_FORCE` |
| 바닥 Y | 0 | `player.ts: GROUND_Y` |
| 장애물 착지 | 장애물 최상단에서 착지 가능 | - |
| 머리 충돌 | 점프 중 장애물 하단에 머리 충돌 시 속도 0 | - |

### 충돌 판정 (플레이어 바운딩 박스)

```
중심: position + (0, 1.25, 0)
크기: 0.75 × 1.5 × 0.75 유닛
```

---

## 3. 카메라 시스템

| 항목 | 값 |
|---|---|
| 타입 | 오비탈 (Spherical Orbit) |
| 거리 | 14 유닛 |
| 수직 범위 | φ: 0.1 ~ π/2.2 (약 5° ~ 81°) |
| 회전 가속도 | 5.0 |
| 회전 마찰력 | 0.92 (자연 감속) |
| 카메라 보간 | lerp 계수 7 × deltaTime |
| LookAt 보간 | lerp 계수 10 × deltaTime |

**조작 키:**
- `←→` : 수평 회전 (theta)
- `↑↓` : 수직 각도 (phi)

---

## 4. 전투 시스템

### 4-1. 탄환 (Bullet)

| 항목 | 값 | 파일:변수 |
|---|---|---|
| 속도 | 20 유닛/초 | `bullets.ts: BULLET_SPEED` |
| 수명 | 2.5초 | `bullets.ts: BULLET_LIFETIME` |
| 크기 | 반지름 0.5 (구체) | - |
| 동시 발사 수 | 1발 (로컬 플레이어) | `fireBullet()` |
| 발사 키 | F키 / 마우스 좌클릭 (스킬은 1·2·3키, 9절 참고) | `initBulletInput()` |
| 발사 기점 | 꽃 위치 (y=2.4) + 앙각 보정 | - |
| 컬러 | 발사자 플레이어 컬러와 동일 | - |
| 광원 | PointLight (강도 5, 범위 6) | - |

**발사 방향 계산:**
```
verticalAngle = (cameraPhi / PHI_MAX) - 1.1  // 아래 조준값
dir = (0, verticalAngle, 1) → 플레이어 quaternion 적용 → normalize
```

### 4-2. 충돌 판정

**1차: Raycast**
- 이동 벡터 방향으로 레이캐스트
- 범위: moveStep.length + 1.2 (여유 범위)
- 대상: 월드 장애물 + 다른 플레이어 전체 메시

**2차: 거리 기반 (Sphere Check)**
- Raycast 실패 시 보조 판정
- 기준: 탄환 끝점 ↔ 플레이어 중심 거리 1.2 이내

**명중 타겟 추출:**
```
hitObj.userData.playerId (상위 오브젝트까지 순회)
```

### 4-3. 데미지 & HP

| 항목 | 값 | 위치 |
|---|---|---|
| 초기 HP | 100 | 서버/클라이언트 공통 |
| 탄환 데미지 | 15 (서버가 10~40으로 제한) | `bullets.ts: TAKE_DAMAGE`, `server/src/index.ts` |
| 쓰러짐 기준 | hp ≤ 0 (쓰러진 사람의 총알·스킬은 무효) | 서버 처리 |
| 친구 구조 | 살아 있는 친구가 2.5칸 안 → 1초에 +10 / heal 스킬. HP가 0보다 커지면 제자리에서 일어남 | `server/src/index.ts` |
| 자동 부활 | 전투 중 쓰러진 뒤 10초 → HP 100, 보스와 15칸 이상 떨어진 랜덤 위치 | `server/src/game/round.ts` |
| 휴식 시작 | 방 전원 HP 100 (쓰러진 사람은 랜덤 위치에서 부활) | `server/src/index.ts: reviveAll` |

**HP 색상 단계:**

| HP 범위 | 색상 | Hex |
|---|---|---|
| 60 ~ 100 | 초록 (안전) | `#6BCB77` |
| 30 ~ 59 | 노랑 (경고) | `#FFD93D` |
| 0 ~ 29 | 빨강 (위험) | `#FF4D4D` |

### 4-4. 피격 효과

| 효과 | 상세 |
|---|---|
| Flash | 0.15초간 전체 메시를 빨강(`#FF0000`, emissive 2.0)으로 교체 |
| Knockback 강도 | 1.5 유닛 (방향 벡터 기반) + y +0.5 (살짝 뜸) |
| Knockback 감쇠 | 매 프레임 × 0.92 |

### 4-5. 명중 파티클 (Impact Effect)

| 항목 | 값 |
|---|---|
| 파티클 수 | 12개 |
| 크기 | 반지름 0.1 |
| 색상 | 주황 `#FFAA00` |
| 수명 | 0.5초 |
| 속도 | 랜덤 (x,z: ±7.5, y: 0~15) |
| 중력 | -30 유닛/초² |

### 4-6. 협동 보스 라운드

```
[입장] ─5초─▶ [전투 N] ─보스 처치─▶ [승리 3초] ─▶ [휴식 10초] ─▶ 전투 N+1
                 └─전원 쓰러짐─▶ [패배 3초] ─▶ [휴식 10초] ─▶ 전투 N 재도전
```

| 항목 | 값 | 파일 |
|---|---|---|
| 보스 HP | 기본 HP × (1 + 0.3 × (N−1)) × (1 + 0.5 × (인원−1)) | `round.ts: bossStatsFor` |
| 보스 속도 | 기본 속도 × (1 + 0.1 × (N−1)), 최대 2배 | `round.ts: bossStatsFor` |
| 재도전 보스 | HP 가득 찬 새 보스 | - |
| 전멸 판정 | 전투 중 방 전원 hp ≤ 0 (혼자면 쓰러지는 즉시 패배) | `round.ts: isWipe` |
| 피해 제한 | 전투가 아닐 때(대기/승리/패배/휴식)는 PvP·스킬 피해 무시, heal은 허용 | `round.ts: damageAllowed` |
| 기록 | 방마다 이번 판 최고 클리어 라운드 (메모리, 방이 비면 초기화) | - |
| 연습장 | 라운드 없음 (허수아비만) | - |

---

## 5. 네트워크 프로토콜

### 클라이언트 → 서버

| 이벤트 | 데이터 | 설명 |
|---|---|---|
| `MOVE` | position, quaternion, upperYaw | 매 프레임 위치 전송 |
| `SHOOT` | origin, direction | 발사 시 전송 |
| `TAKE_DAMAGE` | targetId, damage(15), shooterId, direction | 명중 시 전송 |
| `CHAT_MESSAGE` | text | 채팅 전송 |
| `SET_NAME` | name | 이름 변경 |
| `USE_SKILL` / `SKILL_HIT` | 9절 참고 | 스킬 사용 / 명중 보고 |

### 서버 → 클라이언트

| 이벤트 | 데이터 | 설명 |
|---|---|---|
| `current_players` | 전체 플레이어 맵 | 접속 시 현황 |
| `player_joined` | 플레이어 정보 | 신규 접속 알림 |
| `player_left` | socket.id | 접속 해제 알림 |
| `STATE_UPDATE` | id, position, quaternion, upperYaw | 위치 동기화 |
| `SHOOT` | id, origin, direction | 원격 발사 중계 |
| `PLAYER_DAMAGED` | targetId, hp, shooterId, direction | 데미지 결과 |
| `PLAYER_RESPAWN` | id, hp, position | 자동 부활 / 휴식 시작 부활 |
| `PLAYER_DOWNED` | id, respawnAt, serverNow | 전투 중 쓰러짐 (자동 부활 예정 시각) |
| `ROUND_STATE` | phase, round, best, phaseEndsAt, serverNow | 라운드 상태 변화 + 입장 직후 |
| `PLAYER_NAME` | id, name | 이름 동기화 |
| `SKILL_CAST` 등 | 9절 참고 | 스킬 관련 이벤트 |

---

## 6. 상체 회전 (Torso Rotation)

| 항목 | 값 |
|---|---|
| 회전 범위 | ±72도 (±π × 0.4) |
| 보간 속도 | LERP 계수 3.5 × deltaTime |
| 기준 | 카메라 yaw − 바디 yaw |

---

## 7. 밸런스 분석 (현재 기준)

| 항목 | 계산 | 결과 |
|---|---|---|
| TTK (Time-to-Kill) | 100hp ÷ 15데미지 = 7발 | 약 0.35초 (탄속 20, 사정거리 내) |
| 최대 교전 거리 | 20 유닛/초 × 2.5초 | 50 유닛 |
| 발사 간격 | 탄환 소멸 후 재발사 | 최소 ~0.1초 (명중/벽 충돌 기준) |

---

## 8. 향후 기획 (TODO)

### 전투 밸런스
- [ ] 연사 속도 제한 (쿨다운 도입, 예: 0.5초)
- [ ] 장거리 데미지 감소 (Damage Falloff)
- [ ] 헤드샷 판정 (2배 데미지)

### 게임 모드
- [ ] **데스매치**: 제한 시간 내 킬 수 최다 플레이어 승리
- [ ] **팀 데스매치**: 2팀으로 나눠 팀킬 수 경쟁
- [ ] **생존 모드**: 마지막 생존자가 승리
- [x] **협동 보스 라운드**: 보스 처치로 라운드 클리어, 전멸 시 재도전 (4-6절)

### 스코어보드
- [ ] 킬/데스 카운트 집계
- [ ] 화면 Tab키로 스코어보드 표시
- [ ] 세션 내 KDA 표시

### 아이템 시스템
- [ ] HP 회복 아이템 (맵에 스폰)
- [ ] 탄약 아이템 (발사 제한 도입 시)
- [ ] 스피드 부스트 아이템

---

## 9. 스킬 시스템

플레이어가 직접 스킬을 만들어 쓰는 시스템이다. F키 기본 공격은 그대로 있고, 스킬은 그 위에 더해진 것이다.

### 9-1. 조작

| 키 | 동작 |
|---|---|
| F키 / 마우스 좌클릭 | 기본 공격 (원래대로) |
| 1, 2, 3키 | 장착한 스킬 칸 1·2·3번 사용 |
| 스킬 공방에서 1키 | 장착한 스킬 대신 지금 만들고 있는 **초안(draft)** 을 사용 (공방에서만 가능) |

- 스킬 칸 장착 정보는 브라우저 `localStorage`(`skillSlots`)에 스킬 id로 저장된다.
- 쓰러진 상태(HP 0)에서는 스킬을 쓸 수 없다. 입력 칸에 글자를 치는 중에도 안 나간다.
- 로비의 "스킬 공방" 버튼으로 연습장 맵에 들어간다. 연습장에는 보스가 없고 연습용 허수아비(dummy)가 있다.

### 9-2. 스킬 부품

| 부품 | 선택지 |
|---|---|
| 모양(shape) | `ball`(공), `zone`(장판) |
| 움직임(motion) | `straight`(직선), `homing`(유도), `burst`(폭발). 공은 3개 모두, 장판은 직선·폭발만 가능 |
| 효과(effect) | `damage`(피해), `heal`(회복), `slow`(둔화), `knockback`(밀치기) |
| 크기(size) | `small` 0.3, `normal` 0.5, `large` 0.8 (공의 반지름) |
| 색 | `#rrggbb` 형식 |
| 이름 | 1~12글자, 금칙어 포함 불가 |

### 9-3. 포인트와 계산식

능력치 4개(power, speed, range, cooldown)는 0 이상의 정수이고, **합계가 100 이하**여야 한다 (`POINT_BUDGET`). 실제 값은 아래 식으로 계산된다 (`deriveStats`).

| 결과 | 식 |
|---|---|
| 효과량 (피해·회복량) | `5 + power × 0.5` |
| 쿨타임 | `max(2000ms, 8000 − cooldown × 60)` (최소 2초) |
| 탄속 | `10 + speed × 0.3` |
| 최대 거리 | `15 + range × 0.5` |
| 범위 반지름 | 장판: `2 + range × 0.06` / 폭발 공: `3 + range × 0.07` / 그 외 공: 크기별 반지름 |
| 장판 지속 시간 | 3초 |
| 밀치기 힘 | `1 + power × 0.05` |
| 한 번에 맞는 대상 수 | 폭발·장판 5, 그 외 1 |

### 9-4. 기본 스킬 4개

서버가 처음 시작할 때 이름으로 확인해서 없으면 넣어 준다 (`server/src/skills/defaultSkills.ts`).

| 스킬 | 구성 | power / speed / range / cooldown | 결과 |
|---|---|---|---|
| 🔥 파이어볼 | 공 · 직선 · 피해 | 50 / 30 / 20 / 0 | 피해 30, 쿨타임 8초, 탄속 19, 거리 25 |
| 💚 힐링 장판 | 장판 · 폭발 · 회복 | 40 / 0 / 30 / 30 | 회복 25(장판 틱마다), 쿨타임 6.2초, 반지름 3.8, 최대 5명 |
| 🧊 얼음 공 | 공 · 직선 · 둔화 | 20 / 30 / 20 / 30 | 쿨타임 6.2초, 탄속 19, 거리 25, 2초 둔화 |
| 💨 돌풍 | 공 · 폭발 · 밀치기 | 40 / 0 / 40 / 20 | 쿨타임 6.8초, 반지름 5.8, 밀치기 힘 3, 최대 5명 |

### 9-5. 제한 규칙

| 항목 | 값 | 위치 |
|---|---|---|
| 만든 사람(소유 키)당 스킬 수 | 최대 20개 | `server/src/routes/skills.ts: MAX_PER_OWNER` |
| 플레이어당 동시에 살아 있는 시전 | 최대 5개 | `castRegistry.ts: MAX_ACTIVE_PER_PLAYER` |
| 회복 상한 | 시전 1번당 총 60 | `castRegistry.ts: HEAL_CAP_PER_CAST` |
| 장판 반복 적중 간격 | 500ms (`ZONE_TICK_MS`) | `castRegistry.ts` |
| 명중 거리 허용 오차 | +5 유닛 (`RANGE_TOLERANCE`) | `castRegistry.ts` |
| 보스 둔화·밀치기 | 같은 종류는 3초 면역 (연속으로 밀어도 두 번째는 무시), 둔화는 2초간 속도 절반 | `monsterStatus.ts` |
| 기본 공격 데미지 | 서버가 10~40으로 제한 | `server/src/index.ts` |
| 스킬 쿨타임 | 서버가 플레이어별·스킬별로 확인 | `castRegistry.ts` |
| 스킬 정보 캐시 | 서버에서 10초 | `socketHandlers.ts` |

- 공방 밖에서는 초안(draft) 시전이 거절된다 (`draft_not_allowed`).
- 보스에게 회복 스킬은 효과가 없다. 보스를 스킬로 쓰러뜨리면 채팅에 `"{만든 사람}의 '{스킬 이름}'이 보스를 쓰러뜨렸다!"`가 뜬다.
- 소유 확인은 로그인 없이 `X-Owner-Key` 헤더(브라우저가 만든 랜덤 키)로 한다. 서버에는 해시만 저장된다. 키를 잃으면 그 스킬은 수정할 수 없고 "복사해서 고치기"로 새로 만들어야 한다.

### 9-6. 소켓 이벤트

| 방향 | 이벤트 | 데이터 | 설명 |
|---|---|---|---|
| 클라 → 서버 | `USE_SKILL` | skillId (또는 공방의 draft), origin, direction | 스킬 시전 요청 |
| 클라 → 서버 | `SKILL_HIT` | castId, targetId | 내 스킬이 대상에 맞았다는 보고. 서버가 거리·횟수·소유자 등을 다시 확인 |
| 서버 → 클라 | `SKILL_CAST` | castId, casterId, skillId, draft, def(서버가 판정에 쓴 정의, 클라는 캐시보다 우선 사용), origin, direction, cooldownMs | 방 전체에 시전 알림 |
| 서버 → 클라 | `SKILL_REJECTED` | reason, skillId | 거절 (`cooldown`, `too_many_active`, `dead`, `unknown_skill`, `invalid_draft`, `draft_not_allowed`, `bad_origin`(시전 위치가 서버가 아는 플레이어 위치에서 6 이상 멀 때), `server_error`) |
| 서버 → 클라 | `STATUS_EFFECT` | targetId, kind(`slow`/`knockback`), durationMs, force, direction | 플레이어에게 둔화·밀치기 |
| 서버 → 클라 | `DUMMY_STATE` | 허수아비 목록 | 공방 허수아비 상태 |
| 서버 → 클라 | `DUMMY_HIT` | dummyId, kind, amount | 허수아비 명중 표시 |
| 서버 → 클라 | `PLAYER_DAMAGED` / `MONSTER_DAMAGED` / `MONSTER_DEFEATED` / `CHAT_MESSAGE` | 기존과 동일 | 피해·회복(`shooterId: 'system_heal'`)·보스 처치 결과 |

HTTP API: `GET/POST /api/skills`, `GET/PUT/DELETE /api/skills/:id` (쓰기는 소유자만), 어드민용 `PUT/DELETE /api/admin/skills/:id`.

### 9-7. 숫자를 고치고 싶을 때

1. `server/src/skills/rules.ts`를 고친다 (포인트 합계, 계산식, 금칙어 `BANNED_WORDS`). 회복 상한·동시 시전 수·장판 간격은 `castRegistry.ts`, 보스 면역·둔화 시간은 `monsterStatus.ts`, 기본 스킬은 `defaultSkills.ts`에 있다.
2. **반드시** 서버 파일을 클라이언트로 복사한다.
   ```
   cp server/src/skills/rules.ts client/src/skills/rules.ts
   ```
   두 파일이 한 글자라도 다르면 `server`의 `rulesSync` 테스트가 실패한다.
3. `cd server && npm test`로 확인한다. 기본 스킬은 이름으로 한 번만 넣기 때문에, 이미 DB에 있는 기본 스킬의 능력치는 `defaultSkills.ts`를 고쳐도 바뀌지 않는다. 이미 있는 기본 스킬의 능력치는 어드민 "스킬" 탭의 능력치 편집기(위력·속도·사거리·쿨타임 4칸, 합계 100 이하, 저장 버튼)로 고친다. 기본 스킬을 지우고 서버를 다시 시작하면 `defaultSkills.ts`의 값으로 다시 들어간다.

### 9-8. 운영 메모

- 서버 환경 변수에 `ADMIN_PASSWORD`를 설정해야 한다 (`docker-compose.yml`이 `.env`의 값을 서버로 넘긴다). 설정하지 않으면 어드민의 쓰기 요청(등록·수정·삭제)이 503으로 거절된다.
- 어드민 화면에 들어가면 비밀번호를 물어보고, 틀리면 다시 묻는다. 입력한 비밀번호는 그 브라우저 탭이 열려 있는 동안만 기억한다(탭을 닫으면 사라진다).
- `ADMIN_PASSWORD`는 길고 짐작하기 어려운 값으로 정한다. 시도 횟수 제한이 없어서 짧으면 뚫릴 수 있다.
- 스킬 공방 맵을 숨기고 싶으면 지우지 말고 "스킬 공방 맵" 체크를 해제(비활성화)한다. 활성 공방 맵이 없으면 서버를 다시 시작할 때 새로 만들어진다.
- 스킬 도서관에는 플레이어가 만든 스킬을 전체 500개까지만 저장한다(넘으면 `library_full`, 409). 목록 조회도 최대 500개다. 한 사람당 한도 20개는 별도로 적용된다.
- 채팅 메시지는 서버가 200자까지만 전달하고 빈 메시지는 무시한다. 채팅은 HTML로 해석하지 않고 글자 그대로 보여준다.
- 어드민의 "스킬" 탭에서 모든 스킬을 보고 지울 수 있고, 기본 스킬은 능력치 4개(합계 100 이하)를 직접 고칠 수도 있다. 기본이 아닌 스킬은 삭제만 가능하다. 이상한 이름의 스킬은 여기서 지운다. 기본 스킬을 지워도 서버를 다시 시작하면 `defaultSkills.ts`의 값으로 다시 생긴다.
