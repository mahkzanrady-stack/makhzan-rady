-- تحديث العناوين المنقحة فقط؛ لا يتم تعديل أو حذف محتوى الخانات السابقة.
update public.data_transfer_reference_entries
set item_title = case
  when section_id = 'ours' and item_index = 16 then 'تشغيل الإرسال التلقائي ومجدول الخلفية (Background Dispatcher & Cron Worker) (متطلب مستقبلي)'
  when section_id = 'ours' and item_index = 20 then 'إدارة الإخفاق النهائي وصندوق الرسائل الميتة (Dead-Letter Queue - DLQ) (متطلب مستقبلي)'
  when section_id = 'ours' and item_index = 22 then 'سجل تدقيق العمليات والحمولات الواردة (Inbound Audit Logging) (متطلب مستقبلي)'
  when section_id = 'exact-match' and item_index = 13 then 'دعم المزامنة الأولية والتاريخية (Initial Seeding & Historical Sync) (كتالوج فقط حالياً)'
  when section_id = 'exact-match' and item_index = 24 then 'الاستعلام المتبادل عن حالة النقل والعمليات (Status Inquiry & Health Check Endpoints) (متطلب مستقبلي)'
  when section_id = 'exact-match' and item_index = 25 then 'التعافي بعد الانقطاع ومطابقة الفروقات (System Recovery & Discrepancy Reconciliation) (متطلب مستقبلي)'
  else item_title
end
where (section_id = 'ours' and item_index in (16, 20, 22))
   or (section_id = 'exact-match' and item_index in (13, 24, 25));
