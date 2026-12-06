import { attributed, md } from './display.mjs';
import { canRecommend, cheapestOffer, choosePick, normalizeName } from './clis/domain-check/name-search.mjs';
import { priceDayIso } from './clis/domain-check/prices.mjs';
import { compareScores, scoreEligible, scoreHandles, scoreName } from './clis/domain-check/name-score.mjs';
import { relevantClasses } from './clis/domain-check/triage-sources.mjs';
import { handleLabel } from './clis/domain-check/handles.mjs';
import { googlePlayLabel, googlePlayLinkLabel, playSearchLink } from './clis/domain-check/google-play.mjs';
import { plainOffer, referralLike } from './referrals.mjs';
import { closeLabels, saleLine } from './name-context.mjs';
import { alternativeEndings } from './hosted.mjs';

const money = value => Number.isFinite(value) ? '$' + value.toFixed(2) : 'price at shop';
const platforms = ['LinkedIn', 'X', 'Instagram', 'TikTok', 'YouTube', 'Threads', 'Facebook', 'Reddit', 'Twitch', 'GitHub'];

function link(label, value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      return '[' + md(label) + '](' + url.href.replaceAll('(', '%28').replaceAll(')', '%29') + ')';
    }
  } catch { /* A source without a public link still has a label. */ }
  return md(label);
}

export const usTrademark = check => check.trademarks?.us ?? check.nameChecks?.trademarks?.us;

export function withPriceOffers(row, pick) {
  if (!row.morePrices?.length && !row.priceWinners) return row;
  const { morePrices, priceWinners, ...base } = row;
  const prices = [...(row.prices ?? []), ...(morePrices ?? [])];
  if (!prices.length && pick?.domain === row.domain && pick.shop && Number.isFinite(pick.firstPaymentUsd)) prices.push(pick);
  const shops = new Set(prices.map(offer => offer.shop));
  const winners = Object.fromEntries(Object.entries(priceWinners ?? {}).filter(([, winner]) => winner && shops.has(winner.shop))
    .map(([kind, winner]) => {
      const { cheaperRenewalJump, ...quote } = winner;
      return [kind, { ...quote, ...(shops.has(cheaperRenewalJump?.shop) && { cheaperRenewalJump }) }];
    }));
  return { ...base, prices, ...(Object.keys(winners).length && { priceWinners: winners }) };
}

export function reuseVariantTrademarks(checks) {
  const label = check => check.query.ascii ?? normalizeName(check.query.name.split('.')[0]);
  const answered = row => ['exact_match_found', 'no_exact_match_found'].includes(row?.status);
  return checks.map(check => {
    const base = check.query.exactDomain && checks.find(other => other !== check && closeLabels(label(other)).includes(label(check)));
    const inherited = Object.fromEntries(Object.entries(base?.trademarks ?? base?.nameChecks?.trademarks ?? {})
      .filter(([, row]) => answered(row)));
    const marks = Object.keys(inherited).length ? inherited : check.trademarks ?? check.nameChecks?.trademarks;
    const inheritedFrom = Object.keys(inherited).length ? base.query.name : check.nameChecksFor;
    if (!marks && !inheritedFrom) return check;
    // Recorded matches can block recommendations of variants while preserving the availability result.
    const blocked = Object.values(marks ?? {}).some(row => row?.status === 'exact_match_found');
    const choice = (choice, rows) => blocked && choice?.pick && (inheritedFrom || rows.some(row => row.variant && row.domain === choice.pick.domain))
      ? { ...choice, pick: null } : choice;
    const alternatives = check[alternativeEndings];
    return { ...check, ...(inheritedFrom && { nameChecksFor: inheritedFrom }),
      ...(marks && { trademarks: marks }),
      ...(check.nameChecks && marks && { nameChecks: { ...check.nameChecks, trademarks: marks } }),
      choice: choice(check.choice, check.domains),
      ...(alternatives && { [alternativeEndings]: { ...alternatives, choice: choice(alternatives.choice, alternatives.domains) } }) };
  });
}

const usptoSearch = 'https://tmsearch.uspto.gov/';

function usptoLink(label, value) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://tsdr.uspto.gov' && !url.username && !url.password) return link(label, url.href);
  } catch { /* The trademark search is available when the filing link is missing. */ }
  return link(label, usptoSearch);
}

