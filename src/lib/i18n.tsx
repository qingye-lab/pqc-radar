import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  htmlLangFor,
  LOCALE_STORAGE_KEY,
  matchBrowserLocale,
  normalizeLocale,
  type Locale,
} from '../shared/locale';
import { GRADE_CAPS, SCORE_WEIGHTS } from '../shared/scoringPolicy';
import type { CertAuthIssueKind, CertInfo, ProbeError } from '../shared/types';
import { track } from './analytics';

export interface MythQuestion {
  readonly title: string;
  readonly answer: string;
  readonly sources?: ReadonlyArray<{ readonly label: string; readonly url: string }>;
}

export interface Messages {
  readonly meta: {
    readonly title: string;
    readonly description: string;
  };
  readonly nav: {
    readonly skipToMain: string;
    readonly brand: string;
    readonly primaryAria: string;
    readonly check: string;
    readonly compare: string;
    readonly leaderboard: string;
    readonly switchToDark: string;
    readonly switchToLight: string;
    readonly switchLanguageLabel: string;
    readonly switchLanguageAria: string;
  };
  readonly scan: {
    readonly titleLine1: string;
    readonly titleLine2: string;
    readonly inputLabel: string;
    readonly clearInputAria: string;
    readonly checking: string;
    readonly check: string;
    readonly tryLabel: string;
    readonly signalAria: string;
    readonly emptyDomainError: (exampleDomain: string) => string;
  };
  readonly result: {
    readonly loadingAria: string;
    readonly tabs: {
      readonly diagnosis: string;
      readonly chain: string;
      readonly upgrade: string;
    };
    readonly certIssues: Partial<Record<CertAuthIssueKind, string>>;
    readonly pqcIntolerantNotice: string;
    readonly checkSuggested: string;
    readonly gradeSrSuffix: string;
    readonly facts: {
      readonly keyExchange: string;
      readonly protocol: string;
      readonly certificate: string;
      readonly handshake: string;
    };
    readonly details: string;
    readonly cached: string;
    readonly rescan: string;
    readonly rescanCooldownTitle: (sec: number) => string;
    readonly rescanTitle: string;
    readonly share: string;
    readonly detailTabsAria: string;
    readonly meta: {
      readonly scoringVersion: string;
      readonly keyExchangeType: string;
      readonly cipherSuite: string;
      readonly alpn: string;
      readonly alpnNone: string;
      readonly connectedIp: string;
      readonly leafPublicKey: string;
      readonly certExpires: string;
      readonly unknown: string;
    };
    readonly rawAndCapped: (raw: number, score: number) => string;
    readonly chromeCaGatePrefix: string;
    readonly unscored: string;
  };
  readonly chain: {
    readonly empty: string;
    readonly count: (n: number) => string;
    readonly roles: Record<CertInfo['role'], string>;
    readonly authOk: string;
    readonly authMismatch: string;
    readonly authIncomplete: string;
    readonly authExpired: string;
    readonly authNotYetValid: string;
    readonly authSelfSigned: string;
    readonly authRevoked: string;
    readonly authOther: string;
    readonly issuerPrefix: string;
    readonly sanDomains: (count: number) => string;
    readonly sanMore: (total: number) => string;
    readonly sanNotCovered: string;
    readonly expiredDays: (days: number) => string;
    readonly remainingDays: (days: number) => string;
  };
  readonly upgrade: {
    readonly certHeading: string;
    readonly certAllPass: string;
    readonly leafKeyAdvice: string;
    readonly chromeAnnouncement: string;
    readonly handshakeHeading: string;
    readonly negotiatedPrefix: string;
    readonly chooseServerAria: string;
    readonly copied: string;
    readonly copyConfig: string;
    readonly copySuccess: (name: string) => string;
    readonly copyError: string;
    readonly configExampleAria: (name: string) => string;
    readonly docsAria: string;
  };
  readonly battle: {
    readonly title: string;
    readonly firstDomainAria: string;
    readonly secondDomainAria: string;
    readonly swapAria: string;
    readonly checking: string;
    readonly compare: string;
    readonly tryLabel: string;
    readonly emptyError: string;
    readonly resultSrTitle: string;
    readonly certInvalid: string;
    readonly share: string;
    readonly notNegotiated: string;
    readonly unknown: string;
    readonly rows: {
      readonly scoringVersion: string;
      readonly score: string;
      readonly keyExchange: string;
      readonly exchangeType: string;
      readonly protocol: string;
      readonly alpn: string;
      readonly cipher: string;
      readonly certValidation: string;
      readonly chromeCa: string;
      readonly certValidity: string;
      readonly publicKey: string;
      readonly handshake: string;
      readonly connectedIp: string;
      readonly checkedAt: string;
    };
  };
  readonly leaderboard: {
    readonly title: string;
    readonly fallbackSourcePrefix: string;
    readonly sectionGroupAria: string;
    readonly popularTab: string;
    readonly publicRankingTab: string;
    readonly sessionRankingTab: string;
    readonly filterGroupAria: string;
    readonly filters: {
      readonly all: string;
      readonly pqc: string;
      readonly classical: string;
    };
    readonly captionPopular: string;
    readonly captionScores: string;
    readonly columns: {
      readonly domain: string;
      readonly gradeScore: string;
      readonly keyExchange: string;
      readonly certTrust: string;
      readonly checkedAt: string;
      readonly actions: string;
    };
    readonly empty: string;
    readonly rankAria: (rank: number) => string;
    readonly visitAria: (domain: string) => string;
    readonly noResult: string;
    readonly certPass: string;
    readonly certFail: string;
    readonly collapse: string;
    readonly view: string;
    readonly toggleResultAria: (expanded: boolean, domain: string) => string;
    readonly check: string;
    readonly probeAria: (domain: string) => string;
    readonly snapshot: {
      readonly checkedAt: string;
      readonly protocol: string;
      readonly keyExchange: string;
      readonly certTrust: string;
      readonly handshake: string;
    };
    readonly paginationAria: string;
    readonly prevPage: string;
    readonly nextPage: string;
  };
  readonly myth: {
    readonly title: string;
    readonly sourcesAria: string;
    readonly questions: readonly MythQuestion[];
  };
  readonly footer: {
    readonly personalSite: string;
    readonly qingyeTools: string;
    readonly relatedToolsAria: string;
  };
  readonly poster: {
    readonly dialogAria: string;
    readonly optionsAria: string;
    readonly detailed: string;
    readonly summary: string;
    readonly portrait: string;
    readonly landscape: string;
    readonly light: string;
    readonly dark: string;
    readonly toggleContentAria: (detailed: boolean) => string;
    readonly toggleContentTitle: string;
    readonly toggleOrientationAria: (portrait: boolean) => string;
    readonly toggleOrientationTitle: string;
    readonly toggleThemeAria: (light: boolean) => string;
    readonly toggleThemeTitle: string;
    readonly closeAria: string;
    readonly previewAlt: (domains: string) => string;
    readonly renderError: string;
    readonly rendering: string;
    readonly copyImage: string;
    readonly copiedImage: string;
    readonly copyLink: string;
    readonly copiedLink: string;
    readonly copyCaption: string;
    readonly copiedCaption: string;
    readonly downloadPng: string;
    readonly shareImage: string;
    readonly feedbackImageCopied: string;
    readonly feedbackLinkCopied: string;
    readonly feedbackCaptionCopied: string;
    readonly feedbackDownloading: string;
    readonly feedbackDownloadingPng: string;
    readonly feedbackCopyFailed: string;
    readonly feedbackCopyImageUnsupported: string;
    readonly feedbackShareFailed: string;
  };
}

