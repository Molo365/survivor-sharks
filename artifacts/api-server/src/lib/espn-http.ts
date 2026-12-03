/**
 * ESPN's CDN returns HTTP 403 for `site.api.espn.com` from many datacenter egress IPs
 * (e.g. Railway). The sibling host `site.web.api.espn.com` serves the same routes.
 *
 * Do not send spoofed browser User-Agents — ESPN's edge often 403s those from servers
 * while default fetch/curl clients succeed on site.web.api.
 */
export const ESPN_SITE_API_ORIGIN = "https://site.web.api.espn.com";

const LEGACY_SITE_API_ORIGIN = "https://site.api.espn.com";

export function toEspnSiteApiUrl(url: string): string {
  if (url.startsWith(LEGACY_SITE_API_ORIGIN)) {
    return `${ESPN_SITE_API_ORIGIN}${url.slice(LEGACY_SITE_API_ORIGIN.length)}`;
  }
  return url;
}

export async function espnHttpFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(toEspnSiteApiUrl(url), init);
}