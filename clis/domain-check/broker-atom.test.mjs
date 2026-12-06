import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atomSearchUrl, lookupAtomListing } from './broker-atom.mjs';
import { readSitePage, saleFrom } from '../../name-context.mjs';

const domain = 'example.com';
const listing = { domain: 'Example.com', url: 'https://www.atom.com/name/example', price: 1250, currency: 'USD' };
const now = () => new Date('2026-11-25T15:00:00Z');
const reply = results => Response.json({ jsonrpc: '2.0', id: 1, result: { structuredContent: { success: true, results } } });

test('uses only the public Atom search and accepts a sourced exact-domain record', async () => {
  const result = await lookupAtomListing(domain, {
    now,
    fetcher: async (url, options) => {
      assert.equal(url, atomSearchUrl);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), {
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'search_brandable_domains', arguments: { concept: domain, page_size: 10 } },
      });
      return reply([{ ...listing, domain: 'anotherexample.com', price: 5 }, listing]);
    },
  });
  assert.deepEqual(result, {
    status: 'listed', url: atomSearchUrl, checkedAt: now().toISOString(),
    listingUrl: listing.url, price: { amount: 1250, currency: 'USD' },
  });
});

test('keeps semantic misses inconclusive and drops untrusted links, prices and responses', async () => {
  const lookup = fetcher => lookupAtomListing(domain, { now, fetcher });
  assert.equal((await lookup(async () => reply([{ ...listing, domain: 'example.net' }]))).status, 'no-exact-result');
  const fakeUrl = 'https://www.atom.com/name/other';
  assert.equal((await lookup(async () => reply([{ ...listing, url: fakeUrl }]))).status, 'unavailable');
  for (const price of ['1250', -1, 0]) {
    const result = await lookup(async () => reply([{ ...listing, price }]));
    assert.equal(result.status, 'listed');
    assert.equal(result.price, null);
  }
  assert.equal((await lookup(async () => Response.json({}, { status: 429 }))).status, 'unavailable');
  assert.equal((await lookup(async () => reply([{ ...listing, oversized: 'x'.repeat(97 * 1024) }]))).status, 'unavailable');
});

test('maps exact Atom landers and chooses the sale venue by fixed terms and price', async () => {
  const lander = 'https://domains.atom.com/lpd/name/example.com';
  const canonical = 'https://www.atom.com/name/example.com';
  const result = await lookupAtomListing(domain, { now, fetcher: async () => reply([{ ...listing, url: lander }]) });
  assert.equal(result.listingUrl, canonical);
  const ask = { state: 'listed', name: 'Atom', url: canonical, price: result.price, checkedAt: result.checkedAt };
  const siteAt = price => readSitePage(domain, new URL('https://' + domain),
    `<h1>example.com is for sale</h1><p>${price ? 'Asking price USD ' + price : 'Make an offer'}</p>`, result.checkedAt);
  assert.equal(saleFrom(domain, { site: siteAt(null), listing: ask }).url, canonical);
  assert.equal(saleFrom(domain, { site: siteAt(1300), listing: ask }).url, canonical);
  assert.equal(saleFrom(domain, { site: siteAt(1200), listing: ask }).url, 'https://example.com/');
  assert.equal(saleFrom(domain, { site: siteAt(1250), listing: ask }).url, 'https://example.com/');
  assert.equal(saleFrom(domain, { site: siteAt(1250), listing: { ...ask, price: { ...ask.price, currency: 'EUR' } } }).price, null);
});
