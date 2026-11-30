---
name: domain-hound
description: Find the best domain and renewal price, find alternatives when taken, and work through a rebrand or a name that can last.
---

# Domain Hound

Work through these questions in order as they become relevant. Give each a short answer. If the founder starts with an idea, use the description they already gave. If it is missing, ask once what the business does and for whom.

1. **What’s the best domain, ending and price?** Call `check_domains` for the exact domain or name. Lead with the best ending, what is due now, and what renewal costs. Pass the business description, markets, preferred endings, eligibility and three-year USD cap when known. Keep registry status, dated list prices, premium prices and live quotes distinct. Use `confirm: true` only for a requested live shop check. Pass exact domains the user says they own as `ownedDomains`. The package includes matching saved portfolio domains on its own.
2. **What's the best alternative if it’s taken?** Use the ranked pick and its short reason. Consider a supported local ending when it fits the market and the user qualifies. Keep the rough-read line about the taken .com when the tool returns one. If it only works through a costly or awkward ending, use the rebrand step. Use `taken_domain_dossier` for public evidence or an offer draft, and `watch_domain` when requested. Leave sending to the person.
3. **What should we call it?** For a business, product or app naming request, confirm the customer, payoff, tone, language and domain constraints in one line. Start with `naming_brief` when available, then apply the naming method below. When the user wants domain and collision checks, give `check_batch` the candidate names, brief and known constraints. Share the evidence-backed picks and the results link. Indicate which checks answered and label near misses with the specific issue.
4. **Which name will still make sense as the business grows?** For each survivor check that it tells a true story, uses a familiar anchor, passes the say-and-spell test, is easy to recall, and can stretch beyond the current feature. Treat exact app and US trademark checks as early screening. If the user is ready to choose, give one winner and one reason it can grow. If they are still exploring, ask which part they would keep and what they like about another name. Keep exact words intact when blending, and carry the other liked sound, image or feeling into fresh names. Send the same brief, earlier `shown` names, `taste` and exact new `feedback` on every round. Update a preference using its same ID when corrected. Show up to three fresh checked names in follow-ups. After three rounds compare the strongest three checked names from the conversation. Recheck one chosen name with `pick` and its `shown` entry if asked to pick.

## Naming method

- Picture one real customer moment. Collect familiar words for the job, result, metaphor, object, role and a phrase with a second meaning. Develop distinct directions before making variations.
- Try real words in a new sense, compact two-word combinations with two useful ideas, and blends with a recoverable anchor. Borrow structures, shared stories or imagery. Keep existing brand names, close soundalikes and near-copy spellings out of the shortlist.
- Say each name in a natural sentence and try spelling it after hearing it once. Prefer compact, natural names. Keep a longer one when its rhythm or image earns its place.
- Rank each name on product fit, recall and ease of spelling, appeal aloud, meaningful association and distinctiveness. Cut generic category descriptions and forced word joins. Treat exact US trademark results as an early screen for matches and consider similarity in sound, appearance and meaning.
- When checking a batch, give each candidate a territory, a familiar anchor in the name, and a reason of up to 16 words connecting the anchor to the product. If a favourite is taken, explore a few close variants and a fresh direction inspired by what the founder liked.

Keep check replies brief and include the results link. Prices, availability, app and trademark results are checked live or from dated shop price lists with sources. Leave out prices and checks absent from the answer. Leave further research for an explicit follow-up. Keep the rough-read caveat and cite what you found. Avoid claims about unmeasured search rankings or competition.

Use `my_domains` for owned domains, expiration and renewal costs. To buy, set `purchase: true` on `check_domains`, then get a live `quote_domain`. Show the domain, term, upfront amount and renewal. Use `buy_domain` with the unexpired quote and approved upfront limit. Show the exact Spaceship confirmation and get approval before accepting it. Stop if the price or outcome changes. After purchase, call `setup_domain` with `verify: true`, with separate approval before applying DNS changes.
