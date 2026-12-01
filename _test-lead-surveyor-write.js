/**
 * A surveyor can save a lead assigned to another agent.
 * A token that still says agent, or the Hebrew role סוקרת, is enough
 * when the roster row is a surveyor. A regular agent still cannot.
 * Run: node _test-lead-surveyor-write.js
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
let failed = 0;

function assert(cond, msg){
  if(cond) console.log("  PASS  " + msg);
  else {
    failed += 1;
    console.error("  FAIL  " + msg);
  }
}

function executable(sql){
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

const sql = fs.readFileSync(path.join(ROOT, "supabase-gi-lead-surveyor-write.sql"), "utf8");
const code = executable(sql);

console.log("1) extra surveyor policies sit beside the existing lead rules");
assert(code.includes("create or replace function public.gi_caller_is_referent_roster()"), "it adds a surveyor roster check");
assert(code.includes("'סוקרת'"), "a Hebrew surveyor role is accepted");
assert(code.includes("'רפרנטית'"), "a Hebrew referent role is accepted");
assert(code.includes("from public.agents a"), "it reads the agents roster");
assert(code.includes("a.auth_user_id::text = auth.uid()::text"), "the signed-in account link is accepted");
assert(code.includes("create policy gi_campaign_leads_referent_roster_insert"), "it adds an insert path");
assert(code.includes("create policy gi_campaign_leads_referent_roster_update"), "it adds an update path");
assert(code.includes("create policy gi_campaign_leads_referent_roster_select"), "it adds a select path");
assert(code.includes("create policy gi_campaign_leads_referent_roster_delete"), "it adds a delete path");
assert(code.includes("with check (public.gi_caller_is_referent_roster())"), "insert uses that check");
assert(!/auth\.jwt\(\) -> 'user_metadata'/.test(code), "it does not read a writable profile field");
assert(code.includes("gi_jwt_role reads a writable profile field"), "it refuses a helper that reads user_metadata");
assert(!/drop policy campaign_leads_insert_authenticated/i.test(code), "it leaves the existing insert policy");
assert(!/drop policy campaign_leads_update_authenticated/i.test(code), "it leaves the existing update policy");
assert(!/drop policy campaign_leads_select_authenticated/i.test(code), "it leaves the existing select policy");
assert(!/drop policy z_block_anon_delete/i.test(code), "it keeps the anon delete block");
assert(!/from public\.campaign_leads/i.test(code), "it does not read lead rows");
assert(!/update\s+public\.campaign_leads/i.test(code), "it does not edit lead rows");
assert(/revoke all on function public\.gi_caller_is_referent_roster\(\) from anon/i.test(code), "anon cannot run the check");
assert(!/\sto anon\b/.test(code), "it does not grant a policy to anon");

async function runDatabase(){
  let PGlite;
  try {
    ({ PGlite } = require("/tmp/gi-pglite/node_modules/@electric-sql/pglite"));
  } catch(_e) {
    console.log("\n2) database fixture skipped (pglite not installed)");
    return;
  }
  console.log("\n2) database fixture");

  const base = `
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    create schema if not exists auth;
    create table public.agents (
      id text primary key,
      name text,
      role text,
      auth_user_id uuid,
      active boolean default true
    );
    create table public.campaign_leads (
      id text primary key,
      assigned_agent_id text,
      phone text,
      updated_by_name text
    );
    grant select on public.agents to authenticated;
    grant select, insert, update, delete on public.campaign_leads to anon, authenticated;
    insert into public.agents (id, name, role, auth_user_id) values
      ('s1', 'נועה', 'referent', '11111111-1111-1111-1111-111111111111'),
      ('s2', 'חן', 'סוקרת', '33333333-3333-3333-3333-333333333333'),
      ('a1', 'אלון פרץ', 'agent', '22222222-2222-2222-2222-222222222222');
    alter table public.campaign_leads enable row level security;
    create or replace function auth.uid() returns uuid
    language sql stable as $$
      select nullif(current_setting('gi.test_uid', true), '')::uuid
    $$;
    create or replace function public.gi_jwt_agent_id() returns text
    language sql stable as $$
      select coalesce(current_setting('gi.test_agent', true), '')
    $$;
    create or replace function public.gi_jwt_role() returns text
    language sql stable as $$
      select coalesce(current_setting('gi.test_role', true), '')
    $$;
    create or replace function public.gi_jwt_is_manager() returns boolean
    language sql stable as $$
      select coalesce(current_setting('gi.test_manager', true), '') = 'yes'
    $$;
    create policy campaign_leads_select_authenticated on public.campaign_leads
      for select to authenticated
      using (
        public.gi_jwt_role() in ('referent', 'רפרנטית')
        or (
          public.gi_jwt_agent_id() <> ''
          and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        )
      );
    create policy campaign_leads_insert_authenticated on public.campaign_leads
      for insert to authenticated
      with check (
        public.gi_jwt_role() in ('referent', 'רפרנטית')
        or (
          public.gi_jwt_agent_id() <> ''
          and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        )
      );
    create policy campaign_leads_update_authenticated on public.campaign_leads
      for update to authenticated
      using (
        public.gi_jwt_role() in ('referent', 'רפרנטית')
        or (
          public.gi_jwt_agent_id() <> ''
          and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        )
      )
      with check (true);
    create policy campaign_leads_delete_authenticated on public.campaign_leads
      for delete to authenticated
      using (public.gi_jwt_role() in ('referent', 'רפרנטית'));
    create policy z_block_anon_delete on public.campaign_leads
      as restrictive for delete to anon using (false);
  `;

  async function rowsOf(db){
    const out = await db.exec(sql);
    const last = out[out.length - 1];
    return last.rows || [];
  }

  async function asUser(db, agent, role, uid){
    await db.exec("reset role");
    await db.exec("select set_config('gi.test_agent', '" + agent + "', false)");
    await db.exec("select set_config('gi.test_role', '" + role + "', false)");
    await db.exec("select set_config('gi.test_uid', '" + (uid || "") + "', false)");
    await db.exec("set role authenticated");
  }

  async function rejected(fn){
    try {
      await fn();
      return "";
    } catch(err) {
      return String(err && err.message || err);
    }
  }

  {
    const db = new PGlite();
    await db.exec(base);
    await asUser(db, "s1", "agent", "11111111-1111-1111-1111-111111111111");
    const beforeStale = await rejected(() => db.exec(
      "insert into public.campaign_leads(id, assigned_agent_id, phone) values ('blocked-stale', 'a1', '1')"
    ));
    await asUser(db, "s2", "סוקרת", "33333333-3333-3333-3333-333333333333");
    const beforeHebrew = await rejected(() => db.exec(
      "insert into public.campaign_leads(id, assigned_agent_id, phone) values ('blocked-he', 'a1', '2')"
    ));
    await db.exec("reset role");
    assert(/row-level security/i.test(beforeStale), "a stale agent token cannot assign a lead before the patch");
    assert(/row-level security/i.test(beforeHebrew), "a Hebrew surveyor role cannot assign a lead before the patch");

    const first = await rowsOf(db);
    const details = first.map((row) => row.section + "=" + row.detail);
    assert(details.includes("write_policy=installed") && details.includes("changed=yes"), "the surveyor write path is installed");

    await asUser(db, "s1", "agent", "11111111-1111-1111-1111-111111111111");
    await db.exec("insert into public.campaign_leads(id, assigned_agent_id, phone) values ('stale', 'a1', '3')");
    const stale = await db.query("select assigned_agent_id from public.campaign_leads where id = 'stale'");
    await db.exec("reset role");
    assert(stale.rows[0].assigned_agent_id === "a1", "a stale agent token still assigns when the roster row is a surveyor");

    await asUser(db, "s2", "סוקרת", "33333333-3333-3333-3333-333333333333");
    await db.exec("insert into public.campaign_leads(id, assigned_agent_id, phone) values ('he', 'a1', '4')");
    const hebrew = await db.query("select id from public.campaign_leads where id = 'he'");
    await db.exec("update public.campaign_leads set phone = 'saved' where id = 'he'");
    const updated = await db.query("select phone from public.campaign_leads where id = 'he'");
    await db.exec("reset role");
    assert(hebrew.rows.length === 1, "a Hebrew surveyor role can assign the lead to another agent");
    assert(updated.rows[0].phone === "saved", "that surveyor can update the lead afterwards");

    await asUser(db, "s1", "referent", "11111111-1111-1111-1111-111111111111");
    await db.exec("insert into public.campaign_leads(id, assigned_agent_id, phone) values ('ref', 'a1', '5')");
    const asRef = await db.query("select count(*)::int as n from public.campaign_leads");
    await db.exec("reset role");
    assert(asRef.rows[0].n >= 2, "a referent still sees and can insert every lead");

    await asUser(db, "a1", "agent", "22222222-2222-2222-2222-222222222222");
    const own = await db.query("select id from public.campaign_leads where id = 'stale'");
    const agentInsert = await rejected(() => db.exec(
      "insert into public.campaign_leads(id, assigned_agent_id, phone) values ('nope', 's1', '9')"
    ));
    await db.exec("insert into public.campaign_leads(id, assigned_agent_id, phone) values ('mine', 'a1', '6')");
    await db.exec("reset role");
    assert(own.rows.length === 1, "the assigned agent can read the lead");
    assert(/row-level security/i.test(agentInsert), "a regular agent cannot insert another agent's lead");

    await db.exec("set role anon");
    const anonInsert = await rejected(() => db.exec(
      "insert into public.campaign_leads(id, assigned_agent_id, phone) values ('anon', 'a1', '0')"
    ));
    await db.exec("reset role");
    assert(/permission denied|row-level security/i.test(anonInsert), "anon cannot insert a lead");

    const second = await rowsOf(db);
    const again = second.map((row) => row.section + "=" + row.detail);
    assert(again.includes("write_policy=kept") && again.includes("changed=no"), "a second run leaves the policies alone");

    const existingInsert = await db.query("select count(*)::int as n from pg_policies where policyname = 'campaign_leads_insert_authenticated'");
    assert(existingInsert.rows[0].n === 1, "the original insert policy stays");
  }

  {
    const db = new PGlite();
    await db.exec(base);
    await db.exec(`
      drop policy campaign_leads_select_authenticated on public.campaign_leads;
      drop policy campaign_leads_insert_authenticated on public.campaign_leads;
      drop policy campaign_leads_update_authenticated on public.campaign_leads;
      drop policy campaign_leads_delete_authenticated on public.campaign_leads;
      create policy campaign_leads_all_authenticated on public.campaign_leads
        for all to authenticated using (true) with check (true);
    `);
    const first = await rowsOf(db);
    const details = first.map((row) => row.section + "=" + row.detail);
    assert(details.includes("write_policy=open") && details.includes("changed=no"), "an open signed-in policy is left in place");
    const extra = await db.query("select count(*)::int as n from pg_policies where policyname like 'gi_campaign_leads_referent_roster_%'");
    assert(extra.rows[0].n === 0, "open write does not add extra policies");
  }

  {
    const db = new PGlite();
    await db.exec(base);
    await db.exec("drop policy campaign_leads_insert_authenticated on public.campaign_leads");
    let blocked = "";
    try { await db.exec(sql); } catch(err) { blocked = String(err && err.message || err); }
    assert(/insert policy is missing; nothing saved/i.test(blocked), "a missing insert policy saves nothing");
  }
}

runDatabase().then(() => {
  if(failed){
    console.error("\nFAILED " + failed);
    process.exit(1);
  }
  console.log("\nOK");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
