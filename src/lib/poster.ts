import type { Locale } from '../shared/locale';
import type { CertInfo, Grade, ProbeResult, ScoreBreakdownItem } from '../shared/types';
import { chromeCaGate, compareBattle, localizeVerdict } from '../shared/verdict';
import {
  certificateStatus,
  certificateValidity,
  formatCheckedAt,
  keyExchangeStatus,
  keyExchangeType,
} from './report';

export type PosterOrientation = 'portrait' | 'landscape';
export type PosterTheme = 'light' | 'dark';
export type PosterContent = 'summary' | 'detailed';

const THEMES = {
  light: {
    paper: '#f5f5ee',
    card: '#fdfdf8',
    ink: '#182219',
    secondary: '#465348',
    muted: '#586459',
    rule: '#c4cec0',
    ruleSoft: '#dfe4d8',
    pill: '#ecefe4',
    orbit: '#91aa90',
    field: '#19271e',
    dot: '#cef778',
    ok: '#047857',
    warn: '#b45309',
    info: '#0369a1',
    err: '#be123c',
  },
  dark: {
    paper: '#19271e',
    card: '#1f2d23',
    ink: '#f5f5ee',
    secondary: '#cad8c4',
    muted: '#9fb09c',
    rule: '#495f4d',
    ruleSoft: '#2e4033',
    pill: '#28392d',
    orbit: '#8fa890',
    field: '#22382a',
    dot: '#cef778',
    ok: '#34d399',
    warn: '#fbbf24',
    info: '#38bdf8',
    err: '#fb7185',
  },
} as const;

type PosterPalette = (typeof THEMES)[PosterTheme];

const SANS =
  '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
const MONO =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", "Noto Sans SC", monospace';

const ROLE_LABELS: Record<Locale, Record<CertInfo['role'], string>> = {
  zh: {
    leaf: '叶证书',
    intermediate: '中间 CA',
    root: '根证书',
  },
  en: {
    leaf: 'Leaf',
    intermediate: 'Interm.',
    root: 'Root',
  },
};

function withLocalizedVerdict(result: ProbeResult, locale: Locale): ProbeResult {
  if (locale === 'zh') return result;
  return { ...result, verdict: localizeVerdict(result, locale) };
}

function gradeColor(grade: Grade, palette: PosterPalette): string {
  switch (grade) {
    case 'S':
      return palette.ok;
    case 'A':
      return palette.warn;
    case 'B':
      return palette.info;
    case 'C':
    case 'F':
      return palette.err;
  }
}

function statusColor(status: ScoreBreakdownItem['status'], palette: PosterPalette): string {
  switch (status) {
    case 'pass':
      return palette.ok;
    case 'deduct':
      return palette.warn;
    case 'fail':
      return palette.err;
  }
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 0 && ctx.measureText(text.slice(0, end) + '…').width > maxWidth) {
    end -= 1;
  }
  return end > 0 ? text.slice(0, end) + '…' : '…';
}

function fitLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
) {
  ctx.fillText(truncateText(ctx, text, width), x, y);
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  if (maxLines <= 0 || maxWidth <= 0) return [];
  const lines: string[] = [];
  let remaining = text.trim();

  while (remaining.length > 0 && lines.length < maxLines) {
    if (ctx.measureText(remaining).width <= maxWidth) {
      lines.push(remaining);
      break;
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncateText(ctx, remaining, maxWidth));
      break;
    }
    let end = remaining.length;
    while (end > 1 && ctx.measureText(remaining.slice(0, end)).width > maxWidth) {
      end -= 1;
    }
    lines.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  return lines;
}

function drawDomain(
  ctx: CanvasRenderingContext2D,
  domain: string,
  x: number,
  y: number,
  width: number,
  maxSize: number,
  minSize = 22,
) {
  let size = maxSize;
  ctx.font = `650 ${size}px ${SANS}`;
  while (size > minSize && ctx.measureText(domain).width > width) {
    size -= 2;
    ctx.font = `650 ${size}px ${SANS}`;
  }
  fitLine(ctx, domain, x, y, width);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  palette: PosterPalette,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 10,
) {
  ctx.save();
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.rule;
  ctx.stroke();
  ctx.restore();
}

function drawDot(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  centerY: number,
  maxWidth: number,
  bg: string,
  fg: string,
  fontSize: number,
  padX = 9,
  height = 26,
): number {
  if (maxWidth <= padX * 2 + 8) return 0;
  ctx.save();
  ctx.font = `500 ${fontSize}px ${MONO}`;
  const label = truncateText(ctx, text, maxWidth - padX * 2);
  const textWidth = ctx.measureText(label).width;
  const pillWidth = Math.min(maxWidth, textWidth + padX * 2);

  roundRectPath(ctx, x, centerY - height / 2, pillWidth, height, 6);
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + padX, centerY + 0.5);
  ctx.restore();
  return pillWidth;
}

interface PosterLayout {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  palette: PosterPalette;
  locale: Locale;
  margin: number;
  right: number;
}

