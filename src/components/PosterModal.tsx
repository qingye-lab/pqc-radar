import { ClipboardCopy, Download, Link2, Share, X } from 'lucide-react';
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
  file: File;
  url: string;
}

export function PosterModal({ payload, defaultTheme, onClose }: PosterModalProps) {
  const [orientation, setOrientation] = useState<PosterOrientation>('portrait');
  const [content, setContent] = useState<PosterContent>('summary');
  const [preview, setPreview] = useState<PosterPreview | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);

  const domains: [string] | [string, string] = payload.kind === 'single'
    ? [payload.result.displayDomain]
    : [payload.left.displayDomain, payload.right.displayDomain];
  const shareUrl = shareResultUrl(domains);
  const caption = payload.kind === 'single'
    ? shareResultCaption(payload.result)
    : [shareResultCaption(payload.left), shareResultCaption(payload.right)].join('\n');
  const current = preview?.orientation === orientation && preview.content === content ? preview : null;
  const shareData = current ? { files: [current.file] } : null;
  const canShare = shareData && navigator.canShare?.(shareData);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';

    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    setRenderError(false);
    setPreview(null);

    const render = async () => {
      try {
        await document.fonts.ready;
        if (cancelled) return;
        const canvas = payload.kind === 'single'
          ? renderSinglePosterCanvas(payload.result, orientation, defaultTheme, content)
          : renderBattlePosterCanvas(payload.left, payload.right, orientation, defaultTheme, content);
        const blob = await posterBlob(canvas);
        if (cancelled) return;
        const name = payload.kind === 'single'
          ? payload.result.domain
          : `${payload.left.domain}-vs-${payload.right.domain}`;
        const file = new File([blob], `pqc-${name}-${orientation}-${content}.png`, { type: 'image/png' });
        url = URL.createObjectURL(file);
        setPreview({ orientation, content, file, url });
      } catch {
        if (!cancelled) setRenderError(true);
      }
    };
    void render();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [payload, orientation, defaultTheme, content]);

  const copyText = async (
    text: string,
    message: string,
    action: 'copy_link' | 'copy_caption'
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      track('poster_action', { action, kind: payload.kind, orientation, content });
      setFeedback(message);
    } catch {
      setFeedback('复制失败，请手动选中复制。');
    }
  };

  const copyImage = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': current.file })]);
      track('poster_action', { action: 'copy_image', kind: payload.kind, orientation, content });
      setFeedback('图片已复制');
    } catch {
      setFeedback('浏览器无法复制图片，请使用下载。');
    }
  };

  const shareImage = async () => {
    if (!canShare) return;
    try {
      await navigator.share(shareData);
      track('poster_action', { action: 'share', kind: payload.kind, orientation, content });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setFeedback('分享失败，请使用下载。');
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="poster-dialog"
      aria-labelledby="poster-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="poster-sheet">
        <header className="poster-header">
          <h2 id="poster-title">分享检测结果</h2>
          <button type="button" autoFocus aria-label="关闭分享窗口" className="poster-close" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div className="poster-body">
          <div className="poster-preview" data-orientation={orientation}>
            {current ? (
              <img
                src={current.url}
                alt={`${domains.join(' / ')} 的分享图片`}
                width={orientation === 'portrait' ? 1080 : 1200}
                height={orientation === 'portrait' ? 1350 : 675}
              />
            ) : (
              <p role="status">{renderError ? '无法生成图片' : '正在生成图片…'}</p>
            )}
          </div>

          <div className="poster-controls">
            <div className="poster-settings">
              <fieldset>
                <legend>内容</legend>
                <div className="poster-options">
                  <button type="button" aria-pressed={content === 'summary'} onClick={() => setContent('summary')}>摘要</button>
                  <button type="button" aria-pressed={content === 'detailed'} onClick={() => setContent('detailed')}>详细</button>
                </div>
              </fieldset>
              <fieldset>
                <legend>比例</legend>
                <div className="poster-options">
                  <button type="button" aria-pressed={orientation === 'portrait'} onClick={() => setOrientation('portrait')}>竖版</button>
                  <button type="button" aria-pressed={orientation === 'landscape'} onClick={() => setOrientation('landscape')}>横版</button>
                </div>
              </fieldset>
            </div>

            <div className="poster-downloads">
              {canShare && (
                <button type="button" className="report-share" onClick={() => void shareImage()}>
                  <Share size={16} aria-hidden="true" />
                  分享图片
                </button>
              )}
              <a
                className={canShare ? 'report-text-button' : 'report-share'}
                href={current?.url}
                download={current?.file.name}
                aria-disabled={!current}
                onClick={() => {
                  track('poster_action', { action: 'download', kind: payload.kind, orientation, content });
                  setFeedback('正在下载 PNG');
                }}
              >
                <Download size={16} aria-hidden="true" />
                下载 PNG
              </a>
              <button type="button" className="report-text-button" disabled={!current} onClick={() => void copyImage()}>
                <ClipboardCopy size={15} aria-hidden="true" />
                复制图片
              </button>
            </div>

            <div className="poster-link">
              <button type="button" className="report-text-button" onClick={() => void copyText(shareUrl, '检测链接已复制', 'copy_link')}>
                <Link2 size={16} aria-hidden="true" />
                复制检测链接
              </button>
              <p>链接打开对应域名的检测页。图片保留本次结果。</p>
              {feedback.startsWith('复制失败') && <a href={shareUrl}>{shareUrl}</a>}
            </div>

            <details className="poster-caption">
              <summary>分享文案</summary>
              <p>{caption}</p>
              <button type="button" className="report-text-button" onClick={() => void copyText(caption + '\n' + shareUrl, '分享文案已复制', 'copy_caption')}>
                复制文案
              </button>
            </details>
            <p className="poster-feedback" role="status">{feedback}</p>
          </div>
        </div>
      </div>
    </dialog>
  );
}
