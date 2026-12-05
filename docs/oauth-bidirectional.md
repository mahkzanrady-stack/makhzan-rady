# Dafter ↔ Modrator OAuth

The implementation supports Dafter in both roles: OAuth authorization server for registered Modrator clients, and OAuth client when a Dafter user links a Modrator account. The provider flow is Authorization Code + mandatory PKCE S256, exact registered HTTPS redirect URIs, one-use hashed authorization codes, SHA-256 token hashes, atomic refresh-token rotation, and family revocation on refresh-token replay. Modrator-issued tokens are encrypted with AES-256-GCM before storage; keys stay in server environment secrets.

## Required server configuration

Set these in the server/runtime secret manager, never in Vite client variables or committed `.env` files:

- `DAFTER_APP_URL`: the preferred exact origin of the deployed Dafter site, without a path. If unset, issuer discovery uses `VERCEL_PROJECT_PRODUCTION_URL`, then `VERCEL_URL`, then the HTTPS origin of the incoming request (HTTP is allowed only for loopback development). Forwarded-host headers are not read directly. The Modrator callback uses the same resolved origin when a connection starts and completes; an explicitly configured `DAFTER_MODRATOR_REDIRECT_URI` must match it.
- `DAFTER_MODRATOR_REDIRECT_URI`: the exact Dafter callback URL registered with Modrator, normally `<DAFTER_APP_URL>/oauth/callback`. If omitted in development, the app uses the configured local port (or Vite's default `5173`) and `localhost`.
- `MODRATOR_APP_ORIGIN`: Modrator HTTPS origin (defaults to `https://modrator.vercel.app`).
- `MODRATOR_AUTHORIZE_URL`, `MODRATOR_TOKEN_URL`, `MODRATOR_USERINFO_URL`, `MODRATOR_REVOKE_URL`: exact endpoint URLs confirmed by Modrator. Each must use the configured Modrator origin. These are intentionally explicit because the endpoint contract/path was not provided.
- `MODRATOR_CLIENT_ID` and `MODRATOR_CLIENT_SECRET`: credentials issued by Modrator to Dafter. The secret must be stored server-side only.
- `MODRATOR_DAFTER_REDIRECT_URI`: exact callback URI inside Modrator, registered as a Dafter OAuth client. It must use HTTPS and the configured Modrator origin. A Dafter admin provisions the client from **Settings → Linked apps**; the generated secret is shown once and is stored in Dafter only as a SHA-256 hash.
- `OAUTH_ENCRYPTION_KEY_V1`: 32 cryptographically random bytes encoded as 64 hex characters. For the first version, `OAUTH_ENCRYPTION_KEY` is accepted as a compatibility alias.
- `OAUTH_ENCRYPTION_KEY_VERSION`: active key version (defaults to `1`). When rotating, provision `OAUTH_ENCRYPTION_KEY_V2` first, set the active version to `2`, then run the admin rotation action. Keep old key versions available until every row has been re-encrypted and verified.

The application also requires the existing server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Do not expose the service-role key to the browser.

## Provisioning / go-live checklist

1. Confirm the Dafter production origin and register its callback at Modrator. Confirm Modrator's exact authorization, token, userinfo and revocation URLs, client-auth method, token response fields and refresh-token behavior.
2. Store the Modrator-issued `MODRATOR_CLIENT_ID` / `MODRATOR_CLIENT_SECRET`, endpoint URLs, optional canonical `DAFTER_APP_URL`, any explicit `DAFTER_MODRATOR_REDIRECT_URI`, and encryption key as server secrets. Vercel deployments can use their automatic domain variables instead of `DAFTER_APP_URL`.
3. Set `MODRATOR_DAFTER_REDIRECT_URI` to the exact callback registered in Modrator, then have a Dafter admin create the Dafter provider client and transfer its one-time `client_id` / `client_secret` through a secure channel to Modrator.
4. Confirm that migration `20261205161427_oauth_bidirectional_system.sql` is applied to the selected Supabase project. All six OAuth tables use RLS. Only `oauth_user_connections` permits an authenticated owner to select/update their own row; token, code, state and secret data are service-role-only.
5. Validate both directions using non-production accounts before enabling the integration broadly. Exercise invalid state, wrong PKCE verifier, wrong redirect URI, reused authorization code, expired tokens, refresh replay, revocation and denied consent.

Run the crypto/issuer tests with `bunx vitest run src/lib/oauth.test.ts`. The OAuth routes return a server configuration error or the UI reports that setup is incomplete until the runtime values and external registration exist. The checked-in implementation does not invent a Modrator callback path or silently assume endpoint paths.
