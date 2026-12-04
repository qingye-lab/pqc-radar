import { useI18n, type Messages } from '../lib/i18n';
import type { CertAuthIssueKind, CertInfo } from '../shared/types';

interface CertChainFlowProps {
  chain: CertInfo[];
  authorized: boolean;
  authorizationError: string | null;
  authIssueKind?: CertAuthIssueKind;
  domain?: string;
}

function renderAuthStatusLabel(
  t: Messages['chain'],
  locale: 'zh' | 'en',
  authorized: boolean,
  authorizationError: string | null,
  authIssueKind?: CertAuthIssueKind
) {
  if (authorized) {
    return t.authOk;
  }
  const code = authorizationError || 'UNTRUSTED';
  const wrap = (label: string) =>
    locale === 'en' ? (
      <>
        {label} (<span translate="no">{code}</span>)
      </>
    ) : (
      <>
        {label}（<span translate="no">{code}</span>）
      </>
    );

  switch (authIssueKind) {
    case 'hostname_mismatch':
      return wrap(t.authMismatch);
    case 'incomplete_chain':
      return wrap(t.authIncomplete);
    case 'expired':
      return wrap(t.authExpired);
    case 'not_yet_valid':
      return wrap(t.authNotYetValid);
    case 'self_signed':
      return wrap(t.authSelfSigned);
    case 'revoked':
      return wrap(t.authRevoked);
    default:
      return wrap(t.authOther);
  }
}

export function CertChainFlow({
  chain,
  authorized,
  authorizationError,
  authIssueKind,
  domain,
}: CertChainFlowProps) {
  const { locale, t } = useI18n();
  const c = t.chain;

  if (chain.length === 0) {
    return <p className="text-sm text-[var(--fg-2)]">{c.empty}</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[var(--fg-2)]">
          {c.count(chain.length)}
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
          <span>{renderAuthStatusLabel(c, locale, authorized, authorizationError, authIssueKind)}</span>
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
                <span className="font-sans text-[var(--fg-2)]">{c.roles[cert.role]}</span>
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
                  {c.issuerPrefix}<span translate="no">{cert.issuerO || cert.issuerCN}</span>
                  {cert.role === 'leaf' && cert.sanCount > 0 && sanPreview.length === 0 && (
                    <>
                      {' '}
                      · <span translate="no">SAN</span>{' '}
                      <span className="font-mono-tabular">{c.sanDomains(cert.sanCount)}</span>
                    </>
                  )}
                </div>
                {cert.role === 'leaf' && sanPreview.length > 0 && (
                  <div className="text-[11px] text-[var(--fg-3)] leading-relaxed break-all">
                    <span translate="no" className="font-mono-tabular">
                      SAN: {sanPreview.join(', ')}
                    </span>
                    {extraSanCount > 0 && (
                      <span className="font-mono-tabular">{c.sanMore(cert.sanCount)}</span>
                    )}
                    {authIssueKind === 'hostname_mismatch' && domain && (
                      <span className="ml-1.5 font-medium" style={{ color: 'var(--err)' }}>
                        {locale === 'en' ? (
                          <>({c.sanNotCovered} <span translate="no">{domain}</span>)</>
                        ) : (
                          <>（{c.sanNotCovered} <span translate="no">{domain}</span>）</>
                        )}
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
                  ? c.expiredDays(Math.abs(cert.daysRemaining))
                  : c.remainingDays(cert.daysRemaining)}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
