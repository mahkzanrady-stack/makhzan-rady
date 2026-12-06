# 4. تقرير التنفيذ الفعلي في Dafter

## الحالة العامة

أُنجزت إصلاحات برمجية محلية محددة في جانب كتالوج المحافظات ومناطق التوصيل. جميعها غير ملتزمة وغير منشورة. لم تُنفذ أي كتابة على Supabase الإنتاجي، ولم تُرسل أي أحداث، ولم تُنشأ Installation، ولم يتغير كود أو قاعدة Modrator. لا تشمل هذه المهمة تغيير مزامنة الطلبات أو حالات الطلب.

## تغييرات المصدر

### `src/lib/integrations/modrator-delivery-contract.ts`

- بناء غلاف الحدث مع `event_type` و`installation_id` و`event_id` و`idempotency_key`.
- التحقق من أن إصدار المحافظة والمنطقة عدد صحيح آمن موجب لا يتجاوز `2,147,483,647`.
- لحدث المنطقة، اشتراط `delivery_zone.governorate_id` ومطابقته لـ`delivery_zone.governorate.governorate_id`؛ رفض التباين بدل إرسال بيانات ملتبسة.
- إقرار 2xx فقط عند `accepted: true`، وقبول 409 فقط عندما يكون ACK صريحًا `accepted: true` و`reason: stale_version` كما تصف وثيقة Modrator.
- تصنيف أخطاء النقل و408/425/429/5xx لإعادة المحاولة، وتصنيف أخطاء 4xx والعقد/ACK غير الصحيح كدائمة. لا يُعاد تلقائيًا غياب Installation النشط.
- Backoff محدد 1 ثم 5 ثم 15 دقيقة وحد أقصى 10 محاولات للكتالوج.

### `src/lib/integrations/modrator-dispatcher.server.ts`

- توجيه أحداث الكتالوج إلى إعداد URL منفصل عن Webhook الطلبات؛ لم يتغير Payload أو سلوك ACK الخاص بأحداث الطلبات.
- التحقق من HTTPS وعدم السماح بمعلومات دخول ضمن URL، ومهلة 15 ثانية لطلب الكتالوج.
- البحث عن تثبيتات نشطة ورموز غير ملغاة ذات صلاحية كتالوج قبل الإرسال. فشل أحد المستلمين يعيد الحدث لاحقًا باستخدام مفتاح Idempotency نفسه؛ لذلك يمكن أن تصل إعادة المحاولة إلى تثبيت سبق أن أقر الحدث.
- استخدام RPC للـclaim، وتحديث النتيجة فقط عندما يطابق `claim_token` وحالة `processing`، حتى لا يكتب عامل قديم فوق استلام أحدث.
- تقليم تفاصيل الفشل المخزنة إلى رموز آمنة وعدم تسجيل أسرار أو نص Payload.

### `src/lib/integrations/modrator-delivery-contract.test.ts`

أضيفت اختبارات للتحقق من معرفات UUID، والمطابقة بين معرف المحافظة الأعلى والداخلي، وحدود الإصدار، وACK و409، وHMAC على الجسم الخام، وتصنيف الفشل، وسياسة backoff.

## Migration المقترحة — غير مطبقة

`supabase/migrations/20261206200000_modrator_outbox_atomic_claim.sql` تقترح:

- إضافة `claim_token` وفهارس انتقائية لأحداث Modrator.
- إضافة Trigger يملأ `delivery_zone.governorate_id` من سجل المنطقة وقت إدراج Outbox، لإكمال الحقل الذي تتطلبه وثيقة Modrator.
- إضافة RPC `claim_modrator_outbox_events` تستخدم `FOR UPDATE SKIP LOCKED`، وترفع المحاولات وتمنح رمز claim؛ تستعيد `processing` الأقدم من 15 دقيقة.
- حصر تنفيذ RPC في `service_role`، مع إلغاء المنح العامة.

هذه Migration لم تُطبّق ولم تُختبر ضد الإنتاج. لا يجوز استنتاج وجود RPC أو Trigger من وجود الملف. كما يجب أولًا توحيد سجل Migration الجغرافية المختلف الإصدار بين Git وSupabase. سجل الإنتاج لا يعرض حاليًا RPC claim بالاسم المطلوب.

## بيانات Mapping والإنتاج

لم تُعدل المناطق الـ12. ما زالت `governorate_id` فارغة؛ لا يتضمن هذا التنفيذ اعتمادًا ضمنيًا لأي من المرشحات الموجودة في تقرير Mapping. لم تتغير UUIDs أو ملكية `user_id` أو RLS أو القيود، ولم يتغير `sync_version`/`updated_at` الإنتاجيان.

## حالة Git

الملفات المعدلة: ثلاثة ملفات TypeScript/اختبار، وملف Migration جديد غير متتبع. أظهر `git diff --check` عدم وجود whitespace errors. لا commit أو push أو deployment. يلزم مراجعة diff النهائي قبل أي التزام أو نشر.