const ZH_MESSAGES: Messages = {
  meta: {
    title: '量子锁 · 网站后量子加密检测',
    description: '输入公网域名，实测 HTTPS 握手是否采用后量子密钥交换。支持双域对比和分享检测结果。',
  },
  nav: {
    skipToMain: '跳至主内容',
    brand: '量子锁',
    primaryAria: '主导航',
    check: '检测',
    compare: '对比',
    leaderboard: '实测榜',
    switchToDark: '切换深色主题',
    switchToLight: '切换浅色主题',
    switchLanguageLabel: 'EN',
    switchLanguageAria: 'Switch language to English',
  },
  scan: {
    titleLine1: '网站支持',
    titleLine2: '后量子加密吗？',
    inputLabel: '要检测的公网域名',
    clearInputAria: '清空域名输入',
    checking: '检测中',
    check: '检测',
    tryLabel: '试测',
    signalAria: 'TLS 1.3 密钥交换轨道示意',
    emptyDomainError: (exampleDomain) => `请输入公网域名，例如 ${exampleDomain}`,
  },
  result: {
    loadingAria: '正在检测',
    tabs: {
      diagnosis: '评分依据',
      chain: '证书链',
      upgrade: '升级配置',
    },
    certIssues: {
      hostname_mismatch: '域名与证书不匹配',
      expired: '证书已过期',
      not_yet_valid: '证书尚未生效',
      incomplete_chain: '证书链不完整',
      self_signed: '自签名证书',
      revoked: '证书已吊销',
      other: '证书校验失败',
    },
    pqcIntolerantNotice: '目标在后量子握手阶段无响应或断开，探针已回退经典握手完成检测。',
    checkSuggested: '检测',
    gradeSrSuffix: ' 级',
    facts: {
      keyExchange: '密钥交换组',
      protocol: '协议',
      certificate: '站点证书',
      handshake: '握手耗时',
    },
    details: '检测详情',
    cached: '缓存',
    rescan: '重测',
    rescanCooldownTitle: (sec) => `请 ${sec} 秒后再重测`,
    rescanTitle: '绕过缓存重新检测',
    share: '分享',
    detailTabsAria: '检测详情分类',
    meta: {
      scoringVersion: '评分版本',
      keyExchangeType: '密钥交换类型',
      cipherSuite: '密码套件',
      alpn: 'ALPN',
      alpnNone: '未协商',
      connectedIp: '连接 IP',
      leafPublicKey: '网站证书公钥',
      certExpires: '证书到期',
      unknown: '未知',
    },
    rawAndCapped: (raw, score) => `分项合计 ${raw} · 封顶 ${score}`,
    chromeCaGatePrefix: '等级门槛 · ',
    unscored: '不计分',
  },
  chain: {
    empty: '未获取到 X.509 证书链。',
    count: (n) => `共 ${n} 级证书链`,
    roles: {
      leaf: '叶证书',
      intermediate: '中间 CA',
      root: '根证书',
    },
    authOk: '系统根信任链与域名匹配均通过',
    authMismatch: '证书链受系统根信任，但主机名不匹配',
    authIncomplete: '缺少中间证书链',
    authExpired: '站点证书已过期',
    authNotYetValid: '站点证书尚未生效',
    authSelfSigned: '自签名证书，未被公共 CA 信任',
    authRevoked: '证书已被吊销',
    authOther: '证书校验未通过',
    issuerPrefix: '签发：',
    sanDomains: (count) => `${count} 域名`,
    sanMore: (total) => ` 等 ${total} 项`,
    sanNotCovered: '未覆盖',
    expiredDays: (days) => `已过期 ${days} 天`,
    remainingDays: (days) => `剩 ${days} 天`,
  },
  upgrade: {
    certHeading: '证书与签发链',
    certAllPass: '本次观测通过了证书校验，签发 CA 未使用 P-256。',
    leafKeyAdvice: '新签网站证书优先选 ECDSA P-384，需要 RSA 时选 RSA-3072。',
    chromeAnnouncement: 'Google Chrome 迁移公告',
    handshakeHeading: 'TLS 握手',
    negotiatedPrefix: '本次协商',
    chooseServerAria: '选择 TLS 服务',
    copied: '已复制',
    copyConfig: '复制配置',
    copySuccess: (name) => `已复制 ${name} 配置`,
    copyError: '复制失败，请手动选中代码复制',
    configExampleAria: (name) => `${name} 配置示例`,
    docsAria: '官方配置文档',
  },
  battle: {
    title: '双域对比',
    firstDomainAria: '第一个域名',
    secondDomainAria: '第二个域名',
    swapAria: '互换域名',
    checking: '检测中',
    compare: '对比',
    tryLabel: '试测',
    emptyError: '请输入两个公网域名。',
    resultSrTitle: '检测结果',
    certInvalid: '证书校验未通过',
    share: '分享',
    notNegotiated: '未协商',
    unknown: '未知',
    rows: {
      scoringVersion: '评分版本',
      score: '检测评分',
      keyExchange: '密钥交换组',
      exchangeType: '交换类型',
      protocol: '协议',
      alpn: 'ALPN',
      cipher: '密码套件',
      certValidation: '证书校验',
      chromeCa: 'Chrome CA 迁移',
      certValidity: '证书有效期',
      publicKey: '证书公钥',
      handshake: '握手耗时',
      connectedIp: '连接 IP',
      checkedAt: '检测时间',
    },
  },
  leaderboard: {
    title: '站点实测榜',
    fallbackSourcePrefix: '常用站点 · ',
    sectionGroupAria: '榜单',
    popularTab: '热门域名',
    publicRankingTab: '公开排行',
    sessionRankingTab: '检测排行',
    filterGroupAria: '筛选实测站点',
    filters: {
      all: '全部',
      pqc: '后量子',
      classical: '其他',
    },
    captionPopular: '热门域名检测数据',
    captionScores: '域名检测分数排行',
    columns: {
      domain: '域名',
      gradeScore: '评级 / 分数',
      keyExchange: '密钥交换',
      certTrust: '证书校验',
      checkedAt: '检测时间',
      actions: '操作',
    },
    empty: '暂无符合条件的检测结果。',
    rankAria: (rank) => `第 ${rank} 位`,
    visitAria: (domain) => `访问 ${domain}（新标签页）`,
    noResult: '暂无结果',
    certPass: '通过',
    certFail: '未通过',
    collapse: '收起',
    view: '查看',
    toggleResultAria: (expanded, domain) => `${expanded ? '收起' : '查看'} ${domain} 的已有结果`,
    check: '检测',
    probeAria: (domain) => `实测 ${domain}`,
    snapshot: {
      checkedAt: '实测时间',
      protocol: '协议',
      keyExchange: '密钥交换',
      certTrust: '证书校验',
      handshake: '握手耗时',
    },
    paginationAria: '榜单分页',
    prevPage: '上一页',
    nextPage: '下一页',
  },
  myth: {
    title: '检测说明',
    sourcesAria: '原始资料',
    questions: [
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
    ],
  },
  footer: {
    personalSite: '个人站',
    qingyeTools: '青野工具',
    relatedToolsAria: '相关工具',
  },
  poster: {
    dialogAria: '分享图片',
    optionsAria: '图片选项',
    detailed: '详细',
    summary: '摘要',
    portrait: '竖版',
    landscape: '横版',
    light: '浅色',
    dark: '深色',
    toggleContentAria: (detailed) => `当前${detailed ? '详细' : '摘要'}，点击切换`,
    toggleContentTitle: '点击切换详细 / 摘要',
    toggleOrientationAria: (portrait) => `当前${portrait ? '竖版' : '横版'}，点击切换`,
    toggleOrientationTitle: '点击切换竖版 / 横版',
    toggleThemeAria: (light) => `当前${light ? '浅色' : '深色'}，点击切换`,
    toggleThemeTitle: '点击切换浅色 / 深色',
    closeAria: '关闭',
    previewAlt: (domains) => `${domains} 检测图片`,
    renderError: '无法生成图片',
    rendering: '正在生成…',
    copyImage: '复制图片',
    copiedImage: '已复制图片',
    copyLink: '复制链接',
    copiedLink: '已复制链接',
    copyCaption: '复制文案',
    copiedCaption: '已复制文案',
    downloadPng: '下载 PNG',
    shareImage: '分享图片',
    feedbackImageCopied: '图片已复制',
    feedbackLinkCopied: '链接已复制',
    feedbackCaptionCopied: '文案已复制',
    feedbackDownloading: '正在下载',
    feedbackDownloadingPng: '正在下载 PNG',
    feedbackCopyFailed: '复制失败，请手动复制',
    feedbackCopyImageUnsupported: '浏览器不支持复制图片，请直接下载',
    feedbackShareFailed: '分享失败，请使用下载',
  },
};

