import '../../test-support/isolated-cache.mjs';
import assert from 'node:assert/strict';
import { Resolver } from 'node:dns/promises';
import fs, { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkCanaryDomains, countingFetch, nameChecks, priceChecks, randomLabel, registryChecks, registryEndings, requestLimit, runCanary, summarize }
  from '../../scripts/canary.mjs';
import { datedListPrices, loadPriceCatalog, refreshHostedPrices } from './price-catalog.mjs';

const now = new Date('2026-11-24T06:17:00Z');
const checkedAt = now.toISOString();
const label = 'qwertyuiopasdfghjk';

test('the canary drains a registry write before removing its cache and keeps the summary on cleanup failure', { timeout: 25_000 }, async t => {
  const originalRm = rm;
  const originalRead = readFile;
  const originalWrite = writeFile;
  const cacheFile = 'rdap-' + label + '.com.json';
  let folder;
  let writing = false;
  let removing = false;
  let fetchedAutocomplete = false;
  let releaseWrite;
  let markWritten;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  const written = new Promise(resolve => { markWritten = resolve; });
  t.after(async () => {
    releaseWrite();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    if (folder) await originalRm(folder, { recursive: true, force: true });
  });
  const stderr = t.mock.method(console, 'error', () => {});
  t.mock.method(Resolver.prototype, 'resolveNs', async domain => domain === 'google.com' ? ['ns.example'] : []);
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname } = new URL(url);
    if (pathname === '/rdap/dns.json') {
      return Response.json({ services: [[registryEndings, ['https://registry.example/']]] });
    }
    if (pathname === '/complete/search') {
      fetchedAutocomplete = true;
      return Response.json(['spotify', ['spotify music']]);
    }
    return new Response(null, { status: 404 });
  });
  t.mock.method(fs, 'writeFile', async (file, ...args) => {
    if (!String(file).includes(cacheFile + '.')) return originalWrite(file, ...args);
    writing = true;
    await writeGate;
    await originalWrite(file, ...args);
    writing = false;
    markWritten();
  });
  t.mock.method(fs, 'readFile', async (file, ...args) => {
    const data = await originalRead(file, ...args);
    // This is the summary's last read. Give cleanup the first turn if it does not wait for the writer.
    if (fetchedAutocomplete && String(file).endsWith('/google-autocomplete-spotify.json')) {
      setImmediate(() => { if (!removing) releaseWrite(); });
    }
    return data;
  });
  t.mock.method(fs, 'rm', async (path, options) => {
    folder = path;
    removing = true;
    if (writing) {
      // Reproduce rm's race between deleting the entries it saw and removing the directory.
      const entries = await readdir(path);
      await Promise.all(entries.map(entry => originalRm(join(path, entry), { recursive: true })));
      releaseWrite();
      await written;
      await rmdir(path);
    }
    assert.ok((await readdir(path)).includes(cacheFile));
    assert.ok(options.maxRetries > 0 && options.retryDelay > 0);
    // Model a filesystem failure that persists through the requested retries.
    throw Object.assign(new Error('still busy'), { code: 'ENOTEMPTY' });
  });
  syncBuiltinESMExports();

  const summary = await runCanary({ now, label });
  assert.equal(summary.ok, false);
  assert.ok(summary.failures.includes('Dynadot price list'));
  assert.deepEqual(summary.checks.find(row => row.source === 'Google autocomplete'),
    { source: 'Google autocomplete', ok: true, detail: '1 suggestions' });
  const warnings = stderr.mock.calls.map(call => String(call.arguments[0])).filter(message => message.startsWith('Canary:'));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Canary: cache cleanup failed[^\r\n]*\(ENOTEMPTY\)$/);
});

