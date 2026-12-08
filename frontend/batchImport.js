import { request } from "./api.js";
import { element } from "./dom.js";
import { bundles, droppedFiles, matchExamFiles, selectPaper } from "./examFiles.js";
import { extractDocument, importWithAudio } from "./fileTransfer.js";
import { renderDraftEditor } from "./draftEditor.js";

const $ = (id) => document.getElementById(id);

export function initBatchImport(t, refresh, getMaterials, showError, notify) {
  let plan = null;
  let busy = false;
  let cancelled = false;
  let clearing = false;
  const cache = new Map();
  const selected = () => plan?.sessions.filter((session) => session.enabled && !session.imported) || [];
  const candidate = (session, kind) => session.candidates[kind].find((item) => item.id === session[`${kind}Id`]);
  const check = () => {
    if (cancelled) throw new Error("import_cancelled");
  };
  const progress = (name, percent = null) => {
    $("batch-progress").textContent = percent === null ? name : `${name} · ${percent}%`;
  };
  function invalidate(session) {
    clearing = false;
    session.error = "";
    session.draft = null;
    session.result = null;
    $("batch-confirm").checked = false;
  }
  function controls() {
    const pendingDraft = plan?.sessions.some((session) => session.draft && !session.imported);
    for (const id of ["batch-folder", "batch-files"]) $(id).disabled = busy || pendingDraft;
    $("batch-generate").disabled = busy || !selected().length || selected().some((s) => !s.paperId || !s.audioId);
    $("batch-generate").disabled ||= selected().every((s) => s.draft);
    $("batch-import").disabled = busy || !selected().length || selected().some((s) => !s.draft);
    $("batch-confirm").disabled = busy || !selected().length || selected().some((s) => !s.draft);
    $("batch-cancel").hidden = !busy;
    $("batch-clear").disabled = busy || !plan;
    $("batch-clear").textContent = t(clearing ? "batchConfirmClear" : "batchClear");
  }
  function render() {
    $("batch-plan").replaceChildren();
    if (!plan) {
      controls();
      return;
    }
    $("batch-unmatched").textContent = plan.unmatched.length ? `${t("batchUnmatched")}: ${plan.unmatched.length}` : "";
    for (const session of plan.sessions) {
      const row = element("section", "", "sk-card batch-session");
      const header = element("label", "", "tag");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.checked = session.enabled;
      checkbox.disabled = busy || session.imported;
      checkbox.onchange = () => {
        session.enabled = checkbox.checked;
        $("batch-confirm").checked = false;
        controls();
      };
      header.append(checkbox, element("strong", `${session.year}.${session.month} · ${session.level}`));
      row.append(header);
      if (session.imported) row.append(element("p", t("batchAlreadyImported"), "sk-help"));
      else {
        const sources = element("div", "", "batch-sources");
        for (const kind of ["paper", "reference", "audio"]) {
          const label = element("label", "", "sk-field");
          label.append(element("span", t(`batch.${kind}`), "sk-label"));
          const select = element("select");
          select.setAttribute("aria-label", `${session.id} · ${t(`batch.${kind}`)}`);
          select.disabled = busy;
          const empty = element("option", t(kind === "reference" ? "batchNoAnswer" : "batchChooseFile"));
          empty.value = "";
          select.append(empty);
          for (const item of session.candidates[kind]) {
            const option = element("option", item.label);
            option.value = item.id;
            select.append(option);
          }
          select.value = session[`${kind}Id`];
          select.onchange = () => {
            if (kind === "paper") selectPaper(session, select.value);
            else session[`${kind}Id`] = select.value;
            invalidate(session);
            render();
          };
          label.append(select);
          sources.append(label);
        }
        row.append(sources);
        if (!session.paperId || !session.audioId) row.append(element("p", t("batchMissingSource"), "sk-help"));
        if (session.error) {
          const key = `error.${session.error}`;
          row.append(element("p", t(key) === key ? t("error.request_failed") : t(key), "error"));
        }
        if (session.draft) {
          if (session.result.conflicting_questions?.length)
            row.append(element("p", t("conflictingQuestions"), "sk-help"));
          row.append(
            element(
              "p",
              `${t("questions")}: ${session.result.question_count} · ${t("missingAnswers")}: ${session.result.missing_answers.length}`,
              "sk-help",
            ),
          );
          const review = element("details");
          review.open = selected()[0] === session;
          review.append(element("summary", t("batchReview")));
          const editor = element("div");
          renderDraftEditor(session.draft, editor, t, (draft) => {
            session.draft = draft;
            clearing = false;
            $("batch-confirm").checked = false;
            controls();
          });
          review.append(editor);
          row.append(review);
        }
      }
      $("batch-plan").append(row);
    }
    controls();
  }
  function accept(files) {
    if (busy || plan?.sessions.some((session) => session.draft && !session.imported)) throw new Error("batch_unsaved");
    plan = matchExamFiles(files);
    notify("");
    cache.clear();
    clearing = false;
    $("batch-confirm").checked = false;
    const looseDocs = bundles(plan.unmatched.filter((item) => item.kind !== "audio"));
    const looseAudio = bundles(plan.unmatched.filter((item) => item.kind === "audio"));
    for (const session of plan.sessions) {
      session.candidates.paper.push(...looseDocs);
      session.candidates.reference.push(...looseDocs);
      session.candidates.audio.push(...looseAudio);
      session.imported = getMaterials().some(
        (material) =>
          material.exam_session === session.id || material.id === session.id.toLowerCase().replaceAll("-", "_"),
      );
      session.enabled = !session.imported;
    }
    progress(`${t("batchSessions")}: ${plan.sessions.length}`);
    if (!plan.sessions.length) {
      $("manual-import").open = true;
      notify(t("batchNoSession"));
    }
    render();
  }
  for (const id of ["batch-folder", "batch-files"])
    $(id).onchange = (event) => {
      try {
        accept(Array.from(event.target.files));
      } catch (failure) {
        showError(failure);
      }
      event.target.value = "";
    };
  $("batch-drop").ondragover = (event) => {
    event.preventDefault();
    $("batch-drop").classList.add("drag-over");
  };
  $("batch-drop").ondragleave = () => {
    $("batch-drop").classList.remove("drag-over");
  };
  $("batch-drop").ondrop = async (event) => {
    event.preventDefault();
    $("batch-drop").classList.remove("drag-over");
    try {
      accept(await droppedFiles(event.dataTransfer));
    } catch (failure) {
      showError(failure);
    }
  };
  $("batch-clear").onclick = () => {
    if (!clearing && plan?.sessions.some((s) => s.draft && !s.imported)) {
      clearing = true;
      controls();
      return;
    }
    plan = null;
    cache.clear();
    clearing = false;
    $("batch-confirm").checked = false;
    $("batch-unmatched").textContent = "";
    progress("");
    render();
  };
  $("batch-cancel").onclick = () => {
    cancelled = true;
    progress(t("batchCancelling"));
  };
  async function text(source) {
    if (!source) return "";
    const pieces = [];
    for (const item of source.files) {
      check();
      if (!cache.has(item.id)) {
        const result = await extractDocument(
          item.file,
          { page_start: 1, page_end: 40, listening_only: true },
          (percent) => progress(item.file.name, percent),
          check,
        );
        check();
        cache.set(item.id, result.text);
      }
      pieces.push(cache.get(item.id));
    }
    return pieces.join("\n\n");
  }
  async function work(operation) {
    if (busy) return;
    busy = true;
    clearing = false;
    notify("");
    cancelled = false;
    render();
    try {
      for (const session of selected()) {
        check();
        session.error = "";
        try {
          await operation(session);
        } catch (failure) {
          if (cancelled) throw failure;
          session.error = failure.message;
          showError(failure);
        }
      }
    } catch (failure) {
      if (cancelled) progress(t("batchCancelled"));
      else showError(failure);
    } finally {
      busy = false;
      $("batch-confirm").checked = false;
      render();
    }
  }
  $("batch-generate").onclick = () =>
    work(async (session) => {
      if (session.draft) return;
      const paper = candidate(session, "paper");
      const reference = candidate(session, "reference");
      const audio = candidate(session, "audio");
      if (!paper || !audio) throw new Error("batch_missing_source");
      const result = await request("draft", {
        paper: await text(paper),
        reference: await text(reference),
        title: `${session.year}.${session.month} · ${session.level}`,
        level: session.level,
        source: [...paper.files, ...(reference?.files || []), ...audio.files]
          .map((f) => f.path)
          .join(" | ")
          .slice(0, 1000),
        audio_name: audio.files[0].file.name,
      });
      check();
      if (!result.question_count) throw new Error("batch_no_questions");
      session.draft = {
        ...result.material,
        id: session.id.toLowerCase().replaceAll("-", "_"),
        exam_session: session.id,
      };
      session.result = result;
      progress(t("batchReview"));
    });
  $("batch-import").onclick = () => {
    if (!$("batch-confirm").checked) return showError(new Error("confirm_draft"));
    return work(async (session) => {
      if (!session.draft) throw new Error("confirm_draft");
      const source = candidate(session, "audio");
      await importWithAudio(
        session.draft,
        source.files[0].file,
        (percent) => progress(source.files[0].file.name, percent),
        check,
      );
      session.imported = true;
      session.enabled = false;
      session.draft = null;
      await refresh();
      progress(t("imported"));
    });
  };
  return { render, accept };
}
