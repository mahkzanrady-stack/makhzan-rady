import { OAUTH_SCOPES, isKnownOAuthScope, type OAuthScope } from "./apps";
import { decryptOAuthSecret, encryptOAuthSecret, generatePrefixedToken, sha256Hex } from "./crypto";
import {
  getApprovedAppConfig,
  normalizeExactRedirectUri,
  resolveOAuthEncryptionKey,
} from "./registry.server";
import {
  ensureUserWorkspace,
  getAdminDb,
  logOAuthAuditEvent,
  type AdminDb,
} from "./workspace.server";

export type ManagedOAuthClient = {
  id: string;
  appId: string;
  name: string;
  description: string;
  clientId: string;
  redirectUris: string[];
  allowedScopes: OAuthScope[];
  isActive: boolean;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
  lastSecretRotatedAt: string | null;
};

type ClientSettings = {
  name: string;
  description: string;
  redirectUris: string[];
  allowedScopes: string[];
  isActive?: boolean;
  isPublic?: boolean;
};

const CLIENT_COLUMNS =
  "id, app_id, name, description, client_id, redirect_uris, allowed_scopes, is_active, is_public, created_at, updated_at, last_secret_rotated_at";

function toManagedOAuthClient(row: Record<string, unknown>): ManagedOAuthClient {
  return {
    id: String(row["id"]),
    appId: String(row["app_id"]),
    name: String(row["name"]),
    description: String(row["description"] ?? ""),
    clientId: String(row["client_id"]),
    redirectUris: Array.isArray(row["redirect_uris"]) ? row["redirect_uris"].map(String) : [],
    allowedScopes: Array.isArray(row["allowed_scopes"])
      ? row["allowed_scopes"].filter(
          (scope): scope is OAuthScope => typeof scope === "string" && isKnownOAuthScope(scope),
        )
      : [],
    isActive: Boolean(row["is_active"]),
    isPublic: Boolean(row["is_public"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
    lastSecretRotatedAt:
      typeof row["last_secret_rotated_at"] === "string" ? row["last_secret_rotated_at"] : null,
  };
}

function validateClientSettings(settings: ClientSettings) {
  const name = settings.name.trim();
  const description = settings.description.trim();
  const redirects = [
    ...new Set(settings.redirectUris.map((raw) => normalizeExactRedirectUri(raw))),
  ];
  const scopes = [...new Set(settings.allowedScopes)];
  if (!name || name.length > 100) throw new Error("oauth_client_name_invalid");
  if (description.length > 300) throw new Error("oauth_client_description_invalid");
  if (redirects.length === 0 || redirects.length > 20 || redirects.some((uri) => !uri)) {
    throw new Error("oauth_client_redirect_uri_invalid");
  }
  if (
    scopes.length === 0 ||
    scopes.length > OAUTH_SCOPES.length ||
    scopes.some((scope) => !isKnownOAuthScope(scope))
  ) {
    throw new Error("oauth_client_scope_invalid");
  }
  return {
    name,
    description,
    redirectUris: redirects as string[],
    allowedScopes: scopes as OAuthScope[],
  };
}

async function auditAdminAction(
  db: AdminDb,
  actorUserId: string,
  appId: string,
  eventType: string,
  metadata: Record<string, unknown> = {},
) {
  const workspace = await ensureUserWorkspace(db, actorUserId);
  const { error } = await db.from("oauth_audit_events").insert({
    workspace_id: workspace.id,
    owner_user_id: actorUserId,
    actor_user_id: actorUserId,
    app_id: appId,
    direction: "inbound",
    event_type: eventType,
    metadata,
  });
  if (error) throw new Error("oauth_admin_audit_write_failed");
}

export async function listManagedOAuthClients(dbArg?: AdminDb): Promise<ManagedOAuthClient[]> {
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_server_clients")
    .select(CLIENT_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => toManagedOAuthClient(row));
}

export async function createManagedOAuthClient(
  actorUserId: string,
  settings: ClientSettings,
  dbArg?: AdminDb,
): Promise<{ client: ManagedOAuthClient; clientSecret: string | null }> {
  const db = dbArg ?? (await getAdminDb());
  const valid = validateClientSettings(settings);
  const now = new Date().toISOString();
  const appId = `partner_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const clientId = `dft_client_${generatePrefixedToken("", 24).replace(/^_/, "")}`;
  const clientSecret = settings.isPublic ? null : generatePrefixedToken("dft_secret", 40);
  const encryptionKey = clientSecret ? await resolveOAuthEncryptionKey(db) : null;
  const { data, error } = await db
    .from("oauth_server_clients")
    .insert({
      app_id: appId,
      name: valid.name,
      description: valid.description,
      client_id: clientId,
      secret_hash: clientSecret ? await sha256Hex(clientSecret) : null,
      secret_ciphertext: clientSecret
        ? await encryptOAuthSecret(clientSecret, encryptionKey!)
        : null,
      redirect_uris: valid.redirectUris,
      allowed_scopes: valid.allowedScopes,
      is_active: settings.isActive ?? true,
      is_public: settings.isPublic ?? false,
      created_by: actorUserId,
      updated_by: actorUserId,
      last_secret_rotated_at: clientSecret ? now : null,
    })
    .select(CLIENT_COLUMNS)
    .single();
  if (error) throw error;
  await auditAdminAction(db, actorUserId, appId, "admin_oauth_client_created", {
    is_public: settings.isPublic ?? false,
    scopes: valid.allowedScopes,
    redirect_uri_count: valid.redirectUris.length,
  });
  return { client: toManagedOAuthClient(data), clientSecret };
}

export async function importLegacyOAuthClient(
  actorUserId: string,
  appId: "modrator" | "kassebni",
  dbArg?: AdminDb,
): Promise<ManagedOAuthClient> {
  const db = dbArg ?? (await getAdminDb());
  const config = getApprovedAppConfig(appId);
  if (config.allowedRedirectUris.length === 0) throw new Error("oauth_legacy_redirect_uri_missing");

  const { data: existing, error: existingError } = await db
    .from("oauth_server_clients")
    .select(CLIENT_COLUMNS)
    .eq("app_id", appId)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return toManagedOAuthClient(existing);

  const { data: conflicting, error: conflictError } = await db
    .from("oauth_server_clients")
    .select("id")
    .eq("client_id", config.serverClientId)
    .maybeSingle();
  if (conflictError) throw conflictError;
  if (conflicting) throw new Error("oauth_legacy_client_id_already_registered");

  const now = new Date().toISOString();
  const secret = config.serverClientSecret;
  const key = secret ? await resolveOAuthEncryptionKey(db) : null;
  const { data, error } = await db
    .from("oauth_server_clients")
    .insert({
      app_id: appId,
      name: config.name,
      description: config.description,
      client_id: config.serverClientId,
      secret_hash: secret ? await sha256Hex(secret) : null,
      secret_ciphertext: secret ? await encryptOAuthSecret(secret, key!) : null,
      redirect_uris: config.allowedRedirectUris,
      allowed_scopes: [...config.allowedScopes],
      is_active: true,
      is_public: !secret,
      created_by: actorUserId,
      updated_by: actorUserId,
      last_secret_rotated_at: secret ? now : null,
    })
    .select(CLIENT_COLUMNS)
    .single();
  if (error) throw error;
  await auditAdminAction(db, actorUserId, appId, "admin_oauth_legacy_client_imported", {
    scopes: [...config.allowedScopes],
    redirect_uri_count: config.allowedRedirectUris.length,
    had_configured_secret: Boolean(secret),
  });
  return toManagedOAuthClient(data);
}

export async function updateManagedOAuthClient(
  actorUserId: string,
  id: string,
  settings: ClientSettings,
  dbArg?: AdminDb,
): Promise<ManagedOAuthClient> {
  const db = dbArg ?? (await getAdminDb());
  const valid = validateClientSettings(settings);
  const { data: current, error: readError } = await db
    .from("oauth_server_clients")
    .select("app_id, is_active")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw new Error("oauth_client_not_found");
  const nextActive = settings.isActive ?? Boolean(current.is_active);
  const { data, error } = await db
    .from("oauth_server_clients")
    .update({
      name: valid.name,
      description: valid.description,
      redirect_uris: valid.redirectUris,
      allowed_scopes: valid.allowedScopes,
      is_active: nextActive,
      updated_by: actorUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select(CLIENT_COLUMNS)
    .single();
  if (error) throw error;

  if (current.is_active && !nextActive) {
    const now = new Date().toISOString();
    const results = await Promise.all([
      db
        .from("oauth_authorization_codes")
        .update({ consumed_at: now })
        .eq("app_id", current.app_id)
        .is("consumed_at", null),
      db
        .from("oauth_server_tokens")
        .update({ revoked_at: now })
        .eq("app_id", current.app_id)
        .is("revoked_at", null),
      db
        .from("oauth_connections")
        .update({ status: "disconnected", revoked_at: now })
        .eq("app_id", current.app_id)
        .eq("direction", "inbound"),
    ]);
    await auditAdminAction(db, actorUserId, String(current.app_id), "admin_oauth_client_disabled", {
      is_active: false,
      scopes: valid.allowedScopes,
      redirect_uri_count: valid.redirectUris.length,
    });
    if (results.some((result: { error?: unknown }) => result.error)) {
      throw new Error("oauth_client_disable_revocation_failed");
    }
  } else {
    await auditAdminAction(db, actorUserId, String(current.app_id), "admin_oauth_client_updated", {
      is_active: nextActive,
      scopes: valid.allowedScopes,
      redirect_uri_count: valid.redirectUris.length,
    });
  }
  return toManagedOAuthClient(data);
}

export async function revealManagedOAuthClientSecret(
  actorUserId: string,
  id: string,
  dbArg?: AdminDb,
): Promise<{ clientSecret: string | null }> {
  const db = dbArg ?? (await getAdminDb());
  const { data, error } = await db
    .from("oauth_server_clients")
    .select("app_id, is_public, secret_ciphertext")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("oauth_client_not_found");
  const clientSecret =
    data.is_public || !data.secret_ciphertext
      ? null
      : await decryptOAuthSecret(data.secret_ciphertext, await resolveOAuthEncryptionKey(db));
  await auditAdminAction(
    db,
    actorUserId,
    String(data.app_id),
    "admin_oauth_client_secret_revealed",
  );
  return { clientSecret };
}

export async function rotateManagedOAuthClientSecret(
  actorUserId: string,
  id: string,
  dbArg?: AdminDb,
): Promise<{ clientSecret: string }> {
  const db = dbArg ?? (await getAdminDb());
  const { data: current, error: readError } = await db
    .from("oauth_server_clients")
    .select("app_id, is_public")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw new Error("oauth_client_not_found");
  if (current.is_public) throw new Error("oauth_public_client_has_no_secret");
  const clientSecret = generatePrefixedToken("dft_secret", 40);
  const now = new Date().toISOString();
  const encryptionKey = await resolveOAuthEncryptionKey(db);
  const { error } = await db
    .from("oauth_server_clients")
    .update({
      secret_hash: await sha256Hex(clientSecret),
      secret_ciphertext: await encryptOAuthSecret(clientSecret, encryptionKey),
      last_secret_rotated_at: now,
      updated_at: now,
      updated_by: actorUserId,
    })
    .eq("id", id);
  if (error) throw error;
  await auditAdminAction(
    db,
    actorUserId,
    String(current.app_id),
    "admin_oauth_client_secret_rotated",
  );
  return { clientSecret };
}
