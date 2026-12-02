import { test, expect } from 'vitest';
import { parseSkillInput, hashOwnerKey } from '../src/skills/skillInput.js';

const valid = () => ({
  name: '번개탄', shape: 'ball', motion: 'straight', effect: 'damage',
  color: '#ffcc00', size: 'normal',
  stats: { power: 40, speed: 30, range: 20, cooldown: 10 },
  creatorName: '민수',
});

test('valid input is ok', () => {
  const r = parseSkillInput(valid());
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.def.name).toBe('번개탄');
    expect(r.creatorName).toBe('민수');
  }
});

test('banned word name -> 400 banned_word', () => {
  const r = parseSkillInput({ ...valid(), name: 'fuck탄' });
  expect(r).toEqual({ ok: false, status: 400, error: 'banned_word' });
});

test('missing creatorName -> 400', () => {
  const { creatorName: _c, ...rest } = valid();
  const r = parseSkillInput(rest);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.status).toBe(400);
});

test('creatorName over 12 chars or blank -> 400', () => {
  expect(parseSkillInput({ ...valid(), creatorName: '   ' }).ok).toBe(false);
  expect(parseSkillInput({ ...valid(), creatorName: 'a'.repeat(13) }).ok).toBe(false);
});

test('points 101 -> 400', () => {
  const r = parseSkillInput({ ...valid(), stats: { power: 41, speed: 30, range: 20, cooldown: 10 } });
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.status).toBe(400);
});

test('non-object body -> 400', () => {
  expect(parseSkillInput(null).ok).toBe(false);
});

test('hashOwnerKey is deterministic 64-char hex', () => {
  const k = '123e4567-e89b-42d3-a456-426614174000';
  expect(hashOwnerKey(k)).toMatch(/^[0-9a-f]{64}$/);
  expect(hashOwnerKey(k)).toBe(hashOwnerKey(k));
  expect(hashOwnerKey(k)).not.toBe(hashOwnerKey(k + 'x'));
});
