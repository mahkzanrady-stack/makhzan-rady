# Dafter ↔ Modrator — عقد التكامل (API & Webhook Specification)

نسخة: 1.0 — تاريخ: 2026-12-11 — الجهة المسؤولة: Dafter.
هذه الوثيقة هي المرجع الملزم لربط Modrator بحساب Dafter. كل سلوك مذكور هنا مطابق للكود المودَّع في المستودع.

---

## 1. ملكية البيانات (Source of Truth)

| الكيان | الاتجاه | المصدر المعتمد |
|---|---|---|
| المحافظات (Governorates) | Dafter → Modrator | **Dafter** |
| مناطق التوصيل (Delivery zones) | Dafter → Modrator | **Dafter** |
| الطلبات (إنشاء/تحديث/إلغاء) | Modrator → Dafter | **Modrator** حتى يخرج الطلب من `new`/`postponed` |
| حالة الطلب بعد التسليم | Dafter → Modrator | **Dafter** |
| بيانات العميل (اسم، هاتف، عنوان) | Modrator → Dafter (داخل الطلب) | **Modrator** |
| المنتجات | Modrator → Dafter | **Modrator** |
| رسوم التوصيل | Dafter → Modrator | **Dafter** |
| المندوبون، الحسابات المالية، المصروفات | Dafter | **Dafter** |
| تكاليف الإعلانات | Modrator | **Modrator** |

---

## 2. التفويض (OAuth 2.0 — Dafter هو مزوّد التفويض)

Dafter ينفّذ Authorization Code + PKCE **إجباري** بطريقة `S256`.

نقاط النهاية (تُكتشف آليًا):

```http
GET /api/public/oauth/metadata
```

```json
{
  "issuer": "https://<dafter-origin>",
  "authorization_endpoint": "https://<dafter-origin>/oauth/authorize",
  "token_endpoint": "https://<dafter-origin>/api/public/oauth/token",
  "userinfo_endpoint": "https://<dafter-origin>/api/public/oauth/userinfo",
  "revocation_endpoint": "https://<dafter-origin>/api/public/oauth/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": ["user:profile", "delivery_catalog:read", "orders:write"],
  "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"]
}
```

### قواعد الربط (Installation binding)

- لكل مساحة عمل (Workspace) في Modrator معرّف UUID ثابت يصدره Modrator ويُمرَّر في معامل `installation_id` عند `/oauth/authorize`.
- نطاق `delivery_catalog:read` أو `orders:write` **لا يُمنح** بدون `installation_id`؛ وطلب بدون نطاق كتالوج/طلبات **لا يقبل** `installation_id`.
- المعرّف يُربط ذريًا بمالك Dafter وبعميل OAuth المسجَّل باسم `Modrator`؛ إعادة استخدام نفس UUID من مستخدم أو عميل آخر تُرفض.
- الرمز المرتبط بتثبيت يُحفظ في رمز التفويض وفي access/refresh tokens، ويستمر عبر تدوير refresh token.
- التثبيت غير النشط (`status <> 'active'`) يلغي صلاحية الرمز.

### النطاقات

| النطاق | يمنح |
|---|---|
| `user:profile` | هوية المستخدم في `/userinfo` |
| `delivery_catalog:read` | قراءة كتالوج المحافظات والمناطق |
| `orders:write` | إرسال الطلبات إلى Dafter |

---

## 3. من Modrator إلى Dafter: الطلبات

```http
POST /api/public/integrations/modrator/orders
Authorization: Bearer <access token بنطاق orders:write>
Content-Type: application/json
x-modrator-signature: sha256=<hex hmac of the raw body>
idempotency-key: <معرّف فريد للحدث>
x-dafter-installation-id: <installation_id>
```

> تصحيح: `x-modrator-signature: sha256=<hex>` — HMAC-SHA256 على **نص UTF-8 الخام لجسم الطلب** كما هو، بمفتاح `MODRATOR_WEBHOOK_SECRET` المشترك. أي تغيير في المسافات أو ترتيب الحقول يغيّر التوقيع.

### ترتيب التحقق (كما ينفّذه Dafter)

