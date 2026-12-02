/* מסך המכירות קורא לסיכום gi_daily_sales_screen ולא מוריד תיקי לקוחות.
   כרטיסי הדשבורד נשארים על המסלול הקודם.
   הרצה: node _test-daily-sales-screen-rpc.js
*/
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const ROOT = __dirname;
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase-gi-daily-sales-screen.sql"), "utf8");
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

function extractObjectMethod(src, methodName){
  const marked = src.match(new RegExp("\\n    (?:async )?" + methodName + "\\("));
  const start = marked ? marked.index : -1;
  if(start < 0 || !marked) return "";
  let i = start + marked[0].length;
  let depthParen = 1;
  while(i < src.length && depthParen > 0){
    const ch = src[i];
    if(ch === "(") depthParen += 1;
    else if(ch === ")") depthParen -= 1;
    i += 1;
  }
  const brace = src.indexOf("{", i);
  if(brace < 0) return "";
  let depth = 0;
  for(let j = brace; j < src.length; j += 1){
    const ch = src[j];
    if(ch === "{") depth += 1;
    else if(ch === "}"){
      depth -= 1;
      if(depth === 0) return src.slice(start, j + 1).trim();
    }
  }
  return "";
}

function sliceBetween(src, start, end){
  const i = src.indexOf(start);
  if(i < 0) return "";
  const j = src.indexOf(end, i + start.length);
  if(j < 0) return "";
  return src.slice(i, j);
}

console.log("1) syntax");
assert(spawnSync(process.execPath, ["--check", path.join(ROOT, "app.js")]).status === 0, "node --check app.js");
assert(spawnSync(process.execPath, ["--check", path.join(ROOT, "_test-daily-sales-screen-rpc.js")]).status === 0, "node --check this test");

console.log("\n2) הפונקציה בשרת מסכמת ולא מחזירה תיקים");
assert(sql.includes("CREATE OR REPLACE FUNCTION public.gi_daily_sales_screen("), "שם הפונקציה קבוע");
assert(!/create\s+or\s+replace\s+function\s+public\.gi_dashboard_sales_bundle/i.test(sql), "באנדל הדשבורד לא מוחלף");
assert(!/create\s+or\s+replace\s+function\s+public\.gi_dashboard_net_premium/i.test(sql), "נטו חודשי לא מוחלף");
assert(!/create\s+or\s+replace\s+function\s+public\.gi_policy_premium/i.test(sql), "נוסחת הפרמיה לא מוחלפת");
assert(!/create\s+or\s+replace\s+function\s+public\.gi_daily_sales_by_agent/i.test(sql), "הפונקציה הישנה לפי נציג לא מוחלפת");
assert(!/security\s+definer/i.test(sql), "הפונקציה רצה כקורא");
assert(sql.includes("SET search_path = public"), "החיפוש נשאר ב-public");
assert(sql.includes("public.gi_policy_premium(p)"), "בריאות ופרט אחרי הנחה");
assert(sql.includes("public.gi_dashboard_sale_stamp(p, l.created_at)"), "אותה חותמת מכירה של כרטיס היום");
assert(sql.includes("public.gi_dashboard_agent_in_scope"), "אותו סינון נציג");
assert(sql.includes("l.payload->'elementaryPolicies'"), "אלמנטרי נקרא מתוך אותו מעבר");
assert(!/app_meta/i.test(sql), "אין קריאה ל-app_meta");
const returns = sql.slice(sql.indexOf("RETURNS TABLE"), sql.indexOf("LANGUAGE sql"));
assert(!/\bpayload\b/i.test(returns), "התוצאה לא כוללת payload");
assert(sql.includes("agent_id text"), "חוזר מזהה נציג");
assert(sql.includes("premium numeric"), "חוזרת פרמיה מסוכמת");
assert(!/grant\s+execute[^;]*to\s+public/i.test(sql), "אין הרשאת public");
assert(!/create\s+policy|alter\s+policy|drop\s+policy|alter\s+table|update\s+public\.|delete\s+from|insert\s+into/i.test(sql), "אין שינוי שורות או הרשאות טבלה");

console.log("\n3) מסך המכירות לא מוריד תיקים");
const page = extractObjectMethod(app, "renderDailySalesPage");
const reload = extractObjectMethod(app, "reloadDailySalesFromServer");
const past = extractObjectMethod(app, "ensureSelectedDaySalesLoaded");
const mail = extractObjectMethod(app, "ensureMailTodaySalesLoaded");
assert(page.includes("ensureDailySalesScreenLoaded"), "המסך טוען את הסיכום");
assert(!page.includes("loadTodaySalesAfterDiscount"), "המסך לא קורא להורדת תיקים");
assert(!page.includes("loadSheets"), "המסך לא מושך את כל המאגר");
assert(!page.includes("ensureTodaySalesServerOverlay"), "המסך לא פותח את שליפת כרטיס היום");
assert(!page.includes("ensureMailTodaySalesLoaded"), "ציור המסך לא מוריד את שליפת המייל בנפרד");
assert(reload.includes("ensureDailySalesScreenLoaded"), "רענון חוזר על אותו סיכום");
assert(!reload.includes("loadSheets"), "רענון לא מושך את כל המאגר");
assert(!past.includes("loadTodaySalesAfterDiscount"), "יום קודם לא שומר תיקי לקוחות");
assert(mail.includes("ensureDailySalesScreenLoaded"), "המייל משתמש באותו סיכום");
assert(!mail.includes("loadTodaySalesAfterDiscount"), "המייל לא מוריד תיקים");

