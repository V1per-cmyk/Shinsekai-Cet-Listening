import { element } from "./dom.js";

const fields = {
  mode: { title: "mode", options: { practice: "practice", intensive: "intensive" } },
  scope: {
    title: "scopeLabel",
    options: Object.fromEntries(["full", "type", "skill", "wrong", "marked"].map((key) => [key, `scope.${key}`])),
  },
  "companion-mode": { title: "companionMode", options: { guided: "guided", independent: "independent" } },
  pace: { title: "paceLabel", options: { exam: "pace.exam", piece: "pace.piece" } },
};

export function initSetupHelp(t, dismiss) {
  const entries = [...document.querySelectorAll("[data-option-help]")];
  let pinned = null;
  let visible = null;
  let guideDismissed = false;
  const place = () => {
    if (!visible) return;
    const tooltip = visible.querySelector("[role=tooltip]");
    const heading = visible.closest(".option-heading").getBoundingClientRect();
    const footer = document.querySelector(".setup-actions")?.getBoundingClientRect();
    const bottom = footer ? Math.min(window.innerHeight, footer.top) : window.innerHeight;
    const below = bottom - heading.bottom - 16;
    const above = heading.top - 16;
    const opensAbove = below < tooltip.scrollHeight && above > below;
    tooltip.dataset.placement = opensAbove ? "above" : "below";
    tooltip.style.maxHeight = `${Math.max(80, Math.min(420, window.innerHeight * 0.55, opensAbove ? above : below))}px`;
  };
  const close = () => {
    for (const entry of entries) {
      entry.querySelector("[role=tooltip]").hidden = true;
      entry.querySelector("button").setAttribute("aria-expanded", "false");
    }
    pinned = visible = null;
  };
  const show = (entry) => {
    for (const other of entries) {
      other.querySelector("[role=tooltip]").hidden = other !== entry;
      other.querySelector("button").setAttribute("aria-expanded", String(other === entry));
    }
    visible = entry;
    place();
  };
  for (const entry of entries) {
    const trigger = entry.querySelector("button");
    entry.addEventListener("mouseenter", () => {
      if (!pinned) show(entry);
    });
    entry.addEventListener("mouseleave", () => {
      if (!pinned && document.activeElement !== trigger) close();
    });
    trigger.addEventListener("focus", () => {
      pinned = null;
      show(entry);
    });
    trigger.addEventListener("blur", () => {
      if (!pinned && !entry.matches(":hover")) close();
    });
    trigger.addEventListener("click", () => {
      if (pinned === entry) return close();
      pinned = entry;
      show(entry);
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest?.("[data-option-help]")) close();
  });
  document.addEventListener("focusin", (event) => {
    if (!event.target.closest("[data-option-help]")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && visible) {
      close();
      event.preventDefault();
      event.stopPropagation();
    }
  });
  window.addEventListener("resize", place);
  document.addEventListener("scroll", place, true);
  document.getElementById("dismiss-guide").onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await dismiss();
    } finally {
      button.disabled = false;
    }
  };
  return {
    render(snapshot) {
      guideDismissed ||= snapshot.setup_guide_dismissed === true;
      document.getElementById("setup-guide").hidden = guideDismissed;
      for (const entry of entries) {
        const key = entry.dataset.optionHelp;
        const definition = fields[key];
        entry.querySelector("button").setAttribute("aria-label", `${t(definition.title)} · ${t("optionHelp")}`);
        const tooltip = entry.querySelector("[role=tooltip]");
        tooltip.replaceChildren();
        for (const [value, label] of Object.entries(definition.options)) {
          const row = element("p", "", "option-explanation");
          row.classList.toggle("selected-option", document.getElementById(key).value === value);
          row.append(element("strong", t(label)), element("span", t(`help.${key}.${value}`)));
          tooltip.append(row);
        }
        if (key === "mode" || key === "pace") tooltip.append(element("p", t(`help.${key}.shared`), "sk-help"));
      }
      place();
    },
  };
}
