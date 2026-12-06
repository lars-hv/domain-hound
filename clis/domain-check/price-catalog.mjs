import { spawn } from 'node:child_process';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { cacheDir, readCache, writeCache } from './cache.mjs';
import { withShopPages } from './confirm.mjs';
import { capabilityArgs, packageJson } from '../../packaged.mjs';
import { catalogPrice, dynadotOffer, offer, shops } from './prices.mjs';
import { hostedBase } from './google-play-hosted.mjs';
import { retryAfterMs } from './registry.mjs';

// Default order follows the hosted checker. Other catalog endings are available on request.
export const targetEndings = ['com', 'ai', 'io', 'dev', 'app', 'co', 'so', 'sh', 'tech', 'inc'];
export const requestEndings = ['me', 'si', 'no', 'xyz', 'net', 'org', 'gg', 'studio', 'se', 'dk', 'de', 'uk', 'co.uk', 'eu'];
export const supportedEndings = [...targetEndings, ...requestEndings];
// Older on-disk snapshots used these required entries. Keep reading them on the local fallback path.
const legacyCatalogEndings = ['com', 'ai', 'io', 'me', 'co', 'dev', 'app', 'si', 'so', 'no'];
// The local catalog validates standard prices up to $500. Only the hosted catalog covers .inc renewals.
const refreshEndings = targetEndings.filter(ending => ending !== 'inc');
const otherEndings = ['so', 'no'];
const spaceshipEndings = legacyCatalogEndings.filter(tld => !otherEndings.includes(tld));
const filename = 'prices.json';
const day = 86_400_000;
const hostedFilename = 'hosted-prices.json';
const hostedInterval = 6 * 60 * 60_000;
const catalogProbe = 'houndpricecatalogprobe';
const hostedGroups = [targetEndings, requestEndings.slice(0, 10), [...requestEndings.slice(10), 'inc']];
const hostedShops = ['spaceship', 'dynadot', 'porkbun', 'namecheap', 'cloudflare', 'gandi'];
const primaryShops = ['spaceship', 'porkbun', 'dynadot'];
// Registrars priced only from the checked snapshot, never fetched at run time. Cloudflare's standard registration and
// renewal prices come from its official public table (pricing.registrar.cloudflare.com), checked on the snapshot date.
// They stay a dated estimate and need Cloudflare DNS.
export const snapshotShops = ['cloudflare'];
const automaticShops = ['porkbun', 'dynadot'];
const refreshMarker = 'price-refresh.attempt';
const pricingPage = 'https://www.spaceship.com/domain-search/pricing/';

export function priceEvidenceUrl(shop, ending) {
  return ({
    Spaceship: pricingPage,
    Dynadot: 'https://www.dynadot.com/domain/prices?currency=USD',
    Porkbun: 'https://porkbun.com/products/domains',
    Cloudflare: 'https://pricing.registrar.cloudflare.com/',
    Gandi: 'https://www.gandi.net/en/domain/tld/' + encodeURIComponent(ending) + '?currency=USD',
  })[shop] ?? null;
}

function validPrice(row, shop) {
  return row?.shop === shop && typeof row.firstYear === 'number' && typeof row.renewal === 'number' &&
    catalogPrice(row.firstYear) !== null && catalogPrice(row.renewal) !== null;
}

function validSource(id, prices) {
  const entries = Object.entries(prices ?? {});
  const required = id === 'spaceship' ? spaceshipEndings : ['gandi', ...snapshotShops].includes(id) ? [] : ['com', 'io'];
  return entries.length > 0 && required.every(tld => Object.hasOwn(prices, tld)) &&
    entries.every(([tld, row]) => supportedEndings.includes(tld) && validPrice(row, shops[id].name));
}

function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validCatalog(value) {
  if (!validDate(value?.checkedAt)) return false;
  if (!value.catalogs) {
    return legacyCatalogEndings.every(tld => validPrice(value.prices?.[tld], otherEndings.includes(tld) ? 'Gandi' : 'Spaceship'));
  }
  return Object.keys(value.catalogs).length > 0 && Object.entries(value.catalogs).every(([id, source]) =>
    [...primaryShops, 'gandi', ...snapshotShops].includes(id) && validDate(source.checkedAt) && validSource(id, source.prices));
}

