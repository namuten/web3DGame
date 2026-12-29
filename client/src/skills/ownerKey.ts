import { makeUuid } from './uuid';

const STORAGE_KEY = 'skillOwnerKey';
let cached: string | null = null;

export const getOwnerKey = (): string => {
  if (cached) return cached;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) { cached = stored; return stored; }
  } catch { /* ignore */ }
  const key = makeUuid(); // HTTP(보안 컨텍스트 아님)에서는 crypto.randomUUID가 없다
  try { localStorage.setItem(STORAGE_KEY, key); } catch { /* ignore */ }
  cached = key;
  return key;
};
