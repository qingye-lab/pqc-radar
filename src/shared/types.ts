export type Grade = 'S' | 'A' | 'B' | 'C' | 'F';

export type CertAuthIssueKind =
  | 'ok'
  | 'hostname_mismatch'
  | 'expired'
  | 'not_yet_valid'
  | 'incomplete_chain'
  | 'self_signed'
  | 'revoked'
  | 'other';

export interface CertInfo {
  role: 'leaf' | 'intermediate' | 'root';
  subjectCN: string;
  subjectO: string | null;
  issuerCN: string;
  issuerO: string | null;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  publicKeyType: 'RSA' | 'ECDSA' | 'Ed25519' | 'Ed448' | 'ML-DSA' | 'Unknown';
  publicKeyDetail: string;
  keyBits: number | null;
  sanCount: number;
  sanList?: string[];
  fingerprint256: string;
}

export interface KeyExchangeInfo {
  name: string;
  type: string;
  size: number | null;
  isPostQuantum: boolean;
  isHybrid: boolean;
  summary: string;
}

export interface CipherInfo {
  name: string;
  standardName: string;
  version: string;
}

export interface ScoreBreakdownItem {
  id: 'protocol' | 'key_exchange' | 'cipher' | 'cert_trust' | 'chrome_ca' | 'cert_key' | 'grade_cap';
  label: string;
  earned: number;
  max: number;
  deduction: number;
  status: 'pass' | 'deduct' | 'fail';
  observed: string;
  reason: string;
  fix?: string;
}

export interface VerdictDetail {
  scoringVersion: string;
  grade: Grade;
  score: number;
  rawScore: number;
  archetype: string;
  badgeText: string;
  tagline: string;
  hndlRisk: 'low' | 'moderate' | 'high' | 'critical';
  hndlLabel: string;
  authIssueKind: CertAuthIssueKind;
  suggestedDomain?: string;
  scoreBreakdown: ScoreBreakdownItem[];
  highlights: string[];
  recommendations: string[];
  shareCaption: string;
}

export interface ProbeResult {
  ok: true;
  domain: string;
  displayDomain: string;
  resolvedIp: string;
  protocol: string;
  keyExchange: KeyExchangeInfo;
  cipher: CipherInfo;
  alpn: string | null;
  authorized: boolean;
  authorizationError: string | null;
  latencyMs: number;
  chain: CertInfo[];
  inferredEdge: string | null;
  verdict: VerdictDetail;
  checkedAt: string;
  cached: boolean;
  ranked?: boolean;
  pqcIntolerant?: boolean;
}

export interface ProbeError {
  ok: false;
  error: string;
  code:
    | 'INVALID_DOMAIN'
    | 'SSRF_BLOCKED'
    | 'DNS_ERROR'
    | 'TIMEOUT'
    | 'TLS_ERROR'
    | 'RATE_LIMITED'
    | 'FORBIDDEN'
    | 'METHOD_NOT_ALLOWED'
    | 'INTERNAL_ERROR';
  domain?: string;
  retryAfterSec?: number;
}

export type ProbeResponse = ProbeResult | ProbeError;

export interface PresetDomain {
  domain: string;
  label: string;
  category: 'global' | 'cn' | 'ai';
}
