import { shopSearchUrl, shops } from './clis/domain-check/prices.mjs';
import { answerPolicy, affordableAdvice, appleSource, closeLabels, preferredEndings, saleFrom, siteHolder } from './name-context.mjs';
import { publicSources, registrySource } from './context-sources.mjs';
import { portfolioDomain } from './clis/portfolio/store.mjs';
import { fitsBudget, hostContext, marketEndings, namingDislikes, preferenceScore, rolePreference, validateHostContext } from './host-context.mjs';
import { playSearchLink } from './clis/domain-check/google-play.mjs';
import { geoInstruction, namingRecipe } from './clis/domain-check/naming-method.mjs';
import { asciiDomain, canRecommend, choosePick, defaultEndings, domainEnding, normalizeName, pickCapUsd, restrictedEndings, supportedEndings, validEligibility } from './clis/domain-check/name-search.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { checkSocialHandles, handlePriorities, pendingHandleRows, requestPlatforms } from './clis/domain-check/handles.mjs';
import { progressPrefix } from './clis/domain-check/progress.mjs';
import { attributed, attribution, errorText, localCheckNotice, md, progressText } from './display.mjs';
import { resultPages, resultsLine, shortPresentation } from './results.mjs';
import { watchDomain, watchTool } from './watch.mjs';
import { callPurchaseTool, purchaseToolNames, registeredTools, withCheckQuoteOffer, withWatchQuoteOffer } from './clis/spaceship/tools.mjs';
import { candidateFields, compactScore, compareScores, scoreEligible, scoreHandles, scoreName, validCandidate } from './clis/domain-check/name-score.mjs';
import { scoreLogger } from './clis/domain-check/score-log.mjs';
import { alternativeEndings, hostedClient, hostedDebug } from './hosted.mjs';
import { checkLines, generatedChecks, hostedChecks, hostedResult, reuseVariantTrademarks, visibleChecks, withPriceOffers } from './hosted-results.mjs';
import { doneGuidance, shortBatchAnswer, shortDomainParts, shortIdeaAnswer } from './short-answer.mjs';
import { checkedReferrals, plainOffer } from './referrals.mjs';
import { capabilityArgs, capabilityDir, isEntry, packageJson } from './packaged.mjs';
import { batchAnswer, batchArguments, batchFacts, batchGeneration, checkBatch, maxBatch } from './batch.mjs';

// The capability ships inside the package; tests inject another directory through serve({ cwd }).
export { capabilityDir };
// One version for the server, package and manifests; the release workflow checks the tag against it.
const serverVersion = packageJson('package.json').version;
// Each call answers within this budget, leaving a second under the clients' 15-second limit for formatting and
// transport. A lookup that needs longer keeps running, and a repeated call with the same input collects it.
const timeoutMs = 14_000;
// A lookup still running after this long is stopped.
const maxLookupMs = 120_000;
const hostedLookupMs = 34_000;
const hostedFirstAnswerMs = 4_000;
// Keep completed evidence stable for repeated calls during a short naming session.
const keepFinishedMs = 120_000;
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// Letters may be non-ASCII (æøå, é): such a name or domain is checked as its punycode form. The ranges skip
// spaces, punctuation and symbols without needing a Unicode-aware regular expression in the client.
const letter = 'A-Za-z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u1FFF\\u3040-\\uD7FF\\uF900-\\uFDCF';
const entryPattern = new RegExp('^[' + letter + '](?:[' + letter + '-]{0,61}[' + letter + '])?'
  + '(?:\\.(?:[cC][oO]\\.[uU][kK]|[A-Za-z]{2,63}|[xX][nN]--[A-Za-z0-9](?:[A-Za-z0-9-]{0,57}[A-Za-z0-9])?))?$');
const nameSchema = { type: 'string', minLength: 1, maxLength: 127, pattern: entryPattern.source };
const endingsSchema = {
  type: 'array', minItems: 1, maxItems: supportedEndings.length, uniqueItems: true,
  items: { type: 'string', enum: supportedEndings },
  description: 'Preferred endings and any extra endings to check, e.g. ["com","de"]. The ten defaults are still checked for bare names.',
};
const countryEnding = {
  SH: 'sh', GG: 'gg', SE: 'se', DK: 'dk', DE: 'de', GB: 'co.uk', UK: 'co.uk', EU: 'eu',
};
const europeanCountries = new Set('AT BE BG HR CY CZ EE FI FR GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES IS LI NO'.split(' '));
function regionalEnding(country) {
  const code = country?.toUpperCase();
  return Object.hasOwn(countryEnding, code) ? countryEnding[code] : europeanCountries.has(code) ? 'eu' : null;
}
const shopIds = new Map(Object.entries(shops).map(([id, shop]) => [shop.name, id]));
const overCap = (row, args) => row?.premium || (row?.prices?.length > 0 && row.prices.every(offer => !fitsBudget(offer, args, pickCapUsd)));
const selectedEndings = args => [...new Set([...(args.endings ?? []), ...(args.eligible ?? []), ...marketEndings(args.market),
  regionalEnding(args.country), ...defaultEndings].filter(Boolean))];
const preferredFor = args => [...new Set([...(args.endings ?? []), ...marketEndings(args.market),
  ...selectedEndings(args).filter(ending => preferenceScore(ending, args, { ending: true }) > 0)])]
  .filter(ending => preferenceScore(ending, args, { ending: true }) >= 0);
const lookupProperties = {
  country: { type: 'string', pattern: '^[A-Za-z]{2}$', description: 'Buyer country code if supplied, such as SE, DK, DE or GB for .co.uk. Do not infer it from language alone.' },
  ai: { type: 'boolean', description: 'Legacy flag, e.g. true. .ai is already checked by default.' },
  endings: endingsSchema,
  budget: { type: 'number', minimum: 0, maximum: 1000000,
    description: 'User-supplied upfront USD budget, e.g. 30. Overrides the default $60 three-year cap.' },
  eligible: { type: 'array', uniqueItems: true, items: { type: 'string', enum: restrictedEndings },
    description: 'Restricted endings the buyer qualifies for, e.g. ["no"].' },
};
const searchAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const batchResultMeta = { 'anthropic/maxResultSizeChars': 40_000 };
const showAnswer = 'Share the compact table, checked facts, and results link. You can add up to two lines of advice tailored to the user. '
  + 'If a source is missing, leave it out. ' + answerPolicy;
const detailSchema = { type: 'string', enum: ['short', 'full'], default: 'short',
  description: 'Defaults to "short". Use "full" for all shops and handles.' };
const serverInstructions = 'Domain Hound checks domain availability and compares prices, renewal included. For a given name or domain, call check_domains. '
  + 'For new names or a rebrand, call naming_brief, write the candidates yourself, then call check_batch once. '
  + 'Use domainhound_generate_names only when the client cannot brainstorm or wants extra inspiration. Use triage_names to check names you already have. '
  + 'Pass the known business description and markets. Include the three-year budget in USD, owned domains, likes and dislikes. Pass eligibility for restricted endings only when known. '
  + 'For an initial buy-or-rebrand decision, use the ownership, alternatives and conflicts from check_domains in one call. '
  + 'Explain why a US trademark match matters when the market includes the US or is unknown. Offer another round only if asked. '
  + showAnswer + ' Include the clickable Results page link whenever one is returned. '
  + 'To buy, set purchase: true on check_domains, then use quote_domain, buy_domain after approval, and setup_domain with verify: true. '
  + 'Pass stated ownership in ownedDomains. Use my_domains to review renewals of domains the person already owns.';

const checkTool = {
  name: 'check_domains',
  description: 'Checks availability and prices by shop for names, exact domains and endings such as .ai. '
    + 'The query field takes one exact domain or bare name ({"query":"lanternbay.dev"}). '
    + 'The names field takes a batch ({"names":["lanternbay.dev","lanternbay"]}). '
    + 'Purchase guidance uses purchase: true. Only explicit live shop checks use confirm: true. '
    + 'Checks domains, app names and exact US trademark matches. One call answers. Late checks fill in on the results page. '
    + 'For a taken exact domain, it returns checked alternatives where available. '
    + 'Naming briefs come from naming_brief. Live Spaceship purchase quotes come from quote_domain.',
  annotations: { title: 'Check domain availability and prices', ...searchAnnotations },
  _meta: batchResultMeta,
  inputSchema: {
    type: 'object',
    properties: {
      ...lookupProperties,
      detail: detailSchema,
      ...hostContext,
      idea: { type: 'string', minLength: 1, maxLength: 400, description: 'What the business does in one line, for example "Help families rebook flights".' },
      query: { ...nameSchema,
        description: 'One name or exact domain, e.g. "lanternbay.me" or "lanternbay". Supply either query or names.' },
      names: { type: 'array', minItems: 1, maxItems: 20,
        items: nameSchema,
        description: '1 to 20 bare names or exact domains, e.g. ["lanternbay","lanternbay.me"]. Use names or query.' },
      shortlist: { type: 'boolean', description: 'Legacy preliminary bare-name check, e.g. true.' },
      purchase: { type: 'boolean', description: 'Set true when asked to buy or register. Relays checkout guidance.' },
      picked: { type: 'boolean', description: 'Set true with an exact domain after the user explicitly picks a result. Used by the opt-in score log.' },
      confirm: { type: 'boolean', description: 'Set true only when the person explicitly asks for a live shop check.' },
    },
    additionalProperties: false,
    oneOf: [{ required: ['query'] }, { required: ['names'] }],
  },
};

const candidateDescriptions = {
  recipe: 'Naming recipe, e.g. "odd-pair".',
  relation: 'Link to the subject, e.g. "direct".',
  spellings: 'Plausible spellings when heard, e.g. 1.',
  realWord: 'Contains a real word, e.g. true.',
  descriptive: 'Uses two subject words or adds a generic word, e.g. false.',
  misspelled: 'Uses a deliberate misspelling, e.g. false.',
  narrow: 'Names only one feature, e.g. false.',
  soundsLike: 'Recognizable sound-alike, e.g. "competitor".',
  badMeaning: 'Severity of a bad meaning, e.g. "none".',
  language: 'Name language, e.g. "english".',
};

