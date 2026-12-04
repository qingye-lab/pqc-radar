import { describe, expect, it } from 'vitest';
import { CHROME_P256_CA_EFFECTIVE_AT, gradeForScore } from '../src/shared/scoringPolicy';
import type { CertInfo, ProbeResult, VerdictDetail } from '../src/shared/types';
import { chromeCaGate, compareBattle, evaluateVerdict, type VerdictInput } from '../src/shared/verdict';

function makeCert(overrides?: Partial<CertInfo>): CertInfo {
  return {
    role: 'leaf',
    subjectCN: 'example.com',
    subjectO: 'Example Inc.',
    issuerCN: 'WE1',
    issuerO: 'Google Trust Services',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2027-01-01T00:00:00.000Z',
    daysRemaining: 90,
    publicKeyType: 'ECDSA',
    publicKeyDetail: 'ECDSA P-384',
    keyBits: 384,
    sanCount: 2,
    sanList: ['example.com', '*.example.com'],
    fingerprint256: 'AA:BB:CC',
    ...overrides,
  };
}

function makeInput(overrides?: Partial<VerdictInput>): VerdictInput {
  return {
    domain: 'example.com',
    protocol: 'TLSv1.3',
    keyExchange: {
      name: 'X25519MLKEM768',
      type: 'TLSGroup',
      size: null,
      isPostQuantum: true,
      isHybrid: true,
      summary: '后量子混合密钥交换',
    },
    cipher: {
      name: 'TLS_AES_256_GCM_SHA384',
      standardName: 'TLS_AES_256_GCM_SHA384',
      version: 'TLSv1.3',
    },
    alpn: 'h2',
    authorized: true,
    authorizationError: null,
    chain: [makeCert(), makeCert({ role: 'root', subjectCN: 'Example Root', fingerprint256: 'DD:EE:FF' })],
    ...overrides,
  };
}

function assertBreakdownMath(verdict: VerdictDetail): void {
  expect(verdict.scoreBreakdown.reduce((acc, item) => acc + item.max, 0)).toBe(100);
  const sum = verdict.scoreBreakdown.reduce((acc, item) => acc + item.earned, 0);
  expect(sum).toBe(verdict.score);
  for (const item of verdict.scoreBreakdown) {
    if (item.id === 'grade_cap') {
      expect(item.earned).toBe(item.deduction);
      expect(item.deduction).toBeLessThan(0);
    } else {
      expect(item.earned - item.max).toBe(item.deduction);
    }
  }
}

