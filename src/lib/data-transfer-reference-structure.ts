export type ReadinessStatus =
  "ready_for_test" | "tested_and_ready" | "incomplete" | "configuration_errors" | "needs_external_info";

export const READINESS_OPTIONS: { value: ReadinessStatus; label: string }[] = [
  { value: "ready_for_test", label: "مكتمل وجاهز للاختبار" },
  { value: "tested_and_ready", label: "مختبر وجاهز للعمل" },
  { value: "incomplete", label: "ناقص" },
  { value: "configuration_errors", label: "تكوين به اخطاء" },
  { value: "needs_external_info", label: "نحتاج معلومات خارجية" },
];

export const REFERENCE_FIELDS = [
  { side: "ours", label: "حالة تطبيقنا حاليا" },
  { side: "other", label: "حالة التطبيق الاخر" },
  { side: "external", label: "مطلوب معلومات خارجية" },
  { side: "other_requests", label: "ما يطلبه التطبيق الاخر منا" },
] as const;

export const OUR_ITEMS = [
  "استقلالية النظام وتشغيل الخدمات (System Autonomy)",
  "إدارة وحماية الأسرار والمفاتيح (Secrets Vault & AES-256-GCM)",
  "عزل الصلاحيات وسياسات الأمان بقاعدة البيانات (RLS Policies & Access Control)",
  "اختبارات إثبات الأمان والجاهزية (Security & Integration Test Suite)",
  "تحديد مصادر البيانات ونقاط الحقيقة (Data Sources & Source of Truth)",
  "استخراج وتجميع بيانات الأحداث (Data Extraction & Snapshotting)",
  "تجهيز الحمولات وتغليف الرسائل (Payload Assembly & Envelope Packaging)",
  "تحويل ومواءمة البيانات الداخلية (Internal Data Transformation)",
  "معالجة وتوزيع البيانات المستقبلة (Inbound Processing & Ingestion)",
  "دعم تعدد الأطراف والمستأجرين (Multi-Tenancy Isolation)",
  "قابلية التوسع المعماري وتوافق الخدمات (Architecture Extensibility)",
  "آلية الإرسال الخارجي الموقّع (Outbound Dispatch Pipeline)",
  "آلية الاستقبال والتحقق من الحمولات (Inbound Webhook Pipeline)",
  "جدول صندوق الصادر المضمون (Transactional Outbox - integration_outbox_events)",
  "مشغلات التقاط التغييرات الآلية بقاعدة البيانات (Database Event Triggers & Version Bumping)",
  "تشغيل الإرسال التلقائي ومجدول الخلفية (Background Dispatcher & Cron Worker) (متطلب مستقبلي)",
  "ذرية الحفظ والعمليات المتزامنة (Transaction Atomicity & RPC Operations)",
  "آلية كبح الصدى الداخلي للأحداث (Internal Echo Suppression Logic)",
  "إدارة طوابير المعالجة والتراجع الزمني (Queue Backoff & Retry Logic)",
  "إدارة الإخفاق النهائي وصندوق الرسائل الميتة (Dead-Letter Queue - DLQ) (متطلب مستقبلي)",
  "تسجيل ومراقبة أحداث الصندوق الصادر (Outbox Audit & Event Monitoring)",
  "سجل تدقيق العمليات والحمولات الواردة (Inbound Audit Logging) (متطلب مستقبلي)",
  "اختبارات القبول وضمان استقرار التكامل (Acceptance & Reliability Tests)",
];