const EN_MESSAGES: Messages = {
  meta: {
    title: 'Quantum Lock · Post-Quantum TLS Checker',
    description:
      'Test any public domain’s live HTTPS handshake for post-quantum key exchange. Compare two domains and share results.',
  },
  nav: {
    skipToMain: 'Skip to main content',
    brand: 'Quantum Lock',
    primaryAria: 'Primary navigation',
    check: 'Check',
    compare: 'Compare',
    leaderboard: 'Index',
    switchToDark: 'Switch to dark theme',
    switchToLight: 'Switch to light theme',
    switchLanguageLabel: '中文',
    switchLanguageAria: '切换为中文',
  },
  scan: {
    titleLine1: 'Does this site use',
    titleLine2: 'post-quantum TLS?',
    inputLabel: 'Public domain to check',
    clearInputAria: 'Clear domain input',
    checking: 'Checking',
    check: 'Check',
    tryLabel: 'Try',
    signalAria: 'TLS 1.3 key exchange orbit diagram',
    emptyDomainError: (exampleDomain) => `Enter a public domain, e.g. ${exampleDomain}`,
  },
  result: {
    loadingAria: 'Checking',
    tabs: {
      diagnosis: 'Breakdown',
      chain: 'Cert Chain',
      upgrade: 'Upgrade',
    },
    certIssues: {
      hostname_mismatch: 'Hostname does not match certificate',
      expired: 'Certificate has expired',
      not_yet_valid: 'Certificate is not yet valid',
      incomplete_chain: 'Incomplete certificate chain',
      self_signed: 'Self-signed certificate',
      revoked: 'Certificate has been revoked',
      other: 'Certificate validation failed',
    },
    pqcIntolerantNotice:
      'Target timed out or reset during the post-quantum handshake; the probe fell back to a classical handshake.',
    checkSuggested: 'Check',
    gradeSrSuffix: ' grade',
    facts: {
      keyExchange: 'Key Exchange',
      protocol: 'Protocol',
      certificate: 'Certificate',
      handshake: 'Handshake',
    },
    details: 'Details',
    cached: 'Cached',
    rescan: 'Recheck',
    rescanCooldownTitle: (sec) => `Wait ${sec}s before rechecking`,
    rescanTitle: 'Bypass cache and recheck',
    share: 'Share',
    detailTabsAria: 'Report detail sections',
    meta: {
      scoringVersion: 'Scoring',
      keyExchangeType: 'Exchange Type',
      cipherSuite: 'Cipher Suite',
      alpn: 'ALPN',
      alpnNone: 'Not negotiated',
      connectedIp: 'Connected IP',
      leafPublicKey: 'Leaf Public Key',
      certExpires: 'Cert Expires',
      unknown: 'Unknown',
    },
    rawAndCapped: (raw, score) => `Raw total ${raw} · Capped at ${score}`,
    chromeCaGatePrefix: 'Grade gate · ',
    unscored: 'Unscored',
  },
  chain: {
    empty: 'No X.509 certificate chain received.',
    count: (n) => `${n}-cert chain`,
    roles: {
      leaf: 'Leaf',
      intermediate: 'Intermediate',
      root: 'Root',
    },
    authOk: 'System root trust chain and hostname match passed',
    authMismatch: 'Trusted chain, but hostname does not match',
    authIncomplete: 'Missing intermediate certificate chain',
    authExpired: 'Site certificate has expired',
    authNotYetValid: 'Site certificate is not yet valid',
    authSelfSigned: 'Self-signed certificate, not trusted by a public CA',
    authRevoked: 'Certificate has been revoked',
    authOther: 'Certificate validation failed',
    issuerPrefix: 'Issuer: ',
    sanDomains: (count) => `${count} names`,
    sanMore: (total) => ` (${total} total)`,
    sanNotCovered: 'does not cover',
    expiredDays: (days) => `Expired ${days}d ago`,
    remainingDays: (days) => `${days}d left`,
  },
  upgrade: {
    certHeading: 'Certificate & Chain',
    certAllPass: 'Certificate validation passed and no issuing CA uses P-256.',
    leafKeyAdvice: 'Prefer ECDSA P-384 for newly issued leaf certificates, or RSA-3072 if RSA is required.',
    chromeAnnouncement: 'Google Chrome migration announcement',
    handshakeHeading: 'TLS Handshake',
    negotiatedPrefix: 'Negotiated',
    chooseServerAria: 'Choose TLS server',
    copied: 'Copied',
    copyConfig: 'Copy config',
    copySuccess: (name) => `Copied ${name} config`,
    copyError: 'Copy failed — please select and copy manually',
    configExampleAria: (name) => `${name} configuration example`,
    docsAria: 'Official documentation',
  },
  battle: {
    title: 'Compare Domains',
    firstDomainAria: 'First domain',
    secondDomainAria: 'Second domain',
    swapAria: 'Swap domains',
    checking: 'Checking',
    compare: 'Compare',
    tryLabel: 'Try',
    emptyError: 'Please enter two public domains.',
    resultSrTitle: 'Comparison result',
    certInvalid: 'Certificate validation failed',
    share: 'Share',
    notNegotiated: 'Not negotiated',
    unknown: 'Unknown',
    rows: {
      scoringVersion: 'Scoring',
      score: 'Score',
      keyExchange: 'Key Exchange',
      exchangeType: 'Exchange Type',
      protocol: 'Protocol',
      alpn: 'ALPN',
      cipher: 'Cipher Suite',
      certValidation: 'Cert Trust',
      chromeCa: 'Chrome CA',
      certValidity: 'Cert Validity',
      publicKey: 'Public Key',
      handshake: 'Handshake',
      connectedIp: 'Connected IP',
      checkedAt: 'Checked At',
    },
  },
  leaderboard: {
    title: 'Live Index',
    fallbackSourcePrefix: 'Featured sites · ',
    sectionGroupAria: 'Index view',
    popularTab: 'Popular',
    publicRankingTab: 'Public Ranking',
    sessionRankingTab: 'Session Ranking',
    filterGroupAria: 'Filter measured sites',
    filters: {
      all: 'All',
      pqc: 'PQC',
      classical: 'Other',
    },
    captionPopular: 'Popular domain measurements',
    captionScores: 'Domain score rankings',
    columns: {
      domain: 'Domain',
      gradeScore: 'Grade / Score',
      keyExchange: 'Key Exchange',
      certTrust: 'Cert Trust',
      checkedAt: 'Checked',
      actions: 'Actions',
    },
    empty: 'No matching results yet.',
    rankAria: (rank) => `Rank ${rank}`,
    visitAria: (domain) => `Visit ${domain} (opens in new tab)`,
    noResult: 'Not tested',
    certPass: 'Valid',
    certFail: 'Failed',
    collapse: 'Hide',
    view: 'View',
    toggleResultAria: (expanded, domain) => `${expanded ? 'Hide' : 'View'} saved result for ${domain}`,
    check: 'Check',
    probeAria: (domain) => `Check ${domain}`,
    snapshot: {
      checkedAt: 'Checked',
      protocol: 'Protocol',
      keyExchange: 'Key Exchange',
      certTrust: 'Cert Trust',
      handshake: 'Handshake',
    },
    paginationAria: 'Pagination',
    prevPage: 'Prev',
    nextPage: 'Next',
  },
  myth: {
    title: 'Methodology',
    sourcesAria: 'Primary sources',
    questions: [
      {
        title: 'What does Quantum Lock test?',
        answer:
          'Quantum Lock opens a live HTTPS handshake from its probe node and records the negotiated TLS version and key exchange group. Certificate validation uses the probe’s Node.js / OpenSSL trust store. To confirm whether Chrome trusts a site, check the actual chain and trust policy Chrome selects.',
      },
      {
        title: 'What is X25519MLKEM768?',
        answer:
          'It combines classical X25519 with post-quantum ML-KEM-768 for TLS key exchange, reducing the risk that encrypted traffic recorded today is decrypted in the future. Certificate signature algorithms are evaluated separately.',
      },
      {
        title: 'How is the score calculated?',
        answer: `Scores sum transport protocol (${SCORE_WEIGHTS.protocol}), key exchange (${SCORE_WEIGHTS.key_exchange}), cipher suite (${SCORE_WEIGHTS.cipher}), probe certificate trust (${SCORE_WEIGHTS.cert_trust}), and leaf certificate public key (${SCORE_WEIGHTS.cert_key}). Security ceilings are then applied, taking the lower of the sum and the cap. Final grades: S ${GRADE_CAPS.A + 1}–${GRADE_CAPS.S}, A ${GRADE_CAPS.B + 1}–${GRADE_CAPS.A}, B ${GRADE_CAPS.C + 1}–${GRADE_CAPS.B}, C ${GRADE_CAPS.F + 1}–${GRADE_CAPS.C}, F 0–${GRADE_CAPS.F}. Weights and brackets are defined by Quantum Lock.`,
        sources: [
          { label: 'TLS Security Recommendations', url: 'https://www.rfc-editor.org/info/rfc9325/' },
          { label: 'Deprecated TLS 1.2 Groups', url: 'https://datatracker.ietf.org/doc/html/rfc10015' },
          { label: 'TLS Hybrid Groups RFC 10024', url: 'https://datatracker.ietf.org/doc/html/rfc10024' },
          { label: 'CA/Browser Forum Baseline', url: 'https://cabforum.org/working-groups/server/baseline-requirements/requirements/' },
        ],
      },
      {
        title: 'How are protocol, key exchange, and cipher scored?',
        answer:
          'Protocol: TLS 1.3 (20), TLS 1.2 (12), legacy or unknown (0). Key exchange: standardized hybrid group (30), other recognized TLS 1.3 ML-KEM group (24), classical ECDHE (18), Kyber draft or TLS 1.3 ephemeral FFDHE (14), deprecated or unknown (0). Cipher suite: AES-GCM, ChaCha20-Poly1305, or standard AES-CCM (15), AES-CCM_8 (9), CBC (6), weak or unknown (0). Open Details to inspect the negotiated values and rationale.',
      },
      {
        title: 'How does the grade cap inspect the certificate chain?',
        answer:
          'Grade S requires a standardized TLS 1.3 hybrid key exchange, modern AEAD, passing probe certificate validation and validity, a baseline-compliant leaf public key, and a readable root and intermediate CA chain with no P-256 CA. Any P-256 CA caps the grade at A (89) before the deadline and C (54) after. Missing CA evidence is marked for verification and cannot earn S; failed probe validation caps at C.',
      },
      {
        title: 'When will Chrome stop trusting P-256 CAs?',
        answer:
          'Google announced that Chrome plans to stop trusting root and intermediate CAs using ECDSA P-256 keys by default starting March 15, 2027. Affected sites should reissue certificates and deploy an updated chain before then. Google also strongly recommends migrating P-256 leaf keys. Quantum Lock caps affected chains at A before the effective date and C afterward. Prefer ECDSA P-384 for new certificates, or RSA-3072 if RSA is needed.',
        sources: [
          { label: 'Google Chrome Announcement', url: 'https://blog.google/security/keeping-https-connections-safe-in-chrome/' },
          { label: 'Let’s Encrypt Algorithm Advice', url: 'https://letsencrypt.org/2026/12/03/crypto-algorithms.html' },
        ],
      },
      {
        title: 'What did recent cryptography research find?',
        answer:
          'Anthropic recovered the seed origins of standard curves such as P-256. The UK NCSC’s assessment of recent lattice cryptography research noted that the theoretical attacks require computational resources far beyond practical reach. NIST continues to endorse current post-quantum standards and recommends prioritizing high-risk systems.',
        sources: [
          { label: 'Anthropic Curve Research', url: 'https://www.anthropic.com/research/ecdsa-curve-origins' },
          { label: 'UK NCSC Assessment', url: 'https://www.ncsc.gov.uk/sites/default/files/2026-12/NCSC-statement-on-recent-post-quantum-cryptography-research.pdf' },
          { label: 'NIST Statement', url: 'https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security' },
        ],
      },
    ],
  },
  footer: {
    personalSite: 'Personal Site',
    qingyeTools: 'Qingye Tools',
    relatedToolsAria: 'Related tools',
  },
  poster: {
    dialogAria: 'Share image',
    optionsAria: 'Image options',
    detailed: 'Detailed',
    summary: 'Summary',
    portrait: 'Portrait',
    landscape: 'Landscape',
    light: 'Light',
    dark: 'Dark',
    toggleContentAria: (detailed) => `Currently ${detailed ? 'Detailed' : 'Summary'}, click to switch`,
    toggleContentTitle: 'Switch Detailed / Summary',
    toggleOrientationAria: (portrait) => `Currently ${portrait ? 'Portrait' : 'Landscape'}, click to switch`,
    toggleOrientationTitle: 'Switch Portrait / Landscape',
    toggleThemeAria: (light) => `Currently ${light ? 'Light' : 'Dark'}, click to switch`,
    toggleThemeTitle: 'Switch Light / Dark',
    closeAria: 'Close',
    previewAlt: (domains) => `${domains} check card`,
    renderError: 'Unable to render image',
    rendering: 'Rendering…',
    copyImage: 'Copy image',
    copiedImage: 'Image copied',
    copyLink: 'Copy link',
    copiedLink: 'Link copied',
    copyCaption: 'Copy text',
    copiedCaption: 'Text copied',
    downloadPng: 'Download PNG',
    shareImage: 'Share image',
    feedbackImageCopied: 'Image copied',
    feedbackLinkCopied: 'Link copied',
    feedbackCaptionCopied: 'Text copied',
    feedbackDownloading: 'Downloading',
    feedbackDownloadingPng: 'Downloading PNG',
    feedbackCopyFailed: 'Copy failed — please copy manually',
    feedbackCopyImageUnsupported: 'Image copy is unsupported in this browser — please download instead',
    feedbackShareFailed: 'Share failed — please download instead',
  },
};