describe('evaluateVerdict grading & transparent score breakdown (S / A / B / C / F)', () => {
  it.each([[0, 'F'], [34, 'F'], [35, 'C'], [54, 'C'], [55, 'B'], [74, 'B'], [75, 'A'], [89, 'A'], [90, 'S'], [100, 'S']])(
    'assigns a score of %i to grade %s', (score, grade) => {
      expect(gradeForScore(score)).toBe(grade);
    },
  );

  it('grades by the actual score when it is below the security ceiling', () => {
    const verdict = evaluateVerdict(makeInput({
      protocol: 'Unknown',
      cipher: { name: 'Unknown', standardName: 'Unknown', version: 'Unknown' },
    }));

    expect([verdict.rawScore, verdict.score, verdict.grade]).toEqual([35, 35, 'C']);
    expect(verdict.scoreBreakdown.some(({ id }) => id === 'grade_cap')).toBe(false);
  });

  it('assigns Grade S (100/100) with zero deductions for TLS 1.3 + X25519MLKEM768 + 256-bit AEAD + ECDSA', () => {
    const verdict = evaluateVerdict(makeInput());
    expect(verdict.grade).toBe('S');
    expect(verdict.score).toBe(100);
    expect(verdict.rawScore).toBe(100);
    expect(verdict.authIssueKind).toBe('ok');
    expect(verdict.badgeText).toBe('标准混合握手已验证');
    expect(verdict.hndlRisk).toBe('low');
    expect(verdict.scoreBreakdown.every((item) => item.deduction === 0)).toBe(true);
    assertBreakdownMath(verdict);
  });

  it('assigns Grade A (88/100) for TLS 1.3 + classical X25519 + 256-bit AEAD + ECDSA', () => {
    const verdict = evaluateVerdict(
      makeInput({
        keyExchange: {
          name: 'X25519',
          type: 'ECDH',
          size: 253,
          isPostQuantum: false,
          isHybrid: false,
          summary: '经典椭圆曲线',
        },
      })
    );
    expect(verdict.grade).toBe('A');
    expect(verdict.score).toBe(88);
    expect(verdict.badgeText).toBe('TLS 1.3 已启用');
    expect(verdict.hndlRisk).toBe('moderate');
    const kxItem = verdict.scoreBreakdown.find((i) => i.id === 'key_exchange');
    expect(kxItem?.deduction).toBe(-12);
    assertBreakdownMath(verdict);
  });

  it('awards AES-128-GCM full cipher credit independently of ALPN', () => {
    const verdict = evaluateVerdict(
      makeInput({
        domain: 'github.com',
        keyExchange: {
          name: 'X25519',
          type: 'ECDH',
          size: 253,
          isPostQuantum: false,
          isHybrid: false,
          summary: '经典椭圆曲线',
        },
        cipher: {
          name: 'TLS_AES_128_GCM_SHA256',
          standardName: 'TLS_AES_128_GCM_SHA256',
          version: 'TLSv1.3',
        },
        alpn: 'http/1.1',
      })
    );
    expect(verdict.grade).toBe('A');
    expect(verdict.score).toBe(88);
    const cipherItem = verdict.scoreBreakdown.find((i) => i.id === 'cipher');
    expect(cipherItem?.deduction).toBe(0);
    assertBreakdownMath(verdict);
  });

  it('assigns Grade B (74/100 capped from 80) for TLS 1.2 + modern ECDHE + valid cert', () => {
    const verdict = evaluateVerdict(
      makeInput({
        protocol: 'TLSv1.2',
        keyExchange: {
          name: 'prime256v1',
          type: 'ECDH',
          size: 256,
          isPostQuantum: false,
          isHybrid: false,
          summary: '经典椭圆曲线',
        },
        cipher: {
          name: 'ECDHE-ECDSA-AES128-GCM-SHA256',
          standardName: 'TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256',
          version: 'TLSv1.2',
        },
      })
    );
    expect(verdict.grade).toBe('B');
    expect(verdict.score).toBe(74);
    expect(verdict.rawScore).toBe(80);
    expect(verdict.tagline).toContain('TLS 1.2');
    const capItem = verdict.scoreBreakdown.find((i) => i.id === 'grade_cap');
    expect(capItem?.deduction).toBe(-6);
    assertBreakdownMath(verdict);
  });

  it('accurately diagnoses wildcard SAN hostname mismatch (lao17.com) without blaming fullchain', () => {
    const verdict = evaluateVerdict(
      makeInput({
        domain: 'lao17.com',
        protocol: 'TLSv1.3',
        keyExchange: {
          name: 'X25519',
          type: 'ECDH',
          size: 253,
          isPostQuantum: false,
          isHybrid: false,
          summary: '经典椭圆曲线',
        },
        authorized: false,
        authorizationError: 'ERR_TLS_CERT_ALTNAME_INVALID',
        chain: [
          makeCert({
            subjectCN: '*.lao17.com',
            issuerCN: 'YR2',
            issuerO: "Let's Encrypt",
            daysRemaining: 31,
            publicKeyType: 'RSA',
            publicKeyDetail: 'RSA-2048',
            keyBits: 2048,
            sanCount: 1,
            sanList: ['*.lao17.com'],
          }),
        ],
      })
    );

    expect(verdict.grade).toBe('C');
    expect(verdict.authIssueKind).toBe('hostname_mismatch');
    expect(verdict.badgeText).toBe('域名与证书不匹配');
    expect(verdict.suggestedDomain).toBe('www.lao17.com');
    expect(verdict.rawScore).toBe(65);
    expect(verdict.score).toBe(54);

    const byId = Object.fromEntries(verdict.scoreBreakdown.map((i) => [i.id, i]));
    expect(byId.protocol.earned).toBe(20);
    expect(byId.key_exchange.deduction).toBe(-12);
    expect(byId.cipher.earned).toBe(15);
    expect(byId.cert_trust.deduction).toBe(-20);
    expect(byId.cert_trust.reason).toContain('*.lao17.com');
    expect(byId.cert_trust.reason).toContain('lao17.com');
    expect(byId.cert_key.deduction).toBe(-3);
    expect(byId.grade_cap.deduction).toBe(-11);

    // A hostname mismatch takes priority over crypto migration advice.
    expect(verdict.recommendations[0]).toContain('lao17.com');
    expect(verdict.recommendations[0]).toContain('*.lao17.com');

    // Must never wrongly claim incomplete fullchain
    const allText = [
      verdict.archetype,
      verdict.tagline,
      ...verdict.highlights,
      ...verdict.recommendations,
    ].join(' ');
    expect(allText).not.toContain('fullchain');
    expect(allText).toContain('www.lao17.com');

    assertBreakdownMath(verdict);
  });

  it('accurately diagnoses incomplete intermediate chain and recommends fullchain.pem', () => {
    const verdict = evaluateVerdict(
      makeInput({
        authorized: false,
        authorizationError: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      })
    );
    expect(verdict.grade).toBe('C');
    expect(verdict.authIssueKind).toBe('incomplete_chain');
    expect(verdict.badgeText).toBe('证书链不完整');
    expect(verdict.suggestedDomain).toBeUndefined();
    expect(verdict.recommendations.some((r) => r.includes('fullchain.pem'))).toBe(true);
    assertBreakdownMath(verdict);
  });

  it('accurately diagnoses self-signed certificate on TLS 1.3', () => {
    const verdict = evaluateVerdict(
      makeInput({
        authorized: false,
        authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
      })
    );
    expect(verdict.grade).toBe('C');
    expect(verdict.authIssueKind).toBe('self_signed');
    expect(verdict.score).toBe(54);
    expect(verdict.badgeText).toBe('自签名证书');
    assertBreakdownMath(verdict);
  });

  it('gives an accurate Chrome CA message without misleading fix for a single self-signed cert', () => {
    const verdict = evaluateVerdict(
      makeInput({
        authorized: false,
        authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
        chain: [makeCert()],
      })
    );
    const chromeCa = verdict.scoreBreakdown.find((i) => i.id === 'chrome_ca');
    expect(chromeCa).toMatchObject({
      status: 'deduct',
      observed: '自签名证书（无公共 CA 链）',
      reason: '站点返回自签名叶证书，不含公共信任的根 CA 或中间 CA。',
    });
    expect(chromeCa?.fix).toBeUndefined();
    expect(verdict.recommendations.some((r) => r.includes('Chrome'))).toBe(false);
    assertBreakdownMath(verdict);
  });

  it('awards Grade S 100/100 for ML-DSA and Ed448 leaf keys, and Grade S 97/100 for Ed25519 leaf keys', () => {
    const mlDsaInput = makeInput();
    mlDsaInput.chain[0] = makeCert({ publicKeyType: 'ML-DSA', publicKeyDetail: 'ML-DSA-65', keyBits: null });
    const mlDsaVerdict = evaluateVerdict(mlDsaInput);
    expect([mlDsaVerdict.grade, mlDsaVerdict.score]).toEqual(['S', 100]);
    expect(mlDsaVerdict.scoreBreakdown.find((i) => i.id === 'cert_key')).toMatchObject({
      earned: 15,
      status: 'pass',
      reason: '站点叶证书已采用后量子签名公钥（ML-DSA）。',
    });
    assertBreakdownMath(mlDsaVerdict);

    const ed448Input = makeInput();
    ed448Input.chain[0] = makeCert({ publicKeyType: 'Ed448', publicKeyDetail: 'Ed448', keyBits: 448 });
    const ed448Verdict = evaluateVerdict(ed448Input);
    expect([ed448Verdict.grade, ed448Verdict.score]).toEqual(['S', 100]);
    expect(ed448Verdict.scoreBreakdown.find((i) => i.id === 'cert_key')?.earned).toBe(15);
    assertBreakdownMath(ed448Verdict);

    const ed25519Input = makeInput();
    ed25519Input.chain[0] = makeCert({ publicKeyType: 'Ed25519', publicKeyDetail: 'Ed25519', keyBits: 256 });
    const ed25519Verdict = evaluateVerdict(ed25519Input);
    expect([ed25519Verdict.grade, ed25519Verdict.score]).toEqual(['S', 97]);
    expect(ed25519Verdict.scoreBreakdown.find((i) => i.id === 'cert_key')?.earned).toBe(12);
    assertBreakdownMath(ed25519Verdict);
  });

  it('awards 0 key-exchange points to a Kyber group label on non-TLS-1.3 protocols', () => {
    for (const protocol of ['TLSv1.2', 'Unknown']) {
      const verdict = evaluateVerdict(
        makeInput({
          protocol,
          keyExchange: {
            name: 'X25519Kyber768Draft00',
            type: 'TLSGroup',
            size: null,
            isPostQuantum: false,
            isHybrid: false,
            summary: '',
          },
        })
      );
      expect(verdict.scoreBreakdown.find((i) => i.id === 'key_exchange')?.earned).toBe(0);
      assertBreakdownMath(verdict);
    }
  });

  it('includes PQC ClientHello intolerance diagnostic text and fix when pqcIntolerant is true', () => {
    const verdict = evaluateVerdict(
      makeInput({
        pqcIntolerant: true,
        keyExchange: {
          name: 'X25519',
          type: 'ECDH',
          size: 253,
          isPostQuantum: false,
          isHybrid: false,
          summary: '现代椭圆曲线密钥交换（经典强安全，未抗量子）',
        },
      })
    );
    const kx = verdict.scoreBreakdown.find((i) => i.id === 'key_exchange');
    expect(kx?.earned).toBe(18);
    expect(kx?.reason).toContain('后量子 ClientHello');
    expect(kx?.reason).toContain('自动回退经典握手');
    expect(kx?.fix).toContain('>1500B');
    expect(kx?.fix).toContain('X25519MLKEM768');
    expect(verdict.recommendations.some((r) => r.includes('>1500B'))).toBe(true);
    assertBreakdownMath(verdict);
  });

  it('does not falsely deduct expiring-soon points when leaf validTo is missing', () => {
    const input = makeInput();
    input.chain[0] = makeCert({ validFrom: '', validTo: '', daysRemaining: 0 });
    const verdict = evaluateVerdict(input);
    expect(verdict.authIssueKind).toBe('ok');
    expect(verdict.scoreBreakdown.find((i) => i.id === 'cert_trust')?.earned).toBe(20);
    assertBreakdownMath(verdict);
  });

  it('assigns Grade F (<= 34) with exact math for legacy TLS 1.1, weak RSA-1024, or weak RC4 cipher', () => {
    const legacyTls = evaluateVerdict(makeInput({ protocol: 'TLSv1.1' }));
    expect(legacyTls.grade).toBe('F');
    expect(legacyTls.score).toBeLessThanOrEqual(34);
    assertBreakdownMath(legacyTls);

    const weakRsa = evaluateVerdict(
      makeInput({
        chain: [makeCert({ publicKeyType: 'RSA', publicKeyDetail: 'RSA-1024', keyBits: 1024 })],
      })
    );
    expect(weakRsa.grade).toBe('F');
    expect(weakRsa.score).toBeLessThanOrEqual(34);
    assertBreakdownMath(weakRsa);

    const weakCipher = evaluateVerdict(
      makeInput({
        protocol: 'TLSv1.2',
        cipher: {
          name: 'RC4-SHA',
          standardName: 'TLS_RSA_WITH_RC4_128_SHA',
          version: 'TLSv1.2',
        },
      })
    );
    expect(weakCipher.grade).toBe('F');
    expect(weakCipher.score).toBeLessThanOrEqual(34);
    assertBreakdownMath(weakCipher);
  });
});