const namingTerritories = ['job', 'result', 'metaphor', 'object', 'role', 'twist'];
// One naming call checks up to 60 proposals; the hosted API takes them in groups of 20.
const maxProposals = 60;
const proposalGroup = 20;
const namingText = maxLength => ({ type: 'string', minLength: 1, maxLength });
const namingCandidate = {
  type: 'object', additionalProperties: false, required: ['name', 'territory', 'anchor', 'why'],
  properties: {
    name: { ...namingText(40), description: 'Name as it should appear.' },
    territory: { type: 'string', enum: namingTerritories, description: 'Creative direction from the naming guide.' },
    why: { ...namingText(180), description: 'In at most 16 words, connect the anchor to the business.' },
    anchor: { ...namingText(36), description: 'Familiar word or phrase in the name.' },
    parents: { type: 'array', maxItems: 3, items: namingText(40), description: 'Previously shown names that supplied a part.' },
  },
};
const namingContext = {
  customer: { ...namingText(160), description: 'Who the business serves.' },
  feedback: { ...namingText(400), description: 'Latest feedback in the founder’s own words.' },
  pick: { ...namingText(40), description: 'One previously shown name to recheck.' },
  shown: { type: 'array', maxItems: 15, items: { anyOf: [namingCandidate, { type: 'object', required: ['name'],
    additionalProperties: false, properties: { name: namingText(40) } }] },
    description: 'Earlier shown names with creative details when present, or just the name.' },
  proposals: { type: 'array', minItems: 1, maxItems: maxProposals, items: namingCandidate,
    description: 'Host-written naming ideas to check against the brief, up to 60 in one call.' },
  taste: { type: 'array', maxItems: 20, items: {
    type: 'object', required: ['id', 'kind'], additionalProperties: false, properties: {
      id: { type: 'string', pattern: '^[a-z0-9-]{1,24}$', description: 'Stable ID for this preference.' },
      kind: { type: 'string', enum: ['keep-word', 'keep-trait', 'keep-name', 'ban-word', 'ban-territory', 'ban-trait', 'forget'],
        description: 'What to keep, avoid, or remove from the notes.' },
      value: { ...namingText(80), description: 'The exact preferred word, trait or pattern.' },
      source: { ...namingText(40), description: 'Earlier name the preference refers to.' },
      role: { ...namingText(32), description: 'Role of the named part, such as product or action.' },
      count: { type: 'integer', minimum: 1, maximum: 20, description: 'Times the founder picked the part.' },
    },
  }, description: 'Remembered likes, banned patterns and their sources. Reuse an ID when a preference changes.' },
};

const triageTool = {
  name: 'triage_names',
  description: 'Checks product, company or app names for trademarks, competing apps and handles. '
    + 'New naming rounds start with naming_brief. '
    + 'The names field checks existing names. The idea field works alone when your agent cannot brainstorm. '
    + 'One call returns the best names. Late checks fill in on the results page. Domain-only checks and shop prices come from check_domains.',
  annotations: { title: 'Find and check product names', ...searchAnnotations, idempotentHint: false },
  _meta: batchResultMeta,
  inputSchema: {
    type: 'object',
    properties: {
      idea: { type: 'string', minLength: 3, maxLength: 400, description: 'Product idea, e.g. "A trip planner for families". Use idea or names.' },
      wanted: { type: 'array', maxItems: 5, items: { type: 'string', minLength: 1, maxLength: 40 },
        description: 'Names liked last round, e.g. ["Quiet Otter"].' },
      avoid: { type: 'array', maxItems: 5, items: { type: 'string', minLength: 1, maxLength: 40 },
        description: 'Names rejected last round, e.g. ["Hush Room"].' },
      round: { type: 'integer', minimum: 1, maximum: 3, description: 'Naming round, e.g. 2.' },
      ...namingContext,
      ...lookupProperties,
      detail: detailSchema,
      names: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 100 },
        description: '1 to 20 bare names without endings, e.g. ["Quiet Otter","Hush Room"].' },
      shortlist: { type: 'boolean', description: 'Set true for a short naming shortlist.' },
      purchase: { type: 'boolean', description: 'Set true when asked to buy or register.' },
      companyType: { type: 'string', enum: Object.keys(handlePriorities),
        description: 'Business type for handle priorities, e.g. "developer".' },
      additionalHandles: { type: 'array', uniqueItems: true, items: { type: 'string', enum: requestPlatforms.map(platform => platform.id) },
        description: 'Extra handle links only on request, e.g. ["reddit"].' },
      category: { type: 'string', minLength: 1, maxLength: 100, description: 'Category for trademark and rival checks, e.g. "travel".' },
      about: { type: 'string', minLength: 1, maxLength: 160, description: 'What the product does, e.g. "Book group travel", for rival and app checks.' },
      candidates: { type: 'object', maxProperties: 20,
        additionalProperties: { type: 'object', additionalProperties: false, properties: Object.fromEntries(Object.entries(candidateFields)
          .map(([key, rule]) => {
            const schema = rule === 'boolean' ? { type: 'boolean' }
              : rule === 'integer' ? { type: 'integer', minimum: 1, maximum: 5 } : { type: 'string', enum: rule };
            return [key, { ...schema, description: candidateDescriptions[key] }];
          })) },
        description: 'Your naming evidence by name, e.g. {"Loomfox":{"recipe":"odd-pair","relation":"direct","spellings":1,"realWord":true}}. '
          + 'Missing evidence counts as not checked. One spelling means one obvious spelling when heard.' },
      geo: { type: 'object', maxProperties: 20,
        additionalProperties: { type: 'string', minLength: 1, maxLength: 160, pattern: '^\\s*(?:[Kk]nown\\b.*\\S.*|[Uu]nknown)\\s*$' },
        description: geoInstruction + ' Example: {"ExampleBoard":"known: a team notes workspace","QuietOtter":"unknown"}.' },
    },
    oneOf: [{ required: ['names'] }, { required: ['idea'] }],
    additionalProperties: false,
  },
};

const ideaSchema = { type: 'string', minLength: 3, maxLength: 400, description: 'What the business does in one sentence.' };
const batchTool = {
  name: 'check_batch',
  description: 'Checks up to 60 names from your agent in one call, after naming_brief. '
    + 'Returns up to five picks in a compact table and data fields. '
    + 'Includes prices, App Store, Google Play and exact US trademark results. '
    + 'Ranks names and domains by known markets, ownership, price cap and preferences.',
  annotations: { title: 'Check a batch of name ideas', ...searchAnnotations },
  inputSchema: {
    type: 'object',
    properties: {
      idea: ideaSchema,
      ...hostContext,
      eligible: lookupProperties.eligible,
      customer: namingContext.customer,
      feedback: namingContext.feedback,
      round: { type: 'integer', minimum: 1, maximum: 3, description: 'Naming round, e.g. 2.' },
      shown: namingContext.shown,
      taste: namingContext.taste,
      candidates: { type: 'array', minItems: 1, maxItems: maxBatch, items: { ...namingCandidate, required: ['name', 'why'] },
        description: 'Up to 60 host-written names in one call, best first. Order counts: the first names are also checked on .app and .ai.' },
      detail: detailSchema,
    },
    required: ['candidates'],
    additionalProperties: false,
  },
};

const namingTool = {
  name: 'naming_brief',
  description: 'Returns a method for naming or rebranding and the known context from the conversation. '
    + 'Your agent writes the names. The check_batch tool checks them.',
  annotations: { title: 'Plan a naming round', ...searchAnnotations, openWorldHint: false },
  inputSchema: { type: 'object', properties: {
    idea: ideaSchema, ...hostContext, eligible: lookupProperties.eligible, customer: namingContext.customer, feedback: namingContext.feedback,
    taste: namingContext.taste, shown: namingContext.shown, round: batchTool.inputSchema.properties.round,
  }, additionalProperties: false },
};

const generateTool = {
  name: 'domainhound_generate_names',
  description: 'Returns names and checks from the hosted naming service. '
    + 'It helps when your agent cannot brainstorm or you want more ideas. It uses the same brief as your agent.',
  annotations: { title: 'Generate extra name ideas', ...searchAnnotations, readOnlyHint: false, idempotentHint: false },
  inputSchema: { ...namingTool.inputSchema, required: ['idea'], properties: { ...namingTool.inputSchema.properties, detail: detailSchema } },
};

