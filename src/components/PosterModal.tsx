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
import {
  posterBlob,
  renderBattlePosterCanvas,
  renderSinglePosterCanvas,
  type PosterContent,
  type PosterOrientation,
  type PosterTheme,
} from '../lib/poster';
import { shareResultCaption, shareResultUrl } from '../lib/report';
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
  width: number;
  height: number;
  file: File;
  url: string;
}

type CopiedAction = 'copy_image' | 'copy_link' | 'copy_caption' | null;

export function PosterModal({ payload, defaultTheme, onClose }: PosterModalProps) {
  const [orientation, setOrientation] = useState<PosterOrientation>('portrait');
  const [content, setContent] = useState<PosterContent>('detailed');
  const [posterTheme, setPosterTheme] = useState<PosterTheme>(defaultTheme);
  const [preview, setPreview] = useState<PosterPreview | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [copiedAction, setCopiedAction] = useState<CopiedAction>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const copiedTimerRef = useRef<number | null>(null);

  const domains: [string] | [string, string] = payload.kind === 'single'
    ? [payload.result.displayDomain]
    : [payload.left.displayDomain, payload.right.displayDomain];
  const shareUrl = shareResultUrl(domains);
  const caption = payload.kind === 'single'
    ? shareResultCaption(payload.result)
    : [shareResultCaption(payload.left), shareResultCaption(payload.right)].join('\n');
  const current =
    preview?.orientation === orientation &&
    preview.content === content &&
    preview.theme === posterTheme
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
          ? renderSinglePosterCanvas(payload.result, orientation, posterTheme, content)
          : renderBattlePosterCanvas(payload.left, payload.right, orientation, posterTheme, content);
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
  }, [payload, orientation, posterTheme, content]);

  const markCopied = (action: CopiedAction, message: string) => {
    setCopiedAction(action);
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
      setFeedback('复制失败，请手动复制');
    }
  };

  const copyImage = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': current.file })]);
      track('poster_action', { action: 'copy_image', kind: payload.kind, orientation, content });
      markCopied('copy_image', '图片已复制');
    } catch {
      setFeedback('浏览器不支持复制图片，请直接下载');
    }
  };

  const shareImage = async () => {
    if (!canShare) return;
    try {
      await navigator.share(shareData);
      track('poster_action', { action: 'share', kind: payload.kind, orientation, content });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setFeedback('分享失败，请使用下载');
      }
    }
  };

  const displayPreview = current ?? preview;

  return (
    <dialog
      ref={dialogRef}
      className="poster-dialog"
      aria-label="分享图片"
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
          <div className="poster-tags" aria-label="图片选项">
            <button
              type="button"
              className="poster-toggle"
              aria-label={`当前${content === 'detailed' ? '详细' : '摘要'}，点击切换`}
              title="点击切换详细 / 摘要"
              onClick={() => setContent((prev) => (prev === 'detailed' ? 'summary' : 'detailed'))}
            >
              <Layers size={13} aria-hidden="true" />
              <span>{content === 'detailed' ? '详细' : '摘要'}</span>
            </button>
            <button
              type="button"
              className="poster-toggle"
              aria-label={`当前${orientation === 'portrait' ? '竖版' : '横版'}，点击切换`}
              title="点击切换竖版 / 横版"
              onClick={() => setOrientation((prev) => (prev === 'portrait' ? 'landscape' : 'portrait'))}
            >
              {orientation === 'portrait' ? (
                <RectangleVertical size={13} aria-hidden="true" />
              ) : (
                <RectangleHorizontal size={13} aria-hidden="true" />
              )}
              <span>{orientation === 'portrait' ? '竖版' : '横版'}</span>
            </button>
            <button
              type="button"
              className="poster-toggle"
              aria-label={`当前${posterTheme === 'light' ? '浅色' : '深色'}，点击切换`}
              title="点击切换浅色 / 深色"
              onClick={() => setPosterTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            >
              {posterTheme === 'light' ? (
                <Sun size={13} aria-hidden="true" />
              ) : (
                <Moon size={13} aria-hidden="true" />
              )}
              <span>{posterTheme === 'light' ? '浅色' : '深色'}</span>
            </button>
          </div>

          <button type="button" autoFocus aria-label="关闭" className="poster-close" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="poster-stage" data-orientation={orientation}>
          {displayPreview ? (
            <img
              src={displayPreview.url}
              alt={`${domains.join(' / ')} 检测图片`}
              width={displayPreview.width}
              height={displayPreview.height}
              data-updating={!current || undefined}
            />
          ) : (
            <p role="status">{renderError ? '无法生成图片' : '正在生成…'}</p>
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
              <span>{copiedAction === 'copy_image' ? '已复制图片' : '复制图片'}</span>
            </button>
            <button
              type="button"
              className="poster-ghost-btn"
              data-copied={copiedAction === 'copy_link' || undefined}
              onClick={() => void copyText(shareUrl, '链接已复制', 'copy_link')}
            >
              {copiedAction === 'copy_link' ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
              <span>{copiedAction === 'copy_link' ? '已复制链接' : '复制链接'}</span>
            </button>
            <button
              type="button"
              className="poster-ghost-btn"
              data-copied={copiedAction === 'copy_caption' || undefined}
              onClick={() => void copyText(`${caption}\n${shareUrl}`, '文案已复制', 'copy_caption')}
            >
              {copiedAction === 'copy_caption' ? <Check size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
              <span>{copiedAction === 'copy_caption' ? '已复制文案' : '复制文案'}</span>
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
                  markCopied(null, '正在下载');
                }}
              >
                <Download size={14} aria-hidden="true" />
                <span>下载 PNG</span>
              </a>
            )}
          </div>

          <div className="poster-footer-right">
            {feedback && (
              <span className="poster-feedback" role="status">
                {feedback}
                {feedback.startsWith('复制失败') && (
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
                <span>分享图片</span>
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
                  markCopied(null, '正在下载 PNG');
                }}
              >
                <Download size={14} aria-hidden="true" />
                <span>下载 PNG</span>
              </a>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
