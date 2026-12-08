import { element } from "./dom.js";
import { transcriptNode } from "./studyExtras.js";
export { element } from "./dom.js";

export function renderQuestions(attempt, t, command, replay, voice) {
  const container = document.getElementById("questions");
  container.replaceChildren();
  for (const [index, question] of attempt.questions.entries()) {
    const card = element("fieldset", "", "question");
    card.append(element("legend", `${question.number ?? index + 1}. ${question.prompt}`));
    for (const [key, text] of Object.entries(question.options)) {
      const label = element("label", "", "option");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = question.id;
      radio.value = key;
      radio.checked = attempt.answers[question.id] === key;
      radio.disabled = attempt.phase !== "answering";
      radio.addEventListener("change", () =>
        command("answer", {
          question_id: question.id,
          option: key,
          confidence: attempt.confidence[question.id] || "unsure",
        }),
      );
      label.append(radio, element("span", `${key}. ${text}`));
      card.append(label);
    }
    if (attempt.phase === "answering") {
      const confidence = document.createElement("select");
      confidence.className = "sk-select";
      confidence.setAttribute("aria-label", t("confidence"));
      for (const value of ["sure", "unsure", "guess"]) {
        const option = element("option", t(value));
        option.value = value;
        confidence.append(option);
      }
      confidence.value = attempt.confidence[question.id] || "unsure";
      confidence.disabled = !attempt.answers[question.id];
      confidence.onchange = () =>
        command("answer", {
          question_id: question.id,
          option: attempt.answers[question.id],
          confidence: confidence.value,
        });
      card.append(confidence);
    } else if (question.answer == null) {
      card.append(element("p", t("noReferenceAnswer"), "muted"));
    } else {
      card.append(
        element(
          "p",
          `${t(question.correct ? "correct" : "incorrect")} · ${t("answer")}: ${question.answer}`,
          question.correct ? "correct" : "incorrect",
        ),
        element("p", question.explanation),
      );
    }
    const actions = element("div", "", "question-actions");
    const hint = element("button", t("hint"));
    hint.hidden = question.hint_limit === 0;
    hint.disabled = (attempt.hints[question.id] || 0) >= (question.hint_limit ?? 2) || attempt.phase === "completed";
    hint.onclick = () => command("hint", { question_id: question.id });
    const listen = element("button", t("evidence"));
    listen.disabled = !attempt.timing_verified;
    listen.onclick = () => replay(attempt.segments.find((segment) => segment.id === question.evidence));
    const focused = attempt.discussion_question_id === question.id;
    const coach = element("button", t(focused ? "discussing" : "discussInChat"));
    coach.setAttribute("aria-pressed", String(focused));
    coach.disabled = !attempt.chat_enabled;
    coach.onclick = () => voice(question.id);
    actions.append(hint, listen, coach);
    card.append(actions);
    for (const hintText of question.hints) card.append(element("p", hintText, "hint"));
    if (question.evidence_text) card.append(element("blockquote", question.evidence_text));
    container.append(card);
  }
}

export function renderSegments(attempt, t, replay) {
  const container = document.getElementById("segments");
  container.replaceChildren();
  if (attempt.reveal && !attempt.segments.some((segment) => segment.text))
    container.append(element("p", t("transcriptUnavailable"), "muted"));
  for (const segment of attempt.segments) {
    if (!segment.text) continue;
    const button = element("button", t("relisten"), "segment");
    button.disabled = !attempt.timing_verified;
    button.onclick = () => replay(segment);
    container.append(transcriptNode(segment, attempt.annotations || []), button);
    if (segment.translation) container.append(element("p", segment.translation, "muted"));
  }
  document.getElementById("transcript-help").hidden = attempt.phase !== "answering";
  document.getElementById("reveal").textContent = t(attempt.reveal ? "hideTranscript" : "showTranscript");
  document.getElementById("reveal").disabled = attempt.phase === "answering";
}
