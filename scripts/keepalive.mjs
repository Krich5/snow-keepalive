// Logs in to the ServiceNow PDI via REST, then writes docs/status.json (last result + 120-run history).
import { readFileSync, writeFileSync } from "node:fs";

const { INSTANCE, SN_USER, SN_PASS, GITHUB_EVENT_NAME, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
if (!INSTANCE || !SN_USER || !SN_PASS) {
  console.error("Missing INSTANCE, SN_USER or SN_PASS secret");
  process.exit(1);
}
const auth = "Basic " + Buffer.from(`${SN_USER}:${SN_PASS}`).toString("base64");
const checks = [
  { name: "Users", path: "/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=user_name" },
  { name: "Incidents", path: "/api/now/table/incident?sysparm_limit=1&sysparm_fields=number" },
  { name: "Properties", path: "/api/now/table/sys_properties?sysparm_limit=1&sysparm_fields=name" },
];

let ok = true, reason = "";
const results = [];
for (const c of checks) {
  const t0 = Date.now();
  const res = { name: c.name, status: 0, ms: 0, ok: false };
  try {
    const r = await fetch(INSTANCE.replace(/\/$/, "") + c.path, {
      headers: { Authorization: auth, Accept: "application/json" },
    });
    const json = (r.headers.get("content-type") || "").includes("json");
    res.status = r.status;
    res.ok = r.ok && json;
    if (!r.ok) reason ||= r.status === 401 ? "401 unauthorized (credentials/MFA)" : `HTTP ${r.status}`;
    else if (!json) reason ||= "Non-JSON response (instance may be hibernating)";
  } catch (e) {
    reason ||= "Request failed: " + e.message;
  }
  res.ms = Date.now() - t0;
  if (!res.ok) ok = false;
  results.push(res);
  console.log(res.status, res.ms + "ms", c.name);
}

let history = [];
try { history = JSON.parse(readFileSync("docs/status.json", "utf8")).history || []; } catch {}
const entry = {
  time: new Date().toISOString(),
  ok,
  reason: ok ? "" : reason,
  trigger: GITHUB_EVENT_NAME === "schedule" ? "scheduled" : "manual",
  user: SN_USER,
  checks: results,
  avgMs: Math.round(results.reduce((a, r) => a + r.ms, 0) / results.length),
  runUrl: GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : "",
};
history = [entry, ...history].slice(0, 120);
const lastSuccess = (history.find((h) => h.ok) || {}).time || null;
writeFileSync("docs/status.json", JSON.stringify({ ...entry, lastSuccess, history }, null, 1) + "\n");
process.exit(ok ? 0 : 1);
