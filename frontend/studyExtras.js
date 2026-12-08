import { request } from "./api.js";
import { element } from "./dom.js";

const $ = (id) => document.getElementById(id);
let toolsSignature = "";
let historySignature = "";
let draftAttempt = null;
const dictationDrafts = new Map();

export function transcriptNode(segment, annotations) {
  const node = element("p", "", "transcript-text");
  node.dataset.segmentId = segment.id;
  const chars = Array.from(segment.text || "");
  const marks = annotations.filter((annotation) => annotation.segment_id === segment.id);
  const edges = [...new Set([0, chars.length, ...marks.flatMap((mark) => [mark.start, mark.end])])].sort(
    (a, b) => a - b,
  );
  for (let i = 1; i < edges.length; i++) {
    const [start, end] = [edges[i - 1], edges[i]];
    const marked = marks.some((mark) => mark.start <= start && mark.end >= end);
    node.append(element(marked ? "mark" : "span", chars.slice(start, end).join("")));
  }
  return node;
}

function selection() {
  const selected = window.getSelection();
  if (!selected || selected.rangeCount !== 1 || selected.isCollapsed) throw new Error("select_transcript");
  const range = selected.getRangeAt(0);
  const parent = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const container = parent.closest("[data-segment-id]");
  if (!container || !$("segments").contains(container) || !container.contains(range.endContainer))
    throw new Error("select_transcript");
  const before = range.cloneRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const start = Array.from(before.toString()).length;
  return { segment_id: container.dataset.segmentId, start, end: start + Array.from(range.toString()).length };
}

export function renderStudyTools(attempt, t, send, replay, pauseAndSend, showError) {
  $("study-summary").textContent =
    `${t(attempt.companion_mode === "guided" ? "guided" : "independent")} · ${t(`pace.${attempt.pace || "exam"}`)} · ${t("part")} ${(attempt.group_index || 0) + 1}/${attempt.group_count || 1}`;
  const signature = JSON.stringify([
    attempt.answers_verified,
    document.documentElement.lang,
    attempt.id,
    attempt.group_index,
    attempt.phase,
    attempt.reveal,
    attempt.annotations,
    attempt.dictation_results,
    attempt.sentence_dictation,
  ]);
  if (!attempt.answers_verified) $("study-summary").textContent += ` · ${t("answersUnverified")}`;
  $("annotation-tools").hidden = !attempt.reveal;
  if (signature === toolsSignature) return;
  toolsSignature = signature;
  if (draftAttempt !== attempt.id) {
    dictationDrafts.clear();
    draftAttempt = attempt.id;
  }
  for (const [id, kind] of [
    ["mark-word", "word"],
    ["mark-sentence", "sentence"],
  ]) {
    $(id).disabled = !attempt.reveal || attempt.phase === "answering";
    $(id).onclick = async () => {
      try {
        await send("annotate", { ...selection(), kind });
      } catch (failure) {
        showError(failure.message);
      }
    };
  }
  $("annotations").replaceChildren();
  for (const annotation of attempt.annotations || []) {
    const segment = attempt.segments.find((segment) => segment.id === annotation.segment_id);
    const text =
      annotation.text ||
      Array.from(segment?.text || "")
        .slice(annotation.start, annotation.end)
        .join("");
    const row = element("div", "", "annotation-row");
    row.append(element("p", text || `${t(`mark.${annotation.kind}`)} · ${annotation.segment_id}`));
    const ask = element("button", t("sendAnnotation"));
    const question = element("input");
    question.className = "sk-input";
    question.type = "text";
    question.maxLength = 2000;
    question.placeholder = t("annotationQuestion");
    question.setAttribute("aria-label", t("annotationQuestion"));
    ask.disabled = !attempt.chat_enabled;
    ask.onclick = async () => {
      ask.disabled = true;
      try {
        await pauseAndSend({ annotation_id: annotation.id, question: question.value });
        $("companion-status").textContent = t("sentToChat");
      } catch (failure) {
        showError(failure.message);
      } finally {
        ask.disabled = !attempt.chat_enabled;
      }
    };
    const remove = element("button", t("removeMark"));
    remove.onclick = () => send("remove_annotation", { annotation_id: annotation.id });
    row.append(question, ask, remove);
    $("annotations").append(row);
  }
  $("sentence-dictation").replaceChildren();
  for (const [index, segment] of (attempt.dictation_segments || []).entries()) {
    const block = element("div", "", "annotation-row");
    const label = element("label", `${t("segment")} ${index + 1}`, "sk-field");
    const input = element("textarea");
    input.rows = 3;
    input.maxLength = 2000;
    input.value = dictationDrafts.get(segment.id) ?? attempt.sentence_dictation?.[segment.id] ?? "";
    input.oninput = () => dictationDrafts.set(segment.id, input.value);
    label.append(input);
    const save = element("button", t("saveDictation"));
    save.onclick = async () => {
      const value = input.value;
      await send("sentence_dictation", { segment_id: segment.id, text: value });
      if (dictationDrafts.get(segment.id) === value) dictationDrafts.delete(segment.id);
    };
    const listen = element("button", t("relisten"));
    listen.disabled = !attempt.timing_verified;
    listen.onclick = () => replay(segment);
    block.append(label, save, listen);
    const result = attempt.dictation_results?.[segment.id];
    if (result) {
      block.append(element("p", `${t("textMatch")}: ${result.accuracy}%`));
      const parts = element("div", "", "diff-parts");
      for (const part of result.parts) {
        const fragment = element(
          "span",
          part.kind === "equal" ? part.actual : `${part.actual || "∅"} → ${part.expected || "∅"}`,
          `diff-${part.kind}`,
        );
        parts.append(fragment);
      }
      block.append(parts);
    }
    $("sentence-dictation").append(block);
  }
}

