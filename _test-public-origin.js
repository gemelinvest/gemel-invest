/* Public links use onyxcrm.co.il, not the GitHub Pages host.
   Run: node _test-public-origin.js
*/
"use strict";

const fs = require("fs");
const path = require("path");

let failed = 0;
function assert(cond, msg){
  if(cond) console.log("  PASS  " + msg);
  else { failed += 1; console.error("  FAIL  " + msg); }
}

const root = __dirname;
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const origin = "https://onyxcrm.co.il/";
const github = "gemelinvest.github.io";
const created = [
  ["app.js", origin + "disclosure.html?t="],
  ["app.js", origin + "collection-mail.html"],
  ["phone/phone.js", origin + "phone/review.html?c="],
  ["s.html", origin + "s.html"],
  ["s.html", origin + "gi-sign-icon.jpg?v=sign-og-v10"],
  ["disclosure.html", origin + "disclosure-og.jpg"],
  ["sign-go/disclosure-card.js", origin + "disclosure.html?t="],
  ["supabase/functions/gi-sign/og-disclosure-card.ts", origin + "disclosure.html?t="],
  ["supabase/functions/gi-collection-mail/index.ts", origin + "collection-mail.html"],
  ["supabase/functions/onyx-phone-push/index.ts", origin + "phone/"],
  ["scripts/onyx-phone-push.mjs", origin + "phone/"],
  ["supabase-onyx-review.sql", origin + "phone/review.html?c="],
  ["supabase-onyx-customer-portal.sql", origin + "phone/portal.html?c="]
];

created.forEach(([rel, needle]) => {
  const text = read(rel);
  assert(text.includes(needle), rel + " creates " + needle);
  assert(!text.includes(github), rel + " does not create a GitHub link");
});

const desktop = read("desktop/main.js");
assert(desktop.includes('const START_URL = "https://onyxcrm.co.il/"') && desktop.includes('"onyxcrm.co.il"') && desktop.includes('"www.onyxcrm.co.il"') && desktop.includes('"gemelinvest.github.io"'), "the desktop app opens the new domain and still accepts the old redirect");
assert(read("gi-sign.js").includes('SHARE_ORIGIN = "https://gi-go.rainy-reference.workers.dev"'), "the WhatsApp sign host stays the short domain");

const deploy = read("scripts/deploy-gi-sign.mjs");
assert(deploy.includes("onyx_review_mirror_card") && deploy.includes("onyx_customer_portal_mirror") && deploy.includes("replace(open_href"), "publishing rewrites stored customer links");

if(failed){
  console.error("\nFAILED " + failed);
  process.exit(1);
}
console.log("\nOK public origin");
