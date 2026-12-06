import './test-support/isolated-cache.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { shopSearchUrl } from './clis/domain-check/prices.mjs';
import { hostedClient } from './hosted.mjs';
import { hostedResult } from './hosted-results.mjs';
import { resultPages } from './results.mjs';
import { shortDomainAnswer } from './short-answer.mjs';

const domain = 'lanternbay.com';
const name = 'lanternbay';
const checkedAt = '2026-12-01';
const direct = shopSearchUrl('spaceship', domain);
const tracked = 'https://mcp.domainhound.dev/go/spaceship?d=' + domain + '&s=npm';
const offer = { shop: 'Spaceship', firstYearUsd: 10, renewalUsd: 12, firstPaymentUsd: 10, threeYearUsd: 34,
  minimumYears: 1, checkedAt, source: 'https://prices.example/spaceship', buyUrl: direct };
const marked = { ...offer, buyUrl: tracked, paidLink: true, referralDisclosure: 'We may earn a referral.' };
const check = price => ({ version: 1, query: { name, ascii: name, exactDomain: null }, complete: true, checkedAt,
  domains: [{ domain, ending: 'com', status: 'available', prices: [price] }], choice: { pick: { domain, ...price } } });

function client(answer, headers = []) {
  return hostedClient('9.9.9', { env: { DOMAIN_HOUND_API_URL: 'https://api.example.test', DOMAIN_HOUND_EMBED_CHECKS: 'off',
    DOMAIN_HOUND_REFERRALS: '1' }, fetchFn: async (_, init) => {
    headers.push(new Headers(init.headers));
    return Response.json(answer);
  } });
}

const lookup = host => host.check(name, [], AbortSignal.timeout(2000));

test('hosted checks and picks replace tracked links with exact direct shop links regardless of the old switch', async () => {
  const headers = [];
  const plain = await lookup(client(check(offer)));
  for (const buyUrl of [tracked, tracked.replace(domain, 'other.example'), 'https://untrusted.example/checkout']) {
    assert.deepEqual(await lookup(client(check({ ...marked, buyUrl }), headers)), plain);
  }
  assert.ok(headers.length);
  assert.ok(headers.every(sent => !sent.has('X-Domain-Hound-Referrals')));
});

test('generated picks and nested offers use direct links even when the hosted service sends referrals', async () => {
  const answer = { version: 2, stage: 'final', complete: true, names: [{ name, domain: { domain, ...marked },
    domains: [{ domain, ending: 'com', status: 'available', prices: [marked], morePrices: [{ ...marked, source: tracked }] }] }] };
  const result = await client(answer).generate({ idea: 'A tide clock' }, AbortSignal.timeout(2000));
  const [entry] = result.names;
  assert.deepEqual(entry.domain, { domain, ...offer });
  assert.deepEqual(entry.domains[0].prices, [offer]);
  assert.deepEqual(entry.domains[0].morePrices, [{ ...offer, source: direct }]);
});

test('short replies and local hosted receipts put checkout links on the registrar name', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hound-direct-links-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const answer = await lookup(client(check(marked)));
  const pages = resultPages({ directory, env: { DOMAIN_HOUND_OPEN: 'off' } });
  const page = await pages(hostedResult([answer], {}), {});
  const body = await readFile(new URL(page.resultPage), 'utf8');
  const text = shortDomainAnswer(answer);
  assert.ok(text.includes('[Spaceship](' + direct + ')'));
  assert.ok(body.includes('href="' + direct + '">Spaceship</a>'));
  assert.doesNotMatch(text + body, /\/go\/|We may earn a referral|rel="sponsored"|>Buy at|Buy:|Grab it/);
});