export function trademarkLines(check, pending, markLimit = 10) {
  const us = usTrademark(check);
  if (us?.status === 'pending' || (!us && pending)) return ['Trademark check still running.'];
  if (us?.status === 'no_exact_match_found') return ['US trademark: no exact live match found.'];
  if (us?.status !== 'exact_match_found') return ['US trademark: couldn’t check. ' + link('Search US trademarks', usptoSearch)];
  const marks = us.marks?.length ? us.marks.slice(0, markLimit) : [{ mark: check.query.name }];
  return [...marks.map(mark => 'Heads-up: ' + usptoLink(mark.mark || check.query.name, mark.url)
    + ' has an exact live US trademark match' + (mark.owner ? ' (' + md(mark.owner) + ')' : '') + '.'),
  'Search aid, not legal advice.'];
}

export function domainAnswer({ domains, query, choice }) {
  const exact = domains.find(row => row.domain === query.exactDomain);
  const available = domains.find(row => row.status === 'available');
  if (query.exactDomain) {
    const ending = exact?.reason === 'reserved' ? ' is reserved by the registry.'
      : ['available', 'taken'].includes(exact?.status) ? ' is ' + exact.status + '.' : ' could not be confirmed.';
    return md(query.exactDomain) + ending;
  }
  if (choice?.pick) return pickLine(choice.pick);
  if (available) return md(available.domain) + ' is available.';
  return md(query.name) + (domains.length && domains.every(row => row.status === 'taken')
    ? ' · All checked endings are taken.' : ' · No available endings confirmed.');
}

export function appNameLines(check, pending, withLinks = true) {
  const app = check.appStore ?? check.nameChecks?.appStore;
  const play = check.googlePlay ?? check.nameChecks?.googlePlay;
  const outcome = row => {
    if (['taken', 'exact_match_found'].includes(row?.status)) return 'Taken';
    if (['not-found', 'no_match_found'].includes(row?.status)) return 'No matching app found';
    return row?.status === 'pending' || (!row && pending) ? 'Still checking' : 'Couldn’t check';
  };
  const match = withLinks && app?.matches?.[0];
  const playMatch = play?.status === 'taken' ? play.match : null;
  const playOutcome = play?.label ?? ({
    taken: 'Taken on Google Play', 'not-found': 'No app with this name on Google Play',
  }[play?.status] ?? (play?.status === 'pending' || (!play && pending) ? 'Still checking' : googlePlayLabel));
  const playEvidence = playMatch ? ' · ' + (withLinks ? link(playMatch.title, playMatch.link) : md(playMatch.title))
      + ' · ' + md(playMatch.developer)
    : withLinks ? ' · ' + link(googlePlayLinkLabel, play?.link ?? playSearchLink(check.query.name)) : '';
  return ['App Store (iOS) · ' + outcome(app) + (match ? ' · ' + link(match.name, match.url) : ''),
    'Google Play (Android) · ' + playOutcome + playEvidence];
}

export function hostedIntroLines(check, pending, markLimit = 10, withAppLinks = true) {
  return [domainAnswer(check), ...appNameLines(check, pending, withAppLinks), ...trademarkLines(check, pending, markLimit)];
}

export function nameCheckLines(details, pending) {
  if (!details) return [pending ? 'Name checks are still running. Call the same tool with the same input to collect them.' : 'Name checks could not be completed.'];
  return platforms.flatMap(platform => {
    const handle = details.handles?.find(row => row.platform === platform);
    if (!handle) return [];
    const label = handleLabel(handle);
    return platform + ' · ' + (handle.linkLabel ? label + ' · ' + link(handle.linkLabel, handle.link) : link(label, handle.link));
  });
}

function priceLine(offer, cheapest, domain) {
  const term = offer.minimumYears > 1 ? ' · ' + money(offer.firstPaymentUsd) + ' upfront for ' + offer.minimumYears + ' years' : '';
  const date = priceDayIso(offer.checkedAt);
  return link(offer.shop, plainOffer(offer, domain).buyUrl) + (cheapest ? ' (cheapest upfront)' : '') + ' · '
    + money(offer.firstYearUsd) + ' first year · ' + money(offer.renewalUsd) + ' yearly renewal · '
    + money(offer.threeYearUsd) + ' over three years' + term
    + (offer.needsCloudflareDns ? ' · requires Cloudflare DNS' : '')
    + (date ? ' · price checked ' + link(date, referralLike(offer.source) ? null : offer.source) : '');
}

