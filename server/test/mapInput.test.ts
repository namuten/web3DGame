import { test, expect } from 'vitest';
import { validateShapeFields } from '../src/routes/maps.js';

test('validateShapeFields', () => {
  expect(validateShapeFields({})).toBeNull();
  expect(validateShapeFields({ shape: 'flat' })).toBeNull();
  expect(validateShapeFields({ shape: 'cube' })).toBe('shape must be flat or planet');
  expect(validateShapeFields({ shape: 'planet', planetRadius: 299 })).toBe('planetRadius must be >= 300');
  expect(validateShapeFields({ shape: 'planet' })).toBe('planetRadius must be >= 300');
  expect(validateShapeFields({ shape: 'planet', planetRadius: 300 })).toBeNull();
  expect(validateShapeFields({ layout: 'not-an-object' })).toBe('layout must be an object');
});

test('planet→flat 전환 시 planetRadius=null은 정상 입력', () => {
  expect(validateShapeFields({ shape: 'flat', planetRadius: null })).toBeNull();
  expect(validateShapeFields({ layout: null })).toBeNull();
});