export const NON_MATCHING_ITEMS = [
  "هوية التطبيقين والتعريف المتبادل (Application Identity)",
  "هوية المستخدم والحساب الشخصي (User & Account Identity)",
  "إدارة الاتصال وتثبيت الربط المشترك (Connection & Installation Management)",
  "كتالوج الكيانات المشتركة القابلة للتبادل (Data Entities Catalog)",
  "قاموس البيانات ومصطلحات الحقول (Data Dictionary & Schema Definitions)",
  "تصنيف الحقول الإلزامية والاختيارية (Field Classification & Nullability)",
  "منظومة المعرفات ومفاتيح الربط التبادلي (Identifiers & External ID Mapping)",
  "ملكية البيانات وتحديد مصدر الحقيقة لكل كيان (Data Ownership & Source of Truth)",
  "العلاقات والتبعيات والقيود المرجعية (Data Relationships, Constraints & Foreign Keys)",
  "قواعد مواءمة وتحويل البيانات والحالات (Mapping Rules & Status Enums)",
  "تحديد نطاق صلاحيات البيانات وعزل المستأجر (Data Scoping & Boundaries)",
  "روابط وعناوين الاتصال ومسارات الويب هوك (Base URLs & Webhook Endpoints)",
  "تتبع دورة الشحن والعمليات اللوجستية (Logistics & Delivery Lifecycle Tracking)",
  "التحقق من التوافقية الهيكلية للحزم (Schema Compatibility Verification)",
  "قواعد مطابقة ومصالحة السجلات (Record Reconciliation & De-duplication)",
  "إجراءات المعالجة التشغيلية عند الاستلام (Operational Ingestion Actions)",
  "التحقق من سلامة العمليات الحسابية والمالية (Financial & COD Balance Verification)",
  "تسجيل الأخطاء وتشخيص العمليات (System Diagnostics & Error Logging)",
];

export const EXACT_MATCH_ITEMS = [
  "تعريف الاتصال وتبادل المعرفات (Connection Handshake & Handshake IDs)",
  "ربط الحسابات الشخصية وعزل الجلسات (User Account Association)",
  "المصادقة وتوثيق الهوية عبر OAuth 2.0 (OAuth 2.0 / PKCE Authentication)",
  "الصلاحيات ونطاق العمليات (OAuth Scopes & Permissions)",
  "تحديد وتوجيه الحساب المستهدف (Target User Resolution via Headers / Tokens)",
  "توقيع الرسائل والتحقق الأمني من الويب هوك (Webhook Signature - HMAC-SHA256)",
  "إدارة دورة حياة الرموز والاتصال (Token Lifecycle, Expiry & Refresh Rotation)",
  "مسارات واتجاهات تبادل البيانات المعتمدة (Bilateral Data Exchange Directions)",
  "عقود البيانات الموحدة لحمولات REST والـ Webhook (Standard Data Contracts)",
  "قواعد التحقق من صحة واكتمال البيانات (Data Validation & Required Schema)",
  "إدارة إصدارات البيانات والعقود والترتيب (Schema Versioning & Event Ordering)",
  "توحيد وتنسيق هياكل الحمولات (Unified Payload & Envelope Standards)",
  "دعم المزامنة الأولية والتاريخية (Initial Seeding & Historical Sync) (كتالوج فقط حالياً)",
  "دعم التحديثات الجزئية والكاملة (Full vs Delta Updates & Event Types)",
  "مواصفات نقاط النهاية المشتركة (Shared REST & Webhook Endpoint Specs)",
  "معايير بروتوكول HTTP والترويسات الإلزامية (HTTP Standards & Required Headers)",
  "منع تكرار العمليات واستقرار المعالجة (Idempotency Keys & Deduplication Logic)",
  "تأكيد استلام الحمولات ومعايير الردود الفورية (Immediate HTTP Acknowledgment 200/202)",
  "استجابات النجاح ورموز الأخطاء القياسية (Standard HTTP Success & Error Response Codes)",
  "سياسة إعادة المحاولة وفترات التراجع الزمني (Retry Policy & Exponential Backoff Timers)",
  "إدارة المهلات والأخطاء العابرة (Network Timeouts & Transient Error Handling)",
  "كشف ومنع حلقات الصدى التكرارية المتبادلة (Bilateral Echo Loop Prevention & Origin Tagging)",
  "إدارة وفض تعارض الحالات المتزامنة (Concurrency & Status Conflict Resolution)",
  "الاستعلام المتبادل عن حالة النقل والعمليات (Status Inquiry & Health Check Endpoints) (متطلب مستقبلي)",
  "التعافي بعد الانقطاع ومطابقة الفروقات (System Recovery & Discrepancy Reconciliation) (متطلب مستقبلي)",
];

export const ENTITY_CATALOG_ITEMS = [
  "كتالوج الكيانات (Data Entities Catalog)",
  "حقول الكيانات (Entity Fields Registry)",
];
