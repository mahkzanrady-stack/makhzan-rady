CREATE OR REPLACE VIEW public.agent_balances AS
 SELECT a.id AS agent_id,
    a.user_id,
    COALESCE(sum(l.amount) FILTER (WHERE l.order_id IS NULL OR o.settlement_status <> 'not_due'), 0::numeric) AS balance
   FROM agents a
     LEFT JOIN agent_ledger l ON l.agent_id = a.id
     LEFT JOIN orders o ON o.id = l.order_id
  GROUP BY a.id, a.user_id;