import { request } from "./api.js";
import { element } from "./dom.js";

export function renderLibrary(container, snapshot, t, refresh, showError, notify) {
  container.replaceChildren();
  for (const material of snapshot.materials) {
    const row = element("li", "", "library-row");
    const line = element("div", "", "sk-row");
    line.append(element("span", `${material.level} · ${material.title}`));
    row.append(line);
    if (material.bundled) {
      line.append(element("span", t("builtIn"), "sk-badge"));
    } else {
      const remove = element("button", t("deleteMaterial"), "sk-btn--ghost");
      remove.type = "button";
      line.append(remove);
      remove.onclick = () => {
        notify("");
        const attempt = snapshot.attempt?.material_id === material.id ? snapshot.attempt : null;
        const unfinished = attempt && attempt.phase !== "completed";
        const warning = element("div", "", "sk-stack library-confirm");
        warning.append(element("p", t(unfinished ? "deleteActiveMaterialHelp" : "deleteMaterialHelp"), "sk-help"));
        const actions = element("div", "", "sk-row");
        const confirm = element("button", t(unfinished ? "deleteAndEndStudy" : "confirmDelete"), "sk-btn--danger");
        confirm.type = "button";
        const cancel = element("button", t("replaceCancel"));
        cancel.type = "button";
        cancel.onclick = () => {
          warning.remove();
          remove.hidden = false;
        };
        confirm.onclick = async () => {
          confirm.disabled = cancel.disabled = true;
          try {
            const latest = await request("snapshot");
            await request("command", {
              action: "delete_material",
              payload: {
                material_id: material.id,
                material_revision: material.revision,
                ...(unfinished ? { discard_attempt_id: attempt.id } : {}),
              },
              expected_version: latest.version,
              command_id: crypto.randomUUID(),
            });
            await refresh();
            notify(t("materialDeleted"));
          } catch (failure) {
            showError(failure);
            await refresh().catch(() => {});
          } finally {
            confirm.disabled = cancel.disabled = false;
          }
        };
        actions.append(confirm, cancel);
        warning.append(actions);
        row.append(warning);
        remove.hidden = true;
      };
    }
    container.append(row);
  }
}
