import { Check, Info, X } from 'lucide-react';

export interface ToastState {
  id: number;
  message: string;
  tone?: 'ok' | 'info' | 'error';
}

interface ToastBannerProps {
  toast: ToastState | null;
}

export function ToastBanner({ toast }: ToastBannerProps) {
  const tone = toast?.tone ?? 'ok';

  return (
    <div
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      aria-atomic="true"
      className="fixed inset-x-0 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-50 pointer-events-none flex justify-center px-4"
    >
      {toast && (
        <div
          key={toast.id}
          role={tone === 'error' ? 'alert' : 'status'}
          className="animate-toast-in inline-flex items-center gap-2 max-w-[calc(100vw-2rem)] px-4 py-2 rounded-full text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--btn-ink-bg)',
            color: 'var(--btn-ink-fg)',
          }}
        >
          {tone === 'error' ? (
            <X className="w-3.5 h-3.5 shrink-0" style={{ color: '#fb7185' }} aria-hidden="true" />
          ) : tone === 'info' ? (
            <Info className="w-3.5 h-3.5 shrink-0" style={{ color: '#60a5fa' }} aria-hidden="true" />
          ) : (
            <Check className="w-3.5 h-3.5 shrink-0" style={{ color: '#34d399' }} aria-hidden="true" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
