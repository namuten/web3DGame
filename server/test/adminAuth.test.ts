import { test, expect, vi, afterEach } from 'vitest';
import type { Request, Response } from 'express';
import { requireAdmin } from '../src/middleware/adminAuth.js';

function fakeRes() {
  const res: any = { statusCode: 0, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((b: unknown) => { res.body = b; return res; });
  return res as Response & { statusCode: number; body: unknown };
}
const reqWith = (pw?: string) =>
  ({ headers: pw === undefined ? {} : { 'x-admin-password': pw } }) as unknown as Request;

afterEach(() => { delete process.env.ADMIN_PASSWORD; });

test('503 when ADMIN_PASSWORD is not configured', () => {
  delete process.env.ADMIN_PASSWORD;
  const res = fakeRes(); const next = vi.fn();
  requireAdmin(reqWith('x'), res, next);
  expect(res.statusCode).toBe(503);
  expect(res.body).toEqual({ error: 'admin password not configured' });
  expect(next).not.toHaveBeenCalled();
});

test('401 when header is missing', () => {
  process.env.ADMIN_PASSWORD = 'secret';
  const res = fakeRes(); const next = vi.fn();
  requireAdmin(reqWith(), res, next);
  expect(res.statusCode).toBe(401);
  expect(next).not.toHaveBeenCalled();
});

test('401 when password is wrong (same and different length)', () => {
  process.env.ADMIN_PASSWORD = 'secret';
  for (const bad of ['secreX', 'short']) {
    const res = fakeRes(); const next = vi.fn();
    requireAdmin(reqWith(bad), res, next);
    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  }
});

test('calls next() when password matches', () => {
  process.env.ADMIN_PASSWORD = 'secret';
  const res = fakeRes(); const next = vi.fn();
  requireAdmin(reqWith('secret'), res, next);
  expect(next).toHaveBeenCalledOnce();
  expect(res.status).not.toHaveBeenCalled();
});