export function pickLine(pick) {
  if (pick.owned) return 'You own ' + md(pick.domain) + '.';
  const date = priceDayIso(pick.checkedAt);
  return 'The Hound’s pick is ' + md(pick.domain) + ' at ' + md(pick.shop) + ' for ' + money(pick.threeYearUsd) + ' over three years.'
    + (date ? ' Price checked ' + date + '.' : '');
}

export function checkLines(check, pending, { local = false, includePick = true } = {}) {
  const { domains, choice, nameChecks, score } = check;
  const pick = choice?.pick;
  const taken = domains.filter(row => row.status === 'taken').map(row => row.domain);
  const reserved = domains.filter(row => row.reason === 'reserved');
  const unknown = domains.filter(row => row.status === 'unknown' && row.reason !== 'reserved');
  return [
    ...(score?.filtered ? [md(check.query.name) + ' · ' + md(score.filtered)]
      : Number.isInteger(score?.value) ? [md(check.query.name) + ' · Name score ' + score.value + '/100 · ' + md(score.band),
        ...(score.reasons ?? []).map(md)] : []),
    ...(pick && includePick ? [pickLine(pick)] : []),
    ...domains.filter(row => row.status === 'owned').map(row => 'Yours · ' + md(row.domain)),
    ...domains.filter(row => row.status === 'available').flatMap(row => {
      const prices = row.prices ?? [];
      const cheapest = !local && cheapestOffer(prices);
      return ['Available · ' + md(row.domain),
        ...(prices.length ? prices.map(offer => priceLine(offer, offer === cheapest, row.domain)) : ['Check the price at the shop.']),
        ...(local && row.confirmed ? ['Confirmed at the shop.'] : [])];
    }),
    ...(taken.length ? ['Taken · ' + taken.map(md).join(', ') + '. '
      + link('Watch', 'https://domainhound.dev/watch/?domain=' + encodeURIComponent(taken[0]))
      + ' · Draft an offer · Try a new name'] : []),
    ...(check.sale ? [saleLine(check.query.exactDomain, check.sale)].filter(Boolean) : []),
    ...(reserved.length ? ['Reserved by the registry · ' + reserved.map(row => md(row.domain)).join(', ') + '.'] : []),
    ...(unknown.length ? ['Could not confirm ' + (domains.length === 1 ? md(unknown[0].domain)
      : unknown.length + (unknown.length === 1 ? ' ending' : ' endings')) + '.'] : []),
    ...(local ? [] : nameCheckLines(nameChecks, pending)),
  ];
}

export function pickDomain(options, { endings, eligible, budget } = {}) {
  return choosePick(options.filter(option => option.buyUrl), {
    requested: endings, eligible, budget, allowOverCap: budget != null,
  }) ?? null;
}

function preferredPick(check, args) {
  if (!args.endings?.length && args.budget == null && !args.eligible?.length && !args.country) return check.choice.pick;
  if (check.query.exactDomain) return check.choice.pick;
  const options = check.domains.filter(row => row.status === 'available' && canRecommend(row.ending, args.eligible)
    && (!args.endings?.length || args.endings.includes(row.ending))).flatMap(row =>
    row.prices.filter(offer => args.budget == null || offer.firstPaymentUsd <= args.budget).map(offer => ({
      ...offer, domain: row.domain, now: offer.firstPaymentUsd, total: offer.threeYearUsd,
    })));
  return pickDomain(options, args);
}

export function hostedChecks(checks, args, triage = false) {
  const classes = relevantClasses(args.category);
  const candidates = new Map(Object.entries(args.candidates ?? {}).map(([name, value]) => [normalizeName(name), value]));
  return checks.map(check => {
    const pick = preferredPick(check, args);
    if (!triage) return pick === check.choice.pick ? check : { ...check, choice: { ...check.choice, pick } };
    const us = usTrademark(check);
    const score = scoreName({
      name: check.query.name,
      candidate: candidates.get(normalizeName(check.query.name)),
      domains: check.domains.filter(row => row.status === 'available' && canRecommend(row.ending, args.eligible)
        && (!args.endings?.length || args.endings.includes(row.ending)))
        .map(row => ({ ending: row.ending, total: row.prices[0]?.threeYearUsd, registry: true })),
      marks: { us: ['exact_match_found', 'no_exact_match_found'].includes(us?.status) ? 'ok' : 'unknown',
        list: us?.marks.map(mark => ({ tier: 'Exact', live: true,
          sameClass: mark.classes?.length ? mark.classes.some(value => classes.includes(value)) : null })) },
      apps: { list: check.nameChecks?.appStore?.matches },
      handles: scoreHandles(check.nameChecks?.handles),
    });
    return { ...check, score, choice: { ...check.choice, pick: scoreEligible({ score }) ? pick : null } };
  });
}

