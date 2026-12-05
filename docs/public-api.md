# Dafter Public API v1

واجهة Dafter API تعمل على مساحة عمل مستقلة لكل حساب. تنشأ مساحة العمل تلقائيًا لكل حساب Dafter، وتُحوّل كل قراءة إلى استعلام محدد بمالك البيانات (`user_id = owner_user_id`) حتى لا يتسرب سجل حساب إلى حساب آخر.

## نقطة النهاية والمصادقة

```text
https://<dafter-host>/api/public/v1/{workspace_id}
```

يعرض رابط إدارة API في التطبيق قيمة `workspace_id` الخاصة بالحساب. لا يلزم إنشاء نطاق أو خادم خاص. الرابط ليس سرًا، أما مفتاح API فيجب حفظه بسرية.

استخدم الترويسة الأساسية:

```http
Authorization: Bearer dft_live_<secret>
Content-Type: application/json
X-Request-Id: optional-client-reference
```

يدعم الخادم أيضًا `x-api-key` للتوافق. لكل مفتاح مجموعة scopes مستقلة. يُنشأ المفتاح بقيمة عشوائية قوية؛ لا تحفظ قاعدة البيانات قيمته الأصلية، وتُعرض القيمة كاملة مرة واحدة فقط عند إنشائه. الإبطال فوري.

## الصلاحيات المدعومة حاليًا

- `orders.read`, `orders.write`
- `products.read`, `customers.read`
- `shipments.read`, `inventory.read`
- `accounting.read`

أي scope غير معروف يرفضه الخادم. الصلاحيات غير المعروضة في صفحة الإدارة ليست متاحة لمفتاح جديد إلى أن يكتمل endpoint المقابل.

يمكن تحديد `expires_at` عند إنشاء المفتاح بصيغة ISO-8601 مستقبلية. يظهر تاريخ الانتهاء في لوحة الإدارة ولا يعود المفتاح صالحًا بعده. زر **تدوير** ينشئ مفتاحًا بديلًا بنفس البيئة والصلاحيات، ثم يبطل المفتاح القديم؛ القيمة الجديدة تُعرض مرة واحدة فقط.

## المسارات المتاحة

| الطريقة | المسار                  | النطاق            | الوصف                                           |
| ------- | ----------------------- | ----------------- | ----------------------------------------------- |
| GET     | `/health`               | مفتاح صالح        | حالة محدودة للخدمة                              |
| GET     | `/capabilities`         | مفتاح صالح        | المسارات المتاحة                                |
| GET     | `/orders`               | `orders.read`     | قائمة الطلبات                                   |
| GET     | `/orders/{id}`          | `orders.read`     | طلب واحد                                        |
| GET     | `/orders/{id}/tracking` | `orders.read`     | الحالة وسجل تغييرات الطلب                       |
| POST    | `/orders`               | `orders.write`    | إنشاء طلب عبر منطق Dafter المالي/المخزني القائم |
| GET     | `/products`             | `products.read`   | قائمة المنتجات                                  |
| GET     | `/products/{id}`        | `products.read`   | منتج واحد                                       |
| GET     | `/customers`            | `customers.read`  | المستفيدون المصنفون كعملاء                      |
| GET     | `/customers/{id}`       | `customers.read`  | عميل واحد                                       |
| GET     | `/operations`           | `accounting.read` | قائمة العمليات المالية/المخزنية                 |
| GET     | `/ledger`               | `accounting.read` | قيود دفتر المندوبين غير المستبدلة فقط           |
| GET     | `/shipments`            | `shipments.read`  | سجلات التسليم المسجلة                           |
| GET     | `/inventory/movements`  | `inventory.read`  | آثار حركة المخزون                               |

هذه النسخة لا تعرض routes شكلية: أي عملية كتابة غير مذكورة في الجدول تعاد كمسار غير مدعوم بدل إظهار نجاح زائف. `/ledger` يعرض دفتر المندوبين فقط، وليس دفتر أستاذ عامًا. لا تتضمن النسخة بعد CRUD الكامل للفواتير/الحسابات أو جميع endpoints المذكورة في البرومت.

## Pagination والتصفية

تدعم قوائم السجلات `limit` (افتراضي 50، أقصى 200)، `cursor`، `created_from` و`created_to`. الفرز من قائمة آمنة محدودة باستخدام `sort=created_at|id` و`order=asc|desc`. وتدعم المنتجات/العملاء `q`، والمنتجات `is_active`، والطلبات `status`، وسجل المندوبين `agent_id` و`entry_type` بقائمة قيم محددة.

```bash
curl -H 'Authorization: Bearer YOUR_API_KEY' \
  'https://<dafter-host>/api/public/v1/<workspace_id>/orders?limit=50&sort=created_at&order=desc'
```

إذا وُجدت صفحة أخرى، يحتوي `meta.next_cursor` على cursor مبهم. أرسله كما هو في الاستدعاء التالي.

## إنشاء طلب بأمان

يجب إرسال `Idempotency-Key` لكل طلب كتابة. المفتاح مرتبط بمساحة العمل ومفتاح API والعملية. يعيد تكرار الطلب نفسه نتيجة العملية السابقة، بينما يعيد استخدام المفتاح ذاته مع body مختلف خطأ `409 idempotency_conflict`. تحفظ نتيجة المفتاح 24 ساعة؛ بعد ذلك يمكن إعادة استخدامه كعملية جديدة.

