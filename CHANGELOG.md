# Changelog

## 0.1.27 - 2026-12-12

- Copy: Domain Hound voice pass. Domains are Available or Taken, never free. One referral line and one buying line everywhere (Never buys without you). Watch emails: up to three per domain.

## 0.1.26

- Recommend only prices observed in the last three days when any shop has one; older offers stay listed with their dates.

## 0.1.25

- Refresh the local price cache from the hosted Domain Hound and keep each shop’s observation date, including when offline.
- Honor naming preferences in candidate checks and rank role names first when requested.
- Retain the offers behind full price comparisons and reuse the base name’s answered trademarks for variants.
- Show direct registrar and sale links on shop and domain names. Rank resale venues by confirmed terms and price.
- Record the December 6 Spaceship .dev checkout at $8.48 for the first year and $12.62 to renew.

## 0.1.24

- Refresh the bundled registrar prices and retain the original dates for shops that could not be refreshed.
- Read Porkbun list prices from its official pricing API with one POST, and let the price refresh target single shops.
- Show each offer’s own price date. Compare upfront payments only for offers with a checkout link and no renewal jump.
- Mark name generation as state-changing because it starts a hosted job.

## 0.1.23

- Use the shared Domain Hound service for Google Play checks and update the naming skill and local naming method.
