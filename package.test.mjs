// The npm package is one built script. These tests build it into a temporary folder and check that it runs on its own,
// installs nothing, reads only inlined files, and serves the same tools as the source checkout.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { capabilityArgs, capabilityDir } from './packaged.mjs';
import { buildPackage, inlinedFiles } from './scripts/build.mjs';
import { refreshSnapshot } from './scripts/snapshot-prices.mjs';
import { validCatalog } from './clis/domain-check/price-catalog.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('./', import.meta.url));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const messages = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'package-test', version: '1' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'naming_guide', arguments: {} } },
];

function exchange(script, cwd) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script], {
      cwd, timeout: 10_000, env: { ...process.env, DOMAIN_HOUND_LOCAL: '1', DOMAIN_HOUND_OPEN: 'off', DOMAIN_HOUND_STARTUP_TRACE: '' },
    }, (error, stdout) => {
      if (error) return reject(error);
      const replies = new Map(stdout.trim().split('\n').map(line => JSON.parse(line)).map(reply => [reply.id, reply.result]));
      resolve(replies);
    });
    child.stdin.end(messages.map(message => JSON.stringify(message)).join('\n') + '\n');
  });
}

let built;
const packaged = async t => {
  built ??= (async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'hound-package-'));
    return { outDir, ...await buildPackage({ outDir }) };
  })();
  const result = await built;
  return result;
};
test.after(async () => { if (built) await rm((await built).outDir, { recursive: true, force: true }); });