```bash
curl -X POST \
  -H 'Authorization: Bearer YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-import-2026-000001' \
  'https://<dafter-host>/api/public/v1/<workspace_id>/orders' \
  -d '{
    "beneficiary_id": "<customer-uuid>",
    "zone_id": "<delivery-zone-uuid>",
    "items": [{"product_id": "<product-uuid>", "quantity": 2}]
  }'
```

تقبل العناصر `product_id`, `variant_id`, `quantity`, `unit_price` و`notes`. إذا لم يُرسل `beneficiary_id` يلزم `customer_name`. تُنفذ العملية عبر دالة قاعدة بيانات واحدة مع معاملة، وتتحقق من ملكية العميل والمنطقة والمنتجات للمستخدم نفسه.

## شكل الردود والأخطاء

كل رد JSON يتضمن `meta.request_id` أو `error.request_id`، ويرجع الخادم `X-Request-Id` و`Cache-Control: no-store`.

```json
{ "data": [], "meta": { "limit": 50, "next_cursor": null, "has_more": false, "request_id": "..." } }
```

أكواد شائعة: `400` لمدخلات غير سليمة، `401` لمفتاح غير صالح، `403` لإيقاف API أو غياب النطاق، `404` لسجل/مسار غير موجود، `409` لتعارض idempotency، `413` لجسم كبير، `422` لفشل التحقق الدلالي، و`503` لخدمة قاعدة البيانات.

الحد الحالي هو 120 طلبًا في الدقيقة لكل مفتاح. تعرض صفحة إعدادات API آخر 100 طلب مع المسار والطريقة والحالة ومدة التنفيذ، ولا تحفظ ترويسات المصادقة أو القيمة الكاملة للمفتاح.

## الأمان

- لا يقرأ أي endpoint بيانات دون مرشح صريح لمالك مساحة العمل.
- تخزن مفاتيح API كـ SHA-256 hash فقط، وتُعرض مرة واحدة عند الإنشاء.
- مفاتيح API والأسرار لا تعاد في settings reads، وسجلات inbound لا تحفظ ترويسات Authorization أو bodies خامًا.
- بيانات الهاتف والعنوان تُحجب عند كتابتها في ملخصات السجلات.
- الوصول إلى جداول إدارة الأسرار والإيديمبوتنسي والـ outbox محصور بالخادم/`service_role`؛ لا يُرسل `service_role` إلى المتصفح.
- إدارة Webhooks متاحة من إعدادات API: إنشاء/إيقاف/تفعيل/حذف وتدوير سر التوقيع، وعرض أحدث التسليمات وإعادة جدولة التسليم الفاشل.
- الأحداث المنشورة حاليًا محدودة بـ`order.created` و`order.updated`؛ لا تُنشأ أحداث لمجرد تعديل حقول الطلب الأخرى غير الحالة أو التسوية أو المرتجعات.
- التوقيع هو HMAC-SHA256 على النص `timestamp.body`، ويُرسل في `X-Dafter-Timestamp` و`X-Dafter-Signature: t=<unix-seconds>,v1=<hex>`. أرسل النظام أيضًا `X-Dafter-Event` و`X-Dafter-Delivery`. يجب على المستهلك مقارنة التوقيع بوقت ثابت والتحقق من حداثة timestamp لمنع إعادة التشغيل. شكل الجسم: `{ id, type, created_at, data }`.
- التسليم وإعادة المحاولة لا يعملان بمجرد إنشاء الجداول: يلزم تشغيل عامل Node موثوق كل دقيقة بالأمر `node scripts/dafter-webhook-dispatcher.mjs`، مثلًا عبر cron. لا يستضيف التطبيق هذا العامل داخل route؛ لذلك يبقى متوافقًا مع إخراج Cloudflare الافتراضي للمشروع. يعالج كل تشغيل حتى 50 سجلًا، مع backoff أسي وحد أقصى 8 محاولات. لا يتبع العامل redirects، ويعيد التحقق من DNS عند كل تسليم، ويربط اتصال HTTPS بعنوان عام مُثبت لتقليل مخاطر SSRF/DNS rebinding.
- يحتاج العامل إلى `SUPABASE_URL` و`SUPABASE_SERVICE_ROLE_KEY` و`API_WEBHOOK_ENCRYPTION_KEY` في بيئة Node الآمنة. خزّن `service_role` ومفتاح التشفير في مخزن أسرار العامل فقط، ولا تضعهما في الواجهة أو المستودع. يمكن تشغيله مثلًا من مجدول يستدعي `cd /path/to/app && node scripts/dafter-webhook-dispatcher.mjs` كل دقيقة بعد تمرير تلك المتغيرات.
- يجب ضبط `API_WEBHOOK_ENCRYPTION_KEY` في خادم التطبيق والعامل بالقيمة نفسها: 32 بايت (64 خانة hex مع بادئة `hex:` أو base64 مع بادئة `base64:` اختيارية). تُستخدم AES-256-GCM لتخزين الأسرار. غياب المفتاح يمنع إنشاء الأسرار أو فك تشفيرها.
- قبل تطبيق migration المستعاد `20261201041852_dafter_public_api_webhooks.sql` في أي بيئة، تحقق من سجل migrations ومخططها الفعلي؛ لا تعِد تطبيقه أعمى في قاعدة الإنتاج.
  هذه النسخة لا تعرض routes شكلية: أي عملية كتابة غير مذكورة في الجدول تعاد كمسار غير مدعوم بدل إظهار نجاح زائف. لا تتضمن هذه المرحلة بعد CRUD الكامل للفواتير/الحسابات ولا جميع endpoints المذكورة في البرومت.