function startPoster(
  width: number,
  height: number,
  theme: PosterTheme,
  margin: number,
  topBarY: number,
  brandSize: number,
  tagSize: number,
  locale: Locale,
): PosterLayout {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  const palette = THEMES[theme];
  const right = width - margin;

  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = palette.ink;
  ctx.font = `650 ${brandSize}px ${SANS}`;
  ctx.fillText(locale === 'en' ? 'Quantum Lock' : '量子锁', margin, topBarY);

  ctx.fillStyle = palette.muted;
  ctx.font = `500 ${tagSize}px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('HTTPS / PQC', right, topBarY);
  ctx.textAlign = 'left';

  return { canvas, ctx, palette, locale, margin, right };
}

function rule(
  { ctx, palette }: PosterLayout,
  x: number,
  y: number,
  right: number,
  soft = false,
) {
  ctx.strokeStyle = soft ? palette.ruleSoft : palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, Math.round(y) + 0.5);
  ctx.lineTo(right, Math.round(y) + 0.5);
  ctx.stroke();
}

function vRule(
  { ctx, palette }: PosterLayout,
  x: number,
  top: number,
  bottom: number,
  soft = false,
) {
  ctx.strokeStyle = soft ? palette.ruleSoft : palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, top);
  ctx.lineTo(Math.round(x) + 0.5, bottom);
  ctx.stroke();
}

function drawSignal(
  { ctx, palette }: PosterLayout,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 8,
) {
  ctx.save();
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.clip();
  ctx.fillStyle = palette.field;
  ctx.fillRect(x, y, width, height);
  ctx.translate(x + width * 0.55, y + height * 0.49);
  ctx.rotate(-Math.PI / 8);

  for (let index = 0; index < 5; index += 1) {
    const orbitRadius = width * (0.34 - index * 0.023);
    ctx.beginPath();
    ctx.ellipse(
      (index - 2) * width * 0.058,
      0,
      orbitRadius,
      orbitRadius * 0.46,
      0,
      0,
      Math.PI * 2,
    );
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = index > 2 ? palette.dot : palette.orbit;
    ctx.stroke();
  }
  ctx.fillStyle = palette.dot;
  ctx.beginPath();
  ctx.arc(width * 0.19, height * 0.032, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawGradeBadge(
  layout: PosterLayout,
  grade: Grade,
  score: number,
  rightX: number,
  topY: number,
  height: number,
  width: number,
  letterSize: number,
  scoreSize: number,
) {
  const { ctx, palette } = layout;
  const dividerX = rightX - width;
  const centerX = dividerX + width / 2 + 8;
  const color = gradeColor(grade, palette);

  vRule(layout, dividerX, topY, topY + height);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.font = `700 ${letterSize}px ${SANS}`;
  const letterY = topY + height * 0.62;
  ctx.fillText(grade, centerX, letterY);

  ctx.font = `600 ${scoreSize}px ${MONO}`;
  ctx.fillText(`${score} / 100`, centerX, letterY + scoreSize + 13);
  ctx.restore();
}

function drawFooter(
  layout: PosterLayout,
  note: string,
  bottomPad: number,
  fontSize: number,
) {
  const { canvas, ctx, palette, margin, right } = layout;
  const textY = canvas.height - bottomPad;
  rule(layout, margin, textY - fontSize - 16, right);
  ctx.fillStyle = palette.muted;
  ctx.font = `500 ${fontSize}px ${SANS}`;
  fitLine(ctx, note, margin, textY, right - margin);
}

function warningLine(
  result: ProbeResult,
  locale: Locale,
): { text: string; colorKey: 'err' | 'warn' } | null {
  const en = locale === 'en';
  const parts: string[] = [];
  if (!result.authorized) parts.push(en ? 'Certificate validation failed' : '证书校验未通过');
  if (result.pqcIntolerant) parts.push(en ? 'Fell back to classical handshake' : '后量子握手回退经典');
  if (parts.length === 0) return null;
  return {
    text: parts.join(' · '),
    colorKey: !result.authorized ? 'err' : 'warn',
  };
}

function formatScoreValue(item: ScoreBreakdownItem, locale: Locale): string {
  if (item.id === 'grade_cap') return `${item.earned}`;
  if (item.id === 'chrome_ca') {
    return locale === 'en' ? `Gate ${chromeCaGate(item, 'en')}` : `门槛${chromeCaGate(item, 'zh')}`;
  }
  return `${item.earned} / ${item.max}`;
}

function formatScoreTotal(result: ProbeResult, locale: Locale): string {
  const { score, rawScore } = result.verdict;
  if (score < rawScore) {
    return locale === 'en'
      ? `Raw ${rawScore} · Cap ${score} / 100`
      : `分项 ${rawScore} · 封顶 ${score} / 100`;
  }
  return `${score} / 100`;
}

function formatCertDays(
  daysRemaining: number,
  palette: PosterPalette,
  locale: Locale,
): { text: string; color: string } {
  const en = locale === 'en';
  if (!Number.isFinite(daysRemaining)) return { text: en ? 'Unknown' : '未知', color: palette.muted };
  if (daysRemaining < 0) {
    return {
      text: en ? `Expired ${Math.abs(daysRemaining)}d` : `已过期 ${Math.abs(daysRemaining)} 天`,
      color: palette.err,
    };
  }
  const text = en ? `${daysRemaining}d left` : `剩 ${daysRemaining} 天`;
  if (daysRemaining <= 14) {
    return { text, color: palette.warn };
  }
  return { text, color: palette.secondary };
}

function selectChainCerts(chain: CertInfo[]): Array<{ index: number; cert: CertInfo }> {
  if (chain.length <= 4) {
    return chain.map((cert, index) => ({ index, cert }));
  }
  return [
    { index: 0, cert: chain[0] },
    { index: 1, cert: chain[1] },
    { index: 2, cert: chain[2] },
    { index: chain.length - 1, cert: chain[chain.length - 1] },
  ];
}

function chromeCaObserved(result: ProbeResult, locale: Locale): string {
  return result.verdict.scoreBreakdown.find((item) => item.id === 'chrome_ca')?.observed
    ?? (locale === 'en' ? 'Unknown' : '未知');
}

function protocolWithAlpn(result: ProbeResult): string {
  return result.alpn ? `${result.protocol} · ${result.alpn}` : result.protocol;
}

function singleSpecs(result: ProbeResult, locale: Locale): Array<{ label: string; value: string }> {
  const en = locale === 'en';
  return [
    {
      label: en ? 'Key Exchange · Type' : '密钥交换组 · 类型',
      value: `${result.keyExchange.name} · ${keyExchangeType(result, locale)}`,
    },
    { label: en ? 'Protocol / ALPN' : '协议 / ALPN', value: protocolWithAlpn(result) },
    { label: en ? 'Cipher Suite' : '密码套件', value: result.cipher.standardName },
    {
      label: en ? 'Site Certificate' : '站点证书',
      value: `${certificateStatus(result, locale)} · ${certificateValidity(result, locale)}`,
    },
    { label: en ? 'Leaf Public Key' : '叶证书公钥', value: result.chain[0]?.publicKeyDetail ?? (en ? 'Unknown' : '未知') },
    { label: en ? 'Connected IP / Latency' : '连接 IP / 耗时', value: `${result.resolvedIp} · ${result.latencyMs} ms` },
  ];
}

function singleFooterNote(result: ProbeResult, locale: Locale): string {
  const checked = formatCheckedAt(result.checkedAt, locale);
  return locale === 'en'
    ? `Checked ${checked} · Scoring ${result.verdict.scoringVersion}`
    : `${checked} 实测 · 评分 ${result.verdict.scoringVersion}`;
}

function drawSpecsGridCard(
  layout: PosterLayout,
  specs: ReadonlyArray<{ label: string; value: string }>,
  x: number,
  y: number,
  width: number,
  rowHeight: number,
  labelSize: number,
  valueSize: number,
): number {
  const { ctx, palette } = layout;
  const cols = 2;
  const rows = Math.ceil(specs.length / cols);
  const height = rows * rowHeight;
  const colW = width / cols;
  const padX = Math.round(labelSize * 1.35);

  drawCard(ctx, palette, x, y, width, height, 10);

  for (let r = 1; r < rows; r += 1) {
    rule(layout, x + 1, y + r * rowHeight, x + width - 1, true);
  }
  vRule(layout, x + colW, y + 1, y + height - 1, true);

  specs.forEach((item, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const cellX = x + col * colW + padX;
    const cellTop = y + row * rowHeight;
    const textW = colW - padX * 2;

    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${labelSize}px ${SANS}`;
    fitLine(ctx, item.label, cellX, cellTop + Math.round(rowHeight * 0.37), textW);

    ctx.fillStyle = palette.ink;
    ctx.font = `550 ${valueSize}px ${MONO}`;
    fitLine(ctx, item.value, cellX, cellTop + Math.round(rowHeight * 0.77), textW);
  });

  return y + height;
}

