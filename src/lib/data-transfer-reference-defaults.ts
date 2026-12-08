export type TransferReferenceSide = "ours" | "other";

export type TransferReferenceDefault = {
  section_id: "ours";
  item_index: number;
  side: "ours";
  content: string;
};

/**
 * هندسة موثقة من التنفيذ الحالي، وليست بذوراً لقاعدة البيانات.
 * لا تُرسل هذه القيم للحفظ إلا بعد تعديل المستخدم للخانة.
 */
export const DATA_TRANSFER_REFERENCE_DEFAULTS = [
  {
    section_id: "ours",
    item_index: 1,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. التطبيق واجهة React/TypeScript مبنية على TanStack Start، وتستخدم Supabase للمصادقة وPostgres؛ إعداد البناء في package.json وvite.config.ts يدعم Nitro مع Cloudflare افتراضياً وVercel عند ضبط بيئته. توجد واجهات OAuth وModrator الخادمية، وتحتاج عمليات الخادم إلى إعدادات Supabase ومفتاح service role، بينما تعتمد وظائف الربط على أسرار Vault/البيئة. مشغلات Postgres تسجل بعض التغييرات في integration_outbox_events، لكن لا يوجد عامل إرسال أو مجدول دوري في المستودع؛ الإرسال متاح عبر POST /api/public/integrations/modrator/dispatch ويُستدعى أيضاً بعد بعض عمليات الواجهة. النتيجة أن التطبيق يعمل كخدمة ويب تعتمد على Supabase وإعداد الاستضافة، وقد تبقى أحداث الصندوق معلقة دون استدعاء التصريف؛ التشغيل الخلفي المستقل متطلب مستقبلي.",
  },
  {
    section_id: "ours",
    item_index: 2,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. تُقرأ أسرار OAuth والويب هوك ومفاتيح التشفير من بيئة الخادم أو Supabase Vault عبر get_oauth_vault_secrets المسموح لـservice_role فقط؛ القيم المقروءة تخزن مؤقتاً 30 ثانية. تُشفّر رموز اتصال Modrator في oauth_user_connection_secrets بخوارزمية Web Crypto AES-GCM، بمفتاح 32 بايت ممثل بـ64 خانة hex، وIV عشوائي 12 بايت ووسم مصادقة 128 بت؛ لكل سجل رقم إصدار مفتاح. أما client_secret ورموز OAuth الصادرة وأكواد التفويض فيُخزّن لها SHA-256 hash لا النص الخام. جداول الأسرار محمية بـRLS ولا تمنح authenticated وصولاً مباشراً. توجد أداة تدوير مفاتيح يدوية للمشرف، وليست تدويراً تلقائياً؛ غياب مفتاح إصدار قديم يمنع فك الرموز، وقائمة الأسرار تقبل إصدارات V1–V5 فقط.",
  },
  {
    section_id: "ours",
    item_index: 3,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. فعّلت الترحيلات RLS على جداول OAuth والاتصالات والأسرار، وتقتصر قراءة/تحديث oauth_user_connections على مالك user_id؛ تُسحب المنح المباشرة عن anon وauthenticated لجداول الرموز والأكواد والأسرار، ويُحصر الوصول إليها في service_role. جدول integration_outbox_events وتثبيتات Modrator محجوبان كذلك عن الأدوار العامة والمصادق عليها. إنشاء عميل OAuth وتدوير مفاتيح المستخدم محميان بوسيط is_admin، والتحقق من endpoint يستخدم عميل الخدمة الخادمي. المحافظات قابلة للقراءة للمستخدم المصادق، والكتابة مقيدة بسياسة is_admin. القيود قائمة في supabase/migrations/20261205161427_oauth_bidirectional_system.sql و20261206031500_modrator_sync_foundation.sql؛ لا توجد اختبارات آلية لسياسات RLS والمنح، وتحديث الاتصال ممنوح على مستوى الصف دون تقييد أعمدته، لذا يلزم اختبار صلاحيات قاعدة البيانات.",
  },
  {
    section_id: "ours",
    item_index: 4,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. الاختبارات الوحدوية الموجودة في src/lib/oauth.test.ts تغطي SHA-256 وPKCE ومقارنة الرموز والتشفير AES-GCM وبعض إعدادات عنوان المصدر. ويغطي src/lib/integrations/modrator-delivery-contract.test.ts إنشاء غلاف كتالوج المحافظات/المناطق، ومفاتيح idempotency، مجال الإصدارات، قواعد الإقرار وتوقيع HMAC للبايتات UTF-8. لا توجد اختبارات مباشرة لمسارات HTTP الواردة أو الصادرة، ولا لتدفق OAuth كاملاً، أو سياسات RLS، أو معاملات قاعدة البيانات، أو إعادة المحاولة والتزامن. أمر الاختبار المعرّف هو vitest run في package.json. لذلك تثبت الاختبارات بعض وظائف التشفير والعقد فقط ولا تمثل حزمة قبول أو أمن متكاملة؛ يلزم توسيعها قبل اعتبار جاهزية الربط مثبتة آلياً.",
  },
  {
    section_id: "ours",
    item_index: 5,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. قاعدة Supabase/Postgres هي مصدر بيانات Dafter التشغيلي: الطلبات في orders وبنودها في order_items، والعملاء والتجار في beneficiaries مع kind، والمنتجات ومتغيراتها في products وproduct_variants، ومناطق التوصيل في delivery_zones والمحافظات المشتركة في governorates. مفاتيح الربط الخارجية الاختيارية هي orders.modrator_order_id وbeneficiaries.modrator_merchant_id وproducts.modrator_product_id وproduct_variants.modrator_variant_id؛ وتوجد فهارس تفرد بحسب user_id. الطلب الوارد يطابق العميل بالهاتف والمنتج بالمعرف الخارجي ثم الاسم، لذلك مطابقة الاسم احتياطية وغير مضمونة التفرد. Dafter يرسل كتالوج المحافظات والمناطق إلى Modrator، ويستقبل الطلبات منه؛ لا توجد مزامنة كاملة لباقي الكيانات أو تعريف مصدر حقيقة موحد قابل للتهيئة. بعض مناطق التوصيل القديمة بلا governorate_id لا تدخل كتالوج التصدير حتى إسنادها.",
  },
  {
    section_id: "ours",
    item_index: 6,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يوفر GET /api/public/integrations/modrator/delivery-catalog كتالوج المحافظات ومناطق المستخدم بعد التحقق من Bearer OAuth بنطاق delivery_catalog:read وربط installation النشطة. يتضمن كل سجل UUID واسمًا وحالة تفعيل وإصدار sync_version وupdated_at؛ تُجزّأ المناطق مع offset وحد أقصى 200، وتوضح complete وnext_offset اكتمال القراءة. كما تلتقط مشغلات governorates وdelivery_zones لقطات JSONB للأحداث وتضمّن لقطة المحافظة في حدث المنطقة. ترحيل المحافظات يزرع البيانات قبل إنشاء مشغل الإدراج، فلا تُنشئ عملية البذر الأولية أحداث outbox تلقائياً. ويرفض مسار الكتالوج مناطق المستخدم التي لم تربط بمحافظة. هذا استخراج للكتالوج فقط، لا تصدير شامل للطلبات أو البيانات التاريخية، ولا يوجد مسار نسخ/استعادة عام.",
  },
  {
    section_id: "ours",
    item_index: 7,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. غلاف أحداث الكتالوج في src/lib/integrations/modrator-delivery-contract.ts يضيف event_type وinstallation_id وevent_id وidempotency_key، ويتحقق من أن sync_version رقم صحيح موجب لا يتجاوز int32؛ مفتاح المحافظة يعتمد UUID وإصدارها، ومفتاح المنطقة يضم إصدار المنطقة والمحافظة. أحداث الحالة الصادرة تضيف event_type وevent_id ومفتاح التكرار إلى payload قبل توقيع الجسم. الطلب الوارد يتحقق من أسماء الأنواع والحقول المطلوبة، لكنه لا يعالج event_id أو idempotency_key واردين ولا يقارن occurred_at أو إصداراً/ترتيباً؛ التفرد عند الإنشاء يعتمد modrator_order_id لكل مستخدم. schema_version=1 موجود في استجابة كتالوج القراءة فقط، ولا يوجد إصدار موحد لعقد أحداث الطلب. اختبارات العقد الحالية تخص الكتالوج ولا تغطي كامل طلبات JSON الواردة.",
  },
  {
    section_id: "ours",
    item_index: 8,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يعالج src/lib/integrations/modrator-orders.server.ts حمولة الطلب الوارد: يطابق العميل بالهاتف داخل user_id، والتاجر بمعرف Modrator أو الهاتف/الاسم، والمنتج بمعرفه الخارجي ثم الاسم؛ وإذا غاب المنتج ينشئه باحتياطي مخزون صفر، كما يربط المتغير إن عُرف. تُحفظ البنود والأسعار والتكلفة والشحن والإجمالي الفرعي في جداول Dafter، وتُستمد unit_cost من cost_price الوارد ثم purchase_price للمنتج. لا يُستخدم total_cod_amount في التخزين. تعديل البيانات المالية مسموح فقط للطلبين new وpostponed؛ الطلب المقفل يسجل ملاحظة، وأحداث status_changed لا تطبق الحالة الواردة. مطابقة الاسم قد تختار منتجاً غير مقصود، ولا توجد معالجة موحدة لترجمة كل حالات Modrator إلى حالات Dafter، لذلك التحويل الحالي محدود بالعقد المنفذ.",
  },
  {
    section_id: "ours",
    item_index: 9,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يستقبل POST /api/public/integrations/modrator/orders جسم JSON لا يتجاوز مليون حرف، ويتحقق من HMAC-SHA256 في x-modrator-signature على النص الخام، ثم من Bearer OAuth غير منتهٍ وغير ملغى بعميل Modrator ونطاق user:profile. يتحقق من أنواع الأحداث والعميل والبنود والأسعار والمنطقة، ثم ينشئ/يحدّث beneficiaries وproducts وorders وorder_items. يحتاج الطلب الجديد UUID منطقة يملكها المستخدم؛ تحديثات الطلبات المالية تقبل new/postponed فقط، والإلغاء محدود بحالات محددة، أما تحديث الحالة العادي فيرجع بتحذير دون تطبيقه. قد تكون تغييرات السجلات متعددة طلبات REST وليست معاملة واحدة؛ لا توجد اختبارات مسار مباشرة. endpoint الكتالوج الوارد منفصل ويخدم GET، وليس webhook إدخال.",
  },
  {
    section_id: "ours",
    item_index: 10,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. تعتمد جداول الأعمال على user_id وسياسات RLS لعزل سجلات المستخدم. يربط dafter_modrator_installations كل installation خارجية بمستخدم وعميل OAuth، وتفرض مفاتيح أجنبية تطابق installation_id/user_id/client_id في الأكواد والرموز؛ كما يتحقق مسار كتالوج المناطق من installation نشطة ويقصر المناطق على user_id. لكن عزل الكتالوج لا ينشئ نسخة بيانات مختلفة لكل installation؛ installations التابعة للمستخدم ترى كتالوجه نفسه. مسار استيراد الطلبات يستخرج user_id من الرمز ويتحقق من عميل Modrator والنطاق، لكنه لا يقرأ installation_id. لا يظهر نموذج عضوية فرق أو tenant مستقل. لذا العزل الحالي أساسه المستخدم، مع ربط installation في كتالوج القراءة، وليس عزلاً كاملاً على مستوى مساحة العمل أو كل سجل تثبيت.",
  },
  {
    section_id: "ours",
    item_index: 11,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. توجد طبقة OAuth عامة نسبياً لإصدار الرموز والنطاقات، لكن مسارات التكامل وعقوده مخصصة لـModrator: provider مقيد بالقيمة modrator في الاتصالات والصندوق، وdispatcher يختار عناوين ويب هوك مسماة لأنواع order.* وgovernorate.upsert وdelivery_zone.upsert. نطاق delivery_catalog:read يتطلب installation واسم العميل Modrator، ويقتصر عقد الكتالوج على نوعين. لا يكفي إضافة OAuth client لإنشاء موفر جديد؛ يلزم توسيع قيود الجداول، والنطاقات، واختيار endpoint، والمصادقة والحمولات والاختبارات. لذلك البنية تسمح بإضافة قدر محدود من الوظائف داخل التكامل الحالي، لكنها ليست إطاراً قابلاً للتهيئة لمزودين متعددين ولا تضمن توافق خدمات أخرى تلقائياً.",
  },
  {
    section_id: "ours",
    item_index: 12,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. تغييرات الطلبات المؤهلة وتغييرات كتالوج المحافظات/المناطق تُدرج أولاً في integration_outbox_events، ثم يقرأ الخادم أحداث pending/failed المستحقة بحد افتراضي 50. يختار الوجهة من Vault حسب نوع الحدث ويرفض URL غير HTTPS أو الذي يحتوي بيانات دخول. يرسل POST ببايتات JSON ثابتة مع content-type وidempotency-key وترويسة x-modrator-signature بصيغة sha256=… محسوبة HMAC-SHA256. لقبول حدث الكتالوج يلزم HTTP 2xx وإقرار JSON accepted=true، مع قبول 409 فقط لسبب stale_version؛ أحداث الطلب تقبل استجابة HTTP ناجحة. يسجل المعالج delivered أو failed وآخر خطأ ويؤجل المحاولة. الإرسال تابع لاستدعاء route مصادق عليه أو بعض عمليات الواجهة؛ لا يوجد تشغيل دوري ذاتي، لذلك قد يتراكم outbox.",
  },
  {
    section_id: "ours",
    item_index: 13,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. endpoint POST /api/public/integrations/modrator/orders يتحقق من حجم الجسم ثم من x-modrator-signature بصيغة sha256=hex باستخدام MODRATOR_WEBHOOK_SECRET؛ التحقق على النص الخام وبمقارنة ثابتة الزمن. بعده يتحقق من Bearer token المخزن كتجزئة SHA-256 وصلاحيته وعدم إلغائه والعميل والنطاق، ثم يحلل JSON ويقبل order.created وorder.updated وorder.status_changed وorder.cancelled وفق الحقول المطلوبة. تشمل الأخطاء 401 للتوقيع/الرمز، 422 للحمولة أو المنطقة غير الصالحة، و404 للطلب غير الموجود، و500 للاستثناءات غير المعالجة. الحقول الإضافية غير ممنوعة وoccurred_at لا يتحقق من صيغة تاريخية؛ event_id/مفتاح التكرار الوارد لا يعالجان صراحةً. لا توجد اختبارات مباشرة للمسار أو توقيعه الوارد، وتغييرات الحالة الواردة محدودة.",
  },
  {
    section_id: "ours",
    item_index: 14,
    side: "ours",
    content:
      "الحالة: منفذ فعلياً كطابور، مع نواقص تشغيلية. جدول public.integration_outbox_events يحمل id وuser_id وprovider وevent_type وaggregate_type/aggregate_id أو governorate_id/delivery_zone_id، ومفتاح idempotency فريد، وpayload JSONB، وstatus وattempts وnext_attempt_at وlast_error وdelivered_at وtimestamps. القيود تحصر provider في modrator والحالات في pending/processing/delivered/failed وتتحقق من نوع الكيان، مع فهارس للأحداث الجاهزة ولكل كيان. RLS مفعّل ولا تمنح الصلاحيات لـanon أو authenticated؛ يملك service_role الوصول. مشغلات قاعدة البيانات تضيف الأحداث، وdispatcher يقرأ pending/failed فقط. لا توجد حالة DLQ أو حد محاولات؛ إذا توقف التنفيذ بعد وضع الحدث processing لا يعيده الاستعلام الحالي تلقائياً، ولا تظهر عملية استرداد لهذه الحالة.",
  },
  {
    section_id: "ours",
    item_index: 15,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. ترحيل 20261206130000_governorate_delivery_zone_sync.sql ينشئ مشغلات زيادة sync_version: المحافظة تزيد عند تغير الاسم أو النشاط، والمنطقة عند تغير الاسم أو النشاط أو المحافظة. مشغلات AFTER INSERT/UPDATE تسجل governorate.upsert وdelivery_zone.upsert بلقطات JSONB ومفاتيح تكرار مبنية على UUID والإصدارات؛ تعديل المحافظة يعيد نشر لقطات المناطق المرتبطة. منطقة بلا governorate_id لا تُصدر، والقيود تمنع تفعيل منطقة دون محافظة نشطة، وتعطيل محافظة لها مناطق نشطة. مشغل الطلبات في 20261206070000_modrator_sync_unified.sql لا يرصد كل التغييرات؛ يسجل order.status_changed فقط بعد UPDATE للحالة أو return_state مع modrator_order_id، ويتجاهل metadata.source=modrator. لا توجد اختبارات قاعدة بيانات لهذه المشغلات.",
  },
  {
    section_id: "ours",
    item_index: 16,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً؛ المجدول متطلب مستقبلي غير منفذ. توجد واجهة POST /api/public/integrations/modrator/dispatch تتحقق من جلسة Bearer، وتستدعي dispatcher لمعالجة حتى 50 حدثاً مستحقاً؛ كما تستدعي بعض عمليات الواجهة dispatchPendingModratorEvents بصورة غير متزامنة بعد RPC أو تعديل المنطقة. يستقبل الموزع أحداث الصندوق ويكتب حالات النجاح والفشل ويحدد موعد إعادة المحاولة. لا يوجد في ملفات التطبيق أو ترحيلات Supabase إعداد pg_cron أو scheduler/worker دوري. نتيجة ذلك أن الأحداث التي تنتظر next_attempt_at لا تُوقظ نفسها، وقد تبقى في الطابور إلى نشاط واجهة لاحق أو استدعاء خارجي؛ يلزم عامل موثوق أو جدولة تشغيلية حتى يصبح التصريف تلقائياً فعلاً.",
  },
  {
    section_id: "ours",
    item_index: 17,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. دالة dafter_create_order في ترحيل 20261206070000 تنشئ الطلب ومستفيداً عند الحاجة وبنود الطلب وتتحقق من ملكية المستخدم والمنتجات والمنطقة داخل استدعاء PostgreSQL واحد؛ ومشغلات outbox تدرج حدث التغيير ضمن معاملة تعديل الصف. لكن webhook الوارد يحدّث order_items ويحذفها ثم يحدّث orders ويدرج البنود عبر طلبات REST منفصلة؛ فشل الإدراج قد يترك الطلب محدثاً وبلا بنوده القديمة. عند إنشاء طلب وارد جديد يحاول الكود حذف الرأس إذا فشل إدراج البنود، لكن خطوات إنشاء المستفيد/المنتج ليست ضمن المعاملة ذاتها. لا توجد آلية قفل أو اختبار قبول يغطي التزامن الوارد. الذرية متوفرة لبعض RPCs المحلية والمشغلات فقط، وليست ضماناً لتدفق التكامل كاملاً.",
  },
  {
    section_id: "ours",
    item_index: 18,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يكتب معالج الطلب الوارد metadata.source='modrator' على الطلب، بينما يفحص enqueue_modrator_order_status_event هذا الحقل ويوقف إنشاء outbox إذا كانت قيمته modrator؛ كما لا يرسل حدثاً بلا modrator_order_id ولا عند عدم تغير status أو return_state. هذا يحد من إعادة بث بعض التغييرات الواردة إلى المصدر. العلامة محفوظة ضمن metadata وليست مرتبطة بتحديث مفرد ولا تُمسح بعد المعالجة؛ لذا قد يمنع trigger تغييرات محلية لاحقة للحالة على ذلك الطلب أيضاً. الحماية لا تغطي أنواع أحداث/كيانات أخرى ولا تنفذ منشأً عاماً أو origin idempotency على مستوى كل الرسائل. لذلك منع الصدى محدود ومحدد بمشغل حالة الطلب، مع احتمال كبت حدث محلي مشروع.",
  },
  {
    section_id: "ours",
    item_index: 19,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يخزن outbox attempts وnext_attempt_at وlast_error، ويختار dispatcher الحالات pending/failed المستحقة بترتيب الإنشاء وحد افتراضي 50. عند المحاولة يرفع العداد ويضع processing؛ وبعد النجاح يضع delivered، وبعد الفشل يسجل الخطأ ويعيد الحالة إلى failed. التراجع زمني ثابت: 60 ثانية للمحاولة الأولى، 5 دقائق للثانية، و15 دقيقة للثالثة وما بعدها؛ ليس تراجعاً أُسّياً ولا يوجد حد أقصى للمحاولات. تحديث processing مشروط بالحالة لكنه لا يفحص صفوف التحديث المتأثرة أو يحجز ذرياً عبر RPC، لذلك استدعاءان متزامنان قد يرسلان الحدث نفسه؛ مفتاح idempotency يساعد الطرف المستقبِل فقط إذا طبقه. لا توجد اختبارات مباشرة للتراجع أو التزامن، ولا مجدول لإعادة الإيقاظ.",
  },
  {
    section_id: "ours",
    item_index: 20,
    side: "ours",
    content:
      "الحالة: غير منفذ؛ DLQ والإخفاق النهائي متطلب مستقبلي. حالات integration_outbox_events المسموحة هي pending وprocessing وdelivered وfailed، مع attempts وnext_attempt_at وlast_error؛ لا يوجد max_attempts أو dead-letter table أو حالة نهائية مخصصة. يضم dispatcher أحداث failed في قائمة المحاولة مجدداً ويؤجل الفشل دقيقة ثم خمس دقائق ثم 15 دقيقة بلا سقف ظاهر. لا توجد شاشة إدارية أو إجراء موثق لعزل رسالة نهائياً أو تحريرها/إعادتها منفردة. الإخفاق الدائم قد يظل قابلاً للمحاولة والتراكم، كما أن صفاً يبقى processing بعد انقطاع العامل لا يدخل ضمن الاستعلام التالي. يتطلب DLQ مستقبلاً حد محاولات، ومراجعة/إعادة تشغيل مع صلاحيات وتدقيق؛ هذه العناصر غير موجودة في الترحيلات أو المسارات الحالية.",
  },
  {
    section_id: "ours",
    item_index: 21,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يسجل outbox حالة كل حدث وعدد المحاولات وموعد المحاولة وآخر خطأ وأوقات الإنشاء والتسليم، وتعيد نقطة dispatch ملخصاً لنتائج المعالجة؛ يسجل route خطأ تشغيل عام في console. لكن لا توجد واجهة إدارية أو endpoint لقراءة سجل outbox أو استعراض تاريخ المحاولات، كما أن RLS والمنح تمنع المستخدم المصادق من قراءة الجدول مباشرة وتسمح لـservice_role فقط. last_error يحتفظ بآخر فشل لا بتاريخ مفصل لكل محاولة، ولا توجد لوحة مؤشرات أو تنبيهات أو سجل تدقيق غير قابل للتغيير. يمكن للفريق التشخيص عبر قاعدة البيانات أو سجلات الاستضافة بصلاحية مناسبة، لكن الرصد التشغيلي المتكامل متطلب مستقبلي.",
  },
  {
    section_id: "ours",
    item_index: 22,
    side: "ours",
    content:
      "الحالة: غير منفذ؛ سجل تدقيق الطلبات/الحمولات الواردة متطلب مستقبلي. endpoint الطلبات يتحقق من الجسم والتوقيع والرمز ثم يخزن حقول الطلب المختارة؛ لا يحفظ نسخة الجسم الخام أو محاولة الرفض أو نتيجة المعالجة في جدول تدقيق. metadata تحفظ source وevent وoccurred_at على الطلب، وقد تسجل ملاحظة لطلب مقفل، لكنها ليست سجل أحداث مستقلًا ولا تشمل الطلبات الفاشلة. integration_outbox_events مخصص للأحداث الصادرة، وoperation_audit_log يوثق عمليات Dafter الداخلية لا استقبال webhooks. لا تظهر ترحيلات أو سياسات أو endpoint أو اختبار لسجل وارد دائم. لذلك لا يمكن تتبع كل محاولة أو إعادة بناء حمولة رُفضت من قاعدة البيانات؛ يلزم سجل منفصل مع تقليل البيانات الحساسة وسياسات احتفاظ وصلاحيات.",
  },
  {
    section_id: "ours",
    item_index: 23,
    side: "ours",
    content:
      "الحالة: منفذ جزئياً. يعرّف package.json أمر vitest run، وتوجد اختبارات OAuth في src/lib/oauth.test.ts واختبارات عقد كتالوج Modrator في src/lib/integrations/modrator-delivery-contract.test.ts. تغطي الاختبارات التشفير وPKCE ومقارنة الرموز، وغلاف أحداث الكتالوج ومفاتيح idempotency والإصدارات وقبول الإقرار وتوقيع HMAC. لا توجد اختبارات end-to-end لمسارات API، أو لاختبار RLS ومشغلات Postgres، أو لفشل الشبكة وإعادة التسليم والتزامن ومعالجة الرسائل الواردة. بالتالي بعض قواعد العقد مثبتة بوحدات اختبار، لكن قبول التكامل وموثوقيته على قاعدة حقيقية غير مثبتين آلياً. يظل توسيع تغطية المسارات والحدود والرفض والتكرار والذرية متطلباً قبل وصف المنظومة بأنها ذات ضمان قبول شامل.",
  },
] satisfies readonly TransferReferenceDefault[];

const defaultsByKey = new Map(
  DATA_TRANSFER_REFERENCE_DEFAULTS.map((entry) => [
    `${entry.section_id}:${entry.item_index}:${entry.side}`,
    entry.content,
  ]),
);

export function getDefaultReferenceContent(
  sectionId: string,
  itemIndex: number,
  side: TransferReferenceSide,
): string | undefined {
  return defaultsByKey.get(`${sectionId}:${itemIndex}:${side}`);
}

/** A blank stored value falls back to documentation without writing anything back. */
export function resolveReferenceContent(
  storedContent: string | null | undefined,
  defaultContent: string | null | undefined,
): string {
  return storedContent?.trim() ? storedContent : (defaultContent ?? "");
}

/** Preserve an intentionally empty local draft until it is reloaded from storage. */
export function displayReferenceContent(
  storedContent: string | null | undefined,
  defaultContent: string | null | undefined,
  locallyEdited: boolean,
): string {
  return locallyEdited
    ? (storedContent ?? "")
    : resolveReferenceContent(storedContent, defaultContent);
}
