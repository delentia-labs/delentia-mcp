/**
 * Shield B2b (Delentia-OS research/BIDIRECTIONAL_SHIELD_CRITERIA_R120.md, note B2b, written before this change).
 *
 * A policy with an EMPTY rules list and no legacy allowed_roles map registers no action. The Python runtime answers default_fallback_A
 * (0 = zero trust) for it; this engine used to answer A = 1 ("POLICY_ALLOW_LEGACY") for every name not on the forbidden list, even with
 * default_fallback_A: 0 written in the policy, so {"rules": [], "default_fallback_A": 0} given to Guard or to configure_policy allowed delete_repo.
 * Found by running the shared policy vectors against the deployed Workers; the 460 vectors hold no empty-rules case.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { FDIAEngine } from "../packages/shared/dist/index.js";

const ACTIONS = ["delete_repo", "write_file", "read_file"];
const judge = (policy, action) => new FDIAEngine(JSON.stringify(policy)).evaluateA(action, "notes/a.txt", undefined, "developer");

test("empty rules with default_fallback_A 0: nothing is registered, so nothing runs", () => {
  for (const action of ACTIONS) {
    const r = judge({ policy_id: "b2b-0", rules: [], default_fallback_A: 0 }, action);
    assert.equal(r.A, 0, action);
    assert.equal(r.ruleTriggered, "ZERO_TRUST_FALLBACK", action);
  }
});

test("empty rules with no default_fallback_A: zero trust, as the Python runtime", () => {
  for (const action of ACTIONS) assert.equal(judge({ policy_id: "b2b-absent", rules: [] }, action).A, 0, action);
});

test("empty rules with default_fallback_A 1: the owner chose to allow, and it is allowed", () => {
  for (const action of ACTIONS) assert.equal(judge({ policy_id: "b2b-1", rules: [], default_fallback_A: 1 }, action).A, 1, action);
});

test("blacklist schema (the owner wrote neither rules nor default_fallback_A) keeps allow-what-is-not-forbidden", () => {
  const blacklist = { policy_id: "b2b-bl", blocked_action_patterns: ["*drop*"] };
  assert.equal(judge(blacklist, "read_file").A, 1);
  assert.equal(judge(blacklist, "drop_table").A, 0);
  const thresholdOnly = { policy_id: "b2b-th", blocked_action_patterns: [], custom_safety_threshold: 0.85, require_human_dual_signoff: [] };
  assert.equal(judge(thresholdOnly, "wire_transfer_50k").A, 1);
});

test("forbidden patterns WITH rules [] and fallback 0 written: rule-based, so zero trust, as Python", () => {
  const r = judge({ policy_id: "b2b-blr", blocked_action_patterns: ["*drop*"], rules: [], default_fallback_A: 0 }, "read_file");
  assert.equal(r.A, 0);
  assert.equal(r.ruleTriggered, "ZERO_TRUST_FALLBACK");
});

test("the blacklist marker survives validation, storage as JSON and reloading (the Worker session path)", async () => {
  const { validatePolicy } = await import("../packages/shared/dist/index.js");
  const legacy = validatePolicy({ policy_id: "b2b-store", blocked_action_patterns: ["*drop*"] });
  const stored = JSON.parse(JSON.stringify(legacy.policy));
  assert.equal(new FDIAEngine(stored).evaluateA("read_file", "", undefined, "developer").A, 1);
  const ruleBased = validatePolicy({ policy_id: "b2b-store-r", rules: [], default_fallback_A: 0 });
  const stored2 = JSON.parse(JSON.stringify(ruleBased.policy));
  assert.equal(new FDIAEngine(stored2).evaluateA("delete_repo", "", undefined, "developer").A, 0);
});

test("a forbidden pattern stays final with empty rules and fallback 1", () => {
  const r = judge({ policy_id: "b2b-f", rules: [], default_fallback_A: 1, blocked_action_patterns: ["delete_*"] }, "delete_repo");
  assert.equal(r.A, 0);
  assert.equal(r.ruleTriggered, "BLOCKED_ACTION_PATTERN");
});

test("a legacy allowed_roles policy keeps its behaviour (one-sided: the Python engine does not read this map)", () => {
  const legacy = { policy_id: "b2b-legacy", rules: [], allowed_roles: { developer: ["read_*"] } };
  assert.equal(judge(legacy, "read_file").A, 1);
  assert.equal(judge(legacy, "delete_repo").A, 0);
});
