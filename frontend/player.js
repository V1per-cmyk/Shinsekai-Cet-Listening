export function formatTime(seconds) {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(value / 60)
    .toString()
    .padStart(2, "0")}:${(value % 60).toString().padStart(2, "0")}`;
}

export class ListeningPlayer {
  constructor(audio, onState, onTime, onError) {
    this.audio = audio;
    this.onState = onState;
    this.onTime = onTime;
    this.onError = onError;
    this.range = null;
    this.looping = false;
    this.blobUrl = null;
    this.pendingPosition = 0;
    this.lastCheckpoint = 0;
    this.listeners = [];
    for (const event of ["playing", "pause", "ended", "waiting", "error", "timeupdate", "loadedmetadata"]) {
      const handler = () => this.handle(event);
      audio.addEventListener(event, handler);
      this.listeners.push([event, handler]);
    }
  }

  handle(event) {
    if (event === "loadedmetadata") {
      if (Number.isFinite(this.audio.duration)) {
        this.audio.currentTime = Math.min(this.pendingPosition, Math.max(0, this.audio.duration - 0.1));
      }
      this.onTime(this.audio.currentTime, this.audio.duration);
    } else if (event === "timeupdate") {
      if (this.range && this.audio.currentTime >= this.range.end && !this.audio.paused) {
        if (this.looping) this.audio.currentTime = this.range.start;
        else this.audio.pause();
      }
      this.onTime(this.audio.currentTime, this.audio.duration);
      if (!this.audio.paused && Date.now() - this.lastCheckpoint > 3000) {
        this.lastCheckpoint = Date.now();
        this.onState("playing", this.audio.currentTime);
      }
    } else if (event === "playing") {
      this.lastCheckpoint = Date.now();
      this.onState("playing", this.audio.currentTime);
    } else if (event === "pause" || event === "ended") {
      this.onState(event === "ended" ? "ended" : "paused", this.audio.currentTime);
    } else if (event === "waiting") {
      this.onState("buffering", this.audio.currentTime);
    } else if (event === "error") {
      this.audio.pause();
      this.onError("audio_failed");
    }
  }

  load(url, position = 0, blob = false) {
    this.audio.pause();
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
    this.blobUrl = blob ? url : null;
    this.range = null;
    this.looping = false;
    this.pendingPosition = position;
    this.audio.src = url;
    this.audio.load();
  }

  async play() {
    if (!this.audio.getAttribute("src")) return this.onError("choose_audio");
    if (this.range && this.audio.currentTime >= this.range.end) this.audio.currentTime = this.range.start;
    try {
      await this.audio.play();
    } catch {
      this.onError("audio_failed");
    }
  }

  setRange(start, end) {
    if (
      !Number.isFinite(this.audio.duration) ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start ||
      end > this.audio.duration + 0.1
    ) {
      this.onError("invalid_range");
      return false;
    }
    this.range = { start, end };
    this.audio.currentTime = start;
    return true;
  }

  dispose() {
    for (const [event, handler] of this.listeners) this.audio.removeEventListener(event, handler);
    this.audio.pause();
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
  }
}