const legacyNamingTool = {
  name: 'naming_guide',
  description: 'Returns the naming method for a pinned tool reference. New naming rounds start with naming_brief.',
  annotations: { title: 'Product naming guide', ...searchAnnotations, openWorldHint: false },
  inputSchema: { type: 'object', properties: {
    about: { type: 'string', minLength: 1, maxLength: 512, description: 'Optional product description, e.g. "A room booking app".' },
  }, additionalProperties: false },
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const unsettledStatuses = ['check at shop', 'still checking'];
const definiteSource = source => ['taken', 'exact_match_found', 'not-found', 'no_match_found', 'no_exact_match_found'].includes(source?.status);

// A default (short) lookup answer: the table text, then the host instruction as its own block. Hosts that read the
// structured result get the same answer and instruction first. Full detail and purchase requests keep their shape.
function shortReply(result, args, triage = false) {
  if (result.isError || args?.detail === 'full' || args?.purchase === true || result.structuredContent?.unavailable) return result;
  const answer = result.content[0].text;
  const { resultPage, pending } = result.structuredContent ?? {};
  const details = triage ? { ...(resultPage && { resultPage }), ...(pending && { pending }) } : result.structuredContent;
  return { ...result, content: [{ type: 'text', text: answer }, { type: 'text', text: doneGuidance }],
    structuredContent: { answer, next: doneGuidance, ...details } };
}
// The legacy display stays in structured results. Lookup tools can supply their own text.
function toolResult(json, isError = false) {
  const structured = JSON.parse(json);
  return { content: [{ type: 'text', text: structured.display }], structuredContent: structured, isError };
}
const errorResult = message => toolResult(errorText(message), true);

// Keep the existing compact structured response, including the complete batch status list.
function compactCheckResult(result, full) {
  if (result.isError) return result;
  const { names, resultPage, pending, checks, nameEvidence } = result.structuredContent;
  const text = result.content[0].text;
  const batch = (names?.length ?? 0) > 1;
  const listSources = !batch && (full || /All \d+ checked endings are taken\./.test(text));
  const rows = (names ?? []).map(({ name, free, taken, reserved, resale, likely_free, likely_taken, shop_check, checking }) => {
    const owned = (checks ?? nameEvidence)?.find(check => (check.query.exactDomain ?? check.query.name) === name)?.ownedDomains ?? [];
    const isOwned = ending => owned.includes(ending) || owned.includes(name + '.' + ending);
    const statuses = [
      ['owned', owned],
      ['available', free?.filter(row => row.s !== 'prem' && !row.prem).map(row => row.d)],
      ['premium', free?.filter(row => row.s === 'prem' || row.prem).map(row => row.d)],
      ['taken', taken], ['reserved', reserved], ['listed for resale', resale], ['possibly available (DNS)', likely_free],
      ['likely taken (DNS)', likely_taken], ['check at shop', shop_check?.filter(ending =>
        !likely_free?.includes(ending) && !likely_taken?.includes(ending))], ['still checking', checking],
    ];
    return { name, statuses: Object.fromEntries(statuses.map(([status, endings]) => [status, status === 'owned' ? endings : endings?.filter(ending => !isOwned(ending))])
      .filter(([status, endings]) => endings?.length && (full || !unsettledStatuses.includes(status)))) };
  });
  // By default only settled sources reach the host; the results page keeps the rest.
  const settled = source => full || definiteSource(source) ? source : undefined;
  const evidence = (checks ?? nameEvidence)?.filter(check => full || check.ranked || check.ownedDomains?.length).map(check => ({
    name: check.query.name, exactDomain: check.query.exactDomain, ownedDomains: check.ownedDomains,
    pick: check.choice?.pick, alternative: (check[alternativeEndings] ?? check.alternatives)?.choice?.pick,
    ...(check.nameChecksFor && { nameChecksFor: check.nameChecksFor }),
    ...(check.sale && full && { sale: check.sale }),
    ...(full && { context: check.context, advice: check.advice }),
    domains: [...new Map([...((check[alternativeEndings] ?? check.alternatives)?.domains ?? []), ...check.domains].map(row => [row.domain, row])).values()]
      .filter(row => (full || listSources || text.includes(row.domain)) && (full || row.status !== 'unknown' || row.reason === 'reserved')).map(row => ({
      domain: row.domain, status: row.status, variant: row.variant, checkedAt: row.checkedAt, source: row.source,
      ...(full && row.status === 'available' && { prices: row.prices ?? [], ...(row.priceWinners && { priceWinners: row.priceWinners }) }),
    })),
    appStore: settled(check.appStore ?? check.nameChecks?.appStore), googlePlay: settled(check.googlePlay ?? check.nameChecks?.googlePlay),
    trademarks: compactTrademarks(check.trademarks ?? check.nameChecks?.trademarks, full),
  }));
  const structuredContent = {
    ...(evidence?.length && { evidence }),
    ...(resultPage && { resultPage }), ...(pending && { pending }),
    ...(rows.length && { rows }),
  };
  return { ...result, structuredContent };
}

function fitFullCheck(result) {
  const fits = reply => Buffer.byteLength(JSON.stringify(reply)) <= 24_000;
  if (fits(result)) return result;
  const { structuredContent: facts } = result;
  const text = [result.content[0]?.text?.split('\n').find(line => line.includes('Open results')),
    'Open the results page for every checked price and source.'].filter(Boolean).join('\n\n');
  const brief = { ...result, content: [{ type: 'text', text }], structuredContent: facts };
  if (fits(brief)) return brief;
  const compact = { ...brief, structuredContent: { ...facts, evidence: facts.evidence?.map(({ domains, ...check }) => ({
    ...check, domains: domains?.map(({ prices, priceWinners, ...row }) => row),
  })) } };
  if (fits(compact)) return compact;
  const { evidence, ...rest } = facts;
  return { ...brief, structuredContent: rest };
}

function compactTrademarks(trademarks, full) {
  if (full) return trademarks;
  if (!definiteSource(trademarks?.us)) return undefined;
  return { us: { ...trademarks.us, scope: 'Exact live US word marks' } };
}

function lookupResult(page, args, triage = false) {
  const result = toolResult(JSON.stringify(page));
  if (args.detail === 'full') {
    const sites = triage ? [] : (page.checks ?? page.nameEvidence ?? []).flatMap(({ context }) => {
      const holder = siteHolder(context?.site, context?.listing);
      return context?.domain && holder ? [md(context.domain) + ': ' + md(holder) + '.'] : [];
    });
    if (sites.length) {
      const { text } = result.content[0];
      const footer = text.lastIndexOf('\n\n' + attribution);
      const end = footer < 0 ? text.length : footer;
      result.content[0].text = text.slice(0, end) + '\n\n' + sites.join('\n') + text.slice(end);
    }
    const alternatives = triage ? [] : (page.checks ?? []).flatMap(check => {
      const options = check.query.exactDomain && check[alternativeEndings];
      return options ? checkLines({ ...options, domains: options.domains.filter(row => row.domain !== check.query.exactDomain) },
        page.pending, { local: true }) : [];
    });
    if (alternatives.length) result.content[0].text += '\n\nOther endings\n' + alternatives.join('\n');
    return result;
  }
  const link = page.resultPage && resultsLine(page.resultPage).replace(/^Results page:/, 'All prices, shops and handles:');
  const local = page.nameEvidence ?? page[shortPresentation];
  const checks = page.checks ?? local;
  if (!checks && page.pending) {
    const names = page.names ?? [];
    const progressRows = (triage ? names.slice(0, 5) : names).map(({ name, free, taken, premium }) => {
      const show = values => values.map(value => {
        const ending = value.d ?? value;
        return ending === name ? ending : '.' + ending;
      }).join(' ');
      const available = (free ?? []).filter(value => value.s !== 'prem');
      const extras = premium ?? free?.filter(value => value.s === 'prem');
      const verdict = [
        available.length ? 'available ' + show(available) : '',
        taken?.length ? 'taken ' + show(taken) : '',
        extras?.length ? 'premium ' + show(extras) : '',
      ].filter(Boolean).join(' · ');
      return md(name) + (verdict ? (triage ? ' - ' : ': ') + verdict : '');
    });
    result.content[0].text = [...progressRows,
      link ? 'The results page fills in the rest by itself.' : 'More answers are on the way; ask again for the rest.',
      args.purchase && !triage ? 'Never buys without you.' : '', link].filter(Boolean).join('\n');
    return result;
  }
  if (!triage && !checks?.length) {
    result.content[0].text = ['No domain results to show.', link].filter(Boolean).join('\n');
    return result;
  }

  const options = { link, purchase: args.purchase === true, market: args.market, eligible: args.eligible, preferred: preferredFor(args),
    budget: args.budget, budgetThreeYearUsd: args.budgetThreeYearUsd, dislikes: args.dislikes, likes: args.likes, idea: args.idea };
  const withAlternatives = check => ({ ...check, alternatives: check[alternativeEndings] ?? check.alternatives });
  const single = !triage && checks.length === 1 ? shortDomainParts(withAlternatives(checks[0]), options) : null;
  const short = triage
    ? shortIdeaAnswer(visibleChecks(checks ?? [], args, page.generation), { ...options, generated: Boolean(page.generation) })
    : single ? single.text
      : shortBatchAnswer(checks.map(withAlternatives), { market: args.market });
  // The local fallback's own notice stays on the results page; the short answer carries only checked facts.
  const notes = args.purchase && !triage ? [page.quoteOffer ? 'Ask for a live Spaceship quote.' : 'Never buys without you.'] : [];
  const text = triage ? short : [
    short.replace(/^[^\n]+/, first => [first, ...notes].join(' ')),
    ...(checks.length !== 1 ? [link] : []),
  ].filter(Boolean).join('\n');
  return { ...result, content: [{ type: 'text', text }] };
}

function localProgress(json) {
  const progress = JSON.parse(json);
  return JSON.stringify({ ...progress, source: 'local', display: localCheckNotice + '\n' + progress.display });
}

const showValue = value => JSON.stringify(String(value).slice(0, 40));

// The DNS form of a valid entry: a bare name as one label, an exact domain as itself, both in punycode when needed.
const dnsForm = value => value.includes('.') ? asciiDomain(value) : normalizeName(value);

function queryValue(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('query is empty. Enter one name or exact domain in query, such as lanternbay or lanternbay.me.');
  }
  const query = value.toLowerCase();
  if (query.split('.')[0].length > 63) throw new Error('This name is too long. A DNS label can have up to 63 characters.');
  if (!entryPattern.test(query) || !dnsForm(query)) {
    throw new Error('query ' + showValue(value) + ' is not valid. Give a name like lanternbay or a domain like lanternbay.me in query.');
  }
  return query;
}

function batchNames(names) {
  if (!Array.isArray(names) || names.length < 1 || names.length > 20) {
    throw new Error('names must list 1 to 20 names or domains' + (Array.isArray(names) ? '; it has ' + names.length : '')
      + '. Split a longer list into batches of up to 20.');
  }
  return names.map((value, index) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('names[' + index + '] is empty. Use a bare name such as lanternbay or an exact domain such as lanternbay.me.');
    }
    const name = value.toLowerCase();
    if (name.split('.')[0].length > 63) throw new Error('names[' + index + '] is too long. A DNS label can have up to 63 characters.');
    if (!entryPattern.test(name) || !dnsForm(name)) {
      throw new Error('names[' + index + '] ' + showValue(value) + ' is not valid. Give a name like lanternbay or a domain like lanternbay.me in names.');
    }
    return name;
  });
}

function lookupFlags(args) {
  const flags = [];
  if (Object.hasOwn(args, 'budget') && (!Number.isFinite(args.budget) || args.budget < 0 || args.budget > 1_000_000)) {
    throw new Error('The upfront budget must be a dollar amount between 0 and 1,000,000.');
  }
  if (Object.hasOwn(args, 'eligible')) {
    if (!validEligibility(args.eligible)) throw new Error('Eligible endings must list supported restricted endings, such as no.');
    if (args.eligible.length) flags.push('--eligible', args.eligible.join(','));
  }
  if (Object.hasOwn(args, 'ai') && typeof args.ai !== 'boolean') throw new Error('ai must be a boolean.');
  if (args.ai) flags.push('--ai');
  for (const flag of ['purchase', 'confirm']) {
    if (Object.hasOwn(args, flag) && typeof args[flag] !== 'boolean') throw new Error(flag + ' must be a boolean.');
  }
  // The headless browser runs only on this explicit request.
  if (args.confirm === true) flags.push('--confirm');
  if (Object.hasOwn(args, 'country') && (typeof args.country !== 'string' || !/^[A-Za-z]{2}$/.test(args.country))) {
    throw new Error('Use a two-letter country code.');
  }
  if (Object.hasOwn(args, 'endings')) {
    const endings = args.endings;
    if (!Array.isArray(endings) || endings.length < 1 || endings.length > supportedEndings.length ||
        new Set(endings).size !== endings.length || endings.some(ending => !endingsSchema.items.enum.includes(ending))) {
      throw new Error('Choose supported domain endings.');
    }
  }
  const extra = selectedEndings(args).filter(ending => !defaultEndings.includes(ending));
  if (extra.length) flags.push('--endings', [...defaultEndings, ...extra].join(','));
  return flags;
}