function drawBreakdownSection(
  layout: PosterLayout,
  result: ProbeResult,
  x: number,
  y: number,
  width: number,
  maxBottom: number,
  compact: boolean,
): number {
  const { ctx, palette, locale } = layout;
  const en = locale === 'en';
  const titleSize = compact ? 21 : 25;
  const totalSize = compact ? 16.5 : 20;
  const headerBaseline = y + titleSize;

  ctx.fillStyle = palette.ink;
  ctx.font = `650 ${titleSize}px ${SANS}`;
  ctx.fillText(en ? 'Breakdown' : '评分依据', x, headerBaseline);

  ctx.fillStyle = palette.secondary;
  ctx.font = `600 ${totalSize}px ${MONO}`;
  ctx.textAlign = 'right';
  fitLine(ctx, formatScoreTotal(result, locale), x + width, headerBaseline, width - 140);
  ctx.textAlign = 'left';

  const cardTop = headerBaseline + (compact ? 15 : 18);
  const items = result.verdict.scoreBreakdown.slice(0, 7);

  if (items.length === 0) {
    const emptyH = compact ? 64 : 74;
    drawCard(ctx, palette, x, cardTop, width, emptyH, 10);
    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${compact ? 16 : 19}px ${SANS}`;
    ctx.fillText(en ? 'No breakdown data' : '暂无评分明细', x + 22, cardTop + emptyH / 2 + 6);
    return cardTop + emptyH;
  }

  let passRowH = compact ? 66 : 58;
  let detailRowH = compact ? 88 : 80;
  const calcHeight = (pH: number, dH: number) =>
    items.reduce((sum, item) => sum + (item.status !== 'pass' && item.reason ? dH : pH), 0);

  const availH = Math.max(180, maxBottom - cardTop);
  let totalH = calcHeight(passRowH, detailRowH);
  if (totalH > availH) {
    const scale = availH / totalH;
    passRowH = Math.max(44, Math.floor(passRowH * scale));
    detailRowH = Math.max(64, Math.floor(detailRowH * scale));
    totalH = calcHeight(passRowH, detailRowH);
  }

  drawCard(ctx, palette, x, cardTop, width, totalH, 10);

  const padX = compact ? 20 : 24;
  const dotR = compact ? 4.5 : 5.5;
  const labelSize = compact ? 16.5 : 20.5;
  const pillSize = compact ? 13.5 : 15.5;
  const pillH = compact ? 24 : 28;
  const scoreSize = compact ? 16 : 19;
  const reasonSize = compact ? 14 : 16.5;

  let rowTop = cardTop;
  items.forEach((item, index) => {
    const hasReason = item.status !== 'pass' && Boolean(item.reason);
    const rowH = hasReason ? detailRowH : passRowH;
    if (index > 0) {
      rule(layout, x + padX, rowTop, x + width - padX, true);
    }

    const line1Y = hasReason
      ? rowTop + Math.round(rowH * 0.39)
      : rowTop + Math.round(rowH * 0.57);
    const tone = statusColor(item.status, palette);

    // Status dot
    drawDot(ctx, x + padX + dotR, line1Y - Math.round(labelSize * 0.33), dotR, tone);

    // Right-aligned score
    const scoreText = formatScoreValue(item, locale);
    ctx.font = `600 ${scoreSize}px ${MONO}`;
    const scoreW = ctx.measureText(scoreText).width;
    ctx.fillStyle = tone;
    ctx.textAlign = 'right';
    ctx.fillText(scoreText, x + width - padX, line1Y);
    ctx.textAlign = 'left';

    // Label
    const labelX = x + padX + dotR * 2 + (compact ? 11 : 13);
    const maxRight = x + width - padX - scoreW - 14;
    ctx.fillStyle = palette.ink;
    ctx.font = `600 ${labelSize}px ${SANS}`;
    const labelW = ctx.measureText(item.label).width;
    fitLine(ctx, item.label, labelX, line1Y, Math.max(80, maxRight - labelX));

    // Monospace observed pill
    const pillX = labelX + Math.min(labelW, maxRight - labelX) + 12;
    const pillMaxW = maxRight - pillX;
    if (pillMaxW > 46 && item.observed) {
      drawPill(
        ctx,
        item.observed,
        pillX,
        line1Y - Math.round(labelSize * 0.33),
        pillMaxW,
        palette.pill,
        palette.secondary,
        pillSize,
        compact ? 8 : 10,
        pillH,
      );
    }

    // Concise 1-line reason for non-pass items
    if (hasReason) {
      ctx.fillStyle = palette.muted;
      ctx.font = `450 ${reasonSize}px ${SANS}`;
      const reasonY = rowTop + Math.round(rowH * 0.78);
      fitLine(ctx, item.reason, labelX, reasonY, x + width - padX - labelX);
    }

    rowTop += rowH;
  });

  return cardTop + totalH;
}

function drawCertChainSection(
  layout: PosterLayout,
  result: ProbeResult,
  x: number,
  y: number,
  width: number,
  maxBottom: number,
  compact: boolean,
): number {
  const { ctx, palette, locale } = layout;
  const en = locale === 'en';
  const roleLabel = ROLE_LABELS[locale];
  const unknownText = en ? 'Unknown' : '未知';
  const titleSize = compact ? 20 : 25;
  const statusSize = compact ? 15.5 : 19;
  const headerBaseline = y + titleSize;

  ctx.fillStyle = palette.ink;
  ctx.font = `650 ${titleSize}px ${SANS}`;
  ctx.fillText(en ? 'Certificate Chain' : '证书链', x, headerBaseline);

  const authText = en
    ? `${result.chain.length} certs · ${result.authorized ? 'Trusted' : 'Failed'}`
    : `${result.chain.length} 级 · ${result.authorized ? '信任校验通过' : '校验未通过'}`;
  const authColor = result.authorized ? palette.ok : palette.err;
  ctx.font = `600 ${statusSize}px ${SANS}`;
  const authW = ctx.measureText(authText).width;
  ctx.fillStyle = authColor;
  ctx.textAlign = 'right';
  ctx.fillText(authText, x + width, headerBaseline);
  ctx.textAlign = 'left';
  drawDot(ctx, x + width - authW - 12, headerBaseline - Math.round(statusSize * 0.33), compact ? 4 : 5, authColor);

  const cardTop = headerBaseline + (compact ? 14 : 18);
  const certs = selectChainCerts(result.chain);

  if (certs.length === 0) {
    const emptyH = compact ? 64 : 74;
    drawCard(ctx, palette, x, cardTop, width, emptyH, 10);
    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${compact ? 16 : 19}px ${SANS}`;
    ctx.fillText(en ? 'No X.509 certificate chain received' : '未获取到 X.509 证书链', x + 22, cardTop + emptyH / 2 + 6);
    return cardTop + emptyH;
  }

  const availH = Math.max(120, maxBottom - cardTop);
  const idealRowH = compact ? 74 : 78;
  const rowH = Math.min(idealRowH, Math.floor(availH / certs.length));
  const totalH = rowH * certs.length;

  drawCard(ctx, palette, x, cardTop, width, totalH, 10);

  const padX = compact ? 18 : 24;
  const roleColW = compact ? 104 : 124;
  const rightColW = compact ? 156 : 196;
  const subjectX = x + padX + roleColW;
  const subjectMaxW = width - padX * 2 - roleColW - rightColW - 16;

  certs.forEach(({ index, cert }, rowIdx) => {
    const rowTop = cardTop + rowIdx * rowH;
    if (rowIdx > 0) {
      rule(layout, x + padX, rowTop, x + width - padX, true);
    }

    const line1Y = rowTop + Math.round(rowH * 0.41);
    const line2Y = rowTop + Math.round(rowH * 0.77);

    // Level number + role
    const numStr = String(index + 1).padStart(2, '0');
    ctx.fillStyle = palette.muted;
    ctx.font = `600 ${compact ? 14 : 17}px ${MONO}`;
    ctx.fillText(numStr, x + padX, line1Y);

    ctx.fillStyle = palette.secondary;
    ctx.font = `550 ${compact ? 14.5 : 17.5}px ${SANS}`;
    ctx.fillText(roleLabel[cert.role], x + padX + (compact ? 26 : 32), line1Y);

    // Subject CN + Issuer
    ctx.fillStyle = palette.ink;
    ctx.font = `600 ${compact ? 15.5 : 19.5}px ${MONO}`;
    fitLine(ctx, cert.subjectCN || unknownText, subjectX, line1Y, subjectMaxW);

    ctx.fillStyle = palette.muted;
    ctx.font = `450 ${compact ? 13.5 : 15.5}px ${SANS}`;
    fitLine(
      ctx,
      `${en ? 'Issuer: ' : '签发：'}${cert.issuerO || cert.issuerCN || unknownText}`,
      subjectX,
      line2Y,
      subjectMaxW,
    );

    // Right side: public key + days remaining
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.ink;
    ctx.font = `550 ${compact ? 14.5 : 17.5}px ${MONO}`;
    fitLine(ctx, cert.publicKeyDetail || unknownText, x + width - padX, line1Y, rightColW);

    const days = formatCertDays(cert.daysRemaining, palette, locale);
    ctx.fillStyle = days.color;
    ctx.font = `550 ${compact ? 13.5 : 15.5}px ${MONO}`;
    fitLine(ctx, days.text, x + width - padX, line2Y, rightColW);
    ctx.textAlign = 'left';
  });

  return cardTop + totalH;
}

