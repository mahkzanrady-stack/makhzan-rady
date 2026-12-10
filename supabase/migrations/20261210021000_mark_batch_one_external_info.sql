-- Batch 1 (items 1-5): retain external blockers instead of claiming readiness.
insert into public.data_transfer_reference_entries (section_id, item_index, item_title, side, content)
select v.section_id, v.item_index, e.item_title, v.side, v.content
from (values
  ('ours', 1, 'readiness', 'needs_external_info'),
  ('ours', 1, 'external', 'نحتاج تحديد جهة تشغيل خارجية موثوقة (Cron/Worker) وعنوانها وترويسة المصادقة، ثم إثبات تصريف أحداث Outbox تلقائيًا دون تدخل المستخدم.'),
  ('ours', 2, 'readiness', 'needs_external_info'),
  ('ours', 2, 'external', 'نحتاج جردًا معتمدًا لمفاتيح Vault الحالية، وسياسة تدوير مفاتيح معتمدة، وإثبات تشغيل التدوير وفك السجلات القديمة في بيئة التشغيل.'),
  ('ours', 3, 'readiness', 'needs_external_info'),
  ('ours', 3, 'external', 'نحتاج حسابي اختبار مستقلين لإثبات العزل بين المستخدمين، مع اعتماد مصفوفة الصلاحيات المطلوبة لجداول التكامل الحساسة.'),
  ('ours', 4, 'readiness', 'needs_external_info'),
  ('ours', 4, 'external', 'نحتاج بيئة اختبار تكاملية وبيانات اعتماد غير إنتاجية لتشغيل اختبارات OAuth وWebhook وRLS والمعاملات والتزامن فعليًا.'),
  ('ours', 5, 'readiness', 'needs_external_info'),
  ('ours', 5, 'external', 'نحتاج اعتماد خريطة مصدر الحقيقة والكيانات والحقول مع الطرف الخارجي، وربط مناطق التوصيل الـ12 بمحافظاتها قبل إثبات اكتمال مصدر البيانات.')
) as v(section_id, item_index, side, content)
join public.data_transfer_reference_entries e
  on e.section_id = v.section_id and e.item_index = v.item_index and e.side = 'ours'
on conflict (section_id, item_index, side) do update
set item_title = excluded.item_title, content = excluded.content;