function cliArguments(args) {
  if (!isObject(args) || Object.keys(args).some(key => !Object.hasOwn(checkTool.inputSchema.properties, key))) {
    throw new Error('Supply an object with query or names.');
  }
  validateDetail(args);
  validateHostContext(args);
  if (args.idea !== undefined && (typeof args.idea !== 'string' || !args.idea.trim() || args.idea.length > 400)) {
    throw new Error('Describe the business in one line of up to 400 characters.');
  }
  const flags = lookupFlags(args);
  const preferred = preferredFor(args);
  if (preferred.length) flags.push('--prefer-endings', preferred.join(','));
  if (args.budget !== undefined) flags.push('--upfront-cap', String(args.budget));
  const hasQuery = Object.hasOwn(args, 'query');
  if (hasQuery === Object.hasOwn(args, 'names')) throw new Error('Supply exactly one of query or names.');
  if (Object.hasOwn(args, 'shortlist') && typeof args.shortlist !== 'boolean') {
    throw new Error('shortlist must be a boolean.');
  }
  if (Object.hasOwn(args, 'picked') && (typeof args.picked !== 'boolean'
    || (args.picked && (!hasQuery || typeof args.query !== 'string' || !args.query.includes('.'))))) {
    throw new Error('picked must be a boolean. When true, query must be an exact domain.');
  }
  const names = hasQuery ? [] : batchNames(args.names);
  if (args.shortlist && (hasQuery || names.some(name => name.includes('.')))) {
    throw new Error('Use shortlist only with bare names in names.');
  }
  if (hasQuery) return ['--agent', queryValue(args.query), '--receipt', ...flags];
  return ['--agent', '--names', names.join(','), '--receipt', ...flags];
}

// The rows a progress answer lists, in input order: a bare name with every requested ending, an exact domain as itself.
function checkRows(args) {
  const names = (Object.hasOwn(args, 'query') ? [queryValue(args.query)] : batchNames(args.names)).map(dnsForm);
  const endings = selectedEndings(args);
  return [...new Set(names)].map(name => name.includes('.')
    ? { name, domains: [name] } : { name, domains: endings.map(ending => name + '.' + ending) });
}

function triageRows(args) {
  const endings = selectedEndings(args);
  const seen = new Set();
  return args.names.flatMap(name => {
    const label = normalizeName(name);
    if (!label || seen.has(label)) return [];
    seen.add(label);
    return [{ name: name.trim(), domains: endings.map(ending => label + '.' + ending) }];
  });
}

// GEO is the client's own recollection per name: "known: <what it is>" or "unknown", never a search result.
function geoValue(geo, names) {
  const valid = isObject(geo) && Object.keys(geo).length <= 20 && Object.entries(geo).every(([name, text]) =>
    name.length >= 1 && name.length <= 100 && typeof text === 'string' && text.length <= 160
    && /^(?:known\b.*\S.*|unknown)$/i.test(text.trim()) && !/\p{Cc}/u.test(text));
  if (!valid) throw new Error('geo must map each name to "known: <what it is>" or "unknown", from your own knowledge.');
  const screened = new Set(names.map(normalizeName).filter(Boolean));
  const extra = Object.keys(geo).find(name => !screened.has(normalizeName(name)));
  if (extra !== undefined) throw new Error('geo names ' + showValue(extra) + ', which is not in names.');
  return Object.fromEntries(Object.entries(geo).map(([name, text]) => [name, text.trim()]));
}

// Naming evidence per screened name; the keys must be names in the list, like geo.
function candidatesValue(candidates, names) {
  const valid = isObject(candidates) && Object.keys(candidates).length <= 20
    && Object.entries(candidates).every(([name, entry]) => name.length >= 1 && name.length <= 100 && validCandidate(entry));
  if (!valid) throw new Error('candidates must map each name to naming evidence with the supported fields and values.');
  const screened = new Set(names.map(normalizeName).filter(Boolean));
  const extra = Object.keys(candidates).find(name => !screened.has(normalizeName(name)));
  if (extra !== undefined) throw new Error('candidates names ' + showValue(extra) + ', which is not in names.');
  return candidates;
}

function triageArguments(args) {
  if (!isObject(args) || Object.keys(args).some(key => !Object.hasOwn(triageTool.inputSchema.properties, key))) {
    throw new Error('Supply an object with names and an optional about.');
  }
  if (!Array.isArray(args.names) || args.names.length < 1 || args.names.length > 20) {
    throw new Error('names must list 1 to 20 names' + (Array.isArray(args.names) ? '; it has ' + args.names.length : '') + '.');
  }
  if (['idea', 'wanted', 'avoid', 'round'].some(key => Object.hasOwn(args, key))) {
    throw new Error('Use wanted, avoid and round only with idea.');
  }
  const bad = args.names.findIndex(name => typeof name !== 'string' || !name.trim() || name.length > 100 || /[,.\p{Cc}]/u.test(name));
  if (bad >= 0) {
    throw new Error('names[' + bad + '] is not valid. Supply 1 to 20 bare names of up to 100 characters, without commas or domain endings.');
  }
  validateDetail(args);
  const flags = lookupFlags(args);
  // Requested endings rank first in the screen's own picks, and a budget applies there as on the receipt.
  if (args.endings) flags.push('--prefer-endings', args.endings.join(','));
  if (args.budget !== undefined) flags.push('--upfront-cap', String(args.budget));
  if (Object.hasOwn(args, 'shortlist') && typeof args.shortlist !== 'boolean') throw new Error('shortlist must be a boolean.');
  const { companyType, additionalHandles } = args;
  if (companyType !== undefined && !Object.hasOwn(handlePriorities, companyType)) throw new Error('Choose a supported company type.');
  if (additionalHandles !== undefined && (!Array.isArray(additionalHandles) ||
    new Set(additionalHandles).size !== additionalHandles.length ||
    additionalHandles.some(id => !requestPlatforms.some(platform => platform.id === id)))) {
    throw new Error('Choose supported extra handle platforms.');
  }
  if (Object.hasOwn(args, 'category')) {
    if (typeof args.category !== 'string' || !args.category.trim() || args.category.length > 100) {
      throw new Error('Use up to 100 characters for the product category.');
    }
    flags.push('--category', args.category);
  }
  if (Object.hasOwn(args, 'about')) {
    if (typeof args.about !== 'string' || !args.about.trim() || args.about.length > 160) {
      throw new Error('Use up to 160 characters for the product description.');
    }
    flags.push('--about', args.about);
  }
  if (Object.hasOwn(args, 'geo')) flags.push('--geo', JSON.stringify(geoValue(args.geo, args.names)));
  if (Object.hasOwn(args, 'candidates')) flags.push('--candidates', JSON.stringify(candidatesValue(args.candidates, args.names)));
  return ['--triage', args.names.join(','), '--compact', '--receipt', ...flags];
}

function validateDetail(args) {
  if (Object.hasOwn(args, 'detail') && !detailSchema.enum.includes(args.detail)) throw new Error('Choose short or full detail.');
}

