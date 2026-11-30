-- GI — additional assignee ids for the my-leads screen query.
-- Run this whole file once, in one quiet window, in the Supabase SQL editor.
-- It adds public.campaign_leads.additional_agent_ids and fills it in the SAME
-- transaction. A client never sees the column before the fill.
-- It does not change campaign_leads_select_authenticated.
-- Anon stays closed. It does not rewrite description or updated_at.
-- If anything is wrong it raises and nothing is saved.
-- Paste every result row back, or only the error.
--
-- After this commits, run supabase-gi-lead-assignee-ids-index.sql alone.
-- CREATE INDEX CONCURRENTLY cannot run inside this script.

DROP TABLE IF EXISTS public._gi_lead_assignee_ids_result;
CREATE TEMP TABLE _gi_lead_assignee_ids_result (
  section text,
  item text,
  detail text,
  n bigint
);

DO $$
DECLARE
  pol text;
  trig_name text;
  expected bigint := 0;
  filled bigint := 0;
  still_empty bigint := 0;
  touched bigint := 0;
BEGIN
  IF to_regclass('public.campaign_leads') IS NULL THEN
    RAISE EXCEPTION 'campaign_leads is missing. Nothing was saved.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'campaign_leads' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'RLS is off on campaign_leads. Nothing was saved.';
  END IF;

  SELECT pg_get_expr(p.polqual, p.polrelid) INTO pol
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'campaign_leads'
    AND p.polname = 'campaign_leads_select_authenticated'
    AND p.polcmd = 'r';
  IF pol IS NULL
     OR position('strpos' in pol) = 0
     OR position('"id":' in pol) = 0
     OR position('"name":' in pol) = 0 THEN
    RAISE EXCEPTION 'select policy is not the installed leads policy. Nothing was saved.';
  END IF;

  SELECT t.tgname INTO trig_name
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'campaign_leads'
    AND NOT t.tgisinternal;
  IF trig_name IS NOT NULL THEN
    RAISE EXCEPTION 'trigger % would notify on the backfill. Nothing was saved.', trig_name;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'campaign_leads'
      AND column_name = 'additional_agent_ids'
  ) THEN
    RAISE EXCEPTION 'additional_agent_ids already exists. Nothing was changed.';
  END IF;

  CREATE TEMP TABLE _gi_lead_assignee_work ON COMMIT DROP AS
  SELECT
    id,
    updated_at,
    CASE
      WHEN position('---LEAD_META_JSON---' in coalesce(description, '')) = 0 THEN '[]'::jsonb
      ELSE (
        substring(description from position('---LEAD_META_JSON---' in description) + length('---LEAD_META_JSON---'))
      )::jsonb
    END AS meta
  FROM public.campaign_leads;

  IF EXISTS (
    SELECT 1
    FROM _gi_lead_assignee_work w
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(w.meta->'additionalAgents') = 'array' THEN w.meta->'additionalAgents'
        ELSE '[]'::jsonb
      END
    ) elem
    WHERE coalesce(trim(both FROM elem->>'id'), '') = ''
      AND coalesce(trim(both FROM elem->>'name'), '') <> ''
      AND (
        SELECT count(DISTINCT ag.id)
        FROM public.agents ag
        WHERE ag.name = trim(both FROM elem->>'name')
          AND ag.active IS DISTINCT FROM false
      ) <> 1
  ) THEN
    RAISE EXCEPTION 'a name-only additional agent is missing or not unique. Nothing was saved.';
  END IF;

  CREATE TEMP TABLE _gi_lead_assignee_ids ON COMMIT DROP AS
  SELECT w.id, w.updated_at, ARRAY(
    SELECT DISTINCT agent_id
    FROM (
      SELECT trim(both FROM elem->>'id') AS agent_id
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(w.meta->'additionalAgents') = 'array' THEN w.meta->'additionalAgents'
          ELSE '[]'::jsonb
        END
      ) elem
      WHERE coalesce(trim(both FROM elem->>'id'), '') <> ''
      UNION
      SELECT ag.id
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(w.meta->'additionalAgents') = 'array' THEN w.meta->'additionalAgents'
          ELSE '[]'::jsonb
        END
      ) elem
      JOIN public.agents ag
        ON ag.name = trim(both FROM elem->>'name')
       AND ag.active IS DISTINCT FROM false
      WHERE coalesce(trim(both FROM elem->>'id'), '') = ''
        AND coalesce(trim(both FROM elem->>'name'), '') <> ''
    ) resolved
    WHERE coalesce(agent_id, '') <> ''
  ) AS ids
  FROM _gi_lead_assignee_work w;

  IF EXISTS (
    SELECT 1
    FROM _gi_lead_assignee_ids a
    CROSS JOIN LATERAL unnest(a.ids) AS agent_id
    WHERE agent_id !~ '^[A-Za-z0-9_-]+$'
  ) THEN
    RAISE EXCEPTION 'an additional agent id is not a safe token. Nothing was saved.';
  END IF;

  SELECT count(*) INTO expected
  FROM (
    SELECT id FROM _gi_lead_assignee_ids WHERE cardinality(ids) > 0 GROUP BY id
  ) q;

  ALTER TABLE public.campaign_leads
    ADD COLUMN additional_agent_ids text[] NOT NULL DEFAULT '{}';

  UPDATE public.campaign_leads cl
  SET additional_agent_ids = src.ids
  FROM (
    SELECT id, updated_at, ids
    FROM _gi_lead_assignee_ids
    WHERE cardinality(ids) > 0
  ) src
  WHERE cl.id = src.id
    AND cl.additional_agent_ids = '{}'
    AND cl.updated_at IS NOT DISTINCT FROM src.updated_at;

  GET DIAGNOSTICS touched = ROW_COUNT;
  IF touched <> expected THEN
    RAISE EXCEPTION 'backfill wrote % rows, expected %. Nothing was saved.', touched, expected;
  END IF;

  SELECT count(*) INTO filled
  FROM public.campaign_leads
  WHERE cardinality(additional_agent_ids) > 0;
  SELECT count(*) INTO still_empty
  FROM public.campaign_leads
  WHERE additional_agent_ids = '{}';

  IF filled <> expected THEN
    RAISE EXCEPTION 'filled % rows, expected %. Nothing was saved.', filled, expected;
  END IF;

  INSERT INTO _gi_lead_assignee_ids_result VALUES
    ('1. kept', 'table', 'campaign_leads', 1),
    ('1. kept', 'select_policy', 'campaign_leads_select_authenticated', 1),
    ('2. column', 'additional_agent_ids', 'text[] default {}', 1),
    ('3. backfill', 'expected', 'leads with additional ids', expected),
    ('3. backfill', 'filled', 'rows with a non-empty array', filled),
    ('3. backfill', 'untouched', 'rows left empty', still_empty),
    ('4. changed', 'policy', 'no', 0),
    ('4. changed', 'description', 'no', 0);
END $$;

SELECT section, item, detail, n
FROM _gi_lead_assignee_ids_result
ORDER BY section, item;
