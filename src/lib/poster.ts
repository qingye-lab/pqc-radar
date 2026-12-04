import type { ProbeResult } from '../shared/types';
import { certificateStatus, certificateValidity, formatCheckedAt, keyExchangeStatus } from './report';

export type PosterOrientation = 'portrait' | 'landscape';
export type PosterTheme = 'light' | 'dark';
export type PosterContent = 'summary' | 'detailed';

const THEMES = {
  light: {
    paper: '#f5f5ee',
    ink: '#182219',
    secondary: '#465348',
    rule: '#b9c5b5',
    orbit: '#91aa90',
    field: '#19271e',
    dot: '#cef778',
  },
  dark: {
    paper: '#19271e',
    ink: '#f5f5ee',
    secondary: '#cad8c4',
    rule: '#6c826d',
    orbit: '#8fa890',
    field: '#22382a',
    dot: '#cef778',
  },
};

const SANS = '"Inter", "Noto Sans SC", "PingFang SC", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, Menlo, monospace';

function fitLine(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number) {
  if (ctx.measureText(text).width <= width) {
    ctx.fillText(text, x, y);
    return;
  }

  let end = text.length;
  while (end > 0 && ctx.measureText(text.slice(0, end) + '…').width > width) end--;
  ctx.fillText(text.slice(0, end) + '…', x, y);
}

function drawDomain(
  ctx: CanvasRenderingContext2D,
  domain: string,
  x: number,
  y: number,
  width: number,
  maxSize: number,
) {
  let size = maxSize;
  ctx.font = `650 ${size}px ${SANS}`;
  while (size > 24 && ctx.measureText(domain).width > width) {
    size -= 2;
    ctx.font = `650 ${size}px ${SANS}`;
  }
  fitLine(ctx, domain, x, y, width);
}

