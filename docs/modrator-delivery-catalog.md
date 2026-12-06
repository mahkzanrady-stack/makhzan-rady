# Dafter → Modrator: مزامنة المحافظات ومناطق التوصيل

## الملكية والاتجاه

Dafter هو المصدر المعتمد. المحافظات قائمة مشتركة في Dafter، ومناطق التوصيل خاصة بمستخدم Dafter وترتبط بمحافظة. المزامنة أحادية الاتجاه: Dafter → Modrator للكتالوج؛ لا يستطيع Modrator تعديل بيانات Dafter الأصلية. مزامنة الطلبات تبقى مسارًا منفصلًا من Modrator إلى Dafter، وتشمل بيانات العميل النصية مثل المحافظة والمدينة والعنوان التفصيلي.

## ربط مساحة العمل عبر OAuth

لكل Workspace في Modrator معرّف UUID ثابت يصدره Modrator ويُمرر في معامل `installation_id` بطلب OAuth إلى `/oauth/authorize` مع scope `delivery_catalog:read`. تعرض شاشة الموافقة المعرف كاملًا. عند الموافقة يسجل Dafter المعرف ذريًا عبر RPC ويربطه بمالك Dafter وOAuth client المسمى Modrator، ثم يحفظه في authorization code وaccess/refresh tokens. قاعدة البيانات تمنع إعادة استعمال UUID بواسطة مستخدم أو client آخر، ويحتفظ تدوير refresh token بالربط. نقطة القراءة لا تقبل scope الكتالوج إلا إذا كان الرمز مرتبطًا بتثبيت نشط مطابق للمستخدم والعميل.

## API للمزامنة الأولية

```http
GET /api/public/integrations/modrator/delivery-catalog?limit=100&offset=0
Authorization: Bearer <OAuth access token>
```

الحد من 1 إلى 200. الاستجابة تضم المحافظات ومناطق المستخدم المرتبط بالرمز فقط، وتحافظ على UUIDs الأصلية، و`is_active` و`version` و`updated_at`. تحوي كل منطقة `governorate_id` وملخص المحافظة. لا يدخل عنوان العميل ضمن كتالوج المناطق.

إذا وجدت مناطق قديمة غير مرتبطة بمحافظة، يعيد المسار `409 governorate_mapping_incomplete` مع عددها؛ لا تُخمن أي علاقة. حاليًا هناك 12 منطقة غير مرتبطة، لذلك تبقى المزامنة الأولية للمناطق محجوبة إلى أن يعتمد المستخدم خريطتها. بعد الاعتماد تعاد الصفحات حتى `next_offset: null` و`complete: true`.

## Webhook للأحداث اللاحقة

عنوان Modrator الفعلي:

`https://modrator.vercel.app/api/public/integrations/dafter/delivery-catalog-webhook`

يحفظ العنوان في Vault منفصل باسم `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL`. لا يتغير عنوان أحداث الطلبات `MODRATOR_WEBHOOK_URL`. يستخدم التوقيع الحالي `MODRATOR_WEBHOOK_SECRET` على نص UTF-8 الدقيق لجسم JSON، ويُرسل كـ `x-modrator-signature: sha256=<hex>` مع `idempotency-key` مطابق تمامًا لقيمته في الجسم.

الأحداث المدعومة: `governorate.upsert` و`delivery_zone.upsert`. يحوي كل حدث `event_type`, `installation_id`, `event_id`, `idempotency_key`، ولقطة الكيان مع UUID الأصلي و`version` و`updated_at`. لقطة المنطقة تضم المحافظة التابعة كاملة. أحداث المحافظات العامة تتفرع إلى كل تثبيت Modrator نشط ذي تفويض صالح؛ أحداث المناطق تذهب فقط إلى تثبيتات مالك المنطقة. لا يغيّر ذلك وجهة أو جسم Webhook الطلبات.

صيغة المفتاح: `modrator:governorate:<governorate_id>:<version>`، وللمنطقة `modrator:delivery-zone:<delivery_zone_id>:z<zone_version>:g<governorate_version>`. يثبت المفتاح عند إعادة المحاولة ويتغير بزيادة الإصدار. قاعدة البيانات تمنع تجاوز `2147483647` بدل تقريب/فقدان دقة `bigint` عند إرساله إلى `integer` لدى Modrator.

يُقر الحدث فقط عند وجود `accepted: true` في استجابة 2xx. تقبل حالة 409 فقط إن أعادت `{ "accepted": true, "reason": "stale_version" }`؛ بقية حالات 409، والردود غير الصريحة، والأخطاء المؤقتة تسجل فشلًا وتدخل مسار إعادة المحاولة. تظل الأحداث المعطلة موجودة وترسل `is_active: false`.

## Outbox وإعادة المحاولة

يعاد استخدام `integration_outbox_events` وDispatcher القائم. تحفظ حالة الإرسال، المحاولات، آخر خطأ ووقت المحاولة التالية. التأخير الحالي 1 ثم 5 ثم 15 دقيقة. عند فشل أي تثبيت مستهدف، يعاد إرسال الحدث؛ تثبيتات استقبلته سابقًا تتعامل معه بمفتاح عدم التكرار نفسه. يحتاج التشغيل الدوري إلى استدعاء Dispatcher من بيئة النشر.

## توافق الطلبات القديمة

تبقى أحداث الحالة والطلبات القائمة بلا `delivery_zone_id` مقبولة. عند تحديث طلب موجود بلا هذا الحقل، يحتفظ Dafter بالمنطقة الموجودة ولا يستنتج منطقة من اسم المدينة أو العنوان. إنشاء طلب جديد يتطلب معرف منطقة صحيحًا تابعًا للمستخدم؛ إذا غاب الحقل يعاد `delivery_zone_id_required_for_new_order` بدل تعيين منطقة افتراضية أو غير صحيحة. عند وجود المعرف يتحقق Dafter من ملكيته قبل ربطه بالطلب.

## حالة التشغيل والاختبار

Migration إضافة ربط التثبيت مطبقة على Supabase. التحقق الحي وجد 27 محافظة و12 منطقة غير مرتبطة، وتأكد وجود جدول التثبيت وحقول OAuth وقيود int32. الاختبارات البرمجية تتحقق من HMAC على الجسم الخام، وثبات UUID وinstallation_id، ومفتاح idempotency، وحدود الإصدار، ودلالات 409. لم يُرسل أي Webhook حي ولم يثبت وصول Workspace؛ يلزم أولًا تزويد Dafter بـ `installation_id` الفعلي لكل Workspace ومسار بدء OAuth، واعتماد خريطة المناطق الاثنتي عشرة، وإعداد اتصال الاختبار المتفق عليه.
