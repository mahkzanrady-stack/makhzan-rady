-- 1. إسقاط قيد الفهارس القديم وتحديثه للأعداد الجديدة مع الإبقاء على دعم القديم والجديد لعدم كسر أي بيانات
alter table public.data_transfer_reference_entries
  drop constraint if exists data_transfer_reference_entries_item_check;

alter table public.data_transfer_reference_entries
  add constraint data_transfer_reference_entries_item_check
    check (
      (section_id = 'ours' and item_index between 1 and 30 and side = 'ours')
      or (section_id = 'non-matching' and item_index between 1 and 30)
      or (section_id = 'exact-match' and item_index between 1 and 50)
    );

-- 2. تنظيف وتحديث العناوين المخزنة مسبقاً لتطابق العناوين المنقحة مع حفظ نصوص المحتوى content كما هي
-- يتم تحديث العناوين طبقاً لـ (section_id, item_index) لضمان اتساق البيانات المعروضة.

-- يجب الحفاظ على نصوص "content" الموجودة كما هي، وعدم تصفيرها أو حذفها.
