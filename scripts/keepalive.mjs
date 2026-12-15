// Real browser login to the ServiceNow PDI UI (Playwright), then writes docs/status.json.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const { INSTANCE, SN_USER, SN_PASS, GITHUB_EVENT_NAME, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
if (!INSTANCE || !SN_USER || !SN_PASS) { console.error("Missing INSTANCE, SN_USER or SN_PASS secret"); process.exit(1); }
const base = INSTANCE.replace(/\/$/, "");

const results = [];
let reason = "";
async function step(name, fn) {
  const t0 = Date.now(), res = { name, status: "", ms: 0, ok: false };
  try { const label = await fn(); res.ok = true; res.status = label || "OK"; }
  catch (e) { res.status = e.label || "Failed"; reason ||= e.message; }
  res.ms = Date.now() - t0; results.push(res); console.log(res.status, res.ms + "ms", name);
  return res.ok;
}
const fail = (label, msg) => Object.assign(new Error(msg), { label });

const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
page.setDefaultTimeout(45000);

let alive = await step("Instance awake", async () => {
  await page.goto(base + "/login.do", { waitUntil: "domcontentloaded" });
  if (/Instance Hibernating/i.test(await page.title()) || /Instance Hibernating/i.test(await page.content()))
    throw fail("Hibernating", "Instance is hibernating — wake it at developer.servicenow.com");
  await page.waitForSelector("#user_name");
  return "Awake";
});
if (alive) alive = await step("UI login", async () => {
  await page.fill("#user_name", SN_USER);
  await page.fill("#user_password", SN_PASS);
  await Promise.all([page.waitForURL((u) => !/login\.do/.test(u.pathname), { timeout: 45000 }).catch(() => {}), page.click("#sysverb_login")]);
  await page.waitForLoadState("domcontentloaded");
  if (/login\.do/.test(page.url()) || (await page.locator("#user_password").count())) throw fail("Rejected", "Login rejected (bad credentials or MFA)");
  return "Logged in";
});
if (alive) await step("Browse incidents", async () => {
  await page.goto(base + "/incident_list.do", { waitUntil: "domcontentloaded" });
  if (/login\.do/.test(page.url())) throw fail("Logged out", "Session not kept");
  return "OK";
});
if (alive) await step("Browse users", async () => {
  await page.goto(base + "/sys_user_list.do", { waitUntil: "domcontentloaded" });
  return "OK";
});
await browser.close();

const ok = results.every((r) => r.ok);
let history = [];
try { history = JSON.parse(readFileSync("docs/status.json", "utf8")).history || []; } catch {}
const entry = {
  time: new Date().toISOString(), ok, reason: ok ? "" : reason,
  hibernating: results.some((r) => r.status === "Hibernating"),
  trigger: GITHUB_EVENT_NAME === "schedule" ? "scheduled" : "manual", user: SN_USER, checks: results,
  avgMs: Math.round(results.reduce((a, r) => a + r.ms, 0) / results.length),
  runUrl: GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : "",
};
history = [entry, ...history].slice(0, 120);
const lastSuccess = (history.find((h) => h.ok) || {}).time || null;
writeFileSync("docs/status.json", JSON.stringify({ ...entry, lastSuccess, history }, null, 1) + "\n");
process.exit(ok ? 0 : 1);
