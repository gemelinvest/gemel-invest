/**
 * The lead description match stays the same person and can use the text index.
 * Run: node _test-lead-select-indexed.js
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

const sql = fs.readFileSync(path.join(ROOT, "supabase-gi-lead-select-indexed.sql"), "utf8");
const code = sql
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");

console.log("1) the file only rewrites the description match");
assert(code.includes("like ((chr(37)"), "the match is a LIKE the text index can use");
assert(code.includes("escape chr(92)"), "percent and underscore in an id stay literal");
assert(!/grant\s+/i.test(code), "it does not grant anything");
assert(!/using\s*\(\s*true\s*\)/i.test(code), "it does not open a policy");
assert(!/security\s+definer/i.test(code), "it does not add a definer function");
assert(!/update\s+public\.campaign_leads/i.test(code), "it does not edit lead rows");
assert(!/delete\s+from\s+public\.campaign_leads/i.test(code), "it does not delete lead rows");
assert(!/drop policy/i.test(code), "it does not drop a policy");

async function runDatabase(){
  let PGlite;
  try {
    ({ PGlite } = require("/tmp/gi-pglite/node_modules/@electric-sql/pglite"));
  } catch(_e) {
    console.log("\n2) database fixture skipped (pglite not installed)");
    return;
  }
  console.log("\n2) database fixture");

  const setup = `
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    create table public.agents (id text primary key, name text);
    create table public.campaign_leads (
      id text primary key,
      assigned_agent_id text,
      updated_by_name text,
      description text,
      phone text
    );
    grant select on public.agents to authenticated;
    grant select, insert, update, delete on public.campaign_leads to authenticated;
    insert into public.agents(id, name) values
      ('elem1', 'Ilan'),
      ('a_1', 'Underscore'),
      ('pct', '100%');
    insert into public.campaign_leads(id, assigned_agent_id, description, phone) values
      ('mine', 'elem1', 'primary', '1'),
      ('by-id', 'a2', '{"additionalAgents":[{"id":"elem1","name":"Ilan"}]}', '2'),
      ('by-name', 'a2', '{"additionalAgents":[{"id":"stale","name":"Ilan"}]}', '3'),
      ('other', 'a2', '{"additionalAgents":[{"id":"someone","name":"Other"}]}', '4'),
      ('exact', 'a2', '{"id":"a_1"}', '5'),
      ('wild', 'a2', '{"id":"aX1"}', '6'),
      ('pct-exact', 'a2', '{"name":"100%"}', '7'),
      ('pct-wild', 'a2', '{"name":"100X"}', '8');
    alter table public.campaign_leads enable row level security;
    create function public.gi_jwt_agent_id() returns text language sql stable as $$
      select coalesce(current_setting('gi.test_agent', true), '')
    $$;
    create policy campaign_leads_select_authenticated on public.campaign_leads
      for select to authenticated
      using (
        public.gi_jwt_agent_id() <> ''
        and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        or (
          public.gi_jwt_agent_id() <> ''
          and strpos(coalesce(description, ''), '"id":"' || public.gi_jwt_agent_id() || '"') > 0
        )
        or exists (
          select 1 from public.agents a
          where a.id = public.gi_jwt_agent_id()
            and public.gi_jwt_agent_id() <> ''
            and coalesce(btrim(a.name), '') <> ''
            and strpos(coalesce(description, ''), '"name":"' || btrim(a.name) || '"') > 0
        )
      );
    create policy campaign_leads_update_authenticated on public.campaign_leads
      for update to authenticated
      using (
        public.gi_jwt_agent_id() <> ''
        and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        or (
          public.gi_jwt_agent_id() <> ''
          and strpos(coalesce(description, ''), '"id":"' || public.gi_jwt_agent_id() || '"') > 0
        )
      )
      with check (
        public.gi_jwt_agent_id() <> ''
        and coalesce(assigned_agent_id, '') = public.gi_jwt_agent_id()
        or (
          public.gi_jwt_agent_id() <> ''
          and strpos(coalesce(description, ''), '"id":"' || public.gi_jwt_agent_id() || '"') > 0
        )
      );
    create policy z_block_anon_delete on public.campaign_leads
      as restrictive for delete to anon using (false);
  `;

  async function idsFor(db, agent){
    await db.exec("set role authenticated");
    await db.exec("select set_config('gi.test_agent', '" + agent + "', false)");
    const seen = await db.query("select id from public.campaign_leads order by id");
    await db.exec("reset role");
    return seen.rows.map((row) => row.id).join(",");
  }

  const db = new PGlite();
  await db.exec(setup);
  const beforeIlan = await idsFor(db, "elem1");
  const beforeUnderscore = await idsFor(db, "a_1");
  const beforePct = await idsFor(db, "pct");
  assert(beforeIlan === "by-id,by-name,mine", "before: Ilan sees his lead, his id, and his name");
  assert(beforeUnderscore === "exact", "before: an underscore matches only that id");
  assert(beforePct === "pct-exact", "before: a percent sign in a name matches only that name");

  const out = await db.exec(sql);
  const last = out[out.length - 1];
  const details = (last.rows || []).map((row) => row.section + "=" + row.detail);
  assert(details.includes("select_policy=indexed"), "the select rule is rewritten");
  assert(details.includes("update_policy=indexed"), "the update rule is rewritten");
  assert(details.includes("changed=yes"), "the first run reports a change");
  assert(details.includes("updated_by_index=created"), "the updated-by index is created when missing");

  const afterIlan = await idsFor(db, "elem1");
  const afterUnderscore = await idsFor(db, "a_1");
  const afterPct = await idsFor(db, "pct");
  assert(afterIlan === beforeIlan, "Ilan sees the same leads after the rewrite");
  assert(afterUnderscore === beforeUnderscore, "an underscore still matches only that id");
  assert(afterPct === beforePct, "a percent sign in a name still matches only that name");

  const qual = await db.query("select qual from pg_policies where policyname = 'campaign_leads_select_authenticated'");
  assert(!/strpos/i.test(qual.rows[0].qual), "the stored select rule no longer uses strpos");
  assert(/like_escape|~~/i.test(qual.rows[0].qual), "the stored select rule is a LIKE");

  await db.exec("set role authenticated");
  await db.exec("select set_config('gi.test_agent', 'elem1', false)");
  await db.exec("update public.campaign_leads set phone = 'saved' where id = 'by-id'");
  await db.exec("update public.campaign_leads set phone = 'nope' where id = 'other'");
  await db.exec("reset role");
  const saved = await db.query("select phone from public.campaign_leads where id = 'by-id'");
  const other = await db.query("select phone from public.campaign_leads where id = 'other'");
  assert(saved.rows[0].phone === "saved", "the additional assignee can still update that lead");
  assert(other.rows[0].phone === "4", "another agent's lead still cannot be updated");

  const policies = await db.query("select count(*)::int as n from pg_policies where tablename = 'campaign_leads'");
  assert(policies.rows[0].n === 3, "no policy was added or dropped");
  const anon = await db.query("select count(*)::int as n from pg_policies where tablename = 'campaign_leads' and 'anon' = any (roles) and policyname <> 'z_block_anon_delete'");
  assert(anon.rows[0].n === 0, "anon still has no lead policy");

  const second = await db.exec(sql);
  const again = (second[second.length - 1].rows || []).map((row) => row.section + "=" + row.detail);
  assert(again.includes("changed=no") && again.includes("select_policy=kept"), "a second run leaves the rule alone");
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
