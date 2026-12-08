import { request, hostSnapshot, hostBusy, fingerprint, sameHistoryPath } from "./api.js";
import { ListeningPlayer, formatTime } from "./player.js";
import { PlaybackCheckpoints } from "./checkpoints.js";
import { element, renderQuestions, renderSegments } from "./render.js";
import { renderStudyTools, renderHistory } from "./studyExtras.js";
import { checkAudioInterruption } from "./audioGuard.js";
import { StoredAudio } from "./storedAudio.js";

const $ = (id) => document.getElementById(id);
let dictionaries;
let language = window.ShinsekaiHost?.getLanguage() || new URLSearchParams(location.search).get("lang") || "en";
let snapshot = { version: 0, materials: [], attempt: null };
let queue = Promise.resolve();
let mediaAttempt = null;
let markerA = 0;
let resetting = false;
let notesDirty = false;
let renderedAttempt = null;
const t = (key) => dictionaries?.[language]?.[key] || dictionaries?.en?.[key] || key;

function error(code) {
  $("error").textContent = t(`error.${code}`) === `error.${code}` ? t("error.request_failed") : t(`error.${code}`);
  $("error").hidden = false;
}

async function refresh() {
  snapshot = await request("snapshot");
  render();
}

function command(action, payload = {}) {
  const attemptId = payload.attempt_id || snapshot.attempt?.id;
  const operation = queue.then(async () => {
    $("error").hidden = true;
    $("saved").textContent = t("saving");
    try {
      snapshot = await request("command", {
        action,
        payload: { ...payload, attempt_id: attemptId },
        expected_version: snapshot.version,
        command_id: crypto.randomUUID(),
      });
      $("saved").textContent = t("saved");
      if (action !== "playback" && action !== "notes" && action !== "bind_audio") render();
      if (["submit", "next_group", "complete"].includes(action) && snapshot.attempt.companion_mode === "guided") {
        try {
          const host = await hostSnapshot();
          if (sameHistoryPath(host.historyPath, snapshot.attempt.chat_history_path) && !hostBusy(host))
            await request("companion", {
              attempt_id: snapshot.attempt.id,
              event: action,
              question: t(`event.${action}`),
            });
        } catch {
          $("companion-status").textContent = t("guideUnavailable");
        }
      }
      return snapshot;
    } catch (failure) {
      error(failure.message);
      $("saved").textContent = t("unsaved");
      if (failure.message === "stale_version") await refresh();
      throw failure;
    }
  });
  queue = operation.catch(() => {});
  return operation;
}

function send(action, payload) {
  return command(action, payload).catch(() => {});
}

const checkpoints = new PlaybackCheckpoints((payload) => command("playback", payload));

const player = new ListeningPlayer(
  $("audio"),
  (state, position) => {
    $("play").textContent = t(state === "playing" ? "pause" : "play");
    $("play-state").textContent = ["buffering", "ended"].includes(state) ? t(`playback.${state}`) : "";
    if (resetting || mediaAttempt !== snapshot.attempt?.id) return;
    if (state !== "buffering") checkpoints.push({ state, position, attempt_id: mediaAttempt });
  },
  (position, duration) => {
    $("time").textContent = `${formatTime(position)} / ${formatTime(duration)}`;
    $("seek").max = Number.isFinite(duration) ? duration : 1;
    $("seek").value = position;
  },
  error,
);
const storedAudio = new StoredAudio((url, attempt) => {
  resetting = true;
  player.load(url, snapshot.attempt?.position ?? attempt.position, true);
  mediaAttempt = attempt.id;
  resetting = false;
  render();
}, error);

function resetAudio(attempt) {
  storedAudio.cancel();
  resetting = true;
  mediaAttempt = null;
  player.audio.pause();
  if (attempt?.bundled) {
    player.load("assets/demo.wav", attempt.position);
    mediaAttempt = attempt.id;
  } else {
    if (player.blobUrl) URL.revokeObjectURL(player.blobUrl);
    player.blobUrl = null;
    player.audio.removeAttribute("src");
    player.audio.load();
    if (attempt?.audio_asset_id) void storedAudio.load(attempt);
  }
  player.range = null;
  player.looping = false;
  $("loop").textContent = t("loopOff");
  $("loop").setAttribute("aria-pressed", "false");
  $("loop-range").textContent = "";
  resetting = false;
}

async function play() {
  if (mediaAttempt !== snapshot.attempt?.id) return error("choose_audio");
  try {
    const host = await hostSnapshot();
    if (hostBusy(host)) return error("host_busy");
    await player.play();
  } catch {
    error("request_failed");
  }
}

function replay(segment) {
  if (mediaAttempt !== snapshot.attempt?.id) return error("choose_audio");
  if (player.setRange(segment.start, segment.end)) {
    $("loop-range").textContent = `${formatTime(segment.start)} – ${formatTime(segment.end)}`;
    play();
  }
}