describe('scoring against current standards and Chrome transition', () => {
  const before = CHROME_P256_CA_EFFECTIVE_AT - 1;
  const at = CHROME_P256_CA_EFFECTIVE_AT;

  it.each(['intermediate', 'root'] as const)('applies the dated rule to a P-256 %s CA', (role) => {
    const input = makeInput();
    const affected = makeCert({ role, subjectCN: 'Affected issuer', publicKeyDetail: 'ECDSA P-256', keyBits: 256 });
    input.chain = role === 'root' ? [input.chain[0], affected] : [input.chain[0], affected, input.chain[1]];
    const pending = evaluateVerdict(input, before);
    const effective = evaluateVerdict(input, at);

    expect([pending.grade, pending.score, pending.scoringVersion]).toEqual(['A', 89, '2026-12.2']);
    expect([effective.grade, effective.score, effective.scoringVersion]).toEqual(['C', 54, '2026-12.2+chrome-2027-03-15']);
    expect(pending.scoreBreakdown.find(({ id }) => id === 'chrome_ca')).toMatchObject({ deduction: 0, max: 0, observed: '待迁移 · Affected issuer' });
    expect(effective.scoreBreakdown.find(({ id }) => id === 'chrome_ca')).toMatchObject({ deduction: 0, max: 0, observed: '命中停信规则 · Affected issuer' });
    expect(effective.scoreBreakdown.find(({ id }) => id === 'cert_trust')?.earned).toBe(20);
    expect([pending, effective].map((v) => chromeCaGate(v.scoreBreakdown.find(({ id }) => id === 'chrome_ca')!))).toEqual(['未通过', '未通过']);
    expect([pending.rawScore, effective.rawScore]).toEqual([100, 100]);
    expect(pending.scoreBreakdown.find(({ id }) => id === 'grade_cap')?.reason).toBe(
      '评为 S 级还需确认根 CA 和中间 CA 符合 Chrome 迁移要求（待迁移 · Affected issuer）。',
    );
    assertBreakdownMath(pending);
    assertBreakdownMath(effective);
  });

  it.each([
    { publicKeyType: 'ECDSA', publicKeyDetail: 'ECDSA P-256', keyBits: 256 },
    { publicKeyType: 'RSA', publicKeyDetail: 'RSA-2048', keyBits: 2048 },
  ] as const)('recognizes $publicKeyDetail leaf at the baseline without flagging the CA', (key) => {
    const input = makeInput();
    input.chain[0] = makeCert(key);
    const verdict = evaluateVerdict(input, at);
    expect([verdict.grade, verdict.score]).toEqual(['S', 97]);
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'cert_key')?.earned).toBe(12);
    expect(chromeCaGate(verdict.scoreBreakdown.find(({ id }) => id === 'chrome_ca')!)).toBe('通过');
    assertBreakdownMath(verdict);
  });

  it('records insufficient CA evidence when the observed chain lacks the root', () => {
    const verdict = evaluateVerdict(makeInput({ chain: [makeCert()] }), at);
    expect(verdict.grade).toBe('A');
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'chrome_ca')).toMatchObject({ deduction: 0, observed: 'CA 信息不全' });
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'grade_cap')?.reason).toContain('CA 信息不全');
    expect(chromeCaGate(verdict.scoreBreakdown.find(({ id }) => id === 'chrome_ca')!)).toBe('待核对');
    assertBreakdownMath(verdict);
  });

  it.each(['X25519MLKEM768', 'SecP256r1MLKEM768', 'SecP384r1MLKEM1024'])('awards full key exchange credit for RFC 10024 group %s', (name) => {
    const input = makeInput();
    const verdict = evaluateVerdict({ ...input, keyExchange: { ...input.keyExchange, name } }, at);
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'key_exchange')?.earned).toBe(30);
    expect(verdict.grade).toBe('S');
  });

  it('keeps a post-quantum signing key separate from a classic key exchange', () => {
    const input = makeInput();
    input.chain[0] = makeCert({ publicKeyType: 'ML-DSA', publicKeyDetail: 'ML-DSA-65', keyBits: null });
    input.keyExchange = { name: 'X25519', type: 'ECDH', size: 253, isPostQuantum: false, isHybrid: false, summary: '' };
    const verdict = evaluateVerdict(input, before);
    expect(verdict.grade).toBe('A');
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'key_exchange')?.earned).toBe(18);
    assertBreakdownMath(verdict);
  });

  it.each([
    { name: 'X25519Kyber768Draft00', expected: 14 },
    { name: 'ML-DSA-65', expected: 0 },
    { name: 'Unknown-PQ-TLSGroup', expected: 0 },
  ])('assigns limited evidence credit to $name', ({ name, expected }) => {
    const input = makeInput();
    const verdict = evaluateVerdict({ ...input, keyExchange: { ...input.keyExchange, name } }, before);
    expect(verdict.grade).toBe('B');
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'key_exchange')?.earned).toBe(expected);
  });

  it.each(['TLS_DHE_RSA_WITH_AES_128_GCM_SHA256', 'TLS_RSA_WITH_AES_128_GCM_SHA256'])('applies RFC 10015 to %s on TLS 1.2', (name) => {
    const input = makeInput({ protocol: 'TLSv1.2' });
    input.cipher = { name, standardName: name, version: 'TLSv1.2' };
    input.keyExchange = { name: 'Unknown', type: 'Unknown', size: null, isPostQuantum: false, isHybrid: false, summary: '' };
    const verdict = evaluateVerdict(input, before);
    expect([verdict.grade, verdict.score]).toEqual(['C', 54]);
    expect(verdict.scoreBreakdown.find(({ id }) => id === 'key_exchange')?.reason).toContain('RFC 10015');
    assertBreakdownMath(verdict);
  });
});

