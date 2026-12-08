import { request } from "./api.js";

export class StoredAudio {
  constructor(ready, failed) {
    this.ready = ready;
    this.failed = failed;
    this.generation = 0;
    this.pendingAttempt = null;
  }
  cancel() {
    this.generation++;
    this.pendingAttempt = null;
  }
  async load(attempt) {
    const generation = ++this.generation;
    this.pendingAttempt = attempt.id;
    try {
      const info = await request("audio", { action: "info", blob_id: attempt.audio_asset_id });
      if (
        info.sha256 !== attempt.audio_sha256 ||
        !Number.isInteger(info.size) ||
        info.size <= 0 ||
        info.size > 200 * 1024 * 1024
      )
        throw new Error("audio_mismatch");
      const parts = [];
      const chunk = 256 * 1024;
      for (let offset = 0; offset < info.size; offset += chunk * 4) {
        if (generation !== this.generation) return;
        const batch = await Promise.all(
          Array.from({ length: Math.min(4, Math.ceil((info.size - offset) / chunk)) }, async (_, index) => {
            const position = offset + index * chunk;
            const length = Math.min(chunk, info.size - position);
            const result = await request("audio", { action: "read", blob_id: info.blob_id, offset: position, length });
            const bytes = Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0));
            if (bytes.length !== length) throw new Error("audio_failed");
            return bytes;
          }),
        );
        parts.push(...batch);
      }
      if (generation === this.generation)
        this.ready(URL.createObjectURL(new Blob(parts, { type: info.media_type })), attempt);
    } catch (failure) {
      if (generation === this.generation) this.failed(failure.message);
    } finally {
      if (generation === this.generation) this.pendingAttempt = null;
    }
  }
}
