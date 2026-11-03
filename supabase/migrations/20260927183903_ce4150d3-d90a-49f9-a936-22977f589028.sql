DO $$
DECLARE d text := pg_get_functiondef('public.dafter_recompute_settlement(uuid)'::regprocedure);
BEGIN
  d := replace(d,
    'AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id));',
    'AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e WHERE e.ledger_entry_id = l.id)
                        -- an open entry cancelled by an open reversal nets to zero: not something to close
                        AND NOT EXISTS (SELECT 1 FROM public.agent_ledger z WHERE (z.reversal_of = l.id OR z.id = l.reversal_of)
                                          AND NOT EXISTS (SELECT 1 FROM public.agent_closing_entries e2 WHERE e2.ledger_entry_id = z.id)));');
  IF position('nets to zero' in d) = 0 THEN RAISE EXCEPTION 'patch target not found'; END IF;
  EXECUTE d;
END $$;
SELECT public.dafter_recompute_settlement('cffef6bd-b2ce-4dba-bd4c-eed583fddf7d');