test('the daily domain check consumes a hosted snapshot and preserves the observation dates offline', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'hound-fake-canary-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const directory = pathToFileURL(folder + sep);
  const now = new Date('2026-12-06T12:00:00Z');
  const checkedAt = '2026-12-05T00:00:00.000Z';
  let catalogRequests = 0;
  const options = { directory, now, cachedOnly: true, resolveNs: async () => [], queryWhois: async () => '',
    fetcher: async () => new Response(null, { status: 404 }),
    catalogFetcher: async (url, init) => {
      catalogRequests++;
      const { pathname, search } = new URL(url);
      assert.equal(pathname, '/v1/prices');
      assert.equal(search, '');
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.body, undefined);
      const rows = registryEndings.flatMap(ending => [
        { shop: 'dynadot', ending, firstYear: 17, renewal: 21, transfer: 19, checkedAt,
          source: 'https://registrar.example/pricing' },
        { shop: 'gandi', ending, firstYear: 1, renewal: 2, checkedAt: '2026-11-20T00:00:00.000Z',
          source: 'https://prices.example/pricing' },
      ]);
      return Response.json({ version: 1, currency: 'USD', rows });
    },
  };
  const listCheck = async options => (await checkCanaryDomains(label, options)).find(row => row.source === 'check_domains list prices');
  assert.deepEqual(await listCheck(options), { source: 'check_domains list prices', ok: true, priceListDate: '2026-12-05' });
  const cached = await loadPriceCatalog({ directory, now });
  assert.ok(datedListPrices(cached, 'sh', now).some(row => row.bundled));
  const dynadot = datedListPrices(cached, 'com', now).find(row => row.id === 'dynadot');
  assert.equal(dynadot.checkedAt, checkedAt);
  assert.equal(dynadot.transfer, 19);
  assert.equal(dynadot.source, 'https://registrar.example/pricing');
  assert.deepEqual(await listCheck(options), { source: 'check_domains list prices', ok: true, priceListDate: '2026-12-05' });
  assert.equal(catalogRequests, 1);
  const later = { ...options, now: new Date('2026-12-10T12:00:00Z'), catalogFetcher: async () => { throw new Error('offline'); } };
  assert.deepEqual(await listCheck(later), { source: 'check_domains list prices', ok: false, priceListDate: '2026-12-05',
    detail: 'priced 12 of 12 endings; list date 2026-12-05' });
});

test('a later feed cannot roll cached observations back and a newer not-sold row removes its offer', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'hound-price-feed-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const directory = pathToFileURL(folder + sep);
  const com = { shop: 'spaceship', ending: 'com', firstYear: 9, renewal: 11,
    checkedAt: '2026-12-06T00:00:00.000Z', source: 'https://registrar.example/pricing' };
  const feed = (at, row) => refreshHostedPrices({ directory, now: new Date(at),
    catalogFetcher: () => Response.json({ version: 1, currency: 'USD', rows: [row] }) });
  await feed('2026-12-06T01:00Z', com);
  const later = new Date('2026-12-06T08:00Z');
  await feed(later, { ...com, firstYear: 20, checkedAt: '2026-12-05T09:00:00.000Z' });
  assert.equal(datedListPrices(await loadPriceCatalog({ directory, now: later }), 'com', later)[0].firstYear, 9);
  const afternoon = new Date('2026-12-06T16:00Z');
  await feed(afternoon, { shop: com.shop, ending: com.ending, source: com.source, status: 'not sold',
    checkedAt: '2026-12-06T10:00:00.000Z' });
  assert.deepEqual(datedListPrices(await loadPriceCatalog({ directory, now: afternoon }), 'com', afternoon), []);
});

