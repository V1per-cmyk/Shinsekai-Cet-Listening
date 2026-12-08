import assert from "node:assert/strict";
import test from "node:test";
import { identifyExamFile, matchExamFiles, selectPaper } from "../frontend/examFiles.js";

const file = (path) => ({
  name: path.split("/").at(-1),
  webkitRelativePath: path,
  arrayBuffer() {
    throw Error("Must not read before confirmation");
  },
});
const june = [
  ...[1, 2, 3].flatMap((set) => [
    file(`CET6/2025.06/真题PDF/2025.06六级真题第${set}套.pdf`),
    file(`CET6/2025.06/答案解析/2025.06英语六级解析第${set}套.pdf`),
  ]),
  file("CET6/2025.06/听力音频/2025年6月六级音频1.MP3"),
];

test("three Chinese-named papers share one monthly listening session and audio", () => {
  const plan = matchExamFiles(june);
  assert.equal(plan.sessions.length, 1);
  const row = plan.sessions[0];
  assert.equal(row.id, "CET6-2025-06");
  assert.equal(row.candidates.paper.length, 3);
  assert.equal(row.candidates.reference.length, 3);
  assert.equal(row.candidates.audio.length, 1);
  assert.equal(row.candidates.paper.find((c) => c.id === row.paperId).set, 1);
  assert.equal(row.candidates.reference.find((c) => c.id === row.referenceId).set, 1);
  assert.ok(row.audioId);
  assert.equal(plan.unmatched.length, 0);
});

test("underscore filenames pair answers by set and require choosing among multiple audio files", () => {
  const files = [1, 2, 3].flatMap((set) => [
    file(`CET6/2025.12/cet6_2025_12_${set}.pdf`),
    file(`CET6/2025.12/cet6_2025_12_${set}_ans.pdf`),
  ]);
  files.push(file("2025年12月六级听力第1套.mp3"), file("2025年12月六级听力第2套.mp3"));
  const row = matchExamFiles(files).sessions[0];
  assert.equal(row.id, "CET6-2025-12");
  assert.equal(row.audioId, "");
  assert.equal(row.candidates.audio.length, 2);
  selectPaper(row, row.candidates.paper[1].id);
  assert.equal(row.candidates.reference.find((c) => c.id === row.referenceId).set, 2);
});

test("exam level and month stay separate and conflicting directory names remain unmatched", () => {
  const files = [...june, file("CET4/2025.06/cet4_2025_06_1.pdf"), file("CET6/2026.06/cet6_2026_06_1.pdf")];
  assert.equal(matchExamFiles(files).sessions.length, 3);
  assert.equal(identifyExamFile(file("CET6/2025.06/cet6_2025_12_1.pdf")).session, "");
  assert.equal(identifyExamFile(file("CET4/2025.06/cet6_2025_06_1.pdf")).session, "");
});

test("duplicate source candidates are never chosen silently", () => {
  const row = matchExamFiles([...june, file("CET6/2025.06/备份/2025.06六级真题第1套.pdf")]).sessions[0];
  assert.equal(row.paperId, "");
});

test("selected image pages are bundled in natural order and unidentified files remain visible", () => {
  const plan = matchExamFiles([
    file("CET6/2025.06/真题PDF/page10.png"),
    file("CET6/2025.06/真题PDF/page2.png"),
    file("audio.mp3"),
    file("notes.pdf"),
    file("ignore.exe"),
  ]);
  assert.deepEqual(
    plan.sessions[0].candidates.paper[0].files.map((item) => item.file.name),
    ["page2.png", "page10.png"],
  );
  assert.equal(plan.unmatched.length, 2);
  assert.equal(plan.entries.length, 4);
});

test("batch count is bounded without opening files", () => {
  assert.throws(() => matchExamFiles(Array(513).fill(june[0])), /batch_file_limit/);
});
