-- =============================================================================
-- GEMEL INVEST · a surveyor can save a lead assigned to another agent.
--
-- Saving "שמור ושייך" upserts public.campaign_leads with assigned_agent_id
-- set to the sales agent (not the surveyor). The insert policy only allows
-- that when gi_jwt_role() is exactly 'referent' or 'רפרנטית', or when the
-- lead is assigned to the signed-in person. A token that still says agent,
-- or the Hebrew role סוקרת, fails WITH CHECK even though the CRM form is
-- the surveyor inbox.
--
-- This is the same gap pension meetings already closed: accept סוקרת /
-- רפרנטית / referent, and accept a roster row that is already a surveyor
-- when the sign-in token still says agent.
--
-- Four extra authenticated policies sit beside the existing ones (RLS ORs).
-- Insert, update, select, and delete of any lead are allowed for that
-- surveyor path only. Existing role policies stay. z_block_anon_delete
-- stays. Anon / open ALL policies are not touched. No other table is
-- touched. Lead rows are not read and are not changed.
--
-- Run this in the Supabase SQL editor after it is on main. Paste the
-- result rows. If it stops with an error, paste only the error text.
-- =============================================================================

drop table if exists gi_rls_lead_surveyor_write;
create temporary table gi_rls_lead_surveyor_write (
  sort_key integer not null,
  section text not null,
  detail text not null
);

create or replace function public.gi_caller_is_referent_roster()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(btrim(coalesce(public.gi_jwt_role(), ''))) in (
      'referent', 'סוקרת', 'רפרנטית'
    )
    or exists (
      select 1
      from public.agents a
      where coalesce(a.active, true) = true
        and lower(btrim(coalesce(a.role, ''))) in (
          'referent', 'סוקרת', 'רפרנטית'
        )
        and (
          (
            public.gi_jwt_agent_id() <> ''
            and a.id = public.gi_jwt_agent_id()
          )
          or (
            auth.uid() is not null
            and a.auth_user_id is not null
            and a.auth_user_id::text = auth.uid()::text
          )
        )
    );
$$;

revoke all on function public.gi_caller_is_referent_roster() from public;
revoke all on function public.gi_caller_is_referent_roster() from anon;
grant execute on function public.gi_caller_is_referent_roster() to authenticated;

