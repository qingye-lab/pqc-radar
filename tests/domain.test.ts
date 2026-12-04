import { describe, expect, it } from 'vitest';
import { isBlockedIp, normalizeDomain, selectSafeIp } from '../src/shared/domain';

describe('normalizeDomain', () => {
  it('normalizes bare domains, URLs, ports, paths, and trailing dots', () => {
    expect(normalizeDomain('cloudflare.com')).toEqual({
      ok: true,
      domain: 'cloudflare.com',
      displayDomain: 'cloudflare.com',
    });

    expect(normalizeDomain('  HTTPS://GitHub.COM:443/org/repo?tab=1#top  ')).toEqual({
      ok: true,
      domain: 'github.com',
      displayDomain: 'github.com',
    });

    expect(normalizeDomain('google.com.')).toEqual({
      ok: true,
      domain: 'google.com',
      displayDomain: 'google.com',
    });
  });

  it('supports IDN domains via punycode normalization', () => {
    const res = normalizeDomain('例子.测试');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.domain).toBe('xn--fsqu00a.xn--0zwm56d');
      expect(res.displayDomain).toBe('例子.测试');
    }
  });

  it('rejects empty, invalid, local, credentialed, and raw IP inputs', () => {
    expect(normalizeDomain('').ok).toBe(false);
    expect(normalizeDomain('   ').ok).toBe(false);
    expect(normalizeDomain('localhost').ok).toBe(false);
    expect(normalizeDomain('api.localhost').ok).toBe(false);
    expect(normalizeDomain('printer.local').ok).toBe(false);
    expect(normalizeDomain('db.internal').ok).toBe(false);
    expect(normalizeDomain('127.0.0.1').ok).toBe(false);
    expect(normalizeDomain('8.8.8.8').ok).toBe(false);
    expect(normalizeDomain('[::1]').ok).toBe(false);
    expect(normalizeDomain('https://user:pass@example.com').ok).toBe(false);
    expect(normalizeDomain('singlelabel').ok).toBe(false);
    expect(normalizeDomain('bad host.com').ok).toBe(false);
    expect(normalizeDomain('-invalid.example.com').ok).toBe(false);
  });
});

describe('isBlockedIp (SSRF IPv4 & IPv6 protection)', () => {
  it('blocks private, loopback, link-local, CGNAT, metadata, multicast, and reserved IPv4 ranges', () => {
    const blockedV4 = [
      '0.0.0.0',
      '0.1.2.3',
      '10.0.0.1',
      '10.255.255.254',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254', // AWS/GCP/Azure metadata
      '169.254.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.0.2.1',
      '192.168.0.1',
      '192.168.1.254',
      '198.18.0.1',
      '198.51.100.10',
      '203.0.113.5',
      '224.0.0.1',
      '239.255.255.250',
      '240.0.0.1',
      '255.255.255.255',
    ];

    for (const ip of blockedV4) {
      expect(isBlockedIp(ip).blocked, `expected IPv4 ${ip} to be blocked`).toBe(true);
    }
  });

  it('allows legitimate public IPv4 addresses', () => {
    const publicV4 = [
      '1.1.1.1',
      '8.8.8.8',
      '104.16.132.229',
      '140.82.114.4',
      '172.15.255.255',
      '172.32.0.1',
      '100.63.255.255',
      '100.128.0.1',
      '192.169.1.1',
    ];

    for (const ip of publicV4) {
      expect(isBlockedIp(ip).blocked, `expected IPv4 ${ip} to be allowed`).toBe(false);
    }
  });

  it('blocks loopback, unspecified, ULA, link-local, multicast, and IPv4-mapped private IPv6', () => {
    const blockedV6 = [
      '::',
      '::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%en0',
      'febf::abcd',
      'ff02::1',
      '2001:db8::1',
      '100::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.5',
      '::ffff:7f00:1',
      '64:ff9b::10.0.0.1',
      '64:ff9b::169.254.169.254',
      '2002:7f00:0001::1',
    ];

    for (const ip of blockedV6) {
      expect(isBlockedIp(ip).blocked, `expected IPv6 ${ip} to be blocked`).toBe(true);
    }
  });

  it('allows legitimate public IPv6 addresses', () => {
    const publicV6 = [
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '2400:cb00:2048:1::6810:84e5',
      '::ffff:1.1.1.1',
    ];

    for (const ip of publicV6) {
      expect(isBlockedIp(ip).blocked, `expected IPv6 ${ip} to be allowed`).toBe(false);
    }
  });
});

describe('selectSafeIp', () => {
  it('prefers validated IPv4 and rejects the entire set if any record is private', () => {
    const safe = selectSafeIp([
      { address: '2606:4700:4700::1111', family: 6 },
      { address: '104.16.132.229', family: 4 },
    ]);
    expect(safe).toEqual({ ok: true, ip: '104.16.132.229', family: 4 });

    const mixedBypass = selectSafeIp([
      { address: '104.16.132.229', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]);
    expect(mixedBypass.ok).toBe(false);
  });
});
