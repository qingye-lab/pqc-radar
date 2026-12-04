import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { getUpgradeSnippets, type UpgradeSnippet } from '../shared/presets';
import type { ProbeResult, VerdictDetail } from '../shared/types';

interface UpgradeGuideProps {
  result: ProbeResult;
  verdict?: VerdictDetail;
  onNotify: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}

const CERTIFICATE_ITEMS = ['cert_trust', 'chrome_ca', 'cert_key'] as const;

export function UpgradeGuide({ result, verdict: localizedVerdict, onNotify }: UpgradeGuideProps) {
  const { locale, t } = useI18n();
  const u = t.upgrade;
  const snippets = getUpgradeSnippets(locale);

  const defaultTab =
    result.inferredEdge === 'Cloudflare Edge / CA' ||
    result.domain.endsWith('.cloudflare.com') ||
    result.domain === 'cloudflare.com'
      ? 'cloudflare'
      : 'nginx';
  const [activeId, setActiveId] = useState<UpgradeSnippet['id']>(defaultTab);
  const [copiedId, setCopiedId] = useState<UpgradeSnippet['id'] | null>(null);
  const timerRef = useRef<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const active = snippets.find((item) => item.id === activeId) ?? snippets[0];
  const breakdown = (localizedVerdict ?? result.verdict).scoreBreakdown;
  const certificateActions = CERTIFICATE_ITEMS.flatMap((id) => {
    const item = breakdown.find((entry) => entry.id === id);
    return item && item.status !== 'pass' ? [item] : [];
  });
  const checkedCa = breakdown.find(({ id }) => id === 'chrome_ca')?.status === 'pass';
  const hasLeafKeyAdvice = certificateActions.some(({ id, fix }) => id === 'cert_key' && fix);
  const transportActions = breakdown.filter(({ id, fix }) => (id === 'protocol' || id === 'cipher') && fix);
  const exchange = breakdown.find(({ id }) => id === 'key_exchange');

  const handleCopy = async () => {
    if (!active.code) return;
    try {
      await navigator.clipboard.writeText(active.code);
      setCopiedId(active.id);
      onNotify(u.copySuccess(active.name));
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify(u.copyError, 'error');
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    const count = snippets.length;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'ArrowLeft': next = (index - 1 + count) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    setActiveId(snippets[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-6 text-[13px] leading-relaxed text-[var(--fg-2)]">
      <section aria-labelledby="upgrade-certificate-title" className="space-y-2.5">
        <h3 id="upgrade-certificate-title" className="text-sm font-semibold text-[var(--fg)]">{u.certHeading}</h3>
        {certificateActions.length ? (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {certificateActions.map((item) => (
              <li key={item.id} className="py-2.5">
                <p className="font-medium text-[var(--fg)]">{item.label} · {item.observed}</p>
                {item.id === 'chrome_ca' && item.fix && <p className="mt-0.5">{item.reason}</p>}
                <p className="mt-0.5">{item.fix ?? item.reason}</p>
              </li>
            ))}
          </ul>
        ) : result.authorized && checkedCa ? (
          <p>{u.certAllPass}</p>
        ) : null}
        {!hasLeafKeyAdvice && (
          <p>{u.leafKeyAdvice}</p>
        )}
        <a
          className="inline-flex min-h-8 items-center underline underline-offset-3 hover:text-[var(--accent)]"
          href="https://blog.google/security/keeping-https-connections-safe-in-chrome/"
          target="_blank"
          rel="noopener noreferrer"
        >
          {u.chromeAnnouncement}
        </a>
      </section>

      <section aria-labelledby="upgrade-handshake-title" className="space-y-3">
        <div className="space-y-1">
          <h3 id="upgrade-handshake-title" className="text-sm font-semibold text-[var(--fg)]">{u.handshakeHeading}</h3>
          {exchange && (
            <p>
              {u.negotiatedPrefix} <code translate="no">{exchange.observed}</code>
              {locale === 'en' ? '. ' : '。'}
              {exchange.fix ?? exchange.reason}
            </p>
          )}
          {transportActions.map(({ id, label, fix }) => <p key={id}>{label} · {fix}</p>)}
        </div>

        <div role="tablist" aria-label={u.chooseServerAria} className="report-tabs flex-wrap px-0">
          {snippets.map(({ id, name }, index) => (
            <button
              key={id}
              ref={(button) => { tabRefs.current[index] = button; }}
              id={`upgrade-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={id === activeId}
              aria-controls="upgrade-code-panel"
              tabIndex={id === activeId ? 0 : -1}
              onClick={() => setActiveId(id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              translate="no"
            >
              {name}
            </button>
          ))}
        </div>

        <div
          id="upgrade-code-panel"
          role="tabpanel"
          tabIndex={0}
          aria-labelledby={`upgrade-tab-${activeId}`}
          className="space-y-3"
        >
          <p>{active.summary}</p>
          <ol className="list-decimal space-y-1.5 ps-5 marker:text-[var(--fg-3)]">
            {active.steps.map((step) => <li key={step}>{step}</li>)}
          </ol>

          {active.code && (
            <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--subtle)]">
              <div className="flex justify-end border-b border-[var(--border)] px-3">
                <button type="button" onClick={() => void handleCopy()} className="report-text-button">
                  {copiedId === active.id ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copiedId === active.id ? u.copied : u.copyConfig}
                </button>
              </div>
              <pre
                translate="no"
                tabIndex={0}
                aria-label={u.configExampleAria(active.name)}
                className="overflow-x-auto p-3 font-mono-tabular text-xs text-[var(--fg)]"
              >
                <code>{active.code}</code>
              </pre>
            </div>
          )}

          <ul className="method-sources m-0 pb-0" aria-label={u.docsAria}>
            {active.sources.map(({ label, href }) => (
              <li key={href}><a href={href} target="_blank" rel="noopener noreferrer">{label}</a></li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
