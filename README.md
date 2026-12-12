# Domain Hound: Ask Claude or ChatGPT for a name or domain. Get one you can buy.

It checks the domain, the cheapest shop including renewal, the app stores and US trademarks, in one answer. Free.

Install the package to use Domain Hound locally in Claude Code or Codex. Never buys without you. With your Spaceship key and your yes, your agent can buy it and set up DNS.

App checks cover the App Store and Google Play. Exact US trademark matches only. Similar names aren't checked. Dated list prices, source shown. Trademark results are a search aid, not legal advice.

- **Find and check:** `naming_brief`, `check_batch`, `check_domains`, `triage_names`, `domainhound_generate_names`
- **Buy and set up:** `quote_domain`, `buy_domain`, `setup_domain`
- **Watch taken domains:** `taken_domain_dossier`, `watch_domain`
- **Plan a move:** `move_domain`
- **Track domains and renewals:** `my_domains`

![Live Domain Hound results with completed app checks and dated upfront and renewal prices](assets/readme-search.png)

## Install

Requires Node.js 20 or later.

**Claude Code**

```sh
claude mcp add domain-hound -- npx -y domain-hound
```

If the first launch times out while npm downloads the package, start Claude Code with `MCP_TIMEOUT=30000 claude`. [Claude Code MCP settings](https://code.claude.com/docs/en/mcp)

**Codex**

```sh
codex mcp add domain-hound -- npx -y domain-hound
```

For a fresh npm cache, set `startup_timeout_sec = 30` in the Domain Hound entry in `~/.codex/config.toml`:

```toml
[mcp_servers.domain-hound]
command = "npx"
args = ["-y", "domain-hound"]
startup_timeout_sec = 30
```

[Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

**Other MCP clients**

Add this to the client’s MCP configuration for a local stdio server.

```json
{
  "mcpServers": {
    "domain-hound": {
      "command": "npx",
      "args": ["-y", "domain-hound"]
    }
  }
}
```

Try “Is lanternbay.com available?” or “Find a name for my meeting-room booking app”. Ask “Is the app name Quiet Otter taken?” or “Buy lanternbay.com and point it at my Vercel site”. You can also ask “Which of my domains expire soon?”

## Find and check

The Claude Code and Codex plugins include one `domain-hound` skill for domain searches, price comparisons, naming, purchases and release watches.

The package uses the same hosted search as [domainhound.dev](https://domainhound.dev). `check_domains` compares ten
endings by default: .com, .ai, .io, .dev, .app, .co, .so, .sh, .tech and .inc. A typed domain checks that exact ending.
An affordable .inc result appears in a bare-name search only after the registry confirms availability.

Each available domain shows the listed shops, first-year price, renewal and three-year cost, plus the cheapest shop
over three years. The Hound picks the highest-ranked available ending within $60 over three years when one qualifies.
The hosted first answer leads with the domain status or the Hound’s pick and price. The App Store and Google Play
findings come next, followed by an exact US trademark finding. Public profiles appear in the saved results page. The package retries unknown public profile and Google Play results from your device. LinkedIn and
Reddit use the Wayback Machine CDX index. When Wayback cannot answer, they use the latest Common Crawl index.
A capture includes its year. A successful empty archive search returns `not-seen`. Google Play ignores case. It matches the full title or the name at the start
of a title when a non-letter follows it. Set `DOMAIN_HOUND_EMBED_CHECKS=off` for search or profile links only.
This covers TikTok, Instagram, X, Threads, Facebook, LinkedIn, Reddit, Twitch and Google Play.
If `check_domains` says a check is pending, repeat the call. The saved results page updates at the same link.

If the hosted lookup cannot check .dev or .app, the package can ask Google Registry from your device. The hosted service uses that result to calculate its pick. The package also asks Apple from your device when the hosted App Store lookup is rate-limited.

Pass `idea` to `triage_names` to find checked names. The results page updates as checks finish.

Start a new round with `naming_brief`. Write 12 to 18 names in your agent and send them to `check_batch` once. Include the business description, markets, three-year USD cap, owned domains and preferences when known. One call takes up to 60 names. The package checks .com for every name and .app and .ai for the first ones. It then checks the App Store, Google Play and exact US trademarks. It returns up to five picks, with clean names first and then near misses with their one issue. It needs no hosted naming service.
Pass `names` to check existing names. For another naming round, send the same `idea`, the previous `shown` names,
your updated `taste` and the latest `feedback`. Add `proposals` with up to 20 host-written candidates per call
to use the same checks on your own ideas. Use `pick` with a previously shown name to recheck one winner.

Set `DOMAIN_HOUND_API_URL` to use a different HTTPS API origin or a loopback HTTP origin for development. The package
retries a transient check failure once. If the hosted check is still running when the tool returns, repeat the same call
to collect it. The answer starts with a notice when it uses local checks. Set `DOMAIN_HOUND_LOCAL=1` to choose local
checks or `DOMAIN_HOUND_DEBUG=1` to log hosted failures to stderr.
Set `DOMAIN_HOUND_INTERNAL=1` in the MCP server's environment to label its hosted traffic as internal in the usage dashboard.
For automation that calls the hosted API, set `DOMAIN_HOUND_TEST=1` to label those requests as tests.
Local naming uses the naming method to come up with candidates, then checks the supplied names. Local checks refresh the
shared price cache in the background. The first lookup can use the bundled prices while that cache fills. Both sources
keep each offer’s original date. The local name check
can also use EUIPO and Patentstyret credentials and check rival websites.

For a live price quote, use `quote_domain` or explicitly request a shop check. Set `DOMAIN_HOUND_SPACESHIP_KEY` and `DOMAIN_HOUND_SPACESHIP_SECRET` (Spaceship permission `domains:read`), or `DOMAIN_HOUND_DYNADOT_KEY` (a production API key). Dynadot gives its production key account-wide access. Domain Hound only uses it to search. It shows the premium price when quoted. If it finds a premium domain without a price, it points you to the shop.

GitHub allows 60 anonymous API requests an hour. To check GitHub handles more often, set `DOMAIN_HOUND_GITHUB_TOKEN` to a token with no scopes. Domain Hound sends it only to `api.github.com`.

The npm package links directly to the registrar or marketplace.

For the optional browser fallback, run `npm install domain-hound playwright && npx playwright install chromium` in a project directory. Start your MCP client there. Ask for a live shop check to set the `confirm` tool flag, or use `--confirm` with the CLI.

### Guides

- [Check domain availability](https://domainhound.dev/guides/how-to-check-domain-availability/)
- [Find an available startup name](https://domainhound.dev/guides/find-an-available-startup-name/)
- [Check whether an app name is taken](https://domainhound.dev/guides/is-my-app-name-available/)

Use `check_domains` for one exact domain or up to 20 names or domains. Use `triage_names` to check names you already have. Use `domainhound_generate_names` when your agent cannot write its own names or wants extra inspiration.

### Naming skill and Name score

The Claude Code plugin ships one skill at `skills/domain-hound/SKILL.md`. It walks through the best domain
and price, then the best alternative if it is taken. It covers a possible rebrand and how to pick a name that can grow with the business.
Your agent can get the method from `naming_brief`. Generated names include a short reason linking a familiar
word or image to the business. New ideas are shown after the domain, app stores and exact US trademark checks finish.

`triage_names` gives the first five names a **Name score** from 0 to 100. It shows how clear the road is. It is not a probability. Domain points come from the best available ending (22) and its 3-year price (3). The other points are trademarks (25), rivals (20), apps (8), handles (7) and name quality (15). The code checks bans and hard filters first. Bans cover digits, hyphens, -ly, -ify, -io, AI, GPT, bot and smart. They also cover generic words like hub or labs and names over 12 letters. A name needs an available ending within $60 over 3 years. A live identical trademark in your classes rules it out. So does a strong same-name rival in your field or a severe bad meaning. Filtered names get no score and never become picks. A failed check counts 40% of its points and says "Not checked". Trademarks stay at 20 of 25 until the EU office answers. A failed US trademark or rival check caps the score at 79. The same cap applies if `candidates` lacks evidence for bans the code cannot judge on its own. Bands are 80+ Strong, 60 to 79 Workable, 40 to 59 Risky and under 40 Advise against. Picks rank by score. Each scored name shows up to three reasons. The hosted generator includes its own Name score in each suggestion. A local bare-name lookup can also provide a preliminary score.

Set `DOMAIN_HOUND_SCORE_LOG=1` to keep a local calibration log in `~/.domain-hound/score-log.jsonl`. It records component points, the weights version, rank and whether the person explicitly picked a shown name. Once they choose, the agent can record it with `check_domains`, using the exact domain and `picked: true`. The log starts off and stays on your device. It holds names only if you also set `DOMAIN_HOUND_SCORE_LOG_NAMES=1`.

Completed lookups save an HTML page and a Markdown copy in `~/.domain-hound/results/`. The page lists prices, availability and sources for each ending checked. Choose **Open results** in the tool response to open the page. The package saves these files without opening a browser.

### Share

Use **Share** on the results page to send up to five names. After the `#`, the link carries names, checked endings, verdicts and prices. It also carries the Name score, the number of checks left undone and the check time. Score reasons and evidence stay local. The browser reads that part locally. Your brief and notes stay out of the link. Anyone with the full link can read the shortlist.

## Buy and set up

Get a Spaceship price, buy within your limits, and set up DNS in your own account.

Create a key in Spaceship's API Manager. Use `domains:read` for quotes. Add `dnsrecords:read` and `dnsrecords:write` for DNS. Store the key and secret in the macOS Keychain. Each command prompts for a value.

```sh
security add-generic-password -U -s domain-hound -a spaceship-key -w
security add-generic-password -U -s domain-hound -a spaceship-secret -w
```

Or set `DOMAIN_HOUND_SPACESHIP_KEY` and `DOMAIN_HOUND_SPACESHIP_SECRET` for the MCP server. Never paste the secret into chat.

- `quote_domain` shows the exact upfront payment for the shortest term, two years for .ai. It also shows the exact renewal, premium status and a fresh registry check. The quote expires in 10 minutes.
- `buy_domain` needs that quote and a max you agreed to. It checks the price again and stops on any change. It stops when the quote is above your max or above `DOMAIN_HOUND_MAX_USD` (default $30). Only you can raise that cap, in the server settings. The limits apply to the quote. Spaceship sets the actual charge and does not guarantee the quoted price.
- `setup_domain` with `verify: true` writes nothing. It counts a purchase once the registry lists the domain and your Spaceship account holds it.
- `setup_domain` points the domain at your site and mail. Website: GitHub Pages, Vercel, Netlify, Cloudflare Pages (www only), a plain IP or a CNAME. Mail: Google Workspace, Microsoft 365, Fastmail, Proton, iCloud, or forwarding only. It lists each record it will add or remove before making changes. Removal needs `replace: true`. It keeps one SPF and one DMARC record. Where DNS allows both at once, it adds new records before removing the old ones. It reads back the result, including partial changes. Account-specific values, like a Vercel IP or a DKIM record, come from your provider, never from a guess. It needs Spaceship's own nameservers and never changes them.

**Default: Spaceship's own MCP.** `buy_domain` orders nothing itself. Your agent previews the order with Spaceship's `domain_register`, with WHOIS privacy and auto-renew on. It stops above the quote, your max or the cap. It shows you Spaceship's full confirmation with the price and payment method. Your agent accepts only the preview you approved. A new preview needs a new yes. If the outcome is unclear, it stops and sends you to your Spaceship account. Once Domain Hound verifies the purchase, the agent offers DNS setup. Connect Spaceship's MCP once and sign in when asked ([Spaceship's guide](https://www.spaceship.com/knowledgebase/ai-apps-supported-by-spaceship-and-spacemail-mcp/)):

```sh
claude mcp add --transport http spaceship https://mcp.spaceship.com/mcp
codex mcp add spaceship --url https://mcp.spaceship.com/mcp
```

**Opt-in: direct purchase.** Set `DOMAIN_HOUND_DIRECT_PURCHASE=1` and `DOMAIN_HOUND_SPACESHIP_CONTACT_ID` in the MCP server settings. Use your Spaceship owner contact ID, 27 to 32 letters and digits. No tool can set either. The key also needs `domains:billing` and `asyncoperations:read`. Direct mode buys only standard-price domains for the registry minimum term. That is one year, or two for .ai. It buys only after your yes (`confirm: true`). Without that flag you get a dry run. Each domain gets one order at most. If the result is unclear, Domain Hound never retries and sends you to your Spaceship account. It checks the price seconds before ordering. Spaceship does not guarantee it. The answer and local receipt show quoted estimates. Your Spaceship account shows the actual charge.

A documented refusal from Spaceship means no order exists. Examples include insufficient funds or an invalid contact. Domain Hound says why and lets you get a fresh quote. A timeout, a server error or an answer it cannot read counts as unclear.

Each direct order keeps a claim file in `claims/` in the purchase folder. The state starts at `"checking"` for the last price check. Nothing has been sent yet. It changes to `"sending"` just before the order and `"sent"` once Spaceship accepts it. An unknown outcome leaves it `"uncertain"`. Any claim blocks another order. In `"checking"`, other calls say another purchase of this domain is in progress. They name the file. If Domain Hound stopped mid-check, first make sure no purchase is running. Stop every Domain Hound instance that uses that purchase folder. Check that the state is exactly `"checking"`. Move the file out of the folder and get a fresh quote. Any other state means an order may exist. Leave the file and check your Spaceship account.

To find the contact ID, use Spaceship's `contacts_list` or read `contacts.registrant` for a domain that already uses your owner contact. [MCP tools](https://www.spaceship.com/knowledgebase/spaceship-mcp/) · [Domain info API](https://docs.spaceship.dev/#tag/Domain-Management/operation/getDomainInfo)

**Last resort: checkout.** If your agent cannot use Spaceship's tools and sent nothing, a valid quote ends with a checkout link at Spaceship. Check the same term, price limits, privacy and auto-renew. You buy at the shop. Then ask Domain Hound to verify and set up the domain. After an unclear order, check your Spaceship account first. There is no checkout link.

## Watch taken domains

- `taken_domain_dossier` checks the registry record, website and public Atom listings. It shows sources and up to three priced alternatives with a quick name check. It includes an inquiry draft when useful. Other marketplaces have manual links. The draft stays in the result.
- `watch_domain` checks the registry, expiry and website. To start a free watch, give your agent the email to use. Confirm the watch in your inbox. Up to three emails per domain. One to confirm, one about 5 days before it frees up, and one the day it's available. Optional news requires a separate choice in that confirmation.

## Move a domain to a cheaper shop

`move_domain` plans a transfer for any exact domain you own. It reads the same public registry facts and dated list prices as `my_domains` and saves nothing to your list. The plan shows:

- the current registrar and its renewal price (a price is "unavailable" when no list price can be trusted)
- the transfer price at each shop and the total for 3 years. The price covers one year for most endings and two for .ai. The total adds yearly renewals for the remaining years
- the cheapest shop. Spaceship is the pick when it is cheapest or within $2 a year of the cheapest
- what blocks a move now. For generic endings and .io, a registration or registry transfer less than 60 days ago blocks it. So does a registry lock, a pending status, expiry in under 15 days or an expired domain
- the rules for the ending, including ICANN's Transfer Policy and the .ai and .io terms. The plan shows how to unlock the domain and get the auth code at the current registrar. Steps link to official guides for GoDaddy, Namecheap, Squarespace, Cloudflare, Porkbun, Dynadot, Hover, Gandi and IONOS

The plan reads a transfer date only from the registry's own `transfer` event, never from the last-changed date.

With a Spaceship key (`domains:read`), the plan adds a live transfer quote from Spaceship's pricing API. The quote binds your account, domain, current registrar and expiry. It also binds the added term, payment amount, renewal and currency. It includes the regular price when a promotion applies. The quote expires in 10 minutes. `move_domain` with `quote_id` and `max_usd` checks those details again. It also checks transfer blockers, `max_usd` and `DOMAIN_HOUND_MAX_USD`. It stops on any change.

**Default: Spaceship's transfer checkout.** Spaceship offers your agent no tool for transfers into Spaceship ([tool reference](https://www.spaceship.com/knowledgebase/spaceship-mcp/)). `domain_register` only registers new names. The answer links to Spaceship's transfer page with the limits to check. Enter the auth code there. It stays out of the chat. Your agent can use a future Spaceship transfer tool if it previews the transfer and requires confirmation. The same limits apply.

**Opt-in: direct transfer.** This uses the same `DOMAIN_HOUND_DIRECT_PURCHASE=1` and `DOMAIN_HOUND_SPACESHIP_CONTACT_ID` as direct purchase. The key also needs `domains:billing`, `domains:transfer` and `asyncoperations:read`. Preview with a dry run. After your approval, `confirm: true` with the auth code from your private tool input sends one request. It enables high privacy and auto-renew and uses your owner contact for each role. Direct execution requires a standard price, a verified transfer term, an unlocked domain and no pending transfer. Both the promotional and regular upfront prices must fit both limits. Spaceship has no API field for a hard charge limit and sets the final charge. Domain Hound uses the code for the request and omits it from output and local state. A documented refusal releases the local claim. An unclear result keeps the claim and blocks a repeat. `move_domain` with `status: true` follows the transfer without a code.

Quotes, transfer quotes, DNS plans, order and transfer claims and receipts stay in `~/.domain-hound/purchases/`. `DOMAIN_HOUND_PURCHASE_DIR` moves them; a relative path is resolved once, when the server starts.

## Keep track of your domains

`my_domains` lists every domain you own, wherever you bought it. The most urgent domains come first. See the registrar, expiry, days left and registry status. It also shows DNS host, website, certificate and email setup (MX, SPF, DMARC). See the renewal price and any 3-year savings from moving.

- Name the domains you own to check and save them. Your local list holds up to 100 domains. Ask again without naming any to recheck the saved list, or ask to remove some.
- Ask it to find your domains. It checks a fixed set of public project files. Examples include `CNAME`, `package.json`, `vercel.json`, `netlify.toml`, Wrangler config and the README. With a Spaceship key (`domains:read`), it lists domains in your Spaceship account too. It never opens `.env` or other secret files. Nothing is saved until you confirm which domains are yours.
- It flags expiry within 30 days, registry and service issues, and potential transfer savings. Renew at your registrar, or use `move_domain` to see how much registration time a transfer adds. The portfolio can also suggest an expiry watch by email.

`my_domains` buys, transfers and sends nothing, and stores nothing remotely. Its checks use public registry records, DNS, your sites over HTTPS and HTTP, and dated list prices. The list stays on this computer in `~/.domain-hound/portfolio.json` (`DOMAIN_HOUND_PORTFOLIO_FILE` moves it). The results page is rewritten on each check as `portfolio.html` and `portfolio.md` in the results folder.

## Privacy and lookup hosts

Hosted checks send the name or domain to Domain Hound. A hosted naming round sends its brief, proposals and conversation notes to
Domain Hound and Cloudflare Workers AI. Set `DOMAIN_HOUND_LOCAL=1` for local lookups. Local lookups share candidates
with public evidence sources. The shared price refresh reads the public dated price feed without sending a name or search term. Clicking a results link sends the name in that link.

| Host or service | What the lookup sends |
| --- | --- |
| `domainhound-mcp.domainhound.workers.dev` | The name or domain, or the idea and steering words for generation. Shop credentials and approval tokens stay on your device during hosted checks. |
| `data.iana.org`; `whois.iana.org` | RDAP routing table request with no name; WHOIS referral request with only the ending. |
| The DNS resolvers configured on your device, authoritative DNS servers, and the registry’s RDAP or WHOIS host. RDAP routes come from IANA or use `rdap.registry.co`, `rdap.identitydigital.services`, `rdap.norid.no` and `rdap.nic.so`. WHOIS for .ai, .io and .me goes to `whois.nic.ai`, `whois.nic.io` and `whois.nic.me`. | Candidate or rival domain. A DNS routing query can contain just an ending or a nameserver hostname. Registry referrals and redirects can select another registry host. |
| Candidate website and public hosts it redirects to | The domain in a homepage request; an onward request can include a URL provided by that website. |
| `tmsearch.uspto.gov` | Candidate name, spelling variants and relevant trademark class numbers. |
| `api.euipo.europa.eu` and `euipo.europa.eu` (sandbox: `api-sandbox.euipo.europa.eu` and `auth-sandbox.euipo.europa.eu`) | With EUIPO credentials, the token host gets the client ID and secret. The search host gets the client ID, access token and candidate spellings. |
| `api.patentstyret.no` | With a subscription key, the Norwegian office gets the key and candidate spellings. |
| `mcp.atom.com` | The taken domain for an exact listing lookup. The buyer's ceiling stays local. |
| `itunes.apple.com` | Candidate name for US App Store search. |
| `www.tiktok.com`, `graph.facebook.com`, `publish.twitter.com` / `publish.x.com`, `www.threads.net` / `www.threads.com`, `www.youtube.com`, `www.twitch.tv` | The candidate's handle. |
| `web.archive.org`, `index.commoncrawl.org` | Candidate LinkedIn company or Reddit profile URL for the public archive search. |
| `play.google.com` | Candidate name for Google Play app search. |
| `www.googleapis.com` | The candidate's YouTube handle and optional local `YOUTUBE_API_KEY` when the key is configured. |
| `www.wikidata.org`, `www.google.com`, `trends.google.com`, `data.brreg.no` | Candidate name; Wikidata also gets entity or class IDs for matches. |
| `api.github.com`, `registry.npmjs.org`, `public.api.bsky.app` | Candidate name or handle, handle variants and public controls. With a GitHub token configured, it goes only to GitHub. |
| `www.sec.gov`, `tranco-list.eu` | Public company and site lists with no candidate name. |
| `index.commoncrawl.org` | Rival domain for a count of pages indexed by Common Crawl. The index list request has no name. |
| `api.porkbun.com`, `www.dynadot.com`, `www.gandi.net` | Public price catalogs, sometimes filtered by ending. The standalone exact-price CLI may also ask `data.norges-bank.no` for USD/NOK with no name. |
| `spaceship.dev`, `api.dynadot.com`; `api.porkbun.com` for the standalone exact-price CLI | With configured credentials, the selected domain and the relevant shop credentials. Spaceship also gets quote and purchase details. For a direct order it gets the owner contact ID. For approved setup it gets DNS records. For an approved direct transfer it gets the auth code and owner contact ID. Portfolio discovery uses the Spaceship domain list endpoint. |
| `mcp.spaceship.com` | When your agent uses Spaceship's tools, it sends the domain and registration options to Spaceship. |
| `www.spaceship.com`, `www.namecheap.com`, `www.dynadot.com`, `www.cloudflare.com` | Optional live browser check sends only the selected domain. Storefront pages can load supporting assets. A manual Spaceship price refresh opens its public catalog without a candidate name. |
| `api.search.brave.com` or `google.serper.dev` | Candidate search when you configure a search provider. |

Results and caches are local. The share viewer receives its shortlist from the URL fragment in the browser. The site receives the page request without that fragment.

Submitting a watch sends the domain, supplied email, optional name and news choice to `domainhound-alerts.domainhound.workers.dev`. An agent’s yes highlights the news choice. The confirmation click records whether you want it. Result pages omit your supplied email and name.

## Optional EU and Norwegian trademark keys

- **EUIPO.** Create an EUIPO account, register an app and subscribe to Trademark Search. Production access requires approval. Set `DOMAIN_HOUND_EUIPO_CLIENT_ID` and `DOMAIN_HOUND_EUIPO_CLIENT_SECRET` for the local CLI or MCP server. Set `DOMAIN_HOUND_EUIPO_SANDBOX=1` to use sandbox data. [EUIPO setup](https://dev.euipo.europa.eu/getting-started)
- **Patentstyret.** Create a developer account and subscribe to the open data product with the MCP endpoint. Set `DOMAIN_HOUND_PATENTSTYRET_KEY` for the local CLI or MCP server. [Patentstyret setup](https://developer.patentstyret.no/docs-get-access)

Without keys, or when an office returns an incomplete answer, the results page links to the office's manual search. WIPO is always a manual link.

## Daily checks

Run `node scripts/canary.mjs` to check live registries, the Spotify name check, and the public Dynadot and Porkbun price lists. It prints JSON with the status of each source and exits with a failure when a required check breaks. The GitHub Actions workflow is scheduled for 06:17 UTC and opens or updates an issue for each failing source.

## Releases

`.github/workflows/publish.yml` publishes a matching `v*` version tag to npm with Trusted Publishing and provenance. It polls `npm view domain-hound@<version>` with a fresh npm cache each time. The version must appear three times in a row within 15 minutes. Then it uses `npx -y domain-hound@<version>` for a `tools/list` smoke test. It retries with a fresh cache for up to 10 minutes while npx reports ETARGET or E404. npx can see older package metadata than `npm view`. It publishes `server.json` to the MCP Registry after that test passes. The registry step needs the repository secret `MCP_REGISTRY_PRIVATE_KEY`, a hex Ed25519 private key. Its public key is served at `https://domainhound.dev/.well-known/mcp-registry-auth`. Without the secret, the run ends with a notice and no further changes. Do not open the plain tarball URL before the smoke test passes. The CDN caches a 404. After the first manual publish, open the package settings on npm. Add GitHub Actions as a trusted publisher. Use owner `lars-hv`, repository `domain-hound`, workflow `publish.yml`, and allow `npm publish`. Use the workflow for the next unpublished version. [npm Trusted Publishing setup](https://docs.npmjs.com/trusted-publishers/)

To refresh the bundled list prices before a release, run `npm run snapshot-prices`. It reads the registrar price lists once per shop. For lists with multiple pages it leaves at least eight seconds between requests. It reports request counts and keeps the previous rows and dates when a shop fails or returns an incomplete list. Porkbun is read from its official public pricing API with one POST. Add `-- --shop porkbun` (repeatable or comma-separated) to refresh only the named shops and keep every other dated list.

Run `npm run build-mcpb` on a build machine with Node.js, npm, and `zip`. It writes a standalone bundle to `dist/domain-hound-<version>.mcpb` and prints its SHA-256 for the MCPB entry in `server.json`.

Website: [domainhound.dev](https://domainhound.dev) · [Privacy](https://domainhound.dev/privacy/)

[MIT license](LICENSE)
