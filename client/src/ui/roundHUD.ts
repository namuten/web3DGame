// 협동 보스 라운드 HUD: 상단 배지, 중앙 승리/패배 배너, 쓰러짐 카운트다운.
// 서버 이벤트: ROUND_STATE, PLAYER_DOWNED (docs/game-design.md 4-6절)
import { soundManager } from '../audio/soundManager';

type Phase = 'waiting' | 'fighting' | 'victory' | 'defeat' | 'break';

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

let state: RoundState | null = null;
let clockOffset = 0;          // 서버시각 - 내 시각
let bossName = '';
let downedRespawnAt = 0;      // 서버 시각 기준, 0이면 안 쓰러짐
let timer: number | null = null;

const serverNow = () => Date.now() + clockOffset;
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
  if (timer !== null) { clearInterval(timer); timer = null; }
  if (root) {
    badge.style.display = 'none';
    banner.style.display = 'none';
    downed.style.display = 'none';
  }
}
