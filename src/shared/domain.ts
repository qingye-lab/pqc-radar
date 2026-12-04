export type NormalizeDomainResult =
  | { ok: true; domain: string; displayDomain: string }
  | { ok: false; error: string };

const BLOCKED_TLDS = new Set([
  'local',
  'localhost',
  'internal',
  'lan',
  'home',
  'corp',
  'intranet',
  'arpa',
  'localdomain',
]);

const DNS_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/**
 * Normalizes and validates user-supplied domain input.
 * Strips scheme, path, query, fragment, credentials, port, and trailing dot.
 * Converts IDNs to ASCII punycode and rejects raw IP literals & local hostnames.
 */
export function normalizeDomain(rawInput: string): NormalizeDomainResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入要检测的域名，例如 cloudflare.com' };
  }

  if (trimmed.length > 512) {
    return { ok: false, error: '输入内容过长，请输入标准域名' };
  }

  // Strip whitespace inside accidental copy-paste? Reject spaces inside host.
  if (/\s/.test(trimmed)) {
    return { ok: false, error: '域名中不能包含空格' };
  }

  // Restrict URL schemes to bare hostnames or explicit http:// / https://
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return { ok: false, error: '仅支持域名或 http/https 网址' };
    }
  }
  const withScheme = schemeMatch ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: '域名格式无效，请检查拼写（例如 example.com）' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '仅支持域名或 http/https 网址' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '请勿在域名中包含认证凭据' };
  }

  let hostname = parsed.hostname.toLowerCase();
  // Strip trailing dot for FQDN
  if (hostname.endsWith('.')) {
    hostname = hostname.slice(0, -1);
  }

  if (!hostname) {
    return { ok: false, error: '无法解析有效域名' };
  }

  // Reject raw IPv6 literal (URL.hostname keeps brackets like [::1]) or raw IPv4 literal
  if (hostname.startsWith('[') || hostname.endsWith(']') || isIPv4Literal(hostname) || hostname.includes(':')) {
    return { ok: false, error: '出于安全策略，请使用公网域名而非直接输入 IP 地址' };
  }

  if (hostname.length > 253) {
    return { ok: false, error: '域名总长度不能超过 253 个字符' };
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return { ok: false, error: '请输入包含顶级后缀的完整域名（例如 cloudflare.com）' };
  }

  for (const label of labels) {
    if (!label || label.length > 63 || !DNS_LABEL_REGEX.test(label)) {
      return { ok: false, error: `域名包含非法标签 "${label}"` };
    }
  }

  const tld = labels[labels.length - 1];
  // TLD must not be all numeric (also catches numeric IP tricks)
  if (/^\d+$/.test(tld) || tld.length < 2) {
    return { ok: false, error: '顶级域名格式无效' };
  }

  if (hostname === 'localhost' || BLOCKED_TLDS.has(tld)) {
    return { ok: false, error: '出于 SSRF 防护策略，禁止探测本地或内网域名' };
  }

  // Preserve readable display domain (if user typed clean non-punycode unicode)
  let displayDomain = hostname;
  try {
    const cleanedDisplay = trimmed
      .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
      .split(/[/?#]/)[0]
      .replace(/:\d+$/, '')
      .replace(/\.$/, '')
      .toLowerCase();
    const hasUnsafeDisplayChars = /[\p{Cf}\p{Cc}\p{Cs}\s]/u.test(cleanedDisplay);
    if (
      cleanedDisplay &&
      !hasUnsafeDisplayChars &&
      !cleanedDisplay.includes('@') &&
      cleanedDisplay !== hostname &&
      hostname.includes('xn--')
    ) {
      displayDomain = cleanedDisplay;
    }
  } catch {
    displayDomain = hostname;
  }

  return { ok: true, domain: hostname, displayDomain };
}

export function isIPv4Literal(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    result = ((result << 8) | n) >>> 0;
  }
  return result;
}

interface CidrBlock {
  base: number;
  mask: number;
  reason: string;
}

function makeIPv4Cidr(ip: string, prefixLen: number, reason: string): CidrBlock {
  const base = ipv4ToUint32(ip)!;
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return { base: (base & mask) >>> 0, mask, reason };
}