test('the canary uses an 18-letter random name and refuses its 70th request while spacing Google hosts', async () => {
  assert.match(randomLabel(), /^[a-z]{18}$/);
  assert.equal(randomLabel(4, () => 0), 'aaaa');
  assert.equal(requestLimit, 69);
  const waits = [];
  const fetcher = countingFetch(async () => new Response('ok'), { limit: 3, spacing: 600, wait: async ms => { waits.push(ms); } });
  await fetcher('https://pubapi.registry.google/rdap/domain/example.app');
  await fetcher('https://www.google.com/complete/search?q=example');
  await fetcher('https://rdap.verisign.com/com/v1/domain/example.com');
  await assert.rejects(fetcher('https://itunes.apple.com/search?term=example'), /budget of 3 reached/);
  assert.equal(fetcher.count, 3);
  assert.equal(fetcher.refused, 1);
  assert.deepEqual(fetcher.hosts, { 'pubapi.registry.google': 1, 'www.google.com': 1, 'rdap.verisign.com': 1 });
  assert.equal(waits.length, 1);
  assert.ok(waits[0] > 0 && waits[0] <= 600);
});

test('each keyless live price list must be refreshed and at most three days old', () => {
  const prices = { com: { shop: 'x', firstYear: 9, renewal: 10 } };
  const fresh = { catalogs: { spaceship: { checkedAt, prices }, porkbun: { checkedAt, prices }, dynadot: { checkedAt, prices } } };
  assert.ok(priceChecks(fresh, now).every(check => check.ok));
  const old = new Date(+now - 4 * 86_400_000).toISOString();
  const checks = priceChecks({ catalogs: { porkbun: { checkedAt: old, prices }, dynadot: { checkedAt, prices },
    gandi: { checkedAt, prices: { so: prices.com } } } }, now);
  assert.deepEqual(checks.map(check => [check.source, check.ok]), [['Porkbun price list', false],
    ['Dynadot price list', true], ['Gandi price list', true]]);
  assert.equal(checks[0].detail, 'last refreshed ' + old);
  assert.equal(priceChecks(null, now)[1].detail, 'no valid prices returned');
});

test('every registry must settle the random name as free, google.com must be taken and list prices must be fresh', () => {
  const listPrices = Object.fromEntries(registryEndings.map(ending => [ending, { now: 9, renew: 10, shop: 'Spaceship' }]));
  const good = { priceListDate: '2026-11-24', listPrices, names: [
    { name: label, free: registryEndings.map(d => ({ d, s: 'nc' })) }, { name: 'google.com', taken: ['com'] }] };
  assert.ok(registryChecks(good, label, { now }).every(check => check.ok));
  const bad = { priceListDate: '2026-11-20', listPrices, names: [
    { name: label, free: registryEndings.filter(d => !['app', 'io'].includes(d)).map(d => ({ d, s: 'nc' })), shop_check: ['app'], taken: ['io'] },
    { name: 'google.com', free: [{ d: 'com', s: 'nc' }] }], shopCheckWhy: { app: 'Google Registry rate limit (HTTP 429)' } };
  const failed = registryChecks(bad, label, { now }).filter(check => !check.ok);
  assert.deepEqual(failed.map(check => check.source), ['Registry .app (Google Registry)', 'Registry .io (Identity Digital)',
    'Registry google.com (taken control)', 'check_domains list prices']);
  assert.equal(failed[0].detail, label + '.app came back unsettled: Google Registry rate limit (HTTP 429)');
  assert.equal(failed[1].detail, label + '.io came back taken');
  assert.match(failed[3].detail, /list date 2026-11-20/);
  assert.deepEqual(registryChecks({ error: 'Enter a valid name' }, label, { now }),
    [{ source: 'check_domains', ok: false, detail: 'Enter a valid name' }]);
});

test('the famous-name screen needs a live US mark, an App Store app and Google suggestions', () => {
  const sources = { USPTO: 100, 'App Store': 100 };
  const triage = { names: [{ competition: { US: 'Exact: SPOTIFY', AppStore: { name: 'Spotify' } } }], sources };
  assert.ok(nameChecks({ triage, suggestions: ['spotify', 'spotify premium'] }).every(check => check.ok));
  const failed = nameChecks({ triage: { names: [{}], sources: { 'App Store': 100 } }, suggestions: null });
  assert.deepEqual(failed.map(check => [check.source, check.ok, check.detail]), [
    ['USPTO trademark search', false, 'source did not answer'], ['iTunes Search (App Store)', false, 'no app named Spotify'],
    ['Google autocomplete', false, 'source did not answer']]);
});

