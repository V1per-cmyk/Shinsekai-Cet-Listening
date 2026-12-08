import { request, fingerprint } from "./api.js";

export function encodeBytes(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function audioType(file) {
  const extension = file.name.split(".").at(-1).toLowerCase();
  return (
    {
      mp3: "audio/mpeg",
      wav: "audio/wav",
      m4a: "audio/mp4",
      ogg: "audio/ogg",
      flac: "audio/flac",
      aac: "audio/aac",
      webm: "audio/webm",
    }[extension] || file.type
  );
}

export async function uploadFile(action, file, progress = () => {}, check = () => {}) {
  const limit = action === "audio" ? 200 : 64;
  if (!file.size || file.size > limit * 1024 * 1024)
    throw new Error(action === "audio" ? "audio_too_large" : "document_limit");
  const { upload_id } = await request(action, {
    action: "begin",
    size: file.size,
    ...(action === "audio" ? { media_type: audioType(file) } : {}),
  });
  try {
    for (let offset = 0; offset < file.size; offset += 128 * 1024) {
      check();
      const bytes = new Uint8Array(await file.slice(offset, offset + 128 * 1024).arrayBuffer());
      await request(action, { action: "chunk", upload_id, offset, data: encodeBytes(bytes) });
      progress(Math.min(100, Math.round(((offset + bytes.length) / file.size) * 100)));
    }
    check();
    return upload_id;
  } catch (failure) {
    await request(action, { action: "cancel", upload_id }).catch(() => {});
    throw failure;
  }
}

export async function extractDocument(file, values, progress, check) {
  const upload_id = await uploadFile("document", file, progress, check);
  try {
    return await request("document", { action: "extract", upload_id, ...values });
  } catch (failure) {
    await request("document", { action: "cancel", upload_id }).catch(() => {});
    throw failure;
  }
}

export async function importWithAudio(material, file, progress = () => {}, check = () => {}) {
  progress(0);
  const sha256 = await fingerprint(file);
  check();
  const upload_id = await uploadFile("audio", file, progress, check);
  const command_id = crypto.randomUUID();
  try {
    check();
    const snapshot = await request("snapshot");
    return await request("audio", {
      action: "import",
      material,
      upload_id,
      sha256,
      command_id,
      expected_version: snapshot.version,
    });
  } catch (failure) {
    await request("audio", { action: "cancel", upload_id }).catch(() => {});
    throw failure;
  }
}