function render() {
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-title]")) node.title = t(node.dataset.i18nTitle);
  document.documentElement.lang = language.replace("_", "-");
  document.title = t("title");
  $("history").textContent = snapshot.completed_count || 0;
  renderHistory(snapshot.review, t, error);
  const attempt = snapshot.attempt;
  if (attempt?.id !== renderedAttempt) {
    renderedAttempt = attempt?.id || null;
    notesDirty = false;
    $("companion-status").textContent = "";
  }
  $("practice").hidden = !attempt;
  $("empty").hidden = !!attempt;
  if (!attempt) {
    if (mediaAttempt !== null || player.audio.getAttribute("src") || storedAudio.pendingAttempt !== null)
      resetAudio(null);
    return;
  }
  if (mediaAttempt !== attempt.id && player.audio.getAttribute("src")) resetAudio(attempt);
  if (storedAudio.pendingAttempt !== null && storedAudio.pendingAttempt !== attempt.id) resetAudio(attempt);
  if (attempt.bundled && mediaAttempt !== attempt.id) resetAudio(attempt);
  if (attempt.audio_asset_id && mediaAttempt !== attempt.id && storedAudio.pendingAttempt !== attempt.id)
    resetAudio(attempt);
  $("lesson-title").textContent = attempt.title;
  $("source").textContent = attempt.source;
  $("phase").textContent = t(`phase.${attempt.phase}`);
  $("audio-name").textContent =
    `${attempt.audio_name}${mediaAttempt === attempt.id ? "" : ` · ${t(attempt.audio_asset_id ? "loadingAudio" : "reselectAudio")}`}`;
  $("play").textContent = t(player.audio.paused ? "play" : "pause");
  $("seek").setAttribute("aria-label", t("seek"));
  $("notes").setAttribute("aria-label", t("dictation"));
  if (!notesDirty) $("notes").value = attempt.dictation;
  $("score").textContent =
    attempt.phase === "answering"
      ? t("answersHidden")
      : `${attempt.score} / ${attempt.graded_count ?? attempt.questions.length}`;
  $("score").hidden = attempt.phase === "answering";
  renderQuestions(attempt, t, send, replay, focusQuestion);
  renderSegments(attempt, t, replay);
  renderStudyTools(attempt, t, command, replay, pauseAndSend, error);
  $("companion-status").textContent = t(attempt.chat_enabled ? "chatConnected" : "chatDisconnected");
  $("stop-companion").disabled = !attempt.chat_enabled;
  $("segment-controls").replaceChildren();
  if (attempt.timing_verified && (attempt.mode === "intensive" || attempt.phase !== "answering")) {
    for (const [index, segment] of attempt.segments.entries()) {
      const button = element("button", `${t("segment")} ${index + 1}`);
      button.onclick = () => replay(segment);
      $("segment-controls").append(button);
    }
  }
  if (!attempt.timing_verified) $("segment-controls").append(element("p", t("needsAlignment"), "muted"));
  $("submit").hidden = attempt.phase !== "answering";
  $("submit").disabled = attempt.questions.some((question) => !attempt.answers[question.id]);
  $("next-group").hidden = attempt.phase !== "review" || !attempt.has_next;
  $("review").hidden = attempt.phase === "answering";
  $("verify").disabled = attempt.phase === "completed" || attempt.reveal || attempt.verified;
  $("verify").textContent = t(attempt.verified ? "verified" : "verify");
  $("complete").disabled = attempt.phase !== "review" || !!attempt.has_next;
  $("error-tags").replaceChildren(element("legend", t("errorTags")));
  for (const tag of ["vocabulary", "connected", "structure", "location", "distractor"]) {
    const label = element("label", "", "tag");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = tag;
    checkbox.checked = attempt.error_tags.includes(tag);
    checkbox.disabled = attempt.phase === "completed";
    label.append(checkbox, element("span", t(`tag.${tag}`)));
    $("error-tags").append(label);
  }
  $("bookmarks").replaceChildren(
    ...attempt.bookmarks.map((range) => {
      const button = element("button", `${formatTime(range.start)} – ${formatTime(range.end)}`);
      button.onclick = () => replay(range);
      return button;
    }),
  );
  window.ShinsekaiHost?.reportHeight();
}

