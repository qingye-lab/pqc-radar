import type { Grade } from './types.js';

export const CHROME_P256_CA_EFFECTIVE_AT = Date.parse('2027-03-15T00:00:00Z');

export const SCORE_WEIGHTS = {
  protocol: 20,
  key_exchange: 30,
  cipher: 15,
  cert_trust: 20,
  cert_key: 15,
} as const;

export const GRADE_CAPS = { S: 100, A: 89, B: 74, C: 54, F: 34 } as const;

const BASE_VERSION = '2026-12.2';

export function gradeForScore(score: number): Grade {
  if (score > GRADE_CAPS.A) return 'S';
  if (score > GRADE_CAPS.B) return 'A';
  if (score > GRADE_CAPS.C) return 'B';
  if (score > GRADE_CAPS.F) return 'C';
  return 'F';
}

export function scoringVersionAt(observedAt: number): string {
  return observedAt >= CHROME_P256_CA_EFFECTIVE_AT ? `${BASE_VERSION}+chrome-2027-03-15` : BASE_VERSION;
}