describe('compareBattle', () => {
  it('declares the PQC-enabled S-grade domain as winner over classical A-grade domain', () => {
    const pqInput = makeInput({ domain: 'cloudflare.com' });
    const classicInput = makeInput({
      domain: 'github.com',
      keyExchange: {
        name: 'X25519',
        type: 'ECDH',
        size: 253,
        isPostQuantum: false,
        isHybrid: false,
        summary: '经典',
      },
    });

    const left: ProbeResult = {
      ok: true,
      domain: 'cloudflare.com',
      displayDomain: 'cloudflare.com',
      resolvedIp: '104.16.132.229',
      protocol: pqInput.protocol,
      keyExchange: pqInput.keyExchange,
      cipher: pqInput.cipher,
      alpn: 'h2',
      authorized: true,
      authorizationError: null,
      latencyMs: 90,
      chain: pqInput.chain,
      inferredEdge: 'Cloudflare',
      verdict: evaluateVerdict(pqInput),
      checkedAt: new Date().toISOString(),
      cached: false,
    };

    const right: ProbeResult = {
      ...left,
      domain: 'github.com',
      displayDomain: 'github.com',
      keyExchange: classicInput.keyExchange,
      verdict: evaluateVerdict(classicInput),
    };

    const battle = compareBattle(left, right);
    expect(battle.winner).toBe('left');
    expect(battle.headline).toContain('cloudflare.com');
  });
});
