const KEY = 'adminPassword';

export function adminHeaders(): Record<string, string> {
  let pw = sessionStorage.getItem(KEY);
  if (!pw) {
    pw = prompt('어드민 비밀번호');
    if (pw) sessionStorage.setItem(KEY, pw);
  }
  return { 'X-Admin-Password': pw ?? '' };
}

export function handleAuthFailure(res: Response): void {
  if (res.status === 401) {
    sessionStorage.removeItem(KEY);
    alert('비밀번호가 틀렸습니다. 다시 시도하세요.');
  } else if (res.status === 503) {
    alert('서버에 어드민 비밀번호가 설정되어 있지 않습니다.');
  }
}
