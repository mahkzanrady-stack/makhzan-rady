<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep agent order-status display labels separate from stored order workflow states, because the database tracks more granular operational states.
- Closing unit is the ledger entry (agent_closing_entries UNIQUE ledger_entry_id); agent_closing_items is only a per-(closing, order) summary, so an order may appear in several closings. Why: delivered and returned parts of one order close in separate stages.
- Order settlement: due = open ledger entries exist; held = only pending-receipt returns remain. Why: pending returns must never appear as closable.
- Stock value comes only from the DB view product_stock_value (max(total_qty,0) × current purchase_price, warehouse + custody); pages must not recompute it. Why: one source per financial figure.
- Keep agents and shipping zones in two matching top-level accordions and the operations archive in one, with row-level actions inside; manage shipping rates only from each agent's page. Why: compact navigation without duplicating rate controls.
- Render the Dafter identity through the shared BrandLogo component, using the full logo on public/auth screens and the compact symbol in app chrome. Why: one consistent source for brand placement and sizing.
- Keep the existing Cairo typography and layout; use the balanced Dafter palette (#145DA0, #3B82A0, #21AFA1, #F3F7F8) through semantic tokens. Why: preserve familiarity while reducing glare.
- Serve brand images from public/brand/ (local files), never CDN asset pointers, so the logo works on self-hosted deploys like Vercel. Why: /__l5e/assets-v1/ URLs only resolve on Lovable hosting.
- Show the Add to Home Screen banner across browser pages and hide it only in standalone display mode or after successful installation. Why: installation is a website shortcut, not a native mobile app.
- Public Supabase URL/publishable key live in src/lib/public-config.ts as fallbacks (vite.config for VITE_*, src/server.ts for server env); never put secret keys there. Why: self-hosted deploys (Vercel) must work with zero dashboard setup.
- vite.config sets nitro preset "vercel" only when VERCEL env is present; Lovable builds stay cloudflare-module. Why: one codebase deploys to both hosts.
- Auth gate must never call signOut for a missing session (SIGNED_OUT → router.invalidate → beforeLoad loop froze the page); only for server-rejected 401/403 tokens.

- Define transfer reference note fields centrally with stable persistence keys independent of Arabic labels; this keeps all four fields consistent and preserves saved notes when labels change.

- Modrator inbound orders are authorised by the installation-bound OAuth bearer token (orders:write); the x-modrator-signature HMAC is advisory only. Why: each app stores its own shared secret, and a mismatch must not block authenticated sync.

- Modrator webhook URLs: an explicit vault secret wins, otherwise derive from MODRATOR_APP_ORIGIN + fixed Modrator route paths. Why: no manual URL setup.
- Inbound Modrator orders: missing cost_price defaults to 0 and unknown modrator_variant_id auto-creates a variant. Why: never drop an order for missing mapping.
- The Modrator outbox claim RPC must return aggregate_id and aggregate_type; order dispatch looks up the Dafter order by aggregate_id, with payload.modrator_order_id as fallback. Why: dropping the local order reference blocks every status update before delivery.
