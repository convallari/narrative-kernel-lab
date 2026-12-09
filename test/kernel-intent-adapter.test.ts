import assert from "node:assert/strict";
import test from "node:test";

import { parseIntentDraft } from "../src/index.ts";

const validObject = {
  primaryActor: "ming",
  kind: "dialogue",
  summary: "The case is opened.",
  isPublic: false,
  audience: ["player"],
  witnesses: [],
  effects: [{ type: "satisfy_attractor", attractor: "case_opened" }],
};
const validJson = JSON.stringify(validObject);

test("parseIntentDraft accepts a well-formed draft", () => {
  const draft = parseIntentDraft(validJson);
  assert.equal(draft.primaryActor, "ming");
  assert.equal(draft.effects.length, 1);
});

test("parseIntentDraft rejects malformed JSON", () => {
  assert.throws(() => parseIntentDraft("{not json"));
});

test("parseIntentDraft rejects a primary actor outside the allowed scene", () => {
  const bad = JSON.stringify({ ...validObject, primaryActor: "stranger" });
  assert.throws(() => parseIntentDraft(bad, ["ming", "shen"]));
});

test("parseIntentDraft rejects an unknown effect type", () => {
  const bad = JSON.stringify({
    ...validObject,
    effects: [{ type: "explode_the_world" }],
  });
  assert.throws(() => parseIntentDraft(bad));
});

test("parseIntentDraft rejects set_fact without a value", () => {
  const bad = JSON.stringify({
    ...validObject,
    effects: [{ type: "set_fact", key: "x" }],
  });
  assert.throws(() => parseIntentDraft(bad));
});

test("parseIntentDraft parses a custom_state effect (set and remove)", () => {
  const withSet = JSON.stringify({
    ...validObject,
    effects: [{
      type: "custom_state",
      actor: "ming",
      domain: "reputation",
      key: "town",
      op: "set",
      value: 3,
      reason: "r",
    }],
  });
  const setDraft = parseIntentDraft(withSet);
  assert.equal(setDraft.effects[0]!.type, "custom_state");
  assert.deepEqual((setDraft.effects[0] as { value: unknown }).value, 3);

  const withRemove = JSON.stringify({
    ...validObject,
    effects: [{
      type: "custom_state",
      actor: "ming",
      domain: "reputation",
      key: "town",
      op: "remove",
      reason: "r",
    }],
  });
  const removeDraft = parseIntentDraft(withRemove);
  assert.equal(
    Object.prototype.hasOwnProperty.call(removeDraft.effects[0], "value"),
    false,
  );
});
