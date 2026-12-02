/* The installed app used to open /gemel-invest/ on the new domain and showed a white page.
   Run: node _test-apex-legacy-path.js
*/
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const ROOT = __dirname;
let failed = 0;

function assert(cond, msg) {
  if (cond) console.log("  PASS  " + msg);
  else {
    failed += 1;
    console.error("  FAIL  " + msg);
  }
}

const sw = fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
const bridge = fs.readFileSync(path.join(ROOT, "gemel-invest/index.html"), "utf8");

assert(spawnSync(process.execPath, ["--check", path.join(ROOT, "service-worker.js")]).status === 0, "service-worker.js parses");
assert(sw.includes("function legacyApexUrl") && sw.includes("onyxcrm.co.il") && sw.includes("www.onyxcrm.co.il"), "old path is rewritten only on the new domain");
assert(sw.includes('redirect: "manual"') && sw.includes("opaqueredirect"), "a cross-origin redirect is handed back to the browser");
assert(sw.includes("apex-legacy-v1"), "installed apps pick up a new service worker");
assert(!sw.includes("gemelinvest.github.io") || sw.indexOf("legacyApexUrl") < sw.indexOf("gemelinvest.github.io"), "the GitHub host keeps its real /gemel-invest/ path");
assert(manifest.start_url === "./" && manifest.scope === "./" && manifest.id === "./", "new installs open the folder the app was added from");
assert(bridge.includes('content="0;url=/"') && bridge.includes('location.replace("/")'), "the old path has a page that opens the root");

const fnSrc = sw.slice(sw.indexOf("function apexHost"), sw.indexOf("function isRedirectResponse"));
const sandbox = { URL };
vm.runInNewContext(fnSrc + "\nthis.legacyApexUrl = legacyApexUrl;", sandbox);
assert(sandbox.legacyApexUrl(new URL("https://onyxcrm.co.il/gemel-invest/")) === "https://onyxcrm.co.il/", "installed app opens the root");
assert(sandbox.legacyApexUrl(new URL("https://onyxcrm.co.il/gemel-invest/phone/?c=1")) === "https://onyxcrm.co.il/phone/?c=1", "a page under the old path keeps its query");
assert(sandbox.legacyApexUrl(new URL("https://www.onyxcrm.co.il/gemel-invest/app.js")) === "https://www.onyxcrm.co.il/app.js", "www uses the same root");
assert(sandbox.legacyApexUrl(new URL("https://gemelinvest.github.io/gemel-invest/")) === "", "the GitHub address is not redirected");
assert(sandbox.legacyApexUrl(new URL("https://onyxcrm.co.il/phone/")) === "", "a real root page stays where it is");

if (failed) {
  console.error("\n" + failed + " failed");
  process.exit(1);
}
console.log("\nall passed");