function renderSingleSummary(
  rawResult: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  locale: Locale,
): HTMLCanvasElement {
  const result = withLocalizedVerdict(rawResult, locale);
  const en = locale === 'en';
  const tall = orientation === 'portrait';
  const layout = startPoster(
    tall ? 1080 : 1200,
    tall ? 1350 : 675,
    theme,
    tall ? 68 : 56,
    tall ? 90 : 66,
    tall ? 34 : 30,
    tall ? 21 : 19,
    locale,
  );
  const { canvas, ctx, palette, margin, right } = layout;
  const contentW = right - margin;
  const warn = warningLine(result, locale);

  if (tall) {
    drawSignal(layout, margin, 126, contentW, 210, 10);

    // Header: Domain + Status + Grade Badge
    const badgeW = 172;
    drawGradeBadge(layout, result.verdict.grade, result.verdict.score, right, 382, 152, badgeW, 90, 23);

    const leftW = contentW - badgeW - 24;
    ctx.fillStyle = palette.ink;
    drawDomain(ctx, result.displayDomain, margin, 450, leftW, 76, 28);

    const statusY = 506;
    const isPqc = result.keyExchange.isPostQuantum;
    drawDot(ctx, margin + 7, statusY - 10, 6, isPqc ? palette.ok : palette.muted);
    ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
    ctx.font = `550 32px ${SANS}`;
    fitLine(ctx, keyExchangeStatus(result, locale), margin + 24, statusY, leftW - 24);

    if (warn) {
      ctx.fillStyle = palette[warn.colorKey];
      ctx.font = `500 22px ${SANS}`;
      fitLine(ctx, warn.text, margin, 546, leftW);
    }

    // 2×2 Summary Metrics
    const summaryMetrics = [
      { label: en ? 'Key Exchange' : '密钥交换组', value: result.keyExchange.name },
      { label: en ? 'Protocol / ALPN' : '协议 / ALPN', value: protocolWithAlpn(result) },
      { label: en ? 'Site Certificate' : '站点证书', value: `${certificateStatus(result, locale)} · ${certificateValidity(result, locale)}` },
      { label: en ? 'Handshake' : '握手耗时', value: `${result.latencyMs} ms` },
    ];
    const colW = contentW / 2;
    const firstRowY = 648;
    const rowGap = 162;

    summaryMetrics.forEach((metric, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const y = firstRowY + row * rowGap;
      if (col === 0) rule(layout, margin, y - 48, right);
      const cellX = margin + col * colW;
      ctx.fillStyle = palette.muted;
      ctx.font = `500 23px ${SANS}`;
      ctx.fillText(metric.label, cellX, y);
      ctx.fillStyle = palette.ink;
      ctx.font = `550 31px ${MONO}`;
      fitLine(ctx, metric.value, cellX, y + 40, colW - 24);
    });

    // Editorial Verdict Summary Strip
    const stripY = 972;
    const stripH = 178;
    drawCard(ctx, palette, margin, stripY, contentW, stripH, 10);
    ctx.fillStyle = gradeColor(result.verdict.grade, palette);
    roundRectPath(ctx, margin + 1, stripY + 1, 6, stripH - 2, 3);
    ctx.fill();

    ctx.fillStyle = palette.ink;
    ctx.font = `650 26px ${SANS}`;
    fitLine(ctx, result.verdict.badgeText, margin + 28, stripY + 52, contentW - 56);

    ctx.fillStyle = palette.secondary;
    ctx.font = `450 22px ${SANS}`;
    const tagLines = wrapLines(ctx, result.verdict.tagline, contentW - 56, 2);
    tagLines.forEach((line, idx) => {
      ctx.fillText(line, margin + 28, stripY + 96 + idx * 34);
    });

    drawFooter(
      layout,
      singleFooterNote(result, locale),
      82,
      22,
    );
    return canvas;
  }

  // Landscape Summary (1200 × 675)
  const signalW = 264;
  const signalX = right - signalW;
  drawSignal(layout, signalX, 94, signalW, 158, 10);

  const badgeRight = signalX - 28;
  const badgeW = 140;
  drawGradeBadge(layout, result.verdict.grade, result.verdict.score, badgeRight, 102, 138, badgeW, 74, 19);

  const domainW = badgeRight - badgeW - margin - 20;
  ctx.fillStyle = palette.ink;
  drawDomain(ctx, result.displayDomain, margin, 166, domainW, 60, 26);

  const statusY = 212;
  const isPqc = result.keyExchange.isPostQuantum;
  drawDot(ctx, margin + 6, statusY - 8, 5.5, isPqc ? palette.ok : palette.muted);
  ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
  ctx.font = `550 26px ${SANS}`;
  fitLine(ctx, keyExchangeStatus(result, locale), margin + 20, statusY, domainW - 20);

  if (warn) {
    ctx.fillStyle = palette[warn.colorKey];
    ctx.font = `500 18px ${SANS}`;
    fitLine(ctx, warn.text, margin, 246, domainW);
  }

  const summaryMetrics = [
    { label: en ? 'Key Exchange' : '密钥交换组', value: result.keyExchange.name },
    { label: en ? 'Protocol / ALPN' : '协议 / ALPN', value: protocolWithAlpn(result) },
    { label: en ? 'Site Certificate' : '站点证书', value: `${certificateStatus(result, locale)} · ${certificateValidity(result, locale)}` },
    { label: en ? 'Handshake' : '握手耗时', value: `${result.latencyMs} ms` },
  ];
  const colW = contentW / 2;
  summaryMetrics.forEach((metric, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const y = 326 + row * 116;
    if (col === 0) rule(layout, margin, y - 34, right);
    const cellX = margin + col * colW;
    ctx.fillStyle = palette.muted;
    ctx.font = `500 19px ${SANS}`;
    ctx.fillText(metric.label, cellX, y);
    ctx.fillStyle = palette.ink;
    ctx.font = `550 25px ${MONO}`;
    fitLine(ctx, metric.value, cellX, y + 32, colW - 24);
  });

  // Concise verdict summary line
  rule(layout, margin, 520, right, true);
  drawDot(ctx, margin + 5, 550, 4.5, gradeColor(result.verdict.grade, palette));
  ctx.fillStyle = palette.secondary;
  ctx.font = `500 18px ${SANS}`;
  fitLine(
    ctx,
    `${result.verdict.badgeText} · ${result.verdict.tagline}`,
    margin + 18,
    556,
    contentW - 18,
  );

  drawFooter(
    layout,
    singleFooterNote(result, locale),
    46,
    18,
  );
  return canvas;
}

