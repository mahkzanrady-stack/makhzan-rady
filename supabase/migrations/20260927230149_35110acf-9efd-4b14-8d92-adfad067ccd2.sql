ALTER TABLE public.shipping_rates DISABLE TRIGGER USER;
DELETE FROM public.shipping_rates WHERE id = 'decd3cf6-8374-44eb-a3d4-782131ff1994';
ALTER TABLE public.shipping_rates ENABLE TRIGGER USER;