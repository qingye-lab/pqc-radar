import {
  Check,
  ClipboardCopy,
  Download,
  FileText,
  Layers,
  Link2,
  Moon,
  RectangleHorizontal,
  RectangleVertical,
  Share,
  Sun,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { track } from '../lib/analytics';
import { useI18n } from '../lib/i18n';
import {
  posterBlob,
  renderBattlePosterCanvas,
  renderSinglePosterCanvas,
  type PosterContent,
  type PosterOrientation,
  type PosterTheme,
} from '../lib/poster';
import { shareResultCaption, shareResultUrl } from '../lib/report';
import type { Locale } from '../shared/locale';
import type { ProbeResult } from '../shared/types';

export type PosterPayload =
  | { kind: 'single'; result: ProbeResult }
  | { kind: 'battle'; left: ProbeResult; right: ProbeResult };

interface PosterModalProps {
  payload: PosterPayload;
  defaultTheme: PosterTheme;
  onClose: () => void;
}

interface PosterPreview {
  orientation: PosterOrientation;
  content: PosterContent;
  theme: PosterTheme;
  locale: Locale;
  width: number;
  height: number;
  file: File;
  url: string;
}

type CopiedAction = 'copy_image' | 'copy_link' | 'copy_caption' | null;

export function PosterModal({ payload, defaultTheme, onClose }: PosterModalProps) {
  const { locale, t } = useI18n();
  const p = t.poster;

  const [orientation, setOrientation] = useState<PosterOrientation>('portrait');
  const [content, setContent] = useState<PosterContent>('detailed');
  const [posterTheme, setPosterTheme] = useState<PosterTheme>(defaultTheme);
  const [preview, setPreview] = useState<PosterPreview | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  const [copiedAction, setCopiedAction] = useState<CopiedAction>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const domains: [string] | [string, string] = payload.kind === 'single'
    ? [payload.result.displayDomain]
    : [payload.left.displayDomain, payload.right.displayDomain];
  const shareUrl = shareResultUrl(domains);
  const caption = payload.kind === 'single'
    ? shareResultCaption(payload.result, locale)
    : [shareResultCaption(payload.left, locale), shareResultCaption(payload.right, locale)].join('\n');
  const current =
    preview?.orientation === orientation &&
    preview.content === content &&
    preview.theme === posterTheme &&
    preview.locale === locale
      ? preview
      : null;
  const shareData = current ? { files: [current.file] } : null;
  const canShare = shareData && navigator.canShare?.(shareData);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    if (!dialog.open) dialog.showModal();
    document.body.style.overflow = 'hidden';

    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    setRenderError(false);

    const render = async () => {
      try {
        if (document.fonts?.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
          ]);
        }
        if (cancelled) return;
        const canvas = payload.kind === 'single'
          ? renderSinglePosterCanvas(payload.result, orientation, posterTheme, content, locale)
          : renderBattlePosterCanvas(payload.left, payload.right, orientation, posterTheme, content, locale);
        const blob = await posterBlob(canvas);
        if (cancelled) return;
        const name = payload.kind === 'single'
          ? payload.result.domain
          : `${payload.left.domain}-vs-${payload.right.domain}`;
        const file = new File([blob], `pqc-${name}-${orientation}-${content}.png`, { type: 'image/png' });
        url = URL.createObjectURL(file);
        setPreview({
          orientation,
          content,
          theme: posterTheme,
          locale,
          width: canvas.width,
          height: canvas.height,
          file,
          url,
        });
      } catch {
        if (!cancelled) setRenderError(true);
      }
    };
    void render();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [payload, orientation, posterTheme, content, locale]);

  const markCopied = (action: CopiedAction, message: string) => {
    setCopiedAction(action);
    setCopyFailed(false);
    setFeedback(message);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedAction(null);
      setFeedback('');
    }, 1800);
  };

  const copyText = async (
    text: string,
    message: string,
    action: 'copy_link' | 'copy_caption'
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      track('poster_action', { action, kind: payload.kind, orientation, content });
      markCopied(action, message);
    } catch {
      setCopyFailed(true);
      setFeedback(p.feedbackCopyFailed);
    }
  };

  const copyImage = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': current.file })]);
      track('poster_action', { action: 'copy_image', kind: payload.kind, orientation, content });
      markCopied('copy_image', p.feedbackImageCopied);
    } catch {
      setCopyFailed(false);
      setFeedback(p.feedbackCopyImageUnsupported);
    }
  };

  const shareImage = async () => {
    if (!canShare) return;
    try {
      await navigator.share(shareData);
      track('poster_action', { action: 'share', kind: payload.kind, orientation, content });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setCopyFailed(false);
        setFeedback(p.feedbackShareFailed);
      }
    }
  };

  const displayPreview = current ?? preview;

  return (
    <dialog
      ref={dialogRef}
      className="poster-dialog"
      aria-label={p.dialogAria}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="poster-sheet">
        <header className="poster-topbar">
          <div className="poster-tags" aria-label={p.optionsAria}>
            <button
              type="button"
              className="poster-toggle"
              aria-label={p.toggleContentAria(content === 'detailed')}
              title={p.toggleContentTitle}
              onClick={() => setContent((prev) => (prev === 'detailed' ? 'summary' : 'detailed'))}
            >
              <Layers size={13} aria-hidden="true" />
              <span>{content === 'detailed' ? p.detailed : p.summary}</span>
            </button>
            <button
              type="button"
              className="poster-toggle"
              aria-label={p.toggleOrientationAria(orientation === 'portrait')}
              title={p.toggleOrientationTitle}
              onClick={() => setOrientation((prev) => (prev === 'portrait' ? 'landscape' : 'portrait'))}
            >
              {orientation === 'portrait' ? (
                <RectangleVertical size={13} aria-hidden="true" />
              ) : (
                <RectangleHorizontal size={13} aria-hidden="true" />
              )}
              <span>{orientation === 'portrait' ? p.portrait : p.landscape}</span>
            </button>
            <button
              type="button"
              className="poster-toggle"
              aria-label={p.toggleThemeAria(posterTheme === 'light')}
              title={p.toggleThemeTitle}
              onClick={() => setPosterTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            >
              {posterTheme === 'light' ? (
                <Sun size={13} aria-hidden="true" />
              ) : (
                <Moon size={13} aria-hidden="true" />
              )}
              <span>{posterTheme === 'light' ? p.light : p.dark}</span>
            </button>
          </div>

          <button type="button" autoFocus aria-label={p.closeAria} className="poster-close" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="poster-stage" data-orientation={orientation}>
          {displayPreview ? (
            <img
              src={displayPreview.url}
              alt={p.previewAlt(domains.join(' / '))}
              width={displayPreview.width}
              height={displayPreview.height}
              data-updating={!current || undefined}
            />
          ) : (
            <p role="status">{renderError ? p.renderError : p.rendering}</p>
          )}
        </div>

        <footer className="poster-footer">
          <div className="poster-footer-links">
            <button
              type="button"
              className="poster-ghost-btn"
              disabled={!current}
              data-copied={copiedAction === 'copy_image' || undefined}
              onClick={() => void copyImage()}
            >
              {copiedAction === 'copy_image' ? <Check size={14} aria-hidden="true" /> : <ClipboardCopy size={14} aria-hidden="true" />}
              <span>{copiedAction === 'copy_image' ? p.copiedImage : p.copyImage}</span>
            </button>
            <button
              type="button"
              className="poster-ghost-btn"
              data-copied={copiedAction === 'copy_link' || undefined}
              onClick={() => void copyText(shareUrl, p.feedbackLinkCopied, 'copy_link')}
            >
              {copiedAction === 'copy_link' ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
              <span>{copiedAction === 'copy_link' ? p.copiedLink : p.copyLink}</span>
            </button>
            <button
              type="button"
              className="poster-ghost-btn"
              data-copied={copiedAction === 'copy_caption' || undefined}
              onClick={() => void copyText(`${caption}\n${shareUrl}`, p.feedbackCaptionCopied, 'copy_caption')}
            >
              {copiedAction === 'copy_caption' ? <Check size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
              <span>{copiedAction === 'copy_caption' ? p.copiedCaption : p.copyCaption}</span>
            </button>
            {canShare && (
              <a
                className="poster-ghost-btn"
                href={current?.url}
                download={current?.file.name}
                aria-disabled={!current}
                onClick={(event) => {
                  if (!current) {
                    event.preventDefault();
                    return;
                  }
                  track('poster_action', { action: 'download', kind: payload.kind, orientation, content });
                  markCopied(null, p.feedbackDownloading);
                }}
              >
                <Download size={14} aria-hidden="true" />
                <span>{p.downloadPng}</span>
              </a>
            )}
          </div>

          <div className="poster-footer-right">
            {feedback && (
              <span className="poster-feedback" role="status">
                {feedback}
                {copyFailed && (
                  <>
                    {' '}
                    <a className="poster-fallback-link" href={shareUrl}>{shareUrl}</a>
                  </>
                )}
              </span>
            )}
            {canShare ? (
              <button type="button" className="poster-save-btn" onClick={() => void shareImage()}>
                <Share size={14} aria-hidden="true" />
                <span>{p.shareImage}</span>
              </button>
            ) : (
              <a
                className="poster-save-btn"
                href={current?.url}
                download={current?.file.name}
                aria-disabled={!current}
                onClick={(event) => {
                  if (!current) {
                    event.preventDefault();
                    return;
                  }
                  track('poster_action', { action: 'download', kind: payload.kind, orientation, content });
                  markCopied(null, p.feedbackDownloadingPng);
                }}
              >
                <Download size={14} aria-hidden="true" />
                <span>{p.downloadPng}</span>
              </a>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
