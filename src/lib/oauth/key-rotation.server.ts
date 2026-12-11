import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptSecret, encryptSecret } from "./crypto.server";
import { clearOAuthVaultCache, requiredOAuthVaultSecret } from "./vault.server";

export async function rotateStoredOAuthEncryptionKeys() {
  clearOAuthVaultCache();
  try {
    return await rotateStoredOAuthEncryptionKeysWithCurrentVault();
  } finally {
    clearOAuthVaultCache();
  }
}

async function rotateStoredOAuthEncryptionKeysWithCurrentVault() {
  const activeVersion = Number.parseInt(
    await requiredOAuthVaultSecret("OAUTH_ENCRYPTION_KEY_VERSION"),
    10,
  );
  if (!Number.isSafeInteger(activeVersion) || activeVersion < 1 || activeVersion > 99) {
    throw new Error("oauth_encryption_key_version_invalid");
  }
  let lastId: string | null = null;
  let scanned = 0;
  let rotated = 0;
  let skipped = 0;
  const pageSize = 200;

  while (true) {
    let query = supabaseAdmin
      .from("oauth_user_connection_secrets")
      .select(
        "id,connection_id,encrypted_access_token,access_iv,access_tag,encrypted_refresh_token,refresh_iv,refresh_tag,encryption_key_version,updated_at",
      )
      .lt("encryption_key_version", activeVersion);
    if (lastId) query = query.gt("id", lastId);
    const { data: rows, error } = await query
      .order("id", { ascending: true })
      .range(0, pageSize - 1);
    if (error) throw new Error("oauth_key_rotation_read_failed");
    if (!rows?.length) break;
    scanned += rows.length;
    lastId = rows[rows.length - 1]?.id ?? lastId;

    for (const row of rows) {
      const oldVersion = row.encryption_key_version;
      const accessToken = await decryptSecret({
        ciphertext: row.encrypted_access_token,
        iv: row.access_iv,
        tag: row.access_tag,
        keyVersion: oldVersion,
      });
      const refreshToken = await decryptSecret({
        ciphertext: row.encrypted_refresh_token,
        iv: row.refresh_iv,
        tag: row.refresh_tag,
        keyVersion: oldVersion,
      });
      const [access, refresh] = await Promise.all([
        encryptSecret(accessToken),
        encryptSecret(refreshToken),
      ]);
      const { data: updated, error: updateError } = await supabaseAdmin
        .from("oauth_user_connection_secrets")
        .update({
          encrypted_access_token: access.ciphertext,
          access_iv: access.iv,
          access_tag: access.tag,
          encrypted_refresh_token: refresh.ciphertext,
          refresh_iv: refresh.iv,
          refresh_tag: refresh.tag,
          encryption_key_version: access.keyVersion,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id)
        .eq("encryption_key_version", oldVersion)
        .eq("updated_at", row.updated_at)
        .select("id")
        .maybeSingle();
      if (updateError) throw new Error("oauth_key_rotation_write_failed");
      if (updated) rotated += 1;
      else skipped += 1;
    }
    if (rows.length < pageSize) break;
  }

  return { scanned, rotated, skipped, activeVersion };
}
