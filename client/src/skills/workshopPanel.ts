import { MOTIONS_BY_SHAPE, POINT_BUDGET, pointsUsed, validateSkillDef } from './rules';
import type { Effect, Motion, Shape, Size, SkillDef, SkillStats } from './rules';
import { createSkill, deleteSkill, loadLibrary, updateSkill } from './library';
import type { SkillRecord } from './library';
import { getSlots, setDraft, setSlot } from './loadout';

// 연습장 아래쪽 스킬 편집 패널 (만들기 / 도서관)
// 위치: 오른쪽 아래. 오른쪽 위 조작 안내(높이 약 300px)와 가운데 아래 스킬 슬롯·채팅 입력을 가리지 않게
// 높이는 화면 높이에서 380px을 뺀 값, 너비는 화면 너비에서 664px을 뺀 값으로 줄인다.

const SHAPE_LABEL: Record<Shape, string> = { ball: '공', zone: '장판' };
const MOTION_LABEL: Record<Motion, string> = { straight: '직진', homing: '유도', burst: '폭발' };
const EFFECT_LABEL: Record<Effect, string> = { damage: '데미지', heal: '회복', slow: '둔화', knockback: '넉백' };
const SIZE_LABEL: Record<Size, string> = { small: '작게', normal: '보통', large: '크게' };
const STAT_LABEL: Record<keyof SkillStats, string> = { power: '세기', speed: '속도', range: '범위', cooldown: '쿨타임↓' };
const STAT_KEYS: (keyof SkillStats)[] = ['power', 'speed', 'range', 'cooldown'];
const NAME_MAX = 12;
const DEFAULT_NAME = '내 스킬';

const defaultDef = (): SkillDef => ({
  name: DEFAULT_NAME,
  shape: 'ball',
  motion: 'straight',
  effect: 'damage',
  color: '#ff5a1f',
  size: 'normal',
  stats: { power: 40, speed: 30, range: 20, cooldown: 10 },
});

const errorMessage = (code: string): string => {
  if (code === 'limit') return '스킬은 20개까지 만들 수 있어요';
  if (code === 'library_full') return '도서관이 가득 찼어요. 게임 주인에게 알려주세요';
  if (code === 'banned_word') return '사용할 수 없는 단어가 들어 있어요';
  return `저장하지 못했어요 (${code})`;
};

const cloneDef = (d: SkillDef): SkillDef => ({ ...d, stats: { ...d.stats } });

let initialized = false;

