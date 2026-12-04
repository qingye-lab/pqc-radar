import { Plus } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export function MythBusterSection() {
  const { t } = useI18n();
  const m = t.myth;

  return (
    <section aria-labelledby="method-title" className="method-section">
      <h2 id="method-title" className="section-title">{m.title}</h2>
      <div className="method-questions">
        {m.questions.map(({ title, answer, sources }, index) => (
          <details key={index}>
            <summary>
              {title}
              <Plus size={16} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
            {sources && (
              <ul className="method-sources" aria-label={m.sourcesAria}>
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
