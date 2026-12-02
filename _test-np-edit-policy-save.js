/* עריכת שורת פוליסה שומרת את אותה שורה.
   שמירה לא מוסיפה שוב את כל המבוטחים ולא מכפילה שורות.
   הוספה חדשה, בלי מצב עריכה, עדיין כותבת שורה לכל מבוטח.
   הרצה: node _test-np-edit-policy-save.js
*/
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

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

function safeTrim(v){
  return String(v == null ? "" : v).trim();
}

const wiz = fs.readFileSync(path.join(ROOT, "gi-wizard.js"), "utf8");
assert(wiz.includes("if(this.editingPolicyId) return this.saveEditedPolicyFromSimulatorEntries(entries);"), "שמירה במצב עריכה לא נכנסת ללולאת הוספה");
assert(wiz.includes("saveEditedPolicyFromSimulatorEntries(entries){"), "עדכון השורה הקיימת יושב בפונקציה נפרדת");

const host = new Proxy({
  Wizard: {},
  safeTrim,
  escapeHtml: (s) => String(s == null ? "" : s),
  on(){}, $(){ return null; }, $$(){ return []; },
  nowISO: () => "2026-12-02T10:00:00.000Z",
  RiskSimulators: {
    hasCatalog(){ return true; },
    getHandler(){ return { open(){}, close(){} }; }
  }
}, {
  get(target, prop){
    if(prop in target) return target[prop];
    if(prop === "then") return undefined;
    return () => {};
  }
});

const sandbox = {
  __GI_WIZARD_HOST: host,
  console,
  Auth: { current: { name: "נציג בדיקה", role: "agent", id: "agent-1" } },
  window: { requestAnimationFrame(fn){ fn(); }, setTimeout(fn){ return fn(); }, clearTimeout(){}, showToast(){} },
  document: {
    getElementById(){ return null; },
    createElement(){ return { classList:{ add(){}, remove(){}, contains(){ return false; } }, appendChild(){}, querySelector(){ return null; }, querySelectorAll(){ return []; } }; },
    querySelectorAll(){ return []; },
    querySelector(){ return null; },
    addEventListener(){}, removeEventListener(){},
    body: { appendChild(){}, querySelector(){ return null; } }
  }
};
sandbox.globalThis = sandbox;
sandbox.window.document = sandbox.document;

vm.runInNewContext(wiz, sandbox, { filename: "gi-wizard.js" });
const W = host.Wizard;

W.render = () => {};
W.isOpen = true;
W.step = 5;
W.flowType = "health";
W.isElementaryFlow = () => false;
W.isMedicareCompany = () => false;
W.isCustomerPurchaseMode = () => false;
W.closeNpOpenSimulator = () => {};
W.insureds = [
  { id:"A", type:"primary", label:"דוד כהן", data:{ firstName:"דוד", lastName:"כהן" } },
  { id:"B", type:"spouse", label:"יעל כהן", data:{ firstName:"יעל", lastName:"כהן" } }
];

function payload(monthly, sum){
  return { ok:true, monthlyPremium: monthly, sumInsured: sum };
}

W.newPolicies = [];
W.editingPolicyId = null;
W.policyDraft = null;
W.ensurePolicyDraft();
W.policyDraft.company = "הפניקס";
W.policyDraft.type = "ריסק";
const idA = W.purchaseSimulatorInsured("A", payload(90, "400000"), null, { skipToast:true, skipRender:true });
W.policyDraft = null;
W.ensurePolicyDraft();
W.policyDraft.company = "כלל";
W.policyDraft.type = "סרטן";
const idB = W.purchaseSimulatorInsured("B", payload(22.5, "100000"), null, { skipToast:true, skipRender:true });
assert(idA && idB && idA !== idB, "שתי הוספות יוצרות שתי שורות");
assert((W.newPolicies || []).length === 2, "לפני עריכה יש שתי שורות");
const insuredIdsBefore = W.insureds.map((ins) => ins.id).join();

