// 협동 보스 라운드 HUD: 상단 배지, 중앙 승리/패배 배너, 쓰러짐 카운트다운.
// 서버 이벤트: ROUND_STATE, PLAYER_DOWNED (docs/game-design.md 4-6절)
import { soundManager } from '../audio/soundManager';
import { BAR_TOP, placeBar, type NdcPoint } from './bossBarPlace';

type Phase = 'waiting' | 'fighting' | 'victory' | 'defeat' | 'break';
export type BossState = 'patrol' | 'suspicious' | 'chase' | 'flee';

interface RoundState {
  phase: string;
  round: number;
  best: number;
  phaseEndsAt: number;
  serverNow: number;
}

let root: HTMLDivElement | null = null;
let badge: HTMLDivElement;
let banner: HTMLDivElement;
let bannerTitle: HTMLDivElement;
let bannerSub: HTMLDivElement;
let downed: HTMLDivElement;
let downedTitle: HTMLDivElement;
// 보스 생명력 게이지: 보스 머리 위에 떠서 따라다닌다 (위치는 main.ts가 매 프레임 placeBossHp로 준다)
let bossBar: HTMLDivElement;
let bossBarName: HTMLDivElement;
let bossBarAlert: HTMLDivElement; // 막대 위 ?, !, 도망 중
let bossBarHeal: HTMLSpanElement;  // 회복 중 초록 +
let chasedWarn: HTMLDivElement;    // 보스가 화면 밖에서 나를 쫓을 때의 경고
let chasingMe = false;
let barBottom: number | null = null; // 지금 막대의 아래 끝(px). 숨겨져 있으면 null
let bossBarNum: HTMLSpanElement;
let bossBarLag: HTMLDivElement;   // 줄어들 때 뒤따라오는 하얀 잔상
let bossBarFill: HTMLDivElement;  // 빨간 막대
let bossBarHp = -1;
let bossBarOn = false; // 보스가 살아 있어 막대를 보여야 하는 상태 (화면 안에 있는지와는 별개)

let state: RoundState | null = null;
let clockOffset = 0;          // 서버시각 - 내 시각
let bossName = '';
let downedRespawnAt = 0;      // 서버 시각 기준, 0이면 안 쓰러짐
let timer: number | null = null;

export const serverNow = (): number => Date.now() + clockOffset;
const secondsLeft = (endsAt: number) => Math.max(0, Math.ceil((endsAt - serverNow()) / 1000));

const div = (css: string, parent: HTMLElement): HTMLDivElement => {
  const el = document.createElement('div');
  el.style.cssText = css;
  parent.appendChild(el);
  return el;
};

const ensureDom = () => {
  if (root) return;
  root = div('position:fixed; inset:0; pointer-events:none; z-index:9000; font-family:sans-serif;', document.body);

  badge = div(`
    position:absolute; top:16px; left:50%; translate:-50% 0;
    padding:8px 18px; border-radius:999px;
    background:rgba(20,20,30,0.55); color:#fff; font-size:18px; font-weight:bold;
    border:2px solid #FF7EDB; text-shadow:0 1px 3px rgba(0,0,0,0.6);
    display:none; white-space:nowrap;`, root);

  banner = div(`
    position:absolute; top:38%; left:50%; translate:-50% -50%;
    text-align:center; display:none;`, root);
  bannerTitle = div('font-size:56px; font-weight:900; text-shadow:0 0 18px rgba(0,0,0,0.8);', banner);
  bannerSub = div('margin-top:10px; font-size:24px; font-weight:bold; color:#fff; text-shadow:0 0 10px rgba(0,0,0,0.8);', banner);

  downed = div(`
    position:absolute; bottom:22%; left:50%; translate:-50% 0;
    padding:14px 24px; border-radius:14px; text-align:center;
    background:rgba(40,0,0,0.6); color:#fff; display:none;`, root);
  // 머리 위 막대는 3D 장면에 붙은 표시라, 화면 UI(파티 목록·조작 안내·미니맵 등)보다 아래 층에 둔다
  bossBar = div(`
    position:fixed; left:0; top:0; width:220px; display:none; pointer-events:none; z-index:15;
    transform-origin:50% 100%; will-change:transform; font-family:sans-serif;`, document.body);
  bossBar.id = 'boss-hp-bar';
  bossBarAlert = div('text-align:center; font-size:22px; font-weight:900; white-space:nowrap; text-shadow:0 1px 4px rgba(0,0,0,0.9);', bossBar);
  const head = div('display:flex; justify-content:space-between; color:#fff; font-size:16px; font-weight:bold; text-shadow:0 1px 3px rgba(0,0,0,0.8); margin-bottom:3px;', bossBar);
  bossBarName = div('', head);
  const right = div('', head);
  bossBarHeal = document.createElement('span');
  bossBarHeal.textContent = '+ ';
  bossBarHeal.style.cssText = 'color:#5dff7a; font-size:20px; display:none;';
  right.appendChild(bossBarHeal);
  bossBarNum = document.createElement('span');
  right.appendChild(bossBarNum);
  const track = div('position:relative; height:16px; border-radius:8px; overflow:hidden; background:rgba(20,0,0,0.6); border:2px solid rgba(255,255,255,0.8);', bossBar);
  bossBarLag = div('position:absolute; inset:0 auto 0 0; width:100%; background:#fff;', track);
  bossBarFill = div('position:absolute; inset:0 auto 0 0; width:100%; background:linear-gradient(#ff5a5a,#c01818); transition:width 0.15s ease-out;', track);

  chasedWarn = div(`
    position:absolute; top:${BAR_TOP}px; left:50%; translate:-50% 0; display:none; white-space:nowrap;
    color:#ff4d4d; font-size:26px; font-weight:900; text-shadow:0 1px 4px rgba(0,0,0,0.9);`, root);
  chasedWarn.id = 'boss-chase-warning';
  chasedWarn.textContent = '! 나를 노려요!';

  downed.id = 'round-downed'; // 건물 붕괴 경고 문구가 이 상자를 피해 위로 올라가도록 찾는 데 쓴다
  downedTitle = div('font-size:26px; font-weight:bold;', downed);
  div('margin-top:6px; font-size:16px; opacity:0.9;', downed).textContent = '(친구가 옆에 오면 바로 일어나요)';
};