export const initWorkshopPanel = (playerName: string): void => {
  if (initialized) return;
  initialized = true;

  let def: SkillDef = defaultDef();
  let editingId: number | null = null; // 내 스킬을 고치는 중이면 그 id
  let editingName = '';
  let message = '';
  let messageIsError = false;
  let equipOpenId: number | null = null;

  const publishDraft = () => {
    setDraft({ ...cloneDef(def), name: def.name.trim() || DEFAULT_NAME });
  };

  // ─── 껍데기 ───
  const root = document.createElement('div');
  root.id = 'workshop-panel';
  root.style.cssText = `
    position:fixed; right:12px; bottom:12px; width:min(380px, max(300px, calc(100vw - 664px)));
    background:rgba(20,20,34,0.92); color:#eee; border-radius:12px; z-index:60;
    font-family:sans-serif; font-size:13px; box-shadow:0 4px 20px rgba(0,0,0,0.5);
  `;
  // 패널 위 입력이 게임(이동·기 모으기·시전)으로 새지 않게 막는다
  for (const type of ['keydown', 'mousedown', 'wheel']) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;gap:6px;padding:8px 10px;';
  const title = document.createElement('div');
  title.textContent = '🛠 스킬 공방';
  title.style.cssText = 'font-weight:bold;flex:1;';
  const foldBtn = document.createElement('button');
  const lobbyBtn = document.createElement('button');
  lobbyBtn.textContent = '로비로';
  lobbyBtn.addEventListener('click', () => location.reload());
  header.append(title, lobbyBtn, foldBtn);

  const body = document.createElement('div');
  body.style.cssText = 'padding:0 10px 10px;max-height:clamp(160px, calc(100vh - 380px), 440px);overflow-y:auto;';

  const tabs = document.createElement('div');
  tabs.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';
  const makeTabBtn = document.createElement('button');
  makeTabBtn.textContent = '만들기';
  const libTabBtn = document.createElement('button');
  libTabBtn.textContent = '📚 도서관';
  tabs.append(makeTabBtn, libTabBtn);

  const makeView = document.createElement('div');
  const libView = document.createElement('div');
  body.append(tabs, makeView, libView);
  root.append(header, body);
  document.body.appendChild(root);

  const styleBtn = (b: HTMLElement, active = false) => {
    b.style.cssText = `
      padding:4px 9px;border-radius:14px;border:1px solid ${active ? '#ffd93d' : '#555'};
      background:${active ? '#4a4320' : '#2c2c40'};color:#eee;cursor:pointer;font-size:12px;
    `;
  };
  const blurAfter = (b: HTMLElement, fn: () => void) => {
    b.addEventListener('click', () => { fn(); (document.activeElement as HTMLElement | null)?.blur?.(); });
  };

  // ─── 만들기 ───
  const statusLine = document.createElement('div');
  statusLine.style.cssText = 'color:#9fd;margin-bottom:6px;';

  const section = (label: string): { row: HTMLDivElement; chips: HTMLDivElement } => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap;';
    const l = document.createElement('div');
    l.textContent = label;
    l.style.cssText = 'width:46px;color:#aaa;';
    const chips = document.createElement('div');
    chips.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;';
    row.append(l, chips);
    makeView.appendChild(row);
    return { row, chips };
  };

  makeView.appendChild(statusLine);
  const shapeSec = section('모양');
  const motionSec = section('움직임');
  const effectSec = section('효과');

  const shapeBtns = new Map<Shape, HTMLButtonElement>();
  (Object.keys(SHAPE_LABEL) as Shape[]).forEach((s) => {
    const b = document.createElement('button');
    b.textContent = SHAPE_LABEL[s];
    blurAfter(b, () => {
      def.shape = s;
      if (!MOTIONS_BY_SHAPE[s].includes(def.motion)) def.motion = MOTIONS_BY_SHAPE[s][0];
      changed();
    });
    shapeBtns.set(s, b);
    shapeSec.chips.appendChild(b);
  });

  const motionBtns = new Map<Motion, HTMLButtonElement>();
  (Object.keys(MOTION_LABEL) as Motion[]).forEach((m) => {
    const b = document.createElement('button');
    b.textContent = MOTION_LABEL[m];
    blurAfter(b, () => { def.motion = m; changed(); });
    motionBtns.set(m, b);
    motionSec.chips.appendChild(b);
  });

  const effectBtns = new Map<Effect, HTMLButtonElement>();
  (Object.keys(EFFECT_LABEL) as Effect[]).forEach((e) => {
    const b = document.createElement('button');
    b.textContent = EFFECT_LABEL[e];
    blurAfter(b, () => { def.effect = e; changed(); });
    effectBtns.set(e, b);
    effectSec.chips.appendChild(b);
  });

  const sliders = new Map<keyof SkillStats, { input: HTMLInputElement; val: HTMLSpanElement }>();
  for (const k of STAT_KEYS) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;';
    const l = document.createElement('div');
    l.textContent = STAT_LABEL[k];
    l.style.cssText = 'width:46px;color:#aaa;';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = String(POINT_BUDGET);
    input.step = '1';
    input.style.cssText = 'flex:1;';
    const val = document.createElement('span');
    val.style.cssText = 'width:26px;text-align:right;';
    input.addEventListener('input', () => {
      const others = pointsUsed(def.stats) - def.stats[k];
      const v = Math.max(0, Math.min(Number(input.value), POINT_BUDGET - others));
      def.stats[k] = v;
      changed();
    });
    input.addEventListener('change', () => input.blur());
    row.append(l, input, val);
    makeView.appendChild(row);
    sliders.set(k, { input, val });
  }
  const usedLine = document.createElement('div');
  usedLine.style.cssText = 'text-align:right;margin:0 0 8px;color:#ffd93d;';
  makeView.appendChild(usedLine);

  const nameRow = document.createElement('div');
  nameRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:6px;';
  const nameLabel = document.createElement('div');
  nameLabel.textContent = '이름';
  nameLabel.style.cssText = 'width:46px;color:#aaa;';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.maxLength = NAME_MAX;
  nameInput.style.cssText = 'flex:1;min-width:0;padding:3px 6px;border-radius:6px;border:1px solid #555;background:#111;color:#eee;';
  nameInput.addEventListener('input', () => { def.name = nameInput.value; changed(false); });
  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.style.cssText = 'width:34px;height:26px;padding:0;border:none;background:none;';
  colorInput.addEventListener('input', () => { def.color = colorInput.value; changed(false); });
  colorInput.addEventListener('change', () => colorInput.blur());
  nameRow.append(nameLabel, nameInput, colorInput);
  makeView.appendChild(nameRow);

  const sizeSec = section('크기');
  const sizeBtns = new Map<Size, HTMLButtonElement>();
  (Object.keys(SIZE_LABEL) as Size[]).forEach((s) => {
    const b = document.createElement('button');
    b.textContent = SIZE_LABEL[s];
    blurAfter(b, () => { def.size = s; changed(); });
    sizeBtns.set(s, b);
    sizeSec.chips.appendChild(b);
  });

  const saveRow = document.createElement('div');
  saveRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:8px;';
  const saveBtn = document.createElement('button');
  saveBtn.textContent = '저장';
  const msgEl = document.createElement('div');
  msgEl.style.cssText = 'flex:1;';
  saveRow.append(saveBtn, msgEl);
  makeView.appendChild(saveRow);

  blurAfter(saveBtn, () => { void save(); });

  const setMessage = (text: string, isError: boolean) => {
    message = text;
    messageIsError = isError;
    msgEl.textContent = message;
    msgEl.style.color = isError ? '#ff8a80' : '#9fd';
  };

  const save = async () => {
    def.name = nameInput.value; // 입력 이벤트 없이 값이 바뀐 경우(자동 입력 등)에도 화면의 이름으로 저장한다
    const check = validateSkillDef(def);
    if (!check.ok) {
      setMessage('이름과 부품을 확인해 주세요', true);
      return;
    }
    saveBtn.disabled = true;
    try {
      if (editingId !== null) {
        const rec = await updateSkill(editingId, check.def);
        editingName = rec.name;
        setMessage('수정했어요', false);
      } else {
        const rec = await createSkill(check.def, playerName);
        editingId = rec.id; // 이제 내 스킬을 고치는 중 → 다음 저장은 수정
        editingName = rec.name;
        setMessage('저장했어요', false);
      }
      renderMake();
      void refreshLibrary();
    } catch (err) {
      setMessage(errorMessage(err instanceof Error ? err.message : String(err)), true);
    } finally {
      saveBtn.disabled = false;
    }
  };

  const changed = (full = true) => {
    publishDraft();
    if (full) renderMake();
    else renderUsed();
  };

  const renderUsed = () => {
    const used = pointsUsed(def.stats);
    usedLine.textContent = `사용 ${used}/${POINT_BUDGET}`;
  };

  const renderMake = () => {
    statusLine.textContent = editingId !== null ? `"${editingName}" 고치는 중` : '새 스킬';
    for (const [s, b] of shapeBtns) styleBtn(b, def.shape === s);
    for (const [m, b] of motionBtns) {
      const allowed = MOTIONS_BY_SHAPE[def.shape].includes(m);
      b.style.display = allowed ? '' : 'none';
      styleBtn(b, def.motion === m);
      if (!allowed) b.style.display = 'none';
    }
    for (const [e, b] of effectBtns) styleBtn(b, def.effect === e);
    for (const [s, b] of sizeBtns) styleBtn(b, def.size === s);
    for (const k of STAT_KEYS) {
      const sl = sliders.get(k)!;
      sl.input.value = String(def.stats[k]);
      sl.val.textContent = String(def.stats[k]);
    }
    if (nameInput.value !== def.name) nameInput.value = def.name;
    if (colorInput.value !== def.color) colorInput.value = def.color;
    renderUsed();
    msgEl.textContent = message;
    msgEl.style.color = messageIsError ? '#ff8a80' : '#9fd';
    [saveBtn].forEach((b) => styleBtn(b, true));
  };

  // 부품을 불러와 편집기에 채운다
  const loadIntoEditor = (rec: SkillRecord, mode: 'try' | 'edit' | 'copy') => {
    def = cloneDef({
      name: rec.name, shape: rec.shape, motion: rec.motion, effect: rec.effect,
      color: rec.color, size: rec.size, stats: rec.stats,
    });
    if (mode === 'edit') {
      editingId = rec.id;
      editingName = rec.name;
    } else {
      editingId = null; // 써보기·복사 → 저장하면 새 스킬
      editingName = '';
    }
    setMessage('', false);
    publishDraft();
    renderMake();
    switchTab('make');
  };

  // ─── 도서관 ───
  const libMsg = document.createElement('div');
  libMsg.style.cssText = 'color:#ff8a80;margin-bottom:6px;';
  const libList = document.createElement('div');
  libView.append(libMsg, libList);
  let records: SkillRecord[] = [];

  const mkBtn = (text: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = text;
    styleBtn(b);
    blurAfter(b, fn);
    return b;
  };

  const renderLibrary = () => {
    libList.textContent = '';
    if (records.length === 0) {
      libList.textContent = '아직 스킬이 없어요';
      return;
    }
    const slots = getSlots();
    for (const rec of records) {
      const row = document.createElement('div');
      row.style.cssText = 'border:1px solid #444;border-left:5px solid ' + rec.color + ';border-radius:8px;padding:6px 8px;margin-bottom:6px;';
      const top = document.createElement('div');
      const nm = document.createElement('b');
      nm.textContent = rec.name;
      const by = document.createElement('span');
      by.textContent = `  만든 사람: ${rec.creatorName}`;
      by.style.color = '#aaa';
      top.append(nm, by);
      const sum = document.createElement('div');
      sum.textContent = `${SHAPE_LABEL[rec.shape]} · ${MOTION_LABEL[rec.motion]} · ${EFFECT_LABEL[rec.effect]} · ${SIZE_LABEL[rec.size]}`;
      sum.style.cssText = 'color:#bbb;margin:2px 0 4px;';
      const btns = document.createElement('div');
      btns.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;align-items:center;';
      btns.append(
        mkBtn('써보기', () => loadIntoEditor(rec, 'try')),
        mkBtn('장착▾', () => { equipOpenId = equipOpenId === rec.id ? null : rec.id; renderLibrary(); }),
        mkBtn('복사해서 고치기', () => loadIntoEditor(rec, 'copy')),
      );
      if (equipOpenId === rec.id) {
        for (let i = 0; i < 3; i++) {
          const label = `${i + 1}번${slots[i] === rec.id ? ' ✓' : ''}`;
          btns.appendChild(mkBtn(label, () => {
            setSlot(i as 0 | 1 | 2, rec.id);
            equipOpenId = null;
            renderLibrary();
          }));
        }
      }
      if (rec.isMine) {
        btns.append(
          mkBtn('수정', () => loadIntoEditor(rec, 'edit')),
          mkBtn('삭제', () => {
            if (!confirm(`"${rec.name}" 스킬을 삭제할까요?`)) return;
            void (async () => {
              try {
                await deleteSkill(rec.id);
                getSlots().forEach((id, i) => { if (id === rec.id) setSlot(i as 0 | 1 | 2, null); });
                if (editingId === rec.id) { editingId = null; editingName = ''; renderMake(); }
                libMsg.textContent = '';
              } catch (err) {
                libMsg.textContent = `삭제하지 못했어요 (${err instanceof Error ? err.message : String(err)})`;
              }
              await refreshLibrary();
            })();
          }),
        );
      }
      row.append(top, sum, btns);
      libList.appendChild(row);
    }
  };

  const refreshLibrary = async () => {
    try {
      records = await loadLibrary();
      libMsg.textContent = '';
    } catch {
      libMsg.textContent = '도서관을 불러오지 못했어요';
    }
    renderLibrary();
  };

  // ─── 탭 / 접기 ───
  const switchTab = (t: 'make' | 'library') => {
    makeView.style.display = t === 'make' ? '' : 'none';
    libView.style.display = t === 'library' ? '' : 'none';
    styleBtn(makeTabBtn, t === 'make');
    styleBtn(libTabBtn, t === 'library');
    if (t === 'library') void refreshLibrary();
  };
  blurAfter(makeTabBtn, () => switchTab('make'));
  blurAfter(libTabBtn, () => switchTab('library'));

  let folded = false;
  const applyFold = () => {
    body.style.display = folded ? 'none' : '';
    foldBtn.textContent = folded ? '펴기' : '접기';
  };
  blurAfter(foldBtn, () => { folded = !folded; applyFold(); });
  styleBtn(foldBtn);
  styleBtn(lobbyBtn);

  applyFold();
  publishDraft(); // 열자마자 1키가 동작하도록
  renderMake();
  switchTab('make');
};