export async function loadCachedCatalog(directory = cacheDir) {
  const value = await readCache(directory, filename);
  return validCatalog(value) ? value : null;
}

// Read standard offers from the same public routes as the domain checker. The lookup sends a fixed
// synthetic label and never the user's query. Only catalog amounts and observation dates go into the cache.
async function readHostedPrices(fetcher, group, now, test) {
  const defaults = group === targetEndings;
  const url = new URL(defaults ? '/v1/check' : '/mcp', hostedBase);
  if (defaults) url.search = new URLSearchParams({ name: catalogProbe, play: 'cache' }).toString();
  const headers = { 'X-Domain-Hound-Client': 'mcp/' + packageJson('package.json').version,
    ...(test && { 'X-Domain-Hound-Test': '1' }),
    ...(defaults ? {} : { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18' }) };
  const body = defaults ? undefined : JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'domainhound_check_domains', arguments: { names: [catalogProbe], endings: group, detail: 'full' },
  } });
  const response = await fetcher(url, { headers, signal: AbortSignal.timeout(8000), redirect: 'error', credentials: 'omit',
    ...(body && { method: 'POST', body }) });
  if (!response.ok) {
    await response.body?.cancel();
    return [403, 429].includes(response.status)
      ? { blockedUntil: now.getTime() + Math.max(hostedInterval, retryAfterMs(response.headers.get('retry-after'), now.getTime()) ?? 0) }
      : {};
  }
  const data = await response.json();
  const rows = defaults ? data.domains : data.result?.structuredContent?.results;
  if (!Array.isArray(rows)) return {};
  return { rows: Object.fromEntries(rows.filter(row => group.includes(row.ending) && row.domain === catalogProbe + '.' + row.ending
    && !row.premium && row.priceShown !== false).map(row => [row.ending, [...(row.prices ?? []), ...(row.morePrices ?? [])]
    .flatMap(price => {
      const id = hostedShops.find(id => shops[id].name === price.shop);
      if (!id || !validDate(price.checkedAt) || Date.parse(price.checkedAt) > now ||
          ![price.firstYearUsd, price.renewalUsd].every(amount => Number.isFinite(amount) && amount >= 0.5 && amount <= 5000)) return [];
      return [{ id, shop: price.shop, firstYear: price.firstYearUsd, renewal: price.renewalUsd, checkedAt: price.checkedAt,
        ...(price.buyUrl === null && { dataOnly: true }) }];
    })]).filter(([, prices]) => prices.length)) };
}

export async function refreshHostedPrices({ directory = cacheDir, now = new Date(), catalogFetcher = globalThis.fetch,
  endings = supportedEndings, env = process.env } = {}) {
  const saved = await readCache(directory, hostedFilename);
  const rows = { ...saved?.rows };
  const attempts = { ...saved?.attempts };
  let blockedUntil = saved?.blockedUntil ?? 0;
  if (blockedUntil > now) return Object.keys(rows).length > 0;
  for (const [index, group] of hostedGroups.entries()) {
    const age = now - (attempts[index] ?? -Infinity);
    if (!group.some(ending => endings.includes(ending)) || (age >= 0 && age < hostedInterval)) continue;
    attempts[index] = now.getTime();
    const reply = await readHostedPrices(catalogFetcher, group, now, env.DOMAIN_HOUND_TEST === '1').catch(() => ({}));
    Object.assign(rows, reply.rows);
    if (reply.blockedUntil) {
      blockedUntil = reply.blockedUntil;
      break;
    }
  }
  await writeCache(directory, hostedFilename, { rows, attempts, blockedUntil }).catch(() => {});
  return Object.keys(rows).length > 0;
}

