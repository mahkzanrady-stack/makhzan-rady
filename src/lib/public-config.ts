// Public (browser-safe) Supabase connection values. These are NOT secrets:
// the publishable key is designed to ship to browsers; data stays protected by RLS.
// Used as a fallback when the hosting platform provides no environment variables.
export const PUBLIC_SUPABASE_URL = "https://yzyvjwiojgpjopenshhq.supabase.co";
export const PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_8oZsHnPF9XbuEWjOY6pwKQ_kU-UJosy";
export const PUBLIC_SUPABASE_PROJECT_ID = "yzyvjwiojgpjopenshhq";

/** Fill missing server env vars with the public values (never overrides real ones). */
export function applyPublicSupabaseEnv() {
  if (typeof process === "undefined" || !process.env) return;
  process.env['SUPABASE_URL'] ||= PUBLIC_SUPABASE_URL;
  process.env['SUPABASE_PUBLISHABLE_KEY'] ||= PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env['SUPABASE_PROJECT_ID'] ||= PUBLIC_SUPABASE_PROJECT_ID;
}
