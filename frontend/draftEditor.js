import { element } from "./dom.js";

/** Keep the draft importable without silently changing question evidence or grouping. */
export function removeDraftSegment(material, segmentId, replacementId = null) {
  const index = material.segments.findIndex((segment) => segment.id === segmentId);
  if (index < 0) return false;
  if (material.segments.length === 1) {
    Object.assign(material.segments[0], { text: "", translation: "" });
  } else {
    const linked = material.questions.filter((question) => question.evidence === segmentId);
    if (linked.length && !material.segments.some((segment) => segment.id === replacementId && segment.id !== segmentId))
      return false;
    for (const question of linked) {
      // Unspecified groups previously used the evidence ID; preserve that grouping.
      if (!question.group_id) question.group_id = question.evidence;
      question.evidence = replacementId;
    }
    material.segments.splice(index, 1);
    if (linked.length) material.answers_verified = false;
  }
  material.timing_verified = false;
  return true;
}

/** A human review form is primary; JSON remains an optional advanced view. */
export function renderDraftEditor(material, container, t, changed) {
  container.replaceChildren();
  function field(parent, key, value, write, options = null, type = "text") {
    const label = element("label", "", "sk-field");
    label.append(element("span", t(key), "sk-label"));
    const input = options ? element("select") : element(type === "textarea" ? "textarea" : "input");
    if (options)
      for (const [value, title] of options) {
        const option = element("option", title);
        option.value = value;
        input.append(option);
      }
    else if (type !== "textarea") {
      input.type = type;
      input.className = "sk-input";
    }
    if (type === "textarea") input.rows = 3;
    input.value = value ?? "";
    input.oninput = () => {
      write(type === "number" ? Number(input.value) : input.value);
      changed(material);
    };
    label.append(input);
    parent.append(label);
    return input;
  }
  const source = element("div", "", "preference-grid");
  field(source, "materialTitle", material.title, (value) => (material.title = value));
  field(source, "sourceLabel", material.source, (value) => (material.source = value));
  field(source, "audioNameLabel", material.audio_name, (value) => (material.audio_name = value));
  for (const [key, title] of [
    ["answers_verified", "answersChecked"],
    ["timing_verified", "timingChecked"],
  ]) {
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.checked = !!material[key];
    input.onchange = () => {
      material[key] = input.checked;
      changed(material);
    };
    label.append(input, element("span", t(title)));
    source.append(label);
  }
  container.append(source);
  for (const question of material.questions) {
    const block = element("details", "", "card");
    block.append(element("summary", `${question.id} · ${question.prompt}`));
    field(block, "questionText", question.prompt, (value) => (question.prompt = value), null, "textarea");
    for (const key of ["A", "B", "C", "D"])
      field(block, key, question.options[key], (value) => (question.options[key] = value));
    field(block, "answer", question.answer, (value) => (question.answer = value || null), [
      ["", t("noReferenceAnswer")],
      ...["A", "B", "C", "D"].map((value) => [value, value]),
    ]);
    field(
      block,
      "typeLabel",
      question.question_type || "conversation",
      (value) => (question.question_type = value),
      ["conversation", "news", "passage", "lecture"].map((value) => [value, t(`type.${value}`)]),
    );
    field(block, "groupLabel", question.group_id || question.evidence, (value) => (question.group_id = value));
    field(
      block,
      "evidenceSegment",
      question.evidence,
      (value) => (question.evidence = value),
      material.segments.map((segment) => [segment.id, segment.id]),
    );
    field(
      block,
      "explanationLabel",
      question.explanation || "",
      (value) => (question.explanation = value),
      null,
      "textarea",
    );
    const skills = element("fieldset");
    skills.append(element("legend", t("skillTags")));
    for (const skill of ["vocabulary", "connected", "structure", "location", "distractor"]) {
      const label = element("label", "", "tag");
      const input = element("input");
      input.type = "checkbox";
      input.checked = (question.skills || []).includes(skill);
      input.onchange = () => {
        question.skills = input.checked
          ? [...new Set([...(question.skills || []), skill])]
          : (question.skills || []).filter((value) => value !== skill);
        changed(material);
      };
      label.append(input, element("span", t(`tag.${skill}`)));
      skills.append(label);
    }
    block.append(skills);
    container.append(block);
  }
  const transcripts = element("details", "", "card");
  transcripts.open = true;
  transcripts.append(element("summary", t("transcript")));
  for (const segment of material.segments) {
    const block = element("fieldset");
    block.append(element("legend", segment.id));
    field(block, "transcriptText", segment.text, (value) => (segment.text = value), null, "textarea");
    field(
      block,
      "translationLabel",
      segment.translation || "",
      (value) => (segment.translation = value),
      null,
      "textarea",
    );
    field(block, "startSeconds", segment.start, (value) => (segment.start = value), null, "number");
    field(block, "endSeconds", segment.end, (value) => (segment.end = value), null, "number");
    const last = material.segments.length === 1;
    const remove = element("button", t(last ? "clearSegment" : "deleteSegment"), "sk-btn--ghost");
    remove.type = "button";
    if (last) {
      remove.title = t("clearSegmentHelp");
      remove.disabled = !segment.text && !segment.translation;
    }
    const commitRemoval = (replacementId = null) => {
      if (!removeDraftSegment(material, segment.id, replacementId)) return;
      changed(material);
      renderDraftEditor(material, container, t, changed);
    };
    remove.onclick = () => {
      const linked = material.questions.filter((question) => question.evidence === segment.id);
      if (last || !linked.length) return commitRemoval();
      const replacement = element("div", "", "sk-stack");
      replacement.append(
        element("p", `${t("linkedQuestions")}: ${linked.map((question) => question.id).join(", ")}`, "sk-help"),
      );
      const label = element("label", "", "sk-field");
      label.append(element("span", t("replacementSegment"), "sk-label"));
      const select = element("select");
      const placeholder = element("option", t("chooseSegment"));
      placeholder.value = "";
      select.append(placeholder);
      for (const other of material.segments.filter((item) => item.id !== segment.id)) {
        const option = element("option", other.id);
        option.value = other.id;
        select.append(option);
      }
      label.append(select);
      const actions = element("div", "", "sk-row");
      const confirm = element("button", t("reassignAndDelete"));
      confirm.type = "button";
      confirm.disabled = true;
      select.onchange = () => {
        confirm.disabled = !select.value;
      };
      confirm.onclick = () => commitRemoval(select.value);
      const cancel = element("button", t("replaceCancel"));
      cancel.type = "button";
      cancel.onclick = () => {
        replacement.remove();
        remove.hidden = false;
      };
      actions.append(confirm, cancel);
      replacement.append(label, actions);
      remove.hidden = true;
      block.append(replacement);
    };
    block.append(remove);
    transcripts.append(block);
  }
  const add = element("button", t("addSegment"));
  add.onclick = () => {
    const last = material.segments.at(-1);
    material.segments.push({
      id: `s_${crypto.randomUUID().slice(0, 8)}`,
      text: "",
      translation: "",
      start: last?.end || 0,
      end: (last?.end || 0) + 1,
    });
    material.timing_verified = false;
    changed(material);
    renderDraftEditor(material, container, t, changed);
  };
  transcripts.append(add);
  container.append(transcripts);
}