async function focusQuestion(questionId) {
  player.audio.pause();
  try {
    checkpoints.push({ state: "paused", position: player.audio.currentTime, attempt_id: snapshot.attempt.id });
    await checkpoints.idle;
    await command("focus_question", { question_id: questionId });
  } catch (failure) {
    error(failure.message);
  }
}
async function pauseAndSend(values) {
  player.audio.pause();
  checkpoints.push({ state: "paused", position: player.audio.currentTime, attempt_id: snapshot.attempt.id });
  await checkpoints.idle;
  await queue;
  const host = await hostSnapshot();
  if (!sameHistoryPath(host.historyPath, snapshot.attempt.chat_history_path)) throw new Error("chat_required");
  if (hostBusy(host)) throw new Error("host_busy");
  return request("companion", { attempt_id: snapshot.attempt.id, ...values });
}
$("next-group").onclick = () => {
  player.audio.pause();
  send("next_group");
};
$("play").onclick = () => (player.audio.paused ? play() : player.audio.pause());
$("stop-companion").onclick = () => {
  player.audio.pause();
  send("disconnect_chat");
};
$("speed").onchange = () => {
  player.audio.playbackRate = Number($("speed").value);
};
$("seek").oninput = () => {
  player.audio.currentTime = Number($("seek").value);
};
$("seek").onchange = () => {
  if (mediaAttempt === snapshot.attempt?.id)
    checkpoints.push({
      state: player.audio.paused ? "paused" : "playing",
      position: player.audio.currentTime,
      attempt_id: mediaAttempt,
    });
};
$("mark-a").onclick = () => {
  markerA = player.audio.currentTime;
  $("loop-range").textContent = `${formatTime(markerA)} – …`;
};
$("mark-b").onclick = async () => {
  const end = player.audio.currentTime;
  if (player.setRange(markerA, end)) {
    $("loop-range").textContent = `${formatTime(markerA)} – ${formatTime(end)}`;
    await send("bookmark", { start: markerA, end });
  }
};
$("loop").onclick = () => {
  if (!player.range) return error("invalid_range");
  player.looping = !player.looping;
  $("loop").textContent = t(player.looping ? "loopOn" : "loopOff");
  $("loop").setAttribute("aria-pressed", String(player.looping));
};
$("clear-range").onclick = () => {
  player.range = null;
  player.looping = false;
  $("loop").textContent = t("loopOff");
  $("loop").setAttribute("aria-pressed", "false");
  $("loop-range").textContent = "";
};
$("submit").onclick = () => {
  player.audio.pause();
  send("submit");
};
$("reveal").onclick = () => send("reveal");
$("verify").onclick = () => {
  player.audio.pause();
  send("verify");
};
$("complete").onclick = () =>
  send("complete", {
    error_tags: [...$("error-tags").querySelectorAll("input:checked")].map((input) => input.value),
  });
$("notes").oninput = () => {
  notesDirty = true;
};
$("save-notes").onclick = async () => {
  try {
    await command("notes", { text: $("notes").value });
    notesDirty = false;
  } catch {
    /* visible error */
  }
};
$("audio-file").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file || !snapshot.attempt) return;
  if (file.size > 200 * 1024 * 1024) return error("audio_too_large");
  try {
    const sha256 = await fingerprint(file);
    await command("bind_audio", { sha256 });
    storedAudio.cancel();
    resetting = true;
    player.load(URL.createObjectURL(file), snapshot.attempt.position, true);
    mediaAttempt = snapshot.attempt.id;
    resetting = false;
    render();
  } catch (failure) {
    error(failure.message);
  }
  event.target.value = "";
};

try {
  dictionaries = Object.fromEntries(
    await Promise.all(
      ["zh_CN", "en", "ja"].map(async (locale) => [locale, await (await fetch(`locales/${locale}.json`)).json()]),
    ),
  );
  window.ShinsekaiHost?.registerMessages(dictionaries);
  window.ShinsekaiHost?.onLocaleChange((locale) => {
    language = typeof locale === "string" ? locale : locale.language;
    render();
  });
  render();
  await refresh();
} catch {
  error("request_failed");
}

// Pause when the page is hidden; never leave a practice recording playing behind another page.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) player.audio.pause();
});
window.addEventListener("pagehide", () => {
  storedAudio.cancel();
  player.dispose();
});

// Keep a reused study window in sync with launches from the chat toolbar.
// Polling is serialized with local writes so old snapshots cannot replace them.
let polling = false;
setInterval(async () => {
  if (polling) return;
  polling = true;
  try {
    const operation = queue.then(async () => {
      const next = await request("snapshot");
      if (next.version !== snapshot.version) {
        snapshot = next;
        render();
      }
    });
    queue = operation.catch(() => {});
    await operation;
    if (!player.audio.paused && hostBusy(await hostSnapshot())) player.audio.pause();
  } catch {
    if (!player.audio.paused) player.audio.pause();
  } finally {
    polling = false;
  }
}, 1500);

let checkingAudio = false;
setInterval(async () => {
  if (checkingAudio || player.audio.paused) return;
  checkingAudio = true;
  try {
    await checkAudioInterruption(player.audio, hostSnapshot);
  } finally {
    checkingAudio = false;
  }
}, 300);
