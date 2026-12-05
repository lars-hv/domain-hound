import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';
import { dynadotPrices, gandiPrice, listedPrices, porkbunPrices, priceEvidenceUrl, spaceshipPrice,
  supportedEndings, targetEndings, validCatalog } from '../clis/domain-check/price-catalog.mjs';
import { catalogPrice } from '../clis/domain-check/prices.mjs';

const target = new URL('../clis/domain-check/price-snapshot.json', import.meta.url);
// The package leaves .inc to the hosted checker because local prices are capped at $500.
const requiredEndings = targetEndings.filter(ending => ending !== 'inc');

function* elements(root) {
  for (const node of root.childNodes ?? []) {
    yield node;
    yield* elements(node);
  }
}

const zid = node => node.attrs?.find(attr => attr.name === 'data-zid')?.value;
const bodyText = node => (node?.childNodes ?? []).map(child => child.value ?? bodyText(child)).join(' ');

function spaceshipPrices(html) {
  const prices = {};
  for (const row of elements(parse(html))) {
    if (zid(row) !== 'instantSearchPricingCatalogRow') continue;
    const cells = [...elements(row)];
    const cell = name => bodyText(cells.find(node => zid(node) === name)).trim();
    const ending = cell('instantSearchPricingCatalogTld').replace(/^\./, '');
    if (!supportedEndings.includes(ending)) continue;
    const price = spaceshipPrice({ register: cell('instantSearchTldPriceRegister'),
      renew: cell('instantSearchTldPriceRenew'), transfer: cell('instantSearchTldPriceTransfer') });
    if (price) prices[ending] = price;
  }
  return prices;
}

function cloudflarePrices(html) {
  const prices = {};
  for (const table of elements(parse(html))) {
    if (table.tagName !== 'table') continue;
    const rows = [...elements(table)].filter(node => node.tagName === 'tr');
    const headers = rows[0]?.childNodes.filter(node => node.tagName === 'th').map(node => bodyText(node).toLowerCase());
    const tld = headers?.findIndex(text => /\btld\b|extension/.test(text));
    const registration = headers?.findIndex(text => /regist/.test(text));
    const renew = headers?.findIndex(text => /renew/.test(text));
    const move = headers?.findIndex(text => /transfer/.test(text));
    if (!(tld >= 0 && registration >= 0 && renew >= 0)) continue;
    for (const row of rows.slice(1)) {
      const cells = row.childNodes.filter(node => node.tagName === 'td').map(node => bodyText(node).trim());
      const ending = cells[tld]?.replace(/^\./, '').toLowerCase();
      if (!supportedEndings.includes(ending)) continue;
      const firstYear = catalogPrice(cells[registration]);
      const renewal = catalogPrice(cells[renew]);
      if (firstYear && renewal) prices[ending] = { shop: 'Cloudflare', firstYear, renewal, transfer: catalogPrice(cells[move]) };
    }
  }
  return prices;
}

// Porkbun's official public pricing API: one POST, no key, registration, renewal and transfer for every ending.
const porkbunApi = 'https://api.porkbun.com/api/json/v3/pricing/get';

const sources = {
  spaceship: read => read(priceEvidenceUrl('Spaceship'), spaceshipPrices),
  porkbun: read => read(porkbunApi, body => porkbunPrices(JSON.parse(body)), {
    method: 'POST', body: '{}', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  }),
  dynadot: read => read(priceEvidenceUrl('Dynadot'), dynadotPrices,
    { headers: { 'Accept-Language': 'en-US', Cookie: 'currency=USD' } }),
  cloudflare: read => read(priceEvidenceUrl('Cloudflare'), cloudflarePrices),
};
// The data source each refreshed list records next to its date. Shop pages stay the buyer-facing evidence links.
const sourceUrls = { porkbun: porkbunApi };
export const snapshotShopIds = [...Object.keys(sources), 'gandi'];

