#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const assert = require("assert");

const root = __dirname;
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const sql = fs.readFileSync(path.join(root, "supabase-gi-lead-assignee-ids.sql"), "utf8");
const indexSql = fs.readFileSync(path.join(root, "supabase-gi-lead-assignee-ids-index.sql"), "utf8");

function sliceBetween(source, start, end){
  const from = source.indexOf(start);
  assert(from >= 0, "missing " + start);
  const to = source.indexOf(end, from + start.length);
  assert(to > from, "missing end after " + start);
  return source.slice(from, to);
}

const refresh = sliceBetween(app, "async refresh(showToast){", "render(){");
assert(refresh.includes("_refreshCooldownMs") === false, "cooldown lives on the screen object");
assert(refresh.includes("this._refreshButtonIsLocked()"), "a locked click returns before the fetch");
assert(refresh.indexOf("this._refreshButtonIsLocked()") < refresh.indexOf('fetchAll({ scope: "mine" })'), "the lock is checked before fetchAll");
assert(refresh.includes("locked: true"), "a locked click sends no request");
assert(refresh.includes("_armRefreshCooldown"), "a finished click stays locked");
assert(!refresh.includes("skipDescription"), "manual refresh keeps the existing fetch call");

assert(app.includes("_refreshCooldownMs: 30000"), "the lock lasts 30 seconds");
assert(app.includes('btn.textContent = busy ? "מרענן" : "רענון"'), "the button says it is refreshing");

assert(app.includes("isCampaignLeadAssigneeIdsSchemaError"), "a missing column is detected");
assert(app.includes("probeAssigneeIdsInDb"), "the column is probed before use");
assert(app.includes("if(scope === \"mine\" && this.assigneeIdsInDb === true) skipDescription = true;"), "the description scan is skipped only after the column exists");
assert(app.includes("opts.assigneeIndex = true"), "the indexed filter is requested only after the column exists");
assert(app.includes('.in("assigned_agent_id", agentIds)'), "the old assigned filter remains for the fallback");
assert(app.includes('.ilike("description", descriptionIlike)'), "the description scan remains for the fallback");
assert(app.includes("additional_agent_ids.ov."), "the new filter uses the array overlap index");
assert(app.includes("this.assigneeIdsInDb === true"), "the column is written only when the probe says it exists");

assert(!/drop\s+policy/i.test(sql), "the script does not drop a policy");
assert(!/grant\s+/i.test(sql), "the script does not grant anon");
assert(/UPDATE public\.campaign_leads cl\s+SET additional_agent_ids = src\.ids/.test(sql), "the backfill writes only the new column");
assert(!/SET\s+description/i.test(sql), "the script does not rewrite description");
assert(/set\s+additional_agent_ids/i.test(sql), "the backfill writes only the new column");
assert(sql.includes("campaign_leads_select_authenticated"), "the installed select policy is checked");
assert(sql.includes("Nothing was saved."), "a failed check rolls the script back");
assert(indexSql.includes("CREATE INDEX CONCURRENTLY"), "the index is built outside the backfill transaction");
assert(!/policy/i.test(indexSql), "the index script does not touch a policy");

console.log("my-leads refresh lock: ok");
