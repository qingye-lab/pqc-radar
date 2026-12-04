import type { Grade } from '../shared/types';

export interface GradeToken {
  fgVar: string;
  softVar: string;
  borderVar: string;
  lightHex: string;
  darkHex: string;
  label: string;
}

export const GRADE_TOKENS: Record<Grade, GradeToken> = {
  S: {
    fgVar: 'var(--ok)',
    softVar: 'var(--ok-soft)',
    borderVar: 'var(--ok-border)',
    lightHex: '#047857',
    darkHex: '#34d399',
    label: '后量子就绪',
  },
  A: {
    fgVar: 'var(--warn)',
    softVar: 'var(--warn-soft)',
    borderVar: 'var(--warn-border)',
    lightHex: '#b45309',
    darkHex: '#fbbf24',
    label: 'TLS 1.3 已启用',
  },
  B: {
    fgVar: 'var(--info)',
    softVar: 'var(--info-soft)',
    borderVar: 'var(--info-border)',
    lightHex: '#0369a1',
    darkHex: '#38bdf8',
    label: '建议复核配置',
  },
  C: {
    fgVar: 'var(--err)',
    softVar: 'var(--err-soft)',
    borderVar: 'var(--err-border)',
    lightHex: '#be123c',
    darkHex: '#fb7185',
    label: '存在短板',
  },
  F: {
    fgVar: 'var(--err)',
    softVar: 'var(--err-soft)',
    borderVar: 'var(--err-border)',
    lightHex: '#be123c',
    darkHex: '#fb7185',
    label: '高危配置',
  },
};
