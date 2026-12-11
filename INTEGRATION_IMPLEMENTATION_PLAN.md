# Dafter ↔ Modrator Integration Implementation Plan

Living document. Any agent resuming work: read fully, re-verify code/DB, then continue from the first task not "مكتملة".
Last update: 2026-12-11.

## 1. Our app (Dafter) — verified state
| Area | Evidence | Status |
|---|---|---|
| OAuth server (authorize/token/userinfo/revoke/metadata, PKCE S256, hashed codes/tokens, refresh rotation) | src/routes/api/public/oauth/*, src/lib/oauth/provider.server.ts; oauth.test.ts 11/11 pass | موجود ويعمل (unit) |
| OAuth client to Modrator (encrypted tokens AES-256-GCM) | src/lib/oauth/modrator-client.server.ts, settings/integrations.tsx | موجود؛ لم يُختبر حياً |
| Installation binding per Modrator workspace | table dafter_modrator_installations | موجود |
| Delivery catalog pull API (Dafter = source of truth, one-way) | api/public/integrations/modrator/delivery-catalog.ts | موجود ويعمل (contract tests 5/5) |
| Catalog webhook events governorate.upsert / delivery_zone.upsert | modrator-delivery-contract.ts, outbox | موجود؛ لم يُرسل حياً |
| Unlinked delivery zones (was 12) | migration 20261211162702 auto-links by exact normalized name | تحتاج إعادة تحقق (count remaining) |
| Inbound orders + customers from Modrator | modrator-orders.server.ts (HMAC + Bearer, idempotent by modrator_order_id, customer upsert by phone into beneficiaries) | موجود؛ unit 2/2 |
| Outbound order status (outbox + pg_net immediate dispatch) | integration_outbox_events, migration 20261211162948, dispatch route | موجود؛ يحتاج DAFTER_APP_URL في Vault |
| Monitoring UI (sync status, failures, pending) | settings/integrations.tsx shows connection only | ناقص |

## 2. Other app (Modrator) — read-only verification (commit ce95e16c)
- Receives: /api/public/integrations/dafter/webhook (order status, RPC apply_dafter_order_status_update_v2, loop prevention), /dafter/delivery-catalog-webhook (needs env DAFTER_DELIVERY_CATALOG_WEBHOOK_ENABLED=true, scope delivery_catalog:read).
- Sends: postSignedDafterOrder → Dafter /api/public/integrations/modrator/orders with x-modrator-signature, Idempotency-Key, x-dafter-installation-id; outbox dafter_outbox_events, max 8 attempts.
- Tables: dafter_governorates, dafter_delivery_zones, dafter_workspace_installations, dafter_inbound_events, dafter_outbox_events, dafter_item_mappings.
- Its audit report notes oauth_partner_providers migration possibly unapplied in production; inbound button disabled.

## 3. Entity matrix
| Entity | Direction | Source of truth | Status |
|---|---|---|---|
| Governorates, delivery zones | Dafter → Modrator | Dafter (fixed decision) | implemented |
| Orders (create/update/cancel) | Modrator → Dafter | Modrator until order leaves "new/postponed" | implemented |
| Order statuses after dispatch | Dafter → Modrator | Dafter | implemented |
| Customers | Modrator → Dafter (embedded in order) | Modrator for contact fields | implemented |
| Products, shipping rates, agents, finance, ad cost, expenses | — | undecided | خارج النطاق حالياً — تحتاج قرار |

## 4. Gaps
1. Modrator sends `Idempotency-Key`/`x-dafter-installation-id` headers; Dafter orders endpoint does not validate installation binding against the token user.
2. Customer governorate stored in beneficiaries.notes (no dedicated field) — semantic loss.
3. No inbound-event log table on Dafter side for orders (idempotency only via modrator_order_id; updates can replay out of order — no occurred_at comparison).
4. No monitoring panel.
5. No live end-to-end test between both deployments.

## 5. Tasks
| # | Task | Status |
|---|---|---|
| T1 | Write this plan | مكتملة |
| T2 | Re-verify remaining unlinked delivery zones count in DB | مكتملة — unlinked zones = 0 (12 zones ↔ 27 governorates) |
| T3 | Reject stale order updates (compare occurred_at with metadata.occurred_at) + test | مكتملة — stale_version rejection in apply_modrator_order_event |
| T4 | Validate x-dafter-installation-id belongs to token user/client | مكتملة — installation ownership + OAuth client check |
| T5 | Inbound event log (event id, hash, result) for orders | مكتملة — integration_inbox_events |
| T6 | Monitoring panel in settings/integrations (outbox counts, last errors) | مكتملة — <IntegrationSync /> in settings/integrations |
| T7 | Live E2E test with two non-production accounts | متوقفة بسبب عائق خارجي (needs both deployments configured) |

## 6. Required in Modrator (not executed here)
- Apply oauth_partner_providers migration in its production DB; enable DAFTER_DELIVERY_CATALOG_WEBHOOK_ENABLED.
- Always send `occurred_at` monotonic per order and `installation_id` in body.
- Confirm stable `sub` from Dafter userinfo.

## 7. Open decisions (user)
- Direction/source of truth for products, shipping rates, agents, finance, ads, expenses.
- Whether a dedicated customer governorate field should be added in Dafter.

## 8. Contract document
- `docs/integration-contract.md` (v1.0, 2026-12-11): binding API & Webhook specification for Modrator — ownership matrix, OAuth/installation binding, inbound order contract with validation order and response codes, catalog pull API, outbound webhook envelopes with acknowledgement semantics and retry policy, required server secrets, and the live-test checklist. Copy shared with the partner: `Dafter-Modrator-Integration-Contract.md`.

## 8. Completion criteria
Integration is complete only after T7 passes live; until then Dafter-side code is ready but full integration depends on Modrator items in §6.
