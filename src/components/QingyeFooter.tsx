import { ArrowUpRight } from 'lucide-react';
import { track, type OutboundTarget } from '../lib/analytics';
import { useI18n } from '../lib/i18n';
import { ITOOLS_BASE_URL, ITOOLS_DOMAIN, PERSONAL_SITE_DOMAIN, PERSONAL_SITE_URL } from '../lib/links';
import { getQingyeTools } from '../shared/presets';

const TOOL_TARGETS: Record<string, OutboundTarget> = {
  '/pqc': 'tools_pqc',
  '/cert': 'tools_cert',
  '/password': 'tools_password',
};

export function QingyeFooter() {
  const { locale, t } = useI18n();
  const tools = getQingyeTools(locale);

  return (
    <footer className="site-frame site-footer">
      <div className="site-footer-sites">
        <a
          href={PERSONAL_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[36px] items-center gap-1"
          onClick={() => track('outbound_click', { target: 'yanqing_li', placement: 'footer' })}
        >
          <span>{t.footer.personalSite}</span>
          <span className="site-footer-host" translate="no">{PERSONAL_SITE_DOMAIN}</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
        <span className="site-footer-sep" aria-hidden="true">·</span>
        <a
          href={ITOOLS_BASE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[36px] items-center gap-1"
          onClick={() => track('outbound_click', { target: 'tools_yanqing_li', placement: 'footer' })}
        >
          <span>{t.footer.qingyeTools}</span>
          <span className="site-footer-host" translate="no">{ITOOLS_DOMAIN}</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
      <nav className="flex flex-wrap items-center gap-x-4" aria-label={t.footer.relatedToolsAria}>
        {tools.map((tool) => (
          <a
            key={tool.path}
            href={`${ITOOLS_BASE_URL}${tool.path}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[36px] items-center"
            onClick={() =>
              track('outbound_click', {
                target: TOOL_TARGETS[tool.path] ?? 'tools_yanqing_li',
                placement: 'footer',
              })
            }
          >
            {tool.title}
          </a>
        ))}
      </nav>
    </footer>
  );
}