function renderSingleDetailed(
  rawResult: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  locale: Locale,
): HTMLCanvasElement {
  const result = withLocalizedVerdict(rawResult, locale);
  const tall = orientation === 'portrait';
  const warn = warningLine(result, locale);

  if (tall) {
    // Detailed Portrait (1080 × 1560)
    const layout = startPoster(1080, 1560, theme, 58, 66, 30, 19, locale);
    const { canvas, ctx, palette, margin, right } = layout;
    const contentW = right - margin;
    rule(layout, margin, 86, right);

    // Header: Domain + Status + Grade Badge
    const badgeW = 166;
    drawGradeBadge(layout, result.verdict.grade, result.verdict.score, right, 106, 134, badgeW, 82, 21);

    const leftW = contentW - badgeW - 24;
    ctx.fillStyle = palette.ink;
    drawDomain(ctx, result.displayDomain, margin, 166, leftW, 62, 26);

    const statusY = 208;
    const isPqc = result.keyExchange.isPostQuantum;
    drawDot(ctx, margin + 6, statusY - 8, 5.5, isPqc ? palette.ok : palette.muted);
    ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
    ctx.font = `550 25px ${SANS}`;
    fitLine(ctx, keyExchangeStatus(result, locale), margin + 20, statusY, leftW - 20);

    if (warn) {
      ctx.fillStyle = palette[warn.colorKey];
      ctx.font = `500 18.5px ${SANS}`;
      fitLine(ctx, warn.text, margin, 240, leftW);
    }

    // Technical Specs Grid (2 cols × 3 rows)
    const specsBottom = drawSpecsGridCard(
      layout,
      singleSpecs(result, locale),
      margin,
      264,
      contentW,
      64,
      15.5,
      19.5,
    );

    // Score Breakdown Section (flows dynamically, reserving space for Cert Chain)
    const certCount = Math.max(1, selectChainCerts(result.chain).length);
    const minCertSectionH = 44 + certCount * 74;
    const footerRuleY = 1480;
    const maxBreakdownBottom = footerRuleY - 28 - minCertSectionH - 28;
    const breakdownBottom = drawBreakdownSection(
      layout,
      result,
      margin,
      specsBottom + 30,
      contentW,
      maxBreakdownBottom,
      false,
    );

    // Certificate Chain Section
    drawCertChainSection(
      layout,
      result,
      margin,
      breakdownBottom + 30,
      contentW,
      footerRuleY - 24,
      false,
    );

    drawFooter(
      layout,
      singleFooterNote(result, locale),
      42,
      19,
    );
    return canvas;
  }

  // Detailed Landscape (1440 × 860): 2-Column Editorial Layout
  const layout = startPoster(1440, 860, theme, 48, 52, 26, 17, locale);
  const { canvas, ctx, palette, margin, right } = layout;
  rule(layout, margin, 70, right);

  const gutter = 32;
  const leftW = 660;
  const rightX = margin + leftW + gutter;
  const rightW = right - rightX;

  // Left Column — 1. Header (Domain + Status + Grade Badge)
  const badgeW = 132;
  drawGradeBadge(
    layout,
    result.verdict.grade,
    result.verdict.score,
    margin + leftW,
    88,
    114,
    badgeW,
    66,
    17.5,
  );

  const domainW = leftW - badgeW - 20;
  ctx.fillStyle = palette.ink;
  drawDomain(ctx, result.displayDomain, margin, 140, domainW, 48, 22);

  const statusY = 176;
  const isPqc = result.keyExchange.isPostQuantum;
  drawDot(ctx, margin + 5, statusY - 7, 5, isPqc ? palette.ok : palette.muted);
  ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
  ctx.font = `550 20px ${SANS}`;
  fitLine(ctx, keyExchangeStatus(result, locale), margin + 17, statusY, domainW - 17);

  if (warn) {
    ctx.fillStyle = palette[warn.colorKey];
    ctx.font = `500 15.5px ${SANS}`;
    fitLine(ctx, warn.text, margin, 204, domainW);
  }

  // Left Column — 2. Technical Specs Card (2 cols × 3 rows)
  const specsBottom = drawSpecsGridCard(
    layout,
    singleSpecs(result, locale),
    margin,
    222,
    leftW,
    62,
    13.5,
    15.5,
  );

  // Left Column — 3. Certificate Chain
  drawCertChainSection(
    layout,
    result,
    margin,
    specsBottom + 24,
    leftW,
    784,
    true,
  );

  // Right Column — Full Score Breakdown
  drawBreakdownSection(layout, result, rightX, 90, rightW, 784, true);

  drawFooter(
    layout,
    singleFooterNote(result, locale),
    26,
    16,
  );
  return canvas;
}

function battleSummaryRows(locale: Locale): ReadonlyArray<{ label: string; value: (r: ProbeResult) => string }> {
  const en = locale === 'en';
  return [
    { label: en ? 'Key Exchange' : '密钥交换组', value: (r) => r.keyExchange.name },
    { label: en ? 'Protocol / ALPN' : '协议 / ALPN', value: protocolWithAlpn },
    { label: en ? 'Certificate' : '站点证书', value: (r) => `${certificateStatus(r, locale)} · ${certificateValidity(r, locale)}` },
    { label: en ? 'Handshake' : '握手耗时', value: (r) => `${r.latencyMs} ms` },
  ];
}

