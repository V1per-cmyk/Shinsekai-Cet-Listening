const root = "/api/plugins/studio.shinsekai.cet-listening/ui/settings/actions/";

function scopedHeaders() {
  const token = new URLSearchParams(location.search).get("shinsekai_bridge_token") || "";
  return token.startsWith("shp1.") ? { "X-Shinsekai-Bridge-Token": token } : {};
}

export async function request(action, values = {}) {
  const response = await fetch(root + action, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...scopedHeaders() },
    signal: AbortSignal.timeout(action === "document" ? 180000 : 15000),
    body: JSON.stringify({ values }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.errorCode?.replace(/^cet\./, "") || "request_failed");
  return data.result;
}

export async function hostSnapshot() {
  const response = await fetch("/api/chat/snapshot", {
    credentials: "same-origin",
    headers: scopedHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("request_failed");
  return response.json();
}

export async function speak(questionId, attemptId, question = "") {
  const snapshot = await hostSnapshot();
  if (hostBusy(snapshot)) throw new Error("host_busy");
  return request("companion", { question_id: questionId, attempt_id: attemptId, question });
}

export function hostBusy(snapshot) {
  return (
    !!snapshot.activePlayback ||
    !!snapshot.asrLoading ||
    !!snapshot.asrRunning ||
    ["generating", "streaming", "speaking", "initializing", "replaying", "listening"].includes(snapshot.status)
  );
}

export function sameHistoryPath(left, right) {
  const normalize = (value) => {
    const path = typeof value === "string" ? value.replaceAll("\\", "/").replace(/\/+$/, "") : "";
    return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
  };
  return !!normalize(left) && normalize(left) === normalize(right);
}

export async function fingerprint(file) {
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