export async function loadPriceCatalog({ directory = cacheDir, now = new Date() } = {}) {
  const [saved, hosted] = await Promise.all([loadCachedCatalog(directory), readCache(directory, hostedFilename)]);
  const hostedRows = new Map(Object.entries(hosted?.rows ?? {}).map(([ending, rows]) =>
    [ending, rows.filter(row => Date.parse(row.checkedAt) <= now)]).filter(([, rows]) => rows.length));
  return hostedRows.size ? { ...saved, hostedRows, hostedAttempts: hosted.attempts,
    checkedAt: [...hostedRows.values()].flat().map(row => row.checkedAt).sort().at(-1) } : saved;
}

function sourcesOf(catalog) {
  if (!catalog) return {};
  if (catalog.catalogs) return catalog.catalogs;
  if (!catalog.prices) return {};
  return Object.fromEntries(['spaceship', 'gandi'].map(id => [id, {
    checkedAt: catalog.checkedAt,
    prices: Object.fromEntries(Object.entries(catalog.prices).filter(([, row]) => row.shop === shops[id].name)),
  }]));
}

export function isCatalogStale(checkedAt, now) {
  const age = now - Date.parse(checkedAt);
  return !Number.isFinite(age) || age < 0 || age >= day;
}

export function isListPriceUsable(checkedAt, now = new Date()) {
  const age = now - Date.parse(checkedAt);
  return age >= 0 && age <= 8 * day;
}

// The package ships a dated copy of the first-party list prices for every ending. A fresh install shows these
// as estimates with their date while the first background refresh fills the user's own cache.
function readBundledCatalog() {
  try {
    const value = packageJson('clis/domain-check/price-snapshot.json');
    return validCatalog(value) ? value : null;
  } catch {
    return null;
  }
}

export const bundledCatalog = readBundledCatalog();

// Prefer dated hosted evidence. Offline list prices for one ending, best evidence first:
// 1. cached rows inside the eight-day window (a live refresh or a recent one);
// 2. otherwise the bundled snapshot as a dated estimate, or older cached rows if they are at least as new.
// Without a snapshot for the ending, an older cached price is never shown. Rows from the snapshot carry
// bundled: true. A live or shop-confirmed quote replaces all of these later.
// Snapshot-only registrars (Cloudflare) join by registrar: a fresh cached row for that registrar wins, else its dated
// snapshot row. Fresh data from the other shops never discards them.
export function datedListPrices(catalog, tld, now = new Date(), bundled = bundledCatalog) {
  if (catalog?.hostedRows?.has(tld)) {
    const updates = new Map(listedPrices(bundled, tld).filter(row => row.ownObservation && Date.parse(row.checkedAt) <= now)
      .map(row => [row.id, row]));
    return listedPrices(catalog, tld).map(row => Date.parse(updates.get(row.id)?.checkedAt) > Date.parse(row.checkedAt)
      ? updates.get(row.id) : row);
  }
  const cachedAll = listedPrices(catalog, tld);
  const shippedAll = listedPrices(bundled, tld).map(row => ({ ...row, bundled: true }));
  const refreshable = rows => rows.filter(row => !snapshotShops.includes(row.id));
  const pinned = snapshotShops.flatMap(id => {
    const row = cachedAll.find(item => item.id === id && isListPriceUsable(item.checkedAt, now)) ?? shippedAll.find(item => item.id === id);
    return row ? [row] : [];
  });
  return [...shopListPrices(refreshable(cachedAll), refreshable(shippedAll), now), ...pinned];
}

function shopListPrices(cached, snapshot, now) {
  const fresh = cached.filter(row => isListPriceUsable(row.checkedAt, now));
  if (fresh.length) return fresh;
  if (!snapshot.length) return [];
  const older = cached.filter(row => now - Date.parse(row.checkedAt) >= 0);
  const newest = rows => rows.reduce((date, row) => row.checkedAt > date ? row.checkedAt : date, '');
  return older.length && newest(older) >= newest(snapshot) ? older : snapshot;
}