test('the packaged script runs alone from an empty folder with the same tools, version and capability', async t => {
  const { outfile, imports } = await packaged(t);
  const alone = await mkdtemp(join(tmpdir(), 'hound-alone-'));
  t.after(() => rm(alone, { recursive: true, force: true }));
  const script = join(alone, 'domain-hound.mjs');
  await copyFile(outfile, script);
  const text = await readFile(script, 'utf8');
  assert.match(text, /^#!\/usr\/bin\/env node\n/);
  // Zero runtime dependencies: the script imports only Node built-ins. The optional Playwright fallback is a computed
  // import, resolved from the user's project as before.
  assert.ok(imports.length > 0);
  assert.deepEqual(imports.filter(specifier => !isBuiltin(specifier)), []);

  const [fromPackage, fromSource] = await Promise.all([exchange(script, alone), exchange(join(root, 'bin/domain-hound.mjs'), alone)]);
  assert.deepEqual(fromPackage.get(1), fromSource.get(1));
  assert.equal(fromPackage.get(1).serverInfo.version, pkg.version);
  assert.deepEqual(fromPackage.get(2), fromSource.get(2), 'tool names, schemas and annotations are unchanged');
  assert.deepEqual(fromPackage.get(3), fromSource.get(3));

  // The server starts the capability as this same script with the capability flag.
  const options = { cwd: alone, env: { ...process.env, DOMAIN_HOUND_OPEN: 'off' } };
  const [capability, source] = await Promise.all([
    run(process.execPath, [script, '--domain-hound-capability', '--naming-method', '--about', 'a tide clock'], options),
    run(process.execPath, [join(root, 'clis/domain-check/index.mjs'), '--naming-method', '--about', 'a tide clock'], options),
  ]);
  assert.equal(capability.stdout, source.stdout);
  assert.match(capability.stdout, /^Naming recipe/);
});

test('every file the code reads at run time is inlined, and no bundled module reads beside itself', async t => {
  const { inputs, noticesFile } = await packaged(t);
  const ownModules = inputs.filter(path => !path.startsWith('node_modules/'));
  assert.ok(ownModules.includes('server.mjs') && ownModules.includes('clis/domain-check/index.mjs'));
  assert.ok(inputs.some(path => path.startsWith('node_modules/parse5/')), 'parse5 is bundled');
  const read = new Set();
  for (const path of ownModules) {
    const source = await readFile(join(root, path), 'utf8');
    for (const [, file] of source.matchAll(/\bpackage(?:File|Json)\('([^']+)'\)/g)) read.add(file);
    for (const [, file] of source.matchAll(/\basset\('([^']+)'\)/g)) read.add('assets/' + file);
    if (path === 'packaged.mjs') continue;
    // A file read or child process relative to import.meta.url would point beside the one packaged script.
    const uses = source.match(/import\.meta\.url/g) ?? [];
    const entryChecks = source.match(/isEntry\(import\.meta\.url\)/g) ?? [];
    assert.equal(uses.length, entryChecks.length, path + ' resolves a path from import.meta.url; use packaged.mjs');
  }
  assert.deepEqual([...read].sort(), [...inlinedFiles].sort());
  for (const path of inlinedFiles) await readFile(join(root, path));
  const notices = await readFile(noticesFile, 'utf8');
  for (const part of ['parse5@', 'entities@', 'SIL Open Font License', 'Creative Commons Attribution 4.0']) assert.ok(notices.includes(part), part);
});

test('the source checkout runs the capability from its own folder', () => {
  assert.equal(capabilityDir, join(root, 'clis/domain-check/'));
  assert.deepEqual(capabilityArgs(['--refresh-prices']), [join(root, 'clis/domain-check/index.mjs'), '--refresh-prices']);
});

test('snapshot refresh keeps blocked or incomplete shops and stops a multi-page shop on its first error', async () => {
  const current = JSON.parse(await readFile(join(root, 'clis/domain-check/price-snapshot.json'), 'utf8'));
  const checkedAt = '2026-12-06T10:00:00.000Z';
  const row = { shop: 'Gandi', firstYear: 12, renewal: 18 };
  current.catalogs.gandi = { checkedAt: '2026-11-20T00:00:00.000Z', prices: { com: row, io: row, dev: row } };
  const pricing = Object.fromEntries(Object.entries(current.catalogs.porkbun.prices).map(([ending, price]) => [ending, {
    registration: ending === 'com' ? 10 : price.firstYear, renewal: price.renewal, transfer: price.transfer,
  }]));
  const calls = [], gandiSteps = [];
  const snapshot = await refreshSnapshot(current, {
    now: () => new Date(checkedAt), log: () => {}, pause: async ms => { gandiSteps.push(ms); },
    fetcher: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      const { hostname, pathname } = new URL(url);
      calls.push(hostname);
      if (hostname === 'api.porkbun.com') return Response.json({ status: 'SUCCESS', pricing });
      if (hostname === 'www.spaceship.com') return new Response(null, { status: 403 });
      if (hostname === 'www.dynadot.com') return new Response('<title>Just a moment...</title>');
      if (hostname === 'pricing.registrar.cloudflare.com') return new Response('<table></table>');
      gandiSteps.push(pathname);
      if (!pathname.endsWith('/com')) return new Response(null, { status: 429 });
      return new Response('<script type="application/ld+json">' + JSON.stringify({ offers: ['create', 'renew'].map((sku, index) =>
        ({ sku: 'com_' + sku, price: 14 + index, priceCurrency: 'USD', availability: 'https://schema.org/InStock' })) }) + '</script>');
    },
  });
  assert.ok(validCatalog(snapshot));
  assert.equal(snapshot.checkedAt, checkedAt);
  assert.equal(snapshot.catalogs.porkbun.checkedAt, checkedAt);
  assert.equal(snapshot.catalogs.porkbun.prices.com.firstYear, 10);
  for (const id of ['spaceship', 'dynadot', 'cloudflare', 'gandi']) assert.deepEqual(snapshot.catalogs[id], current.catalogs[id]);
  assert.deepEqual(calls.sort(), ['api.porkbun.com', 'pricing.registrar.cloudflare.com', 'www.dynadot.com',
    'www.gandi.net', 'www.gandi.net', 'www.spaceship.com']);
  assert.deepEqual(gandiSteps, ['/en/domain/tld/com', 8000, '/en/domain/tld/io']);
});

test('snapshot refresh reads Porkbun from its official pricing API with one POST and can skip other shops', async () => {
  const current = JSON.parse(await readFile(join(root, 'clis/domain-check/price-snapshot.json'), 'utf8'));
  // Recorded response shape of POST https://api.porkbun.com/api/json/v3/pricing/get, with synthetic prices.
  const fixture = JSON.parse(await readFile(join(root, 'clis/domain-check/fixtures/porkbun-pricing-api.json'), 'utf8'));
  const checkedAt = '2026-12-06T10:00:00.000Z';
  const calls = [], lines = [];
  const snapshot = await refreshSnapshot(current, {
    shops: ['porkbun'], now: () => new Date(checkedAt), log: line => lines.push(line), pause: async () => {},
    fetcher: async (url, options) => {
      calls.push([url, options.method ?? 'GET']);
      // The API documents POST. A plain GET is what timed out on 5 Dec 2026.
      if (options.method !== 'POST') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      assert.equal(options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json(fixture);
    },
  });
  assert.deepEqual(calls, [['https://api.porkbun.com/api/json/v3/pricing/get', 'POST']]);
  assert.ok(validCatalog(snapshot));
  const porkbun = snapshot.catalogs.porkbun;
  assert.equal(porkbun.checkedAt, checkedAt);
  assert.equal(porkbun.source, 'https://api.porkbun.com/api/json/v3/pricing/get');
  assert.deepEqual(Object.keys(porkbun.prices).sort(), Object.keys(current.catalogs.porkbun.prices).sort());
  assert.deepEqual(porkbun.prices.com, { shop: 'Porkbun', firstYear: 10, renewal: 10.5, transfer: 10.25 });
  assert.deepEqual(porkbun.prices.ai, { shop: 'Porkbun', firstYear: 70, renewal: 70, transfer: 140 });
  assert.deepEqual(porkbun.prices.io, { shop: 'Porkbun', firstYear: 20, renewal: 45, transfer: 45 });
  assert.equal(porkbun.prices.si.transfer, null);
  for (const id of ['spaceship', 'dynadot', 'cloudflare']) assert.deepEqual(snapshot.catalogs[id], current.catalogs[id]);
  assert.ok(lines.includes('porkbun: 1 request(s), refreshed 19 rows'), lines.join('\n'));
  await assert.rejects(refreshSnapshot(current, { shops: ['namecheap'], fetcher: async () => assert.fail('no request') }),
    /Unknown shop: namecheap/);
});

test('the package installs nothing and the smoke keeps its hard cold-start ceilings', async () => {
  assert.equal(pkg.bin['domain-hound'], 'dist/domain-hound.mjs');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.bundleDependencies, undefined);
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts[script], undefined, script);
  assert.equal(pkg.scripts.prepack, 'node scripts/build.mjs');
  const smoke = await readFile(join(root, 'scripts/package-smoke.mjs'), 'utf8');
  assert.match(smoke, /const ceiling = \(value, max\) => Math\.min\(max, Number\(value\) \|\| max\);/);
  assert.match(smoke, /ceiling\(process\.env\.PACKAGE_SMOKE_MAX_INIT_MS, 30_000\)/);
  assert.match(smoke, /ceiling\(process\.env\.PACKAGE_SMOKE_MAX_LOOKUP_MS, 15_000\)/);
});
