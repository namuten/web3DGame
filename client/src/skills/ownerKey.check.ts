// 확인 스크립트: cd client && npx tsx src/skills/ownerKey.check.ts (앱에서 import하지 않는다)
import { makeUuid } from './uuid';

const RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check = (name: string, ok: boolean) => {
  if (!ok) throw new Error('FAIL: ' + name);
  console.log('ok  ' + name);
};

// 1) 모든 바이트가 0이어도, 0xff여도 형식·버전·variant가 맞는다
for (const fill of [0x00, 0xff, 0x5a]) {
  const k = makeUuid(new Uint8Array(16).fill(fill));
  check(`고정 바이트 ${fill.toString(16)} → ${k}`, RE.test(k) && k[14] === '4' && '89ab'.includes(k[19]));
}

// 2) randomUUID가 없는 환경(HTTP): getRandomValues만으로 만든 키가 서버 정규식을 통과한다
const real = globalThis.crypto;
Object.defineProperty(globalThis, 'crypto', {
  value: { getRandomValues: real.getRandomValues.bind(real) },
  configurable: true,
});
const keys = new Set<string>();
let allOk = true;
for (let i = 0; i < 500; i++) {
  const k = makeUuid();
  keys.add(k);
  if (!(RE.test(k) && k[14] === '4' && '89ab'.includes(k[19]))) allOk = false;
}
check('randomUUID 없음: 500개 모두 형식·버전·variant 통과', allOk);
check('randomUUID 없음: 500개가 서로 다름', keys.size === 500);

// 3) crypto 자체가 없어도 (아주 오래된 환경) 형식은 맞는다
Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
check('crypto 없음: 형식 통과', RE.test(makeUuid()));

console.log('ownerKey.check: OK');
