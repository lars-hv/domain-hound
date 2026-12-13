import '../../test-support/isolated-cache.mjs';
import assert from 'node:assert/strict';
import { Resolver } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { documentedWhois, lookupRegistrations, resetWhoisPacing, whoisCooldownMs, whoisSpacing } from './registry.mjs';

test('routes .co directly and settles a rate-limited .me/.io batch via registry WHOIS', async t => {
  const path = await mkdtemp(join(tmpdir(), 'hound-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const requests = [];
  const referrals = [];
  const options = {
    directory: pathToFileURL(path + '/'),
    resolveNs: async () => [],
    timeLeft: () => 5000,
    fetcher: async value => {
      requests.push(value);
      if (value.startsWith('https://rdap.registry.co/co/domain/')) return new Response(null, { status: 404 });
      assert.match(value, /^https:\/\/rdap\.identitydigital\.services\/rdap\/domain\//);
      return new Response(null, { status: 429, headers: { 'Retry-After': '3600' } });
    },
    queryWhois: async (host, term) => {
      if (host === 'whois.iana.org') {
        referrals.push(term);
        return 'whois: whois.nic.' + term + '\n';
      }
      assert.equal(host, 'whois.nic.' + term.split('.').at(-1));
      if (term === 'sample.me') return 'Domain Name: sample.me\r\n';
      if (term === 'unknown.io') return 'Temporary failure, try again later\r\n';
      return 'Domain not found.\r\n\r\nTerms of Use: If too many queries are received, queries may be throttled.\r\n';
    },
  };
  const batch = ['example.co', 'example.io', 'sample.me', 'unknown.io'].map(domain => ({
    domain, tld: domain.split('.').at(-1),
  }));
  const result = await lookupRegistrations(batch, options);
  assert.deepEqual(result.map(({ status, source }) => [status, source]), [
    ['free', 'rdap'], ['free', 'whois'], ['taken', 'whois'], ['unknown', 'whois'],
  ]);
  assert.match(result[3].reason, /WHOIS returned no definitive answer/);
  // .io and .me use the registry WHOIS servers the IANA Root Zone Database lists, with no referral query.
  assert.deepEqual(referrals, []);
  assert.ok(requests.includes('https://rdap.registry.co/co/domain/example.co'));
  assert.ok(requests.filter(url => url.includes('identitydigital.services')).length <= 2);

  requests.length = 0;
  const [next] = await lookupRegistrations([{ domain: 'fresh.me', tld: 'me' }], options);
  assert.deepEqual(next, { status: 'free', source: 'whois' });
  assert.deepEqual(requests, []);
});

const identityBatch = domains => domains.map(domain => ({ domain, tld: domain.split('.').at(-1) }));

const co = [{ domain: 'example.co', tld: 'co' }];
const rdapOptions = { directory: null, dnsFirst: false, rdapAttempts: 1, resolveNs: async () => [] };
const redirect = (location, status = 302) => new Response(null, { status, headers: { Location: location } });

test('RDAP follows three public HTTPS redirects with one deadline and preserves the registry answer', async () => {
  const requests = [];
  const expires = '2028-01-01T00:00:00Z';
  const replies = [redirect('/rdap/example.co', 301), redirect('https://registry.example.org/next', 307),
    redirect('./final', 308), Response.json({ events: [{ eventAction: 'expiration', eventDate: expires }] })];
  const [result] = await lookupRegistrations(co, { ...rdapOptions, readExpiry: true, fetcher: async (url, init) => {
    requests.push({ url, ...init });
    return replies.shift();
  } });
  assert.deepEqual(result, { status: 'taken', source: 'rdap', forSale: false, expires });
  assert.deepEqual(requests.map(row => row.url), ['https://rdap.registry.co/co/domain/example.co',
    'https://rdap.registry.co/rdap/example.co', 'https://registry.example.org/next', 'https://registry.example.org/final']);
  assert.ok(requests.every(row => row.redirect === 'manual' && row.signal === requests[0].signal));
});

test('RDAP stops a redirect chain after three hops', async () => {
  let requests = 0;
  const [result] = await lookupRegistrations(co, { ...rdapOptions,
    fetcher: async () => redirect('/rdap/hop-' + ++requests) });
  assert.equal(result.status, 'unknown');
  assert.equal(requests, 4);
});

test('RDAP rejects insecure and local redirect destinations before calling fetch', async () => {
  for (const location of ['http://registry.example.org/', 'https://192.0.2.15/', 'https://[2001:db8::1]/',
    'https://localhost./', 'https://user@registry.example.org/']) {
    const requests = [];
    const [result] = await lookupRegistrations(co, { ...rdapOptions, fetcher: async (url, init) => {
      requests.push([url, init.redirect]);
      return redirect(location);
    } });
    assert.equal(result.status, 'unknown', location);
    assert.deepEqual(requests, [['https://rdap.registry.co/co/domain/example.co', 'manual']], location);
  }
});

test('the RDAP socket uses only public DNS answers at each hop', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const initial = 'rdap.registry.co';
  const next = 'registry.example.org';
  const publicAddress = '8.8.8.8';
  const resolved = [];
  t.mock.method(Resolver.prototype, 'resolve4', async host => {
    resolved.push(host);
    return host === initial ? [publicAddress, '10.0.0.2'] : ['127.0.0.2', '169.254.0.2'];
  });
  t.mock.method(Resolver.prototype, 'resolve6', async host => host === initial ? [] : ['fe80::1', 'fc00::1', '::1']);
  const connections = [];
  t.mock.method(https, 'get', (url, { lookup }, receive) => {
    const request = new EventEmitter();
    const { hostname } = new URL(url);
    lookup(hostname, { all: true }, (error, addresses) => {
      if (error) return request.emit('error', error);
      connections.push({ hostname, addresses });
      receive(Object.assign(Readable.from([]), {
        statusCode: 302, headers: { location: 'https://' + next + '/domain/example.co' },
      }));
    });
    return request;
  });
  const [result] = await lookupRegistrations(co, { ...rdapOptions, queryWhois: async () => '' });
  assert.equal(result.status, 'unknown');
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(resolved, [initial, next]);
  assert.deepEqual(connections, [{ hostname: initial, addresses: [{ address: publicAddress, family: 4 }] }]);
});

test('while Identity Digital RDAP cools down, .ai/.io/.me go to their IANA-listed WHOIS hosts, paced per host', async t => {
  resetWhoisPacing();
  const path = await mkdtemp(join(tmpdir(), 'hound-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const directory = pathToFileURL(path + '/');
  // An earlier run saw HTTP 429 with a long Retry-After: the cooldown is on disk.
  const { writeCache } = await import('./cache.mjs');
  await writeCache(directory, 'rdap-cooldown-rdap.identitydigital.services.json', { until: Date.now() + 3_600_000 });
  const rdap = [];
  const starts = [];
  let waits = 0;
  const result = await lookupRegistrations(identityBatch(['one.ai', 'two.ai', 'three.ai', 'one.io', 'one.me']), {
    directory, resolveNs: async () => [], timeLeft: () => 6000,
    // Simulate one late wake-up and then one early wake-up between the .ai queries.
    pause: ms => delay(ms + (waits++ === 0 ? 80 : -20)),
    fetcher: async url => {
      rdap.push(url);
      if (String(url).startsWith('https://data.iana.org/')) return Response.json({ services: [[['ai'], ['https://rdap.identitydigital.services/rdap/']]] });
      return new Response(null, { status: 500 });
    },
    queryWhois: async (host, term) => {
      assert.notEqual(host, 'whois.iana.org');
      starts.push({ host, term, at: performance.now() });
      return term.startsWith('two.') ? 'Domain Name: ' + term + '\r\n' : 'NOT FOUND\r\n';
    },
  });
  assert.deepEqual(result.map(row => [row.status, row.source]), [
    ['free', 'whois'], ['taken', 'whois'], ['free', 'whois'], ['free', 'whois'], ['free', 'whois']]);
  // No RDAP request goes to the cooling host.
  assert.ok(rdap.every(url => !String(url).includes('identitydigital')), rdap.join(' '));
  assert.deepEqual([...new Set(starts.map(row => row.host))].sort(), ['whois.nic.ai', 'whois.nic.io', 'whois.nic.me']);
  assert.equal(documentedWhois.get('ai'), 'whois.nic.ai');
  const ai = starts.filter(row => row.host === 'whois.nic.ai').map(row => row.at);
  assert.equal(ai.length, 3);
  for (let index = 1; index < ai.length; index++) {
    const gap = ai[index] - ai[index - 1];
    assert.ok(gap >= whoisSpacing.identity - 3, 'gap ' + gap);
  }
});

test('a WHOIS rate-limit notice stops queries to that host for this run and the next', async t => {
  resetWhoisPacing();
  const path = await mkdtemp(join(tmpdir(), 'hound-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const directory = pathToFileURL(path + '/');
  const queries = [];
  const options = {
    directory, resolveNs: async () => [], timeLeft: () => 5000, pause: async () => {},
    fetcher: async () => new Response(null, { status: 429, headers: { 'Retry-After': '3600' } }),
    queryWhois: async (host, term) => {
      queries.push(term);
      return 'WHOIS Rate Limit Exceeded\r\n';
    },
  };
  const first = await lookupRegistrations(identityBatch(['alpha.io', 'beta.io', 'gamma.io']), options);
  assert.equal(queries.length, 1);
  assert.ok(first.every(row => row.status === 'unknown'));
  assert.match(first.map(row => row.reason).join(' '), /HTTP 429/);
  // A new process reads the saved cooldown and sends nothing.
  resetWhoisPacing();
  const { readCache } = await import('./cache.mjs');
  const saved = await readCache(directory, 'whois-cooldown-whois.nic.io.json');
  assert.ok(saved.until > Date.now() + whoisCooldownMs - 60_000);
  await lookupRegistrations(identityBatch(['delta.io']), options);
  assert.equal(queries.length, 1);
});

test('reads DENIC, IIS, Punktum and EURid WHOIS answers', async t => {
  resetWhoisPacing();
  const path = await mkdtemp(join(tmpdir(), 'hound-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const replies = {
    'free.de': 'Domain: free.de\nStatus: free\n', 'taken.de': 'Domain: taken.de\nStatus: connect\n',
    'free.se': 'domain "free.se" not found.\n', 'taken.se': 'domain:           taken.se\nstate:            active\n',
    'free.eu': 'Domain: free.eu\nStatus: AVAILABLE\n', 'taken.eu': 'Domain: taken.eu\nStatus: REGISTERED\n',
    'free.dk': '# Hello\nNo entries found for the selected source.\n', 'taken.dk': 'Domain:               taken.dk\nStatus:               Active\n',
  };
  const batch = identityBatch(Object.keys(replies));
  const result = await lookupRegistrations(batch, {
    directory: pathToFileURL(path + '/'), resolveNs: async () => [], timeLeft: () => 5000, pause: async () => {},
    fetcher: async () => Response.json({ services: [] }),
    queryWhois: async (host, term) => host === 'whois.iana.org' ? 'refer: whois.nic.' + term + '\n' : replies[term],
  });
  assert.deepEqual(result.map(row => row.status), ['free', 'taken', 'free', 'taken', 'free', 'taken', 'free', 'taken']);
});

test('local fallback rechecks standard availability after ten minutes and Google availability after thirty', async t => {
  const path = await mkdtemp(join(tmpdir(), 'hound-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const directory = pathToFileURL(path + '/');
  const domains = identityBatch(['example.co', 'example.dev']);
  const initial = new Date('2026-11-26T12:00:00.000Z');
  const seen = [];
  const options = {
    directory, resolveNs: async () => [], dnsFirst: true, timeLeft: () => 3000,
    fetcher: async url => {
      if (new URL(url).hostname === 'data.iana.org') {
        return Response.json({ services: [[['dev'], ['https://pubapi.registry.google/rdap/']]] });
      }
      seen.push(new URL(url).pathname.split('/').at(-1));
      return Response.json({ errorCode: 404 }, { status: 404, headers: { 'content-type': 'application/rdap+json' } });
    },
  };
  const check = ms => lookupRegistrations(domains, { ...options, now: new Date(+initial + ms) });
  assert.ok((await check(0)).every(row => row.status === 'free'));
  assert.deepEqual(seen.sort(), ['example.co', 'example.dev']);
  seen.length = 0;
  await check(10 * 60_000);
  assert.deepEqual(seen, ['example.co']);
  seen.length = 0;
  await check(30 * 60_000);
  assert.deepEqual(seen.sort(), ['example.co', 'example.dev']);
});
