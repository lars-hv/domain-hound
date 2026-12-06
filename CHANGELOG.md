# Changelog

## 0.1.24

- Refresh the bundled registrar prices and retain the original dates for shops that could not be refreshed.
- Read Porkbun list prices from its official pricing API with one POST, and let the price refresh target single shops.
- Show each offer’s own price date. Compare upfront payments only for offers with a checkout link and no renewal jump.
- Mark name generation as state-changing because it starts a hosted job.

## 0.1.23

- Use the shared Domain Hound service for Google Play checks and update the naming skill and local naming method.
