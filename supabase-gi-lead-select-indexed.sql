-- =============================================================================
-- GEMEL INVEST · let "my leads" use the description index.
--
-- The select and update rules match an additional assignee with
-- strpos(description, ...). strpos cannot use
-- idx_campaign_leads_description_trgm, so every lead read walks the
-- whole description column. Under load that hits the 15s statement
-- timeout and the screen comes back empty.
--
-- This file rewrites those strpos checks to LIKE ... ESCAPE. The needle
-- is the same ("id":"<agent id>" and "name":"<agent name>"). Percent and
-- underscore in an id or a name stay literal, so a shorter id does not
-- match. No role is added. No policy is added or dropped. RLS stays on.
-- Anon and public are not granted. Lead rows are not read and are not
-- changed.
--
-- It also creates the description trigram index and an updated_by_name
-- index when they are missing. A missing gin index locks lead writes
-- while it builds. An index that already exists does not.
--
-- Run this once, after it is on main. Paste the result rows. If it stops
-- with an error, paste only the error text and do not run it again.
-- =============================================================================

drop table if exists gi_rls_lead_select_indexed;
create temporary table gi_rls_lead_select_indexed (
  sort_key integer not null,
  section text not null,
  detail text not null
);

create or replace function pg_temp.gi_index_lead_description_match(p_qual text)
returns text
language plpgsql
as $fn$
declare
  v_src text := p_qual;
  v_lower text;
  v_start integer;
  v_at integer;
  v_depth integer;
  v_args text;
  v_comma integer;
  v_arg1 text;
  v_arg2 text;
  v_col text;
  v_repl text;
  v_rest text;
  v_ch text;
begin
  if p_qual is null or position('strpos(' in lower(p_qual)) = 0 then
    return p_qual;
  end if;

  loop
    v_lower := lower(v_src);
    v_start := position('strpos(' in v_lower);
    exit when v_start = 0;

    v_at := v_start + length('strpos') ;
    v_depth := 0;
    while v_at <= length(v_src) loop
      v_ch := substr(v_src, v_at, 1);
      if v_ch = '(' then
        v_depth := v_depth + 1;
      elsif v_ch = ')' then
        v_depth := v_depth - 1;
        exit when v_depth = 0;
      end if;
      v_at := v_at + 1;
    end loop;
    if v_depth <> 0 then
      raise exception 'description match could not be read; nothing saved';
    end if;

    v_rest := substr(v_src, v_at + 1);
    if v_rest !~ '^\s*>\s*0' then
      raise exception 'description match is not a contains check; nothing saved';
    end if;

    v_args := substr(v_src, v_start + length('strpos('), v_at - (v_start + length('strpos(')));
    v_comma := 0;
    v_depth := 0;
    for v_at in 1..length(v_args) loop
      v_ch := substr(v_args, v_at, 1);
      if v_ch = '(' then
        v_depth := v_depth + 1;
      elsif v_ch = ')' then
        v_depth := v_depth - 1;
      elsif v_ch = ',' and v_depth = 0 then
        v_comma := v_at;
        exit;
      end if;
    end loop;
    if v_comma = 0 then
      raise exception 'description match has no needle; nothing saved';
    end if;

    v_arg1 := btrim(substr(v_args, 1, v_comma - 1));
    v_arg2 := btrim(substr(v_args, v_comma + 1));
    if v_arg1 !~* 'description' or (v_arg2 !~ '"id":"' and v_arg2 !~ '"name":"') then
      raise exception 'description match is not an agent needle; nothing saved';
    end if;

    v_col := substring(v_arg1 from '((?:[a-z_][a-z0-9_]*\.)?description)');
    if v_col is null or v_col = '' then
      raise exception 'description column was not found; nothing saved';
    end if;

    v_repl := '(' || v_col || ' like ((chr(37) || replace(replace(replace(('
      || v_arg2
      || '), chr(92), chr(92) || chr(92)), chr(37), chr(92) || chr(37)), chr(95), chr(92) || chr(95))) || chr(37)) escape chr(92))';
    v_rest := regexp_replace(v_rest, '^\s*>\s*0', '');
    v_src := substr(v_src, 1, v_start - 1) || v_repl || v_rest;
  end loop;

  if position('strpos(' in lower(v_src)) > 0 then
    raise exception 'a description match is still unindexed; nothing saved';
  end if;
  return v_src;
end;
$fn$;

