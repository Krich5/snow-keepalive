// Logs in to the ServiceNow PDI via REST, then writes docs/status.json (last result + 30-run history).
import { readFileSync, writeFileSync } from "node:fs";

const { INSTANCE, SN_USER, SN_PASS } = process.env;
if (!INSTANCE || !SN_USER || !SN_PASS) {
  console.error("Missing INSTANCE, SN_USER or SN_PASS secret");
  process.exit(1);
}
const auth = "Basic " + Buffer.from(`${SN_USER}:${SN_PASS}`).toString("base64");
const paths = [
  "/api/now/table/sys_user?sysparm_limit=1&sysparm_fields=user_name",
  "/api/now/table/incident?sysparm_limit=1&sysparm_fields=number",
  "/api/now/table/sys_properties?sysparm_limit=1&sysparm_fields=name",
];

let ok = true, reason = "";
for (const p of paths) {
  try {
    const r = await fetch(INSTANCE.replace(/\/$/, "") + p, {
      headers: { Authorization: auth, Accept: "application/json" },
    });
    const json = (r.headers.get("content-type") || "").includes("json");
    console.log(r.status, json ? "json" : "non-json", p.split("?")[0]);
    if (!r.ok) { ok = false; reason ||= r.status === 401 ? "401 unauthorized (credentials/MFA)" : `HTTP ${r.status}`; }
    else if (!json) { ok = false; reason ||= "Non-JSON response (instance may be hibernating)"; }
  } catch (e) {
    ok = false; reason ||= "Request failed: " + e.message;
  }
}

let history = [];
try { history = JSON.parse(readFileSync("docs/status.json", "utf8")).history || []; } catch {}
const entry = { time: new Date().toISOString(), ok, reason: ok ? "" : reason };
history = [entry, ...history].slice(0, 30);
const lastSuccess = (history.find((h) => h.ok) || {}).time || null;
writeFileSync("docs/status.json", JSON.stringify({ ...entry, lastSuccess, history }, null, 2) + "\n");
process.exit(ok ? 0 : 1);
