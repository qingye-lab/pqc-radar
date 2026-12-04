const DEFAULT_PERSONAL_SITE_URL = 'https://yanqing.li';
const DEFAULT_ITOOLS_URL = 'https://tools.yanqing.li';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const PERSONAL_SITE_URL = trimTrailingSlash(
  import.meta.env.VITE_PERSONAL_SITE_URL || DEFAULT_PERSONAL_SITE_URL
);

export const ITOOLS_BASE_URL = trimTrailingSlash(
  import.meta.env.VITE_ITOOLS_URL || DEFAULT_ITOOLS_URL
);
