import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { UPGRADE_SNIPPETS, type UpgradeSnippet } from '../shared/presets';
import type { ProbeResult } from '../shared/types';

interface UpgradeGuideProps {
  result: ProbeResult;
  onNotify: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}

const CERTIFICATE_ITEMS = ['cert_trust', 'chrome_ca', 'cert_key'] as const;

export function UpgradeGuide({ result, onNotify }: UpgradeGuideProps) {
  const defaultTab = result.inferredEdge === 'Cloudflare Edge / CA' ? 'cloudflare' : 'nginx';
  const [activeId, setActiveId] = useState<UpgradeSnippet['id']>(defaultTab);
  const [copiedId, setCopiedId] = useState<UpgradeSnippet['id'] | null>(null);
  const timerRef = useRef<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const active = UPGRADE_SNIPPETS.find((item) => item.id === activeId) ?? UPGRADE_SNIPPETS[0];
  const breakdown = result.verdict.scoreBreakdown;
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
      onNotify(`已复制 ${active.name} 配置`);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify('复制失败，请手动选中代码复制', 'error');
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    const count = UPGRADE_SNIPPETS.length;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'ArrowLeft': next = (index - 1 + count) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    setActiveId(UPGRADE_SNIPPETS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-6 text-[13px] leading-relaxed text-[var(--fg-2)]">
      <section aria-labelledby="upgrade-certificate-title" className="space-y-2.5">
        <h3 id="upgrade-certificate-title" className="text-sm font-semibold text-[var(--fg)]">证书与签发链</h3>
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
        ) : (
          <p>{result.authorized && checkedCa
            ? '本次观测通过了证书校验，取得的 CA 链未命中 Chrome 的 P-256 CA 规则。'
            : '可在证书链标签查看本次取得的签发链。'}</p>
        )}
        <p>
          {!hasLeafKeyAdvice && '新签网站证书优先选 ECDSA P-384，需要 RSA 时选 RSA-3072。'}
          换证后，请在 Chrome 中核对实际采用的根 CA 和中间 CA。
        </p>
        <a
          className="inline-flex min-h-8 items-center underline underline-offset-3 hover:text-[var(--accent)]"
          href="https://blog.google/security/keeping-https-connections-safe-in-chrome/"
          target="_blank"
          rel="noreferrer"
        >
          Google Chrome 迁移公告
        </a>
      </section>

      <section aria-labelledby="upgrade-handshake-title" className="space-y-3">
        <div className="space-y-1">
          <h3 id="upgrade-handshake-title" className="text-sm font-semibold text-[var(--fg)]">TLS 握手</h3>
          {exchange && <p>本次协商 <code translate="no">{exchange.observed}</code>。{exchange.fix ?? exchange.reason}</p>}
          {transportActions.map(({ id, label, fix }) => <p key={id}>{label} · {fix}</p>)}
          <p>按公网 HTTPS 实际终止的位置选择配置。使用 CDN 时，访客侧由 CDN 处理。</p>
        </div>

        <div role="tablist" aria-label="选择 TLS 服务" className="report-tabs flex-wrap !px-0">
          {UPGRADE_SNIPPETS.map(({ id, name }, index) => (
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
                  {copiedId === active.id ? '已复制' : '复制配置'}
                </button>
              </div>
              <pre
                translate="no"
                tabIndex={0}
                aria-label={`${active.name} 配置示例`}
                className="overflow-x-auto p-3 font-mono-tabular text-xs text-[var(--fg)]"
              >
                <code>{active.code}</code>
              </pre>
            </div>
          )}

          <ul className="method-sources !m-0 !pb-0" aria-label="官方配置文档">
            {active.sources.map(({ label, href }) => (
              <li key={href}><a href={href} target="_blank" rel="noreferrer">{label}</a></li>
            ))}
          </ul>
        </div>

        <p className="border-t border-[var(--border)] pt-3">
          部署后点上方「重测」，确认协商组和证书校验结果，再核对证书链。
        </p>
      </section>
    </div>
  );
}
