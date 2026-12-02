import { shops } from './clis/domain-check/prices.mjs';

// Referral Buy links. A paid link appears only when the person opted in with DOMAIN_HOUND_REFERRALS=1, the hosted
// service answered with its own fixed redirect for the exact quoted shop and domain, and the locked disclosure
// travels with it. Anything else falls back to the plain shop search link. Paid links never change the order.
export const referralDisclosure = 'We may earn a referral. It never changes the order.';
export const referralOrigins = Object.freeze(['https://domainhound-mcp.domainhound.workers.dev', 'https://mcp.domainhound.dev']);
const scope = 'npm';
const hostedLinkedShops = new Set(['spaceship', 'dynadot', 'porkbun', 'namecheap', 'cloudflare']);
const shopIds = new Map(Object.entries(shops).map(([id, { name }]) => [name, id]));
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const domainPattern = new RegExp('^' + label + '(?:\\.' + label + ')+$');
const exactDomain = domain => typeof domain === 'string' && domain.length <= 253 && domainPattern.test(domain);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const referralsEnabled = env => env?.DOMAIN_HOUND_REFERRALS === '1';

// Any link on a referral origin or under a /go/ path counts as a referral link, verified or not.
export function referralLike(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return referralOrigins.includes(url.origin) || /^\/go(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

const marked = offer => isObject(offer) && (Object.hasOwn(offer, 'paidLink') || Object.hasOwn(offer, 'referralDisclosure')
  || referralLike(offer.buyUrl) || referralLike(offer.source));

// The verified referral URL for this offer at this exact domain, or null.
export function paidBuyUrl(offer, domain) {
  if (!isObject(offer) || offer.dataOnly || offer.paidLink !== true || offer.referralDisclosure !== referralDisclosure || !exactDomain(domain)) return null;
  if (offer.domain !== undefined && offer.domain !== domain) return null;
  const id = shopIds.get(offer.shop);
  if (!hostedLinkedShops.has(id)) return null;
  const path = '/go/' + id + '?d=' + encodeURIComponent(domain) + '&s=' + scope;
  return referralOrigins.some(origin => offer.buyUrl === origin + path) ? offer.buyUrl : null;
}

function hostedShopUrl(id, domain) {
  return hostedLinkedShops.has(id) && exactDomain(domain) ? shops[id].url + encodeURIComponent(domain) : null;
}

const plainShopUrl = (offer, domain) => offer?.dataOnly ? null : hostedShopUrl(shopIds.get(offer?.shop), domain);

// The offer without any referral fields. A referral link becomes the plain shop search link for the same domain.
export function plainOffer(offer, domain) {
  if (!marked(offer)) return offer;
  const { paidLink, referralDisclosure: disclosure, ...rest } = offer;
  if (typeof rest.buyUrl === 'string') rest.buyUrl = plainShopUrl(offer, domain);
  if (referralLike(rest.source)) rest.source = plainShopUrl(offer, domain);
  return rest;
}

// One offer as the hosted service sent it: kept as a paid link only when verified, otherwise plain.
// An offer with no referral fields is returned unchanged.
export function checkedOffer(offer, domain, enabled) {
  if (!marked(offer)) return offer;
  const paid = enabled && paidBuyUrl(offer, domain);
  const plain = plainOffer(offer, domain);
  return paid ? { ...plain, buyUrl: paid, paidLink: true, referralDisclosure } : plain;
}

// Every offer in a hosted answer, at any depth. An offer's domain is its own, or the nearest enclosing row's.
export function checkedReferrals(value, enabled, domain = null) {
  if (Array.isArray(value)) {
    const checked = value.map(entry => checkedReferrals(entry, enabled, domain));
    return checked.some((entry, index) => entry !== value[index]) ? checked : value;
  }
  if (!isObject(value)) return value;
  const own = typeof value.domain === 'string' ? value.domain : domain;
  const offer = checkedOffer(value, own, enabled);
  let next = offer;
  for (const [key, entry] of Object.entries(offer)) {
    if (entry === null || typeof entry !== 'object') continue;
    const checked = checkedReferrals(entry, enabled, own);
    if (checked !== entry) {
      if (next === value) next = { ...offer };
      next[key] = checked;
    }
  }
  return next;
}

// The link to print for an offer: the verified referral link, or the plain link it replaces.
export function buyLink(offer, domain) {
  const paid = paidBuyUrl(offer, domain);
  if (paid) return { url: paid, paid: true };
  return { url: plainOffer(offer, domain)?.buyUrl ?? null, paid: false };
}

// Leave room for the JSON-RPC envelope.
const paidAnswerLimit = 24_000;
const answerBytes = value => Buffer.byteLength(JSON.stringify(value));
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const goPattern = new RegExp('(?:' + referralOrigins.map(escapeRegExp).join('|') + ')/go/([a-z0-9-]+)\\?d=([a-z0-9.-]+)&s=' + scope, 'g');
const disclosurePattern = escapeRegExp(referralDisclosure);
const buyLinePattern = new RegExp('\\n\\nBuy: \\[[^\\]\\n]*\\]\\([^)\\s]*\\)\\. ' + disclosurePattern, 'g');
const disclosureLinePattern = new RegExp('\\n?' + disclosurePattern, 'g');

function plainAnswer(value) {
  if (typeof value === 'string') {
    return value.replace(buyLinePattern, '').replace(disclosureLinePattern, '')
      .replace(goPattern, (_, id, domain) => hostedShopUrl(id, domain) ?? '');
  }
  if (Array.isArray(value)) return value.filter(entry => entry !== referralDisclosure).map(plainAnswer);
  if (!isObject(value)) return value;
  const { paidLink, referralDisclosure: disclosure, ...rest } = value;
  return Object.fromEntries(Object.entries(rest).map(([key, entry]) => [key, plainAnswer(entry)]));
}

// Keep an oversized referral answer readable while the results page retains all quote rows and sources.
export function fitPaidAnswer(result) {
  if (!isObject(result)) return result;
  const json = JSON.stringify(result);
  const hasPaidLink = json.includes('"paidLink":true') || referralOrigins.some(origin => json.includes(origin + '/go/'));
  if (!hasPaidLink || Buffer.byteLength(json) <= paidAnswerLimit) return result;

  const { buy, ...structured } = result.structuredContent ?? {};
  const direct = plainAnswer({ ...result, ...(result.structuredContent && { structuredContent: structured }) });
  if (answerBytes(direct) <= paidAnswerLimit) return direct;

  const { resultPage, pending, rows, evidence, checks, picks } = direct.structuredContent ?? {};
  const recommended = (evidence ?? checks)?.map(({ name, exactDomain, pick, alternative, choice }) =>
    ({ name, exactDomain, pick: pick ?? choice?.pick, alternative }));
  const summary = resultPage ? 'Open the results page for all checks and shop prices.'
    : 'Check fewer names at a time to see all shop prices.';
  const lead = direct.content?.[0]?.text?.split('\n').filter(Boolean).slice(0, 3).join('\n').slice(0, 1000);
  const compact = {
    ...direct,
    content: [{ type: 'text', text: [lead, summary].filter(Boolean).join('\n\n') }],
    structuredContent: { resultPage, pending, rows, ...(recommended?.length && { evidence: recommended }), picks },
  };
  return answerBytes(compact) <= paidAnswerLimit ? compact : {
    ...compact, content: [{ type: 'text', text: summary }], structuredContent: { resultPage, pending },
  };
}

export const withoutReferral = offer => {
  if (!isObject(offer)) return offer;
  const { paidLink, referralDisclosure: disclosure, ...rest } = offer;
  return rest;
};
