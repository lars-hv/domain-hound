import { spawn } from 'node:child_process';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { cacheDir, readCache, writeCache } from './cache.mjs';
import { withShopPages } from './confirm.mjs';
import { capabilityArgs, packageJson } from '../../packaged.mjs';
import { catalogPrice, dynadotOffer, offer, shops } from './prices.mjs';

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
const hostedUrl = 'https://raw.githubusercontent.com/lars-hv/domain-hound-remote/main/data/price-snapshot.json';
const hostedRefreshes = new Map();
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

// This is the public snapshot the Worker imports. Keep its shop and row dates, including old ones.
function hostedRows(value, now) {
  const rows = new Map();
  const validAmount = amount => Number.isFinite(amount) && amount >= 0.5 && amount <= 5000;
  for (const id of hostedShops) {
    const source = value?.catalogs?.[id];
    for (const [ending, row] of Object.entries(source?.prices ?? {})) {
      const checkedAt = row?.checkedAt ?? source.checkedAt;
      if (!supportedEndings.includes(ending) || row?.shop !== shops[id].name ||
          !validAmount(row.firstYear) || !validAmount(row.renewal) || !validDate(checkedAt) || Date.parse(checkedAt) > now) continue;
      const offers = rows.get(ending) ?? [];
      offers.push({ id, shop: row.shop, firstYear: row.firstYear, renewal: row.renewal,
        transfer: validAmount(row.transfer) ? row.transfer : null, checkedAt });
      rows.set(ending, offers);
    }
  }
  return rows.has('com') && rows.has('dev') ? rows : null;
}

export async function loadPriceCatalog({ directory = cacheDir, now = new Date(), catalogFetcher } = {}) {
  const [saved, hosted] = await Promise.all([loadCachedCatalog(directory), readCache(directory, hostedFilename)]);
  const rows = hostedRows(hosted?.snapshot, now);
  const age = now.getTime() - (hosted?.attemptedAt ?? -Infinity);
  const withHosted = hostedRows => hostedRows ? { ...saved, hostedRows,
    checkedAt: [...hostedRows.values()].flat().map(row => row.checkedAt).sort().at(-1) } : saved;
  if (!catalogFetcher || !directory || (age >= 0 && age < (hosted?.ok && rows ? 6 * 60 * 60_000 : 15 * 60_000))) {
    return withHosted(rows);
  }
  const key = String(directory);
  if (!hostedRefreshes.has(key)) {
    hostedRefreshes.set(key, (async () => {
      let snapshot = hosted?.snapshot;
      let updated = null;
      try {
        const response = await catalogFetcher(hostedUrl, { redirect: 'error', signal: AbortSignal.timeout(1200) });
        if (response.ok) {
          const value = await response.json();
          updated = hostedRows(value, now);
          if (updated) snapshot = value;
        } else await response.body?.cancel();
      } catch { /* Last known prices remain dated if the feed is offline. */ }
      await writeCache(directory, hostedFilename, { attemptedAt: now.getTime(), ok: Boolean(updated), snapshot }).catch(() => {});
      return updated ?? rows;
    })().finally(() => hostedRefreshes.delete(key)));
  }
  return withHosted(await hostedRefreshes.get(key));
}

function sourcesOf(catalog) {
  if (!catalog) return {};
  if (catalog.catalogs) return catalog.catalogs;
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

// List prices for one ending, best evidence first:
// 1. cached rows inside the eight-day window (a live refresh or a recent one);
// 2. otherwise the bundled snapshot as a dated estimate, or older cached rows if they are at least as new.
// Without a snapshot for the ending, an older cached price is never shown. Rows from the snapshot carry
// bundled: true. A live or shop-confirmed quote replaces all of these later.
// Snapshot-only registrars (Cloudflare) join by registrar: a fresh cached row for that registrar wins, else its dated
// snapshot row. Fresh data from the other shops never discards them.
export function datedListPrices(catalog, tld, now = new Date(), bundled = bundledCatalog) {
  if (catalog?.hostedRows?.has(tld)) return listedPrices(catalog, tld);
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
  const child = spawn(process.execPath, capabilityArgs(['--refresh-prices']), {
    detached: true, stdio: 'ignore',
    env: { ...process.env, DOMAIN_HOUND_OPEN: 'off', DOMAIN_HOUND_PRICE_CACHE: fileURLToPath(directory) },
  });
  child.on('error', () => {});
  child.unref();
}

export async function getNameCatalog({ directory = cacheDir, now = new Date(), scheduleRefresh = startRefresh,
  coldWaitMs = 1900, fetcher, env = process.env, catalogFetcher = !fetcher && scheduleRefresh === startRefresh &&
    env.DOMAIN_HOUND_TEST !== '1' ? globalThis.fetch : undefined, cachedOnly = false } = {}) {
  const saved = await loadPriceCatalog({ directory, now, catalogFetcher: cachedOnly ? undefined : catalogFetcher });
  if (cachedOnly || saved?.hostedRows) return saved;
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
        const catalog = await loadCachedCatalog(directory);
        if (catalog) return catalog;
      }
    }
  }
  return saved;
}

export function listedPrices(catalog, tld) {
  if (catalog?.hostedRows?.has(tld)) return catalog.hostedRows.get(tld);
  const sources = sourcesOf(catalog);
  const listed = primaryShops.flatMap(id => sources[id]?.prices[tld] ? [{
    ...sources[id].prices[tld], id, checkedAt: sources[id].checkedAt,
  }] : []);
  if (!listed.length && sources.gandi?.prices[tld]) {
    listed.push({ ...sources.gandi.prices[tld], id: 'gandi', checkedAt: sources.gandi.checkedAt });
  }
  for (const id of snapshotShops) {
    if (sources[id]?.prices[tld]) listed.push({ ...sources[id].prices[tld], id, checkedAt: sources[id].checkedAt });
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
  return rows.map(row => offer(row.id, domain, {
    firstYear: row.firstYear, regularFirstYear: row.firstYear, renewal: row.renewal,
    transferPrice: row.transfer, regularTransferPrice: row.transfer,
    evidence: 'shop', source: row.bundled ? 'bundled' : 'saved', checkedAt: row.checkedAt,
  }));
}
