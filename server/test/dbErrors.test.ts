import { describe, it, expect } from 'vitest';
import { isMissingColumnError } from '../src/models/dbErrors.js';

describe('isMissingColumnError', () => {
  it('detects ER_BAD_FIELD_ERROR', () => {
    expect(isMissingColumnError({ code: 'ER_BAD_FIELD_ERROR' })).toBe(true);
  });
  it('rejects other errors and non-objects', () => {
    expect(isMissingColumnError({ code: 'ER_PARSE_ERROR' })).toBe(false);
    expect(isMissingColumnError(new Error('x'))).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
    expect(isMissingColumnError('ER_BAD_FIELD_ERROR')).toBe(false);
  });
});
