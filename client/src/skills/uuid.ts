// UUID v4 문자열 만들기. crypto.randomUUID는 HTTPS·localhost에서만 있고, getRandomValues는 HTTP에서도 된다.
// 서버가 /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i 로 검사하므로 이 형식을 지킨다.

const fillRandom = (bytes: Uint8Array): void => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
    return;
  }
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); // 마지막 수단
};

/** randomBytes를 넘기면 그 바이트로 만든다 (확인 스크립트용). 기본은 위의 난수. */
export function makeUuid(randomBytes?: Uint8Array): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!randomBytes && c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (randomBytes) b.set(randomBytes.subarray(0, 16)); else fillRandom(b);
  b[6] = (b[6] & 0x0f) | 0x40; // 버전 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant 8~b
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
