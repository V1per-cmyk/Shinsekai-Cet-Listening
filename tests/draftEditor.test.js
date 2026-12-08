import assert from "node:assert/strict";
import test from "node:test";
import { removeDraftSegment } from "../frontend/draftEditor.js";

function fixture() {
  return {
    timing_verified: true,
    answers_verified: true,
    segments: [
      { id: "s1", start: 0, end: 4, text: "First text", translation: "First translation" },
      { id: "s2", start: 4, end: 8, text: "Second text", translation: "Second translation" },
      { id: "unused", start: 8, end: 10, text: "Unused", translation: "Unused translation" },
    ],
    questions: [
      { id: "q1", evidence: "s1", group_id: "" },
      { id: "q2", evidence: "s1", group_id: "conversation" },
      { id: "q3", evidence: "s2", group_id: "" },
    ],
  };
}

test("deleting unreferenced transcript also removes its translation without changing questions", () => {
  const material = fixture();
  const original = structuredClone(material);
  assert.equal(removeDraftSegment(material, "unused"), true);
  assert.deepEqual(material.segments, original.segments.slice(0, 2));
  assert.deepEqual(material.questions, original.questions);
  assert.equal(material.timing_verified, false);
  assert.equal(material.answers_verified, true);
});

test("referenced deletion without a valid replacement makes no partial changes", () => {
  for (const replacement of [null, "s1", "missing"]) {
    const material = fixture();
    const original = structuredClone(material);
    assert.equal(removeDraftSegment(material, "s1", replacement), false);
    assert.deepEqual(material, original);
  }
});

test("explicit reassignment preserves implicit and explicit question groups", () => {
  const material = fixture();
  assert.equal(removeDraftSegment(material, "s1", "s2"), true);
  assert.deepEqual(material.questions, [
    { id: "q1", evidence: "s2", group_id: "s1" },
    { id: "q2", evidence: "s2", group_id: "conversation" },
    { id: "q3", evidence: "s2", group_id: "" },
  ]);
  assert.equal(
    material.segments.some((segment) => segment.id === "s1"),
    false,
  );
  assert.equal(material.answers_verified, false);
  assert.equal(material.timing_verified, false);
  assert.ok(material.questions.every((q) => material.segments.some((s) => s.id === q.evidence)));
});

test("clearing the last transcript preserves its ID, range and valid question references", () => {
  const material = fixture();
  material.segments.splice(1);
  material.questions.splice(2);
  assert.equal(removeDraftSegment(material, "s1"), true);
  assert.deepEqual(material.segments, [{ id: "s1", start: 0, end: 4, text: "", translation: "" }]);
  assert.equal(material.questions[0].evidence, "s1");
  assert.equal(material.timing_verified, false);
});

test("a missing segment cannot change the draft", () => {
  const material = fixture();
  const original = structuredClone(material);
  assert.equal(removeDraftSegment(material, "missing", "s2"), false);
  assert.deepEqual(material, original);
});
