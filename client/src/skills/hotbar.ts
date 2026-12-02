import { deriveStats } from './rules';
import type { SkillDef } from './rules';
import { getSkill } from './library';
import { getSlots, getCooldownRemaining, getDraftCooldownRemaining, getDraft, onSlotsChanged } from './loadout';
import { currentMapConfig } from '../game/world';

// 화면 아래 가운데 스킬 칸 3개 (번호, 스킬 이름, 쿨타임 오버레이)
interface SlotView {
  root: HTMLDivElement;
  name: HTMLDivElement;
  overlay: HTMLDivElement;
  timer: HTMLDivElement;
  shownName: string;
}

const views: SlotView[] = [];

// 칸 i에 지금 들어 있는 스킬 (연습장 + 초안이면 1번 칸은 초안)
const slotInfo = (i: number): { def: SkillDef | null; label: string; remaining: number } => {
  const draft = getDraft();
  if (i === 0 && currentMapConfig?.isWorkshop && draft) {
    return { def: draft, label: `${draft.name} (초안)`, remaining: getDraftCooldownRemaining() };
  }
  const id = getSlots()[i];
  if (id === null || id === undefined) return { def: null, label: '비어 있음', remaining: 0 };
  const rec = getSkill(id);
  return { def: rec ?? null, label: rec ? rec.name : '...', remaining: getCooldownRemaining(i) };
};

const createSlot = (index: number): SlotView => {
  const root = document.createElement('div');
  root.style.cssText = `
    position:relative; width:84px; height:64px; border-radius:10px; overflow:hidden;
    background:rgba(20,20,30,0.65); border:2px solid rgba(255,255,255,0.25);
    display:flex; align-items:flex-end; justify-content:center; padding:0 4px 6px;
    box-sizing:border-box;
  `;
  const key = document.createElement('div');
  key.textContent = String(index + 1);
  key.style.cssText = 'position:absolute; top:4px; left:7px; font-size:13px; font-weight:bold; color:#ffd93d;';
  const name = document.createElement('div');
  name.style.cssText = `
    font-size:12px; color:#fff; text-align:center; line-height:1.2; max-width:100%;
    overflow:hidden; text-overflow:ellipsis; white-space:nowrap; position:relative; z-index:1;
  `;
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:absolute; left:0; right:0; bottom:0; height:0; background:rgba(0,0,0,0.6);';
  const timer = document.createElement('div');
  timer.style.cssText = `
    position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
    font-size:18px; font-weight:bold; color:#fff; z-index:2;
  `;
  root.append(overlay, key, name, timer);
  return { root, name, overlay, timer, shownName: '' };
};

const render = () => {
  views.forEach((v, i) => {
    const info = slotInfo(i);
    if (info.label !== v.shownName) {
      v.name.textContent = info.label; // 사용자 입력 이름 → textContent (XSS 방지)
      v.shownName = info.label;
    }
    v.root.style.borderColor = info.def ? info.def.color : 'rgba(255,255,255,0.25)';
    const total = info.def ? deriveStats(info.def).cooldownMs : 0;
    if (info.remaining > 0 && total > 0) {
      v.overlay.style.height = `${Math.min(100, (info.remaining / total) * 100)}%`;
      v.timer.textContent = (info.remaining / 1000).toFixed(1);
    } else {
      v.overlay.style.height = '0';
      v.timer.textContent = '';
    }
  });
};

export const initHotbar = (): void => {
  const bar = document.createElement('div');
  bar.id = 'skill-hotbar';
  bar.style.cssText = `
    position:fixed; bottom:66px; left:50%; transform:translateX(-50%);
    display:flex; gap:8px; pointer-events:none; font-family:sans-serif; z-index:50;
  `;
  for (let i = 0; i < 3; i++) {
    const v = createSlot(i);
    views.push(v);
    bar.appendChild(v.root);
  }
  document.body.appendChild(bar);

  onSlotsChanged(render);
  // 쿨타임·이름(도서관 로딩 후)·초안 변경을 반영하기 위해 주기적으로 갱신
  setInterval(render, 100);
  render();
};
