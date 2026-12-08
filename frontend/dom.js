export function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = [
    { button: "sk-btn", select: "sk-select", textarea: "sk-textarea" }[tag],
    className
      .split(/\s+/)
      .map((name) => (name === "card" ? "sk-card" : name))
      .join(" "),
  ]
    .filter(Boolean)
    .join(" ");
  return node;
}
