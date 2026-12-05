import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { webcrypto } from "node:crypto";
import { Buffer } from "node:buffer";

const crypto = webcrypto;
const MAX_BATCH = 50;
const MAX_SUMMARY_LENGTH = 2048;

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing_environment_variable:${name}`);
  return value;
}

function isPublicIpv4(address) {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return false;
  const [a, b, c] = octets;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPublicIpAddress(address) {
  const value =
    address
      .replace(/^\[|\]$/g, "")
      .toLowerCase()
      .split("%", 1)[0] ?? "";
  if (!value.includes(":")) return isPublicIpv4(value);
  if (value.includes(".")) {
    const mapped = value.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
    return mapped ? isPublicIpv4(mapped) : false;
  }
  const first = Number.parseInt(value.split(":")[0] || "0", 16);
  const second = Number.parseInt(value.split(":")[1] || "0", 16);
  return (
    Number.isFinite(first) &&
    first >= 0x2000 &&
    first <= 0x3fff &&
    first !== 0x2002 &&
    first !== 0x3fff &&
    !(first === 0x2001 && second <= 0x01ff) &&
    !value.startsWith("2001:db8:")
  );
}

async function resolvePublicAddresses(hostname) {
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some((record) => !isPublicIpAddress(record.address))) {
    throw new Error("webhook_private_host_blocked");
  }
  return records.map(({ address, family }) => ({ address, family }));
}

async function validatedDestination(input) {
  if (typeof input !== "string" || input.length > 2048) throw new Error("invalid_webhook_url");
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("webhook_https_required");
  }
  const hostname = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".test")
  ) {
    throw new Error("webhook_private_host_blocked");
  }
  let addresses;
  if (hostname.includes(":")) {
    if (!isPublicIpAddress(hostname)) throw new Error("webhook_private_host_blocked");
    addresses = [{ address: hostname, family: 6 }];
  } else if (/^[\d.]+$/.test(hostname)) {
    if (!isPublicIpAddress(hostname)) throw new Error("webhook_private_host_blocked");
    addresses = [{ address: hostname, family: 4 }];
  } else {
    if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(hostname))
      throw new Error("invalid_webhook_url");
    addresses = await resolvePublicAddresses(hostname);
  }
  return { url, addresses };
}

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_ciphertext");
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function parseEncryptionKey(material) {
  const value = material.trim();
  let key;
  if (value.startsWith("hex:")) {
    const hex = value.slice(4);
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("invalid_webhook_encryption_key");
    key = Buffer.from(hex, "hex");
  } else {
    const encoded = value.startsWith("base64:") ? value.slice(7) : value;
    key = Buffer.from(encoded.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  }
  if (key.length !== 32) throw new Error("invalid_webhook_encryption_key");
  return key;
}

async function decryptSecret(ciphertext, keyMaterial) {
  const [version, ivText, encryptedText, extra] = ciphertext.split(".");
  if (version !== "v1" || !ivText || !encryptedText || extra !== undefined)
    throw new Error("invalid_ciphertext");
  const iv = decodeBase64Url(ivText);
  const encrypted = decodeBase64Url(encryptedText);
  if (iv.length !== 12 || encrypted.length < 16) throw new Error("invalid_ciphertext");
  const key = await crypto.subtle.importKey(
    "raw",
    parseEncryptionKey(keyMaterial),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const cleartext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode("dafter-webhook-secret:v1"),
      tagLength: 128,
    },
    key,
    encrypted,
  );
  return new TextDecoder().decode(cleartext);
}

async function sign(secret, timestamp, body) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return Buffer.from(signature).toString("hex");
}

async function postPinned(url, address, deliveryId, eventType, body, signature, timestamp) {
  const startedAt = Date.now();
  return await new Promise((resolve, reject) => {
    let settled = false;
    const req = httpsRequest(
      url,
      {
        method: "POST",
        servername: url.hostname,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "user-agent": "Dafter-Webhooks/1.0",
          "x-dafter-event": eventType,
          "x-dafter-delivery": deliveryId,
          "x-dafter-timestamp": timestamp,
          "x-dafter-signature": `t=${timestamp},v1=${signature}`,
        },
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
        timeout: 7000,
        maxHeaderSize: 8192,
      },
      (response) => {
        response.resume();
        response.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({ status: response.statusCode ?? 0, durationMs: Date.now() - startedAt });
        });
        response.on("error", (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("webhook_timeout")));
    req.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    req.end(body);
  });
}

function retryDelay(attempt) {
  return Math.min(86400, 30 * 2 ** Math.max(0, attempt - 1));
}

async function rpc(baseUrl, serviceKey, functionName, args) {
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/rest/v1/rpc/${functionName}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`supabase_rpc_failed:${functionName}:${response.status}`);
  return response.json();
}

export async function runWebhookDispatcher() {
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const encryptionKey = env("API_WEBHOOK_ENCRYPTION_KEY");
  const supabase = new URL(baseUrl);
  if (supabase.protocol !== "https:") throw new Error("supabase_url_must_use_https");

  const batchSize = MAX_BATCH;
  await rpc(baseUrl, serviceKey, "dafter_api_expand_outbox", { p_limit: batchSize });
  const deliveries = await rpc(baseUrl, serviceKey, "dafter_api_claim_webhook_deliveries", {
    p_limit: batchSize,
  });
  let processed = 0;

  for (const delivery of Array.isArray(deliveries) ? deliveries : []) {
    const startedAt = Date.now();
    let status = null;
    let summary = "";
    let succeeded = false;
    let durationMs = 0;
    try {
      const { url, addresses } = await validatedDestination(delivery.endpoint_url);
      const secret = await decryptSecret(delivery.secret_ciphertext, encryptionKey);
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const body = JSON.stringify({
        id: delivery.delivery_id,
        type: delivery.event_type,
        created_at: delivery.event_created_at,
        data: delivery.event_payload,
      });
      const signature = await sign(secret, timestamp, body);
      const response = await postPinned(
        url,
        addresses[0],
        delivery.delivery_id,
        delivery.event_type,
        body,
        signature,
        timestamp,
      );
      status = response.status;
      durationMs = response.durationMs;
      succeeded = status >= 200 && status < 300;
      if (!succeeded) summary = `http_status_${status}`;
    } catch (error) {
      summary = error instanceof Error ? error.message.slice(0, 500) : "webhook_delivery_failed";
      durationMs = Date.now() - startedAt;
    }

    await rpc(baseUrl, serviceKey, "dafter_api_finish_webhook_delivery", {
      p_delivery_id: delivery.delivery_id,
      p_attempt_number: delivery.attempt_number,
      p_retry_generation: delivery.retry_generation,
      p_succeeded: succeeded,
      p_status_code: status,
      p_duration_ms: durationMs,
      p_error_summary: succeeded ? null : summary,
      p_response_summary: { summary: summary.slice(0, MAX_SUMMARY_LENGTH) },
      p_retry_after_seconds: succeeded ? 0 : retryDelay(delivery.attempt_number),
    });
    processed += 1;
  }
  return { processed, batch_size: batchSize };
}

try {
  const result = await runWebhookDispatcher();
  console.log(JSON.stringify({ data: result }));
} catch (error) {
  console.error("[webhook-dispatcher] failed", error instanceof Error ? error.message : "unknown");
  process.exitCode = 1;
}
