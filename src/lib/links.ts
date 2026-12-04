const DEFAULT_PERSONAL_SITE_URL = 'https://yanqing.li';
const DEFAULT_ITOOLS_URL = 'https://tools.yanqing.li';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function extractHostname(url: string, fallback: string): string {
  try {
    return new URL(url).hostname || fallback;
  } catch {
    return fallback;
  }
}

export const PERSONAL_SITE_URL = trimTrailingSlash(
  import.meta.env.VITE_PERSONAL_SITE_URL || DEFAULT_PERSONAL_SITE_URL
);

export const PERSONAL_SITE_DOMAIN = extractHostname(PERSONAL_SITE_URL, 'yanqing.li');

export const ITOOLS_BASE_URL = trimTrailingSlash(
  import.meta.env.VITE_ITOOLS_URL || DEFAULT_ITOOLS_URL
);

export const ITOOLS_DOMAIN = extractHostname(ITOOLS_BASE_URL, 'tools.yanqing.li');