1. الطريقة يجب `POST` وإلا `405 method_not_allowed`.
2. حجم الجسم ≤ 1,000,000 بايت وإلا `413 payload_too_large`.
3. التوقيع، وإلا `401 invalid_signature`؛ وإذا لم يكن المفتاح مضبوطًا `503 webhook_not_configured`.
4. الرمز: `Bearer` صالح، غير منتهٍ، لعميل `Modrator` نشط، ويحمل `orders:write` وإلا `401 invalid_bearer_token` أو `403 insufficient_scope`.
5. ترويسة `x-dafter-installation-id` مطلوبة ومطابقة لتثبيت الرمز، وإلا `403 installation_mismatch`.
6. تحليل JSON، وإلا `422 invalid_json`.
7. مخطط الجسم، وإلا `422 invalid_order_payload`.
8. `installation_id` داخل الجسم (إن وُجد) يجب أن يطابق الترويسة، وإلا `403 installation_mismatch`.
9. `idempotency-key` (الترويسة أو `idempotency_key` في الجسم) مطلوب، ≤ 200 حرف، ومتطابق بين الاثنين، وإلا `422 idempotency_key_required` / `422 idempotency_key_mismatch`.
10. التنفيذ في معاملة واحدة ذرية.

### مخطط الجسم

```json
{
  "event": "order.created | order.updated | order.status_changed | order.cancelled",
  "modrator_order_id": "معرّف نصي فريد (حتى 200)",
  "occurred_at": "2026-12-11T20:00:00+02:00",
  "installation_id": "uuid (اختياري لكنه يجب أن يطابق الترويسة)",
  "idempotency_key": "نفس قيمة الترويسة",
  "delivery_zone_id": "uuid من كتالوج Dafter",
  "customer": {
    "name": "مطلوب", "phone": "مطلوب", "alternate_phone": "اختياري",
    "governorate": "اختياري", "region": "اختياري",
    "city": "اختياري", "address": "اختياري", "landmark": "اختياري"
  },
  "merchant": { "merchant_id": "اختياري", "name": "اختياري", "phone": "اختياري" },
  "items": [
    {
      "modrator_product_id": "اختياري", "modrator_variant_id": "اختياري",
      "dafter_product_id": "uuid اختياري", "dafter_variant_id": "uuid اختياري",
      "name": "اختياري", "quantity": 1, "unit_price": 100,
      "cost_price": 50, "total_price": 100, "notes": "اختياري"
    }
  ],
  "financials": { "items_subtotal": 100, "shipping_fee": 40, "total_cod_amount": 140 },
  "status": "نص حتى 80",
  "notes": "نص حتى 5000"
}
```

قواعد إلزامية:
- `occurred_at` يجب أن يكون ISO 8601 **مع منطقة زمنية** (`Z` أو إزاحة). بدونها `422`.
- لحدث `order.created` و`order.updated`: `customer` و`items` و`financials` إلزامية.
- كل عنصر يجب أن يحمل `modrator_product_id` أو `dafter_product_id` أو `name`.
- `quantity` موجب، والأسعار أرقام غير سالبة.

### استجابات Dafter

| الحالة | الجسم | المعنى |
|---|---|---|
| 200 | `{"order_id": "...", "updated": true}` | تم القبول/التحديث |
| 200 | `{"order_id": "...", "updated": false, "reason": "stale_version"}` | الحدث أقدم من الحالة المحفوظة — تجاهَل ولا تُعِد إرساله |
| 200 | `{"order_id": "...", "duplicate": true}` | حدث مكرر بنفس مفتاح عدم التكرار — لا تُعِد إرساله |
| 401 | `{"error": "invalid_signature" \| "invalid_bearer_token"}` | تحقق من المفتاح/الرمز |
| 403 | `{"error": "insufficient_scope" \| "installation_mismatch" \| "invalid_installation_authorization"}` | صلاحية أو ربط غير صحيح |
| 422 | `{"error": "invalid_json" \| "invalid_order_payload" \| "idempotency_key_required" \| "idempotency_key_mismatch"}` | الجسم غير مقبول — لا يُعاد إرساله كما هو |
| 503 | `{"error": "order_processing_failed" \| "webhook_not_configured"}` | خطأ مؤقت — **يُعاد المحاولة** |
| 405 / 413 | `method_not_allowed` / `payload_too_large` | خطأ في الاستدعاء |

- عند `503` لا يُستهلك مفتاح عدم التكرار، فالإعادة بنفس المفتاح آمنة.
- Dafter لا يعيد أي تفاصيل داخلية أو بيانات اعتماد في رسائل الخطأ.
- الطلب الجديد بدون `delivery_zone_id` صالح ومملوك للمستخدم يُرفض بـ `delivery_zone_id_required_for_new_order`؛ لا يُستنتج من اسم المدينة.

