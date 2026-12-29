export const initPartyUI = () => {
  const container = document.createElement('div');
  container.id = 'party-ui-container';
  container.style.cssText = `
    position: fixed;
    top: 60px;
    left: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    z-index: 1000;
    pointer-events: none;
  `;
  container.style.transformOrigin = 'top left';
  document.body.appendChild(container);
  window.addEventListener('resize', fitParty);
};

// 파티 목록이 아래 채팅창(왼쪽 아래)과 겹치지 않게, 남는 높이에 맞춰 줄인다.
// 멤버가 많아 절반 크기로도 안 들어가면 넘치는 아래쪽 멤버는 가린다 (내 줄은 맨 위라 항상 보인다).
const PARTY_TOP = 60;
const PARTY_GAP = 8;
const PARTY_MIN_SCALE = 0.5;
const PARTY_ROW_GAP = 12; // 컨테이너의 gap과 같은 값
const MORE_ID = 'party-more';
export const fitParty = (): void => {
  const container = document.getElementById('party-ui-container');
  if (!container) return;
  document.getElementById(MORE_ID)?.remove();
  const members = Array.from(container.children) as HTMLElement[];
  members.forEach((m) => { m.style.display = 'flex'; }); // 멤버 줄의 원래 display
  container.style.transform = '';
  container.style.maxHeight = '';
  container.style.overflow = '';
  const chat = document.getElementById('chat-container');
  const chatRect = chat?.getBoundingClientRect();
  const limit = chatRect && chatRect.height > 0 ? chatRect.top - PARTY_GAP : window.innerHeight - PARTY_GAP;
  const avail = Math.max(0, limit - PARTY_TOP);
  const natural = container.scrollHeight;
  if (natural <= avail || natural === 0) return;
  const scale = Math.max(PARTY_MIN_SCALE, avail / natural);
  container.style.transform = `scale(${scale})`;
  const room = avail / scale; // 줄이기 전 기준으로 쓸 수 있는 높이
  if (natural <= room) return;

  // 0.5배로도 안 들어가면 행 단위로 숨기고 마지막에 "+N명"을 둔다 (반쪽 행이 보이지 않게)
  const MORE_H = 28;
  const heights = members.map((m) => m.offsetHeight);
  let keep = 0;
  let used = 0;
  for (let k = 0; k < heights.length; k++) {
    const next = used + (k > 0 ? PARTY_ROW_GAP : 0) + heights[k];
    const hidden = heights.length - (k + 1);
    const need = next + (hidden > 0 ? PARTY_ROW_GAP + MORE_H : 0);
    if (need > room && k > 0) break; // 내 줄(맨 위)은 항상 남긴다
    keep = k + 1;
    used = next;
  }
  members.forEach((m, i) => { if (i >= keep) m.style.display = 'none'; });
  const more = document.createElement('div');
  more.id = MORE_ID;
  more.textContent = `+${members.length - keep}명`;
  more.style.cssText = `height:${MORE_H}px; line-height:${MORE_H}px; width:240px; text-align:center; color:#fce8a4; font:700 14px sans-serif; text-shadow:1px 1px 3px #000; background:rgba(30,30,35,0.75); border-radius:14px;`;
  container.appendChild(more);
  container.style.overflow = 'hidden';
};

export const addPartyMember = (id: string, name: string, hp: number, avatarUrl: string) => {
  const container = document.getElementById('party-ui-container');
  if (!container || document.getElementById(`party-member-${id}`)) return;

  const memberDiv = document.createElement('div');
  memberDiv.id = `party-member-${id}`;
  memberDiv.style.cssText = `
    display: flex;
    align-items: center;
    background: rgba(30, 30, 35, 0.75);
    padding: 6px;
    border-radius: 30px 10px 10px 30px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 2px 4px 10px rgba(0,0,0,0.5);
    width: 240px;
    position: relative;
    backdrop-filter: blur(4px);
  `;

  memberDiv.innerHTML = `
    <div style="
      width: 48px;
      height: 48px;
      border-radius: 50%;
      border: 3px solid #edc531;
      background: #ccc url('${avatarUrl}') center/cover no-repeat;
      flex-shrink: 0;
      box-shadow: inset 0 0 8px rgba(0,0,0,0.6), 0 0 5px rgba(0,0,0,0.8);
      position: relative;
    ">
    </div>
    <div style="margin-left: 12px; flex-grow: 1; display: flex; flex-direction: column; justify-content: center; padding-right: 8px;">
      <div style="
        font-family: 'Inter', sans-serif;
        font-size: 15px;
        font-weight: 700;
        color: #fce8a4;
        text-shadow: 1px 1px 3px #000;
        margin-bottom: 5px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      ">${name}</div>
      <div style="
        width: 100%;
        height: 14px;
        background: #222;
        border: 1px solid #111;
        border-radius: 4px;
        box-shadow: inset 0 2px 4px rgba(0,0,0,0.8);
        overflow: hidden;
        position: relative;
      ">
        <div id="party-hp-${id}" style="
          width: ${Math.max(0, Math.min(100, hp))}%;
          height: 100%;
          background: linear-gradient(to bottom, #7ceb88 0%, #4da655 100%);
          transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1), background 0.3s ease;
          border-right: 1px solid rgba(255,255,255,0.4);
        "></div>
      </div>
    </div>
  `;

  // Sort local player to top if desired, or just append
  if (id === 'local') {
    container.insertBefore(memberDiv, container.firstChild);
  } else {
    container.appendChild(memberDiv);
  }
  fitParty();
};

export const updatePartyMemberHP = (id: string, hp: number) => {
  const hpBar = document.getElementById(`party-hp-${id}`);
  if (hpBar) {
    const validHp = Math.max(0, Math.min(100, hp));
    hpBar.style.width = `${validHp}%`;
    if (validHp < 30) {
      hpBar.style.background = 'linear-gradient(to bottom, #ff6b6b 0%, #cc0000 100%)';
    } else if (validHp < 60) {
      hpBar.style.background = 'linear-gradient(to bottom, #ffea75 0%, #cca300 100%)';
    } else {
      hpBar.style.background = 'linear-gradient(to bottom, #7ceb88 0%, #4da655 100%)';
    }
  }
};

export const removePartyMember = (id: string) => {
  const memberDiv = document.getElementById(`party-member-${id}`);
  if (memberDiv) memberDiv.remove();
  fitParty();
};

export const clearParty = () => {
  const container = document.getElementById('party-ui-container');
  if (container) container.innerHTML = '';
  fitParty();
};
