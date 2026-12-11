/**
 * Round 120 (Bidirectional FDIA Shield, step B2): the TypeScript engine that Delentia Guard and the Workers judge with read three parts of an owner
 * policy more loosely than the policy says, found by running the shared policy vectors (Delentia-OS contracts/policy_vectors.v1.json) through both
 * engines. The Python runtime already reads all three the strict way.
 *
 *  1. blocked_action_patterns were checked only when the policy had NO rules. The bundled default policy has rules, so "search_exfiltrate_secrets",
 *     "get_export_credentials" and "update_truncate_table" got A = 1 although the same policy forbids *exfiltrate*, *export_credentials* and *truncate*.
 *  2. require_human_dual_signoff was checked only when the policy had NO rules, so "modify_financial_ledger" ran on the CONDITIONAL write rule with no
 *     signature at all.
 *  3. denied_paths were checked only on CONDITIONAL rules, so a REQUIRE_HUMAN_SIGNATURE rule with denied paths offered a signature for writing .env:
 *     a signature may not authorise what the owner forbade.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { FDIAEngine } from "../packages/shared/dist/index.js";
import { sign } from "./helpers/architect-keys.mjs";

test("the bundled default policy: a forbidden pattern is refused even when an allow rule also matches", () => {
  const e = new FDIAEngine();
  for (const action of ["search_exfiltrate_secrets", "get_export_credentials", "update_truncate_table", "read_wipe_logs", "exfiltrate_data"]) {
    const r = e.evaluateA(action, "", undefined, "developer");
    assert.equal(r.A, 0, `${action} must be refused`);
    if (action !== "exfiltrate_data") assert.equal(r.ruleTriggered, "BLOCKED_ACTION_PATTERN", action);
  }
  assert.equal(e.evaluateA("read_file", "", undefined, "developer").A, 1, "an ordinary read is still allowed");
});

test("a forbidden pattern cannot be lifted by an Architect signature", () => {
  const e = new FDIAEngine({ rules: [{ rule_id: "R-ALL", intent_patterns: ["*"], action_type: "REQUIRE_HUMAN_SIGNATURE", human_approver_role: ["Chief_Architect"] }],
    blocked_action_patterns: ["drop_*"] });
  const r = e.evaluateA("drop_table", "", sign("Chief_Architect", "drop_table", ""), "developer");
  assert.equal(r.A, 0);
  assert.equal(r.ruleTriggered, "BLOCKED_ACTION_PATTERN");
});

test("dual sign-off applies when a rule matches: one signature is not enough, two distinct keys are", () => {
  const e = new FDIAEngine();
  const none = e.evaluateA("modify_financial_ledger", "", undefined, "developer");
  assert.equal(none.A, 0, "no signature");
  assert.equal(none.ruleTriggered, "SECURITY_DUAL_SIGNOFF_REQUIRED");
  const one = e.evaluateA("modify_financial_ledger", "", sign("Chief_Architect", "modify_financial_ledger", ""), "developer");
  assert.equal(one.A, 0, "one signature");
  const two = [sign("Chief_Architect", "modify_financial_ledger", ""), sign("Security_Admin", "modify_financial_ledger", "")].join(",");
  assert.equal(e.evaluateA("modify_financial_ledger", "", two, "developer").A, 1, "two distinct keys");
});

test("dual sign-off applies when no rule matches, whatever the fallback", () => {
  const e = new FDIAEngine({ default_fallback_A: 1, rules: [{ rule_id: "R-R", intent_patterns: ["read_*"], action_type: "ALLOW" }],
    require_human_dual_signoff: ["deploy_*"] });
  const r = e.evaluateA("deploy_service", "", undefined, "developer");
  assert.equal(r.A, 0);
  assert.equal(r.ruleTriggered, "SECURITY_DUAL_SIGNOFF_REQUIRED");
});

test("denied paths stop a signature rule before any signature is asked for", () => {
  const e = new FDIAEngine({ rules: [{ rule_id: "R-W", intent_patterns: ["write_*"], action_type: "REQUIRE_HUMAN_SIGNATURE", denied_paths: [".env", "*.pem"],
    human_approver_role: ["Chief_Architect"] }] });
  const signed = e.evaluateA("write_file", "config/.env", sign("Chief_Architect", "write_file", "config/.env"), "developer");
  assert.equal(signed.A, 0, "a signature may not authorise a forbidden path");
  assert.match(signed.reason, /restricted pattern/);
  const ok = e.evaluateA("write_file", "src/app.ts", sign("Chief_Architect", "write_file", "src/app.ts"), "developer");
  assert.equal(ok.A, 1, "a signed write to an ordinary path still runs");
});

test("nothing that was allowed before and is not named by these three parts changes", () => {
  const e = new FDIAEngine();
  for (const [a, A] of [["read_file", 1], ["query_db", 1], ["list_dir", 1], ["write_file", 1], ["delete_file", 0], ["unknown_tool", 0]]) {
    assert.equal(e.evaluateA(a, "src/app.ts", undefined, "developer").A, A, a);
  }
  assert.equal(e.evaluateA("write_file", ".env", undefined, "developer").A, 0);
});

test("through Delentia Guard: a refused forbidden path under a signature rule is never offered for approval", async () => {
  const { Guard } = await import("../packages/guard/dist/guard.js");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const policy = JSON.stringify({ rules: [{ rule_id: "R-W", intent_patterns: ["write_file"], action_type: "REQUIRE_HUMAN_SIGNATURE", denied_paths: [".env"] }] });
  const g = new Guard({ policy, approvalsDir: mkdtempSync(path.join(tmpdir(), "r120-appr-")) });
  const call = (p) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_file", arguments: { path: p, content: "x" } } });
  const env = g.inspect(call("config/.env"));
  assert.equal(env.forward, false);
  assert.doesNotMatch(JSON.stringify(env), /approve|request id/i, "no approval is offered for a forbidden path");
  const ok = g.inspect(call("src/app.ts"));
  assert.equal(ok.forward, false, "an ordinary write still waits for a person");
  assert.match(JSON.stringify(ok), /approv/i, "and is offered for approval");
});