function startPoster(orientation: PosterOrientation, theme: PosterTheme) {
  const canvas = document.createElement('canvas');
  const tall = orientation === 'portrait';
  canvas.width = tall ? 1080 : 1200;
  canvas.height = tall ? 1350 : 675;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  const palette = THEMES[theme];
  const margin = tall ? 68 : 58;
  const right = canvas.width - margin;

  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = palette.ink;
  ctx.font = `650 35px ${SANS}`;
  ctx.fillText('量子锁', margin, 95);
  ctx.fillStyle = palette.secondary;
  ctx.font = `500 22px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('HTTPS / PQC', right, 95);
  ctx.textAlign = 'left';

  return { canvas, ctx, palette, tall, margin, right };
}

type PosterLayout = ReturnType<typeof startPoster>;

function rule({ ctx, palette }: PosterLayout, x: number, y: number, right: number) {
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y + 0.5);
  ctx.lineTo(right, y + 0.5);
  ctx.stroke();
}

function drawSignal({ ctx, palette }: PosterLayout, x: number, y: number, width: number, height: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.fillStyle = palette.field;
  ctx.fillRect(x, y, width, height);
  ctx.translate(x + width * 0.55, y + height * 0.49);
  ctx.rotate(-Math.PI / 8);

  for (let index = 0; index < 5; index += 1) {
    const radius = width * (0.34 - index * 0.023);
    ctx.beginPath();
    ctx.ellipse((index - 2) * width * 0.058, 0, radius, radius * 0.46, 0, 0, Math.PI * 2);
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

function drawMetric(layout: PosterLayout, label: string, value: string, x: number, y: number, width: number) {
  const { ctx, palette, tall } = layout;
  ctx.fillStyle = palette.secondary;
  ctx.font = `500 ${tall ? 25 : 19}px ${SANS}`;
  ctx.fillText(label, x, y);
  ctx.fillStyle = palette.ink;
  ctx.font = `550 ${tall ? 32 : 24}px ${MONO}`;
  fitLine(ctx, value, x, y + (tall ? 38 : 29), width);
}

function drawFooter(layout: PosterLayout, note: string) {
  const { canvas, ctx, palette, tall, margin, right } = layout;
  const y = canvas.height - (tall ? 94 : 59);
  rule(layout, margin, y - 30, right);
  ctx.fillStyle = palette.secondary;
  ctx.font = `500 ${tall ? 24 : 19}px ${SANS}`;
  fitLine(ctx, note, margin, y + 9, right - margin);
}

const POSTER_FACTS: ReadonlyArray<{ label: string; value: (result: ProbeResult) => string }> = [
  { label: '密钥交换组', value: (result) => result.keyExchange.name },
  { label: '协议', value: (result) => result.protocol },
  { label: '检测评分', value: ({ verdict }) => `${verdict.grade} · ${verdict.score} / 100` },
  { label: '证书校验', value: certificateStatus },
  { label: 'Chrome CA 迁移', value: ({ verdict }) => verdict.scoreBreakdown.find(({ id }) => id === 'chrome_ca')?.observed ?? '未知' },
  { label: '证书有效期', value: certificateValidity },
  { label: '证书公钥', value: ({ chain }) => chain[0]?.publicKeyDetail ?? '未知' },
  { label: '密码套件', value: ({ cipher }) => cipher.standardName },
  { label: 'ALPN', value: ({ alpn }) => alpn ?? '未协商' },
  { label: '握手耗时', value: ({ latencyMs }) => `${latencyMs} ms` },
];

export function renderSinglePosterCanvas(
  result: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  content: PosterContent,
) {
  const layout = startPoster(orientation, theme);
  const { canvas, ctx, palette, tall, margin, right } = layout;
  const detailed = content === 'detailed';
  const headerWidth = tall ? right - margin : 748;
  const reportY = tall ? 444 : detailed ? 183 : 211;

  if (tall) drawSignal(layout, margin, 132, right - margin, 217);
  else drawSignal(layout, 850, 124, right - 850, detailed ? 131 : 175);

  ctx.fillStyle = palette.ink;
  drawDomain(ctx, result.displayDomain, margin, reportY, headerWidth, tall ? 86 : 66);

  ctx.fillStyle = palette.secondary;
  ctx.font = `550 ${tall ? 36 : 29}px ${SANS}`;
  fitLine(ctx, keyExchangeStatus(result), margin, reportY + (tall ? 60 : 46), headerWidth);

  if (!result.authorized) {
    ctx.font = `500 ${tall ? 25 : 20}px ${SANS}`;
    ctx.fillText('证书校验未通过', margin, reportY + (tall ? 105 : 80));
  }

  const facts = detailed ? POSTER_FACTS : [POSTER_FACTS[0], POSTER_FACTS[1], POSTER_FACTS[2], POSTER_FACTS[3]];
  const columns = detailed && !tall ? 3 : 2;
  const colWidth = (right - margin) / columns;
  const firstRow = tall ? 641 : detailed ? 311 : 379;
  const rowGap = tall ? (detailed ? 121 : 165) : (detailed ? 79 : 110);
  facts.forEach(({ label, value }, index) => {
    const y = firstRow + Math.floor(index / columns) * rowGap;
    const column = index % columns;
    if (column === 0) rule(layout, margin, y - (tall ? 42 : 31), right);
    drawMetric(layout, label, value(result), margin + column * colWidth, y, colWidth - 24);
  });

  drawFooter(layout, `${formatCheckedAt(result.checkedAt)} 实测 · 评分 ${result.verdict.scoringVersion}`);
  return canvas;
}

export function renderBattlePosterCanvas(
  left: ProbeResult,
  rightResult: ProbeResult,
  orientation: PosterOrientation,
  theme: PosterTheme,
  content: PosterContent,
) {
  const layout = startPoster(orientation, theme);
  const { canvas, ctx, palette, tall, margin, right } = layout;
  const detailed = content === 'detailed';
  const labelWidth = tall ? 177 : 161;
  const colWidth = (right - margin - labelWidth) / 2;
  const domainY = tall ? 367 : 174;
  const startY = tall ? 528 : 280;
  const rowGap = tall ? (detailed ? 73 : 136) : (detailed ? 31 : 72);

  if (tall) drawSignal(layout, margin, 130, right - margin, 161);

  for (const [index, result] of [left, rightResult].entries()) {
    const x = margin + labelWidth + colWidth * index;
    ctx.fillStyle = palette.ink;
    drawDomain(ctx, result.displayDomain, x, domainY, colWidth - 17, tall ? 44 : 42);
    ctx.fillStyle = palette.secondary;
    ctx.font = `500 ${tall ? 25 : 21}px ${SANS}`;
    fitLine(ctx, keyExchangeStatus(result), x, domainY + (tall ? 48 : 40), colWidth - 17);
  }

  const facts = detailed ? POSTER_FACTS : POSTER_FACTS.slice(0, 4);
  facts.forEach(({ label, value }, row) => {
    const y = startY + rowGap * row;
    rule(layout, margin, y - (tall ? 34 : 24), right);
    ctx.fillStyle = palette.secondary;
    ctx.font = `500 ${tall ? 24 : 18}px ${SANS}`;
    ctx.fillText(label, margin, y);
    ctx.fillStyle = palette.ink;
    ctx.font = `500 ${tall ? 25 : 20}px ${MONO}`;
    fitLine(ctx, value(left), margin + labelWidth, y, colWidth - 17);
    fitLine(ctx, value(rightResult), margin + labelWidth + colWidth, y, colWidth - 17);
  });

  const leftAt = formatCheckedAt(left.checkedAt);
  const rightAt = formatCheckedAt(rightResult.checkedAt);
  const version = left.verdict.scoringVersion === rightResult.verdict.scoringVersion
    ? `评分 ${left.verdict.scoringVersion}`
    : '两站评分版本不同';
  drawFooter(layout, leftAt === rightAt
    ? `${leftAt} 实测 · ${version}`
    : `实测时间 ${leftAt} / ${rightAt} · ${version}`);
  return canvas;
}

export function posterBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to encode poster'));
    }, 'image/png');
  });
}