W.startEditNewPolicy(idA);
assert(W.editingPolicyId === idA, "עריכה נצמדת לשורה שנבחרה");
const saved = W.purchaseAllSimulatorInsureds([
  { insId:"A", company:"הפניקס", product:"ריסק", payload: payload(111, "450000"), label:"דוד כהן" },
  { insId:"B", company:"הפניקס", product:"ריסק", payload: payload(80, "300000"), label:"יעל כהן" }
]);
assert((W.newPolicies || []).length === 2, "שמירת עריכה לא מוסיפה שורת פוליסה");
assert((saved || []).length === 1 && saved[0].pid === idA, "השמירה מחזירה את אותה שורה");
assert(W.insureds.map((ins) => ins.id).join() === insuredIdsBefore, "רשימת המבוטחים לא שוכפלה");
const edited = (W.newPolicies || []).find((p) => p.id === idA);
const other = (W.newPolicies || []).find((p) => p.id === idB);
assert(!!edited && (edited.insuredIds || []).join() === "A", "השורה שנערכה נשארת על המבוטח שלה");
assert(Number(edited.premiumPerInsured.A) === 111, "הפרמיה ששונתה נשמרת על אותה שורה");
assert(edited.sumInsuredPerInsured.A === "450000", "סכום הביטוח ששונה נשמר על אותה שורה");
assert(edited.company === "הפניקס" && edited.type === "ריסק", "חברה ומוצר של השורה שנערכה נשמרים");
assert(!!other && Number(other.premiumPerInsured.B) === 22.5, "השורה השנייה לא השתנתה");
assert(other.company === "כלל" && other.type === "סרטן", "השורה השנייה נשארת על החברה והמוצר שלה");
assert(W.editingPolicyId == null, "אחרי שמירה יוצאים ממצב עריכה");

W.newPolicies = [];
W.editingPolicyId = null;
W.policyDraft = null;
W.ensurePolicyDraft();
W.policyDraft.company = "הפניקס";
W.policyDraft.type = "ריסק";
W.policyDraft.insuredMode = "couple";
W.policyDraft.insuredIds = ["A", "B"];
W.policyDraft.insuredId = "A";
W.policyDraft.premiumPerInsured = { A:"90.00", B:"70.00" };
W.policyDraft.sumInsuredPerInsured = { A:"400000", B:"400000" };
const coupleId = W.addDraftPolicy({ skipRender:true });
assert((W.newPolicies || []).length === 1, "פוליסה זוגית נשמרת כשורה אחת");
W.startEditNewPolicy(coupleId);
W.purchaseAllSimulatorInsureds([
  { insId:"A", company:"הפניקס", product:"ריסק", payload: payload(95, "400000"), label:"דוד כהן" },
  { insId:"B", company:"הפניקס", product:"ריסק", payload: payload(75, "400000"), label:"יעל כהן" }
]);
assert((W.newPolicies || []).length === 1, "שמירת פוליסה זוגית לא מפצלת לשורות");
const couple = (W.newPolicies || []).find((p) => p.id === coupleId);
assert(!!couple && couple.insuredMode === "couple", "השורה הזוגית נשארת זוגית");
assert((couple.insuredIds || []).join() === "A,B", "שני המבוטחים נשארים על אותה שורה");
assert(Number(couple.premiumPerInsured.A) === 95 && Number(couple.premiumPerInsured.B) === 75, "שתי הפרמיות המעודכנות נשמרות על אותה שורה");
assert(W.insureds.length === 2, "גם בעריכה זוגית לא נוצרים מבוטחים חדשים");

W.newPolicies = [];
W.editingPolicyId = null;
W.policyDraft = null;
W.ensurePolicyDraft();
W.policyDraft.company = "הפניקס";
W.policyDraft.type = "ריסק";
const added = W.purchaseAllSimulatorInsureds([
  { insId:"A", company:"הפניקס", product:"ריסק", payload: payload(90, "400000"), label:"דוד כהן" },
  { insId:"B", company:"הפניקס", product:"ריסק", payload: payload(70, "300000"), label:"יעל כהן" }
]);
assert((added || []).length === 2 && (W.newPolicies || []).length === 2, "בלי עריכה עדיין נוסףת שורה לכל מבוטח");
assert((W.newPolicies.find((p) => (p.insuredIds || [])[0] === "A") || {}).company === "הפניקס", "שורת ההוספה של המבוטח הראשון נשמרת");
assert((W.newPolicies.find((p) => (p.insuredIds || [])[0] === "B") || {}).type === "ריסק", "שורת ההוספה של המבוטח השני נשמרת");

console.log("\n" + passed + " passed, " + failed + " failed");
if(failed) process.exit(1);
