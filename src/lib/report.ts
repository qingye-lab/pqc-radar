import type { Locale } from '../shared/locale';
import type { ProbeResult } from '../shared/types';

const checkedAtFormats: Record<Locale, Intl.DateTimeFormat> = {
  zh: new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }),
  en: new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }),
};

export function formatCheckedAt(iso: string, locale: Locale = 'zh'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) return locale === 'en' ? 'Unknown' : '未知';
  const formatted = checkedAtFormats[locale].format(date);
  return locale === 'en' ? formatted.replace(', ', ' ') : formatted;
}

export function keyExchangeStatus(result: ProbeResult, locale: Locale = 'zh'): string {
  const { keyExchange } = result;
  if (locale === 'en') {
    if (keyExchange.isPostQuantum) return 'Post-quantum key exchange active';
    if (!keyExchange.name || /^unknown/i.test(keyExchange.name)) return 'Unknown key exchange group';
    return 'Classical key exchange only';
  }
  if (keyExchange.isPostQuantum) return '已协商后量子密钥交换';
  if (!keyExchange.name || /^unknown/i.test(keyExchange.name)) return '密钥交换组未知';
  return '本次使用经典密钥交换';
}

export function shareResultUrl(domains: [string] | [string, string], tab?: string): string {
  const url = new URL(window.location.pathname, window.location.origin);
  if (domains.length === 2) {
    url.searchParams.set('pk', domains.join(','));
  } else {
    url.searchParams.set('domain', domains[0]);
    if (tab) url.searchParams.set('tab', tab);
  }
  return url.toString();
}

export function shareResultCaption(result: ProbeResult, locale: Locale = 'zh'): string {
  if (locale === 'en') {
    const certificate = result.authorized ? '' : '. Certificate validation failed';
    return `${result.displayDomain} · ${keyExchangeStatus(result, 'en')} (${result.protocol} / ${result.keyExchange.name})${certificate}`;
  }
  const certificate = result.authorized ? '' : '。证书校验未通过';
  return `${result.displayDomain} · ${keyExchangeStatus(result, 'zh')}（${result.protocol} / ${result.keyExchange.name}）${certificate}`;
}

export function certificateValidity(result: ProbeResult, locale: Locale = 'zh'): string {
  const days = result.chain[0]?.daysRemaining;
  if (locale === 'en') {
    if (days === undefined || !Number.isFinite(days)) return 'Unknown';
    if (days < 0) return `Expired ${Math.abs(days)}d ago`;
    return days === 0 ? '< 1d left' : `${days}d left`;
  }
  if (days === undefined || !Number.isFinite(days)) return '未知';
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  return days === 0 ? '不足 1 天' : `剩余 ${days} 天`;
}

export function certificateStatus(result: ProbeResult, locale: Locale = 'zh'): string {
  if (locale === 'en') return result.authorized ? 'Valid' : 'Invalid';
  return result.authorized ? '通过' : '未通过';
}

export function keyExchangeType(result: ProbeResult, locale: Locale = 'zh'): string {
  if (locale === 'en') {
    if (result.keyExchange.isHybrid) return 'Hybrid (Classical + PQ)';
    if (result.keyExchange.isPostQuantum) return 'Post-Quantum';
    return /^unknown/i.test(result.keyExchange.name) ? 'Unknown' : 'Classical';
  }
  if (result.keyExchange.isHybrid) return '经典 + 后量子混合';
  if (result.keyExchange.isPostQuantum) return '后量子';
  return /^unknown/i.test(result.keyExchange.name) ? '未知' : '经典';
}
