/** mysql2 "Unknown column" 에러인지 확인 (마이그레이션이 적용되지 않은 DB 대응용) */
export const isMissingColumnError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ER_BAD_FIELD_ERROR';
