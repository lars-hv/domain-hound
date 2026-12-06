import { shops } from './clis/domain-check/prices.mjs';

const hostedShops = ['spaceship', 'dynadot', 'porkbun', 'namecheap', 'cloudflare'];
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const domainPattern = new RegExp('^' + label + '(?:\\.' + label + ')+$');

export function referralLike(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return /^\/go(?:\/|$)/i.test(url.pathname) || [...url.searchParams.keys()].some(key =>
      /^(?:ref(?:erral)?|ref_id|aff(?:iliate)?(?:_?id)?|irclickid|utm_.+)$/i.test(key));
  } catch {
    return false;
  }
}

function directShop(offer, domain) {
  const id = hostedShops.find(id => shops[id].name === offer.shop);
  return id && !offer.dataOnly && typeof domain === 'string' && domain.length <= 253 && domainPattern.test(domain)
    ? shops[id].url + encodeURIComponent(domain) : null;
}

export function plainOffer(offer, domain) {
  if (!offer || typeof offer !== 'object') return offer;
  const { paidLink, referralDisclosure, ...plain } = offer;
  const marked = Object.hasOwn(offer, 'paidLink') || Object.hasOwn(offer, 'referralDisclosure');
  if (marked || referralLike(plain.buyUrl)) {
    if (typeof plain.buyUrl === 'string') plain.buyUrl = directShop(offer, domain);
  }
  if (referralLike(plain.source)) plain.source = directShop(offer, domain);
  if (referralLike(plain.listing_url)) plain.listing_url = null;
  if (referralLike(plain.listingUrl)) plain.listingUrl = null;
  return plain;
}

// A hosted answer can nest offers in a domain, in a pick or among the remaining prices.
export function checkedReferrals(value, domain = null) {
  if (Array.isArray(value)) return value.map(entry => checkedReferrals(entry, domain));
  if (value === null || typeof value !== 'object') return value;
  const own = typeof value.domain === 'string' ? value.domain : domain;
  const plain = plainOffer(value, own);
  // Symbols carry internal comparison data outside JSON.
  for (const key of Reflect.ownKeys(plain)) {
    if (plain[key] && typeof plain[key] === 'object') plain[key] = checkedReferrals(plain[key], own);
  }
  return plain;
}
