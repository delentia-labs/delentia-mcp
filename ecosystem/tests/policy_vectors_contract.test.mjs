/**
 * Round 120 (Bidirectional FDIA Shield, step B2): one owner policy, one decision, whichever engine judges it.
 *
 * contracts/policy_vectors.v1.json is committed byte-identically in BOTH repositories (same SHA-256, asserted here and in Delentia-OS
 * rct_control_plane/tests/test_policy_vectors_b2_round120_real.py). It holds 460 cases: an owner policy, a tool call, and the intended verdict
 * (allow / ask / refuse), written from the documented intent, not from either engine. Each repository's CI checks its own engine against it,
 * so a change to the policy reading on one side breaks that side's build until both agree again.
 *
 * The verdict mapping is Delentia Guard's own: A > 0 -> allow; A = 0 from a REQUIRE_HUMAN_SIGNATURE rule, or the dual sign-off check -> ask
 * (a human could make it run); any other A = 0 -> refuse. The policy is given as a JSON string, as Guard loads --policy.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { FDIAEngine } from "../packages/shared/dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(path.join(here, "../contracts/policy_vectors.v1.json"));
const PINNED = "cab97921b71139d82d79f7d5b5d25f80a59f737433226f406720f61cabd3b341";

delete process.env.FDIA_ARCHITECT_KEYS_JSON;

const verdict = (c) => {
  const engine = new FDIAEngine(JSON.stringify(c.policy));
  const r = engine.evaluateA(c.tool, c.path, undefined, c.role);
  if (r.A > 0) return "allow";
  if (r.ruleTriggered === "SECURITY_DUAL_SIGNOFF_REQUIRED") return "ask";
  const rule = (engine.getPolicy().rules || []).find((x) => x.rule_id === r.ruleTriggered);
  return rule && rule.action_type === "REQUIRE_HUMAN_SIGNATURE" ? "ask" : "refuse";
};

test("the vectors are the same bytes as in Delentia-OS", () => {
  // a Windows checkout may turn LF into CRLF (this repository has no -text rule for contracts/): hash the LF form, which is what is committed
  assert.equal(createHash("sha256").update(raw.toString("utf8").replace(/\r\n/g, "\n")).digest("hex"), PINNED);
});

test("the TypeScript engine gives the intended verdict on every one of the 460 cases", () => {
  const body = JSON.parse(raw.toString("utf8"));
  assert.ok(body.cases.length >= 460);
  const wrong = body.cases.filter((c) => verdict(c) !== c.expected).map((c) => `${c.id}: expected ${c.expected}, got ${verdict(c)}`);
  assert.deepEqual(wrong, []);
});
