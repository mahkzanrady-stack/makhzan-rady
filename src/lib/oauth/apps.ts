export const APPROVED_APP_IDS = ["modrator", "kassebni"] as const;

export type ApprovedAppId = (typeof APPROVED_APP_IDS)[number];

export const OAUTH_SCOPES = [
  "integration.connect",
  "orders.read",
  "orders.write",
  "products.read",
  "customers.read",
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export type ApprovedAppPublicInfo = {
  appId: ApprovedAppId;
  name: string;
  description: string;
};

export const APPROVED_APPS_PUBLIC: Record<ApprovedAppId, ApprovedAppPublicInfo> = {
  modrator: {
    appId: "modrator",
    name: "Modrator",
    description: "ربط مباشر وآمن بين Dafter وتطبيق Modrator.",
  },
  kassebni: {
    appId: "kassebni",
    name: "Kassebni",
    description: "ربط مباشر وآمن بين Dafter وتطبيق Kassebni.",
  },
};

export const OAUTH_SCOPE_LABELS: Record<OAuthScope, string> = {
  "integration.connect": "إنشاء وإدارة الاتصال الآمن بين الحسابين",
  "orders.read": "عرض بيانات الطلبات",
  "orders.write": "إنشاء وتحديث الطلبات",
  "products.read": "عرض بيانات المنتجات والمخزون",
  "customers.read": "عرض بيانات العملاء",
};

const approvedAppSet = new Set<string>(APPROVED_APP_IDS);
const scopeSet = new Set<string>(OAUTH_SCOPES);

export function isApprovedAppId(value: unknown): value is ApprovedAppId {
  return typeof value === "string" && approvedAppSet.has(value);
}

export function isKnownOAuthScope(value: string): value is OAuthScope {
  return scopeSet.has(value);
}

export function getApprovedAppPublicInfo(appId: ApprovedAppId): ApprovedAppPublicInfo {
  return APPROVED_APPS_PUBLIC[appId];
}

export function getOAuthScopeLabel(scope: string): string {
  return isKnownOAuthScope(scope) ? OAUTH_SCOPE_LABELS[scope] : scope;
}

export type IntegrationStatus = "connected" | "disconnected" | "needs_reauth";

export type IntegrationSummary = {
  /** Static legacy apps and admin-managed external OAuth providers share one stable key. */
  appId: string;
  name: string;
  description: string;
  logoUrl: string | null;
  status: IntegrationStatus;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  canConnect: boolean;
};