const BLOCKED_IPV4_CIDRS: CidrBlock[] = [
  makeIPv4Cidr('0.0.0.0', 8, 'unspecified/current network (0.0.0.0/8)'),
  makeIPv4Cidr('10.0.0.0', 8, 'private RFC1918 (10.0.0.0/8)'),
  makeIPv4Cidr('100.64.0.0', 10, 'CGNAT shared space (100.64.0.0/10)'),
  makeIPv4Cidr('127.0.0.0', 8, 'loopback (127.0.0.0/8)'),
  makeIPv4Cidr('169.254.0.0', 16, 'link-local / cloud metadata (169.254.0.0/16)'),
  makeIPv4Cidr('172.16.0.0', 12, 'private RFC1918 (172.16.0.0/12)'),
  makeIPv4Cidr('192.0.0.0', 24, 'IETF protocol assignment (192.0.0.0/24)'),
  makeIPv4Cidr('192.0.2.0', 24, 'TEST-NET-1 (192.0.2.0/24)'),
  makeIPv4Cidr('192.168.0.0', 16, 'private RFC1918 (192.168.0.0/16)'),
  makeIPv4Cidr('198.18.0.0', 15, 'benchmarking (198.18.0.0/15)'),
  makeIPv4Cidr('198.51.100.0', 24, 'TEST-NET-2 (198.51.100.0/24)'),
  makeIPv4Cidr('203.0.113.0', 24, 'TEST-NET-3 (203.0.113.0/24)'),
  makeIPv4Cidr('224.0.0.0', 4, 'multicast (224.0.0.0/4)'),
  makeIPv4Cidr('240.0.0.0', 4, 'reserved / broadcast (240.0.0.0/4)'),
];

function checkIPv4(ip: string): { blocked: boolean; reason?: string } {
  const num = ipv4ToUint32(ip);
  if (num === null) {
    return { blocked: true, reason: 'invalid IPv4 address' };
  }
  for (const cidr of BLOCKED_IPV4_CIDRS) {
    if (((num & cidr.mask) >>> 0) === cidr.base) {
      return { blocked: true, reason: cidr.reason };
    }
  }
  return { blocked: false };
}

/**
 * Parses an IPv6 address string (with optional embedded IPv4 tail or zone id)
 * into 8 16-bit unsigned integer groups.
 */
function parseIPv6Groups(rawIp: string): number[] | null {
  // Strip zone index (e.g. fe80::1%en0)
  const ip = rawIp.split('%')[0].toLowerCase().trim();
  if (!ip) return null;

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  let working = ip;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    const v4Num = ipv4ToUint32(v4Part);
    if (v4Num === null) return null;
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const nums: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      nums.push(parseInt(token, 16));
    }
    return nums;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0]);
    if (!groups || groups.length !== 8) return null;
    return groups;
  }

  const left = parseSegment(doubleColonParts[0]);
  const right = parseSegment(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function groupsToIPv4(hi16: number, lo16: number): string {
  const b1 = (hi16 >>> 8) & 0xff;
  const b2 = hi16 & 0xff;
  const b3 = (lo16 >>> 8) & 0xff;
  const b4 = lo16 & 0xff;
  return `${b1}.${b2}.${b3}.${b4}`;
}

function checkIPv6(ip: string): { blocked: boolean; reason?: string } {
  const g = parseIPv6Groups(ip);
  if (!g) {
    return { blocked: true, reason: 'invalid IPv6 address' };
  }

  const allZeroPrefix6 =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;

  // ::/128 unspecified
  if (allZeroPrefix6 && g[6] === 0 && g[7] === 0) {
    return { blocked: true, reason: 'IPv6 unspecified (::/128)' };
  }

  // ::1/128 loopback
  if (allZeroPrefix6 && g[6] === 0 && g[7] === 1) {
    return { blocked: true, reason: 'IPv6 loopback (::1/128)' };
  }

  // Deprecated IPv4-compatible ::/96
  if (allZeroPrefix6) {
    const embedded = groupsToIPv4(g[6], g[7]);
    const v4Check = checkIPv4(embedded);
    return {
      blocked: true,
      reason: v4Check.blocked
        ? `IPv4-compatible IPv6 (${v4Check.reason})`
        : 'deprecated IPv4-compatible IPv6 (::/96)',
    };
  }

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    const embedded = groupsToIPv4(g[6], g[7]);
    const v4Check = checkIPv4(embedded);
    if (v4Check.blocked) {
      return { blocked: true, reason: `IPv4-mapped IPv6 (${v4Check.reason})` };
    }
    return { blocked: false };
  }

  // ::ffff:0:0:0/96 IPv4-translated
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0xffff &&
    g[5] === 0
  ) {
    const embedded = groupsToIPv4(g[6], g[7]);
    const v4Check = checkIPv4(embedded);
    return {
      blocked: true,
      reason: v4Check.blocked
        ? `IPv4-translated IPv6 (${v4Check.reason})`
        : 'IPv4-translated IPv6 (::ffff:0:0:0/96)',
    };
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    const embedded = groupsToIPv4(g[6], g[7]);
    const v4Check = checkIPv4(embedded);
    if (v4Check.blocked || g[2] === 0x0001) {
      return { blocked: true, reason: 'NAT64 private/embedded IPv4 (64:ff9b::/96)' };
    }
  }

  // 100::/64 Discard-Only
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) {
    return { blocked: true, reason: 'IPv6 discard prefix (100::/64)' };
  }

  // fc00::/7 Unique Local Address (ULA)
  if ((g[0] & 0xfe00) === 0xfc00) {
    return { blocked: true, reason: 'IPv6 unique local address (fc00::/7)' };
  }

  // fe80::/10 Link-Local
  if ((g[0] & 0xffc0) === 0xfe80) {
    return { blocked: true, reason: 'IPv6 link-local (fe80::/10)' };
  }

  // fec0::/10 Deprecated Site-Local
  if ((g[0] & 0xffc0) === 0xfec0) {
    return { blocked: true, reason: 'IPv6 site-local (fec0::/10)' };
  }

  // ff00::/8 Multicast
  if ((g[0] & 0xff00) === 0xff00) {
    return { blocked: true, reason: 'IPv6 multicast (ff00::/8)' };
  }

  // Allowlist only Global Unicast 2000::/3 (blocks unassigned/reserved/SRv6 5f00::/16, etc.)
  if ((g[0] & 0xe000) !== 0x2000) {
    return { blocked: true, reason: 'IPv6 non-global unicast range' };
  }

  // 2001::/23 IETF Protocol Assignments (Teredo 2001:0000::/32, Benchmarking 2001:2::/48, ORCHID/ORCHIDv2)
  if (g[0] === 0x2001 && (g[1] & 0xfe00) === 0) {
    return { blocked: true, reason: 'IPv6 IETF protocol assignment / Teredo (2001::/23)' };
  }

  // 2001:db8::/32 Documentation
  if (g[0] === 0x2001 && g[1] === 0x0db8) {
    return { blocked: true, reason: 'IPv6 documentation range (2001:db8::/32)' };
  }

  // 3fff::/20 Documentation (RFC 9637)
  if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) {
    return { blocked: true, reason: 'IPv6 documentation range (3fff::/20)' };
  }

  // 2002::/16 6to4 (extract embedded IPv4 in g[1], g[2])
  if (g[0] === 0x2002) {
    const embedded = groupsToIPv4(g[1], g[2]);
    const v4Check = checkIPv4(embedded);
    if (v4Check.blocked) {
      return { blocked: true, reason: `6to4 embedded IPv4 (${v4Check.reason})` };
    }
  }

  return { blocked: false };
}