### قاعدة الزمن (Watermark)

Dafter يقارن `occurred_at` بالوقت المحفوظ للطلب. الحدث الأقدم أو المساوي يُردّ بـ `reason: "stale_version"` دون أي كتابة. يجب على Modrator إرسال `occurred_at` **رتيب (monotonic) لكل طلب**.

---

## 4. من Modrator إلى Dafter: قراءة كتالوج التوصيل

```http
GET /api/public/integrations/modrator/delivery-catalog?limit=100&offset=0
Authorization: Bearer <access token بنطاق delivery_catalog:read>
```

- `limit` من 1 إلى 200، و`offset` ≥ 0؛ وإلا `400 invalid_pagination`.
- تُرجع المحافظات (قائمة مشتركة) ومناطق مالك الرمز فقط، مع الحفاظ على UUID الأصلية.

```json
{
  "schema_version": 1,
  "source": "dafter",
  "complete": true,
  "governorates": [
    { "governorate_id": "uuid", "name": "القاهرة", "is_active": true, "version": 3, "updated_at": "..." }
  ],
  "delivery_zones": [
    {
      "delivery_zone_id": "uuid", "name": "المعادي", "governorate_id": "uuid",
      "is_active": true, "version": 2, "updated_at": "...",
      "governorate": { "governorate_id": "uuid", "name": "القاهرة", "is_active": true, "version": 3, "updated_at": "..." }
    }
  ],
  "total_delivery_zones": 15,
  "unassigned_delivery_zone_count": 0,
  "offset": 0,
  "limit": 100,
  "next_offset": null
}
```

- تُصفَّح حتى `next_offset: null` و`complete: true`.
- `version` هو رقم الإصدار المتزامن؛ استخدمه لتجاهل الأقدم.
- `unassigned_delivery_zone_count` يخبرك بعدد المناطق بلا محافظة (لا تُرسل في الكتالوج).
- خطأ مؤقت: `503 catalog_unavailable`.

---

## 5. من Dafter إلى Modrator: Webhooks

يُرسل Dafter إلى عنوان Modrator المسجَّل، مع الترويسات:

```http
POST <modrator webhook url>
Content-Type: application/json
x-modrator-signature: sha256=<hex>
idempotency-key: <نفس قيمة idempotency_key في الجسم>
x-dafter-installation-id: <installation_id>
```

### 5.1 تغيّر حالة الطلب → `MODRATOR_WEBHOOK_URL`

```json
{
  "event_type": "order.status_changed",
  "event_id": "uuid",
  "idempotency_key": "order-status:<dafter_order_id>:<updated_at>",
  "modrator_order_id": "معرّف Modrator",
  "status": "in_delivery | delivered | returned | partially_delivered | cancelled",
  "dafter_status": "الحالة التفصيلية داخل Dafter",
  "collected_amount": 250,
  "occurred_at": "2026-12-11T20:00:00Z"
}
```

خريطة الحالات: `assigned → in_delivery`، `delivered → delivered`، `returned_full → returned`، `returned_partial → partially_delivered`، `cancelled → cancelled`.

**رسوم التوصيل:** لا يُرسل `shipping_cost` / `shipping_fee` / `shipping_amount` ولا `total_cod_amount` حتى يؤكّد مالك الحساب رسوم التوصيل في Dafter. بعد التأكيد تُرسل قيمة Dafter (لا قيمة Modrator)، وقد تكون 0 (توصيل مجاني). تجاهِل أي رسوم واردة من عندك واعتمد قيمة Dafter.

### 5.2 أحداث الكتالوج → `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL`

نوعان: `governorate.upsert` و`delivery_zone.upsert`.

```json
{
  "event_type": "delivery_zone.upsert",
  "installation_id": "uuid",
  "event_id": "uuid",
  "idempotency_key": "modrator:delivery-zone:<zone_id>:z<zone_version>:g<governorate_version>",
  "delivery_zone": {
    "delivery_zone_id": "uuid", "name": "المعادي", "is_active": true,
    "version": 2, "updated_at": "...",
    "governorate": { "governorate_id": "uuid", "name": "القاهرة", "is_active": true, "version": 3, "updated_at": "..." }
  }
}
```

وللمحافظة:

