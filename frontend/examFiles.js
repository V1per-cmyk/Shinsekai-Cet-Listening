// Match user-selected files by exam session. This module never reads file contents.
const audio = /\.(?:mp3|wav|m4a|ogg|flac|aac|webm)$/i;
const documents = /\.(?:pdf|png|jpe?g|webp|bmp|tiff?)$/i;
const images = /\.(?:png|jpe?g|webp|bmp|tiff?)$/i;

export function identifyExamFile(input, index = 0) {
  const file = input.file || input;
  const path = (input.relativePath || file.webkitRelativePath || file.name).normalize("NFKC").replaceAll("\\", "/");
  const text = path.toLowerCase();
  if (!audio.test(text) && !documents.test(text)) return null;
  const levels = new Set(
    [...text.matchAll(/cet[ _-]*([46])(?!\d)|([四六])级/gu)].map((m) => m[1] || (m[2] === "四" ? "4" : "6")),
  );
  const dates = new Set(
    [...text.matchAll(/(20\d{2})[._ /年-]+(0?[1-9]|1[0-2])(?:月|\b|[_./-])/gu)].map(
      (m) => `${m[1]}-${m[2].padStart(2, "0")}`,
    ),
  );
  const base = file.name.replace(/\.[^.]+$/, "");
  const setMatch = base.match(
    /第\s*([123一二三])\s*套|20\d{2}[_ .-]+\d{1,2}[_ .-]+([123])(?:[_ .-]|$)|音频\s*([123])\b/iu,
  );
  const rawSet = setMatch?.slice(1).find(Boolean);
  const set = Number({ 一: 1, 二: 2, 三: 3 }[rawSet] || rawSet || 0);
  const kind = audio.test(text)
    ? "audio"
    : /答案|解析|answer|solution|(?:^|[_\W])ans(?:[_\W]|$)/iu.test(text)
      ? "reference"
      : /真题|试题|试卷|paper|exam|cet[ _-]?[46]/iu.test(base) || /真题|试题|试卷/iu.test(text)
        ? "paper"
        : "unknown";
  const session = levels.size === 1 && dates.size === 1 ? `CET${[...levels][0]}-${[...dates][0]}` : "";
  return { id: `f${index}`, file, path, kind, set, session, image: images.test(text) };
}

export function bundles(entries) {
  const result = [];
  const imageGroups = new Map();
  for (const item of entries) {
    if (!item.image) result.push({ id: item.id, label: item.path, set: item.set, files: [item] });
    else {
      const key = `${item.path.slice(0, item.path.lastIndexOf("/"))}|${item.set}`;
      if (!imageGroups.has(key)) imageGroups.set(key, []);
      imageGroups.get(key).push(item);
    }
  }
  for (const list of imageGroups.values()) {
    list.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    result.push({ id: list[0].id, label: `${list[0].path} (+${list.length - 1})`, set: list[0].set, files: list });
  }
  return result.sort(
    (a, b) => (a.set || 9) - (b.set || 9) || a.label.localeCompare(b.label, undefined, { numeric: true }),
  );
}

function uniquePreferred(candidates, set = null) {
  const choices = set === null ? candidates : candidates.filter((item) => item.set === set);
  if (!choices.length) return "";
  const best = choices.filter((item) => item.set === choices[0].set);
  return best.length === 1 ? best[0].id : "";
}

export function matchExamFiles(files) {
  if (files.length > 512) throw new Error("batch_file_limit");
  const entries = files.map(identifyExamFile).filter(Boolean);
  const groups = new Map();
  for (const item of entries) {
    if (!item.session || item.kind === "unknown") continue;
    if (!groups.has(item.session)) groups.set(item.session, []);
    groups.get(item.session).push(item);
  }
  const sessions = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, group]) => {
      const candidates = Object.fromEntries(
        ["paper", "reference", "audio"].map((kind) => [kind, bundles(group.filter((f) => f.kind === kind))]),
      );
      const paperId = uniquePreferred(candidates.paper);
      const paper = candidates.paper.find((item) => item.id === paperId);
      const referenceId = paper ? uniquePreferred(candidates.reference, paper.set) : "";
      return {
        id,
        level: id.slice(0, 4),
        year: id.slice(5, 9),
        month: id.slice(10),
        candidates,
        paperId,
        referenceId,
        audioId: candidates.audio.length === 1 ? candidates.audio[0].id : "",
      };
    });
  return { sessions, unmatched: entries.filter((item) => !item.session || item.kind === "unknown"), entries };
}

export function selectPaper(session, paperId) {
  session.paperId = paperId;
  const paper = session.candidates.paper.find((item) => item.id === paperId);
  session.referenceId = paper ? uniquePreferred(session.candidates.reference, paper.set) : "";
}

export async function droppedFiles(transfer) {
  const entries = Array.from(transfer.items || [])
    .map((item) => item.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return Array.from(transfer.files || []);
  const files = [];
  async function visit(entry, prefix = "", depth = 0) {
    if (files.length >= 512 || depth > 16) throw new Error("batch_file_limit");
    const path = prefix + entry.name;
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      files.push({ file, relativePath: path });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const children = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!children.length) break;
        for (const child of children) await visit(child, path + "/", depth + 1);
      }
    }
  }
  for (const entry of entries) await visit(entry);
  return files;
}