function battleDetailedRows(locale: Locale): ReadonlyArray<{ label: string; value: (r: ProbeResult) => string }> {
  const en = locale === 'en';
  return [
    { label: en ? 'Key Exchange' : '密钥交换组', value: (r) => r.keyExchange.name },
    { label: en ? 'Exchange Type' : '交换类型', value: (r) => keyExchangeType(r, locale) },
    { label: en ? 'Protocol / ALPN' : '协议 / ALPN', value: protocolWithAlpn },
    { label: en ? 'Cipher Suite' : '密码套件', value: (r) => r.cipher.standardName },
    { label: en ? 'Certificate' : '站点证书', value: (r) => `${certificateStatus(r, locale)} · ${certificateValidity(r, locale)}` },
    { label: 'Chrome CA', value: (r) => chromeCaObserved(r, locale) },
    { label: en ? 'Leaf Key' : '叶证书公钥', value: (r) => r.chain[0]?.publicKeyDetail ?? (en ? 'Unknown' : '未知') },
    { label: en ? 'Chain Depth' : '证书链级数', value: (r) => (en ? `${r.chain.length} certs` : `${r.chain.length} 级`) },
    { label: en ? 'Connected IP' : '连接 IP', value: (r) => r.resolvedIp },
    { label: en ? 'Handshake' : '握手耗时', value: (r) => `${r.latencyMs} ms` },
  ];
}

function battleFooterNote(left: ProbeResult, rightResult: ProbeResult, locale: Locale): string {
  const en = locale === 'en';
  const leftAt = formatCheckedAt(left.checkedAt, locale);
  const rightAt = formatCheckedAt(rightResult.checkedAt, locale);
  const version =
    left.verdict.scoringVersion === rightResult.verdict.scoringVersion
      ? (en ? `Scoring ${left.verdict.scoringVersion}` : `评分 ${left.verdict.scoringVersion}`)
      : (en ? 'Different scoring versions' : '两站评分版本不同');
  if (en) {
    return leftAt === rightAt
      ? `Checked ${leftAt} · ${version}`
      : `Checked ${leftAt} / ${rightAt} · ${version}`;
  }
  return leftAt === rightAt
    ? `${leftAt} 实测 · ${version}`
    : `实测时间 ${leftAt} / ${rightAt} · ${version}`;
}

function drawBattleVerdictBanner(
  layout: PosterLayout,
  headline: string,
  subline: string,
  winner: 'left' | 'right' | 'tie',
  x: number,
  y: number,
  width: number,
  height: number,
  inline: boolean,
) {
  const { ctx, palette } = layout;
  drawCard(ctx, palette, x, y, width, height, 8);
  ctx.fillStyle = winner === 'tie' ? palette.info : palette.ok;
  roundRectPath(ctx, x + 1, y + 1, 5, height - 2, 3);
  ctx.fill();

  if (inline) {
    const baseline = y + Math.round(height * 0.65);
    ctx.fillStyle = palette.ink;
    ctx.font = `650 19px ${SANS}`;
    const headW = ctx.measureText(headline).width;
    fitLine(ctx, headline, x + 20, baseline, width * 0.45);

    ctx.fillStyle = palette.muted;
    ctx.font = `450 16px ${SANS}`;
    const subX = x + 20 + Math.min(headW, width * 0.45) + 12;
    fitLine(ctx, `· ${subline}`, subX, baseline, x + width - subX - 18);
    return;
  }

  ctx.fillStyle = palette.ink;
  ctx.font = `650 24px ${SANS}`;
  fitLine(ctx, headline, x + 22, y + 34, width - 40);

  ctx.fillStyle = palette.muted;
  ctx.font = `450 18px ${SANS}`;
  fitLine(ctx, subline, x + 22, y + 62, width - 40);
}

function drawBattleSummaryCard(
  layout: PosterLayout,
  result: ProbeResult,
  x: number,
  y: number,
  width: number,
  height: number,
  compact: boolean,
) {
  const { ctx, palette, locale } = layout;
  const en = locale === 'en';
  drawCard(ctx, palette, x, y, width, height, 10);

  const padX = compact ? 18 : 20;
  const headerY = y + (compact ? 28 : 34);
  const gradeCol = gradeColor(result.verdict.grade, palette);

  // Domain + Grade/Score
  const scoreLabel = `${result.verdict.grade} · ${result.verdict.score}/100`;
  ctx.font = `600 ${compact ? 15 : 17.5}px ${MONO}`;
  const scoreW = ctx.measureText(scoreLabel).width;
  ctx.fillStyle = gradeCol;
  ctx.textAlign = 'right';
  ctx.fillText(scoreLabel, x + width - padX, headerY);
  ctx.textAlign = 'left';

  ctx.fillStyle = palette.ink;
  ctx.font = `600 ${compact ? 15.5 : 18}px ${MONO}`;
  fitLine(ctx, result.displayDomain, x + padX, headerY, width - padX * 2 - scoreW - 12);

  rule(layout, x + padX, headerY + (compact ? 12 : 15), x + width - padX, true);

  const issues = result.verdict.scoreBreakdown.filter((item) => item.status !== 'pass');
  const chromeCa = result.verdict.scoreBreakdown.find((item) => item.id === 'chrome_ca');
  const startY = headerY + (compact ? 38 : 46);
  const lineGap = compact ? 28 : 48;
  const maxLines = compact ? 3 : 4;

  if (issues.length === 0) {
    drawDot(ctx, x + padX + 4.5, startY - 5, 4.5, palette.ok);
    ctx.fillStyle = palette.ok;
    ctx.font = `550 ${compact ? 14.5 : 17}px ${SANS}`;
    fitLine(
      ctx,
      en ? 'All scored checks passed' : '所有评分项均满分通过',
      x + padX + 17,
      startY,
      width - padX * 2 - 17,
    );

    if (chromeCa) {
      drawDot(ctx, x + padX + 4.5, startY + lineGap - 5, 4.5, statusColor(chromeCa.status, palette));
      ctx.fillStyle = palette.secondary;
      ctx.font = `500 ${compact ? 13.5 : 16}px ${SANS}`;
      fitLine(
        ctx,
        `Chrome CA · ${chromeCa.observed}`,
        x + padX + 17,
        startY + lineGap,
        width - padX * 2 - 17,
      );
    }
    return;
  }

  const displayItems = issues.slice(0, maxLines);
  if (
    chromeCa &&
    !displayItems.some((item) => item.id === 'chrome_ca') &&
    displayItems.length < maxLines
  ) {
    displayItems.push(chromeCa);
  }
  displayItems.forEach((item, idx) => {
    const lineY = startY + idx * lineGap;
    const tone = statusColor(item.status, palette);
    drawDot(ctx, x + padX + 4.5, lineY - 5, 4.5, tone);

    const valText = formatScoreValue(item, locale);
    ctx.font = `600 ${compact ? 13.5 : 15.5}px ${MONO}`;
    const valW = ctx.measureText(valText).width;
    ctx.fillStyle = tone;
    ctx.textAlign = 'right';
    ctx.fillText(valText, x + width - padX, lineY);
    ctx.textAlign = 'left';

    ctx.fillStyle = palette.secondary;
    ctx.font = `500 ${compact ? 13.5 : 16}px ${SANS}`;
    fitLine(
      ctx,
      `${item.label} · ${item.observed}`,
      x + padX + 16,
      lineY,
      width - padX * 2 - valW - 26,
    );
  });
}

