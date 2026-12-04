import type { CertAuthIssueKind, CertInfo } from '../shared/types';

interface CertChainFlowProps {
  chain: CertInfo[];
  authorized: boolean;
  authorizationError: string | null;
  authIssueKind?: CertAuthIssueKind;
  domain?: string;
}

const ROLE_LABEL: Record<CertInfo['role'], string> = {
  leaf: '叶证书',
  intermediate: '中间 CA',
  root: '根证书',
};

function renderAuthStatusLabel(
  authorized: boolean,
  authorizationError: string | null,
  authIssueKind?: CertAuthIssueKind
) {
  if (authorized) {
    return '系统根信任链与域名匹配均通过';
  }
  const code = authorizationError || 'UNTRUSTED';
  switch (authIssueKind) {
    case 'hostname_mismatch':
      return (
        <>
          证书链受系统根信任，但主机名不匹配（<span translate="no">{code}</span>）
        </>
      );
    case 'incomplete_chain':
      return (
        <>
          缺少中间证书链（<span translate="no">{code}</span>）
        </>
      );
    case 'expired':
      return (
        <>
          站点证书已过期（<span translate="no">{code}</span>）
        </>
      );
    case 'not_yet_valid':
      return (
        <>
          站点证书尚未生效（<span translate="no">{code}</span>）
        </>
      );
    case 'self_signed':
      return (
        <>
          自签名证书，未被公共 CA 信任（<span translate="no">{code}</span>）
        </>
      );
    case 'revoked':
      return (
        <>
          证书已被吊销（<span translate="no">{code}</span>）
        </>
      );
    default:
      return (
        <>
          证书校验未通过（<span translate="no">{code}</span>）
        </>
      );
  }
}

export function CertChainFlow({
  chain,
  authorized,
  authorizationError,
  authIssueKind,
  domain,
}: CertChainFlowProps) {
  if (chain.length === 0) {
    return <p className="text-sm text-[var(--fg-2)]">未获取到 X.509 证书链。</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[var(--fg-2)]">
          共 <span className="font-mono-tabular">{chain.length}</span> 级证书链
        </span>
        <span
          className="inline-flex items-center gap-1.5 font-medium"
          style={{ color: authorized ? 'var(--ok)' : 'var(--err)' }}
        >
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: authorized ? 'var(--ok)' : 'var(--err)' }}
          />
          <span>{renderAuthStatusLabel(authorized, authorizationError, authIssueKind)}</span>
        </span>
      </div>

      <ol className="divide-y divide-[var(--border)] border-t border-b border-[var(--border)]">
        {chain.map((cert, index) => {
          const isExpired = cert.daysRemaining < 0;
          const isWarn = cert.daysRemaining >= 0 && cert.daysRemaining <= 14;
          const sanList = cert.sanList ?? [];
          const sanPreview = sanList.slice(0, 4);
          const extraSanCount = Math.max(0, cert.sanCount - sanPreview.length);

          return (
            <li
              key={cert.fingerprint256 || `${cert.subjectCN}-${index}`}
              className="py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 items-baseline text-xs"
            >
              <div className="sm:col-span-2 flex items-center gap-2 text-[var(--fg-3)] font-mono-tabular">
                <span>{String(index + 1).padStart(2, '0')}</span>
                <span className="font-sans text-[var(--fg-2)]">{ROLE_LABEL[cert.role]}</span>
              </div>

              <div className="sm:col-span-5 min-w-0 space-y-1">
                <div
                  translate="no"
                  className="font-mono-tabular text-[13px] font-medium text-[var(--fg)] truncate"
                  title={cert.subjectCN}
                >
                  {cert.subjectCN}
                </div>
                <div className="text-[11px] text-[var(--fg-3)] truncate">
                  签发：<span translate="no">{cert.issuerO || cert.issuerCN}</span>
                  {cert.role === 'leaf' && cert.sanCount > 0 && sanPreview.length === 0 && (
                    <>
                      {' '}
                      · <span translate="no">SAN</span>{' '}
                      <span className="font-mono-tabular">{cert.sanCount}</span> 域名
                    </>
                  )}
                </div>
                {cert.role === 'leaf' && sanPreview.length > 0 && (
                  <div className="text-[11px] text-[var(--fg-3)] leading-relaxed break-all">
                    <span translate="no" className="font-mono-tabular">
                      SAN: {sanPreview.join(', ')}
                    </span>
                    {extraSanCount > 0 && (
                      <span className="font-mono-tabular"> 等 {cert.sanCount} 项</span>
                    )}
                    {authIssueKind === 'hostname_mismatch' && domain && (
                      <span className="ml-1.5 font-medium" style={{ color: 'var(--err)' }}>
                        （未覆盖 <span translate="no">{domain}</span>）
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div translate="no" className="sm:col-span-3 font-mono-tabular text-[var(--fg-2)]">
                {cert.publicKeyDetail}
              </div>

              <div
                className="sm:col-span-2 sm:text-right font-mono-tabular"
                style={{
                  color: isExpired ? 'var(--err)' : isWarn ? 'var(--warn)' : 'var(--fg-2)',
                }}
              >
                {isExpired
                  ? `已过期 ${Math.abs(cert.daysRemaining)} 天`
                  : `剩 ${cert.daysRemaining} 天`}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