const render = () => {
  if (!root || !state) return;
  const phase = state.phase as Phase;

  // 상단 배지
  if (phase === 'fighting') {
    badge.textContent = bossName ? `라운드 ${state.round} · ${bossName}` : `라운드 ${state.round}`;
    badge.style.display = 'block';
  } else if (phase === 'waiting' || phase === 'break') {
    badge.textContent = `다음 보스까지 ${secondsLeft(state.phaseEndsAt)}초 · 라운드 ${state.round}`;
    badge.style.display = 'block';
  } else {
    badge.style.display = 'none';
  }

  // 중앙 배너
  if (phase === 'victory') {
    bannerTitle.textContent = `★ 라운드 ${state.round} 클리어! ★`;
    bannerTitle.style.color = '#FFD93D';
    bannerSub.textContent = `최고 기록 라운드 ${state.best}`;
    banner.style.display = 'block';
  } else if (phase === 'defeat') {
    bannerTitle.textContent = '모두 쓰러졌어요…';
    bannerTitle.style.color = '#FF6B6B';
    bannerSub.textContent = `라운드 ${state.round} 다시 도전!`;
    banner.style.display = 'block';
  } else {
    banner.style.display = 'none';
  }

  // 쓰러짐 안내 (전투 중에만)
  if (phase === 'fighting' && downedRespawnAt > 0) {
    downedTitle.textContent = `쓰러졌어요 — ${secondsLeft(downedRespawnAt)}초 후 부활`;
    downed.style.display = 'block';
  } else {
    downed.style.display = 'none';
  }
};

const ensureTimer = () => {
  if (timer === null) timer = window.setInterval(render, 250);
};

export function setRoundState(s: RoundState): void {
  ensureDom();
  ensureTimer();
  clockOffset = s.serverNow - Date.now();
  const prev = state?.phase;
  state = s;
  if (prev && prev !== s.phase) {
    if (s.phase === 'victory') soundManager.playImpact();
    else if (s.phase === 'defeat') soundManager.playDeath();
  }
  if (s.phase !== 'fighting') downedRespawnAt = 0;
  render();
}

/** 보스 생명력 게이지를 보이고 값을 바꾼다. 줄면 하얀 잔상이 뒤따르고, 늘면(회복) 같이 늘어난다 */
export function setBossHp(hp: number, maxHp: number, name?: string): void {
  ensureDom();
  if (name !== undefined) bossBarName.textContent = name || '보스';
  else if (!bossBarName.textContent) bossBarName.textContent = bossName || '보스';
  const max = Math.max(1, maxHp);
  const cur = Math.min(max, Math.max(0, hp));
  const pct = `${(cur / max) * 100}%`;
  bossBarNum.textContent = `${Math.ceil(cur)} / ${max}`;
  bossBarFill.style.width = pct;
  if (bossBarHp < 0 || cur >= bossBarHp) {
    bossBarLag.style.transition = 'none';   // 처음·회복: 잔상도 바로 맞춘다
  } else {
    bossBarLag.style.transition = 'width 0.6s ease-out 0.35s';
  }
  bossBarLag.style.width = pct;
  bossBarHp = cur;
  bossBarOn = true; // 실제로 보이는 건 placeBossHp가 정한다
}