function renderBattleSummary(
  rawLeft: ProbeResult,
  rawRight: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  locale: Locale,
): HTMLCanvasElement {
  const left = withLocalizedVerdict(rawLeft, locale);
  const rightResult = withLocalizedVerdict(rawRight, locale);
  const tall = orientation === 'portrait';
  const comparison = compareBattle(left, rightResult, locale);
  const summaryRows = battleSummaryRows(locale);

  if (tall) {
    // Battle Summary Portrait (1080 × 1350)
    const layout = startPoster(1080, 1350, theme, 64, 86, 33, 21, locale);
    const { canvas, ctx, palette, margin, right } = layout;
    const contentW = right - margin;

    drawSignal(layout, margin, 118, contentW, 144, 10);
    drawBattleVerdictBanner(
      layout,
      comparison.headline,
      comparison.subline,
      comparison.winner,
      margin,
      284,
      contentW,
      78,
      false,
    );

    // Side-by-side Domain + Grade cards
    const cardGap = 20;
    const cardW = (contentW - cardGap) / 2;
    const cardY = 384;
    const cardH = 186;
    [left, rightResult].forEach((res, idx) => {
      const cx = margin + idx * (cardW + cardGap);
      drawCard(ctx, palette, cx, cardY, cardW, cardH, 10);
      const tone = gradeColor(res.verdict.grade, palette);

      ctx.fillStyle = palette.ink;
      drawDomain(ctx, res.displayDomain, cx + 22, cardY + 50, cardW - 44, 34, 20);

      ctx.fillStyle = tone;
      ctx.font = `700 48px ${SANS}`;
      ctx.fillText(res.verdict.grade, cx + 22, cardY + 114);
      const gradeW = ctx.measureText(res.verdict.grade).width;

      ctx.fillStyle = palette.secondary;
      ctx.font = `600 22px ${MONO}`;
      ctx.fillText(`${res.verdict.score} / 100`, cx + 22 + gradeW + 14, cardY + 110);

      const isPqc = res.keyExchange.isPostQuantum;
      drawDot(ctx, cx + 27, cardY + 150, 5, isPqc ? palette.ok : palette.muted);
      ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
      ctx.font = `500 20px ${SANS}`;
      fitLine(ctx, keyExchangeStatus(res, locale), cx + 40, cardY + 157, cardW - 60);
    });

    // 4-Row Core Comparison Table
    const labelW = 176;
    const colW = (contentW - labelW) / 2;
    const startY = 648;
    const rowGap = 136;

    summaryRows.forEach(({ label, value }, row) => {
      const y = startY + row * rowGap;
      rule(layout, margin, y - 42, right);
      ctx.fillStyle = palette.muted;
      ctx.font = `500 22px ${SANS}`;
      ctx.fillText(label, margin, y);
      ctx.fillStyle = palette.ink;
      ctx.font = `550 24px ${MONO}`;
      fitLine(ctx, value(left), margin + labelW, y, colW - 20);
      fitLine(ctx, value(rightResult), margin + labelW + colW, y, colW - 12);
    });

    drawFooter(layout, battleFooterNote(left, rightResult, locale), 82, 22);
    return canvas;
  }

  // Battle Summary Landscape (1200 × 675)
  const layout = startPoster(1200, 675, theme, 52, 58, 28, 18, locale);
  const { canvas, ctx, palette, margin, right } = layout;
  const contentW = right - margin;
  rule(layout, margin, 76, right);

  drawBattleVerdictBanner(
    layout,
    comparison.headline,
    comparison.subline,
    comparison.winner,
    margin,
    92,
    contentW,
    46,
    true,
  );

  const labelW = 164;
  const colW = (contentW - labelW) / 2;
  [left, rightResult].forEach((res, idx) => {
    const cx = margin + labelW + idx * colW;
    ctx.fillStyle = palette.ink;
    drawDomain(ctx, res.displayDomain, cx, 192, colW - 20, 34, 20);

    const tone = gradeColor(res.verdict.grade, palette);
    ctx.fillStyle = tone;
    ctx.font = `700 28px ${SANS}`;
    ctx.fillText(res.verdict.grade, cx, 234);
    const gradeW = ctx.measureText(res.verdict.grade).width;

    ctx.fillStyle = palette.secondary;
    ctx.font = `600 18px ${MONO}`;
    const scoreStr = `${res.verdict.score}/100`;
    ctx.fillText(scoreStr, cx + gradeW + 10, 232);
    const scoreW = ctx.measureText(scoreStr).width;

    const statusX = cx + gradeW + 10 + scoreW + 16;
    const isPqc = res.keyExchange.isPostQuantum;
    drawDot(ctx, statusX + 4, 226, 4.5, isPqc ? palette.ok : palette.muted);
    ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
    ctx.font = `500 17px ${SANS}`;
    fitLine(ctx, keyExchangeStatus(res, locale), statusX + 15, 232, cx + colW - statusX - 28);
  });

  summaryRows.forEach(({ label, value }, row) => {
    const y = 304 + row * 72;
    rule(layout, margin, y - 28, right);
    ctx.fillStyle = palette.muted;
    ctx.font = `500 18px ${SANS}`;
    ctx.fillText(label, margin, y);
    ctx.fillStyle = palette.ink;
    ctx.font = `550 20px ${MONO}`;
    fitLine(ctx, value(left), margin + labelW, y, colW - 20);
    fitLine(ctx, value(rightResult), margin + labelW + colW, y, colW - 12);
  });

  drawFooter(layout, battleFooterNote(left, rightResult, locale), 44, 18);
  return canvas;
}

