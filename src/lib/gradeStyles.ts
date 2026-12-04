import type { Grade } from '../shared/types';

export interface GradeToken {
  fgVar: string;
}

export const GRADE_TOKENS: Record<Grade, GradeToken> = {
  S: { fgVar: 'var(--ok)' },
  A: { fgVar: 'var(--warn)' },
  B: { fgVar: 'var(--info)' },
  C: { fgVar: 'var(--err)' },
  F: { fgVar: 'var(--err)' },
};
