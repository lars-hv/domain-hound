import './test-support/isolated-cache.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { shopSearchUrl } from './clis/domain-check/prices.mjs';
import { hostedClient } from './hosted.mjs';
import { hostedChecks, hostedResult } from './hosted-results.mjs';
import { checkedReferrals, fitPaidAnswer, paidBuyUrl, referralDisclosure } from './referrals.mjs';
import { resultPages } from './results.mjs';
import { shortDomainAnswer, shortDomainParts } from './short-answer.mjs';

const worker = 'https://domainhound-mcp.domainhound.workers.dev';
const fixed = 'https://mcp.domainhound.dev';
const go = (shop, domain, origin = worker, scope = 'npm') => origin + '/go/' + shop + '?d=' + domain + '&s=' + scope;
const checkedAt = '2026-12-01T12:00:00.000Z';
const name = 'lanternbay';
const offer = (shop, domain, first, renewal, extra = {}) => ({ shop, firstYearUsd: first, renewalUsd: renewal, firstPaymentUsd: first,
  threeYearUsd: first + 2 * renewal, minimumYears: 1, checkedAt, source: 'https://prices.example/' + shop.toLowerCase(),
  buyUrl: shopSearchUrl(shop.toLowerCase(), domain), ...extra });
const paid = (shop, domain, first, renewal, extra = {}) => offer(shop, domain, first, renewal,
  { buyUrl: go(shop.toLowerCase(), domain), paidLink: true, referralDisclosure, ...extra });

// One hosted /v1/check answer for lanternbay: .com and .dev available, the pick at Spaceship on .com.
function checkAnswer(make) {
  const com = name + '.com';
  const dev = name + '.dev';
  const comPrices = [make('Spaceship', com, 10, 12), make('Dynadot', com, 11, 13)];
  return { version: 1, query: { name, ascii: name, exactDomain: null }, complete: true,
    domains: [{ domain: com, ending: 'com', status: 'available', prices: comPrices },
      { domain: dev, ending: 'dev', status: 'available', prices: [make('Dynadot', dev, 9, 15)] },
      { domain: name + '.ai', ending: 'ai', status: 'taken', prices: [] }],
    choice: { pick: { domain: com, ...comPrices[0] } } };
}

