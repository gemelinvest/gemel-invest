/**
 * Customer finish must keep a signed-in JWT. After customers RLS closed
 * anon, a 401 retry as the public key looks like an RLS failure plus a
 * settings-function permission error.
 * Run: node _test-customer-save-session.js
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
let failed = 0;
let passed = 0;

function assert(cond, msg){
  if(cond){
    passed += 1;
    console.log("  PASS  " + msg);
  } else {
    failed += 1;
    console.error("  FAIL  " + msg);
  }
}

function extractMethod(src, name){
  const re = new RegExp("\\n\\s*(async\\s+)?" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\(");
  const m = re.exec(src);
  if(!m) return "";
  const start = m.index;
  let i = start + m[0].length;
  let paren = 1;
  let inStr = null;
  for(; i < src.length && paren > 0; i += 1){
    const ch = src[i];
    if(inStr){
      if(ch === "\\"){ i += 1; continue; }
      if(ch === inStr) inStr = null;
      continue;
    }
    if(ch === '"' || ch === "'" || ch === "`"){ inStr = ch; continue; }
    if(ch === "(") paren += 1;
    else if(ch === ")") paren -= 1;
  }
  while(i < src.length && /\s/.test(src[i])) i += 1;
  if(src[i] !== "{") return "";
  let depth = 0;
  for(; i < src.length; i += 1){
    const ch = src[i];
    if(ch === "{") depth += 1;
    else if(ch === "}"){
      depth -= 1;
      if(depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const wizard = fs.readFileSync(path.join(ROOT, "gi-wizard.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

console.log("1) expired JWT recovers instead of dropping to anon");
const recover = extractMethod(app, "recoverAuthSession");
assert(!!recover, "recoverAuthSession exists");
assert(recover.includes("refreshSession"), "recovery tries the refresh token first");
assert(recover.includes("openAgentSession"), "recovery can reopen with the PIN still in memory");
assert(recover.includes("sessionOnly: true"), "PIN recovery does not rewrite the Auth password");
const upsert = extractMethod(app, "upsertSingleRow");
assert(upsert.includes("recoverAuthSession({ force: true })"), "customer upsert force-recovers the session on 401");
assert(upsert.includes("_retriedAuth"), "customer upsert retries once after recovery");
assert(!upsert.includes("_retriedAnon"), "customer upsert does not retry as the public key");
assert(!upsert.includes("dropLocalAuthSession"), "a 401 does not sign the agent out");
const rest = extractMethod(app, "restRequest");
assert(rest.includes("recoverAuthSession({ force: true })"), "REST force-recovers the session on 401");
assert(rest.includes("_retriedAuth"), "REST retries once after recovery");
assert(!rest.includes("_retriedAnon"), "REST does not retry as the public key");
assert(!rest.includes("dropLocalAuthSession"), "REST 401 does not sign the agent out");

console.log("\n2) customer finish asks for a live session before the write");
const saveCust = wizard.slice(
  wizard.indexOf("async saveCompletedCustomer(){"),
  wizard.indexOf("stepCompletionMap(stepId){")
);
assert(saveCust.includes("recoverAuthSession"), "finish recovers the session first");
assert(saveCust.includes("החיבור לשרת פג. התנתק והתחבר מחדש, ואז שמור שוב."), "a missing session is explained in Hebrew");
assert(saveCust.includes("skipMeta: true"), "rescue persist does not call gi_app_settings_save");
assert(saveCust.includes("skipServerMerge: true"), "rescue persist does not reload settings first");

console.log("\n3) version resume no longer wipes the PIN before opening a session");
const completeAt = app.indexOf("const completeAgentLogin = async");
const complete = completeAt >= 0 ? app.slice(completeAt, completeAt + 4500) : "";
assert(complete.includes("openAgentSession(matched, Auth._sessionPin"), "resume still opens a session");
assert(complete.indexOf("openAgentSession(matched, Auth._sessionPin") < complete.indexOf("options.skipMfa === true && (safeTrim(options.desktopSecret)"), "PIN is still in memory when the session opens");
assert(complete.includes("options.skipMfa === true && (safeTrim(options.desktopSecret) || safeTrim(Auth._faceDesktopSecret))"), "only face login clears a leftover PIN, after the session opens");

console.log("\n4) browsers fetch the new files");
assert(html.includes("giCustSess=1"), "index.html asks browsers to load the session recovery");
assert(app.includes('"&giCustSess=1"'), "wizard href cache bust");
assert(app.includes('const GI_RELEASE_STAMP = "20261201-customer-save-session-v1"'), "publish stamp moved");
const sw = fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8");
assert(sw.includes("cust-sess-v1"), "service worker cache moved");

if(failed){
  console.error("\nFAILED " + failed + " / " + (failed + passed));
  process.exit(1);
}
console.log("\nOK " + passed + " checks");
