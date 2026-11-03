DO $$
DECLARE d text := pg_get_functiondef('public.dafter_create_closing(uuid, uuid[], numeric, text, text)'::regprocedure);
BEGIN
  d := replace(d,
    'IF v_settled > abs(v_due) THEN RAISE EXCEPTION ''المبلغ المسدد (%) أكبر من إجمالي المستحق (%)'', v_settled, abs(v_due); END IF;',
    'IF v_due > 0 AND v_settled > GREATEST((pv->>''collectible_due'')::numeric, 0) THEN RAISE EXCEPTION ''المبلغ المسدد (%) أكبر من المطلوب تحصيله الآن (%) — قيمة المرتجعات المعلّقة (%) لا تُحصَّل قبل استلامها'', v_settled, GREATEST((pv->>''collectible_due'')::numeric,0), (pv->>''pending_hold_value'')::numeric; END IF;
  IF v_settled > abs(v_due) THEN RAISE EXCEPTION ''المبلغ المسدد (%) أكبر من إجمالي المستحق (%)'', v_settled, abs(v_due); END IF;');
  IF position('collectible_due' in d) = 0 THEN RAISE EXCEPTION 'patch target not found'; END IF;
  EXECUTE d;
END $$;