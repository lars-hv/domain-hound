import { anySignal, mapLimit } from './cache.mjs';
import { playSearchLink, validPlayName } from './public-name-checks.mjs';

export const hostedBase = 'https://domainhound-mcp.domainhound.workers.dev';
const origin = 'https://play.google.com';

// Keep Google's request budget in the Worker, including when a local registry check needs app names.
export async function checkGooglePlayNames(names, { env = process.env, fetcher = fetch, signal } = {}) {
  if (env.DOMAIN_HOUND_EMBED_CHECKS === 'off' || env.DOMAIN_HOUND_LOCAL === '1') return new Map();
  let endpoint;
  try {
    const base = new URL(env.DOMAIN_HOUND_API_URL || hostedBase);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
    if (base.username || base.password || (base.protocol !== 'https:' && !(loopback && base.protocol === 'http:'))) return new Map();
    endpoint = new URL('/mcp', base);
  } catch { return new Map(); }

  return new Map(await mapLimit([...new Set(names)].filter(validPlayName), 5, async name => {
    const missing = { state: 'unknown', link: playSearchLink(name), why: "Couldn't check Google Play" };
    try {
      const response = await fetcher(endpoint, {
        method: 'POST', redirect: 'error', signal: anySignal([signal, AbortSignal.timeout(3000)].filter(Boolean)),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
          ...(env.DOMAIN_HOUND_TEST === '1' && { 'X-Domain-Hound-Test': '1' }),
          ...(env.DOMAIN_HOUND_INTERNAL === '1' && { 'X-Domain-Hound-Internal': '1' }) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name: 'domainhound_check_app_name', arguments: { name },
        } }),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return [name, missing];
      }
      const play = (await response.json()).result?.structuredContent?.googlePlay;
      if (play?.status === 'not-found') return [name, { state: 'not-found', link: missing.link, checkedAt: play.checkedAt }];
      const match = play?.match;
      if (play?.status === 'taken' && typeof match?.title === 'string' && match.title && typeof match.developer === 'string' && match.developer &&
          /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(match.packageId)) {
        const link = origin + '/store/apps/details?id=' + match.packageId;
        return [name, { state: 'taken', match: { title: match.title, developer: match.developer, packageId: match.packageId, link },
          link, checkedAt: play.checkedAt }];
      }
    } catch { /* Preserve the manual search when the hosted check fails. */ }
    return [name, missing];
  }));
}
