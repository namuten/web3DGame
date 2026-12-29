import { test, expect, vi } from 'vitest';

const execute = vi.fn(async (sql: string) =>
  sql.startsWith('SELECT') ? [[{ id: 1, obstacle_colors: '[]' }]] : [{}]);
vi.mock('../src/db.js', () => ({ pool: { execute: (...a: any[]) => (execute as any)(...a) } }));

test('update는 제공된 필드만 갱신한다 (layout/planetRadius/shape 보존)', async () => {
  const { update } = await import('../src/models/Map.js');
  await update(1, { name: 'x' });
  const upd = execute.mock.calls.find(c => String(c[0]).startsWith('UPDATE'))!;
  expect(upd[0]).toBe('UPDATE maps SET name = ? WHERE id = ?');
  expect(upd[1]).toEqual(['x', 1]);
});

test('update에서 shape=flat, planetRadius=null 전달은 그대로 저장', async () => {
  const { update } = await import('../src/models/Map.js');
  execute.mockClear();
  await update(1, { shape: 'flat', planetRadius: null });
  const upd = execute.mock.calls.find(c => String(c[0]).startsWith('UPDATE'))!;
  expect(upd[0]).toBe('UPDATE maps SET shape = ?, planet_radius = ? WHERE id = ?');
  expect(upd[1]).toEqual(['flat', null, 1]);
});
