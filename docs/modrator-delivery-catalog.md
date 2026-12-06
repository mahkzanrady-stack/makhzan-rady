# Dafter → Modrator: المحافظات ومناطق التوصيل

## المصدر والاتجاه

Dafter هو المصدر المعتمد. المحافظات مشتركة في Dafter، ومناطق التوصيل تخص حساب التاجر وترتبط بمحافظة واحدة. المزامنة أحادية الاتجاه: لا توجد كتابة عكسية من Modrator إلى المحافظات أو المناطق في Dafter. تظل مزامنة الطلبات مسارًا منفصلًا من Modrator إلى Dafter، وتستقبل كامل بيانات العميل مثل المحافظة والمدينة والعنوان التفصيلي.

## OAuth وAPI القراءة

يطلب Modrator النطاق `delivery_catalog:read` بالإضافة إلى `user:profile` عند الحاجة لمعلومات الحساب. نقطة القراءة:

```http
GET /api/public/integrations/modrator/delivery-catalog?limit=100&offset=0
Authorization: Bearer <OAuth access token>
```

الحد بين 1 و200 سجل لكل صفحة. الاستجابة تضم قائمة المحافظات وسجلات مناطق الحساب المرتبط بالرمز فقط، مرتبة حسب UUID ثابت من Dafter. لكل عنصر: `governorate_id` أو `delivery_zone_id`، `name`، `is_active`، `version`، و`updated_at`. عناصر المنطقة تتضمن `governorate_id` وملخص المحافظة. لا تتضمن مزامنة الكتالوج المدينة أو عنوان العميل.

إذا بقيت مناطق قديمة بلا محافظة معتمدة، يعيد المسار `409 governorate_mapping_incomplete` مع عدد المناطق غير المعيّنة وقائمة المحافظات. لا تُخمن Dafter علاقة محافظة اعتمادًا على اسم المنطقة. يجب تعيين المحافظة يدويًا من واجهة مناطق الشحن قبل استكمال مزامنة المناطق. بعد ذلك تعاد الصفحات حتى `next_offset: null` و`complete: true`.

## Webhook للأحداث اللاحقة

يوجه Dispatcher أحداث الجغرافيا إلى عنوان Vault مستقل اسمه `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL`، بينما تبقى أحداث الطلبات على `MODRATOR_WEBHOOK_URL`. يستخدم المساران `MODRATOR_WEBHOOK_SECRET` الحالي للتوقيع المتوافق مع التكامل:

```http
POST <MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL>
Content-Type: application/json
X-Modrator-Signature: sha256=<HMAC-SHA256 للبايتات الدقيقة لجسم الطلب>
Idempotency-Key: <قيمة فريدة ثابتة لإصدار الكيان>
```

أحداث الجغرافيا هي `governorate.upsert` و`delivery_zone.upsert`. يحوي الجسم `event_id` و`idempotency_key`، ولقطة الكيان مع المعرف الأصلي من Dafter، والحالة، و`version` و`updated_at`. لقطة المنطقة تتضمن معرف المحافظة واسمها وإصدارها. لا يحذف التعطيل السجل؛ يستقبل Modrator `is_active: false` ويحفظه. يجب أن يتجاهل المستقبِل إصدارًا أقدم من أعلى إصدار مخزن لنفس UUID، ويعامل إعادة الحدث بالمفتاح نفسه على أنها تكرار آمن.

## Outbox وإعادة المحاولة

تعاد الاستفادة من `integration_outbox_events` وDispatcher الحالي. كل تعديل ينتج مفتاح idempotency مشتقًا من UUID وإصدار الكيان، وتُحفظ حالة المحاولة وسبب الفشل ووقت المحاولة التالية. سياسة التأخير الحالية 1 ثم 5 ثم 15 دقيقة. إعادة المحاولة تتطلب استدعاء مسار Dispatcher مجددًا بعد حلول `next_attempt_at`؛ التشغيل الدوري المستقل يحتاج نقطة تشغيل مجدولة في بيئة النشر، ولا يفعّل هذا التغيير اتصالًا حيًا أو مهمة مجدولة.

## التهيئة الأولية

يستخدم الربط الأول OAuth ثم يسحب كامل الكتالوج عبر صفحات API مع الاحتفاظ بمعرفات Dafter كما هي. بعدها يتعامل Modrator مع Webhooks التزايدية. لا تُجرى أي مزامنة حيّة تلقائية عند تطبيق قاعدة البيانات أو تشغيل البناء، ويلزم تجهيز `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL` والتوافق على عقد الاستقبال لدى Modrator قبل إرسال حدث حي.
