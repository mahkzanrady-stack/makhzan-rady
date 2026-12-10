update public.data_transfer_reference_entries
set content = case item_index
  when 1 then 'تم تنفيذ مصادقة X-System-Cron-Key في مسار التصريف مع dispatch عام حتى 100 حدث. ما زال يلزم اختيار مزود الاستضافة وتفعيل Cron فعلي، وضبط SYSTEM_DISPATCH_SECRET وMODRATOR_WEBHOOK_SECRET ووجهة Modrator وإثبات تصريف حدث حي.'
  when 2 then 'تم توسيع قراءة Vault إلى OAUTH_ENCRYPTION_KEY_V1..V99 وإضافة اختبار تشفير بإصدار جديد. ما زال يلزم تشغيل تدوير فعلي في Staging مع مفاتيح معتمدة وإثبات فك السجلات القديمة قبل اعتماد الجاهزية.'
  when 3 then 'تم تطبيق ترحيل تضييق صلاحية UPDATE على oauth_user_connections إلى status وupdated_at، مع تأكيد حجب الجداول الحساسة عن anon وauthenticated. ما زالت اختبارات RLS الحية بحسابات اختبار مستقلة مطلوبة قبل الاعتماد النهائي.'
  when 4 then 'تمت إضافة اختبارات مطابقة أسماء المنتجات واختبار إصدار مفتاح Vault، وأصبح الإجمالي 26 اختبارًا ناجحًا. ما زالت اختبارات HTTP/OAuth/RLS والتكامل مع Modrator خارج الاختبارات الوحدوية، وتحتاج بيئة بيانات اعتماد غير إنتاجية.'
  when 5 then 'تم تحصين مطابقة اسم المنتج ضد % و_ و\\، ورفض تعدد النتائج مع تسجيل fallback. ما زال يلزم اعتماد خريطة مصدر الحقيقة وربط مناطق التوصيل الـ12 بمحافظاتها وتوفير عقد بيانات خارجي موحد.'
end
where section_id = 'ours' and side = 'external' and item_index between 1 and 5;
