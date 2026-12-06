# وثيقة تكامل الكتالوج الجغرافي — Dafter → Modrator

**الحالة:** مسودة هندسية للمراجعة، وليست عقدًا مشتركًا معتمدًا.
**الاتجاه:** المحافظات ومناطق التوصيل من Dafter إلى Modrator فقط. مزامنة الطلبات وحالاتها تدفق مستقل ولا يتغير هنا.
**دليل Dafter:** الكود المحلي، فحص Supabase للقراءة، ووثيقة معمارية Modrator المقدمة. لم يُثبت النشر أو إعدادات Vercel أو أي طلب OAuth ناجح.

## 1. نموذج البيانات والملكية

- المصدر الأصلي هو Dafter: `public.governorates` للمحافظات المشتركة، و`public.delivery_zones` لمناطق التوصيل المملوكة للمستخدم عبر `user_id`.
- يحتفظ كل كيان بـUUID Dafter الأصلي، و`name`، و`is_active`، و`sync_version` المنشأ على Dafter، و`updated_at`.
- المنطقة ترتبط بـ`governorates.id` عبر `governorate_id`. تعطيل الكيان يتم بـ`is_active=false` لا بالحذف.
- تبقى RLS قائمة: المستخدم يرى/يعدل مناطقه فقط، وكتابة المحافظات للمسؤول؛ أحداث Outbox والتثبيت لا تُتاح مباشرةً لمستخدم API.
- الإنتاج حاليًا يضم 27 محافظة فعالة و12 منطقة فعالة دون محافظة. لذلك لا يمكن تحميل الكتالوج كاملًا قبل اعتماد الربط يدويًا. لا تُستخدم أسماء الطلبات أو تخمين الاسم وحده لتغيير الإنتاج.

## 2. التحميل الأولي

**المسار المؤكد في كود Dafter:** `GET /api/public/integrations/modrator/delivery-catalog`
**العنوان الكامل:** `https://<DAFTER_PUBLIC_HOST>/api/public/integrations/modrator/delivery-catalog` — المضيف الإنتاجي النهائي غير مثبت من إعدادات Vercel، والـplaceholder ليس عنوانًا قابلًا للاستخدام.
**التفويض:** `Authorization: Bearer <OAuth access token>` مع scope `delivery_catalog:read`.

| المعامل | الافتراضي | الحد |
|---|---:|---|
| `limit` | 100 | عدد صحيح من 1 إلى 200 |
| `offset` | 0 | عدد صحيح غير سالب |

الاستجابة الناجحة من المصدر المحلي هي على النمط الآتي؛ القيم مثال توضيحي وليست بيانات إنتاج أو نتيجة OAuth فعلية. `version` في كود Dafter **رقم JSON** حاليًا:

```json
{
  "schema_version": 1,
  "source": "dafter",
  "complete": true,
  "governorates": [
    {
      "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
      "name": "القاهرة",
      "is_active": true,
      "version": 1,
      "updated_at": "<RFC3339_TIMESTAMP>"
    }
  ],
  "delivery_zones": [
    {
      "delivery_zone_id": "<DAFTER_DELIVERY_ZONE_UUID>",
      "name": "منطقة مثال",
      "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
      "governorate": {
        "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
        "name": "القاهرة",
        "is_active": true,
        "version": 1,
        "updated_at": "<RFC3339_TIMESTAMP>"
      },
      "is_active": true,
      "version": 1,
      "updated_at": "<RFC3339_TIMESTAMP>"
    }
  ],
  "total_delivery_zones": 1,
  "offset": 0,
  "limit": 100,
  "next_offset": null
}
```

الحقول نفسها موجودة في كود القراءة: `schema_version=1`, `source=dafter`, `complete`, `governorates`, `delivery_zones`, `total_delivery_zones`, `offset`, `limit`, `next_offset`. تحتوي المحافظة على UUIDها، وتحتوي المنطقة على UUIDها ومعرف المحافظة وملخص المحافظة.

**أخطاء موثقة في المصدر:** `400 invalid_pagination`؛ `401 invalid_bearer_token`؛ `403 insufficient_scope`؛ `409 governorate_mapping_incomplete` مع `unassigned_delivery_zone_count`؛ `503 catalog_unavailable`. جميع الاستجابات تضبط `Cache-Control: no-store`.

**حدود الاتساق:** القراءة تستخدم `limit/offset` وترتيب UUID ثابت للمناطق و`total` لحظيًا، ولا يظهر في الكود cursor أو snapshot token يثبت لقطة واحدة عبر الصفحات. التعديل أثناء التصفح قد يغير المجموع أو يسبب تخطي/تكرار. يلزم إما إيقاف التغييرات أثناء الاستيراد، أو اعتماد آلية snapshot/cursor مشتركة إذا كان ذلك شرطًا تشغيليًا.

