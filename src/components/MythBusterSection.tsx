import { Plus } from 'lucide-react';
import { SCORE_WEIGHTS } from '../shared/scoringPolicy';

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
    answer: `满分 100 分。传输协议 ${SCORE_WEIGHTS.protocol} 分、密钥交换 ${SCORE_WEIGHTS.key_exchange} 分、密码套件 ${SCORE_WEIGHTS.cipher} 分、探针证书校验 ${SCORE_WEIGHTS.cert_trust} 分、Chrome CA 迁移 ${SCORE_WEIGHTS.chrome_ca} 分、网站公钥 ${SCORE_WEIGHTS.cert_key} 分。标准提供技术依据，量子锁定义本工具的分值和评级。严重短板会限制总分，详情展示实测值、扣分、封顶原因和评分版本。`,
    sources: [
      { label: 'TLS 安全建议', url: 'https://www.rfc-editor.org/info/rfc9325/' },
      { label: 'TLS 1.2 废弃组', url: 'https://datatracker.ietf.org/doc/html/rfc10015' },
      { label: 'TLS 混合组 RFC 10024', url: 'https://datatracker.ietf.org/doc/html/rfc10024' },
      { label: 'CA/Browser Forum 基线', url: 'https://cabforum.org/working-groups/server/baseline-requirements/requirements/' },
    ],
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
                  <li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>
                ))}
              </ul>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}