do $body$
declare
  v_rls boolean;
  v_description boolean;
  v_updated boolean;
  v_trgm boolean;
  v_desc_index text := 'missing';
  v_name_index text := 'missing';
  v_name text;
  v_qual text;
  v_check text;
  v_next text;
  v_next_check text;
  v_select text := 'missing';
  v_update text := 'missing';
  v_changed boolean := false;
begin
  if to_regclass('public.campaign_leads') is null then
    raise exception 'leads table is missing; nothing saved';
  end if;

  select c.relrowsecurity
    into v_rls
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'campaign_leads';
  if v_rls is distinct from true then
    raise exception 'row security is off; nothing saved';
  end if;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'campaign_leads'
      and column_name = 'description'
  ) into v_description;
  if v_description is distinct from true then
    raise exception 'description column is missing; nothing saved';
  end if;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'campaign_leads'
      and column_name = 'updated_by_name'
  ) into v_updated;

  v_trgm := exists (select 1 from pg_extension where extname = 'pg_trgm');
  if not v_trgm then
    begin
      create extension if not exists pg_trgm;
      v_trgm := true;
    exception when others then
      v_trgm := false;
    end;
  end if;

  if exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and indexname = 'idx_campaign_leads_description_trgm'
  ) then
    v_desc_index := 'yes';
  elsif v_trgm then
    execute 'create index if not exists idx_campaign_leads_description_trgm on public.campaign_leads using gin (description gin_trgm_ops)';
    v_desc_index := 'created';
  end if;

  if not v_updated then
    v_name_index := 'no-column';
  elsif exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and indexname = 'idx_campaign_leads_updated_by_name'
  ) then
    v_name_index := 'yes';
  else
    execute 'create index if not exists idx_campaign_leads_updated_by_name on public.campaign_leads (updated_by_name)';
    v_name_index := 'created';
  end if;

  for v_name, v_qual, v_check in
    select policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and (
        position('strpos(' in lower(coalesce(qual, ''))) > 0
        or position('strpos(' in lower(coalesce(with_check, ''))) > 0
      )
    order by policyname
  loop
    v_next := pg_temp.gi_index_lead_description_match(v_qual);
    v_next_check := pg_temp.gi_index_lead_description_match(v_check);
    if v_next is distinct from v_qual then
      execute format('alter policy %I on public.campaign_leads using (%s)', v_name, v_next);
      v_changed := true;
    end if;
    if v_next_check is distinct from v_check and v_next_check is not null then
      execute format('alter policy %I on public.campaign_leads with check (%s)', v_name, v_next_check);
      v_changed := true;
    end if;
    if v_name = 'campaign_leads_select_authenticated' then
      v_select := 'indexed';
    elsif v_name = 'campaign_leads_update_authenticated' then
      v_update := 'indexed';
    end if;
  end loop;

  if v_select = 'missing' then
    if exists (
      select 1 from pg_policies
      where schemaname = 'public'
        and tablename = 'campaign_leads'
        and policyname = 'campaign_leads_select_authenticated'
        and (
          lower(coalesce(qual, '')) like '%like_escape%'
          or coalesce(qual, '') like '%~~%'
        )
    ) then
      v_select := 'kept';
    elsif exists (
      select 1 from pg_policies
      where schemaname = 'public'
        and tablename = 'campaign_leads'
        and policyname = 'campaign_leads_all_authenticated'
    ) then
      v_select := 'open';
    end if;
  end if;

  if v_update = 'missing' then
    if exists (
      select 1 from pg_policies
      where schemaname = 'public'
        and tablename = 'campaign_leads'
        and policyname = 'campaign_leads_update_authenticated'
        and (
          lower(coalesce(qual, '')) like '%like_escape%'
          or coalesce(qual, '') like '%~~%'
          or position('strpos(' in lower(coalesce(qual, ''))) = 0
        )
    ) then
      v_update := 'kept';
    end if;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and position('strpos(' in lower(coalesce(qual, '') || coalesce(with_check, ''))) > 0
  ) then
    raise exception 'a description match is still unindexed; nothing saved';
  end if;

  insert into gi_rls_lead_select_indexed(sort_key, section, detail) values
    (1, 'table', 'campaign_leads'),
    (2, 'select_policy', v_select),
    (3, 'update_policy', v_update),
    (4, 'description_index', v_desc_index),
    (5, 'updated_by_index', v_name_index),
    (6, 'changed', case when v_changed then 'yes' else 'no' end);
end
$body$;

drop function if exists pg_temp.gi_index_lead_description_match(text);

notify pgrst, 'reload schema';

select section, detail
from gi_rls_lead_select_indexed
order by sort_key;