export function renderHistory(review, t, showError) {
  if (!review) return;
  const signature = JSON.stringify([document.documentElement.lang, review]);
  if (signature === historySignature) return;
  historySignature = signature;
  $("weakness-summary").textContent = review.weaknesses.length
    ? `${t("recommendation")}: ${review.weaknesses.map((skill) => `${t(`tag.${skill}`)} (${review.skill_counts[skill]})`).join(" · ")}`
    : "";
  $("history-list").replaceChildren();
  for (const record of review.records) {
    const row = element("div", "", "history-row");
    row.append(
      element(
        "p",
        `${record.title || record.material_id} · ${record.score}/${record.total} · ${new Date(record.completed_at * 1000).toLocaleDateString()}`,
      ),
    );
    row.append(
      element(
        "p",
        `${t("wrongQuestions")}: ${(record.wrong_ids || []).join(", ") || "0"} · ${t("annotationCount")}: ${record.annotation_count || 0}`,
      ),
    );
    const view = element("button", t("viewRecord"));
    view.onclick = async () => {
      try {
        const attempt = await request("record", { record_id: record.id });
        const detail = $("record-detail");
        detail.replaceChildren(element("h3", attempt.title), element("p", attempt.dictation || t("noNotes")));
        for (const q of attempt.questions)
          detail.append(
            element("p", `${q.id} · ${q.prompt} · ${attempt.answers[q.id] || "∅"} → ${q.answer || "∅"}`),
            element("p", q.explanation || ""),
          );
        for (const segment of attempt.segments) detail.append(transcriptNode(segment, attempt.annotations || []));
        for (const [segmentId, text] of Object.entries(attempt.sentence_dictation || {}))
          detail.append(element("p", `${segmentId}: ${text}`));
        for (const annotation of attempt.annotations || [])
          if (annotation.note) detail.append(element("p", annotation.note));
      } catch (failure) {
        showError(failure.message);
      }
    };
    row.append(view);
    $("history-list").append(row);
  }
}
