import type { PresetDomain } from './types.js';

export const PRESET_DOMAINS: PresetDomain[] = [
  { domain: 'cloudflare.com', label: 'Cloudflare', category: 'global' },
  { domain: 'google.com', label: 'Google', category: 'global' },
  { domain: 'apple.com', label: 'Apple', category: 'global' },
  { domain: 'github.com', label: 'GitHub', category: 'global' },
  { domain: 'openai.com', label: 'OpenAI', category: 'ai' },
  { domain: 'anthropic.com', label: 'Anthropic', category: 'ai' },
  { domain: 'microsoft.com', label: 'Microsoft', category: 'global' },
  { domain: 'bilibili.com', label: 'Bilibili', category: 'cn' },
  { domain: 'qq.com', label: '腾讯 QQ', category: 'cn' },
  { domain: 'baidu.com', label: '百度', category: 'cn' },
  { domain: 'zhihu.com', label: '知乎', category: 'cn' },
];

export const BATTLE_PRESETS: Array<{ left: string; right: string }> = [
  { left: 'cloudflare.com', right: 'github.com' },
  { left: 'anthropic.com', right: 'openai.com' },
  { left: 'google.com', right: 'apple.com' },
  { left: 'bilibili.com', right: 'zhihu.com' },
];

export interface UpgradeSnippet {
  id: 'cloudflare' | 'nginx' | 'caddy' | 'go';
  name: string;
  summary: string;
  steps: readonly string[];
  code?: string;
  sources: ReadonlyArray<{ label: string; href: string }>;
}

export const UPGRADE_SNIPPETS: readonly UpgradeSnippet[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    summary: '以下设置适用于开启 Cloudflare 代理的域名。',
    steps: [
      '在 SSL/TLS → Edge Certificates 启用 TLS 1.3。Cloudflare 会与兼容客户端自动协商 X25519MLKEM768。',
      'Universal SSL 的边缘证书由 Cloudflare 签发和续期。若观测链命中 P-256 CA 规则，请跟进托管方的迁移安排。可选择签发机构的证书产品也要核对实际签发链。',
      '如需升级 Cloudflare 到源站的连接，请在源站启用 TLS 1.3 与混合密钥交换，再检查 Cloudflare 的 Automatic key exchange 设置及源站握手记录。',
    ],
    sources: [
      { label: 'Cloudflare 后量子配置', href: 'https://developers.cloudflare.com/use-cases/solutions/protect-traffic-post-quantum-encryption/' },
      { label: '边缘证书与签发机构', href: 'https://developers.cloudflare.com/ssl/edge-certificates/' },
    ],
  },
  {
    id: 'nginx',
    name: 'Nginx',
    summary: '适用于以 OpenSSL 3.5 或更高版本运行的 Nginx。',
    steps: [
      '用 nginx -V 确认 Nginx 使用的 OpenSSL 版本。OpenSSL 3.5 的默认组包含 X25519MLKEM768。若已有显式 Groups 配置，请检查它是否覆盖默认组。',
      '把示例合并到 http 块或对应监听地址的默认 HTTPS server 块。按需保留 TLS 1.2，兼容连接使用 ECDHE 与 AEAD 套件。',
      '更换证书时，让 ssl_certificate 指向含新中间证书的 fullchain.pem，保留对应私钥配置。通过 nginx -t 后再重载。',
    ],
    code: `ssl_protocols TLSv1.2 TLSv1.3;
ssl_ecdh_curve auto;
ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20:!aNULL';`,
    sources: [
      { label: 'Nginx TLS 指令', href: 'https://nginx.org/en/docs/http/ngx_http_ssl_module.html' },
      { label: 'OpenSSL 默认密钥交换组', href: 'https://docs.openssl.org/3.5/man3/SSL_CTX_set1_curves/' },
    ],
  },
  {
    id: 'caddy',
    name: 'Caddy',
    summary: '使用以 Go 1.24 或更高版本构建的 Caddy，保留 TLS 默认协议和握手组。',
    steps: [
      '用 caddy build-info 核对实际 Go 版本。Go 1.24 起，默认 TLS 1.3 组包含 X25519MLKEM768。已有 curves 限制时，请确认它保留该混合组。',
      '使用 Caddy 自动签发时，站点的 key_type p384 可为新申请的证书生成 P-384 公钥。通过签发渠道处理受影响的 CA 链，并确认换发后的证书已经生效。',
      '合并到现有站点配置后，先运行 caddy validate --config /etc/caddy/Caddyfile，再按部署方式重载。',
    ],
    code: `example.com {
    tls {
        key_type p384
    }
    reverse_proxy 127.0.0.1:3000
}`,
    sources: [
      { label: 'Caddy TLS 与 key_type', href: 'https://caddyserver.com/docs/caddyfile/directives/tls' },
      { label: 'Go 默认密钥交换组', href: 'https://pkg.go.dev/crypto/tls#Config' },
    ],
  },
  {
    id: 'go',
    name: 'Go',
    summary: '适用于 Go 1.24 或更高版本直接提供公网 HTTPS 的服务。',
    steps: [
      '保留 crypto/tls 默认 CurvePreferences，Go 会为兼容客户端提供 X25519MLKEM768。检查现有曲线白名单和 GODEBUG 设置。',
      '将 TLSConfig 合并到现有 http.Server，并保留业务 Handler。示例要求 TLS 1.3，升级前核对客户端兼容性。',
      '用新证书的 fullchain.pem 及对应私钥启动 HTTPS 服务。通过实际握手检查协商组和签发链。',
    ],
    code: `package main

import (
    "crypto/tls"
    "log"
    "net/http"
)

func main() {
    server := &http.Server{
        Addr: ":443",
        TLSConfig: &tls.Config{
            MinVersion: tls.VersionTLS13,
        },
    }

    log.Fatal(server.ListenAndServeTLS("fullchain.pem", "privkey.pem"))
}`,
    sources: [
      { label: 'Go TLS 配置', href: 'https://pkg.go.dev/crypto/tls#Config' },
      { label: 'http.Server.ListenAndServeTLS', href: 'https://pkg.go.dev/net/http#Server.ListenAndServeTLS' },
    ],
  },
];

export interface QingyeToolLink {
  title: string;
  path: string;
  badge: string;
  description: string;
}

export const QINGYE_TOOLS: QingyeToolLink[] = [
  {
    title: '后量子密码工作台',
    path: '/pqc',
    badge: 'ML-KEM / ML-DSA',
    description: '在浏览器本地亲手体验 NIST FIPS 203/204 密钥封装、签名验签与算法性能对比。',
  },
  {
    title: 'X.509 证书抗量子解析',
    path: '/cert',
    badge: 'PEM / DER',
    description: '粘贴任意服务器证书，深度拆解公钥算法、SAN 域名、信任链与抗量子迁移建议。',
  },
  {
    title: '多算法密钥对生成',
    path: '/password',
    badge: 'Ed25519 / RSA / Key',
    description: '纯离线生成高熵密码与现代非对称密钥对，零上传，打开即用。',
  },
];
