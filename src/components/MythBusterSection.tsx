import { Plus } from 'lucide-react';
import { GRADE_CAPS, SCORE_WEIGHTS } from '../shared/scoringPolicy';

const QUESTIONS = [
  {
    title: '量子锁测的是什么？',
    answer: '量子锁从探针节点发起一次 HTTPS 握手，记录实际协商的 TLS 版本和密钥交换组。证书校验结果来自探针的 Node.js / OpenSSL 信任库。判断 Chrome 是否信任该站点时，请检查 Chrome 实际采用的证书链和信任政策。',
  },
  {
    title: 'X25519MLKEM768 是什么？',
    answer: '它把经典的 X25519 和后量子算法 ML-KEM-768 组合用于 TLS 密钥交换，目的是降低今天截获的流量未来被解密的风险。网站证书采用的签名算法需要另行查看。',
  },
  {
    title: '评分是怎么来的？',
    answer: `先加总传输协议 ${SCORE_WEIGHTS.protocol} 分、密钥交换 ${SCORE_WEIGHTS.key_exchange} 分、密码套件 ${SCORE_WEIGHTS.cipher} 分、探针证书校验 ${SCORE_WEIGHTS.cert_trust} 分和网站证书公钥 ${SCORE_WEIGHTS.cert_key} 分。再应用安全上限，取合计和上限中的较低值。最终分决定等级：S ${GRADE_CAPS.A + 1}–${GRADE_CAPS.S}、A ${GRADE_CAPS.B + 1}–${GRADE_CAPS.A}、B ${GRADE_CAPS.C + 1}–${GRADE_CAPS.B}、C ${GRADE_CAPS.F + 1}–${GRADE_CAPS.C}、F 0–${GRADE_CAPS.F}。分值和区间由量子锁定义。`,
    sources: [
      { label: 'TLS 安全建议', url: 'https://www.rfc-editor.org/info/rfc9325/' },
      { label: 'TLS 1.2 废弃组', url: 'https://datatracker.ietf.org/doc/html/rfc10015' },
      { label: 'TLS 混合组 RFC 10024', url: 'https://datatracker.ietf.org/doc/html/rfc10024' },
      { label: 'CA/Browser Forum 基线', url: 'https://cabforum.org/working-groups/server/baseline-requirements/requirements/' },
    ],
  },
  {
    title: '协议、密钥交换和密码套件分别怎么计分？',
    answer: '传输协议按 TLS 1.3（20 分）、TLS 1.2（12 分）、淘汰或未知版本（0 分）计分。密钥交换按标准混合组（30 分）、其他已识别的 TLS 1.3 ML-KEM 组（24 分）、经典 ECDHE（18 分）、Kyber 草案组或 TLS 1.3 临时有限域 DH（14 分）、已废弃或未知交换（0 分）计分。密码套件按 AES-GCM、ChaCha20-Poly1305、标准 AES-CCM（各 15 分）、AES-CCM_8（9 分）、CBC（6 分）、弱套件或未知套件（0 分）计分。检测详情展示本次协商值和对应依据。',
  },
  {
    title: '评级上限如何看证书链？',
    answer: 'S 级要求 TLS 1.3 标准混合密钥交换、现代 AEAD、探针证书校验通过并满足有效期要求、网站证书公钥符合基线，以及能完整判读根 CA 和中间 CA 且未发现 P-256 CA。发现任一 P-256 CA，迁移期限前最高 A（89 分），期限后最高 C（54 分）。缺少 CA 证据时标为待核对，暂不评 S；探针校验实际失败时最高 C。检测详情会列出本次触发的条件。',
  },
  {
    title: 'Chrome 何时停止信任 P-256 CA？',
    answer: 'Google 公告称，Chrome 计划自 2027 年 3 月 15 日起停止默认信任使用 ECDSA P-256 公钥的根 CA 和中间 CA。受影响的站点需在期限前换发证书，并重新配置受信任的证书链。Google 也强烈建议迁移网站自身的 P-256 叶证书公钥。量子锁在生效前将受影响链评为最高 A 级，生效后最高 C 级。新签证书可优先选 ECDSA P-384，需要 RSA 时选 RSA-3072。',
    sources: [
      { label: 'Google Chrome 公告', url: 'https://blog.google/security/keeping-https-connections-safe-in-chrome/' },
      { label: 'Let’s Encrypt 换证建议', url: 'https://letsencrypt.org/2026/12/03/crypto-algorithms.html' },
    ],
  },
  {
    title: '近期密码学研究发现了什么？',
    answer: 'Anthropic 复原了 P-256 等标准曲线的参数种子来源。英国 NCSC 对近期格密码研究的评估指出，论文中的理论攻击需要远超现实计算能力的资源。NIST 继续认可现行后量子密码标准，并建议优先迁移高风险系统。',
    sources: [
      { label: 'Anthropic 曲线研究', url: 'https://www.anthropic.com/research/ecdsa-curve-origins' },
      { label: '英国 NCSC 研究评估', url: 'https://www.ncsc.gov.uk/sites/default/files/2026-12/NCSC-statement-on-recent-post-quantum-cryptography-research.pdf' },
      { label: 'NIST 声明', url: 'https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security' },
    ],
  },
];

export function MythBusterSection() {
  return (
    <section aria-labelledby="method-title" className="method-section">
      <h2 id="method-title" className="section-title">检测说明</h2>
      <div className="method-questions">
        {QUESTIONS.map(({ title, answer, sources }) => (
          <details key={title}>
            <summary>
              {title}
              <Plus size={16} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
            {sources && (
              <ul className="method-sources" aria-label="原始资料">
                {sources.map(({ label, url }) => (
                  <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{label}</a></li>
                ))}
              </ul>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}