// proposals maps a normalized name to the host's proposal, whose territory and anchor keep the short list diverse.
export function generatedChecks(generation, proposals = new Map()) {
  return generation.names.map(entry => ({
    query: { name: entry.name, exactDomain: null },
    why: entry.why ?? proposals.get(normalizeName(entry.name))?.why,
    ...(proposals.get(normalizeName(entry.name))?.territory && { territory: proposals.get(normalizeName(entry.name)).territory }),
    ...(proposals.get(normalizeName(entry.name))?.anchor && { anchor: proposals.get(normalizeName(entry.name)).anchor }),
    domains: entry.domains,
    choice: { pick: entry.domain },
    nameChecks: entry.nameChecks,
    score: { ...entry.score, value: entry.score?.total },
    share: entry.share,
  }));
}

export function visibleChecks(checks, args, generation) {
  return !generation && args.shortlist && checks.some(check => check.score)
    ? checks.filter(check => scoreEligible(check)).sort((a, b) => compareScores(a.score, b.score)).slice(0, 8) : checks;
}

export function hostedResult(checks, args, generation, { pending = false, failed = false, checkedAt } = {}) {
  checks = checks.map(check => {
    if (!Object.hasOwn(check.choice ?? {}, 'cheapest')) return check;
    const prices = check.domains.filter(row => row.status === 'available' && !row.premium && canRecommend(row.ending, args.eligible)
      && (check.query.exactDomain || !args.endings?.length || args.endings.includes(row.ending)))
      .flatMap(row => row.prices.map(offer => ({ ...offer, domain: row.domain })))
      .filter(offer => args.budget == null || offer.firstPaymentUsd <= args.budget);
    return { ...check, choice: { ...check.choice, cheapest: cheapestOffer(prices) ?? null } };
  });
  const shown = visibleChecks(checks, args, generation);
  const warnings = checks.filter(check => !shown.includes(check) && usTrademark(check)?.status === 'exact_match_found')
    .flatMap(check => trademarkLines(check, pending));
  const lines = [
    ...(shown.length ? shown.flatMap((check, index) => [
      ...(generation && !check.domains.length ? [md(check.query.name)] : hostedIntroLines(check, pending)),
      ...checkLines(check, pending, { includePick: false }),
      ...(index < shown.length - 1 ? [''] : []),
    ]) : [pending && generation?.suggestions?.length
      ? 'Checking domains for ' + generation.suggestions.map(entry => md(entry.name)).join(', ') + '.'
      : pending ? 'Still checking names and domains.' : 'No names passed the checks.']),
    ...warnings,
    ...(pending ? ['The results page updates when the remaining checks finish.'] : []),
    ...(failed ? ['The remaining checks did not finish.'] : []),
    ...(generation?.question && !pending ? [md(generation.question)] : []),
    ...((generation?.priceSnapshot ?? checks[0]?.priceSnapshot)?.checkedAt
      ? ['List prices in USD before tax.'] : []),
  ];
  const names = checks.map(check => {
    const key = row => row.variant ? row.domain : row.ending;
    const rows = status => check.domains.filter(row => row.status === status);
    return { name: check.query.exactDomain ?? check.query.name,
      available: rows('available').map(key), free: rows('available').map(row => ({ d: key(row) })),
      taken: rows('taken').map(key),
      reserved: rows('unknown').filter(row => row.reason === 'reserved').map(key),
      shop_check: rows('unknown').filter(row => row.reason !== 'reserved').map(key),
      ...(check.score && { score: check.score }) };
  });
  const { details, ...generationResult } = generation ?? {};
  return { hosted: true, checks, names, ...(generation && { generation: generationResult }), ...(pending && { pending: true }),
    complete: generation ? !pending && !failed && generation.complete : !pending && checks.every(check => check.complete),
    checkedAt: checkedAt ?? generation?.checkedAt ?? checks[0]?.checkedAt ?? new Date().toISOString(),
    lines: attributed(lines.join('\n'), Boolean(args.purchase || (checks.length === 1 && checks[0].query.exactDomain))).split('\n') };
}
