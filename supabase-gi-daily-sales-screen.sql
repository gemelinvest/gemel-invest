-- מסך המכירות: שורות מסוכמות בלבד (נציג, מוצר, חברה, סכום).
-- לא מחליפים gi_dashboard_sales_bundle, gi_dashboard_net_premium,
-- gi_policy_premium או gi_daily_sales_by_agent.
-- לא קוראים שורת מטא מערכת ולא מחזירים את תיק הלקוח.
-- הפונקציה רצה כקורא. הרשאות השורה נשארות של המשתמש שמחובר.

CREATE OR REPLACE FUNCTION public.gi_daily_sales_screen(
  p_start timestamp with time zone,
  p_end timestamp with time zone,
  p_agent_ids text[] DEFAULT NULL::text[],
  p_agent_names text[] DEFAULT NULL::text[]
)
RETURNS TABLE(
  agent_id text,
  agent_name text,
  kind text,
  product text,
  company text,
  policies bigint,
  premium numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
WITH live AS MATERIALIZED (
  SELECT c.id, c.agent_id, c.agent_name, c.created_at, c.payload
  FROM public.customers c
  WHERE public.gi_dashboard_agent_in_scope(c.agent_id, c.agent_name, p_agent_ids, p_agent_names)
    AND lower(btrim(coalesce(c.status, ''))) NOT IN ('inactive', 'archived', 'purged')
    AND btrim(coalesce(c.status, '')) <> 'גנוז'
    AND (
      (c.created_at >= p_start AND c.created_at < p_end)
      OR (c.updated_at >= p_start AND c.updated_at < p_end)
      OR (c.completed_at IS NOT NULL AND c.completed_at >= p_start AND c.completed_at < p_end)
    )
),
pol AS (
  SELECT
    nullif(btrim(coalesce(l.agent_id, '')), '') AS agent_id,
    coalesce(nullif(btrim(coalesce(l.agent_name, '')), ''), 'נציג') AS agent_name,
    coalesce(nullif(btrim(coalesce(p->>'type', '')), ''), 'אחר') AS product,
    coalesce(nullif(btrim(coalesce(p->>'company', '')), ''), 'ללא חברה') AS company,
    public.gi_policy_premium(p) AS prem,
    public.gi_dashboard_sale_stamp(p, l.created_at) AS stamp
  FROM live l
  CROSS JOIN LATERAL jsonb_array_elements(public.gi_new_policies(l.payload)) p
  WHERE coalesce(p->>'origin', '') <> 'existing'
    AND NOT public.gi_is_production_backfill(p)
),
wizard AS (
  SELECT agent_id, agent_name, 'wizard'::text AS kind, product, company,
         count(*)::bigint AS policies,
         round(sum(prem), 2) AS premium
  FROM pol
  WHERE stamp IS NOT NULL
    AND stamp >= p_start
    AND stamp < p_end
  GROUP BY agent_id, agent_name, product, company
),
elem_raw AS (
  SELECT
    nullif(btrim(coalesce(l.agent_id, '')), '') AS agent_id,
    coalesce(nullif(btrim(coalesce(l.agent_name, '')), ''), 'נציג') AS agent_name,
    coalesce(nullif(btrim(coalesce(e->>'type', '')), ''), 'מוצר אלמנטרי') AS product,
    CASE
      WHEN btrim(coalesce(e->>'company', '')) IN ('', 'רכב · אלמנטרי') THEN ''
      ELSE btrim(e->>'company')
    END AS company,
    round(public.gi_num(e->>'premiumAfterDiscountValue'), 2) AS prem,
    coalesce(
      nullif(btrim(coalesce(e->>'_addedAt', '')), ''),
      nullif(btrim(coalesce(e->>'soldAt', '')), ''),
      nullif(btrim(coalesce(e->>'createdAt', '')), ''),
      nullif(btrim(coalesce(e->>'startDate', '')), ''),
      nullif(btrim(coalesce(e#>>'{details,soldAt}', '')), '')
    ) AS stamp_text,
    l.created_at
  FROM live l
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(l.payload->'elementaryPolicies') = 'array' THEN l.payload->'elementaryPolicies'
      ELSE '[]'::jsonb
    END
  ) e
),
elem_stamped AS (
  SELECT agent_id, agent_name, product, company, prem,
    CASE
      WHEN stamp_text IS NULL THEN created_at
      WHEN stamp_text ~ '^\d{4}-\d{2}-\d{2}$'
        THEN (stamp_text || 'T12:00:00+00')::timestamptz
      WHEN stamp_text ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$'
        THEN stamp_text::timestamptz
      ELSE created_at
    END AS stamp
  FROM elem_raw
  WHERE prem > 0
),
elementary AS (
  SELECT agent_id, agent_name, 'elementary'::text AS kind, product, company,
         count(*)::bigint AS policies,
         round(sum(prem), 2) AS premium
  FROM elem_stamped
  WHERE stamp IS NOT NULL
    AND stamp >= p_start
    AND stamp < p_end
  GROUP BY agent_id, agent_name, product, company
)
SELECT agent_id, agent_name, kind, product, company, policies, premium
FROM wizard
UNION ALL
SELECT agent_id, agent_name, kind, product, company, policies, premium
FROM elementary;
$function$;

GRANT EXECUTE ON FUNCTION public.gi_daily_sales_screen(timestamp with time zone, timestamp with time zone, text[], text[]) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