test('a redirected request is counted and loses headers at the destination', async () => {
  const observed = [];
  const fetcher = countingFetch(async (url, init) => {
    observed.push([url, init]);
    return observed.length === 1 ? Response.redirect('https://second.example/tld', 302) : new Response('live');
  });
  const response = await fetcher('https://first.example/tld', { method: 'POST', body: '{}', headers: { Example: 'test' } });
  assert.equal(await response.text(), 'live');
  assert.equal(fetcher.count, 2);
  assert.deepEqual(observed[1], ['https://second.example/tld', { method: 'GET', headers: undefined, redirect: 'manual' }]);
});

test('the summary names every broken source, and the request budget is a failure of its own', () => {
  const summary = summarize([{ source: 'Registry .app (Google Registry)', ok: false }, { source: 'USPTO trademark search', ok: true },
    { source: 'Porkbun price list', ok: false }], { checkedAt, requests: 60, refused: 1 });
  assert.equal(summary.ok, false);
  assert.deepEqual(summary.failures, ['Registry .app (Google Registry)', 'Porkbun price list', 'Request budget']);
  const passing = summarize([{ source: 'USPTO trademark search', ok: true }], { checkedAt, requests: 21 });
  assert.deepEqual([passing.ok, passing.failures, passing.requests], [true, [], 21]);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(summary)));
});

test('the canary workflow runs daily at 06:17 UTC and on demand, and opens or updates one issue per broken source', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/canary.yml', import.meta.url), 'utf8');
  assert.match(workflow, /schedule:\r?\n\s+- cron: '17 6 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /permissions:\r?\n\s+contents: read\r?\n\s+issues: write/);
  assert.match(workflow, /node-version: lts\/\*/);
  assert.match(workflow, /node scripts\/canary\.mjs/);
  assert.match(workflow, /Canary: \$\{source\} broken|"Canary: \$source broken"/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(workflow, /secrets\./);
});

test('a stale Namecheap offer does not beat a recent alternative from the price feed', async () => {
  const { listQuote } = await import('./name-search.mjs');
  const now = new Date('2026-12-06T21:00:00.000Z');
  const row = { domain: 'paperheron.app', tld: 'app' };
  const catalog = { hostedRows: new Map([['app', [
    { id: 'namecheap', shop: 'Namecheap', firstYear: 7.68, renewal: 21.18, checkedAt: '2026-11-26T08:14:28.535Z' },
    { id: 'spaceship', shop: 'Spaceship', firstYear: 8.48, renewal: 14.69, checkedAt: '2026-12-03T21:00:00.000Z' },
  ]]]) };
  assert.equal(listQuote(catalog, row, now).shop, 'Spaceship');
  assert.equal(listQuote(catalog, row, new Date(+now + 1)).shop, 'Namecheap');
  assert.equal(datedListPrices(catalog, 'app', now).length, 2, 'the stale offer remains visible');
});

test('the bundled completed checkout keeps precedence over a same-day page price in a feed', () => {
  const regular = { id: 'spaceship', shop: 'Spaceship', firstYear: 12.62, renewal: 12.62,
    checkedAt: '2026-12-06T21:36:42.138Z' };
  const now = new Date('2026-12-07T21:00:00.000Z');
  const rows = row => datedListPrices({ hostedRows: new Map([['dev', [row]]]) }, 'dev', now);
  assert.equal(rows(regular)[0].firstYear, 8.48);
  assert.equal(rows({ ...regular, checkedAt: '2026-12-07T07:00:00.000Z' })[0].firstYear, 12.62);
});