async function startRefresh(directory) {
  if (process.env.DOMAIN_HOUND_TEST === '1') return;
  const marker = new URL(refreshMarker, directory);
  await mkdir(directory, { recursive: true });
  try {
    const info = await stat(marker);
    // Coalesce overlapping searches and pause retries if a storefront is down.
    if (Date.now() - info.mtimeMs < 15 * 60_000) return;
    await unlink(marker);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let lock;
  try { lock = await open(marker, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') return; throw error; }
  await lock.close();
  const child = spawn(process.execPath, capabilityArgs(['--refresh-hosted-prices']), {
    detached: true, stdio: 'ignore',
    env: { ...process.env, DOMAIN_HOUND_OPEN: 'off', DOMAIN_HOUND_PRICE_CACHE: fileURLToPath(directory) },
  });
  child.on('error', () => {});
  child.unref();
}

export async function getNameCatalog({ directory = cacheDir, now = new Date(), scheduleRefresh = startRefresh,
  coldWaitMs = 1900, cachedOnly = false } = {}) {
  const saved = await loadPriceCatalog({ directory, now });
  if (cachedOnly) return saved;
  if (saved?.hostedRows) {
    if (hostedGroups.some((_, index) => now - (saved.hostedAttempts?.[index] ?? -Infinity) >= hostedInterval)) {
      void Promise.resolve().then(() => scheduleRefresh(directory)).catch(() => {});
    }
    return saved;
  }
  const sources = sourcesOf(saved);
  const refresh = !saved || automaticShops.some(id => isCatalogStale(sources[id]?.checkedAt, now)) ||
    refreshEndings.some(tld => !primaryShops.some(id => sources[id]?.prices[tld]) &&
      (!sources.gandi?.prices[tld] || isCatalogStale(sources.gandi.checkedAt, now)));
  if (directory && refresh) {
    void Promise.resolve().then(() => scheduleRefresh(directory)).catch(() => {});
    // A stale catalog is usable immediately. Only an empty cache can wait for a first snapshot.
    if (!saved) {
      const deadline = performance.now() + Math.min(1900, coldWaitMs);
      while (performance.now() < deadline) {
        await delay(Math.min(100, Math.max(0, deadline - performance.now())));
        const catalog = await loadPriceCatalog({ directory, now });
        if (catalog) return catalog;
      }
    }
  }
  return saved;
}

export function listedPrices(catalog, tld) {
  if (catalog?.hostedRows?.has(tld)) return catalog.hostedRows.get(tld);
  const sources = sourcesOf(catalog);
  const rowFor = id => {
    const source = sources[id];
    const row = source?.prices[tld];
    return row && { ...row, id, checkedAt: row.checkedAt ?? source.checkedAt };
  };
  const listed = primaryShops.map(rowFor).filter(Boolean);
  if (!listed.length && sources.gandi?.prices[tld]) {
    listed.push(rowFor('gandi'));
  }
  for (const id of snapshotShops) {
    if (rowFor(id)) listed.push(rowFor(id));
  }
  return listed;
}

function cellPrice(text) {
  const amounts = [...(text ?? '').matchAll(/\$(\d[\d,]*(?:\.\d{2})?)(?=\s*\/yr)/g)];
  return catalogPrice(amounts.at(-1)?.[1]);
}

export function spaceshipPrice(row) {
  const firstYear = cellPrice(row.register);
  const renewal = cellPrice(row.renew);
  if (!firstYear || !renewal) return null;
  return { shop: 'Spaceship', firstYear, renewal, transfer: cellPrice(row.transfer) };
}

async function loadSpaceshipPrices() {
  const deadline = performance.now() + 16_000;
  return withShopPages(deadline, async (_usePage, openPage) => {
    const page = await openPage();
    const response = await page.goto(pricingPage, { waitUntil: 'domcontentloaded', timeout: 8000 });
    if (!response?.ok() || new URL(page.url()).origin !== new URL(pricingPage).origin) return {};
    const table = page.locator('[data-zid="instantSearchPricingCatalogRow"]');
    const filter = page.locator('[data-zid="instantSearchTldSearchField"]');
    function row(tld) {
      return table.filter({ has: page.locator('[data-zid="instantSearchPricingCatalogTld"]', {
        hasText: new RegExp('^\\.' + tld + '$'),
      }) }).first();
    }
    function read(rows) {
      return rows.evaluateAll(elements => elements.map(element => {
        const text = name => element.querySelector('[data-zid="' + name + '"]')?.innerText;
        return [text('instantSearchPricingCatalogTld')?.trim().slice(1), {
          register: text('instantSearchTldPriceRegister'), renew: text('instantSearchTldPriceRenew'),
          transfer: text('instantSearchTldPriceTransfer'),
        }];
      }));
    }
    async function ready(tld, timeout) {
      await row(tld).locator('[data-zid="instantSearchTldPriceRenew"]').getByText(/\$[\d.,]+/).first()
        .waitFor({ timeout });
    }
    await ready('com', 5500);
    const prices = new Map((await read(table)).map(([tld, cells]) => [tld, spaceshipPrice(cells)]));
    for (const tld of spaceshipEndings.filter(tld => !prices.get(tld))) {
      await filter.fill(tld, { timeout: 2000 });
      await ready(tld, 3700);
      const [[, cells]] = await read(row(tld));
      prices.set(tld, spaceshipPrice(cells));
    }
    return Object.fromEntries(spaceshipEndings.map(tld => [tld, prices.get(tld)]));
  }, { onFailure: () => ({}) });
}

export function gandiPrice(html, tld) {
  for (const [, text] of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(text); } catch { continue; }
    if (!Array.isArray(data?.offers)) continue;
    const amount = sku => catalogPrice(data.offers.find(row => row?.sku === tld + '_' + sku &&
      row.priceCurrency === 'USD' && row.availability === 'https://schema.org/InStock')?.price);
    const firstYear = amount('create_golive') ?? amount('create');
    const renewal = amount('renew');
    if (firstYear && renewal) return { shop: 'Gandi', firstYear, renewal, transfer: amount('transfer') };
  }
  return null;
}

async function loadGandiPrice(tld, fetcher) {
  const response = await fetcher('https://www.gandi.net/en/domain/tld/' + tld + '?currency=USD', {
    signal: AbortSignal.timeout(5500),
  });
  return response.ok ? gandiPrice(await response.text(), tld) : null;
}

const porkbunPricing = 'https://api.porkbun.com/api/json/v3/pricing/get';
const dynadotPricing = 'https://www.dynadot.com/domain/prices?currency=USD';

export function porkbunPrices(catalog) {
  if (catalog?.status !== 'SUCCESS' || !catalog.pricing) throw new Error('Porkbun catalog unavailable');
  return Object.fromEntries(supportedEndings.flatMap(tld => {
    const row = catalog.pricing[tld];
    const price = { shop: 'Porkbun', firstYear: catalogPrice(row?.registration),
      renewal: catalogPrice(row?.renewal), transfer: catalogPrice(row?.transfer) };
    return validPrice(price, 'Porkbun') ? [[tld, price]] : [];
  }));
}

export async function loadPorkbunPrices(fetcher = globalThis.fetch) {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), 12_000);
  async function load(options) {
    const response = await fetcher(porkbunPricing, { ...options, signal });
    return porkbunPrices(response.ok ? await response.json() : null);
  }
  try {
    return await Promise.any([
      load({ headers: { Accept: 'application/json' } }),
      delay(350, undefined, { signal }).then(() => load({
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: '{}',
      })),
    ]);
  } finally {
    controller.abort();
    clearTimeout(timer);
  }
}

