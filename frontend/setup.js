import { request, hostSnapshot, hostBusy } from "./api.js";
import { initSetupHelp } from "./setupHelp.js";

const $ = (id) => document.getElementById(id);
let snapshot;
let dictionaries;
let language = window.ShinsekaiHost?.getLanguage() || "en";
let opening = false;
const t = (key) => dictionaries?.[language]?.[key] || dictionaries?.en?.[key] || key;
const help = initSetupHelp(t, async () => {
  $("error").hidden = true;
  try {
    await request("dismiss_guide");
    snapshot.setup_guide_dismissed = true;
    render();
  } catch {
    $("error").textContent = t("error.request_failed");
    $("error").hidden = false;
  }
});

function render() {
  document.title = t("setupTitle");
  document.documentElement.lang = language.replace("_", "-");
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  const previous = $("material").value || snapshot.attempt?.material_id;
  $("material").replaceChildren(
    ...snapshot.materials
      .filter((m) => $("level").value === "all" || m.level === $("level").value)
      .map((m) => {
        const option = document.createElement("option");
        option.value = m.id;
        option.textContent = `${m.level} · ${m.title}`;
        return option;
      }),
  );
  if ([...$("material").options].some((o) => o.value === previous)) $("material").value = previous;
  $("source").textContent = snapshot.materials.find((m) => m.id === $("material").value)?.source || t("noMaterials");
  const material = snapshot.materials.find((m) => m.id === $("material").value);
  const scope = $("scope").value;
  const selectedSpecialty = $("specialty").value;
  $("specialty-label").hidden = !["type", "skill"].includes(scope);
  $("specialty").replaceChildren(
    ...(scope === "type" ? material?.types || [] : material?.skills || []).map((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = t(`${scope === "type" ? "type" : "tag"}.${value}`);
      return option;
    }),
  );
  if ([...$("specialty").options].some((option) => option.value === selectedSpecialty))
    $("specialty").value = selectedSpecialty;
  $("resume").hidden = !snapshot.attempt;
  $("start").disabled = opening || !$("material").value;
  $("resume").disabled = opening;
  help.render(snapshot);
}

async function launch(resume, confirmed = false) {
  if (opening) return;
  if (!resume && snapshot.attempt && snapshot.attempt.phase !== "completed" && !confirmed) {
    $("replace-warning").hidden = false;
    return;
  }
  $("replace-warning").hidden = true;
  opening = true;
  $("error").hidden = true;
  render();
  try {
    // A failed window launch keeps this saved attempt available through Resume.
    if (!window.ShinsekaiHost?.openWindow) throw new Error("window_unavailable");
    const chat = await hostSnapshot();
    if (!chat.sessionId || !chat.historyPath || chat.chatProcessRunning === false || chat.chatRuntimeClosing)
      throw new Error("chat_required");
    if (!resume)
      snapshot = await request("command", {
        action: "start",
        payload: {
          material_id: $("material").value,
          mode: $("mode").value,
          scope: $("scope").value,
          specialty: $("specialty").value,
          companion_mode: $("companion-mode").value,
          pace: $("pace").value,
        },
        expected_version: snapshot.version,
        command_id: crypto.randomUUID(),
      });
    snapshot = await request("command", {
      action: "connect_chat",
      payload: { attempt_id: snapshot.attempt.id, history_path: chat.historyPath },
      expected_version: snapshot.version,
      command_id: crypto.randomUUID(),
    });
    if (snapshot.attempt.companion_mode === "guided" && !hostBusy(chat)) {
      await request("companion", { attempt_id: snapshot.attempt.id, event: "start", question: t("event.start") }).catch(
        () => {},
      );
    }
    await window.ShinsekaiHost.openWindow("practice");
  } catch (failure) {
    const key = `error.${failure.message}`;
    $("error").textContent = t(key) === key ? t("error.request_failed") : t(key);
    $("error").hidden = false;
    snapshot = await request("snapshot");
  } finally {
    opening = false;
    render();
  }
}

$("configuration").onsubmit = (event) => {
  event.preventDefault();
  void launch(false);
};
$("resume").onclick = () => launch(true);
$("confirm-replace").onclick = () => launch(false, true);
$("cancel-replace").onclick = () => {
  $("replace-warning").hidden = true;
};
$("level").onchange = render;
$("material").onchange = render;
$("scope").onchange = render;
for (const id of ["mode", "companion-mode", "pace"]) $(id).onchange = render;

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
  snapshot = await request("snapshot");
  const defaults = snapshot.settings || {};
  for (const [id, key] of [
    ["level", "level"],
    ["mode", "mode"],
    ["scope", "scope"],
    ["pace", "pace"],
    ["companion-mode", "companion_mode"],
  ])
    if (defaults[key]) $(id).value = defaults[key];
  render();
} catch {
  $("error").textContent = t("error.request_failed");
  $("error").hidden = false;
}