## 3. تحديثات الكتالوج اللاحقة

الحدثان المقصودان: `governorate.upsert` و`delivery_zone.upsert`. لا يوجد حدث حذف مستقل في العقد المعروض؛ التعطيل يُرسل كـ`is_active=false` مع إصدار أحدث. يتضمن كل حدث `event_type`, `installation_id`, `event_id`, `idempotency_key` ولقطة الكيان. معرفات المنطقة والمحافظة هي UUIDs المصدر.

نماذج الغلاف المقترح (غير فعلي):

```json
{
  "event_type": "governorate.upsert",
  "installation_id": "<MODRATOR_WORKSPACE_INSTALLATION_UUID>",
  "event_id": "<DAFTER_OUTBOX_EVENT_UUID>",
  "idempotency_key": "modrator:governorate:<GOVERNORATE_UUID>:<VERSION>",
  "governorate": {
    "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
    "name": "القاهرة",
    "is_active": true,
    "version": 2,
    "updated_at": "<RFC3339_TIMESTAMP>"
  }
}
```

```json
{
  "event_type": "delivery_zone.upsert",
  "installation_id": "<MODRATOR_WORKSPACE_INSTALLATION_UUID>",
  "event_id": "<DAFTER_OUTBOX_EVENT_UUID>",
  "idempotency_key": "modrator:delivery-zone:<ZONE_UUID>:z<VERSION>:g<GOV_VERSION>",
  "delivery_zone": {
    "delivery_zone_id": "<DAFTER_ZONE_UUID>",
    "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
    "name": "منطقة مثال",
    "is_active": true,
    "version": 2,
    "updated_at": "<RFC3339_TIMESTAMP>",
    "governorate": {
      "governorate_id": "<DAFTER_GOVERNORATE_UUID>",
      "name": "القاهرة",
      "is_active": true,
      "version": 3,
      "updated_at": "<RFC3339_TIMESTAMP>"
    }
  }
}
```

طبقة Dafter المحلية تحسب المفتاح بالشكل `modrator:governorate:<id>:<version>` وللمنطقة `modrator:delivery-zone:<zone_id>:z<zone_version>:g<governorate_version>`. يجب أن يطابق Header `idempotency-key` قيمة Payload حرفيًا. الـMigration المحلية المقترحة تضيف معرف المحافظة أعلى `delivery_zone` عند إدراج Outbox؛ المصدر السابق كان يضم المحافظة فقط ككائن متداخل.

## 4. HTTP وHMAC وACK

- **طريقة الإرسال:** `POST`، `Content-Type: application/json`.
- **مسار الاستقبال المذكور في وثيقة Modrator:** `/api/public/integrations/dafter/delivery-catalog-webhook/`.
- **عنوان Modrator الكامل:** غير معروف/غير معتمد في الأدلة المتاحة؛ لا تستخدم `https://modrator.vercel.app` الوارد في وثيقة Dafter القديمة. يلزم من فريق Modrator تسليم الـHost النهائي وتفعيل `DAFTER_DELIVERY_CATALOG_WEBHOOK_ENABLED=true` في بيئته.
- **Headers في مصدر Dafter:** `x-modrator-signature: sha256=<lowercase hex>` و`idempotency-key: <same payload value>`.
- **التوقيع:** HMAC-SHA256 على بايتات النص UTF-8 لجسم JSON المرسل نفسه، دون إعادة تسلسل بعد التوقيع. Dafter يقرأ سر التكامل من `MODRATOR_WEBHOOK_SECRET`؛ لا تعرض السر أو تنقله في هذه الوثيقة. إعداد العنوان المنفصل يقرأ `MODRATOR_DELIVERY_CATALOG_WEBHOOK_URL`. لم يظهر اسم العنوان في قائمة أسرار Vault المفحوصة؛ إعداد البيئة الخارجية لم يُفحص.
- **ACK وفق وثيقة Modrator:** 2xx ناجح يتضمن `accepted:true`؛ والتكرار يجب أن يكون ACK واضحًا. وثيقة Modrator تعامل 409 `stale_version` كقبول نهائي عند `accepted:true` و`applied:false`. كود Dafter المعدل يقبل هذه الحالة فقط، ويعد 2xx من دون `accepted:true` فشلًا.
- الأخطاء المؤقتة المرشحة لإعادة المحاولة: 408/425/429 و5xx أو فشل النقل. أخطاء 4xx التعاقدية/الصلاحيات دائمة حتى معالجة السبب؛ حد Dafter الحالي عشر محاولات، بفواصل 1 و5 و15 دقيقة، وبعدها يتطلب الحدث إعادة معالجة يدوية. يلزم اعتماد السياسة من الطرفين.

## 5. OAuth وInstallation