console.log("\n4) הדשבורד נשאר על המסלול הקודם");
const kpis = sliceBetween(app, "Storage.loadServerKpis = async function", "Storage.loadTodaySalesAfterDiscount = async function");
assert(kpis.includes('client.rpc("gi_dashboard_sales_bundle", args)'), "כרטיסי הדשבורד עדיין על הבאנדל");
assert(kpis.includes("if(Auth?.canViewAllCustomers?.() && Storage?.isHeavyRosterSession?.()) skipExtras = true"), "סשן כבד עדיין מדלג על פירוט מוצר");
const todayLoad = sliceBetween(app, "Storage.loadTodaySalesAfterDiscount = async function", "Storage.loadDashboardMonthSalesExact = async function");
assert(todayLoad.includes('selectExpr = "id,status,full_name,agent_name,agent_id,agent_role,is_archived,new_policies_count,created_at,updated_at,payload"'), "נפילת הדשבורד הקל עדיין יודעת לקרוא תיק");
assert(extractObjectMethod(app, "buildTodaySalesMetrics").includes("this._accumulateTodayHealthRiskSales(customersAll, todayRange)"), "כרטיס היום המקומי לא הוחלף");
assert(extractObjectMethod(app, "refreshKpis").includes("this.ensureTodaySalesServerOverlay()"), "רענון הדשבורד עדיין מעדכן את נמכר היום");

console.log("\n5) סיכום נציג: בריאות ופרט נשמרים, פנסיה יורדת, אלמנטרי נשאר");
const sectorSrc = extractObjectMethod(app, "_dailySalesScreenSector");
const bumpAgent = extractObjectMethod(app, "_bumpDailySalesAgent");
const bumpGroup = extractObjectMethod(app, "_bumpDailySalesGroup");
const finalize = extractObjectMethod(app, "_finalizeDailySalesGroups");
const reportSrc = extractObjectMethod(app, "_dailySalesReportFromScreenRows");
assert(!!sectorSrc && !!bumpAgent && !!bumpGroup && !!finalize && !!reportSrc, "חולצו בוני הדוח");
const box = {
  resolveDailySalesSector(product){
    if(product === "ריסק") return "סיכונים";
    if(product === "בריאות") return "בריאות";
    if(product === "פנסיה") return "פנסיה";
    return "";
  },
  dailySalesSectorSlug(){ return "x"; },
  formatDailySalesReportDateLabel(key){ return key; },
  toIsraelDateKey(){ return "2026-12-02"; }
};
vm.runInNewContext(
  [
    "function safeTrim(v){ return String(v == null ? '' : v).trim(); }",
    "this._dailySalesScreenSector = function " + sectorSrc.slice("_dailySalesScreenSector".length) + ";",
    "this._bumpDailySalesAgent = function " + bumpAgent.slice("_bumpDailySalesAgent".length) + ";",
    "this._bumpDailySalesGroup = function " + bumpGroup.slice("_bumpDailySalesGroup".length) + ";",
    "this._finalizeDailySalesGroups = function " + finalize.slice("_finalizeDailySalesGroups".length) + ";",
    "this._dailySalesReportFromScreenRows = function " + reportSrc.slice("_dailySalesReportFromScreenRows".length) + ";"
  ].join("\n"),
  box
);
const report = box._dailySalesReportFromScreenRows("2026-12-02", [
  { kind: "wizard", agent_id: "a1", agent_name: "מור לוי", product: "בריאות", company: "הראל", policies: 1, premium: 120.5 },
  { kind: "wizard", agent_id: "a1", agent_name: "מור לוי", product: "ריסק", company: "מגדל", policies: 2, premium: 80 },
  { kind: "wizard", agent_id: "a2", agent_name: "דנה כהן", product: "פנסיה", company: "כלל", policies: 1, premium: 400 },
  { kind: "elementary", agent_id: "a1", agent_name: "מור לוי", product: "רכב", company: "הפניקס", policies: 1, premium: 2400 }
]);
assert(report.fromScreenRpc === true, "הדוח מסומן כסיכום שרת");
assert(!JSON.stringify(report).includes("payload"), "אין תיק לקוח בדוח");
const sectors = report.groups.map((g) => g.agentName + ":" + g.sector + ":" + g.premium).sort();
assert(sectors.indexOf("מור לוי:בריאות:120.5") >= 0, "בריאות נשמרת אחרי הנחה");
assert(sectors.indexOf("מור לוי:סיכונים:80") >= 0, "ריסק נספר כפרט");
assert(sectors.indexOf("מור לוי:אלמנטרי:2400") >= 0, "אלמנטרי נשאר בעמודה שלו");
assert(!sectors.some((row) => row.indexOf("פנסיה") >= 0), "פנסיה לא נכנסת לטבלה");
assert(!sectors.some((row) => row.indexOf("דנה כהן") >= 0), "נציג עם פנסיה בלבד לא מופיע");
assert(report.companyBreakdown.length === 2, "פירוט החברות הוא רק בריאות ופרט");
assert(report.companyBreakdown[0].label === "הראל" && report.companyBreakdown[0].premium === 120.5, "החברה הגדולה בבריאות ראשונה");
assert(report.totalPremium === 200.5, "סה״כ בריאות ופרט לא כולל אלמנטרי");

if(failed){
  console.error("\nFAILED " + failed + " / " + (passed + failed));
  process.exit(1);
}
console.log("\nOK " + passed + " checks");