export async function refreshSnapshot(current, { fetcher = globalThis.fetch, now = () => new Date(), pause = delay,
  log = console.log, shops = snapshotShopIds } = {}) {
  if (!validCatalog(current) || !current.catalogs) throw new Error('The bundled price catalog is not valid.');
  const unknown = shops.filter(id => !snapshotShopIds.includes(id));
  if (unknown.length) throw new Error('Unknown shop: ' + unknown.join(', ') + '. Use ' + snapshotShopIds.join(', ') + '.');
  const catalogs = { ...current.catalogs };
  const refreshed = [];
  async function refresh(id, load) {
    let requests = 0;
    async function read(url, parsePrices, init = {}) {
      // Loads are sequential. Wait after a completed request before starting another at this shop.
      if (requests) await pause(8000);
      requests++;
      const response = await fetcher(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + response.statusText);
      const body = await response.text();
      if (response.headers.get('cf-mitigated') === 'challenge' ||
          /<title>\s*(?:just a moment|attention required|access denied|captcha|sign in)\b/i.test(body)) {
        throw new Error('challenge or sign-in page');
      }
      return parsePrices(body);
    }
    try {
      const prices = await load(read);
      const source = { checkedAt: now().toISOString(), prices };
      if (!validCatalog({ checkedAt: source.checkedAt, catalogs: { [id]: source } }) ||
          Object.keys(current.catalogs[id]?.prices ?? {}).some(ending => !Object.hasOwn(prices, ending))) {
        throw new Error('incomplete or invalid list prices');
      }
      catalogs[id] = sourceUrls[id] ? { checkedAt: source.checkedAt, source: sourceUrls[id], prices } : source;
      refreshed.push(id);
      log(`${id}: ${requests} request(s), refreshed ${Object.keys(prices).length} rows`);
    } catch (error) {
      log(`${id}: ${requests} request(s), kept prior rows (${error.message})`);
    }
  }
  await Promise.all(Object.entries(sources).filter(([id]) => shops.includes(id)).map(([id, load]) => refresh(id, load)));
  const gaps = requiredEndings.filter(ending => !listedPrices({ catalogs }, ending).length);
  const gandiEndings = [...new Set([...Object.keys(current.catalogs.gandi?.prices ?? {}), ...gaps])];
  if (!shops.includes('gandi')) {
    log('gandi: 0 requests, not selected');
  } else if (gandiEndings.length) {
    await refresh('gandi', async read => {
      const prices = {};
      for (const ending of gandiEndings) {
        const row = await read(priceEvidenceUrl('Gandi', ending), html => gandiPrice(html, ending));
        if (!row) throw new Error('invalid .' + ending + ' list price');
        prices[ending] = row;
      }
      return prices;
    });
  } else {
    log('gandi: 0 requests, no coverage gaps');
  }
  if (!refreshed.length) throw new Error('No first-party price lists could be refreshed.');
  const checkedAt = refreshed.map(id => catalogs[id].checkedAt).sort().at(-1);
  const snapshot = { checkedAt, catalogs };
  const missing = requiredEndings.filter(ending => !listedPrices(snapshot, ending).length);
  if (missing.length) throw new Error('The price snapshot has no price for .' + missing.join(', .'));
  return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // `--shop porkbun` (repeatable or comma-separated) refreshes only those shops and keeps every other dated list.
  const shops = process.argv.slice(2).flatMap((arg, index, args) => args[index - 1] === '--shop' ? arg.split(',') : []);
  const current = JSON.parse(await readFile(target, 'utf8'));
  const snapshot = await refreshSnapshot(current, shops.length ? { shops } : {});
  const temporary = new URL(target.href + '.' + randomUUID() + '.tmp');
  await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n');
  await rename(temporary, target);
  console.log('Snapshot from ' + snapshot.checkedAt + ' written for ' + requiredEndings.length + ' default endings.');
}
