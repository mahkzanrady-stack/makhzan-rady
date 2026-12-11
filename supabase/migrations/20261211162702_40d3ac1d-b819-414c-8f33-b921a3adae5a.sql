WITH matched_zones AS (
  SELECT dz.id, (array_agg(g.id))[1] AS governorate_id
  FROM public.delivery_zones AS dz
  JOIN public.governorates AS g
    ON translate(lower(btrim(g.name)), 'أإآة', 'اااه') =
       translate(lower(btrim(dz.name)), 'أإآة', 'اااه')
  WHERE dz.governorate_id IS NULL
  GROUP BY dz.id
  HAVING count(*) = 1
)
UPDATE public.delivery_zones AS dz
SET governorate_id = matched.governorate_id,
    updated_at = now()
FROM matched_zones AS matched
WHERE dz.id = matched.id
  AND dz.governorate_id IS NULL;