function generationArguments(args) {
  validateDetail(args);
  if (Object.keys(args).some(key => !['idea', 'wanted', 'avoid', 'round', 'detail', 'eligible', ...Object.keys(namingContext), ...Object.keys(hostContext)].includes(key))) {
    throw new Error('Supply an idea and any naming preferences or proposals.');
  }
  const { idea, wanted, avoid, round } = args;
  if (typeof idea !== 'string' || idea.trim().length < 3 || idea.length > 400 || !/\p{L}/u.test(idea) || /[\p{Cc}\p{Cf}]/u.test(idea)) {
    throw new Error('Give a product idea between 3 and 400 characters.');
  }
  for (const value of [wanted, avoid]) {
    if (value !== undefined && (!Array.isArray(value) || value.length > 5
      || value.some(name => typeof name !== 'string' || !name.trim() || name.length > 40 || !/^[\p{L}\p{M}\p{N} '.-]+$/u.test(name)))) {
      throw new Error('Wanted and avoid can list up to five names, each up to 40 characters.');
    }
  }
  if (round !== undefined && (!Number.isInteger(round) || round < 1 || round > 3)) throw new Error('Choose a round from 1 to 3.');
  if (Array.isArray(args.proposals) && args.proposals.some(proposal => !namingTerritories.includes(proposal?.territory))) {
    throw new Error('Use one of these territory values for each proposal: ' + namingTerritories.join(', ') + '.');
  }
  validateHostContext(args);
  if (args.eligible !== undefined && !validEligibility(args.eligible)) throw new Error('Choose supported restricted endings.');
  const context = Object.fromEntries(Object.entries(args).filter(([key]) => key === 'eligible'
    || Object.hasOwn(namingContext, key) || Object.hasOwn(hostContext, key)));
  const { proposals, ...brief } = context;
  if (proposals !== undefined && (!Array.isArray(proposals) || proposals.length < 1 || proposals.length > maxProposals)) {
    throw new Error('Send 1 to ' + maxProposals + ' proposals in one call.');
  }
  // Each group of proposals travels with the brief in one hosted request.
  const groups = [];
  for (let index = 0; index < (proposals?.length ?? 0); index += proposalGroup) groups.push(proposals.slice(index, index + proposalGroup));
  if (Buffer.byteLength(JSON.stringify(brief)) > 3500
    || groups.some(group => Buffer.byteLength(JSON.stringify({ ...brief, proposals: group })) > 11_000)) {
    throw new Error('Keep the current brief, taste notes and shown names short enough for one round.');
  }
  return { idea: idea.trim(), ...(wanted && { wanted }), ...(avoid && { avoid }), ...(round && { round }), ...context };
}

// The capability prints one JSON object on stdout.
function parseOutput(stdout, failed, stoppedAfter) {
  if (stoppedAfter) {
    const seconds = Math.max(1, Math.round(stoppedAfter / 1000));
    throw new Error('Domain Hound stopped the lookup after ' + seconds + (seconds === 1 ? ' second.' : ' seconds.'));
  }
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new Error(failed ? 'Domain Hound could not run.' : 'Domain Hound returned invalid JSON.');
  }
  if (typeof data?.error === 'string') {
    const message = data.error.split(/[\r\n\u2028\u2029]/, 1)[0].replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    throw new Error(message.slice(0, 240) || 'Domain Hound could not complete the lookup.');
  }
  if (failed) throw new Error('Domain Hound could not complete the lookup.');
  if (!isObject(data) || !Array.isArray(data.names)) throw new Error('Domain Hound returned invalid JSON.');
  const { _mcpResult, ...payload } = data;
  return payload;
}

// Progress events from the capability: each registry answer and its current stage.
function readProgress(progress, line) {
  if (!line.startsWith(progressPrefix)) return;
  let event;
  try { event = JSON.parse(line.slice(progressPrefix.length)); } catch { return; }
  if (!isObject(event)) return;
  if (typeof event.domain === 'string' && typeof event.status === 'string' && progress.answers.size < 1000) {
    progress.answers.set(event.domain.slice(0, 127), event.status.slice(0, 20));
  }
  if (typeof event.stage === 'string') progress.stage = event.stage.slice(0, 20);
}

// Start one capability run. It ends on its own; only the maximum lookup time or server shutdown stops it.
// A name screen answers first with the checks done so far ({"followUp":true} on its first line) and keeps running
// the slow checks; the re-assessed result on its next line resolves lookup.later (null when there is none).
function startLookup(args, cwd, maxMs, onLookupEvent) {
  const triage = args[0] === '--triage';
  const lookup = { started: performance.now(), progress: { answers: new Map(), stage: null }, finished: false, exited: false,
    collect: false, outcome: null };
  // An injected test directory runs its own index.mjs.
  const child = spawn(process.execPath, cwd === capabilityDir ? capabilityArgs(args) : ['index.mjs', ...args], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DOMAIN_HOUND_OPEN: 'off', DOMAIN_HOUND_PROGRESS: '1', DOMAIN_HOUND_MCP_OUTPUT: '1',
      DOMAIN_HOUND_DEFER_HANDLES: triage ? '1' : '', DOMAIN_HOUND_FOLLOW_UP: triage ? '1' : '' },
  });
  lookup.child = child;
  const chunks = [];
  let size = 0;
  let firstLine = null;
  let answer;
  let later;
  lookup.done = new Promise(resolve => { answer = resolve; });
  lookup.later = new Promise(resolve => { later = resolve; });
  const settle = read => {
    if (lookup.finished) return;
    try {
      lookup.outcome = { data: read() };
    } catch (problem) {
      lookup.outcome = { error: problem.message };
    }
    lookup.finished = true;
    answer();
  };
  child.stdout.on('data', chunk => {
    size += chunk.length;
    if (size <= 4_000_000) chunks.push(chunk);
    if (firstLine !== null) return;
    const text = Buffer.concat(chunks).toString('utf8');
    const end = text.indexOf('\n');
    if (end < 0) return;
    firstLine = text.slice(0, end);
    let first;
    try { first = JSON.parse(firstLine); } catch { return; }
    if ((first?._mcpResult === true || triage && first?.followUp === true) && Array.isArray(first.names)) {
      settle(() => parseOutput(firstLine, false, 0));
    }
  });
  createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', line => {
    readProgress(lookup.progress, line);
    onLookupEvent?.('progress', lookup.progress);
  });
  let stopped = false;
  const limit = setTimeout(() => {
    stopped = true;
    child.kill('SIGKILL');
  }, maxMs);
  let closed = false;
  const finish = failed => {
    if (closed) return;
    closed = true;
    lookup.exited = true;
    clearTimeout(limit);
    const text = Buffer.concat(chunks).toString('utf8');
    if (!lookup.finished) {
      settle(() => parseOutput(text, failed, stopped && maxMs));
      later(null);
      return;
    }
    let next = null;
    try {
      if (!failed && !stopped) next = parseOutput(text.slice(firstLine.length + 1), false, 0);
    } catch { /* The first answer stands; the follow-up did not finish. */ }
    later(next);
  };
  child.once('error', () => finish(true));
  child.once('close', code => {
    finish(code !== 0);
    onLookupEvent?.('exited');
  });
  onLookupEvent?.('started');
  return lookup;
}

// Wait for the lookup while this call's budget lasts. The lookup itself keeps running either way.
async function within(lookup, budget) {
  let timer;
  const finished = await Promise.race([
    lookup.done.then(() => true),
    new Promise(resolve => { timer = setTimeout(() => resolve(false), Math.max(0, budget)); }),
  ]);
  clearTimeout(timer);
  return finished;
}

function pendingTriage(progress, rows) {
  return {
    pending: true,
    checkedAt: new Date().toISOString(),
    names: rows.map(({ name, domains }) => {
      const endings = state => domains.filter(domain => progress.answers.get(domain) === state).map(domainEnding);
      return { name, taken: endings('taken'), premium: endings('premium'), reserved: endings('reserved'),
        free: endings('probably-free').map(d => ({ d })), shop_check: endings('check-at-shop') };
    }),
  };
}

