import { test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const serverDir = dir('../src/surface/');

for (const app of ['client', 'admin']) {
  test(`${app} surface 폴더는 server surface 폴더와 파일 이름·내용이 같다`, () => {
    const appDir = dir(`../../${app}/src/surface/`);
    const names = readdirSync(serverDir).sort();
    expect(readdirSync(appDir).sort()).toEqual(names);
    for (const n of names) {
      expect(readFileSync(appDir + n, 'utf8'), n).toBe(readFileSync(serverDir + n, 'utf8'));
    }
  });
}