```json
{
  "event_type": "governorate.upsert",
  "installation_id": "uuid",
  "event_id": "uuid",
  "idempotency_key": "modrator:governorate:<governorate_id>:<version>",
  "governorate": { "governorate_id": "uuid", "name": "القاهرة", "is_active": true, "version": 3, "updated_at": "..." }
}
```

- مفتاح عدم التكرار ثابت عند إعادة المحاولة ويتغيّر بزيادة الإصدار.
- `version` دائمًا عدد صحيح موجب ≤ 2147483647.
- الكيانات المعطلة تُرسل بـ `is_active: false` (حذف لا يُرسل).
- أحداث المحافظات تُوزَّع على كل تثبيت نشط مفوَّض؛ أحداث المناطق تذهب لمالكها فقط.

### 5.3 الاستجابة المطلوبة (Acknowledgement)

- **نجاح:** 2xx مع `{"accepted": true}`.
- **إصدار قديم:** 409 مع `{"accepted": true, "reason": "stale_version"}` تُعامل كنجاح.
- أي 409 آخر، أو رد بلا `accepted: true`، أو 4xx/5xx، أو رد غير JSON = **فشل** ويُعاد الإرسال.
- التأخير المتدرّج: 1 دقيقة ثم 5 ثم 15 دقيقة، والمحاولات والخطأ تُسجَّل.

---

## 6. الأسرار والإعداد المطلوب على خادم Dafter

| الاسم | الغرض |
|---|---|
| `DAFTER_APP_URL` | الأصل الرسمي للـ issuer |
| `MODRATOR_WEBHOOK_URL` | عنوان استقبال حالة الطلبات |
| `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL` | عنوان استقبال أحداث الكتالوج |
| `MODRATOR_WEBHOOK_SECRET` | مفتاح HMAC المشترك للاتجاهين |
| `SYSTEM_DISPATCH_SECRET` | مفتاح تشغيل المُرسل دوريًا |
| `OAUTH_ENCRYPTION_KEY_V1` + `OAUTH_ENCRYPTION_KEY_VERSION` | تشفير رموز Modrator (AES-256-GCM) |
| `MODRATOR_CLIENT_ID` / `MODRATOR_CLIENT_SECRET` + روابط endpoints | عند ربط حساب Dafter بـ Modrator |

عنوان الـ Webhook يجب `https://` بلا بيانات اعتماد في الرابط.

### تشغيل المُرسل

```http
POST /api/public/integrations/modrator/dispatch
x-system-cron-key: <SYSTEM_DISPATCH_SECRET>
```

أو برمز مستخدم صالح. يعيد `{"processed": n, "results": [...]}`. الأحداث تُطالَب ذريًا لمنع الإرسال المكرر.

---

## 7. ما يلزم من Modrator للتشغيل الحي

1. تأكيد عنوانَي الاستقبال وتسجيلهما، وتفعيل استقبال أحداث الكتالوج.
2. استخدام `MODRATOR_WEBHOOK_SECRET` نفسه، والتحقق من `x-modrator-signature` على الجسم الخام.
3. معاملة `409 + stale_version` كنجاح، وكل ما عداه كفشل قابل لإعادة المحاولة.
4. إرسال `occurred_at` رتيب لكل طلب، و`installation_id` في الجسم والترويسة.
5. تطبيق ترحيل `oauth_partner_providers` في قاعدة Modrator، وتفعيل استقبال الطلبات من Dafter.
6. التوقف عن إرسال رسوم التوصيل كمرجع؛ Dafter هو المصدر.

## 8. قائمة فحص الاختبار الحي

- [ ] تفويض كامل: authorize → consent → token → userinfo، مع PKCE خاطئ وredirect خاطئ ورمز مُعاد استخدامه.
- [ ] قراءة كتالوج كاملة حتى `complete: true`.
- [ ] `order.created` ثم تحديث أحدث (يُقبل) ثم تحديث أقدم (`stale_version`).
- [ ] حدث مكرر بنفس `idempotency-key` → `duplicate: true` بلا تكرار في Dafter.
- [ ] تثبيت غير نشط → `401`/`403` بلا كتابة.
- [ ] تغيّر حالة طلب → وصوله إلى Modrator وتأكيد `accepted: true`.
- [ ] تعديل محافظة/منطقة → وصول `*.upsert` إلى كل تثبيت مستهدف.
- [ ] 409 بلا `stale_version` → فشل وإعادة محاولة بعد الدقيقة الأولى.