/**
 * Checks whether an IPv4 or IPv6 address is private, loopback, link-local,
 * CGNAT, ULA, multicast, cloud metadata, or otherwise unsafe for outbound SSRF probes.
 */
export function isBlockedIp(ip: string): { blocked: boolean; reason?: string } {
  const cleaned = ip.trim();
  if (!cleaned) {
    return { blocked: true, reason: 'empty IP address' };
  }
  if (cleaned.includes(':')) {
    return checkIPv6(cleaned);
  }
  return checkIPv4(cleaned);
}

/**
 * Validates all DNS-resolved records for a domain and returns deduplicated safe target IPs
 * ordered IPv4 first, then IPv6.
 * Rejects the entire lookup if ANY returned IP points to a private/blocked range.
 */
export function selectSafeIps(
  records: ReadonlyArray<{ address: string; family: number }>
): { ok: true; targets: Array<{ ip: string; family: number }> } | { ok: false; error: string } {
  if (records.length === 0) {
    return { ok: false, error: 'DNS 未返回任何可用 IP 记录' };
  }

  const ipv4Targets: Array<{ ip: string; family: number }> = [];
  const ipv6Targets: Array<{ ip: string; family: number }> = [];
  const seen = new Set<string>();

  for (const record of records) {
    const check = isBlockedIp(record.address);
    if (check.blocked) {
      return {
        ok: false,
        error: `目标域名解析至受限内网或保留地址（${check.reason}），已触发 SSRF 防护拦截`,
      };
    }

    const ip = record.address.trim();
    const dedupeKey = ip.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (record.family === 4) {
      ipv4Targets.push({ ip, family: 4 });
    } else {
      ipv6Targets.push({ ip, family: record.family });
    }
  }

  return { ok: true, targets: [...ipv4Targets, ...ipv6Targets] };
}

/**
 * Validates all DNS-resolved records for a domain and selects a safe target IP.
 * Rejects the entire lookup if ANY returned IP points to a private/blocked range.
 */
export function selectSafeIp(
  records: ReadonlyArray<{ address: string; family: number }>
): { ok: true; ip: string; family: number } | { ok: false; error: string } {
  const safe = selectSafeIps(records);
  if (!safe.ok) {
    return safe;
  }
  return { ok: true, ip: safe.targets[0].ip, family: safe.targets[0].family };
}
