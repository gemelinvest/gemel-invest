#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const root = __dirname;
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const phone = fs.readFileSync(path.join(root, "phone/phone.js"), "utf8");
let failed = 0;
function assert(cond, msg){
  if(!cond){
    failed += 1;
    console.error("FAIL", msg);
  }
}

const missing = app.split("function directorySeedMissingFromExtras")[1].split("function rememberDirectorySeedOnServer")[0];
assert(missing.includes("!have.has(key)"), "a contact already saved is not copied again");
const remember = app.split("async function rememberDirectorySeedOnServer")[1].split("function listDirectoryContacts")[0];
assert(remember.includes("if(!canManageDirectoryContacts()) return"), "only a manager stores the directory");
assert(remember.includes("if(!directorySeedMissingFromExtras(seed, extras).length)"), "a complete directory is left as it is");
assert(remember.includes("directoryContactExtras = listDirectoryContacts()"), "the saved list keeps people added in the system");

const fetchActive = app.split("async fetchActive()")[2].split("async saveActive")[0];
const serverFirst = fetchActive.indexOf('source: "supabase"');
const seedSave = fetchActive.indexOf("saveActive(seed)");
assert(serverFirst > 0 && seedSave > serverFirst, "a report already stored is kept");
assert(fetchActive.includes("if(!fromLs)"), "a browser copy is not replaced on screen");
assert(!fetchActive.includes("gi_verify_agent_login"), "the handoff does not touch login");

assert(phone.includes("script.onerror = () => resolve([])"), "the phone directory still opens when the public file is gone");
assert(phone.includes("script.onerror = () => resolve(null)"), "the phone report still opens when the public file is gone");
assert(phone.includes('if (!res.error && res.data) return appointmentFromRaw(res.data)'), "the phone keeps the stored appointment report");
assert(phone.includes("!res.data && seed"), "the phone stores the public report only when the system has none");

if(failed){
  console.error(failed + " failed");
  process.exit(1);
}
console.log("OK");
