import type { SkillDef } from './rules';

const SLOTS_KEY = 'skillSlots';
const SLOT_COUNT = 3;

type Slots = (number | null)[];

const loadSlots = (): Slots => {
  const slots: Slots = new Array(SLOT_COUNT).fill(null);
  try {
    const parsed = JSON.parse(localStorage.getItem(SLOTS_KEY) || 'null');
    if (Array.isArray(parsed)) {
      for (let i = 0; i < SLOT_COUNT; i++) {
        const v = parsed[i];
        if (typeof v === 'number' && Number.isInteger(v) && v > 0) slots[i] = v;
      }
    }
  } catch { /* bad JSON → defaults */ }
  return slots;
};

let slots: Slots = loadSlots();
let draft: SkillDef | null = null;
const cooldownUntil = new Map<number | 'draft', number>();
const listeners: Array<() => void> = [];

const persist = () => {
  try { localStorage.setItem(SLOTS_KEY, JSON.stringify(slots)); } catch { /* ignore */ }
  for (const cb of listeners) cb();
};

export const getSlots = (): (number | null)[] => slots.slice();

export const setSlot = (i: 0 | 1 | 2, id: number | null) => {
  slots[i] = id;
  persist();
};

export const pruneMissing = (validIds: Set<number>) => {
  let changed = false;
  slots = slots.map(id => {
    if (id !== null && !validIds.has(id)) { changed = true; return null; }
    return id;
  });
  if (changed) persist();
};

export const startCooldown = (skillId: number | 'draft', ms: number) => {
  cooldownUntil.set(skillId, Date.now() + ms);
};

export const getCooldownRemaining = (i: number): number => {
  const id = slots[i];
  if (id === null || id === undefined) return 0;
  const until = cooldownUntil.get(id);
  return until ? Math.max(0, until - Date.now()) : 0;
};

export const getDraftCooldownRemaining = (): number => {
  const until = cooldownUntil.get('draft');
  return until ? Math.max(0, until - Date.now()) : 0;
};

export const getDraft = (): SkillDef | null => draft;
export const setDraft = (def: SkillDef | null) => { draft = def; };

export const onSlotsChanged = (cb: () => void) => { listeners.push(cb); };
