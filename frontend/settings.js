import { request, fingerprint } from "./api.js";
import { loadLocale } from "./locale.js";
import { renderDraftEditor } from "./draftEditor.js";
import { renderLibrary } from "./materialLibrary.js";
import { initBatchImport } from "./batchImport.js";
import { extractDocument, importWithAudio } from "./fileTransfer.js";

const $ = (id) => document.getElementById(id);
let t = (key) => key;
let snapshot;
let audio = { name: "", sha256: "" };
let extracting = false;
const batch = initBatchImport(
  (key) => t(key),
  refresh,
  () => snapshot?.materials || [],
  error,
  (message) => {
    $("status").textContent = message;
    $("error").hidden = true;
  },
);
function showDraft(material) {
  $("manual-import").open = true;
  $("import-options").open = false;
  $("extracted-reference").open = false;
  $("additional-reference").open = false;
  const change = (draft) => {
    $("material-draft").value = JSON.stringify(draft, null, 2);
    $("confirm-draft").checked = false;
  };
  change(material);
  renderDraftEditor(material, $("draft-editor"), t, change);
}
$("apply-json").onclick = () => {
  try {
    showDraft(JSON.parse($("material-draft").value));
  } catch {
    error(new Error("invalid_material"));
  }
};
$("material-draft").oninput = () => {
  $("confirm-draft").checked = false;
};
function error(failure) {
  const key = `error.${failure.message}`;
  $("error").textContent = t(key) === key ? t("error.request_failed") : t(key);
  $("error").hidden = false;
}
async function refresh() {
  snapshot = await request("snapshot");
  renderLibrary($("library"), snapshot, t, refresh, error, (message) => {
    $("status").textContent = message;
    $("error").hidden = true;
  });
  for (const key of ["level", "companion_mode", "pace", "mode"]) $("default-" + key).value = snapshot.settings[key];
}
async function importMaterial(material) {
  $("error").hidden = true;
  await refresh();
  if (audio.file)
    await importWithAudio(material, audio.file, (percent) => {
      $("status").textContent = `${t("savingAudio")} · ${percent}%`;
    });
  else
    await request("command", {
      action: "import",
      payload: { material },
      expected_version: snapshot.version,
      command_id: crypto.randomUUID(),
    });
  await refresh();
  $("status").textContent = t("imported");
  $("confirm-draft").checked = false;
  audio = { name: "", sha256: "" };
  $("draft-audio").value = "";
  $("draft-audio-name").textContent = "";
}
async function extract(file) {
  return extractDocument(
    file,
    { page_start: Number($("page-start").value), page_end: Number($("page-end").value) },
    (percent) => {
      $("status").textContent = `${t("extracting")} ${file.name} · ${percent}%`;
    },
  );
}
for (const [input, output] of [
  ["paper-files", "paper-text"],
  ["reference-files", "reference-text"],
]) {
  $(input).onchange = async (event) => {
    if (extracting) return;
    extracting = true;
    for (const id of ["paper-files", "reference-files", "make-draft", "save-draft"]) $(id).disabled = true;
    try {
      for (const file of event.target.files) {
        const result = await extract(file);
        $(output).value += ($(output).value ? "\n\n" : "") + result.text;
        $("status").textContent =
          `${t("extracted")} · ${result.pages}/${result.total_pages} · OCR ${result.ocr_pages.length}`;
      }
    } catch (failure) {
      error(failure);
    } finally {
      extracting = false;
      for (const id of ["paper-files", "reference-files", "make-draft", "save-draft"]) $(id).disabled = false;
      event.target.value = "";
    }
  };
}
$("draft-audio").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 200 * 1024 * 1024) throw new Error("audio_too_large");
    audio = { name: file.name, sha256: await fingerprint(file), file };
    $("draft-audio-name").textContent = file.name;
  } catch (failure) {
    error(failure);
  }
};
$("make-draft").onclick = async () => {
  try {
    const result = await request("draft", {
      paper: $("paper-text").value,
      reference: $("reference-text").value,
      transcript: $("transcript-text").value,
      answer_key: $("answer-key").value,
      title: $("draft-title").value,
      level: $("draft-level").value,
      source: $("draft-source").value || t("localDocuments"),
      question_type: $("draft-type").value,
      audio_name: audio.name,
      audio_sha256: audio.sha256,
    });
    showDraft(result.material);
    $("confirm-draft").checked = false;
    $("draft-summary").textContent =
      `${t("questions")}: ${result.question_count} · ${t("missingAnswers")}: ${result.missing_answers.join(", ") || "0"} · ${t("unverifiedSource")}`;
    if (result.conflicting_questions?.length) $("draft-summary").textContent += ` · ${t("conflictingQuestions")}`;
  } catch (failure) {
    error(failure);
  }
};
$("save-draft").onclick = async () => {
  try {
    if (!$("confirm-draft").checked) throw new Error("confirm_draft");
    await importMaterial(JSON.parse($("material-draft").value));
  } catch (failure) {
    error(failure instanceof SyntaxError ? new Error("invalid_material") : failure);
  }
};
$("import-json").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 150000) throw new Error("invalid_material");
    audio = { name: "", sha256: "" };
    $("draft-audio-name").textContent = "";
    showDraft(JSON.parse(await file.text()));
    $("confirm-draft").checked = false;
    $("status").textContent = t("reviewDraft");
  } catch (failure) {
    error(new Error("invalid_material"));
  }
  event.target.value = "";
};
$("preferences").onsubmit = async (event) => {
  event.preventDefault();
  try {
    await request("settings", {
      ...snapshot.settings,
      ...Object.fromEntries(["level", "companion_mode", "pace", "mode"].map((key) => [key, $("default-" + key).value])),
    });
    await refresh();
    $("status").textContent = t("saved");
  } catch (failure) {
    error(failure);
  }
};
try {
  t = await loadLocale((translate) => {
    t = translate;
    document.title = t("settingsTitle");
    batch.render();
  });
  document.title = t("settingsTitle");
  await refresh();
} catch (failure) {
  error(failure);
}