export async function serve({
  input = process.stdin, output = process.stdout, cwd = capabilityDir, timeout = timeoutMs, maxLookup = maxLookupMs,
  pages = resultPages(), watch = watchDomain, socialLookup = checkSocialHandles,
  dossier = async args => (await import('./dossier.mjs')).domainDossier(args),
  portfolio = async args => (await import('./clis/portfolio/portfolio.mjs')).myDomains(args),
  onLookupEvent, scoreLog = scoreLogger(), hosted = cwd === capabilityDir ? hostedClient(serverVersion) : null,
  context = cwd === capabilityDir ? publicSources() : null,
} = {}) {
  const send = response => output.write(JSON.stringify({ jsonrpc: '2.0', ...response }) + '\n');
  const error = (id, code, message) => send({ id, error: { code, message } });
  const pending = new Set();
  const lookups = new Map();
  const hostedLookups = new Map();
  const hostedShutdown = new AbortController();
  const generations = new Map();
  const background = new Set();

  // Join the running or finished lookup for the same input, or start one. Answer within the budget with the
  // result, or with the progress so far while the lookup keeps running for a repeated call to collect.
  async function runLookup(args, buildArgs, rowsFor, render, renderProgress, onLookup = () => {}, started = performance.now()) {
    let cliArgs;
    let rows;
    try {
      cliArgs = buildArgs(args);
      rows = rowsFor(args);
    } catch (problem) {
      return errorResult(problem.message);
    }
    const presentation = buildArgs === triageArguments
      ? [args.endings, args.budget, args.purchase, args.shortlist, args.companyType, args.additionalHandles?.toSorted()] : null;
    const key = JSON.stringify([cliArgs, presentation]);
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = startLookup(cliArgs, cwd, maxLookup, onLookupEvent);
      lookups.set(key, lookup);
      lookup.done.then(() => {
        if (lookups.get(key) !== lookup) return;
        if (lookup.outcome.error && !lookup.collect) {
          lookups.delete(key);
          return;
        }
        setTimeout(() => { if (lookups.get(key) === lookup) lookups.delete(key); }, keepFinishedMs).unref();
      });
    }
    onLookup(lookup);
    if (!await within(lookup, timeout - (performance.now() - started))) {
      lookup.collect = true;
      try {
        const snapshot = await renderProgress(lookup.progress, {
          rows, elapsedMs: performance.now() - lookup.started, budgetMs: timeout }, lookup);
        return lookupResult(JSON.parse(snapshot), args, buildArgs === triageArguments);
      } catch {
        return errorResult('Domain Hound could not format the progress.');
      }
    }
    if (lookup.outcome.error) {
      if (lookups.get(key) === lookup) lookups.delete(key);
      return errorResult(lookup.outcome.error);
    }
    try {
      const page = await render(lookup.outcome.data, lookup);
      return lookupResult(page, args, buildArgs === triageArguments);
    } catch {
      return errorResult('Domain Hound could not format the result.');
    }
  }
  const track = task => {
    const tracked = Promise.resolve(task).catch(() => {}).finally(() => background.delete(tracked));
    background.add(tracked);
    return tracked;
  };

  function nameEvidence(args) {
    if (!context && !Object.keys(hostContext).some(key => Object.hasOwn(args, key))) return null;
    const portfolioDomains = Promise.resolve().then(() => context?.owned()).catch(() => []);
    const names = new Map();
    const registries = new Map();
    const variants = new Map();
    const localAlternatives = new Map();
    const trademarkChecks = new Map();
    const namedLabels = (args.names ?? [args.query]).filter(Boolean).map(name => ({ name: name.split('.')[0], label: normalizeName(name.split('.')[0]) }));
    function get(map, key, work, fallback) {
      if (!map.has(key)) map.set(key, Promise.resolve().then(work).catch(() => fallback));
      return map.get(key);
    }
    const ownedFor = async label => [...new Set([...(args.ownedDomains ?? []).map(portfolioDomain), ...(await portfolioDomains ?? [])])]
      .filter(domain => domain?.startsWith(label + '.'));
    return async (check, { local = false } = {}) => {
      const label = check.query.ascii ?? normalizeName(check.query.name.split('.')[0]);
      if (!label) return check;
      const exact = check.query.exactDomain;
      const base = exact && namedLabels.find(base => base.label !== label && base.label && closeLabels(base.label).includes(label));
      const ownedDomains = await ownedFor(label);
      const owned = new Set(ownedDomains);
      const limits = selectedEndings(args);
      const hit = check.domains.find(row => row.domain === exact);
      const priorSale = hit?.sale;
      const hostedSale = priorSale && saleFrom(exact, { listing: { state: 'listed',
        url: priorSale.listing_url, name: priorSale.venue === 'own site' ? 'owner’s site' : priorSale.venue,
        price: { amount: priorSale.price, currency: priorSale.currency }, checkedAt: priorSale.checked_at,
      } });
      // A taken exact domain always gets ranked alternatives: when the hosted comparison is late, the local registry
      // check of the other endings stands in for it in the first answer.
      const comparison = check[alternativeEndings] ?? (exact &&
        (hit?.status === 'taken' || owned.has(exact) || overCap(hit, args)) && context?.comparison
        ? { domains: await get(localAlternatives, label, () => context.comparison(label, limits), []) } : null);
      const originals = comparison ? [...new Map([...comparison.domains, ...check.domains].map(row => [row.domain, row])).values()] : check.domains;
      const com = label + '.com';
      const blocked = originals.some(row => !row.variant && preferredEndings.includes(row.ending) &&
        (row.status === 'taken' || owned.has(row.domain)));
      const [name, domain, close, localChecks, exactSite] = await Promise.all([
        context ? get(names, label, () => context.names(check.query.name.split('.')[0], label), { entities: null, companies: null }) : null,
        originals.some(row => row.domain === com && row.status === 'taken') && !owned.has(com)
          ? context ? get(registries, com, () => context.domain(com, { lookupListing: exact !== com || !hostedSale }), { domain: com }) : { domain: com } : null,
        context && blocked ? get(variants, label, () => context.variants(closeLabels(label), preferredEndings), []) : [],
        local && context?.localChecks ? get(trademarkChecks, base?.label ?? label,
          () => context.localChecks(base?.name ?? check.query.name.split('.')[0], base?.label ?? label), null) : null,
        exact && exact !== com && hit?.status === 'taken' && !owned.has(exact) && !hostedSale && context?.domain
          ? get(registries, exact, () => context.domain(exact), null) : null,
      ]);
      const adviceContext = { label, ...name, ...domain,
        linkedin: check.nameChecks?.handles?.find(row => row.platform === 'LinkedIn' && row.state === 'taken') ?? name?.linkedin };
      const priceLists = new Map(originals.filter(row => !row.variant).map(row => [row.ending, row.prices]));
      const reprice = row => {
        if (local || row.status !== 'available' || row.premium) return row;
        const list = (priceLists.get(row.ending) ?? []).filter(offer => offer.checkedAt && offer.source?.startsWith('https://'))
          .map(offer => ({ ...plainOffer(offer, row.domain), buyUrl: offer.buyUrl ? shopSearchUrl(shopIds.get(offer.shop), row.domain) : null }));
        const mostRecent = [...(row.prices ?? []), ...list].sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt));
        const prices = [...new Map(mostRecent.map(offer => [offer.shop, offer])).values()]
          .sort((a, b) => a.threeYearUsd - b.threeYearUsd);
        return { ...row, prices };
      };
      const seen = new Set();
      const decorate = rows => rows.map(row => {
        if (owned.has(row.domain)) return { ...row, status: 'owned', prices: [] };
        const variant = row.variant ?? row.domain.split('.')[0] !== label;
        return { ...row, variant, source: row.source?.includes('://') ? row.source : registrySource(row.domain, row.ending, row.evidence ?? row.source),
          prices: (row.prices ?? []).map(offer => ({ ...offer, recommended:
            fitsBudget(offer, args, pickCapUsd) })) };
      });
      const rows = decorate([...close.map(reprice), ...originals.filter(row => !close.some(variant => variant.domain === row.domain))]
        .filter(row => !seen.has(row.domain) && seen.add(row.domain)));
      const mark = localChecks?.trademarks?.us ?? check.trademarks?.us ?? check.nameChecks?.trademarks?.us;
      const liveMark = mark?.status === 'exact_match_found' || check.trademarks?.eu?.status === 'exact_match_found';
      const options = rows.filter(row => row.status === 'available' && !row.premium && canRecommend(row.ending, args.eligible)
        && !(liveMark && (base || row.variant))
        && (row.domain === exact || preferenceScore(row.ending, args, { ending: true }) >= 0))
        .flatMap(row => row.prices.filter(offer => offer.buyUrl).map(offer => ({ ...offer, domain: row.domain,
          now: offer.firstPaymentUsd, total: offer.threeYearUsd })));
      // choosePick drops a DNS-locked offer when the same domain has an unlocked one within $2 over 3 years.
      const pick = (offers, requested = preferredFor(args)) => choosePick(offers.filter(offer => fitsBudget(offer, args)), {
        requested, eligible: args.eligible, exactLabel: label, upfrontCap: args.budget, budget: args.budgetThreeYearUsd, allowOverCap: false,
      }) ?? null;
      const choice = { ...comparison?.choice, pick: pick(options) };
      const domains = exact ? decorate(check.domains) : rows;
      const exactChoice = exact ? { ...check.choice, pick: pick(options.filter(offer => offer.domain === exact), [exact]) } : choice;
      const app = localChecks?.appStore ?? check.appStore ?? check.nameChecks?.appStore;
      const play = localChecks?.googlePlay ?? check.googlePlay ?? check.nameChecks?.googlePlay;
      const sale = exact && hit?.status === 'taken' && !owned.has(exact)
        ? hostedSale ?? saleFrom(exact, exact === com ? domain ?? {} : exactSite ?? {}) : null;
      const cheapestSameName = pick(options.filter(offer => offer.domain.startsWith(label + '.') &&
        !offer.domain.endsWith('.com') && !offer.domain.endsWith('.ai')));
      const advice = affordableAdvice(rows, adviceContext, cheapestSameName, check.checkedAt ?? new Date().toISOString(),
        args.budgetThreeYearUsd ?? pickCapUsd, args.budget);
      return { ...check, domains, choice: exactChoice,
        [alternativeEndings]: exact && comparison ? { ...comparison, domains: rows, choice } : undefined,
        ownedDomains, ranked: Boolean(context || args.budgetThreeYearUsd !== undefined || preferredFor(args).length || args.dislikes?.length), context: name || domain ? adviceContext : null, advice,
        ...(app && { appStore: { ...app, source: appleSource } }),
        ...(play && { googlePlay: { ...play, source: play.link ?? playSearchLink(check.query.name) } }),
        ...(mark && { trademarks: { ...check.trademarks, us: { ...mark, source: mark.searchUrl ?? 'https://tmsearch.uspto.gov/' } } }),
        ...(base && localChecks && { nameChecksFor: base.name }),
        ...(sale && { sale }),
      };
    };
  }

  async function hostedLookup(args, triage, started, streamDomains = false) {
    if (!hosted || args?.confirm === true || (triage && args?.additionalHandles?.length)) return null;
    let rows;
    try {
      (triage ? triageArguments : cliArguments)(args);
      rows = (triage ? triageRows : checkRows)(args);
      if (!rows.length || (triage && args.names.some(name => !normalizeName(name)))) return null;
    } catch (problem) {
      return errorResult(problem.message);
    }
    const { detail, ...lookupArgs } = args;
    const key = JSON.stringify([triage, streamDomains, Object.entries(lookupArgs).sort(([a], [b]) => a.localeCompare(b))]);
    let lookup = hostedLookups.get(key);
    const repeat = Boolean(lookup);
    if (!lookup) {
      const extra = selectedEndings(args).filter(ending => !defaultEndings.includes(ending));
      const enhance = !triage && streamDomains ? nameEvidence(args) : null;
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, hostedShutdown.signal, AbortSignal.timeout(hostedLookupMs)]);
      const job = { result: null, first: null };
      const early = new Array(rows.length);
      const firstChecks = [];
      let received = 0;
      let canStream = false;
      let ready;
      job.ready = new Promise(resolve => { ready = resolve; });
      const receive = (answer, index, qualifies = false, apple, alternatives) => {
        if (!streamDomains || early[index]) return;
        early[index] = { ...answer };
        if (apple) firstChecks.push(apple.then(appStore => { if (appStore) early[index].appStore = appStore; }));
        if (alternatives) firstChecks.push(alternatives.then(comparison => { early[index][alternativeEndings] = comparison; }));
        received += 1;
        if (qualifies) canStream = true;
        if (received === rows.length && canStream) {
          // Keep the domain answer available at the deadline, even while Apple's retry runs in the background.
          job.first = within({ done: Promise.all(firstChecks) }, Math.min(timeout, hostedFirstAnswerMs) - (performance.now() - started))
            .then(() => renderHostedLookup(early.map(answer => ({ ...answer })), lookupArgs, triage, { pending: true, enhance }));
          ready();
        }
      };
      job.done = Promise.all(rows.map(async ({ name }, index) => {
        const answer = await hosted.check(name, name.includes('.') ? [] : extra, signal,
          streamDomains ? (value, apple, alternatives) => receive(value, index, true, apple, alternatives) : undefined,
          enhance ? { compareExact: row => (args.ownedDomains ?? []).some(domain => portfolioDomain(domain) === row.domain)
            || ((args.budgetThreeYearUsd !== undefined || ['com', 'ai'].includes(row.ending)) && overCap(row, args)),
            comparisonEndings: name.includes('.') ? extra : [] } : undefined);
        receive(answer, index);
        return answer;
      })).then(async answers => {
        const first = await job.first;
        return renderHostedLookup(answers, lookupArgs, triage, { reuse: first?.resultPage, enhance });
      }, () => {
          hostedDebug('Hosted domain lookup could not finish; using the local check.');
          return null;
        }).then(result => {
          job.result = result;
          job.finished = true;
          ready(result);
          setTimeout(() => { if (hostedLookups.get(key) === job) hostedLookups.delete(key); }, keepFinishedMs).unref();
        }).finally(() => controller.abort());
      lookup = job;
      hostedLookups.set(key, job);
    }
    const ready = repeat || detail === 'full' ? lookup.done : lookup.ready;
    if (!await within({ done: ready }, timeout - (performance.now() - started))) {
      if (lookup.first && streamDomains && !repeat) {
        const page = await lookup.first;
        if (page) return lookupResult(page, args);
      }
      hostedDebug('Hosted check exceeded the tool response budget; it is still running.');
      return lookupResult({
        display: attributed('Domain Hound needs a little longer for this one. Ask again in a moment for the result.'),
        complete: false, pending: true,
      }, args, triage);
    }
    const page = lookup.finished ? lookup.result : await lookup.first;
    if (!page || page.isError) return page;
    return lookupResult(page, args, triage);
  }

  async function renderHostedLookup(checks, args, triage, { pending = false, reuse, enhance } = {}) {
    try {
      const base = hostedChecks(checks.map(value => {
        const check = checkedReferrals(value);
        const alternatives = check[alternativeEndings];
        return { ...check, domains: check.domains.map(row => withPriceOffers(row, check.choice?.pick)),
          ...(alternatives && { [alternativeEndings]: { ...alternatives,
            domains: alternatives.domains.map(row => withPriceOffers(row, alternatives.choice?.pick)) } }) };
      }), args, triage);
      const evidence = enhance ? await Promise.all(base.map(check => enhance(check))) : base;
      const page = await pages(hostedResult(triage ? evidence : reuseVariantTrademarks(evidence), args, null, { pending }), args,
        { triage, reuse, refresh: pending });
      if (triage && scoreLog?.enabled) {
        const scored = evidence.filter(check => Number.isInteger(check.score?.value))
          .sort((a, b) => compareScores(a.score, b.score));
        track(scoreLog.shown(scored.slice(0, args.shortlist ? 8 : scored.length).map(({ query, score }) => ({
          label: query.ascii, name: query.name, score,
        }))));
      }
      return triage ? page : withCheckQuoteOffer(page, args);
    } catch {
      return errorResult('Domain Hound could not format the result.');
    }
  }

  async function generateNames(args, started) {
    let input;
    try {
      input = generationArguments(args);
    } catch (problem) {
      return errorResult(problem.message);
    }
    const local = () => toolResult(JSON.stringify({
      display: attributed(args.detail === 'full'
        ? 'Use naming_brief, then send your candidates to check_batch.\n\n' + namingRecipe(input.idea, input)
        : 'Name generation is unavailable. Use naming_brief, then send your candidates to check_batch.'),
      source: 'local', unavailable: true,
    }));
    const { allowsName, allowsEnding } = namingDislikes(input.dislikes);
    const role = rolePreference(input.likes);
    if (input.proposals) {
      input = { ...input, proposals: input.proposals.filter(proposal => typeof proposal?.name === 'string' && allowsName(proposal.name))
        .sort((a, b) => role(b.name) - role(a.name)) };
      if (!input.proposals.length) return local();
    }
    if (!hosted && (!input.proposals || !context?.proposalDomains)) return local();
    const key = JSON.stringify(input);
    let job = generations.get(key);
    if (!job) {
      job = { page: null };
      generations.set(key, job);
      const proposed = new Map((input.proposals ?? []).flatMap(proposal => {
        const label = normalizeName(proposal?.name);
        return label ? [[label, proposal]] : [];
      }));
      const write = (value, pending = false, failed = false) => {
        const generation = checkedReferrals(value);
        generation.names = generation.names.filter(entry => allowsName(entry.name)).map(entry => {
          const domains = entry.domains.filter(row => allowsEnding(domainEnding(row.domain)))
            .map(row => withPriceOffers(row, entry.domain));
          if (!entry.domain || allowsEnding(domainEnding(entry.domain.domain))) return { ...entry, domains };
          const options = domains.filter(row => row.status === 'available' && !row.premium && canRecommend(row.ending, input.eligible))
            .flatMap(row => row.prices.filter(offer => offer.buyUrl && fitsBudget(offer, input)).map(offer => ({
              ...offer, domain: row.domain, now: offer.firstPaymentUsd, total: offer.threeYearUsd,
            })));
          const pick = choosePick(options, { budget: input.budgetThreeYearUsd, eligible: input.eligible, allowOverCap: false });
          return { ...entry, domains, domain: pick ?? null };
        }).sort((a, b) => role(b.name) - role(a.name));
        if (generation.suggestions) generation.suggestions = generation.suggestions.filter(entry => allowsName(entry.name));
        return pages(hostedResult(generatedChecks(generation, proposed), input, generation, { pending, failed }), input,
          { triage: true, reuse: job.page?.resultPage, refresh: pending }).then(page => { job.page = page; });
      };
      const hasDetails = generation => generation?.stage === 'initial' && typeof generation.details?.id === 'string';
      job.initial = (async () => {
        const remote = hosted?.generate(input, AbortSignal.timeout(Math.max(1, Math.floor(timeout - 750))))
          .then(value => ({ value }), error => ({ error }));
        // The live worker can send a receipt before it has names. Use local registry results for the first
        // table while the hosted checks run, then update the same receipt with the screened shortlist.
        if (proposed.size && context?.proposalDomains) {
          const domains = await context.proposalDomains([...proposed.keys()]).catch(() => []);
          const offers = new Map(domains.flatMap(row => {
            if (row.status !== 'available' || row.premium || !allowsEnding(domainEnding(row.domain))) return [];
            const price = row.prices.find(offer => offer.buyUrl && offer.renewalUsd <= 20 && offer.threeYearUsd <= pickCapUsd);
            return price ? [[row.domain, { row, price }]] : [];
          }));
          const names = [...proposed.entries()].flatMap(([label, proposal]) => {
            const available = ['com', 'app', 'dev'].map(ending => offers.get(label + '.' + ending)).filter(Boolean);
            const [first] = available;
            return first ? [{ ...proposal, domain: { domain: first.row.domain, ...first.price },
              domains: available.map(offer => offer.row), screening: 'partial' }] : [];
          });
          if (names.length) {
            const first = { stage: 'initial', names, checkedAt: new Date().toISOString() };
            await write(first, Boolean(remote));
            if (remote) job.finish = track(remote.then(async ({ value, error }) => {
              if (error) throw error;
              return hasDetails(value) ? hosted.finishGeneration(value) : value;
            }).then(
              final => write(final.names.length ? final : first),
              () => write(first, false, true),
            ));
            return;
          }
        }
        if (!remote) throw new Error('No naming results');
        const { value: initial, error } = await remote;
        if (error) throw error;
        const pending = hasDetails(initial);
        await write(initial, pending);
        if (pending) job.finish = track(hosted.finishGeneration(initial).then(final => write(final), () => write(initial, false, true)));
      })();
      job.initial.then(() => {
        setTimeout(() => { if (generations.get(key) === job) generations.delete(key); }, keepFinishedMs).unref();
      }, () => generations.delete(key));
    }
    try {
      await job.initial;
      if (args.detail === 'full' && job.finish) await within({ done: job.finish }, timeout - (performance.now() - started));
      return lookupResult(job.page, args, true);
    } catch {
      return local();
    }
  }

  // A host batch: checked here, without the hosted naming service. Repeated calls with the same names share one run.
  const batches = new Map();
  async function runBatch(args, started) {
    let candidates;
    try {
      candidates = batchArguments(args);
      validateDetail(args);
    } catch (problem) {
      return errorResult(problem.message);
    }
    if (!context?.batchDomains || !context?.localChecks) {
      return errorResult('Use triage_names with these names instead.');
    }
    const { candidates: _candidates, detail, ...brief } = args;
    const key = JSON.stringify([candidates, Object.entries(brief).sort(([a], [b]) => a.localeCompare(b))]);
    let job = batches.get(key);
    if (!job) {
      job = (async () => {
        const result = await checkBatch(candidates, context, { deadline: started + timeout - 1200, context: brief });
        const proposed = new Map(candidates.map(entry => [entry.label, entry]));
        const generation = batchGeneration(result);
        const page = await pages(hostedResult(generatedChecks(generation, proposed), {}, generation), {}, { triage: true })
          .catch(() => null);
        return { result, resultPage: page?.resultPage ?? null };
      })();
      batches.set(key, job);
      job.then(() => setTimeout(() => { if (batches.get(key) === job) batches.delete(key); }, keepFinishedMs).unref(),
        () => batches.delete(key));
    }
    try {
      const { result, resultPage } = await job;
      const link = resultPage && resultsLine(resultPage).replace(/^Results page:/, 'All prices, shops and checks:');
      const answer = batchAnswer(result, { link });
      const picks = result.picks.map(batchFacts);
      return { content: [{ type: 'text', text: answer }, { type: 'text', text: doneGuidance }], isError: false,
        structuredContent: { answer, next: doneGuidance, picks, ...(resultPage && { resultPage }) } };
    } catch {
      return errorResult('Domain Hound could not format the result.');
    }
  }

  // The handle rows for one set of extra platforms, shared by every call on the same lookup.
  function handleCheck(lookup, args) {
    const extraPlatforms = args.additionalHandles ?? [];
    const key = JSON.stringify(extraPlatforms.slice().sort());
    lookup.handleChecks ??= new Map();
    if (!lookup.handleChecks.has(key)) lookup.handleChecks.set(key, { rows: null, task: null, extraPlatforms });
    return lookup.handleChecks.get(key);
  }

  function writeTriagePage(lookup, data, args, refresh) {
    const work = (lookup.pageWork ?? Promise.resolve()).then(async () => {
      const page = await pages({ ...data, source: 'local' }, args, { triage: true, reuse: lookup.page, refresh });
      lookup.page = page.resultPage;
      return page;
    });
    lookup.pageWork = work.catch(() => {});
    return work;
  }

  // Write the name screen's page with the handle rows known so far. The page keeps one URL per lookup, and it
  // reloads itself while the follow-up or the handle checks are still running.
  async function triageReceipt(lookup, args, data) {
    lookup.args = args;
    const { handleTargets, followUp: more, ...evidence } = data;
    let running = Boolean(more) && !lookup.laterDone;
    if (handleTargets?.length) {
      const check = handleCheck(lookup, args);
      const targets = new Map(handleTargets.map(({ name, index }) => [index, name]));
      const entries = evidence.names.flatMap((row, index) => {
        const target = targets.get(index);
        if (!target) return [];
        const rows = check.rows?.get(target) ?? pendingHandleRows(target, check.extraPlatforms);
        return [[row.name, rows]];
      });
      const handleRows = new Map(entries);
      evidence.receiptDetails = evidence.receiptDetails.map((detail, index) => ({
        ...detail, handles: handleRows.get(evidence.names[index].name),
      }));
      evidence.handles = Object.fromEntries(entries.map(([name, rows]) => [name, {
        taken: rows.filter(row => row.state === 'taken').map(row => row.platform),
        not_found: rows.filter(row => row.state === 'not-found').map(row => row.platform),
        not_seen: rows.filter(row => row.state === 'not-seen').map(row => row.platform),
        check: rows.filter(row => row.state === 'unknown').map(row => row.platform),
      }]));
      if (!check.rows) {
        evidence.handlesPending = true;
        running = true;
      }
      rescore(evidence, handleRows);
    }
    const page = await writeTriagePage(lookup, evidence, args, running);
    if (!running && !lookup.scoreLogged) {
      lookup.scoreLogged = true;
      logShown(evidence, args.shortlist);
    }
    return page;
  }

  // The screen scored names before the handle checks; score again with GitHub, npm and Bluesky as they land, and
  // put the top picks back in score order.
  function rescore(evidence, handleRows) {
    evidence.receiptDetails = evidence.receiptDetails.map((detail, index) => {
      const rows = handleRows.get(evidence.names[index].name);
      if (!detail?.scoreInput || !rows) return detail;
      const score = scoreName({ ...detail.scoreInput, handles: scoreHandles(rows) });
      if (detail.score?.overridesAvoid && score.value != null) score.overridesAvoid = true;
      evidence.names[index] = { ...evidence.names[index], score: compactScore(score) };
      return { ...detail, score };
    });
    if (Array.isArray(evidence.top)) {
      const scoreOf = name => evidence.names.find(row => row.name === name)?.score;
      evidence.top = evidence.top.map((row, index) => ({ row, index }))
        .sort((a, b) => compareScores(scoreOf(a.row.name), scoreOf(b.row.name)) || a.index - b.index).map(({ row }) => row);
    }
  }

  // One log line per scored name, once its checks are done; only when the person turned the local log on.
  function logShown(evidence, shortlist) {
    if (!scoreLog?.enabled) return;
    const rows = (evidence.receiptDetails ?? []).flatMap((detail, index) => {
      const row = evidence.names[index];
      const score = detail?.score;
      return !Number.isInteger(score?.value) || score.pending || (shortlist && !scoreEligible({ ...row, ...detail }))
        ? [] : [{ label: normalizeName(row.name), name: row.name, score }];
    });
    track(scoreLog.shown(rows.sort((a, b) => compareScores(a.score, b.score))));
  }

  // After the answer: run the handle checks and collect the follow-up, rewriting the same page as each one lands.
  function followUp(lookup) {
    if (lookup.following) return;
    lookup.following = true;
    const rewrite = () => lookup.outcome?.data && triageReceipt(lookup, lookup.args, lookup.outcome.data);
    const { handleTargets } = lookup.outcome.data;
    if (handleTargets?.length) {
      const check = handleCheck(lookup, lookup.args);
      if (!check.task) {
        const rows = [...new Set(handleTargets.map(({ name }) => name))].map(name => ({ name, variants: true }));
        check.task = socialLookup(rows, { extraPlatforms: check.extraPlatforms, freshRun: true })
          .then(answers => { check.rows = answers; }, () => {
            check.rows = new Map(rows.map(({ name }) => [name,
              pendingHandleRows(name, check.extraPlatforms).map(row => ({ ...row, why: 'no clear answer in time' }))]));
          });
        track(check.task.then(rewrite));
      }
    }
    if (lookup.outcome.data.followUp) {
      track(lookup.later.then(next => {
        lookup.laterDone = true;
        // The re-assessed result replaces the first answer for the page and for any repeat call.
        if (next) lookup.outcome = { data: next };
        else {
          const data = lookup.outcome.data;
          const finish = row => {
            if (!row) return row;
            const { waiting, reason, ...rest } = row;
            return { ...rest, ...(reason && { reason: reason.replace(/still checking [^·]+/g, 'one or more checks did not finish ') }) };
          };
          lookup.outcome = { data: { ...data, followUp: false, names: data.names.map(finish),
            receiptDetails: data.receiptDetails?.map(finish) } };
        }
        return rewrite();
      }));
    }
  }

  // A lookup that outlived its call writes its finished page anyway, then continues as above.
  function finishInBackground(lookup, args, progressPage) {
    lookup.args = args;
    if (lookup.background) return;
    lookup.background = true;
    track(lookup.done.then(async () => {
      if (!lookup.outcome?.data) {
        if (progressPage) await writeTriagePage(lookup, { ...progressPage, failed: true }, args, false);
        return;
      }
      await triageReceipt(lookup, lookup.args, lookup.outcome.data);
      followUp(lookup);
    }));
  }

  let initialized = false;
  let negotiated = false;

  async function handle(line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return error(null, -32700, 'Parse error');
    }
    if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return error(null, -32600, 'Invalid request');
    }
    const { id, method, params } = request;
    if (!Object.hasOwn(request, 'id')) {
      if (negotiated && method === 'notifications/initialized') initialized = true;
      return;
    }
    if (typeof id !== 'string' && typeof id !== 'number') return error(null, -32600, 'Invalid request ID');
    const reply = result => send({ id, result });
    if (method === 'ping') return reply({});
    if (method === 'initialize') {
      if (negotiated) return error(id, -32600, 'Domain Hound is already negotiating or initialized');
      const version = params?.protocolVersion;
      if (typeof version !== 'string') return error(id, -32602, 'Missing protocol version');
      negotiated = true;
      return reply({
        protocolVersion: versions.includes(version) ? version : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'domain-hound', title: 'Domain Hound', version: serverVersion },
        instructions: serverInstructions,
      });
    }
    if (method !== 'tools/list' && method !== 'tools/call') return error(id, -32601, 'Method not found');
    if (!initialized) return error(id, -32000, 'Domain Hound has not been initialized');
    if (method === 'tools/list') {
      const [{ dossierTool }, { portfolioTool }] = await Promise.all([
        import('./dossier.mjs'), import('./clis/portfolio/portfolio.mjs'),
      ]);
      return reply({ tools: registeredTools([checkTool, triageTool, batchTool, namingTool, generateTool, legacyNamingTool, watchTool, dossierTool, portfolioTool]) });
    }
    const { name, arguments: args } = params ?? {};
    if (purchaseToolNames.has(name)) return reply(await callPurchaseTool(name, args));
    if (name === namingTool.name) {
      const brief = args ?? {};
      try {
        if (!isObject(brief) || Object.keys(brief).some(key => !Object.hasOwn(namingTool.inputSchema.properties, key))) {
          throw new Error('Send an idea and any known naming context.');
        }
        const { idea, ...context } = brief;
        const input = generationArguments({ idea: idea ?? 'Missing business description', ...context });
        const instructions = namingRecipe(idea, input);
        return reply({ content: [{ type: 'text', text: instructions }], structuredContent: { brief, instructions }, isError: false });
      } catch (problem) {
        return reply(errorResult(problem.message));
      }
    }
    if (name === legacyNamingTool.name || name === 'naming_method') {
      if (args !== undefined && (!isObject(args) || Object.keys(args).some(key => key !== 'about') ||
        (Object.hasOwn(args, 'about') && (typeof args.about !== 'string' || !args.about.trim() ||
          args.about.length > legacyNamingTool.inputSchema.properties.about.maxLength)))) {
        return reply(errorResult('naming_guide accepts an optional about description of up to 512 characters.'));
      }
      return reply(toolResult(JSON.stringify({ display: attributed(namingRecipe(args?.about?.slice(0, 160))) })));
    }
    if (name === batchTool.name) return reply(await runBatch(args, performance.now()));
    if (name === watchTool.name) {
      let result;
      try {
        result = withWatchQuoteOffer(await watch(args));
      } catch (problem) {
        return reply(errorResult(problem.message));
      }
      // Preserve a successful submission response even if disk space or local permissions prevent a receipt.
      const data = await pages(result, {}, { watch: true }).catch(() => ({ ...result, display: result.say }));
      return reply(toolResult(JSON.stringify(data)));
    }
    if (name === 'taken_domain_dossier') {
      try {
        return reply(toolResult(JSON.stringify(await dossier(args))));
      } catch (problem) {
        return reply(errorResult(problem.message));
      }
    }
    if (name === 'my_domains') {
      try {
        return reply(toolResult(JSON.stringify(await portfolio(args))));
      } catch (problem) {
        return reply(errorResult(problem.message));
      }
    }
    const purchase = isObject(args) && args.purchase === true;
    const started = performance.now();
    if (name === generateTool.name || (name === triageTool.name && isObject(args) && Object.hasOwn(args, 'idea'))) {
      return reply(shortReply(await generateNames(args ?? {}, started), args ?? {}, true));
    }
    if (name === triageTool.name) {
      const fromHost = await hostedLookup(args, true, started);
      if (fromHost) return reply(shortReply(fromHost, args, true));
      let current;
      const result = await runLookup(args, triageArguments, triageRows, (data, lookup) => triageReceipt(lookup, args, data),
        async (progress, timing, lookup) => {
          const summary = progressText(progress, { ...timing, triage: true, purchase });
          // Without a repeat call, the finished result still reaches the same page when the lookup ends.
          if (!progress.answers.size) {
            finishInBackground(lookup, args);
            return localProgress(summary);
          }
          const progressPage = pendingTriage(progress, timing.rows);
          const { resultPage } = await writeTriagePage(lookup, progressPage, args, true);
          finishInBackground(lookup, args, progressPage);
          const shown = JSON.parse(summary);
          shown.display = resultsLine(resultPage) + '\n' + shown.display;
          return localProgress(JSON.stringify({ ...shown, resultPage }));
        }, lookup => { current = lookup; }, started);
      reply(shortReply(result, args, true));
      if (!result.isError && current?.finished && current.outcome?.data) followUp(current);
      return;
    }
    // The old advertised name remains callable for pinned tool references and scripts.
    if (name !== checkTool.name && name !== 'broker_find') return error(id, -32602, 'Unknown tool');
    // An exact lookup includes the purchase line while its registration status is unsettled.
    const exact = isObject(args) && typeof args.query === 'string' && args.query.includes('.');
    const result = await hostedLookup(args, false, started, name === checkTool.name) ?? await runLookup(
      args, cliArguments, checkRows, data => pages({ ...data, source: 'local' }, args,
        { enhance: name === checkTool.name ? nameEvidence(args) : null }).then(page => withCheckQuoteOffer(page, args)),
      (progress, timing) => localProgress(progressText(progress, { ...timing, purchase: purchase || exact })), undefined, started,
    );
    if (exact && args.picked === true && !result.isError && result.structuredContent?.resultPage) {
      track(scoreLog?.picked(args.query, 'check_domains'));
    }
    if (name !== checkTool.name) return reply(result);
    const full = args?.detail === 'full';
    const answer = shortReply(compactCheckResult(result, full), args);
    return reply(full ? fitFullCheck(answer) : answer);
  }

  const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
  for await (const line of lines) {
    const response = handle(line).finally(() => pending.delete(response));
    pending.add(response);
  }
  await Promise.all(pending);
  hostedShutdown.abort();
  while (background.size) await Promise.all(background);
  // The client has gone, so nobody can collect a lookup that is still running.
  for (const lookup of lookups.values()) if (!lookup.exited) lookup.child.kill('SIGKILL');
  await Promise.all([...lookups.values()].flatMap(lookup => [lookup.done, lookup.later]));
}

if (isEntry(import.meta.url)) await serve();
