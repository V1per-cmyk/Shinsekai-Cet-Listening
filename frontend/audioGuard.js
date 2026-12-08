import { hostBusy } from "./api.js";

/** Never resume automatically. Only the user can restart a paused recording. */
export async function checkAudioInterruption(audio, getSnapshot) {
  if (audio.paused) return;
  try {
    if (hostBusy(await getSnapshot())) audio.pause();
  } catch {
    audio.pause();
  }
}
