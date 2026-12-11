# Roadmap
- [ ] Batch 1 (items 1–5): use event-triggered dispatch instead of Vercel Cron/CRON_SECRET, retain safe key rotation, add installation headers and unambiguous inbound handling, then update the reference with evidence.
  - [x] Map existing delivery zones to uniquely matching governorates.
  - [ ] Dispatch each newly inserted outbox event automatically, including events caused by inbound updates, with atomic claiming against duplicate delivery.
  - [ ] Implement and test key rotation, installation headers, catalog fallback, and duplicate-order protection.
  - [ ] Update reference items 1–5 with verified results and remaining live-staging checks.
- [x] Partial returns + staged closing (per final spec): DB, return dialog, mark received, staged closing, agent page, stats/reports
- [x] UI reorganization: stock breakdown, remove agents money section, per-agent current status, accordions (operations/orders/receipts/returns/agents), search+filter, product cards, light-blue header/sidebar
- [x] Simplify agents into two accordions, operations into one accordion, ease agent navigation, and recolor header/sidebar
- [x] Match operations and shipping-zone accordions to the agents list, and remove rate management from the agents overview
- [x] Add the Dafter logo across public/auth/app surfaces and match header/sidebar colors to its blue and turquoise palette
- [x] Soften the Dafter palette after confirming the preferred color, typography, and layout direction
- [x] Add a persistent Add to Home Screen banner with the Dafter icon, hidden only in the installed shortcut

- [x] Update transfer-reference items to four saved note fields and five readiness states; migrate existing states and pass focused tests.
- [ ] Verify transfer-reference saving through the signed-in UI: blocked because this user-managed Supabase backend cannot mint a preview session.
- [ ] Current request: atomic stale-event rejection, installation isolation, dedicated governorate/region fields, sync/error screen, and source-of-truth decisions.
- [ ] Shipping clarification: do not send shipping before Dafter defines it; ignore incoming shipping prices and provide a Dafter confirmation action.
- [ ] Prepare our side so linking works the moment Modrator enables receiving (user choice 2026-12-11): verify every outbound path, secret, and acknowledgement rule end to end, and record what is still blocked on the other team.