const ALERT_LINE_PX = 30;

/** 왼쪽 파티 목록의 오른쪽 끝과 오른쪽 조작 안내의 왼쪽 끝. 안 보이면 화면 끝 */
const sidePanelLimits = (): { left: number; right: number } => {
  const party = document.getElementById('party-ui-container')?.getBoundingClientRect();
  const hint = document.getElementById('controls-hint')?.getBoundingClientRect();
  return {
    left: party && party.width > 0 ? party.right : 0,
    right: hint && hint.width > 0 ? hint.left : window.innerWidth,
  };
};

export const bossBarBottom = (): number | null => barBottom;

/** 화면 아래쪽에서 가리면 안 되는 곳의 윗끝: 쓰러짐 상자가 보이면 그 위, 아니면 화면 끝 */
export const bottomLimit = (): number =>
  root && downed.style.display !== 'none' ? downed.getBoundingClientRect().top : window.innerHeight;

/**
 * 막대를 보스 머리 위에 놓는다 (위치 규칙은 bossBarPlace.ts). null이면(너무 멂·모델 없음) 다 숨긴다.
 * 보스가 화면 밖에서 나를 쫓고 있으면 막대 대신 경고를 띄운다.
 */
export function placeBossHp(view: { head: NdcPoint; body: NdcPoint; bodyHalf: number; scale: number } | null): void {
  if (!root) return;
  let spot: { x: number; y: number } | null = null;
  if (bossBarOn && view) {
    bossBar.style.display = 'block'; // 보여야 높이를 잴 수 있다
    spot = placeBar({
      ...view,
      screen: { width: window.innerWidth, height: window.innerHeight },
      bar: { width: bossBar.offsetWidth * view.scale, height: bossBar.offsetHeight * view.scale },
      limits: sidePanelLimits(),
    });
  }
  // ?/! 줄이 곧 생기면 배지 아래에 붙은 막대는 그만큼 아래로 늘어난다
  const alertRoom = bossBarAlert.textContent ? 0 : ALERT_LINE_PX;
  barBottom = view && spot ? Math.max(spot.y, BAR_TOP + (bossBar.offsetHeight + alertRoom) * view.scale) : null;
  chasedWarn.style.display = bossBarOn && view && !spot && chasingMe ? 'block' : 'none';
  if (!view || !spot) { bossBar.style.display = 'none'; return; }
  bossBar.style.transform = `translate(${Math.round(spot.x - 110)}px, ${Math.round(spot.y)}px) translate(0,-100%) scale(${view.scale.toFixed(3)})`;
}

export const isBossHpOn = (): boolean => bossBarOn;

/** 보스가 지금 뭘 하는지 막대 위에 표시한다. 초당 여러 번 불려도 된다 */
export function setBossAlert(state: BossState, targetName: string | null, targetIsMe: boolean): void {
  ensureDom();
  chasingMe = state === 'chase' && targetIsMe;
  let text = '';
  let color = '';
  if (state === 'suspicious') { text = '?'; color = '#ffd93d'; }
  else if (state === 'chase') {
    text = targetIsMe ? '! 나를 노려요!' : targetName ? `! ${targetName}` : '!';
    color = '#ff4d4d';
  } else if (state === 'flee') { text = '도망 중'; color = '#6ec6ff'; }
  if (bossBarAlert.textContent !== text) bossBarAlert.textContent = text;
  bossBarAlert.style.color = color;
}

export function setBossHealing(on: boolean): void {
  ensureDom();
  bossBarHeal.style.display = on ? 'inline' : 'none';
}

export function hideBossHp(): void {
  bossBarHp = -1;
  bossBarOn = false;
  chasingMe = false;
  barBottom = null;
  if (!root) return;
  chasedWarn.style.display = 'none';
  bossBar.style.display = 'none';
  bossBarAlert.textContent = '';
  bossBarHeal.style.display = 'none';
}

export function setBossName(name: string): void {
  bossName = name;
  render();
}

export function showDowned(respawnAt: number, serverNowAtSend: number): void {
  ensureDom();
  clockOffset = serverNowAtSend - Date.now();
  downedRespawnAt = respawnAt;
  render();
}

export function hideDowned(): void {
  downedRespawnAt = 0;
  render();
}

/** 맵을 새로 들어갈 때 이전 맵의 라운드 화면을 지운다 (연습장은 ROUND_STATE가 오지 않는다) */
export function resetRoundHUD(): void {
  state = null;
  bossName = '';
  downedRespawnAt = 0;
  hideBossHp();
  if (timer !== null) { clearInterval(timer); timer = null; }
  if (root) {
    badge.style.display = 'none';
    banner.style.display = 'none';
    downed.style.display = 'none';
  }
}
