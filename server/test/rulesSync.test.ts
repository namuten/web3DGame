import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('client rules.ts is identical to server rules.ts', () => {
  expect(read('../../client/src/skills/rules.ts')).toBe(read('../src/skills/rules.ts'));
});
