// Pure classification helpers for the operations log (browser-safe,
// no server imports) so they can be unit-tested directly.

export interface InboxClassification {
  outcome: "success" | "failed" | "pending";
  label: string;
  detail: string | null;
}

export interface OutboxClassification {
  outcome: "success" | "failed" | "pending";
  label: string;
  detail: string | null;
}

export function classifyInboxResult(
  result: { ok?: unknown; duplicate?: unknown; ignored?: unknown; error?: unknown } | null,
): InboxClassification {
  if (result == null) {
    return { outcome: "pending", label: "قيد المعالجة", detail: null };
  }
  if (result.ok === true) {
    return {
      outcome: "success",
      label: result.duplicate ? "ناجحة (مكررة)" : result.ignored ? "ناجحة (تم تجاهلها)" : "ناجحة",
      detail: null,
    };
  }
  return {
    outcome: "failed",
    label: "فاشلة",
    detail: String(result.error ?? "") || null,
  };
}

export function classifyOutboxStatus(
  status: string | null,
  lastError: string | null,
): OutboxClassification {
  switch (status) {
    case "delivered":
      return { outcome: "success", label: "ناجحة", detail: null };
    case "failed":
    case "dead_letter":
      return { outcome: "failed", label: "فاشلة", detail: lastError };
    case "processing":
      return { outcome: "pending", label: "جارٍ الإرسال", detail: lastError };
    case "pending":
    default:
      return { outcome: "pending", label: "في الانتظار", detail: lastError };
  }
}