export const MESSAGES: Record<Locale, Messages> = {
  zh: ZH_MESSAGES,
  en: EN_MESSAGES,
};

export function readStoredLocale(): Locale | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return normalizeLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function readUrlLocale(): Locale | null {
  try {
    if (typeof window === 'undefined') return null;
    return normalizeLocale(new URLSearchParams(window.location.search).get('lang'));
  } catch {
    return null;
  }
}

export function detectBrowserLocale(): Locale {
  if (typeof navigator === 'undefined') return 'zh';
  return matchBrowserLocale(navigator.languages, navigator.language, 'en');
}

export function resolveInitialLocale(): Locale {
  return readUrlLocale() ?? readStoredLocale() ?? detectBrowserLocale();
}

export function syncDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  const meta = MESSAGES[locale].meta;
  document.documentElement.lang = htmlLangFor(locale);
  document.title = meta.title;
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute('content', meta.description);
}

/**
 * Translates structured ProbeError responses (which may arrive from the backend in Chinese)
 * into the active UI locale.
 */
export function localizeProbeError(err: ProbeError, locale: Locale): string {
  if (locale === 'zh') return err.error;

  const raw = err.error || '';
  const target = err.domain;

  switch (err.code) {
    case 'RATE_LIMITED': {
      const sec = err.retryAfterSec;
      if (raw.includes('刚刚已重新探测')) {
        return sec
          ? `This domain was just rechecked — please retry in ${sec}s.`
          : 'This domain was just rechecked — please retry shortly.';
      }
      if (raw.includes('重测过于频繁')) {
        return sec
          ? `Too many rechecks — please retry in ${sec}s.`
          : 'Too many rechecks — please retry shortly.';
      }
      if (raw.includes('服务器当前并发')) {
        return sec
          ? `Probe capacity is busy — please retry in ${sec}s.`
          : 'Probe capacity is busy — please retry shortly.';
      }
      return sec
        ? `Too many requests — please retry in ${sec}s.`
        : 'Too many requests — please retry shortly.';
    }
    case 'INVALID_DOMAIN': {
      if (raw.includes('请输入要检测的域名')) return 'Enter a domain to check, e.g. cloudflare.com';
      if (raw.includes('输入内容过长')) return 'Input is too long — please enter a standard domain name.';
      if (raw.includes('长度超限')) return 'Invalid domain format or length exceeded.';
      if (raw.includes('不能包含空格')) return 'Domain names cannot contain spaces.';
      if (raw.includes('仅支持域名或 http/https')) return 'Only bare domains or http/https URLs are supported.';
      if (raw.includes('认证凭据')) return 'Do not include credentials in the domain.';
      if (raw.includes('IP 地址')) return 'For security reasons, enter a public domain name instead of an IP address.';
      if (raw.includes('253')) return 'Domain name cannot exceed 253 characters.';
      if (raw.includes('顶级后缀')) return 'Enter a complete domain with a top-level suffix (e.g. cloudflare.com).';
      if (raw.includes('非法标签')) {
        const match = /"([^"]*)"/.exec(raw);
        return match ? `Domain contains an invalid label "${match[1]}".` : 'Domain contains an invalid label.';
      }
      if (raw.includes('顶级域名格式无效')) return 'Invalid top-level domain format.';
      if (raw.includes('SSRF') || raw.includes('本地或内网')) {
        return 'Local and private hostnames are blocked by SSRF protection.';
      }
      if (raw.includes('请求地址格式无效')) return 'Invalid request URL.';
      return 'Invalid domain format — please check your spelling (e.g. example.com).';
    }
    case 'SSRF_BLOCKED': {
      if (raw.includes('未返回任何可用 IP')) return 'DNS returned no usable IP records.';
      const reasonMatch = /[（(]([^）)]+)[）)]/.exec(raw);
      return reasonMatch
        ? `Target resolved to a private or reserved address (${reasonMatch[1]}) and was blocked by SSRF protection.`
        : 'Target resolved to a private or reserved address and was blocked by SSRF protection.';
    }
    case 'DNS_ERROR':
      return target
        ? `Unable to resolve DNS records for ${target} (check that public A/AAAA records exist).`
        : 'Unable to resolve DNS records for this domain.';
    case 'TIMEOUT': {
      if (raw.includes('扫描已取消')) return 'Scan canceled.';
      if (raw.includes('DNS')) {
        return target
          ? `DNS lookup for ${target} timed out — please retry.`
          : 'DNS lookup timed out — please retry.';
      }
      const secMatch = /(\d+)\s*秒/.exec(raw);
      const secSuffix = secMatch ? ` (no TLS handshake within ${secMatch[1]}s)` : '';
      return target
        ? `Connection to ${target}:443 timed out${secSuffix}.`
        : `Connection timed out${secSuffix}.`;
    }
    case 'TLS_ERROR': {
      if (raw.includes('拒绝了 443')) {
        return target
          ? `${target} refused connection on port 443 (HTTPS may not be enabled).`
          : 'Target refused connection on port 443.';
      }
      if (raw.includes('重置了连接')) {
        return target
          ? `${target} reset the connection during the TLS handshake.`
          : 'Target reset the connection during the TLS handshake.';
      }
      const detail = raw.replace(/^TLS 握手失败[：:]\s*/, '');
      return detail && detail !== raw ? `TLS handshake failed: ${detail}` : 'TLS handshake failed.';
    }
    case 'FORBIDDEN':
      return 'Request blocked — please initiate checks from this page.';
    case 'METHOD_NOT_ALLOWED':
      return 'Only GET and POST requests are supported.';
    case 'INTERNAL_ERROR': {
      const httpMatch = /HTTP\s+(\d+)/i.exec(raw);
      if (httpMatch) return `Probe service returned an unexpected status (HTTP ${httpMatch[1]}).`;
      const netMatch = raw.replace(/^网络请求失败[：:]\s*/, '');
      if (raw.startsWith('网络请求失败')) {
        return netMatch && netMatch !== raw ? `Network error: ${netMatch}` : 'Network request failed.';
      }
      return 'Probe service error — please retry shortly.';
    }
  }
}

interface I18nContextValue {
  readonly locale: Locale;
  readonly t: Messages;
  readonly setLocale: (next: Locale) => void;
  readonly toggleLocale: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const initial = resolveInitialLocale();
    syncDocumentLocale(initial);
    return initial;
  });

  useEffect(() => {
    syncDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    const onLanguageChange = () => {
      if (readUrlLocale() || readStoredLocale()) return;
      setLocaleState(detectBrowserLocale());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LOCALE_STORAGE_KEY) return;
      const next = normalizeLocale(event.newValue);
      setLocaleState(next ?? detectBrowserLocale());
    };
    window.addEventListener('languagechange', onLanguageChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('languagechange', onLanguageChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', next);
        window.history.replaceState(null, '', url.toString());
      }
    } catch {
      // Ignore URL errors
    }
    track('locale_change', { locale: next });
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'zh' ? 'en' : 'zh');
  }, [locale, setLocale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: MESSAGES[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
