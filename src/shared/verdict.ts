import { CHROME_P256_CA_EFFECTIVE_AT, GRADE_CAPS, SCORE_WEIGHTS, gradeForScore, scoringVersionAt } from './scoringPolicy.js';
import type {
  CertAuthIssueKind,
  CertInfo,
  CipherInfo,
  Grade,
  KeyExchangeInfo,
  ProbeResult,
  ScoreBreakdownItem,
  VerdictDetail,
} from './types.js';

export interface VerdictInput {
  domain: string;
  protocol: string;
  keyExchange: KeyExchangeInfo;
  cipher: CipherInfo;
  alpn: string | null;
  authorized: boolean;
  authorizationError: string | null;
  chain: CertInfo[];
  pqcIntolerant?: boolean;
}

const STANDARD_HYBRID_GROUPS = new Set([
  'x25519mlkem768',
  'secp256r1mlkem768',
  'secp384r1mlkem1024',
]);

function normalizeGroup(group: string) {
  return group.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isPostQuantumGroup(groupName: string): boolean {
  const group = normalizeGroup(groupName);
  return isHybridPqGroup(groupName) || /^mlkem(?:512|768|1024)$/.test(group);
}

export function isHybridPqGroup(groupName: string): boolean {
  const group = normalizeGroup(groupName);
  return STANDARD_HYBRID_GROUPS.has(group) ||
    /^(?:x25519|secp256r1)kyber768draft00$/.test(group) ||
    /^(?:secp256r1mlkem512|mlkem512x25519|curvesm2mlkem768|mlkem1024x448)$/.test(group);
}

export function isWeakCipher(cipherName: string): boolean {
  return /(?:^|[_-])(?:rc2|rc4|3des|des|des40|null|export|anon|md5)(?:[_-]|$)/i.test(cipherName);
}

export function isLegacyProtocol(protocol: string): boolean {
  return /^(?:tlsv1(?:\.[01])?|sslv[23])$/i.test(protocol);
}

export function isStaticRsaCipher(cipherName: string): boolean {
  return /^TLS_RSA_WITH_/i.test(cipherName);
}

function isClassicalEcGroup(group: string): boolean {
  return /^(?:x25519|x448|prime256v1|secp256r1|secp384r1|secp521r1|p256|p384|p521)$/.test(group);
}

export function classifyAuthError(
  authorized: boolean,
  authorizationError: string | null,
  leaf?: CertInfo
): CertAuthIssueKind {
  const hasValidTo = Boolean(leaf?.validTo);
  if (authorized && (!leaf || !hasValidTo || leaf.daysRemaining >= 0)) return 'ok';
  const code = (authorizationError || '').toUpperCase();

  if (
    code.includes('ALTNAME') ||
    code.includes('HOSTNAME_MISMATCH') ||
    code.includes('HOST_MISMATCH')
  ) {
    return 'hostname_mismatch';
  }
  if (code.includes('CERT_HAS_EXPIRED') || (leaf !== undefined && hasValidTo && leaf.daysRemaining < 0)) {
    return 'expired';
  }
  if (code.includes('CERT_NOT_YET_VALID')) {
    return 'not_yet_valid';
  }
  if (code.includes('SELF_SIGNED')) {
    return 'self_signed';
  }
  if (code.includes('REVOKED')) {
    return 'revoked';
  }
  if (
    code.includes('UNABLE_TO_VERIFY_LEAF_SIGNATURE') ||
    code.includes('UNABLE_TO_GET_ISSUER_CERT') ||
    code.includes('CERT_UNTRUSTED') ||
    code.includes('CERT_CHAIN_TOO_LONG')
  ) {
    return 'incomplete_chain';
  }
  return authorized ? 'ok' : 'other';
}

function formatSanPreview(leaf?: CertInfo): string {
  const list = leaf?.sanList?.filter(Boolean) ?? [];
  if (list.length === 0) {
    return leaf?.subjectCN ? leaf.subjectCN : '未知';
  }
  if (list.length <= 3) return list.join(', ');
  return `${list.slice(0, 3).join(', ')} 等 ${leaf?.sanCount ?? list.length} 项`;
}

function suggestMatchingSubdomain(domain: string, leaf?: CertInfo): string | undefined {
  const wildcard = `*.${domain.toLowerCase()}`;
  const sans = (leaf?.sanList ?? []).map((s) => s.toLowerCase());
  if (sans.includes(wildcard) || leaf?.subjectCN.toLowerCase() === wildcard) {
    return `www.${domain}`;
  }
  return undefined;
}

function points(
  id: keyof typeof SCORE_WEIGHTS,
  label: string,
  earned: number,
  observed: string,
  reason: string,
  fix?: string,
): ScoreBreakdownItem {
  const max = SCORE_WEIGHTS[id];
  return {
    id, label, max, earned, observed, reason, fix,
    deduction: earned - max,
    status: earned === max ? 'pass' : earned === 0 ? 'fail' : 'deduct',
  };
}

function scoreProtocol(protocol: string) {
  const score = (earned: number, reason: string, fix?: string) =>
    points('protocol', '传输协议', earned, protocol, reason, fix);
  if (protocol === 'TLSv1.3') return score(SCORE_WEIGHTS.protocol, '本次协商 TLS 1.3（RFC 9846）。');
  if (protocol === 'TLSv1.2') {
    return score(12, '本次协商 TLS 1.2。当前握手未使用 TLS 1.3 的后量子混合组。', '优先启用 TLS 1.3。');
  }
  if (isLegacyProtocol(protocol)) return score(0, '本次协商已淘汰的 TLS 或 SSL 版本。', '停用旧版协议并启用 TLS 1.3。');
  return score(0, '未能确认协商的 TLS 版本。');
}

function scoreKeyExchange(input: VerdictInput, cipherName: string) {
  const { name, type } = input.keyExchange;
  const group = normalizeGroup(name);
  const tls13 = input.protocol === 'TLSv1.3';
  const tls12 = input.protocol === 'TLSv1.2';
  const score = (earned: number, reason: string, fix?: string) =>
    points('key_exchange', '密钥交换', earned, name, reason, fix);

  if (tls13 && STANDARD_HYBRID_GROUPS.has(group)) {
    return score(SCORE_WEIGHTS.key_exchange, '本次握手协商 RFC 10024 标准化混合组，结合 ML-KEM 和临时椭圆曲线密钥交换。');
  }

  const finiteField = /^(?:ffdhe|dhe)/.test(group) || type === 'DH';
  const retiredTls12 = tls12 && (finiteField || isStaticRsaCipher(cipherName) ||
    /^TLS_DH(?:E)?_/i.test(cipherName) || group === 'rsastatic');
  if (retiredTls12) {
    return score(0, '本次 TLS 1.2 握手命中 RFC 10015 已废弃的 RSA 或有限域 DH 密钥交换。', '升级到 TLS 1.3，或在兼容连接中使用 ECDHE。');
  }
  if (tls12 && /^TLS_ECDH_/i.test(cipherName)) {
    return score(0, '本次使用静态 ECDH，缺少前向保密。', '启用 TLS 1.3 或 ECDHE。');
  }
  if (tls13 && /kyber/i.test(group)) {
    return score(14, '本次使用已被 RFC 10024 替代的早期 Kyber 草案组。', '迁移到 X25519MLKEM768。');
  }
  if (tls13 && isPostQuantumGroup(name)) {
    return score(24, '已观察到 ML-KEM 组。本评分的满分适用于 RFC 10024 定义的混合组。', '优先启用 X25519MLKEM768。');
  }
  if ((tls12 || tls13) && isClassicalEcGroup(group)) {
    if (input.pqcIntolerant) {
      return score(
        18,
        '本次协商经典 ECDHE；目标在后量子 ClientHello 阶段超时或断开，探针已自动回退经典握手完成检测。',
        '排查前置防火墙/负载均衡器对大尺寸（>1500B）后量子 ClientHello 分片的拦截，并启用 TLS 1.3 混合组 X25519MLKEM768。',
      );
    }
    return score(18, '本次协商经典 ECDHE，提供经典前向保密。', '启用 TLS 1.3 混合组 X25519MLKEM768，以降低长期截获流量被解密的风险。');
  }
  if (tls13 && finiteField) {
    if (input.pqcIntolerant) {
      return score(
        14,
        '本次 TLS 1.3 握手采用经典临时有限域 DH；目标在后量子 ClientHello 阶段超时或断开，探针已自动回退经典握手完成检测。',
        '排查前置防火墙/负载均衡器对大尺寸（>1500B）后量子 ClientHello 分片的拦截，并启用 TLS 1.3 混合组 X25519MLKEM768。',
      );
    }
    return score(14, '本次 TLS 1.3 握手采用经典临时有限域 DH。', '优先启用 X25519MLKEM768。');
  }
  return score(0, '观测数据不足以确认协商组及其安全属性。');
}

function scoreCipher(cipher: string) {
  const suite = cipher.toUpperCase().replace(/-/g, '_').replace(/AES(128|256)/g, 'AES_$1');
  const score = (earned: number, reason: string, fix?: string) =>
    points('cipher', '密码套件', earned, cipher, reason, fix);

  if (isWeakCipher(cipher)) {
    return score(0, '本次协商已淘汰的密码套件。', '禁用该套件并启用现代 AEAD 套件。');
  }
  if (/AES_(?:128|256)_GCM(?:_|$)/.test(suite)) {
    return score(SCORE_WEIGHTS.cipher, '本次协商 AES-GCM，提供认证加密。');
  }
  if (/CHACHA20_POLY1305(?:_|$)/.test(suite)) {
    return score(SCORE_WEIGHTS.cipher, '本次协商 ChaCha20-Poly1305，提供认证加密。');
  }
  if (/AES_(?:128|256)_CCM(?:_|$)/.test(suite)) {
    if (suite.includes('_CCM_8')) {
      return score(9, '本次协商 AES-CCM_8，使用较短的 64 位认证标签。', '公网 HTTPS 优先选 AES-GCM 或 ChaCha20-Poly1305。');
    }
    return score(SCORE_WEIGHTS.cipher, '本次协商 AES-CCM，使用标准长度的认证标签。');
  }
  if (suite.includes('_CBC_')) return score(6, '本次协商 CBC 套件，探针无法确认额外的握手保护。', '优先使用 AEAD 套件。');
  return score(0, '未能确认密码套件符合本次评分采用的 AEAD 基线。');
}

function scoreCertificateTrust(
  input: VerdictInput,
  kind: CertAuthIssueKind,
  leaf: CertInfo | undefined,
  suggestedDomain: string | undefined,
) {
  const score = (earned: number, observed: string, reason: string, fix?: string) =>
    points('cert_trust', '探针证书校验', earned, observed, reason, fix);

  if (kind === 'ok') {
    if (leaf && leaf.validTo && leaf.daysRemaining <= 7) {
      return score(SCORE_WEIGHTS.cert_trust - 3, `通过 · 剩 ${leaf.daysRemaining} 天`, '证书通过探针校验，有效期已接近结束。', '检查 ACME 自动续期并确认新证书已生效。');
    }
    return score(SCORE_WEIGHTS.cert_trust, '通过', '本次连接通过探针信任库和域名校验。');
  }
  if (kind === 'hostname_mismatch') {
    const san = formatSanPreview(leaf);
    return score(
      0,
      '域名与证书不匹配',
      `当前域名 ${input.domain} 与观测证书的名称（${san}）不匹配。`,
      suggestedDomain
        ? `重新签发同时覆盖 ${input.domain} 与 *.${input.domain} 的证书，或改测 ${suggestedDomain}。`
        : `重新签发在 SAN 中包含 ${input.domain} 的证书。`,
    );
  }

  const [label, fix] = {
    expired: ['证书已过期', '续签证书并检查自动续期。'],
    not_yet_valid: ['证书尚未生效', '核对生效日期及服务器时钟。'],
    incomplete_chain: ['证书链不完整', '检查并配置完整的 fullchain.pem。'],
    self_signed: ['自签名证书', '使用公共信任的 CA 签发的证书。'],
    revoked: ['证书已吊销', '更换已吊销的证书。'],
    other: ['证书校验未通过', '检查签发链、域名和有效期。'],
  }[kind];
  return score(0, label, input.authorizationError ? `探针校验失败（${input.authorizationError}）。` : `${label}。`, fix);
}

function certificateCurve(cert: CertInfo): 256 | 384 | 521 | null {
  if (cert.publicKeyType !== 'ECDSA') return null;
  const name = normalizeGroup(cert.publicKeyDetail.replace(/^ECDSA\s+/i, ''));
  if (['p256', 'secp256r1', 'prime256v1'].includes(name)) return 256;
  if (['p384', 'secp384r1'].includes(name)) return 384;
  if (['p521', 'secp521r1'].includes(name)) return 521;
  return null;
}

const CHROME_CA_INCOMPLETE = 'CA 信息不全';

/** Chrome CA 迁移不计分，只决定能否评 S，界面按门槛状态展示。 */
export function chromeCaGate({ status, observed }: Pick<ScoreBreakdownItem, 'status' | 'observed'>): '通过' | '待核对' | '未通过' {
  if (status === 'pass') return '通过';
  return observed === CHROME_CA_INCOMPLETE ? '待核对' : '未通过';
}

function checkChromeCa(chain: CertInfo[], observedAt: number, authIssueKind?: CertAuthIssueKind) {
  const authorities = chain.filter((cert) => cert.role !== 'leaf');
  const affected = authorities.filter((cert) => certificateCurve(cert) === 256);
  const finding = (status: ScoreBreakdownItem['status'], observed: string, reason: string, fix?: string): ScoreBreakdownItem => ({
    id: 'chrome_ca', label: 'Chrome CA 签发链', status, observed, reason, fix,
    max: 0, earned: 0, deduction: 0,
  });

  if (chain.length === 1 && authIssueKind === 'self_signed') {
    return finding('deduct', '自签名证书（无公共 CA 链）', '站点返回自签名叶证书，不含公共信任的根 CA 或中间 CA。');
  }
  if (affected.length) {
    const active = observedAt >= CHROME_P256_CA_EFFECTIVE_AT;
    return finding(
      active ? 'fail' : 'deduct',
      `${active ? '命中停信规则' : '待迁移'} · ${affected.map((cert) => cert.subjectCN).join('、')}`,
      active
        ? '观测链包含 ECDSA P-256 CA，已到 Google 公告的停信日期。Chrome 的实际结果取决于它选用的证书链。'
        : '签发链包含 ECDSA P-256 CA。Chrome 计划自 2027 年 3 月 15 日起停止默认信任这类 CA。',
      '联系 CA 或托管商换发并部署新的链，再核对 Chrome 实际选择的证书链。',
    );
  }
  if (!authorities.some((cert) => cert.role === 'root') || authorities.some((cert) =>
    cert.publicKeyType === 'Unknown' || (cert.publicKeyType === 'ECDSA' && certificateCurve(cert) === null))) {
    return finding('deduct', CHROME_CA_INCOMPLETE, '探针未获得完整可判读的 CA 证书，无法确认这条链是否涉及 P-256 CA。', '在 Chrome 中检查实际采用的根 CA 和中间 CA。');
  }
  return finding('pass', '观测链未见 P-256 CA', '本次观测链的签发 CA 未使用 P-256，未触发 Chrome 2027-03-15 停信规则。网站自身证书的公钥单独评分。');
}

function isWeakRsaCertificate(cert: CertInfo): boolean {
  return cert.publicKeyType === 'RSA' && cert.keyBits !== null && cert.keyBits < 2048;
}

function scoreLeafKey(leaf?: CertInfo) {
  const key = leaf?.publicKeyDetail ?? '未知';
  const score = (earned: number, reason: string, fix?: string) =>
    points('cert_key', '网站证书公钥（叶证书）', earned, key, reason, fix);

  if (!leaf) return score(0, '未读取到网站证书公钥。');
  if (isWeakRsaCertificate(leaf)) {
    return score(0, 'RSA 公钥位数低于 CA/Browser Forum 的 2048 位基线。', '换发 ECDSA P-384 或 RSA-3072 证书。');
  }
  if (leaf.publicKeyType === 'ML-DSA') {
    return score(SCORE_WEIGHTS.cert_key, '站点叶证书已采用后量子签名公钥（ML-DSA）。');
  }
  if (leaf.publicKeyType === 'Ed448') {
    return score(SCORE_WEIGHTS.cert_key, '公钥采用 Ed448，达到本评分采用的高强度档位。');
  }
  if (leaf.publicKeyType === 'Ed25519') {
    return score(12, '公钥采用 Ed25519，满足现代公开 HTTPS 基线。', '如需更高安全余量，续签时可选用 ECDSA P-384 或 Ed448。');
  }
  const curve = certificateCurve(leaf);
  if (curve === 384 || curve === 521 || (leaf.publicKeyType === 'RSA' && (leaf.keyBits ?? 0) >= 3072)) {
    return score(SCORE_WEIGHTS.cert_key, '公钥达到本评分采用的 P-384 或 RSA-3072 及以上档位。');
  }
  if (curve === 256 || (leaf.publicKeyType === 'RSA' && (leaf.keyBits ?? 0) >= 2048)) {
    return score(12, '公钥满足公开 HTTPS 的当前基线。换证建议采用更高档位。', '下次续签优先选 ECDSA P-384，需要 RSA 时选 RSA-3072。');
  }
  return score(8, '探针无法按当前公开 HTTPS 证书公钥基线确认此公钥。');
}

export function evaluateVerdict(input: VerdictInput, observedAt = Date.now()): VerdictDetail {
  const leaf = input.chain[0];
  const protocol = input.protocol || 'Unknown';
  const cipher = input.cipher.standardName || input.cipher.name || 'Unknown';
  const authIssueKind = classifyAuthError(input.authorized, input.authorizationError, leaf);
  const suggestedDomain = authIssueKind === 'hostname_mismatch'
    ? suggestMatchingSubdomain(input.domain, leaf)
    : undefined;
  const transport = scoreProtocol(protocol);
  const exchange = scoreKeyExchange(input, cipher);
  const suite = scoreCipher(cipher);
  const trust = scoreCertificateTrust(input, authIssueKind, leaf, suggestedDomain);
  const chromeCa = checkChromeCa(input.chain, observedAt, authIssueKind);
  const leafKey = scoreLeafKey(leaf);
  const breakdown = [transport, exchange, suite, trust, chromeCa, leafKey];
  const rawScore = breakdown.reduce((total, item) => total + item.earned, 0);

  const standardizedHybrid = exchange.earned === exchange.max;
  const missingTopGrade = [
    standardizedHybrid ? null : '协商 TLS 1.3 标准混合密钥交换组',
    suite.status === 'pass' ? null : '使用评分认可的现代 AEAD 套件',
    trust.status === 'pass' ? null : `满足探针证书校验与有效期要求（${trust.observed}）`,
    chromeCa.status === 'pass' ? null : `确认根 CA 和中间 CA 符合 Chrome 迁移要求（${chromeCa.observed}）`,
    leafKey.earned >= 12 ? null : `确认网站证书公钥满足评分基线（${leafKey.observed}）`,
  ].filter(Boolean);
  const weakCertificate = input.chain.find(isWeakRsaCertificate);
  const critical = isLegacyProtocol(protocol) || isWeakCipher(cipher) || Boolean(weakCertificate);
  // A named, deprecated handshake is distinct from a group the probe could not read.
  const rejectedKeyExchange = exchange.status === 'fail' && Boolean(exchange.fix);

  let capGrade: Grade;
  let summary: string;
  if (critical) {
    capGrade = 'F';
    summary = weakCertificate
      ? `观测链中的 ${weakCertificate.subjectCN} 使用低于 2048 位公开 HTTPS 基线的 RSA 公钥。`
      : isLegacyProtocol(protocol) ? transport.reason : suite.reason;
  } else if (trust.status === 'fail') {
    [capGrade, summary] = ['C', trust.reason];
  } else if (chromeCa.status === 'fail' || rejectedKeyExchange) {
    [capGrade, summary] = ['C', chromeCa.status === 'fail' ? chromeCa.reason : exchange.reason];
  } else if (missingTopGrade.length === 0) {
    [capGrade, summary] = ['S', '本次握手已协商标准化混合组，探针证书校验通过。'];
  } else if (protocol === 'TLSv1.3' && exchange.earned >= 18 && suite.earned > 0) {
    [capGrade, summary] = ['A', chromeCa.status === 'deduct' ? chromeCa.reason : '本次 TLS 1.3 握手仍有可改进的评分项。'];
  } else {
    [capGrade, summary] = ['B', protocol === 'TLSv1.2' ? transport.reason : '部分握手证据不足或未达到更高评级。'];
  }

  const cap = GRADE_CAPS[capGrade];
  const score = Math.min(rawScore, cap);
  const grade = gradeForScore(score);
  if (score < rawScore) {
    breakdown.push({
      id: 'grade_cap',
      label: '评级封顶',
      max: 0,
      earned: score - rawScore,
      deduction: score - rawScore,
      status: 'deduct',
      observed: `${capGrade} 级上限 ${cap} 分`,
      reason: capGrade === 'A' ? `评为 S 级还需${missingTopGrade.join('、')}。` : summary,
    });
  }

  // Preserve certificate diagnoses as the first suggested repair when the probe rejects the chain.
  const prioritized = [trust, chromeCa, transport, exchange, suite, leafKey]
    .sort((a, b) => Number(a.status !== 'fail') - Number(b.status !== 'fail'));
  const recommendations = [...new Set(prioritized.flatMap(({ fix }) => fix ? [fix] : []))];
  const badgeText = capGrade === 'C' && trust.status === 'fail' ? trust.observed : {
    S: '标准混合握手已验证',
    A: 'TLS 1.3 已启用',
    B: '建议复核配置',
    C: '存在信任或协议风险',
    F: '存在严重安全短板',
  }[grade];

  return {
    scoringVersion: scoringVersionAt(observedAt),
    grade,
    score,
    rawScore,
    authIssueKind,
    suggestedDomain,
    badgeText,
    archetype: badgeText,
    tagline: summary,
    hndlRisk: standardizedHybrid ? 'low' : critical ? 'critical' : protocol === 'TLSv1.3' ? 'moderate' : 'high',
    hndlLabel: standardizedHybrid ? '已观察到标准混合密钥交换' : '本次未验证标准混合密钥交换',
    scoreBreakdown: breakdown,
    highlights: prioritized.filter((item) => item.status !== 'pass').slice(0, 4).map((item) => item.reason),
    recommendations,
    shareCaption: `${input.domain} · ${grade} 级 ${score}/100 · ${protocol} / ${input.keyExchange.name}。 ${summary}`,
  };
}

export interface BattleComparison {
  winner: 'left' | 'right' | 'tie';
  headline: string;
  subline: string;
  shareCaption: string;
}

export function compareBattle(left: ProbeResult, right: ProbeResult): BattleComparison {
  if (left.verdict.scoringVersion !== right.verdict.scoringVersion) {
    return {
      winner: 'tie',
      headline: '评分版本不同',
      subline: '请在同一评分规则下重新检测两个域名后再比较分数。',
      shareCaption: '这两次检测使用不同评分版本。',
    };
  }
  const scoreDiff = left.verdict.score - right.verdict.score;
  if (scoreDiff === 0) {
    return {
      winner: 'tie',
      headline: '检测分数相同',
      subline: `${left.displayDomain} 与 ${right.displayDomain} 均为 ${left.verdict.score} 分。`,
      shareCaption: `量子锁实测 · ${left.displayDomain} 与 ${right.displayDomain} 同为 ${left.verdict.score} 分。`,
    };
  }

  const winner = scoreDiff > 0 ? 'left' : 'right';
  const first = winner === 'left' ? left : right;
  const second = winner === 'left' ? right : left;
  const headline = `${first.displayDomain} 的检测分数较高`;
  const subline = `${first.displayDomain} ${first.verdict.score} 分，${second.displayDomain} ${second.verdict.score} 分。`;
  return { winner, headline, subline, shareCaption: `量子锁实测 · ${subline}` };
}