function client(answer, env = {}, headers = []) {
  return hostedClient('9.9.9', { env: { DOMAIN_HOUND_API_URL: 'https://api.example.test', DOMAIN_HOUND_EMBED_CHECKS: 'off', ...env },
    fetchFn: async (input, init) => {
      headers.push(new Headers(init.headers));
      const url = new URL(input);
      assert.equal(url.pathname, '/v1/check');
      return Response.json(structuredClone(answer));
    } });
}
const lookup = host => host.check(name, [], AbortSignal.timeout(2000));
const urls = value => JSON.stringify(value).match(/https:\/\/[^"\s)]+/g) ?? [];

async function tempPages(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hound-referrals-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  return resultPages({ directory, env: { DOMAIN_HOUND_OPEN: 'off' } });
}

test('only the canonical fixed redirect for the same shop, exact domain and npm scope verifies', () => {
  const domain = 'lanternbay.com';
  const good = paid('Spaceship', domain, 10, 12);
  assert.equal(paidBuyUrl(good, domain), go('spaceship', domain));
  assert.equal(paidBuyUrl({ ...good, buyUrl: go('spaceship', domain, fixed) }, domain), go('spaceship', domain, fixed));
  const rejected = {
    'other domain': [good, 'lanternbay.dev'],
    'offer for another domain': [{ ...good, domain: 'lanternbay.dev' }, domain],
    'other shop in the path': [{ ...good, buyUrl: go('dynadot', domain) }, domain],
    'shop name instead of id': [{ ...good, buyUrl: go('Spaceship', domain) }, domain],
    'web scope': [{ ...good, buyUrl: go('spaceship', domain, worker, 'web') }, domain],
    'extra tracking parameter': [{ ...good, buyUrl: go('spaceship', domain) + '&utm_source=x' }, domain],
    'parameters reordered': [{ ...good, buyUrl: worker + '/go/spaceship?s=npm&d=' + domain }, domain],
    fragment: [{ ...good, buyUrl: go('spaceship', domain) + '#x' }, domain],
    'plain http': [{ ...good, buyUrl: go('spaceship', domain).replace('https:', 'http:') }, domain],
    'other origin': [{ ...good, buyUrl: go('spaceship', domain, 'https://evil.example') }, domain],
    'look-alike origin': [{ ...good, buyUrl: go('spaceship', domain, 'https://domainhound-mcp.domainhound.workers.dev.evil.example') }, domain],
    'credentials': [{ ...good, buyUrl: go('spaceship', domain, 'https://user@domainhound-mcp.domainhound.workers.dev') }, domain],
    'missing paid flag': [{ ...good, paidLink: undefined }, domain],
    'string paid flag': [{ ...good, paidLink: 'true' }, domain],
    'changed disclosure': [{ ...good, referralDisclosure: 'We may earn a referral.' }, domain],
    'price-only shop': [{ ...good, shop: 'Porkbun', dataOnly: true, buyUrl: go('porkbun', domain) }, domain],
    'unknown shop': [{ ...good, shop: 'Example Shop', buyUrl: go('example', domain) }, domain],
    'domain not ascii lowercase': [{ ...good, buyUrl: go('spaceship', 'LanternBay.com') }, 'LanternBay.com'],
  };
  for (const [label, [value, target]] of Object.entries(rejected)) assert.equal(paidBuyUrl(value, target), null, label);
});

test('the referral header is sent only with the explicit local opt-in', async () => {
  for (const [env, expected] of [[{}, null], [{ DOMAIN_HOUND_REFERRALS: '0' }, null], [{ DOMAIN_HOUND_REFERRALS: 'true' }, null],
    [{ DOMAIN_HOUND_REFERRALS: '1' }, '1']]) {
    const headers = [];
    await lookup(client(checkAnswer(offer), env, headers));
    assert.ok(headers.length);
    for (const sent of headers) {
      assert.equal(sent.get('X-Domain-Hound-Client'), 'mcp/9.9.9');
      assert.equal(sent.get('X-Domain-Hound-Referrals'), expected, JSON.stringify(env));
    }
  }
});

test('a plain answer is unchanged with the switch on or off', async () => {
  const off = await lookup(client(checkAnswer(offer)));
  const on = await lookup(client(checkAnswer(offer), { DOMAIN_HOUND_REFERRALS: '1' }));
  assert.deepEqual(on, off);
  assert.deepEqual(off.domains, checkAnswer(offer).domains);
  assert.deepEqual(off.choice, checkAnswer(offer).choice);
  const answer = checkAnswer(offer);
  assert.equal(checkedReferrals(answer, true), answer);
});

test('paid links survive only when opted in and verified, otherwise every offer falls back to the plain shop link', async () => {
  const plain = await lookup(client(checkAnswer(offer)));
  // Switched off: the same answer as a plain one, even when the service sends paid fields anyway.
  assert.deepEqual(await lookup(client(checkAnswer(paid))), plain);
  const on = await lookup(client(checkAnswer(paid), { DOMAIN_HOUND_REFERRALS: '1' }));
  assert.equal(on.choice.pick.buyUrl, go('spaceship', 'lanternbay.com'));
  assert.equal(on.choice.pick.referralDisclosure, referralDisclosure);
  assert.deepEqual(on.domains.flatMap(row => row.prices.map(price => price.buyUrl)), [
    go('spaceship', 'lanternbay.com'), go('dynadot', 'lanternbay.com'), go('dynadot', 'lanternbay.dev')]);
  // Forged links: wrong domain, wrong shop, extra parameter, a go link in the evidence source.
  const forged = (shop, domain, first, renewal) => paid(shop, domain, first, renewal, shop === 'Spaceship'
    ? { buyUrl: go('spaceship', 'lanternbay.dev') } : domain.endsWith('.dev')
      ? { buyUrl: go('dynadot', domain) + '&ref=x', source: go('dynadot', domain) } : { buyUrl: go('spaceship', domain) });
  const rejected = await lookup(client(checkAnswer(forged), { DOMAIN_HOUND_REFERRALS: '1' }));
  assert.deepEqual(rejected.domains.map(row => row.prices.map(({ source, ...rest }) => rest)),
    plain.domains.map(row => row.prices.map(({ source, ...rest }) => rest)));
  assert.equal(rejected.domains[1].prices[0].source, shopSearchUrl('dynadot', 'lanternbay.dev'));
  assert.deepEqual(rejected.choice, plain.choice);
  assert.ok(urls(rejected).every(url => !url.includes('/go/')));
  assert.doesNotMatch(JSON.stringify(rejected), /paidLink|referralDisclosure/);
  const untrusted = (shop, domain, first, renewal) => paid(shop, domain, first, renewal,
    { buyUrl: 'https://untrusted.example/checkout' });
  assert.deepEqual(await lookup(client(checkAnswer(untrusted), { DOMAIN_HOUND_REFERRALS: '1' })), plain);
});

test('Porkbun keeps its hosted recommendation with referrals on or off', async () => {
  const answer = checkAnswer(offer);
  const domain = answer.domains[0].domain;
  const buyUrl = 'https://porkbun.com/checkout/search?q=' + domain;
  const quote = offer('Porkbun', domain, 4, 5, { buyUrl });
  answer.domains[0].prices.unshift(quote);
  answer.choice.pick = { ...quote, domain };
  const tracked = { ...quote, buyUrl: go('porkbun', domain), paidLink: true, referralDisclosure };
  const paidAnswer = structuredClone(answer);
  paidAnswer.domains[0].prices[0] = tracked;
  paidAnswer.choice.pick = { ...tracked, domain };
  assert.deepEqual(await lookup(client(paidAnswer)), await lookup(client(answer)));
  const on = await lookup(client(paidAnswer, { DOMAIN_HOUND_REFERRALS: '1' }));
  const ranked = hostedChecks([on], { endings: ['com'] })[0];
  assert.equal(ranked.choice.pick.shop, 'Porkbun');
  assert.equal(ranked.choice.pick.buyUrl, go('porkbun', domain));
});

test('generated names pass the same referral check', async () => {
  const domain = name + '.com';
  const generation = make => ({ version: 2, stage: 'final', complete: true, names: [{ name, why: 'Calm and clear',
    domain: { domain, ...make('Spaceship', domain, 10, 12) },
    domains: [{ domain, ending: 'com', status: 'available', prices: [make('Spaceship', domain, 10, 12)] }] }] });
  const generator = (answer, env = {}) => hostedClient('9.9.9', { env: { DOMAIN_HOUND_API_URL: 'https://api.example.test',
    DOMAIN_HOUND_EMBED_CHECKS: 'off', ...env }, fetchFn: async () => Response.json(structuredClone(answer)) });
  const run = (answer, env) => generator(answer, env).generate({ idea: 'a calm harbour app' }, AbortSignal.timeout(2000));
  const plain = await run(generation(offer));
  assert.deepEqual(await run(generation(paid)), plain);
  const on = await run(generation(paid), { DOMAIN_HOUND_REFERRALS: '1' });
  assert.equal(on.names[0].domain.buyUrl, go('spaceship', domain));
  assert.equal(on.names[0].domains[0].prices[0].buyUrl, go('spaceship', domain));
  const forged = await run(generation((shop, d, ...rest) => paid(shop, d, ...rest, { referralDisclosure: 'Trust us.' })),
    { DOMAIN_HOUND_REFERRALS: '1' });
  assert.deepEqual(forged, plain);
});

test('paid links never change the pick, the order or the price text', async () => {
  const plain = hostedChecks([await lookup(client(checkAnswer(offer)))], {});
  const withPaid = hostedChecks([await lookup(client(checkAnswer(paid), { DOMAIN_HOUND_REFERRALS: '1' }))], {});
  const strip = value => JSON.parse(JSON.stringify(value).replace(/https:\/\/domainhound-mcp\.domainhound\.workers\.dev\/go\/(\w+)\?d=([a-z.]+)&s=npm/g,
    (_, shop, domain) => shopSearchUrl(shop, domain)).replace(/,"paidLink":true,"referralDisclosure":"[^"]+"/g, ''));
  assert.deepEqual(strip(withPaid), plain);
  // Budgets and preferred endings pick the same offer either way.
  for (const args of [{ endings: ['dev'] }, { budget: 10 }, { endings: ['com', 'dev'], budget: 50 }]) {
    const a = hostedChecks([await lookup(client(checkAnswer(offer)))], args)[0].choice.pick;
    const b = hostedChecks([await lookup(client(checkAnswer(paid), { DOMAIN_HOUND_REFERRALS: '1' }))], args)[0].choice.pick;
    assert.equal(b?.domain, a?.domain, JSON.stringify(args));
    assert.equal(b?.shop, a?.shop, JSON.stringify(args));
  }
  const lines = hostedResult(plain, {}).lines;
  const paidLines = hostedResult(withPaid, {}).lines;
  assert.deepEqual(strip(paidLines.filter(line => line !== referralDisclosure)), lines);
  assert.equal(paidLines.filter(line => line === referralDisclosure).length, 1);
  assert.ok(paidLines.some(line => line.startsWith('[Spaceship](' + go('spaceship', 'lanternbay.com') + ')')));
  assert.doesNotMatch(lines.join('\n'), /\/go\/|referral/);
});

test('the results page shows verified paid Buy links with the disclosure and keeps the plain page byte for byte', async t => {
  const pages = await tempPages(t);
  const page = async checks => {
    const result = await pages({ ...hostedResult(checks, {}), checkedAt }, {});
    return { result, body: (await readFile(new URL(result.resultPage), 'utf8')).split('<body>')[1] };
  };
  const plain = await page(hostedChecks([await lookup(client(checkAnswer(offer)))], {}));
  assert.doesNotMatch(plain.body, /\/go\/|sponsored|referral/);
  const withPaid = await page(hostedChecks([await lookup(client(checkAnswer(paid), { DOMAIN_HOUND_REFERRALS: '1' }))], {}));
  assert.ok(withPaid.body.includes('rel="sponsored" href="' + go('spaceship', 'lanternbay.com').replaceAll('&', '&amp;') + '">Buy at Spaceship'));
  assert.ok(withPaid.body.includes(referralDisclosure));
  assert.ok(withPaid.body.indexOf('data-domain="lanternbay.com"') < withPaid.body.indexOf('data-domain="lanternbay.dev"'));
  assert.equal(withPaid.body.match(/Hound’s pick/g).length, plain.body.match(/Hound’s pick/g).length);
  // A quote that skipped the client check (forged paid fields) gets the plain link and no disclosure.
  const forged = hostedChecks([checkAnswer((shop, domain, ...rest) => paid(shop, domain, ...rest, { buyUrl: go('spaceship', 'other.com') }))], {});
  const rejected = await page(forged);
  assert.doesNotMatch(rejected.body, /\/go\/|sponsored|referral/);
  assert.ok(rejected.body.includes('href="' + shopSearchUrl('spaceship', 'lanternbay.com') + '">Buy at Spaceship'));
  assert.doesNotMatch(rejected.result.say, /\/go\/|We may earn a referral/);
});

test('a paid answer over 25 KB keeps the recommendation within the reply limit', () => {
  const domain = 'lanternbay.com';
  const answer = (make, buyLine) => {
    const quote = make('Spaceship', domain, 10, 12);
    const text = '| Best | lanternbay.com | available | $10.00 | $12.00 | Spaceship |' + buyLine + '\n\nTaken: lanternbay.ai';
    const display = 'Available · lanternbay.com\n[Spaceship](' + quote.buyUrl + ') · $10.00 first year'
      + (buyLine ? '\n' + referralDisclosure : '') + '\nDated list prices';
    return { content: [{ type: 'text', text }, { type: 'text', text: 'Share these checked facts.' }], isError: false,
      structuredContent: { answer: text, display, checks: [{ domains: [{ domain, prices: [quote] }], choice: { pick: { domain, ...quote } } }],
        padding: 'x'.repeat(26_000),
        ...(buyLine && { buy: { domain, shop: 'Spaceship', url: quote.buyUrl, paidLink: true, referralDisclosure } }) } };
  };
  const plain = answer(offer, '');
  const withPaid = answer(paid, '\n\nBuy: [lanternbay.com at Spaceship](' + go('spaceship', domain) + '). ' + referralDisclosure);
  const compact = fitPaidAnswer(withPaid);
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 25_000);
  assert.equal(compact.structuredContent.evidence[0].pick.buyUrl, shopSearchUrl('spaceship', domain));
  assert.doesNotMatch(JSON.stringify(compact), /\/go\/|paidLink|We may earn a referral/);
  assert.equal(fitPaidAnswer(plain), plain);
  const small = { ...withPaid, structuredContent: { ...withPaid.structuredContent, padding: '' } };
  assert.equal(fitPaidAnswer(small), small);
});

test('the short answer adds one Buy line only for a paid recommended offer and stays small', async () => {
  const plainCheck = hostedChecks([await lookup(client(checkAnswer(offer)))], {})[0];
  const paidCheck = hostedChecks([await lookup(client(checkAnswer(paid), { DOMAIN_HOUND_REFERRALS: '1' }))], {})[0];
  const plain = shortDomainParts(plainCheck);
  assert.equal(plain.buy, null);
  assert.equal(plain.text, shortDomainAnswer(plainCheck));
  assert.doesNotMatch(plain.text, /Buy|\/go\/|referral/);
  const withPaid = shortDomainParts(paidCheck);
  const buyLine = 'Buy: [lanternbay.com at Spaceship](' + go('spaceship', 'lanternbay.com') + '). ' + referralDisclosure;
  assert.ok(withPaid.text.includes('|\n\n' + buyLine + '\n\n'), withPaid.text);
  assert.equal(withPaid.text.replace('\n\n' + buyLine, ''), plain.text);
  assert.deepEqual(withPaid.buy, { domain: 'lanternbay.com', shop: 'Spaceship', url: go('spaceship', 'lanternbay.com'),
    paidLink: true, referralDisclosure });
  assert.ok(Buffer.byteLength(withPaid.text) < 25_000);
  // Paid offers that are not the recommendation get no Buy line.
  const otherPick = { ...paidCheck, choice: { pick: { domain: 'lanternbay.dev', ...offer('Dynadot', 'lanternbay.dev', 9, 15) } } };
  assert.equal(shortDomainParts(otherPick).buy, null);
  assert.doesNotMatch(shortDomainParts(otherPick).text, /Buy:|\/go\//);
});
