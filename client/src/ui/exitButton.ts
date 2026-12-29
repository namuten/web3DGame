// "나가기" 버튼과 확인 창. 조작 안내 패널(#controls-hint) 맨 아래에 붙는다.
// 확인하면 공방 "로비로"처럼 페이지를 새로고침해 로비로 돌아간다 (서버는 접속이 끊기면 player_left로 정리한다).

let button: HTMLButtonElement | null = null;
let dialog: HTMLDivElement | null = null;
let enabled = false; // 로비에서는 꺼 두고, 맵에 들어가면 main.ts가 켠다 (공방은 자기 "로비로" 버튼이 있어 끈 채로 둔다)

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

const closeDialog = (): void => { if (dialog) dialog.style.display = 'none'; };
const openDialog = (): void => { if (dialog && enabled) dialog.style.display = 'flex'; };
const isOpen = (): boolean => !!dialog && dialog.style.display !== 'none';

export function setExitButtonEnabled(on: boolean): void {
  enabled = on;
  if (button) button.style.display = on ? 'block' : 'none';
  if (!on) closeDialog();
}

export function initExitButton(): void {
  if (button) return;
  const hint = document.getElementById('controls-hint');
  if (!hint) return;

  button = document.createElement('button');
  button.id = 'exit-btn';
  button.textContent = '🚪 나가기 (Esc)';
  button.style.cssText = `
    display:none; width:100%; margin-top:12px; padding:8px 0; border:none; border-radius:10px;
    background:#e8504a; color:#fff; font-size:14px; font-weight:bold; cursor:pointer;
    box-shadow:0 2px 6px rgba(0,0,0,0.25);`;
  button.addEventListener('click', openDialog);
  hint.appendChild(button);

  dialog = document.createElement('div');
  dialog.id = 'exit-dialog';
  dialog.style.cssText = `
    position:fixed; inset:0; z-index:20000; display:none; align-items:center; justify-content:center;
    background:rgba(0,0,0,0.45); font-family:sans-serif;`;
  const box = document.createElement('div');
  box.style.cssText = `
    padding:26px 34px; border-radius:18px; background:#fff; text-align:center;
    box-shadow:0 8px 30px rgba(0,0,0,0.4); border:3px solid #e8504a;`;
  const msg = document.createElement('div');
  msg.textContent = '로비로 나갈까요?';
  msg.style.cssText = 'font-size:24px; font-weight:bold; color:#222; margin-bottom:18px;';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex; gap:14px; justify-content:center;';
  const mk = (text: string, bg: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = `min-width:96px; padding:10px 0; border:none; border-radius:12px; background:${bg}; color:#fff; font-size:18px; font-weight:bold; cursor:pointer;`;
    b.addEventListener('click', onClick);
    return b;
  };
  row.append(mk('예', '#e8504a', () => location.reload()), mk('아니오', '#6b7280', closeDialog));
  box.append(msg, row);
  dialog.appendChild(box);
  // 창 위의 마우스 입력이 게임(사격·카메라)으로 새지 않게 막는다
  for (const type of ['mousedown', 'mouseup', 'mousemove', 'click', 'wheel', 'contextmenu']) {
    dialog.addEventListener(type, (e) => e.stopPropagation());
  }
  document.body.appendChild(dialog);
  for (const type of ['mousedown', 'mouseup', 'click']) {
    button.addEventListener(type, (e) => e.stopPropagation());
  }

  // 캡처 단계라 게임의 키 처리보다 먼저 받는다. 창이 열려 있는 동안은 Esc/Enter 외 키를 게임에 주지 않는다 (keyup은 지나가야 누르고 있던 이동키가 풀린다).
  window.addEventListener('keydown', (e) => {
    if (isOpen()) {
      if (e.code === 'Escape') closeDialog();
      else if (e.code === 'Enter') location.reload();
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (e.code === 'Escape' && enabled && !isTyping(e.target)) openDialog();
  }, true);
}