Dafter يتطلب `delivery_catalog:read` ويحفظ `installation_id` الذي يصدره Modrator ويربطه بمالك Dafter وعميل OAuth. سجل Supabase يحتوي خمس سجلات OAuth نشطة باسم `Modrator`، تسمح كل منها بالنطاق `delivery_catalog:read user:profile`، مع مجموعتي Redirect URI مختلفتين؛ لم يُعرض أي Client ID أو سر. يجب اختيار التسجيل المرجعي لتجنب تثبيت Workspace عبر إعداد غير مقصود.

وثيقة Modrator الحالية تفيد بأن اتصالها الحالي مع Dafter يحمل `user:profile` فقط؛ يلزم إعادة التفويض بمنح `delivery_catalog:read`. لا يوجد Installation نشط في Dafter الإنتاجي. نقاط OAuth الكاملة تعتمد إعدادات المزود؛ يجب تبادل Discovery/Authorization/Token/Userinfo/Revoke URLs الفعلية ومطابقة Redirect URI قبل الاختبار، ولا تُخمن من اسم المضيف.

## 6. نقاط القرار المطلوبة من الطرفين

| النقطة | وضع Dafter | ما تعرضه وثيقة Modrator | القرار/الأثر |
|---|---|---|---|
| نوع `version` | Number JSON | الأمثلة تعرض نصًا مثل `"1"` | تثبيت النوع في Parser وPayload؛ يلزم اختبار قبول الطرفين |
| ACK الناجح | يتطلب `accepted:true` | 2xx مع `accepted:true` | تأكيد شكل ACK للتكرار وحقول `duplicate/applied` |
| `409 stale_version` | يقبل فقط `accepted:true, reason=stale_version` | تقول الوثيقة إن الحدث القديم يُقر ولا يطبق | تأكيد الصيغة النهائية وكونها نهائية دون إعادة محاولة |
| المحافظة/المنطقة والترتيب | المفتاح يحمل نسختي المنطقة والمحافظة؛ لقطة المنطقة تحمل المحافظة | وثيقة Modrator تتوقع تطابق المعرّف العلوي والمتداخل | تحديد السلوك إذا وصلت المنطقة قبل المحافظة أو وصل إصدار محافظة أقدم |
| Idempotency | مفتاح ثابت لكل كيان/نسخة ويعاد مع الطلب | Idempotency لكل Installation موصوفة في Modrator | تحديد تعارض نفس المفتاح مع Payload مختلف ومدة الاحتفاظ |
| HMAC | Header `x-modrator-signature` والجسم الخام | تقبل وثيقة Modrator الاسم والصيغة نفسيهما | اعتماد ذلك، وتحديد هل secret منفصل للكتالوج أم مشترك |
| عنوان/بوابة الاستقبال | URL يُقرأ من إعداد منفصل؛ غير مثبت | المسار معروف والبوابة مغلقة ما لم تُفعّل | تزويد Host النهائي، تفعيل بوابة الاختبار ثم الإنتاج |
| Pagination | offset/limit حتى 200، لا snapshot token | Modrator يطلب 100 ويحدّ أقصى 20 صفحة و1MB/15s | اعتماد حجم/عدد الصفحات والتعامل مع التغييرات أثناء التحميل |
| OAuth/Installation | 5 سجلات عميل محتملة، ولا Installation فعلي | الوثيقة تتطلب scope وتثبيتًا نشطًا | تعيين Client/Redirect URI المرجعي وإتمام موافقة حقيقية |

## 7. استقلال الطلبات والتشغيل

تبقى مزامنة الطلبات وحالاتها على مساراتها الحالية ولا تُحوّل إلى تدفق الكتالوج. يستخدم Dispatcher نوع الحدث لتوجيه الكتالوج إلى عنوان مستقل عن Webhook الطلبات، لكن السر المسجل في إعداد Dafter الحالي مشترك؛ حسم فصل الأسرار قرار أمني مشترك. لا يُرسل طلب اختبار إلى إنتاج Modrator قبل إعداد Sandbox المشترك.

## 8. نتائج الفحص وحدود هذه الوثيقة

طلب GET بلا Bearer أعاد 401، وهذا لا يثبت التفويض الصحيح. لا عنوان Dafter الإنتاجي الكامل أو قيمة Vercel، ولا قيمة `DAFTER_DELIVERY_CATALOG_URL` أو بوابة الاستقبال أو `MODRATOR_PUBLIC_BASE_URL` مثبتة. لا يوجد Installation نشط ولا اختبار Sandbox أو إثبات Dispatcher مجدول. Migration الـclaim الذري موجودة محليًا فقط، وسجل Migration الجغرافية غير موحد بين المستودع والإنتاج. لذا فهذه وثيقة جاهزة للمراجعة والتفاوض، **وليست إعلانًا عن جاهزية تشغيلية أو موافقة Modrator**.