function renderBattleDetailed(
  rawLeft: ProbeResult,
  rawRight: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  locale: Locale,
): HTMLCanvasElement {
  const left = withLocalizedVerdict(rawLeft, locale);
  const rightResult = withLocalizedVerdict(rawRight, locale);
  const en = locale === 'en';
  const tall = orientation === 'portrait';
  const comparison = compareBattle(left, rightResult, locale);
  const detailedRows = battleDetailedRows(locale);

  if (tall) {
    // Battle Detailed Portrait (1080 × 1500)
    const layout = startPoster(1080, 1500, theme, 58, 64, 30, 19, locale);
    const { canvas, ctx, palette, margin, right } = layout;
    const contentW = right - margin;
    rule(layout, margin, 84, right);

    drawBattleVerdictBanner(
      layout,
      comparison.headline,
      comparison.subline,
      comparison.winner,
      margin,
      102,
      contentW,
      78,
      false,
    );

    const labelW = 166;
    const colW = (contentW - labelW) / 2;
    [left, rightResult].forEach((res, idx) => {
      const cx = margin + labelW + idx * colW;
      ctx.fillStyle = palette.ink;
      drawDomain(ctx, res.displayDomain, cx, 236, colW - 18, 34, 19);

      const tone = gradeColor(res.verdict.grade, palette);
      ctx.fillStyle = tone;
      ctx.font = `700 40px ${SANS}`;
      ctx.fillText(res.verdict.grade, cx, 286);
      const gradeW = ctx.measureText(res.verdict.grade).width;

      ctx.fillStyle = palette.secondary;
      ctx.font = `600 20px ${MONO}`;
      ctx.fillText(`${res.verdict.score} / 100`, cx + gradeW + 12, 283);

      const isPqc = res.keyExchange.isPostQuantum;
      drawDot(ctx, cx + 5, 314, 4.5, isPqc ? palette.ok : palette.muted);
      ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
      ctx.font = `500 17.5px ${SANS}`;
      fitLine(ctx, keyExchangeStatus(res, locale), cx + 17, 320, colW - 28);
    });

    // 10-Row Comparison Table Card
    const tableY = 342;
    const rowH = 68;
    const tableH = detailedRows.length * rowH;
    drawCard(ctx, palette, margin, tableY, contentW, tableH, 10);

    const padX = 20;
    const innerLabelW = 152;
    const innerColW = (contentW - padX * 2 - innerLabelW) / 2;

    detailedRows.forEach(({ label, value }, row) => {
      const rowTop = tableY + row * rowH;
      if (row > 0) rule(layout, margin + padX, rowTop, right - padX, true);
      const baseline = rowTop + Math.round(rowH * 0.62);

      ctx.fillStyle = palette.muted;
      ctx.font = `500 17.5px ${SANS}`;
      ctx.fillText(label, margin + padX, baseline);

      ctx.fillStyle = palette.ink;
      ctx.font = `550 18.5px ${MONO}`;
      fitLine(ctx, value(left), margin + padX + innerLabelW, baseline, innerColW - 18);
      fitLine(
        ctx,
        value(rightResult),
        margin + padX + innerLabelW + innerColW,
        baseline,
        innerColW - 6,
      );
    });

    // Bottom Deduction & Chrome CA Summary Cards
    const summaryTitleY = tableY + tableH + 46;
    ctx.fillStyle = palette.ink;
    ctx.font = `650 22px ${SANS}`;
    ctx.fillText(en ? 'Deductions & Grade Summary' : '扣分与评级摘要', margin, summaryTitleY);

    const cardY = summaryTitleY + 18;
    const cardGap = 20;
    const cardW = (contentW - cardGap) / 2;
    const cardH = 294;
    drawBattleSummaryCard(layout, left, margin, cardY, cardW, cardH, false);
    drawBattleSummaryCard(layout, rightResult, margin + cardW + cardGap, cardY, cardW, cardH, false);

    drawFooter(layout, battleFooterNote(left, rightResult, locale), 40, 19);
    return canvas;
  }

  // Battle Detailed Landscape (1440 × 840)
  const layout = startPoster(1440, 840, theme, 48, 50, 26, 17, locale);
  const { canvas, ctx, palette, margin, right } = layout;
  const contentW = right - margin;
  rule(layout, margin, 68, right);

  drawBattleVerdictBanner(
    layout,
    comparison.headline,
    comparison.subline,
    comparison.winner,
    margin,
    82,
    contentW,
    42,
    true,
  );

  // Domain + Grade Column Headers
  const labelW = 180;
  const colW = (contentW - labelW) / 2;
  [left, rightResult].forEach((res, idx) => {
    const cx = margin + labelW + idx * colW;
    ctx.fillStyle = palette.ink;
    drawDomain(ctx, res.displayDomain, cx, 162, colW - 22, 28, 18);

    const tone = gradeColor(res.verdict.grade, palette);
    ctx.fillStyle = tone;
    ctx.font = `700 24px ${SANS}`;
    ctx.fillText(res.verdict.grade, cx, 192);
    const gradeW = ctx.measureText(res.verdict.grade).width;

    ctx.fillStyle = palette.secondary;
    ctx.font = `600 16px ${MONO}`;
    const scoreStr = `${res.verdict.score} / 100`;
    ctx.fillText(scoreStr, cx + gradeW + 10, 190);
    const scoreW = ctx.measureText(scoreStr).width;

    const statusX = cx + gradeW + 10 + scoreW + 16;
    const isPqc = res.keyExchange.isPostQuantum;
    drawDot(ctx, statusX + 4, 185, 4, isPqc ? palette.ok : palette.muted);
    ctx.fillStyle = isPqc ? palette.ok : palette.secondary;
    ctx.font = `500 15.5px ${SANS}`;
    fitLine(ctx, keyExchangeStatus(res, locale), statusX + 14, 190, cx + colW - statusX - 24);
  });

  // Spacious 10-Row Table Card
  const tableY = 202;
  const rowH = 40;
  const tableH = detailedRows.length * rowH;
  drawCard(ctx, palette, margin, tableY, contentW, tableH, 10);

  const padX = 20;
  const innerLabelW = 160;
  const innerColW = (contentW - padX * 2 - innerLabelW) / 2;

  detailedRows.forEach(({ label, value }, row) => {
    const rowTop = tableY + row * rowH;
    if (row > 0) rule(layout, margin + padX, rowTop, right - padX, true);
    const baseline = rowTop + Math.round(rowH * 0.66);

    ctx.fillStyle = palette.muted;
    ctx.font = `500 14.5px ${SANS}`;
    ctx.fillText(label, margin + padX, baseline);

    ctx.fillStyle = palette.ink;
    ctx.font = `550 15.5px ${MONO}`;
    fitLine(ctx, value(left), margin + padX + innerLabelW, baseline, innerColW - 22);
    fitLine(
      ctx,
      value(rightResult),
      margin + padX + innerLabelW + innerColW,
      baseline,
      innerColW - 6,
    );
  });

  // Bottom Deduction & Chrome CA Summary Cards
  const cardY = tableY + tableH + 16;
  const cardGap = 20;
  const cardW = (contentW - cardGap) / 2;
  const cardH = 148;
  drawBattleSummaryCard(layout, left, margin, cardY, cardW, cardH, true);
  drawBattleSummaryCard(layout, rightResult, margin + cardW + cardGap, cardY, cardW, cardH, true);

  drawFooter(layout, battleFooterNote(left, rightResult, locale), 24, 16);
  return canvas;
}

export function renderSinglePosterCanvas(
  result: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  content: PosterContent,
  locale: Locale = 'zh',
): HTMLCanvasElement {
  return content === 'detailed'
    ? renderSingleDetailed(result, orientation, theme, locale)
    : renderSingleSummary(result, orientation, theme, locale);
}

export function renderBattlePosterCanvas(
  left: ProbeResult,
  rightResult: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  content: PosterContent,
  locale: Locale = 'zh',
): HTMLCanvasElement {
  return content === 'detailed'
    ? renderBattleDetailed(left, rightResult, orientation, theme, locale)
    : renderBattleSummary(left, rightResult, orientation, theme, locale);
}

export function posterBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to encode poster'));
    }, 'image/png');
  });
}
