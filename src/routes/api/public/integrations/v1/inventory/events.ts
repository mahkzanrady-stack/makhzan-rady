import { createFileRoute } from "@tanstack/react-router";
import { authenticateIntegrationRequest } from "@/lib/integrations/integration-auth.server";
import {
  asRecord,
  jsonResponse,
  lookupInboxEvent,
  payloadHash,
  readJsonBodyWithinLimit,
  recordInboxEvent,
  resolveEventKey,
} from "@/lib/integrations/integration-common.server";
import { handleInventoryAdded } from "@/lib/integrations/v1-inventory-events.server";

export const Route = createFileRoute("/api/public/integrations/v1/inventory/events")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await authenticateIntegrationRequest(request, "inventory:write");
        if (auth.error) {
          return jsonResponse({ error: auth.error }, auth.status);
        }

        const read = await readJsonBodyWithinLimit(request);
        if (!read.ok) return read.response;
        const body = asRecord(read.body);

        const eventType = typeof body["event"] === "string" ? body["event"] : typeof body["event_type"] === "string" ? body["event_type"] : "";
        const eventKey = resolveEventKey(request, body);
        if (!eventKey) {
          return jsonResponse({ error: "missing_idempotency_key" }, 400);
        }
        const hash = await payloadHash(body);

        const existing = await lookupInboxEvent({
          userId: auth.userId,
          installationId: auth.installationId,
          eventKey,
          payloadHash: hash,
        });
        if (existing.kind === "conflict") {
          return jsonResponse({ error: "idempotency_payload_conflict" }, 409);
        }
        if (existing.kind === "duplicate") {
          const prev = (existing.result ?? {}) as Record<string, unknown>;
          return jsonResponse({ ...prev, duplicate: true });
        }

        if (eventType !== "inventory.added") {
          return jsonResponse({ error: "unsupported_event_type" }, 400);
        }

        const result = await handleInventoryAdded({ auth, body, idempotencyKey: eventKey });

        if (result.status >= 200 && result.status < 300) {
          await recordInboxEvent({
            userId: auth.userId,
            installationId: auth.installationId,
            appSlug: auth.appSlug,
            environment: auth.environment,
            eventKey,
            eventType,
            payloadHash: hash,
            result: result.payload,
          });
        }

        return jsonResponse(result.payload, result.status);
      },
    },
  },
});
