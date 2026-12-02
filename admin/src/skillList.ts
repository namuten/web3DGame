import { SkillRecord, SkillDef, SkillStats, adminDeleteSkill, adminUpdateSkill } from './skillApi';

const STAT_KEYS: { key: keyof SkillStats; label: string }[] = [
  { key: 'power', label: '위력' },
  { key: 'speed', label: '속도' },
  { key: 'range', label: '사거리' },
  { key: 'cooldown', label: '쿨타임' },
];
const BUDGET = 100;

const el = (tag: string, className = '', text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

const renderStatEditor = (skill: SkillRecord, onChanged: () => void): HTMLElement => {
  const wrap = el('div', 'flex flex-wrap items-center gap-3 mt-3');
  const inputs: Partial<Record<keyof SkillStats, HTMLInputElement>> = {};
  const sumEl = el('span', 'text-xs font-bold text-on-surface-variant');
  const saveBtn = el('button', 'px-4 py-1.5 bg-primary text-on-primary rounded-full text-xs font-bold disabled:opacity-40', '저장') as HTMLButtonElement;
  const errEl = el('span', 'text-xs text-red-600');

  const readStats = (): SkillStats => {
    const s = {} as SkillStats;
    for (const { key } of STAT_KEYS) s[key] = Number(inputs[key]!.value);
    return s;
  };
  const refresh = () => {
    const s = readStats();
    const sum = STAT_KEYS.reduce((a, { key }) => a + s[key], 0);
    const valid = STAT_KEYS.every(({ key }) => Number.isFinite(s[key]) && s[key] >= 0 && s[key] <= BUDGET);
    sumEl.textContent = `합계 ${sum} / ${BUDGET}`;
    sumEl.classList.toggle('text-red-600', sum > BUDGET);
    saveBtn.disabled = sum > BUDGET || !valid;
  };

  for (const { key, label } of STAT_KEYS) {
    const lab = el('label', 'flex items-center gap-1 text-xs font-semibold text-on-surface-variant');
    lab.appendChild(el('span', '', label));
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = String(BUDGET);
    input.step = '1';
    input.value = String(skill.stats[key]);
    input.className = 'w-16 px-2 py-1 rounded border border-primary/20 text-sm';
    input.addEventListener('input', refresh);
    inputs[key] = input;
    lab.appendChild(input);
    wrap.appendChild(lab);
  }
  wrap.appendChild(sumEl);
  wrap.appendChild(saveBtn);
  wrap.appendChild(errEl);

  saveBtn.addEventListener('click', async () => {
    errEl.textContent = '';
    saveBtn.disabled = true;
    const def: SkillDef = {
      name: skill.name, shape: skill.shape, motion: skill.motion, effect: skill.effect,
      color: skill.color, size: skill.size, stats: readStats(),
    };
    try {
      await adminUpdateSkill(skill.id, def);
      onChanged();
    } catch (e: any) {
      errEl.textContent = e.message;
      refresh();
    }
  });

  refresh();
  return wrap;
};

export const renderSkillList = (
  container: HTMLElement,
  skills: SkillRecord[],
  onChanged: () => void,
): void => {
  container.replaceChildren();

  if (skills.length === 0) {
    container.appendChild(el('p', 'text-sm text-on-surface-variant/60 p-4', '등록된 스킬이 없습니다'));
    return;
  }

  for (const skill of skills) {
    const card = el('div', 'bg-surface-container-lowest rounded-xl shadow-sm border border-white p-4 mb-3');

    const head = el('div', 'flex items-center justify-between gap-3');
    const title = el('div', 'flex items-center gap-2 min-w-0');
    title.appendChild(el('span', 'font-headline font-bold text-on-surface truncate', skill.name));
    if (skill.isDefault) {
      title.appendChild(el('span', 'px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold', '기본'));
    }
    head.appendChild(title);

    const delBtn = el('button', 'px-3 py-1.5 rounded-full text-xs font-bold text-red-600 hover:bg-red-50', '삭제') as HTMLButtonElement;
    delBtn.addEventListener('click', async () => {
      if (!confirm('정말 삭제할까요? "' + skill.name + '"')) return;
      delBtn.disabled = true;
      try {
        await adminDeleteSkill(skill.id);
        onChanged();
      } catch (e: any) {
        alert('삭제 실패: ' + e.message);
        delBtn.disabled = false;
      }
    });
    head.appendChild(delBtn);
    card.appendChild(head);

    const meta = `${skill.creatorName} · ${skill.shape} / ${skill.motion} / ${skill.effect} · ${new Date(skill.createdAt).toLocaleDateString('ko-KR')}`;
    card.appendChild(el('p', 'text-xs text-on-surface-variant mt-1', meta));

    if (skill.isDefault) card.appendChild(renderStatEditor(skill, onChanged));
    container.appendChild(card);
  }
};