do $body$
declare
  v_rls boolean;
  v_role boolean;
  v_auth_user boolean;
  v_active boolean;
  v_open boolean;
  v_insert boolean;
  v_src text;
  v_helper text;
  v_select_ok boolean;
  v_insert_ok boolean;
  v_update_ok boolean;
  v_delete_ok boolean;
  v_had_select boolean;
  v_had_insert boolean;
  v_had_update boolean;
  v_had_delete boolean;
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

  if to_regclass('public.agents') is null then
    raise exception 'agents table is missing; nothing saved';
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'agents' and column_name = 'role'
  ) into v_role;
  if v_role is distinct from true then
    raise exception 'agents.role column is missing; nothing saved';
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'agents' and column_name = 'auth_user_id'
  ) into v_auth_user;
  if v_auth_user is distinct from true then
    raise exception 'agents.auth_user_id column is missing; nothing saved';
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'agents' and column_name = 'active'
  ) into v_active;
  if v_active is distinct from true then
    raise exception 'agents.active column is missing; nothing saved';
  end if;

  if to_regprocedure('public.gi_jwt_agent_id()') is null
     or to_regprocedure('public.gi_jwt_role()') is null then
    raise exception 'jwt helper is missing; nothing saved';
  end if;

  v_src := lower(pg_get_functiondef(to_regprocedure('public.gi_jwt_role()')));
  if position('user_metadata' in v_src) > 0 then
    raise exception 'gi_jwt_role reads a writable profile field; nothing saved';
  end if;

  v_helper := lower(pg_get_functiondef(to_regprocedure('public.gi_caller_is_referent_roster()')));
  if position('user_metadata' in v_helper) > 0 then
    raise exception 'gi_caller_is_referent_roster reads a writable profile field; nothing saved';
  end if;
  if position('סוקרת' in v_helper) = 0
     or position('referent' in v_helper) = 0
     or position('public.agents' in v_helper) = 0 then
    raise exception 'surveyor roster check is incomplete; nothing saved';
  end if;

  select exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and policyname = 'campaign_leads_all_authenticated'
      and cmd = 'ALL'
      and 'authenticated' = any (roles)
      and not ('anon' = any (roles) or 'public' = any (roles))
      and regexp_replace(lower(coalesce(qual, '')), '[()]', '', 'g') = 'true'
      and regexp_replace(lower(coalesce(with_check, '')), '[()]', '', 'g') = 'true'
  ) into v_open;
  if v_open then
    insert into gi_rls_lead_surveyor_write(sort_key, section, detail) values
      (1, 'table', 'campaign_leads'),
      (2, 'write_policy', 'open'),
      (3, 'changed', 'no');
    return;
  end if;

  select exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'campaign_leads'
      and policyname = 'campaign_leads_insert_authenticated'
      and cmd = 'INSERT'
      and 'authenticated' = any (roles)
  ) into v_insert;
  if v_insert is distinct from true then
    raise exception 'insert policy is missing; nothing saved';
  end if;

  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_select'
  ) into v_had_select;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_insert'
  ) into v_had_insert;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_update'
  ) into v_had_update;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_delete'
  ) into v_had_delete;

  if v_had_select and v_had_insert and v_had_update and v_had_delete
     and exists (
       select 1 from pg_policies
       where schemaname = 'public' and tablename = 'campaign_leads'
         and policyname = 'gi_campaign_leads_referent_roster_insert'
         and cmd = 'INSERT'
         and coalesce(with_check, '') like '%gi_caller_is_referent_roster%'
         and 'authenticated' = any (roles)
         and not ('anon' = any (roles) or 'public' = any (roles))
     ) then
    insert into gi_rls_lead_surveyor_write(sort_key, section, detail) values
      (1, 'table', 'campaign_leads'),
      (2, 'write_policy', 'kept'),
      (3, 'changed', 'no');
    return;
  end if;

  drop policy if exists gi_campaign_leads_referent_roster_select on public.campaign_leads;
  create policy gi_campaign_leads_referent_roster_select
    on public.campaign_leads
    for select
    to authenticated
    using (public.gi_caller_is_referent_roster());

  drop policy if exists gi_campaign_leads_referent_roster_insert on public.campaign_leads;
  create policy gi_campaign_leads_referent_roster_insert
    on public.campaign_leads
    for insert
    to authenticated
    with check (public.gi_caller_is_referent_roster());

  drop policy if exists gi_campaign_leads_referent_roster_update on public.campaign_leads;
  create policy gi_campaign_leads_referent_roster_update
    on public.campaign_leads
    for update
    to authenticated
    using (public.gi_caller_is_referent_roster())
    with check (public.gi_caller_is_referent_roster());

  drop policy if exists gi_campaign_leads_referent_roster_delete on public.campaign_leads;
  create policy gi_campaign_leads_referent_roster_delete
    on public.campaign_leads
    for delete
    to authenticated
    using (public.gi_caller_is_referent_roster());

  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_select'
      and cmd = 'SELECT'
      and 'authenticated' = any (roles)
      and not ('anon' = any (roles) or 'public' = any (roles))
      and coalesce(qual, '') like '%gi_caller_is_referent_roster%'
  ) into v_select_ok;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_insert'
      and cmd = 'INSERT'
      and 'authenticated' = any (roles)
      and not ('anon' = any (roles) or 'public' = any (roles))
      and coalesce(with_check, '') like '%gi_caller_is_referent_roster%'
  ) into v_insert_ok;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_update'
      and cmd = 'UPDATE'
      and 'authenticated' = any (roles)
      and not ('anon' = any (roles) or 'public' = any (roles))
      and coalesce(qual, '') like '%gi_caller_is_referent_roster%'
      and coalesce(with_check, '') like '%gi_caller_is_referent_roster%'
  ) into v_update_ok;
  select exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'campaign_leads'
      and policyname = 'gi_campaign_leads_referent_roster_delete'
      and cmd = 'DELETE'
      and 'authenticated' = any (roles)
      and not ('anon' = any (roles) or 'public' = any (roles))
      and coalesce(qual, '') like '%gi_caller_is_referent_roster%'
  ) into v_delete_ok;

  if v_select_ok is distinct from true
     or v_insert_ok is distinct from true
     or v_update_ok is distinct from true
     or v_delete_ok is distinct from true then
    raise exception 'the surveyor write policies were not installed; nothing saved';
  end if;

  insert into gi_rls_lead_surveyor_write(sort_key, section, detail) values
    (1, 'table', 'campaign_leads'),
    (2, 'write_policy', 'installed'),
    (3, 'changed', 'yes');
end
$body$;

select section, detail
from gi_rls_lead_surveyor_write
order by sort_key;