export function dynadotPrices(html) {
  // Dynadot server-renders the first page of its table and embeds the full
  // table as Nuxt state. Each named field points at a value in the same array.
  const state = html.match(/<script\b[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  let values;
  try { values = JSON.parse(state); } catch { /* The visible rows still work. */ }
  const prices = {};
  const usd = value => /^\$[\d,.]+$/.test(value ?? '') ? catalogPrice(value) : null;
  if (Array.isArray(values)) {
    for (const row of values) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const tld = values[row.name];
      if (!supportedEndings.includes(tld)) continue;
      const firstYear = usd(values[row.reg_price]);
      const renewal = usd(values[row.renew_price]);
      if (firstYear && renewal) prices[tld] = {
        shop: 'Dynadot', firstYear, renewal, transfer: usd(values[row.tr_price]),
      };
    }
  }
  for (const tld of supportedEndings.filter(tld => !prices[tld])) {
    const row = dynadotOffer(html, tld, 'example.' + tld, new Date());
    if (row) prices[tld] = { shop: 'Dynadot', firstYear: row.regularFirstYear,
      renewal: row.renewal, transfer: row.regularTransferPrice };
  }
  return prices;
}

export async function loadDynadotPrices(fetcher = globalThis.fetch) {
  const response = await fetcher(dynadotPricing, {
    headers: { 'Accept-Language': 'en-US', Cookie: 'currency=USD' },
    signal: AbortSignal.timeout(6500),
  });
  return response.ok ? dynadotPrices(await response.text()) : {};
}

export async function refreshPrices({
  directory = cacheDir, now = new Date(), fetcher = globalThis.fetch, browser = false,
  spaceship = browser ? loadSpaceshipPrices : () => null, gandi = tld => loadGandiPrice(tld, fetcher),
  porkbun = () => loadPorkbunPrices(fetcher), dynadot = () => loadDynadotPrices(fetcher),
} = {}) {
  const checkedAt = now.toISOString();
  const results = await Promise.allSettled([spaceship, porkbun, dynadot].map(load => Promise.resolve().then(() => load())));
  const saved = await loadCachedCatalog(directory);
  const catalogs = { ...sourcesOf(saved) };
  const refreshedShops = [];
  for (const [index, id] of primaryShops.entries()) {
    const prices = results[index].value;
    const last = catalogs[id];
    if (!validSource(id, prices) || checkedAt < (last?.checkedAt ?? '') ||
        Object.keys(last?.prices ?? {}).some(tld => !Object.hasOwn(prices, tld))) continue;
    catalogs[id] = { checkedAt, prices };
    refreshedShops.push(id);
  }

  const gaps = refreshEndings.filter(tld => !primaryShops.some(id => catalogs[id]?.prices[tld]));
  if (gaps.length) {
    const rows = await Promise.allSettled(gaps.map(tld => Promise.resolve().then(() => gandi(tld))));
    const prices = {};
    for (const [index, tld] of gaps.entries()) {
      if (validPrice(rows[index].value, 'Gandi')) prices[tld] = rows[index].value;
      else if (catalogs.gandi?.prices[tld]) prices[tld] = catalogs.gandi.prices[tld];
    }
    if (Object.keys(prices).length) {
      const complete = gaps.every((_, index) => validPrice(rows[index].value, 'Gandi'));
      catalogs.gandi = { checkedAt: complete ? checkedAt : catalogs.gandi?.checkedAt ?? checkedAt, prices };
      if (rows.some(row => validPrice(row.value, 'Gandi'))) refreshedShops.push('gandi');
    }
  } else {
    delete catalogs.gandi;
  }

  const value = { checkedAt, catalogs };
  if (refreshedShops.length && validCatalog(value)) {
    try {
      await writeCache(directory, filename, value);
      return { refreshed: true, refreshedShops, ...value };
    } catch { /* The old file survives a failed write. */ }
  }
  return { refreshed: false, refreshedShops: [], checkedAt: saved?.checkedAt ?? null, catalogs: sourcesOf(saved),
    reason: refreshedShops.length ? 'Price cache could not be written.' : 'The shops did not return a valid price catalog.' };
}

export function catalogOffers(catalog, tld, domain, rows = listedPrices(catalog, tld)) {
  return rows.map(row => {
    const listed = offer(row.id, domain, {
      firstYear: row.firstYear, regularFirstYear: row.firstYear, renewal: row.renewal,
      transferPrice: row.transfer, regularTransferPrice: row.transfer,
      evidence: 'shop', source: row.bundled ? 'bundled' : 'saved', checkedAt: row.checkedAt,
    });
    return row.dataOnly ? { ...listed, buyUrl: null, dataOnly: true } : listed;
  });
}
